#!/usr/bin/env node
// Ingest job. Usage:
//   node scripts/ingest.mjs discover [--days 6] [--window 1] [--pages 1]
//   node scripts/ingest.mjs discover-chain [--from 7] [--to 36] [--per-day 120]
//   node scripts/ingest.mjs snapshot
//   node scripts/ingest.mjs backfill [--per-cohort 30]
//   node scripts/ingest.mjs verify [--per-lp 8]
//   node scripts/ingest.mjs build
//   node scripts/ingest.mjs daily       (discover last day, snapshot, backfill, verify, build)
//
// Raw data lives in data/raw/ (committed, so every number can be traced to a
// fetch). Every CoinGecko response is also cached under .cache/ so reruns
// in the same hour cost no API calls.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import * as cg from '../lib/cg.js';
import { LAUNCHPADS, BY_ID, agrees } from '../lib/launchpads.js';
import { findCreation } from '../lib/rpc.js';
import { buildSummary, isLate } from '../lib/summary.js';
import { samplePumpLaunches, mintCreatedIn } from '../lib/chainsample.js';
import net from 'node:net';

// Some networks here need a longer IPv4/IPv6 fallback window.
net.setDefaultAutoSelectFamilyAttemptTimeout?.(3000);

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RAW = path.join(ROOT, 'data/raw');
const SNAP_DIR = path.join(RAW, 'snapshots');
const CACHE = path.join(ROOT, '.cache/cg');
const DAY = 86400;

loadEnv();
fs.mkdirSync(SNAP_DIR, { recursive: true });
fs.mkdirSync(CACHE, { recursive: true });
cg.useDiskCache({
  async get(k) {
    const f = path.join(CACHE, k + '.json');
    return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : undefined;
  },
  async set(k, v) {
    fs.writeFileSync(path.join(CACHE, k + '.json'), JSON.stringify(v));
  },
});

const args = process.argv.slice(2);
const cmd = args[0] || 'daily';
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? Number(args[i + 1]) : def;
};
const now = Math.floor(Date.now() / 1000);
const hourStamp = new Date(now * 1000).toISOString().slice(0, 13);

function loadEnv() {
  const f = path.join(ROOT, '.env');
  if (!fs.existsSync(f)) return;
  for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
}
function readJson(f, def) {
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : def;
}
function writeJson(f, v) {
  fs.writeFileSync(f, JSON.stringify(v) + '\n');
}
const TOKENS_F = path.join(RAW, 'tokens.json');
const BACKFILL_F = path.join(RAW, 'backfill.json');
const VERIFY_F = path.join(RAW, 'verify.json');
const RUNS_F = path.join(RAW, 'runs.json');

function tsOf(iso) {
  return Math.floor(Date.parse(iso) / 1000);
}
function baseMint(pool) {
  const id = pool.relationships?.base_token?.data?.id || '';
  return id.startsWith('solana_') ? id.slice(7) : null;
}

// ---- discover ------------------------------------------------------------
// For each launchpad and each `window`-hour slice of the last `days` days,
// take the newest launchpad pools created in that slice (up to `pages` x 20) (megafilter,
// sorted by pool creation time). With no pro key, fall back to the 10 pages
// of /new_pools (the last few minutes of launches, all launchpads).
async function discover(days, windowH, pages = 3) {
  const tokens = readJson(TOKENS_F, {});
  let added = 0;
  const add = (pool, lp, src, w) => {
    const m = baseMint(pool);
    if (!m || tokens[m]) return;
    tokens[m] = { lp, t: tsOf(pool.attributes.pool_created_at), p: pool.attributes.address, src, w, f: now };
    added++;
  };
  if (cg.mode() === 'pro') {
    const slices = Math.ceil((days * 24) / windowH);
    const jobs = [];
    for (const lp of LAUNCHPADS) {
      for (let k = 0; k < slices; k++) {
        const params = {
          dexes: lp.id,
          sort: 'pool_created_at_desc',
          pool_created_hour_min: String(k * windowH),
          pool_created_hour_max: String((k + 1) * windowH),
          page: '1',
        };
        const wStart = new Date((now - (k + 1) * windowH * 3600) * 1000).toISOString().slice(0, 13);
        jobs.push(
          (async () => {
            // Page 1 always; more pages only while pages come back full.
            for (let page = 1; page <= pages; page++) {
              const r = await cg.megafilter(
                { ...params, page: String(page) },
                { cacheKey: page === 1 ? `mf:${hourStamp}:${lp.id}:${k}:${windowH}` : `mf:${hourStamp}:${lp.id}:${k}:${windowH}:p${page}` }
              );
              const data = r.data || [];
              for (const pool of data) {
                const dex = pool.relationships?.dex?.data?.id;
                if (dex === lp.id) add(pool, lp.id, 'megafilter', wStart);
              }
              if (data.length < 20) break;
            }
          })().catch((e) => console.error('megafilter', lp.id, k, e.message))
        );
      }
    }
    await Promise.all(jobs);
  } else {
    for (let page = 1; page <= 10; page++) {
      const r = await cg.newPools(page, { cacheKey: `np:${hourStamp}:${page}` });
      for (const pool of r.data || []) {
        const dex = pool.relationships?.dex?.data?.id;
        if (BY_ID[dex]) add(pool, dex, 'new_pools', hourStamp);
      }
    }
  }
  writeJson(TOKENS_F, tokens);
  console.log(`discover: +${added} tokens, ${Object.keys(tokens).length} tracked`);
}

