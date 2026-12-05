// GET /api/check?mint=<address>
// Reads the mint account on chain, finds its creation transaction and the
// launchpad program it called, and fetches current liquidity from CoinGecko.
import { getMint, findCreation } from '../lib/rpc.js';
import { tokensMulti } from '../lib/cg.js';
import { BY_ID } from '../lib/launchpads.js';
import { BASE58, send, tokenState } from './_util.js';

export default async function handler(req, res) {
  const mint = String(req.query.mint || '').trim();
  if (!BASE58.test(mint)) return send(res, 400, { error: 'Not a valid Solana address.' });
  const out = { mint, fetchedAt: new Date().toISOString() };
  const [onchain, creation, cg] = await Promise.allSettled([
    getMint(mint),
    findCreation(mint, { maxPages: 6 }),
    tokensMulti([mint], { ttlMs: 60_000 }),
  ]);
  out.onchain = onchain.status === 'fulfilled' ? onchain.value : { error: String(onchain.reason?.message || onchain.reason) };
  if (out.onchain && out.onchain.isMint === false) return send(res, 200, { ...out, error: 'That address is not a token mint.' });
  out.creation = creation.status === 'fulfilled' ? creation.value : { error: String(creation.reason?.message || creation.reason) };
  out.coingecko = cg.status === 'fulfilled' ? tokenState(cg.value, mint) : { error: String(cg.reason?.message || cg.reason) };
  const launchDex = out.coingecko?.topPools?.map((p) => p.dex).find((d) => BY_ID[d]);
  out.launchpadLabel = launchDex ? BY_ID[launchDex].name : null;
  send(res, 200, out, 60);
}
