// Hand-rolled SVG charts. Every function returns an SVG string with colors
// resolved from `theme`, so the same SVG can be exported to PNG as is.

export const THEMES = {
  light: { bg: '#ffffff', panel: '#f6f6f3', ink: '#191919', ink2: '#5f5f5a', grid: '#e4e4de', accent: '#257de0', band: 'rgba(37,125,224,0.16)', muted: '#9a9a93', warn: '#c2410c' },
  dark: { bg: '#161616', panel: '#1f1f1e', ink: '#efefef', ink2: '#a5a5a0', grid: '#33332f', accent: '#338ced', band: 'rgba(51,140,237,0.22)', muted: '#77776f', warn: '#f59e0b' },
};
const FONT = "font-family='Inter, ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif'";
const MIN_N = 10; // points with fewer observations are drawn hollow and faint

export function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
export function pct(p, d = 1) {
  if (p === null || p === undefined) return 'n/a';
  const v = p * 100;
  if (v > 0 && v < 0.1) return '<0.1%';
  return v.toFixed(d) + '%';
}
export function per1000(p) {
  if (p === null || p === undefined) return 'n/a';
  const v = p * 1000;
  return v < 10 && v > 0 ? v.toFixed(1) : String(Math.round(v));
}

// Log scale for survival shares. Floor at 0.1%; zeros sit on the floor.
const LOG_MIN = 0.001;
function ylog(p, top, h) {
  const v = Math.max(LOG_MIN, Math.min(1, p));
  const t = (Math.log10(v) - Math.log10(LOG_MIN)) / (0 - Math.log10(LOG_MIN));
  return top + h - t * h;
}

// Small multiples: one survival curve per launchpad, shared log y axis.
export function curvesSvg(summary, key, theme, { width = 960, cols = 3 } = {}) {
  const combo = summary.combos[key];
  const lps = summary.launchpads;
  const rows = Math.ceil(lps.length / cols);
  const pw = width / cols;
  const ph = 220;
  const m = { l: 46, r: 14, t: 34, b: 40 };
  const W = width;
  const H = rows * ph + 8;
  let s = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${W} ${H}' width='${W}' height='${H}' ${FONT} role='img' aria-label='Survival curves by launchpad'>`;
  s += `<rect width='${W}' height='${H}' fill='${theme.bg}'/>`;
  lps.forEach((lp, i) => {
    const x0 = (i % cols) * pw;
    const y0 = Math.floor(i / cols) * ph;
    const iw = pw - m.l - m.r;
    const ih = ph - m.t - m.b;
    const X = (d) => x0 + m.l + (d / 30) * iw;
    const Y = (p) => ylog(p, y0 + m.t, ih);
    const curve = (combo.curves[lp.id] || []).filter((c) => c.n > 0);
    const h7 = combo.head[lp.id]?.obs?.[7];
    s += `<text x='${x0 + m.l}' y='${y0 + 18}' font-size='13' font-weight='600' fill='${theme.ink}'>${esc(lp.name)}</text>`;
    if (h7 && h7.n) s += `<text x='${x0 + pw - m.r}' y='${y0 + 18}' font-size='11' text-anchor='end' fill='${theme.ink2}'>7d: ${pct(h7.p)} (n=${h7.n})</text>`;
    for (const g of [1, 0.1, 0.01, 0.001]) {
      const y = Y(g);
      s += `<line x1='${X(0)}' x2='${X(30)}' y1='${y}' y2='${y}' stroke='${theme.grid}' stroke-width='1'/>`;
      s += `<text x='${X(0) - 6}' y='${y + 3.5}' font-size='10' text-anchor='end' fill='${theme.ink2}'>${g === 0.001 ? '≤0.1%' : pct(g, g < 0.01 ? 1 : 0)}</text>`;
    }
    s += `<text x='${X(30)}' y='${y0 + ph - m.b + 28}' font-size='10' text-anchor='end' fill='${theme.ink2}'>days since launch</text>`;
    for (const d of [0, 1, 7, 14, 30]) {
      s += `<text x='${X(d)}' y='${y0 + ph - m.b + 16}' font-size='10' text-anchor='middle' fill='${theme.ink2}'>${d}</text>`;
    }
    // CI band and line over bins with enough data
    const mid = (c) => (c.a + c.b) / 2;
    const good = curve.filter((c) => c.n >= MIN_N);
    if (good.length > 1) {
      const up = good.map((c) => `${X(mid(c))},${Y(c.ci[1])}`);
      const lo = good.map((c) => `${X(mid(c))},${Y(c.ci[0])}`).reverse();
      s += `<polygon points='${[...up, ...lo].join(' ')}' fill='${theme.band}' stroke='none'/>`;
      s += `<polyline points='${good.map((c) => `${X(mid(c))},${Y(c.p)}`).join(' ')}' fill='none' stroke='${theme.accent}' stroke-width='2' stroke-linejoin='round'/>`;
    }
    for (const c of curve) {
      const faint = c.n < MIN_N;
      const tip = `${lp.name}, ${c.a} to ${c.b} days old: ${c.k} of ${c.n} alive (${pct(c.p)}), 95% CI ${pct(c.ci[0])} to ${pct(c.ci[1])}`;
      s += `<g data-tip='${esc(tip)}'><title>${esc(tip)}</title><rect x='${X(c.a)}' y='${y0 + m.t}' width='${X(c.b) - X(c.a)}' height='${ih}' fill='transparent'/>`;
      s += `<circle cx='${X(mid(c))}' cy='${Y(c.p)}' r='${faint ? 2.5 : 4}' fill='${faint ? theme.bg : theme.accent}' stroke='${faint ? theme.muted : theme.bg}' stroke-width='${faint ? 1.2 : 1.5}'/></g>`;
    }
    if (!curve.length) s += `<text x='${x0 + pw / 2}' y='${y0 + ph / 2}' font-size='12' text-anchor='middle' fill='${theme.ink2}'>No observations yet</text>`;
  });
  s += `</svg>`;
  return s;
}

