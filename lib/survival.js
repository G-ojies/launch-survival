// Survival math. Pure functions, no I/O, unit tested in test/.
//
// Inputs
//   tokens:    [{ m, lp, t }]  m = mint, lp = launchpad id, t = launch time (unix s)
//   snapshots: [{ at, obs }]   obs[m] = [reserveUsd, trades24h, graduated] or null
//                              (null = we asked CoinGecko and it had no pool data)
//   backfill:  { [m]: { d1, d7, d30 } }  USD volume traded in the 24h window
//                              starting N days after launch (from hourly OHLCV),
//                              null if that window has not happened yet.

export const DAY = 86400;
export const AGES = [1, 7, 30];

export const RESERVE_OPTIONS = [1000, 5000, 20000];
export const TRADES_OPTIONS = [1, 10, 100];
export const DEFAULT_TH = { reserve: 1000, trades: 10 };
export const BACKFILL_MIN_VOLUME = 1000;

export function thKey(th) {
  return `r${th.reserve}_t${th.trades}`;
}

// "Real liquidity": at least `reserve` USD across the token's pools AND at
// least `trades` buys + sells in the last 24h.
export function isAlive(o, th) {
  if (!o) return false;
  return o[0] >= th.reserve && o[1] >= th.trades;
}

export function ageDays(token, at) {
  return (at - token.t) / DAY;
}

// Status of a token in the 1-day-wide age window [N, N+1). Returns
// undefined when no snapshot fell in that window, else true/false.
export function statusAtAge(token, snapshots, N, th) {
  for (const s of snapshots) {
    if (!(token.m in s.obs)) continue;
    const a = ageDays(token, s.at);
    if (a >= N && a < N + 1) return isAlive(s.obs[token.m], th);
  }
  return undefined;
}

export function latestStatus(token, snapshots, th) {
  for (let i = snapshots.length - 1; i >= 0; i--) {
    const s = snapshots[i];
    if (token.m in s.obs) return { alive: isAlive(s.obs[token.m], th), age: ageDays(token, s.at), o: s.obs[token.m] };
  }
  return undefined;
}

export function backfillAlive(token, backfill, N, minVolume = BACKFILL_MIN_VOLUME) {
  const b = backfill[token.m];
  if (!b) return undefined;
  const v = b[`d${N}`];
  if (v === null || v === undefined) return undefined;
  return v >= minVolume;
}

// 95% Wilson score interval for k successes out of n.
export function wilson(k, n, z = 1.96) {
  if (!n) return [0, 0];
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n);
  const r = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [Math.max(0, (c - r) / d), Math.min(1, (c + r) / d)];
}

export function rate(k, n) {
  return { k, n, p: n ? k / n : null, ci: wilson(k, n) };
}

export function utcDay(t) {
  return new Date(t * 1000).toISOString().slice(0, 10);
}

// Snapshots must be sorted by time for statusAtAge to pick the first one.
export function sortSnapshots(snapshots) {
  return [...snapshots].sort((a, b) => a.at - b.at);
}

// Observed survival curve: for each whole age d in 0..maxAge, the share of
// tokens seen in age window [d, d+1) that were alive.
export function observedCurve(tokens, snapshots, th, maxAge = 30) {
  const out = [];
  for (let d = 0; d <= maxAge; d++) {
    let k = 0;
    let n = 0;
    for (const tk of tokens) {
      const s = statusAtAge(tk, snapshots, d, th);
      if (s === undefined) continue;
      n++;
      if (s) k++;
    }
    out.push({ d, ...rate(k, n) });
  }
  return out;
}

export function backfillCurve(tokens, backfill, minVolume = BACKFILL_MIN_VOLUME) {
  return AGES.map((N) => {
    let k = 0;
    let n = 0;
    for (const tk of tokens) {
      const s = backfillAlive(tk, backfill, N, minVolume);
      if (s === undefined) continue;
      n++;
      if (s) k++;
    }
    return { d: N, ...rate(k, n) };
  });
}

export function groupBy(arr, f) {
  const m = new Map();
  for (const x of arr) {
    const k = f(x);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(x);
  }
  return m;
}

