// CoinGecko client. One switch: pro API when COINGECKO_API_KEY is set,
// keyless public endpoints otherwise. Keys never leave the server.
//
// Pro:     https://pro-api.coingecko.com/api/v3  (onchain paths under /onchain)
// Keyless: https://api.geckoterminal.com/api/v2 (same CoinGecko onchain data)
//          https://api.coingecko.com/api/v3
//
// Optional disk cache (ingest only) so reruns cost no calls, and a call counter.

import { createHash } from 'node:crypto';

const PRO_BASE = 'https://pro-api.coingecko.com/api/v3';
const GT_BASE = 'https://api.geckoterminal.com/api/v2';
const PUBLIC_BASE = 'https://api.coingecko.com/api/v3';

export const stats = { calls: 0, cached: 0, errors: 0, byPath: {} };

function key() {
  return (process.env.COINGECKO_API_KEY || '').trim();
}

export function mode() {
  return key() ? 'pro' : 'keyless';
}

// path is an onchain path like "/networks/solana/new_pools?page=1"
export function onchainUrl(path) {
  return key() ? `${PRO_BASE}/onchain${path}` : `${GT_BASE}${path}`;
}

export function coinsUrl(path) {
  return key() ? `${PRO_BASE}${path}` : `${PUBLIC_BASE}${path}`;
}

// Megafilter exists only on the pro API.
export function megafilterUrl(params) {
  if (!key()) throw new Error('megafilter needs COINGECKO_API_KEY');
  return `${PRO_BASE}/onchain/pools/megafilter?${new URLSearchParams(params)}`;
}

// Simple pacing: at most `concurrency` requests in flight, min gap between starts.
const pace = { inFlight: 0, queue: [], lastStart: 0 };
function limits() {
  return key() ? { concurrency: 6, gapMs: 200 } : { concurrency: 1, gapMs: 7000 };
}
async function slot() {
  const { concurrency, gapMs } = limits();
  while (pace.inFlight >= concurrency) await new Promise((r) => pace.queue.push(r));
  pace.inFlight++;
  const wait = pace.lastStart + gapMs - Date.now();
  pace.lastStart = Math.max(Date.now(), pace.lastStart + gapMs);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
}
function release() {
  pace.inFlight--;
  const next = pace.queue.shift();
  if (next) next();
}

let diskCache = null; // { get(k), set(k, v) } installed by the ingest script
export function useDiskCache(cache) {
  diskCache = cache;
}

// Short in-memory cache for serverless routes.
const mem = new Map();

export async function getJson(url, { cacheKey, ttlMs = 0 } = {}) {
  const ck = cacheKey || url;
  if (ttlMs) {
    const hit = mem.get(ck);
    if (hit && hit.exp > Date.now()) return hit.v;
  }
  if (diskCache) {
    const hit = await diskCache.get(hash(ck));
    if (hit !== undefined) {
      stats.cached++;
      return hit;
    }
  }
  const headers = { accept: 'application/json' };
  if (key() && url.startsWith(PRO_BASE)) headers['x-cg-pro-api-key'] = key();
  let lastErr;
  for (let attempt = 0; attempt < 5; attempt++) {
    await slot();
    let res;
    try {
      stats.calls++;
      const p = new URL(url).pathname.replace(/\/[1-9A-HJ-NP-Za-km-z]{32,44}(,[1-9A-HJ-NP-Za-km-z]{32,44})*/g, '/:addr');
      stats.byPath[p] = (stats.byPath[p] || 0) + 1;
      res = await fetch(url, { headers });
    } catch (e) {
      lastErr = e;
      release();
      await sleep(1000 * (attempt + 1));
      continue;
    }
    release();
    if (res.status === 429 || res.status >= 500) {
      lastErr = new Error(`HTTP ${res.status}`);
      await sleep((key() ? 3000 : 30000) * (attempt + 1));
      continue;
    }
    if (!res.ok) {
      stats.errors++;
      const body = await res.text();
      const err = new Error(`HTTP ${res.status} for ${redact(url)}: ${body.slice(0, 200)}`);
      err.status = res.status;
      throw err;
    }
    const v = await res.json();
    if (ttlMs) mem.set(ck, { v, exp: Date.now() + ttlMs });
    if (diskCache) await diskCache.set(hash(ck), v);
    return v;
  }
  stats.errors++;
  throw lastErr;
}

function hash(s) {
  return createHash('sha1').update(s).digest('hex');
}
function redact(u) {
  return u.replace(/x_cg_pro_api_key=[^&]+/, 'x_cg_pro_api_key=***');
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- Typed helpers -------------------------------------------------------

// Token info for up to 30 mints, with their top pools.
export async function tokensMulti(mints, opts) {
  const url = onchainUrl(`/networks/solana/tokens/multi/${mints.join(',')}?include=top_pools`);
  return getJson(url, opts);
}

export async function tokenPools(mint, opts) {
  return getJson(onchainUrl(`/networks/solana/tokens/${mint}/pools?page=1`), opts);
}

export async function tokenInfo(mint, opts) {
  return getJson(onchainUrl(`/networks/solana/tokens/${mint}/info`), opts);
}

export async function newPools(page = 1, opts) {
  return getJson(onchainUrl(`/networks/solana/new_pools?page=${page}&include=base_token,dex`), opts);
}

export async function poolOhlcvHour(pool, { beforeTs, limit = 1000 } = {}, opts) {
  const q = new URLSearchParams({ aggregate: '1', limit: String(limit), currency: 'usd' });
  if (beforeTs) q.set('before_timestamp', String(beforeTs));
  return getJson(onchainUrl(`/networks/solana/pools/${pool}/ohlcv/hour?${q}`), opts);
}

export async function megafilter(params, opts) {
  return getJson(megafilterUrl({ networks: 'solana', ...params }), opts);
}