// Horizontal bars: observed survival at one age, one row per launchpad.
export function barsSvg(summary, key, age, theme, { width = 960 } = {}) {
  const combo = summary.combos[key];
  const rows = summary.launchpads
    .map((lp) => ({ lp, r: combo.head[lp.id]?.obs?.[age] }))
    .filter((x) => x.r && x.r.n >= MIN_N)
    .sort((a, b) => b.r.p - a.r.p);
  const few = summary.launchpads.filter((lp) => !rows.some((x) => x.lp.id === lp.id)).map((lp) => lp.name);
  const rh = 34;
  const m = { l: 190, r: 210, t: 30, b: 30 };
  const H = m.t + rows.length * rh + m.b + (few.length ? 18 : 0);
  const iw = width - m.l - m.r;
  const maxV = Math.max(0.01, ...rows.map((x) => Math.min(x.r.ci[1], x.r.p * 2 + 0.01)));
  const axis = niceTicks(maxV);
  const niceMax = axis.max;
  const X = (p) => m.l + (Math.min(p, niceMax) / niceMax) * iw;
  let s = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${width} ${H}' width='${width}' height='${H}' ${FONT} role='img' aria-label='Survival at ${age} days by launchpad'>`;
  s += `<rect width='${width}' height='${H}' fill='${theme.bg}'/>`;
  s += `<text x='${m.l}' y='18' font-size='12' fill='${theme.ink2}'>Share of launches with real liquidity at ${age} day${age > 1 ? 's' : ''} old (observed). Whisker = 95% interval.</text>`;
  for (const v of axis.ticks) {
    s += `<line x1='${X(v)}' x2='${X(v)}' y1='${m.t}' y2='${H - m.b}' stroke='${theme.grid}'/>`;
    s += `<text x='${X(v)}' y='${H - m.b + 15}' font-size='10' text-anchor='middle' fill='${theme.ink2}'>${pct(v, axis.decimals)}</text>`;
  }
  rows.forEach(({ lp, r }, i) => {
    const y = m.t + i * rh + 6;
    const bh = rh - 14;
    const w = Math.max(0, X(r.p) - m.l);
    const tip = `${lp.name}: ${r.k} of ${r.n} alive at ${age}d (${pct(r.p)}), 95% CI ${pct(r.ci[0])} to ${pct(r.ci[1])}`;
    s += `<text x='${m.l - 10}' y='${y + bh / 2 + 4}' font-size='13' text-anchor='end' fill='${theme.ink}'>${esc(lp.name)}</text>`;
    s += `<rect x='${m.l}' y='${y}' width='${w}' height='${bh}' rx='3' fill='${theme.accent}' data-tip='${esc(tip)}'><title>${esc(tip)}</title></rect>`;
    s += `<line x1='${X(r.ci[0])}' x2='${X(r.ci[1])}' y1='${y + bh / 2}' y2='${y + bh / 2}' stroke='${theme.ink}' stroke-width='1.5'/>`;
    s += `<text x='${width - m.r + 10}' y='${y + bh / 2 + 4}' font-size='12' fill='${theme.ink}'><tspan font-weight='600'>${per1000(r.p)} in 1,000</tspan><tspan fill='${theme.ink2}'>  (${r.k}/${r.n})</tspan></text>`;
  });
  if (few.length) s += `<text x='${m.l}' y='${H - 4}' font-size='11' fill='${theme.ink2}'>Fewer than ${MIN_N} tokens observed at this age so far: ${esc(few.join(', '))}</text>`;
  s += `</svg>`;
  return s;
}