// ---- discover-chain --------------------------------------------------------
// Unbiased pump.fun launches from Solana itself, for days older than the
// window where CoinGecko's pool index is complete. `perDay` launches per day,
// spread over 6 anchor times. The pool address is filled in by the snapshot.
async function discoverChain(fromDay, toDay, perDay, parallelDays = 2) {
  const tokens = readJson(TOKENS_F, {});
  let added = 0;
  const anchors = 6;
  const per = Math.ceil(perDay / anchors);
  const have = (d) => Object.values(tokens).filter((t) => t.src === 'chain' && Math.floor((now - t.t) / DAY) === d).length;
  const days = [];
  for (let d = fromDay; d <= toDay; d++) if (have(d) < perDay * 0.8) days.push(d);
  const runDay = async (d) => {
    // six anchor times inside the day (plus a stable jitter), fetched in parallel
    await Promise.all(
      Array.from({ length: anchors }, async (_, a) => {
        const ts = now - d * DAY - Math.floor((a * DAY) / anchors) - (hashNum(`${d}:${a}`) % 3600);
        try {
          const got = await samplePumpLaunches(ts, { count: per, stride: 3 });
          for (const g of got) {
            if (tokens[g.mint]) continue;
            tokens[g.mint] = { lp: 'pump-fun', t: g.t, src: 'chain', sig: g.signature, f: now };
            added++;
          }
        } catch (e) {
          console.error('chain sample', d, a, e.message);
        }
      })
    );
    writeJson(TOKENS_F, tokens);
    console.log(`  chain day -${d}: +${added} so far`);
  };
  for (let i = 0; i < days.length; i += parallelDays) await Promise.all(days.slice(i, i + parallelDays).map(runDay));
  console.log(`discover-chain: +${added} pump.fun launches from Solana`);
}

// ---- repair-chain ----------------------------------------------------------
// Early chain samples took the first token balance in the create transaction
// as the new mint, which is wrong when the create is bundled with a swap.
// Re-read the create transaction and take the mint it initialised. Checks all
// suspect entries (no "pump" suffix) plus `audit` random others.
async function repairChain(audit) {
  const tokens = readJson(TOKENS_F, {});
  const chain = Object.entries(tokens).filter(([, v]) => v.src === 'chain' && !v.fixed);
  const suspect = chain.filter(([m]) => !m.endsWith('pump'));
  const others = chain.filter(([m]) => m.endsWith('pump')).sort((a, b) => hashNum(a[0]) - hashNum(b[0])).slice(0, audit);
  let changed = 0;
  let auditWrong = 0;
  const todo = [...suspect, ...others];
  for (let i = 0; i < todo.length; i += 6) {
    await Promise.all(
      todo.slice(i, i + 6).map(async ([m, v]) => {
        try {
          const got = await mintCreatedIn(v.sig);
          if (!got) return;
          if (got.mint !== m) {
            if (m.endsWith('pump')) auditWrong++;
            delete tokens[m];
            changed++;
          }
          if (got.mint !== m) {
            tokens[got.mint] = { ...v, t: got.t, fixed: 1 };
            delete tokens[got.mint].p;
            delete tokens[got.mint].mp;
          } else tokens[m].fixed = 1;
        } catch (e) {
          console.error('repair', m, e.message);
        }
      })
    );
  }
  writeJson(TOKENS_F, tokens);
  console.log(`repair-chain: checked ${todo.length} (${suspect.length} suspect, ${others.length} audit), replaced ${changed}, audit errors ${auditWrong}`);
}

