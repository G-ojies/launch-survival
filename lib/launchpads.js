// Launchpads we track. `dex` is the CoinGecko onchain DEX id for the
// launchpad's bonding-curve pool. `program` is the Solana program that
// creates the token's first pool; we check it on chain for a sample.
export const PROGRAMS = {
  pump: '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P',
  launchlab: 'LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj',
  dbc: 'dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN',
  moonit: 'MoonCVVNZFSYkqNXP6bxHLPL6QQJiMagDL3qcqUQTrG',
};

// LetsBonk launches go through Raydium LaunchLab with this platform config.
export const LETSBONK_PLATFORM_CONFIG = 'FfYek5vEz23cMkWsdJwG2oa6EphsvXSHrGpdALN4g6W1';

export const LAUNCHPADS = [
  { id: 'pump-fun', name: 'pump.fun', program: PROGRAMS.pump, color: '#2f9e6b' },
  { id: 'letsbonk-fun', name: 'LetsBonk', program: PROGRAMS.launchlab, platformConfig: LETSBONK_PLATFORM_CONFIG, color: '#e8862a' },
  { id: 'raydium-launchlab', name: 'Raydium LaunchLab (other)', program: PROGRAMS.launchlab, color: '#7b61d9' },
  { id: 'meteora-dbc', name: 'Meteora DBC', program: PROGRAMS.dbc, color: '#d64a7b' },
  { id: 'bags-fm', name: 'Bags', program: PROGRAMS.dbc, color: '#2b7bd6' },
  { id: 'moonit', name: 'Moonit', program: PROGRAMS.moonit, color: '#8a8f2a' },
];

export const BY_ID = Object.fromEntries(LAUNCHPADS.map((l) => [l.id, l]));

// Given the account keys of a token's creation transaction, say which
// launchpad program created it. Returns null when none of ours is present.
export function launchpadFromAccounts(keys) {
  const set = new Set(keys);
  if (set.has(PROGRAMS.pump)) return { program: PROGRAMS.pump, family: 'pump.fun' };
  if (set.has(PROGRAMS.launchlab)) {
    return {
      program: PROGRAMS.launchlab,
      family: set.has(LETSBONK_PLATFORM_CONFIG) ? 'Raydium LaunchLab (LetsBonk config)' : 'Raydium LaunchLab',
      letsbonk: set.has(LETSBONK_PLATFORM_CONFIG),
    };
  }
  if (set.has(PROGRAMS.dbc)) return { program: PROGRAMS.dbc, family: 'Meteora DBC' };
  if (set.has(PROGRAMS.moonit)) return { program: PROGRAMS.moonit, family: 'Moonit' };
  return null;
}

// Does an onchain result agree with the CoinGecko launchpad label?
export function agrees(lpId, onchain) {
  if (!onchain) return false;
  const lp = BY_ID[lpId];
  if (!lp || lp.program !== onchain.program) return false;
  if (lpId === 'letsbonk-fun') return !!onchain.letsbonk;
  if (lpId === 'raydium-launchlab') return !onchain.letsbonk;
  return true;
}
