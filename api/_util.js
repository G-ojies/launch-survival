export const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function send(res, status, body, maxAge = 0) {
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', maxAge ? `public, s-maxage=${maxAge}, stale-while-revalidate=${maxAge * 4}` : 'no-store');
  res.status(status).send(JSON.stringify(body));
}

// Pull a token's current state out of a tokens/multi response.
export function tokenState(r, mint) {
  const tk = (r.data || []).find((d) => d.attributes.address === mint);
  if (!tk) return null;
  const a = tk.attributes;
  const pools = new Map((r.included || []).map((p) => [p.id, p]));
  let trades24h = 0;
  const top = [];
  for (const ref of tk.relationships?.top_pools?.data || []) {
    const p = pools.get(ref.id);
    if (!p) continue;
    const h = p.attributes.transactions?.h24 || {};
    trades24h += (h.buys || 0) + (h.sells || 0);
    top.push({
      address: p.attributes.address,
      dex: p.relationships?.dex?.data?.id || null,
      reserveUsd: Number(p.attributes.reserve_in_usd || 0),
      createdAt: p.attributes.pool_created_at,
      trades24h: (h.buys || 0) + (h.sells || 0),
    });
  }
  const lpd = a.launchpad_details || null;
  return {
    name: a.name,
    symbol: a.symbol,
    priceUsd: a.price_usd ? Number(a.price_usd) : null,
    reserveUsd: Number(a.total_reserve_in_usd || 0),
    volume24hUsd: Number(a.volume_usd?.h24 || 0),
    trades24h,
    graduated: lpd ? !!lpd.completed : null,
    graduationPct: lpd ? lpd.graduation_percentage : null,
    migratedTo: lpd ? lpd.migrated_destination_pool_address : null,
    topPools: top,
  };
}

// Every pool CoinGecko lists for a token (tokens/{mint}/pools, first page),
// with each pool's own reserve. This can include pools that are missing from
// the token's top_pools, such as the AMM pool a token migrated to.
export function poolList(r) {
  return (r?.data || []).map((p) => {
    const a = p.attributes || {};
    const h = a.transactions?.h24 || {};
    return {
      address: a.address,
      dex: p.relationships?.dex?.data?.id || null,
      reserveUsd: Number(a.reserve_in_usd || 0),
      createdAt: a.pool_created_at,
      trades24h: (h.buys || 0) + (h.sells || 0),
    };
  });
}