// Axis ticks for a share axis (0 to max). The step is 1, 2 or 5 times a
// power of ten, so every tick is a round percentage and the labels never
// skip a value through rounding. Returns at most 6 intervals.
export function niceTicks(maxV, maxIntervals = 5) {
  const v = Math.min(1, Math.max(1e-6, maxV));
  let step = 1;
  for (let e = -5; e <= 0; e++) {
    const found = [1, 2, 5].map((m) => m * 10 ** e).find((st) => Math.ceil(v / st - 1e-9) <= maxIntervals);
    if (found) {
      step = found;
      break;
    }
  }
  const n = Math.max(1, Math.ceil(v / step - 1e-9));
  const round = (x) => Number(x.toPrecision(12));
  const ticks = Array.from({ length: n + 1 }, (_, i) => round(i * step));
  const stepPct = round(step * 100);
  const decimals = stepPct >= 1 ? 0 : Math.min(3, Math.ceil(-Math.log10(stepPct) - 1e-9));
  return { max: ticks[n], step, ticks, decimals };
}

function niceCeil(v) {
  const steps = [0.005, 0.01, 0.02, 0.04, 0.05, 0.1, 0.2, 0.25, 0.4, 0.5, 0.75, 1];
  return steps.find((x) => x >= v) || 1;
}

