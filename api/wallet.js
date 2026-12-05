// GET /api/wallet?owner=<address>
// Lists the SPL and Token-2022 balances of a wallet (Solana RPC) and checks
// up to 60 of them against CoinGecko's current liquidity data.
import { tokenAccountsByOwner } from '../lib/rpc.js';
import { tokensMulti } from '../lib/cg.js';
import { BY_ID } from '../lib/launchpads.js';
import { BASE58, send, tokenState } from './_util.js';

export default async function handler(req, res) {
  const owner = String(req.query.owner || '').trim();
  if (!BASE58.test(owner)) return send(res, 400, { error: 'Not a valid Solana address.' });
  let holdings;
  try {
    // Very large wallets can take longer than a serverless function may run.
    holdings = await Promise.race([
      tokenAccountsByOwner(owner),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timed out reading token accounts (very large wallet?)')), 20000)),
    ]);
  } catch (e) {
    return send(res, 502, { error: 'Solana RPC error: ' + e.message });
  }
  const mints = [...new Set(holdings.map((h) => h.mint))].slice(0, 60);
  const states = {};
  for (let i = 0; i < mints.length; i += 30) {
    const chunk = mints.slice(i, i + 30);
    try {
      const r = await tokensMulti(chunk, { ttlMs: 120_000 });
      for (const m of chunk) states[m] = tokenState(r, m);
    } catch (e) {
      for (const m of chunk) states[m] = { error: e.message };
    }
  }
  const tokens = holdings.map((h) => {
    const s = states[h.mint];
    const lpDex = s?.topPools?.map((p) => p.dex).find((d) => BY_ID[d]);
    return { ...h, checked: h.mint in states, state: s || null, launchpad: lpDex ? BY_ID[lpDex].name : null };
  });
  send(res, 200, { owner, fetchedAt: new Date().toISOString(), totalHoldings: holdings.length, checkedLimit: 60, tokens });
}