// One row per (launchpad, UTC launch day).
export function cohortRows(tokens, snapshots, backfill, th) {
  const rows = [];
  for (const [key, list] of groupBy(tokens, (t) => `${t.lp}|${utcDay(t.t)}`)) {
    const [lp, day] = key.split('|');
    const row = { lp, day, n: list.length, observed: {}, backfilled: {}, now: null, graduated: 0 };
    for (const N of AGES) {
      let k = 0;
      let n = 0;
      let bk = 0;
      let bn = 0;
      for (const tk of list) {
        const s = statusAtAge(tk, snapshots, N, th);
        if (s !== undefined) {
          n++;
          if (s) k++;
        }
        const b = backfillAlive(tk, backfill, N);
        if (b !== undefined) {
          bn++;
          if (b) bk++;
        }
      }
      row.observed[N] = rate(k, n);
      row.backfilled[N] = rate(bk, bn);
    }
    let nk = 0;
    let nn = 0;
    let ages = 0;
    for (const tk of list) {
      const s = latestStatus(tk, snapshots, th);
      if (!s) continue;
      nn++;
      ages += s.age;
      if (s.alive) nk++;
      if (s.o && s.o[2]) row.graduated++;
    }
    row.now = { ...rate(nk, nn), meanAge: nn ? ages / nn : null };
    rows.push(row);
  }
  rows.sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : a.lp.localeCompare(b.lp)));
  return rows;
}

// Pooled headline per launchpad: observed survival at 1, 7, 30 days.
export function headline(tokens, snapshots, backfill, th) {
  const out = {};
  for (const [lp, list] of groupBy(tokens, (t) => t.lp)) {
    const h = { lp, tokens: list.length, observed: {}, backfilled: {} };
    for (const N of AGES) {
      let k = 0;
      let n = 0;
      for (const tk of list) {
        const s = statusAtAge(tk, snapshots, N, th);
        if (s === undefined) continue;
        n++;
        if (s) k++;
      }
      h.observed[N] = rate(k, n);
    }
    for (const r of backfillCurve(list, backfill)) h.backfilled[r.d] = r;
    // Of the tokens alive at 7 days, how many had left the bonding curve?
    let alive7 = 0;
    let grad7 = 0;
    for (const tk of list) {
      for (const s of snapshots) {
        if (!(tk.m in s.obs)) continue;
        const a = ageDays(tk, s.at);
        if (a >= 7 && a < 8) {
          if (isAlive(s.obs[tk.m], th)) {
            alive7++;
            if (s.obs[tk.m][2]) grad7++;
          }
          break;
        }
      }
    }
    h.survivorsGraduated7 = rate(grad7, alive7);
    out[lp] = h;
  }
  return out;
}

// ---- "What this means": template text from computed numbers only. -------

export function pct(p, digits = 1) {
  if (p === null || p === undefined) return 'n/a';
  const v = p * 100;
  if (v > 0 && v < 0.1) return '<0.1%';
  return `${v.toFixed(digits)}%`;
}

export function per1000(p) {
  return p === null ? 'n/a' : String(Math.round(p * 1000));
}