// Backfilled trading activity: dot plot, three ages per launchpad.
export function backfillSvg(summary, theme, { width = 960 } = {}) {
  const lps = summary.launchpads.filter((lp) => (summary.backfillCurves[lp.id] || []).some((c) => c.n));
  const rh = 30;
  const m = { l: 190, r: 40, t: 40, b: 26 };
  const H = m.t + lps.length * rh + m.b;
  const iw = width - m.l - m.r;
  let maxV = 0.01;
  for (const lp of lps) for (const c of summary.backfillCurves[lp.id]) if (c.n) maxV = Math.max(maxV, c.p);
  const axis = niceTicks(maxV * 1.1);
  const niceMax = axis.max;
  const X = (p) => m.l + (p / niceMax) * iw;
  const shapes = { 1: 'circle', 7: 'square', 30: 'diamond' };
  let s = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${width} ${H}' width='${width}' height='${H}' ${FONT} role='img' aria-label='Backfilled trading activity by age'>`;
  s += `<rect width='${width}' height='${H}' fill='${theme.bg}'/>`;
  // legend
  let lx = m.l;
  for (const N of [1, 7, 30]) {
    s += marker(shapes[N], lx + 5, 20, theme.ink, theme.bg) + `<text x='${lx + 14}' y='24' font-size='12' fill='${theme.ink}'>day ${N}</text>`;
    lx += 80;
  }
  s += `<text x='${lx + 10}' y='24' font-size='12' fill='${theme.ink2}'>share that traded at least $${summary.backfillMinVolume.toLocaleString('en-US')} in that 24h (backfilled from hourly OHLCV)</text>`;
  for (const v of axis.ticks) {
    s += `<line x1='${X(v)}' x2='${X(v)}' y1='${m.t}' y2='${H - m.b}' stroke='${theme.grid}'/>`;
    s += `<text x='${X(v)}' y='${H - m.b + 15}' font-size='10' text-anchor='middle' fill='${theme.ink2}'>${pct(v, axis.decimals)}</text>`;
  }
  lps.forEach((lp, i) => {
    const y = m.t + i * rh + rh / 2;
    s += `<text x='${m.l - 10}' y='${y + 4}' font-size='13' text-anchor='end' fill='${theme.ink}'>${esc(lp.name)}</text>`;
    s += `<line x1='${m.l}' x2='${width - m.r}' y1='${y}' y2='${y}' stroke='${theme.grid}' stroke-dasharray='2 3'/>`;
    for (const c of summary.backfillCurves[lp.id]) {
      if (!c.n) continue;
      const tip = `${lp.name}, day ${c.d}: ${c.k} of ${c.n} traded at least $${summary.backfillMinVolume} (${pct(c.p)})`;
      s += `<g data-tip='${esc(tip)}'><title>${esc(tip)}</title>${marker(shapes[c.d], X(c.p), y, c.n < MIN_N ? theme.muted : theme.accent, theme.bg)}</g>`;
    }
  });
  s += `</svg>`;
  return s;
}
function marker(shape, x, y, fill, ring) {
  if (shape === 'square') return `<rect x='${x - 5}' y='${y - 5}' width='10' height='10' fill='${fill}' stroke='${ring}' stroke-width='1.5'/>`;
  if (shape === 'diamond') return `<polygon points='${x},${y - 6.5} ${x + 6.5},${y} ${x},${y + 6.5} ${x - 6.5},${y}' fill='${fill}' stroke='${ring}' stroke-width='1.5'/>`;
  return `<circle cx='${x}' cy='${y}' r='5.5' fill='${fill}' stroke='${ring}' stroke-width='1.5'/>`;
}

