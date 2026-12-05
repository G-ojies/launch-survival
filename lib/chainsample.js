// Unbiased sample of pump.fun launches straight from Solana.
//
// Every pump.fun `create` instruction passes the program's mint-authority
// PDA, and no other instruction does. So the signature history of that PDA
// is the list of pump.fun launches. To sample launches at a past time we
// find a block near that time, take its first signature as a cursor, read
// the PDA's signatures before it, and open a spread of those transactions
// to get the new mint.
import { rpc } from './rpc.js';
import { PROGRAMS } from './launchpads.js';

export const PUMP_MINT_AUTHORITY = 'TSLvdd1pWpHVjahSpsvCXUbgwsL3JAcvokwaKt1eokM';
const WSOL = 'So11111111111111111111111111111111111111112';

// Estimate the slot produced at unix time `ts`, then refine with getBlockTime.
export async function slotAt(ts) {
  const cur = await rpc('getSlot', [{ commitment: 'finalized' }]);
  const curT = await rpc('getBlockTime', [cur]);
  let rate = 2.5; // slots per second, refined below
  const probe = cur - 500000;
  const probeT = await blockTimeNear(probe);
  if (probeT) rate = 500000 / (curT - probeT.t);
  let slot = Math.round(cur - (curT - ts) * rate);
  for (let i = 0; i < 3; i++) {
    const b = await blockTimeNear(slot);
    if (!b) break;
    const diff = ts - b.t;
    if (Math.abs(diff) < 60) return b.slot;
    slot = Math.round(b.slot + diff * rate);
  }
  return slot;
}

async function blockTimeNear(slot) {
  for (let i = 0; i < 10; i++) {
    try {
      const t = await rpc('getBlockTime', [slot + i]);
      if (t) return { slot: slot + i, t };
    } catch {
      // skipped slot, try the next
    }
  }
  return null;
}

async function firstSignatureNear(slot) {
  for (let i = 0; i < 10; i++) {
    try {
      const b = await rpc('getBlock', [slot + i, { transactionDetails: 'signatures', rewards: false, maxSupportedTransactionVersion: 1, commitment: 'finalized' }]);
      if (b && b.signatures && b.signatures.length) return b.signatures[0];
    } catch {
      // skipped slot
    }
  }
  return null;
}

// Sample up to `count` pump.fun launches made just before unix time `ts`.
// Takes every `stride`-th create so the sample spans a few minutes.
export async function samplePumpLaunches(ts, { count = 20, stride = 3 } = {}) {
  const slot = await slotAt(ts);
  const cursor = await firstSignatureNear(slot);
  if (!cursor) return [];
  const sigs = (await rpc('getSignaturesForAddress', [PUMP_MINT_AUTHORITY, { limit: Math.min(1000, count * stride + 10), before: cursor }])).filter((s) => !s.err);
  const picked = sigs.filter((_, i) => i % stride === 0).slice(0, count);
  const out = [];
  for (const s of picked) {
    try {
      const tx = await rpc('getTransaction', [s.signature, { encoding: 'json', maxSupportedTransactionVersion: 1, commitment: 'finalized' }]);
      if (!tx) continue;
      const keys = [...tx.transaction.message.accountKeys, ...((tx.meta.loadedAddresses || {}).writable || []), ...((tx.meta.loadedAddresses || {}).readonly || [])];
      if (!keys.includes(PROGRAMS.pump)) continue;
      const mint = (tx.meta.postTokenBalances || []).map((b) => b.mint).find((m) => m !== WSOL);
      if (!mint) continue;
      out.push({ mint, t: tx.blockTime, signature: s.signature, slot: tx.slot });
    } catch (e) {
      // skip this one; a public RPC hiccup should not stop the run
    }
  }
  return out;
}