// ---- snapshot ------------------------------------------------------------
// Current state of every tracked token that is at most 31 days old:
// total reserve across its pools, buys + sells in the last 24h across its
// top pools, and whether it left the bonding curve.
async function snapshot({ onlyMissing = false } = {}) {
  const tokens = readJson(TOKENS_F, {});
  let mints = Object.keys(tokens).filter((m) => now - tokens[m].t <= 31.5 * DAY);
  const file = path.join(SNAP_DIR, `${hourStamp.replace(':', '')}.json.gz`);
  const prev = fs.existsSync(file) ? JSON.parse(zlib.gunzipSync(fs.readFileSync(file))) : null;
  if (onlyMissing) {
    // Tokens added since the last snapshot (for example by repair-chain).
    const files = fs.readdirSync(SNAP_DIR).filter((f) => f.endsWith('.json.gz')).sort();
    const last = files.length ? JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(SNAP_DIR, files[files.length - 1])))) : { obs: {} };
    mints = mints.filter((m) => !(m in last.obs) || !tokens[m].p);
  }
  const obs = {};
  const chunks = [];
  for (let i = 0; i < mints.length; i += 30) chunks.push(mints.slice(i, i + 30));
  let done = 0;
  await Promise.all(
    chunks.map(async (chunk, i) => {
      let r;
      try {
        r = await cg.tokensMulti(chunk, { cacheKey: `tm:${hourStamp}:${chunk.join(',')}` });
      } catch (e) {
        console.error('tokens/multi failed', i, e.message);
        return; // leave these tokens out of this snapshot (not "dead")
      }
      const pools = new Map((r.included || []).map((p) => [p.id, p.attributes]));
      const seen = new Set();
      for (const tk of r.data || []) {
        const a = tk.attributes;
        seen.add(a.address);
        let tx = 0;
        for (const ref of tk.relationships?.top_pools?.data || []) {
          const pa = pools.get(ref.id);
          if (pa?.transactions?.h24) tx += (pa.transactions.h24.buys || 0) + (pa.transactions.h24.sells || 0);
        }
        const lpd = a.launchpad_details || {};
        obs[a.address] = [round(Number(a.total_reserve_in_usd || 0)), tx, lpd.completed ? 1 : 0];
        const rec = tokens[a.address];
        if (rec && lpd.migrated_destination_pool_address) rec.mp = lpd.migrated_destination_pool_address;
        if (rec && !rec.p) {
          // chain-sampled tokens: the launch pool is the top pool on the launchpad's DEX
          const refs = tk.relationships?.top_pools?.data || [];
          const onLp = refs.find((ref) => (r.included || []).find((p) => p.id === ref.id)?.relationships?.dex?.data?.id === rec.lp);
          const first = onLp || refs[0];
          if (first) rec.p = first.id.replace(/^solana_/, '');
        }
      }
      for (const m of chunk) if (!seen.has(m)) obs[m] = null;
      done += chunk.length;
    })
  );
  // Same hour as an earlier run: merge, keeping that run's time stamp.
  const out = prev ? { at: prev.at, obs: { ...prev.obs, ...obs } } : { at: now, obs };
  fs.writeFileSync(file, zlib.gzipSync(JSON.stringify(out)));
  writeJson(TOKENS_F, tokens);
  console.log(`snapshot: ${done}/${mints.length} tokens -> ${path.relative(ROOT, file)}`);
}
const round = (x) => Math.round(x * 100) / 100;