// 1200 x 675 card for X. Light theme always, so it reads the same everywhere.
export function cardSvg(summary, key, { week } = {}) {
  const t = THEMES.light;
  const combo = summary.combos[key];
  const W = 1200;
  const H = 675;
  const MIN = 30;
  const ok = (r) => r && r.n >= MIN;
  const rows = summary.launchpads
    .map((lp) => ({ lp, r1: combo.head[lp.id]?.obs?.[1], r7: combo.head[lp.id]?.obs?.[7] }))
    .filter((x) => ok(x.r1) || ok(x.r7))
    .sort((a, b) => (ok(b.r7) ? b.r7.p + 1 : b.r1.p) - (ok(a.r7) ? a.r7.p + 1 : a.r1.p));
  const vals = rows.flatMap((x) => [x.r1, x.r7]).filter(ok).map((r) => r.p);
  const maxP = niceCeil(Math.max(0.01, ...vals) * 1.05);
  let s = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${W} ${H}' width='${W}' height='${H}' ${FONT}>`;
  s += `<rect width='${W}' height='${H}' fill='${t.bg}'/>`;
  s += `<rect x='0' y='0' width='${W}' height='8' fill='${t.accent}'/>`;
  s += `<text x='60' y='70' font-size='20' fill='${t.ink2}'>Launch Survival${week ? ' · week of ' + esc(week) : ''}</text>`;
  s += `<text x='60' y='118' font-size='38' font-weight='700' fill='${t.ink}'>How many Solana launches still have real liquidity?</text>`;
  s += `<text x='60' y='154' font-size='19' fill='${t.ink2}'>Per 1,000 launches. Alive = at least $${combo.th.reserve.toLocaleString('en-US')} liquidity and ${combo.th.trades}+ trades in the last 24h.</text>`;
  const top = 210;
  const colX = [340, 780];
  const bw = 170;
  s += `<text x='${colX[0]}' y='${top - 10}' font-size='18' font-weight='600' fill='${t.ink}'>After 1 day</text>`;
  s += `<text x='${colX[1]}' y='${top - 10}' font-size='18' font-weight='600' fill='${t.ink}'>After 7 days</text>`;
  const rh = Math.min(64, (H - top - 80) / Math.max(1, rows.length));
  rows.forEach(({ lp, r1, r7 }, i) => {
    const y = top + i * rh;
    s += `<line x1='60' x2='${W - 60}' y1='${y}' y2='${y}' stroke='${t.grid}'/>`;
    s += `<text x='${colX[0] - 24}' y='${y + rh / 2 + 8}' font-size='23' text-anchor='end' fill='${t.ink}'>${esc(lp.name.replace(' (other)', ''))}</text>`;
    [r1, r7].forEach((r, j) => {
      const x = colX[j];
      if (!ok(r)) {
        s += `<text x='${x}' y='${y + rh / 2 + 7}' font-size='17' fill='${t.muted}'>${r && r.n ? `too few yet (n=${r.n})` : 'not observed yet'}</text>`;
        return;
      }
      const w = Math.max(3, (r.p / maxP) * bw);
      s += `<rect x='${x}' y='${y + 14}' width='${w}' height='${rh - 28}' rx='4' fill='${t.accent}'/>`;
      s += `<text x='${x + w + 12}' y='${y + rh / 2 + 9}' font-size='25' font-weight='700' fill='${t.ink}'>${per1000(r.p)}<tspan font-size='15' font-weight='400' fill='${t.ink2}'>  n=${r.n}</tspan></text>`;
    });
  });
  if (!rows.length) s += `<text x='60' y='320' font-size='24' fill='${t.ink2}'>Not enough observations yet.</text>`;
  s += `<text x='60' y='${H - 34}' font-size='16' fill='${t.ink2}'>Sampled launches from CoinGecko onchain data, plus pump.fun creates read from Solana. Data by CoinGecko API.</text>`;
  s += `</svg>`;
  return s;
}

