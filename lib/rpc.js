// Minimal Solana JSON-RPC client (mainnet reads only).
import { launchpadFromAccounts } from './launchpads.js';

export const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';

export function rpcUrl() {
  return (process.env.SOLANA_RPC_URL || '').trim() || 'https://api.mainnet-beta.solana.com';
}

export async function rpc(method, params) {
  let lastErr;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch(rpcUrl(), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      });
      if (res.status === 429) throw Object.assign(new Error('RPC rate limited'), { retry: true });
      const j = await res.json();
      if (j.error) throw new Error(`RPC ${method}: ${j.error.message}`);
      return j.result;
    } catch (e) {
      lastErr = e;
      if (!e.retry && !/fetch failed|ETIMEDOUT|ECONNRESET/.test(String(e.message) + String(e.cause))) throw e;
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
    }
  }
  throw lastErr;
}

export async function getMint(mint) {
  const r = await rpc('getAccountInfo', [mint, { encoding: 'jsonParsed', commitment: 'confirmed' }]);
  const v = r && r.value;
  if (!v) return null;
  const parsed = v.data && v.data.parsed;
  if (!parsed || parsed.type !== 'mint') return { isMint: false, owner: v.owner };
  const info = parsed.info;
  return {
    isMint: true,
    owner: v.owner,
    tokenProgram: v.owner === TOKEN_2022_PROGRAM ? 'Token-2022' : v.owner === TOKEN_PROGRAM ? 'SPL Token' : v.owner,
    decimals: info.decimals,
    supply: info.supply,
    mintAuthority: info.mintAuthority || null,
    freezeAuthority: info.freezeAuthority || null,
    slot: r.context && r.context.slot,
  };
}

// Find the oldest transaction that touched the mint (its creation) and see
// which launchpad program it called. Pages back at most `maxPages` x 1000.
export async function findCreation(mint, { maxPages = 4 } = {}) {
  let before;
  let oldest = null;
  for (let page = 0; page < maxPages; page++) {
    const sigs = await rpc('getSignaturesForAddress', [mint, { limit: 1000, ...(before ? { before } : {}) }]);
    if (!sigs.length) break;
    oldest = sigs[sigs.length - 1];
    before = oldest.signature;
    if (sigs.length < 1000) {
      // Some launchpads (Bags, for one) create the mint in one transaction and
      // the bonding-curve pool in a later one, so look at the first few.
      const firstFew = sigs.slice(-4).reverse();
      let first = null;
      for (const s of firstFew) {
        const d = await describeTx(s.signature, mint);
        if (!first) first = d;
        if (d && d.launchpad) return { ...d, mintCreatedIn: first && first.signature !== d.signature ? first.signature : undefined };
      }
      return first;
    }
  }
  return oldest ? { tooManyTxs: true, checkedBack: oldest.blockTime } : null;
}

export async function describeTx(signature, mint) {
  const tx = await rpc('getTransaction', [signature, { encoding: 'json', maxSupportedTransactionVersion: 1, commitment: 'confirmed' }]);
  if (!tx) return null;
  const msg = tx.transaction.message;
  const keys = [...msg.accountKeys, ...((tx.meta.loadedAddresses || {}).writable || []), ...((tx.meta.loadedAddresses || {}).readonly || [])];
  const lp = launchpadFromAccounts(keys);
  const createdMint =
    (tx.meta.postTokenBalances || []).some((b) => b.mint === mint) ||
    keys.includes(mint);
  return {
    signature,
    blockTime: tx.blockTime,
    slot: tx.slot,
    launchpad: lp,
    touchesMint: createdMint,
  };
}

export async function tokenAccountsByOwner(owner) {
  const out = [];
  for (const programId of [TOKEN_PROGRAM, TOKEN_2022_PROGRAM]) {
    const r = await rpc('getTokenAccountsByOwner', [owner, { programId }, { encoding: 'jsonParsed', commitment: 'confirmed' }]);
    for (const a of r.value || []) {
      const info = a.account.data.parsed.info;
      const amt = info.tokenAmount;
      if (amt && Number(amt.amount) > 0) out.push({ mint: info.mint, uiAmount: amt.uiAmountString, program: programId === TOKEN_PROGRAM ? 'SPL Token' : 'Token-2022' });
    }
  }
  return out;
}
