// Turns raw ingest data into the compact summary the dashboard loads.
import {
  AGES,
  RESERVE_OPTIONS,
  TRADES_OPTIONS,
  DEFAULT_TH,
  BACKFILL_MIN_VOLUME,
  thKey,
  sortSnapshots,
  binnedCurve,
  backfillCurve,
  cohortRows,
  headline,
  weeklyNote,
  groupBy,
  utcDay,
} from './survival.js';
import { LAUNCHPADS } from './launchpads.js';

const r4 = (x) => (x === null ? null : Math.round(x * 10000) / 10000);
const slimRate = (r) => (r ? { k: r.k, n: r.n, p: r4(r.p), ci: r.ci.map(r4) } : null);

// CoinGecko's megafilter index holds every launchpad pool for about a week,
// then drops pools that died. Tokens first found through megafilter when
// already older than this are survivor-biased and kept out of the stats.
export const LATE_DAYS = 6;
export const isLate = (t) => t.src !== 'chain' && (t.f - t.t) / 86400 > LATE_DAYS;

export function buildSummary({ tokens, snapshots, backfill, verify, runs }) {
  const all = Object.entries(tokens).map(([m, t]) => ({ m, ...t }));
  const list = all.filter((t) => !isLate(t));
  const late = all.filter(isLate);
  const snaps = sortSnapshots(snapshots);
  const names = Object.fromEntries(LAUNCHPADS.map((l) => [l.id, l.name]));
  const byLp = groupBy(list, (t) => t.lp);

  const combos = {};
  for (const reserve of RESERVE_OPTIONS) {
    for (const trades of TRADES_OPTIONS) {
      const th = { reserve, trades };
      const heads = headline(list, snaps, backfill, th);
      const curves = {};
      for (const [lp, toks] of byLp) curves[lp] = binnedCurve(toks, snaps, th).map((c) => ({ a: c.a, b: c.b, ...slimRate(c) }));
      const cohorts = cohortRows(list, snaps, backfill, th).map((r) => ({
        lp: r.lp,
        day: r.day,
        n: r.n,
        obs: Object.fromEntries(AGES.map((N) => [N, slimRate(r.observed[N])])),
        bf: Object.fromEntries(AGES.map((N) => [N, slimRate(r.backfilled[N])])),
        now: { ...slimRate(r.now), age: r.now.meanAge === null ? null : Math.round(r.now.meanAge * 10) / 10 },
        grad: r.graduated,
      }));
      const head = {};
      for (const [lp, h] of Object.entries(heads)) {
        head[lp] = {
          tokens: h.tokens,
          obs: Object.fromEntries(AGES.map((N) => [N, slimRate(h.observed[N])])),
          survivorsGraduated7: slimRate(h.survivorsGraduated7),
        };
      }
      // Survivorship bias demo: same launchpad, same ages, two ways of sampling.
      const lateBins = binnedCurve(late.filter((t) => t.lp === 'pump-fun'), snaps, th);
      const chainBins = binnedCurve(list.filter((t) => t.lp === 'pump-fun' && t.src === 'chain'), snaps, th);
      const bias = chainBins
        .map((c, i) => ({ a: c.a, b: c.b, chain: slimRate(c), late: slimRate(lateBins[i]) }))
        .filter((x) => x.chain.n >= 10 && x.late.n >= 10);
      combos[thKey(th)] = { th, head, curves, cohorts, bias, note: weeklyNote(heads, names, { bias }) };
    }
  }

  const backfillCurves = {};
  for (const [lp, toks] of byLp) backfillCurves[lp] = backfillCurve(toks, backfill).map((c) => ({ d: c.d, ...slimRate(c) }));

  const ver = {};
  for (const lp of LAUNCHPADS) ver[lp.id] = { checked: 0, match: 0, mismatch: 0, skipped: 0, examples: [] };
  for (const [m, v] of Object.entries(verify)) {
    const t = tokens[m];
    if (!t || !ver[t.lp]) continue;
    const s = ver[t.lp];
    if (v.result === 'match' || v.result === 'mismatch') {
      s.checked++;
      s[v.result]++;
      if (s.examples.length < 3) s.examples.push({ mint: m, signature: v.signature, family: v.family, result: v.result });
    } else s.skipped++;
  }

  const launchDays = list.map((t) => t.t).sort((a, b) => a - b);
  const sampleSizes = {};
  for (const [lp, toks] of byLp) {
    const days = new Set(toks.map((t) => utcDay(t.t)));
    sampleSizes[lp] = { tokens: toks.length, days: days.size, backfilled: toks.filter((t) => backfill[t.m]).length, chain: toks.filter((t) => t.src === 'chain').length };
  }
  const totalCalls = runs.reduce((s, r) => s + (r.calls || 0), 0);

  return {
    generatedAt: Math.floor(Date.now() / 1000),
    defaultTh: thKey(DEFAULT_TH),
    reserveOptions: RESERVE_OPTIONS,
    tradesOptions: TRADES_OPTIONS,
    backfillMinVolume: BACKFILL_MIN_VOLUME,
    ages: AGES,
    launchpads: LAUNCHPADS.filter((l) => byLp.has(l.id)).map(({ id, name, color, program }) => ({ id, name, color, program })),
    launchRange: launchDays.length ? [utcDay(launchDays[0]), utcDay(launchDays[launchDays.length - 1])] : null,
    snapshots: snaps.map((s) => ({ at: s.at, tokens: Object.keys(s.obs).length, missing: Object.values(s.obs).filter((o) => o === null).length })),
    sampleSizes,
    sources: Object.fromEntries([...groupBy(list, (t) => t.src)].map(([k, v]) => [k, v.length])),
    excludedLate: { total: late.length, byLp: Object.fromEntries([...groupBy(late, (t) => t.lp)].map(([k, v]) => [k, v.length])), lateDays: LATE_DAYS },
    verification: ver,
    backfillCurves,
    combos,
    apiCalls: { total: totalCalls, runs: runs.length },
  };
}