// SVG string -> PNG download (2x).
export async function downloadPng(svg, filename, scale = 2) {
  const m = svg.match(/viewBox='0 0 (\d+(?:\.\d+)?) (\d+(?:\.\d+)?)'/);
  const w = Number(m[1]);
  const h = Number(m[2]);
  const img = new Image();
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
  await new Promise((res, rej) => {
    img.onload = res;
    img.onerror = rej;
    img.src = url;
  });
  const c = document.createElement('canvas');
  c.width = w * scale;
  c.height = h * scale;
  const ctx = c.getContext('2d');
  ctx.scale(scale, scale);
  ctx.drawImage(img, 0, 0, w, h);
  URL.revokeObjectURL(url);
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// One floating tooltip for every [data-tip] mark inside `root`.
export function attachTooltips(root) {
  let tip = document.getElementById('viz-tip');
  if (!tip) {
    tip = document.createElement('div');
    tip.id = 'viz-tip';
    tip.setAttribute('role', 'tooltip');
    document.body.appendChild(tip);
  }
  root.addEventListener('pointermove', (e) => {
    const el = e.target.closest('[data-tip]');
    if (!el) return (tip.style.display = 'none');
    tip.textContent = el.getAttribute('data-tip');
    tip.style.display = 'block';
    const x = Math.min(e.clientX + 14, window.innerWidth - tip.offsetWidth - 8);
    tip.style.left = x + 'px';
    tip.style.top = e.clientY + 14 + 'px';
  });
  root.addEventListener('pointerleave', () => (tip.style.display = 'none'));
}

// Survivorship bias: pump.fun survival by age, sampled two ways.
export function biasSvg(summary, key, theme, { width = 960 } = {}) {
  const rows = summary.combos[key].bias || [];
  const c2 = theme === THEMES.dark ? '#e76624' : '#f47230';
  const rh = 46;
  const m = { l: 120, r: 150, t: 44, b: 30 };
  const H = m.t + Math.max(1, rows.length) * rh + m.b;
  const iw = width - m.l - m.r;
  const maxV = Math.max(0.01, ...rows.flatMap((r) => [r.chain.p, r.late.p]));
  const axis = niceTicks(maxV * 1.1);
  const niceMax = axis.max;
  const X = (p) => m.l + (Math.min(p, niceMax) / niceMax) * iw;
  let s = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${width} ${H}' width='${width}' height='${H}' ${FONT} role='img' aria-label='Survivorship bias in pump.fun survival'>`;
  s += `<rect width='${width}' height='${H}' fill='${theme.bg}'/>`;
  s += `<rect x='${m.l}' y='12' width='12' height='12' rx='2' fill='${theme.accent}'/><text x='${m.l + 18}' y='22' font-size='12' fill='${theme.ink}'>Picked from Solana (every launch, unbiased)</text>`;
  s += `<rect x='${m.l + 300}' y='12' width='12' height='12' rx='2' fill='${c2}'/><text x='${m.l + 318}' y='22' font-size='12' fill='${theme.ink}'>Picked from CoinGecko's live pool index when already a week+ old</text>`;
  for (const v of axis.ticks) {
    s += `<line x1='${X(v)}' x2='${X(v)}' y1='${m.t}' y2='${H - m.b}' stroke='${theme.grid}'/>`;
    s += `<text x='${X(v)}' y='${H - m.b + 15}' font-size='10' text-anchor='middle' fill='${theme.ink2}'>${pct(v, axis.decimals)}</text>`;
  }
  if (!rows.length) s += `<text x='${m.l}' y='${m.t + 24}' font-size='12' fill='${theme.ink2}'>Not enough overlapping observations yet.</text>`;
  rows.forEach((r, i) => {
    const y = m.t + i * rh + 4;
    const bh = (rh - 12) / 2;
    s += `<text x='${m.l - 10}' y='${y + bh + 4}' font-size='12' text-anchor='end' fill='${theme.ink}'>${r.a} to ${r.b} days old</text>`;
    const one = (rate, color, yy, label) => {
      const tip = `${label}, ${r.a} to ${r.b} days old: ${rate.k} of ${rate.n} alive (${pct(rate.p)})`;
      return `<g data-tip='${esc(tip)}'><title>${esc(tip)}</title><rect x='${m.l}' y='${yy}' width='${Math.max(1.5, X(rate.p) - m.l)}' height='${bh - 2}' rx='2' fill='${color}'/></g><text x='${X(rate.p) + 6}' y='${yy + bh - 5}' font-size='11' fill='${theme.ink}'>${pct(rate.p)} <tspan fill='${theme.ink2}'>(${rate.k}/${rate.n})</tspan></text>`;
    };
    s += one(r.chain, theme.accent, y, 'Picked from Solana');
    s += one(r.late, c2, y + bh, 'Picked from the index late');
  });
  s += `</svg>`;
  return s;
}