// ---- backfill ------------------------------------------------------------
// For a fixed sample per (launchpad, launch day), read hourly OHLCV of the
// launch pool (and the AMM pool it migrated to, if any) and sum USD volume
// in the 24h windows starting 1, 7 and 30 days after launch.
async function backfill(perCohort) {
  const tokens = readJson(TOKENS_F, {});
  const bf = readJson(BACKFILL_F, {});
  const byCohort = new Map();
  for (const [m, t] of Object.entries(tokens)) {
    if (now - t.t < 2 * DAY) continue; // day-1 window not closed yet
    if (isLate(t)) continue; // survivor-biased find
    if (!t.p && !t.sig) continue; // no launch pool known yet
    const k = `${t.lp}|${new Date(t.t * 1000).toISOString().slice(0, 10)}`;
    if (!byCohort.has(k)) byCohort.set(k, []);
    byCohort.get(k).push(m);
  }
  const todo = [];
  for (const list of byCohort.values()) {
    list.sort((a, b) => hashNum(a) - hashNum(b)); // fixed pseudo-random order
    for (const m of list.slice(0, perCohort)) {
      const t = tokens[m];
      const prev = bf[m];
      const closed = [1, 7, 30].filter((N) => now >= t.t + (N + 1) * DAY).length;
      const prevClosed = prev ? [1, 7, 30].filter((N) => prev[`d${N}`] !== null).length : -1;
      if (closed > prevClosed) todo.push(m);
    }
  }
  // Chain-sampled pump.fun tokens that CoinGecko no longer lists a pool for:
  // read the bonding curve address from the create transaction.
  const needPool = todo.filter((m) => tokens[m].src === 'chain' && !tokens[m].cv);
  for (let i = 0; i < needPool.length; i += 6) {
    await Promise.all(
      needPool.slice(i, i + 6).map(async (m) => {
        try {
          const got = await mintCreatedIn(tokens[m].sig);
          if (got && got.mint === m && got.curve) tokens[m].cv = got.curve;
        } catch (e) {
          console.error('curve lookup', m, e.message);
        }
      })
    );
  }
  if (needPool.length) writeJson(TOKENS_F, tokens);
  for (let i = todo.length - 1; i >= 0; i--) if (!tokens[todo[i]].p && !tokens[todo[i]].cv) todo.splice(i, 1);
  console.log(`backfill: ${todo.length} tokens need OHLCV (${needPool.length} curve lookups on Solana)`);
  let n = 0;
  await Promise.all(
    todo.map(async (m) => {
      const t = tokens[m];
      const end = Math.min(now, t.t + 31 * DAY + 3600);
      const limit = Math.min(1000, Math.ceil((end - t.t) / 3600) + 2);
      const pools = [...new Set([t.cv, t.p, t.mp].filter(Boolean))];
      const candles = [];
      let failed = false;
      for (const p of pools) {
        try {
          const r = await cg.poolOhlcvHour(p, { beforeTs: end, limit }, { cacheKey: `ohlcv:${p}:${end - (end % 3600)}:${limit}` });
          for (const c of r?.data?.attributes?.ohlcv_list || []) candles.push(c);
        } catch (e) {
          // 404 = CoinGecko has no candles for this pool (no trades): that is data.
          if (e.status !== 404) {
            failed = true;
            console.error('ohlcv', p, e.message);
          }
        }
      }
      if (failed) return; // try again next run rather than record zeros
      const rec = { pools: pools.length, at: now };
      for (const N of [1, 7, 30]) {
        const a = t.t + N * DAY;
        const b = a + DAY;
        if (now < b) {
          rec[`d${N}`] = null;
          continue;
        }
        // candle timestamps mark the start of each hour; count hours whose midpoint is in the window
        let v = 0;
        for (const c of candles) if (c[0] + 1800 >= a && c[0] + 1800 < b) v += Number(c[5]) || 0;
        rec[`d${N}`] = round(v);
      }
      bf[m] = rec;
      if (++n % 250 === 0) {
        writeJson(BACKFILL_F, bf);
        console.log(`  backfill ${n}/${todo.length}`);
      }
    })
  );
  writeJson(BACKFILL_F, bf);
  console.log(`backfill: done ${n}`);
}
function hashNum(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

// ---- verify --------------------------------------------------------------
// Check on chain, for a sample per launchpad, that the token's first
// transaction called the launchpad program CoinGecko says it came from.
async function verify(perLp) {
  const tokens = readJson(TOKENS_F, {});
  const ver = readJson(VERIFY_F, {});
  for (const lp of LAUNCHPADS) {
    const have = Object.keys(ver).filter((m) => tokens[m]?.lp === lp.id && (ver[m].result === 'match' || ver[m].v2 || ver[m].result.startsWith('too') || ver[m].result === 'no-history')).length;
    const need = Math.max(0, perLp - have);
    if (!need) continue;
    const cands = Object.keys(tokens)
      .filter((m) => tokens[m].lp === lp.id && (!ver[m] || ver[m].result === 'error' || (ver[m].result === 'mismatch' && !ver[m].v2)))
      .sort((a, b) => hashNum(a) - hashNum(b))
      .slice(0, need);
    for (const m of cands) {
      try {
        const c = await findCreation(m, { maxPages: 3 });
        if (!c) ver[m] = { result: 'no-history', at: now };
        else if (c.tooManyTxs) ver[m] = { result: 'too-many-txs', at: now };
        else
          ver[m] = {
            result: agrees(lp.id, c.launchpad) ? 'match' : 'mismatch',
            program: c.launchpad?.program || null,
            family: c.launchpad?.family || null,
            signature: c.signature,
            blockTime: c.blockTime,
            mintCreatedIn: c.mintCreatedIn,
            v2: true,
            at: now,
          };
        console.log(`verify ${lp.id} ${m.slice(0, 6)}… ${ver[m].result}`);
      } catch (e) {
        ver[m] = { result: 'error', error: String(e.message).slice(0, 120), at: now };
        console.error('verify', m, e.message);
      }
      await new Promise((r) => setTimeout(r, 700));
    }
  }
  writeJson(VERIFY_F, ver);
}

// ---- build ---------------------------------------------------------------
function loadSnapshots() {
  return fs
    .readdirSync(SNAP_DIR)
    .filter((f) => f.endsWith('.json.gz'))
    .sort()
    .map((f) => JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(SNAP_DIR, f)))));
}
function build() {
  const tokens = readJson(TOKENS_F, {});
  const summary = buildSummary({
    tokens,
    snapshots: loadSnapshots(),
    backfill: readJson(BACKFILL_F, {}),
    verify: readJson(VERIFY_F, {}),
    runs: readJson(RUNS_F, []),
  });
  fs.mkdirSync(path.join(ROOT, 'public/data'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'public/data/summary.json'), JSON.stringify(summary));
  console.log(`build: summary.json (${Object.keys(tokens).length} tokens, ${summary.snapshots.length} snapshots)`);
}