// heads: output of headline(); names: { lpId: display name }
export function weeklyNote(heads, names, { minN = 30, bias = [] } = {}) {
  const lines = [];
  const rows = Object.values(heads)
    .map((h) => ({ lp: h.lp, name: names[h.lp] || h.lp, r7: h.observed[7], r1: h.observed[1], r30: h.observed[30], g7: h.survivorsGraduated7, b1: h.backfilled[1], b7: h.backfilled[7] }))
    .filter((r) => r.r7 && r.r7.n >= minN);
  if (!rows.length) {
    lines.push(`Not enough 7-day observations yet (need at least ${minN} per launchpad).`);
    return lines;
  }
  rows.sort((a, b) => b.r7.p - a.r7.p);
  const best = rows[0];
  const worst = rows[rows.length - 1];
  lines.push(
    rows.length > 1
      ? `${best.name} had the best 7-day survival: ${best.r7.k} of ${best.r7.n} sampled launches (${pct(best.r7.p)}) still had real liquidity a week in.`
      : `On ${best.name}, ${best.r7.k} of ${best.r7.n} sampled launches (${pct(best.r7.p)}) still had real liquidity a week in.`
  );
  if (rows.length > 1 && worst.lp !== best.lp) {
    const ratio = worst.r7.p > 0 ? best.r7.p / worst.r7.p : null;
    lines.push(
      `${worst.name} was lowest at ${pct(worst.r7.p)} (${worst.r7.k} of ${worst.r7.n})` +
        (ratio ? `, so a ${best.name} launch was ${ratio.toFixed(1)}x as likely to still be trading.` : ', with no survivors in the sample.')
    );
  }
  const total = rows.reduce((s, r) => s + r.r7.n, 0);
  const alive = rows.reduce((s, r) => s + r.r7.k, 0);
  const day1 = Object.values(heads)
    .filter((h) => h.observed[1] && h.observed[1].n >= minN)
    .map((h) => ({ name: names[h.lp] || h.lp, r: h.observed[1] }))
    .sort((a, b) => b.r.p - a.r.p);
  if (day1.length > 1) {
    const hi = day1[0];
    const lo = day1[day1.length - 1];
    lines.push(
      `One day after launch, ${hi.name} kept the most launches alive (${pct(hi.r.p)}, ${hi.r.k} of ${hi.r.n}) and ${lo.name} the fewest (${pct(lo.r.p)}, ${lo.r.k} of ${lo.r.n}).`
    );
  }
  if (rows.length > 1) lines.push(`Across all ${total} launches observed at 7 days, ${per1000(alive / total)} in every 1,000 survived.`);
  const drops = rows
    .filter((r) => r.r1 && r.r1.n >= minN && r.r1.p > 0)
    .map((r) => ({ ...r, drop: 1 - r.r7.p / r.r1.p }))
    .filter((r) => r.drop > 0)
    .sort((a, b) => b.drop - a.drop);
  if (drops.length) {
    const d = drops[0];
    lines.push(
      `Survival keeps falling after day one: on ${d.name}, ${pct(d.r1.p)} were alive at 1 day but only ${pct(d.r7.p)} at 7 days (different cohorts, same rule).`
    );
  }
  const grads = rows.filter((r) => r.g7 && r.g7.n >= 5).sort((a, b) => b.g7.p - a.g7.p);
  if (grads.length) {
    const g = grads[0];
    lines.push(`On ${g.name}, ${pct(g.g7.p, 0)} of 7-day survivors (${g.g7.k} of ${g.g7.n}) had graduated from the bonding curve to an AMM pool.`);
  }
  const b = bias.filter((x) => x.chain.p !== null && x.late.p !== null).sort((x, y) => y.late.n + y.chain.n - (x.late.n + x.chain.n))[0];
  if (b && b.late.p > b.chain.p) {
    const ratio = b.chain.p > 0 ? `${(b.late.p / b.chain.p).toFixed(1)}x` : 'far';
    lines.push(
      `Sampling matters: pump.fun launches picked from a live pool index at ${b.a} to ${b.b} days old look ${ratio} healthier (${pct(b.late.p)} alive) than launches picked from Solana itself at the same age (${pct(b.chain.p)}), because dead pools drop out of the index.`
    );
  }
  const small = Object.values(heads).filter((h) => !h.observed[7] || h.observed[7].n < minN).map((h) => names[h.lp] || h.lp);
  if (small.length) lines.push(`Too few 7-day observations to rank: ${small.join(', ')}.`);
  return lines;
}

// Age bins for the curve chart. Single days early on, wider bins later so
// each point has enough tokens behind it.
export const AGE_BINS = [[0, 1], [1, 2], [2, 3], [3, 5], [5, 7], [7, 10], [10, 14], [14, 21], [21, 31]];

// Like observedCurve but over age bins [a, b): each token counts once per
// bin, using its first snapshot inside the bin.
export function binnedCurve(tokens, snapshots, th, bins = AGE_BINS) {
  return bins.map(([a, b]) => {
    let k = 0;
    let n = 0;
    for (const tk of tokens) {
      for (const s of snapshots) {
        if (!(tk.m in s.obs)) continue;
        const age = ageDays(tk, s.at);
        if (age >= a && age < b) {
          n++;
          if (isAlive(s.obs[tk.m], th)) k++;
          break;
        }
      }
    }
    return { a, b, ...rate(k, n) };
  });
}