function logRun(name) {
  const runs = readJson(RUNS_F, []);
  runs.push({ at: now, cmd: name, mode: cg.mode(), calls: cg.stats.calls, cached: cg.stats.cached, errors: cg.stats.errors, byPath: cg.stats.byPath });
  writeJson(RUNS_F, runs);
  console.log(`CoinGecko calls: ${cg.stats.calls} (cached ${cg.stats.cached}, errors ${cg.stats.errors})`, cg.stats.byPath);
}

const t0 = Date.now();
if (cmd === 'repair-chain') await repairChain(opt('audit', 100));
else if (cmd === 'discover-chain') await discoverChain(opt('from', 7), opt('to', 36), opt('per-day', 120));
else if (cmd === 'discover') await discover(opt('days', 36), opt('window', 4), opt('pages', 3));
else if (cmd === 'snapshot') await snapshot({ onlyMissing: args.includes('--only-missing') });
else if (cmd === 'backfill') await backfill(opt('per-cohort', 30));
else if (cmd === 'verify') await verify(opt('per-lp', 8));
else if (cmd === 'build') build();
else if (cmd === 'daily') {
  // Catch up on missed days: the megafilter index is complete for about a
  // week, so up to 6 days can be recovered without bias.
  const lastDiscover = readJson(RUNS_F, []).filter((r) => r.cmd === 'discover' || r.cmd === 'daily').map((r) => r.at).pop();
  const gapDays = lastDiscover ? (now - lastDiscover) / DAY + 0.1 : 1.1;
  await discover(opt('days', Math.min(6, Math.max(1.1, gapDays))), 1, opt('pages', 1));
  await snapshot();
  await backfill(opt('per-cohort', 30));
  await verify(opt('per-lp', 8));
  build();
} else {
  console.error('unknown command', cmd);
  process.exit(1);
}
if (cmd !== 'build') logRun(cmd);
console.log(`took ${((Date.now() - t0) / 1000).toFixed(0)}s`);
