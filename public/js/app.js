import { THEMES, curvesSvg, barsSvg, backfillSvg, biasSvg, cardSvg, downloadPng, attachTooltips, esc, pct, per1000 } from './charts.js';

const $ = (s) => document.querySelector(s);
const state = { S: null, key: null, age: 7, sort: { col: 'day', dir: -1 }, lp: '' };
const params = new URLSearchParams(location.search);

const dark = matchMedia('(prefers-color-scheme: dark)');
const theme = () => (dark.matches ? THEMES.dark : THEMES.light);
const usd = (v) => '$' + Number(v).toLocaleString('en-US', { maximumFractionDigits: v < 10 ? 4 : 0 });
const fmtDate = (ts) => new Date(ts * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
const short = (a) => a.slice(0, 4) + '…' + a.slice(-4);

async function main() {
  const res = await fetch('/data/summary.json', { cache: 'no-cache' });
  state.S = await res.json();
  const S = state.S;
  state.key = S.combos[params.get('th')] ? params.get('th') : S.defaultTh;
  buildToggles();
  renderAll();
  renderMethod();
  fillLpFilter();
  dark.addEventListener('change', renderCharts);
  for (const el of document.querySelectorAll('.chart')) attachTooltips(el);
  // Deep links: ?mint=<address> runs the token check, ?owner=<address> the wallet check.
  if (params.get('mint')) {
    $('#check-mint').value = params.get('mint');
    $('#check-form').requestSubmit();
    $('#h-check').scrollIntoView();
  } else if (params.get('owner')) {
    $('#wallet-addr').value = params.get('owner');
    checkWallet(params.get('owner'));
    $('#h-check').scrollIntoView();
  } else if (location.hash) {
    document.querySelector(location.hash)?.scrollIntoView();
  }
}

function th() {
  return state.S.combos[state.key].th;
}

function buildToggles() {
  const S = state.S;
  const mk = (el, opts, cur, fmt, on) => {
    el.innerHTML = opts.map((v) => `<button type="button" aria-pressed="${v === cur}" data-v="${v}">${fmt(v)}</button>`).join('');
    el.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      for (const x of el.children) x.setAttribute('aria-pressed', x === b);
      on(Number(b.dataset.v));
    });
  };
  mk($('#reserve-seg'), S.reserveOptions, th().reserve, (v) => usd(v), (v) => setTh({ ...th(), reserve: v }));
  mk($('#trades-seg'), S.tradesOptions, th().trades, (v) => String(v), (v) => setTh({ ...th(), trades: v }));
  mk($('#age-seg'), S.ages, state.age, (v) => `${v} day${v > 1 ? 's' : ''}`, (v) => {
    state.age = v;
    renderCharts();
  });
}

function setTh(t) {
  state.key = `r${t.reserve}_t${t.trades}`;
  const u = new URL(location.href);
  u.searchParams.set('th', state.key);
  history.replaceState(null, '', u);
  renderAll();
}

function renderAll() {
  const S = state.S;
  const t = th();
  $('#definition').innerHTML = `A token is <strong>alive</strong> when the pools CoinGecko tracks for it hold at least <strong>${usd(t.reserve)}</strong> in total and saw at least <strong>${t.trades}</strong> trade${t.trades > 1 ? 's' : ''} (buys plus sells) in the 24 hours before we looked. A token with no pool data is counted as dead. A token that migrated from its bonding curve to an AMM pool is still the same token.`;
  const last = S.snapshots[S.snapshots.length - 1];
  $('#meta').innerHTML = `${Object.values(S.sampleSizes).reduce((a, b) => a + b.tokens, 0).toLocaleString('en-US')} sampled launches from ${S.launchRange[0]} to ${S.launchRange[1]}. ${S.snapshots.length} snapshot${S.snapshots.length > 1 ? "s" : ""} so far (one a day from now on), latest ${last ? fmtDate(last.at) : 'none'}. <a href="https://www.coingecko.com/en/api" target="_blank" rel="noopener">Data by CoinGecko API</a>.`;
  renderCards();
  renderNote();
  renderCharts();
  renderCohorts();
}

function renderCards() {
  const S = state.S;
  const c = S.combos[state.key];
  const MIN = 30;
  // Lead with the 7-day figure when we have enough 7-day observations,
  // otherwise with the 1-day figure, and say which one it is.
  // One age for every card so the big numbers compare like for like.
  const heads = S.launchpads.map((lp) => c.head[lp.id]).filter((h) => h && h.obs[1] && h.obs[1].n >= MIN);
  const leadAge = heads.length && heads.every((h) => h.obs[7] && h.obs[7].n >= MIN) ? 7 : 1;
  const lead = (h) => (h.obs[leadAge] && h.obs[leadAge].n >= MIN ? leadAge : null);
  const score = (id) => {
    const h = c.head[id];
    const N = h && lead(h);
    return N === 7 ? 2 + h.obs[7].p : N === 1 ? 1 + h.obs[1].p : 0;
  };
  const lps = [...S.launchpads].filter((lp) => c.head[lp.id]).sort((a, b) => score(b.id) - score(a.id));
  $('#h-head').textContent = `Headline: launches still alive ${leadAge} day${leadAge > 1 ? 's' : ''} after launch`;
  $('#cards').innerHTML = lps
    .map((lp) => {
      const h = c.head[lp.id];
      const N = lead(h);
      const r = N ? h.obs[N] : null;
      const small = (A) => {
        const x = h.obs[A];
        return x && x.n ? `${pct(x.p)} <span class="n">(${x.k}/${x.n})</span>` : '<span class="n">not observed yet</span>';
      };
      const others = [1, 7, 30].filter((A) => A !== N);
      const pending = !(h.obs[7] && h.obs[7].n >= MIN) ? `<p class="warn">7-day figure fills in as our daily snapshots age${h.obs[7] && h.obs[7].n ? ` (n=${h.obs[7].n} so far)` : ''}.</p>` : '';
      return `<article class="card">
        <h3>${esc(lp.name)}</h3>
        <p class="big">${r ? per1000(r.p) : 'n/a'}<span class="unit"> in 1,000</span></p>
        <p class="sub">${r ? `still alive ${N} day${N > 1 ? 's' : ''} after launch (${r.k} of ${r.n}, 95% interval ${pct(r.ci[0])} to ${pct(r.ci[1])})` : 'not enough observations yet'}</p>
        <dl>${others.map((A) => `<dt>${A} day${A > 1 ? 's' : ''}</dt><dd>${small(A)}</dd>`).join('')}</dl>
        ${pending}
      </article>`;
    })
    .join('');
}

function renderNote() {
  const c = state.S.combos[state.key];
  $('#note').innerHTML = c.note.map((l) => `<li>${esc(l)}</li>`).join('');
}

function renderCharts() {
  const S = state.S;
  const T = theme();
  $('#bars-age-label').textContent = `${state.age} day${state.age > 1 ? 's' : ''}`;
  $('#chart-bars').innerHTML = barsSvg(S, state.key, state.age, T);
  $('#chart-curves').innerHTML = curvesSvg(S, state.key, T, { width: 960, cols: 3 });
  $('#chart-backfill').innerHTML = backfillSvg(S, T);
  $('#chart-bias').innerHTML = biasSvg(S, state.key, T);
  $('#card-preview').innerHTML = cardSvg(S, state.key, { week: weekLabel() });
  renderShare();
}

function weekLabel() {
  const d = new Date();
  const day = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - day);
  return d.toISOString().slice(0, 10);
}

function renderShare() {
  const origin = location.origin;
  for (const el of document.querySelectorAll('.share')) {
    const chart = el.dataset.for;
    const q = new URLSearchParams({ chart, th: state.key });
    if (chart === 'bars') q.set('age', state.age);
    const src = `${origin}/embed.html?${q}`;
    const h = chart === 'curves' ? 520 : chart === 'bias' ? 360 : chart === 'bars' ? 300 : 280;
    const snippet = `<iframe src="${src}" width="960" height="${h}" style="border:0;max-width:100%" title="Launch Survival chart" loading="lazy"></iframe>`;
    el.innerHTML = `<details><summary>Share this chart</summary>
      <div class="share-body">
        <label>Embed snippet<textarea readonly rows="3">${esc(snippet)}</textarea></label>
        <div class="row"><button class="btn ghost" data-copy>Copy embed</button><button class="btn ghost" data-png>Download PNG</button><a class="btn ghost" href="${esc(src)}" target="_blank" rel="noopener">Open embed</a></div>
      </div></details>`;
    el.querySelector('[data-copy]').onclick = async (e) => {
      await navigator.clipboard.writeText(snippet);
      e.target.textContent = 'Copied';
    };
    el.querySelector('[data-png]').onclick = () => {
      const svg = chartSvg(chart, THEMES.light);
      downloadPng(withFooter(svg), `launch-survival-${chart}-${state.key}.png`);
    };
  }
}

export function chartSvg(chart, T) {
  const S = state.S;
  if (chart === 'bars') return barsSvg(S, state.key, state.age, T);
  if (chart === 'curves') return curvesSvg(S, state.key, T);
  if (chart === 'bias') return biasSvg(S, state.key, T);
  return backfillSvg(S, T);
}

// Adds a source line under an exported chart.
function withFooter(svg) {
  const m = svg.match(/viewBox='0 0 (\d+(?:\.\d+)?) (\d+(?:\.\d+)?)'/);
  const w = Number(m[1]);
  const h = Number(m[2]);
  const H = h + 30;
  const t = th();
  return svg
    .replace(`viewBox='0 0 ${m[1]} ${m[2]}'`, `viewBox='0 0 ${w} ${H}'`)
    .replace(`height='${m[2]}'`, `height='${H}'`)
    .replace(/<\/svg>$/, `<rect y='${h}' width='${w}' height='30' fill='#ffffff'/><text x='12' y='${h + 20}' font-size='11' fill='#5f5f5a'>Launch Survival. Alive = at least $${t.reserve} liquidity and ${t.trades}+ trades in 24h. Data by CoinGecko API. ${new Date(state.S.generatedAt * 1000).toISOString().slice(0, 10)}</text></svg>`);
}

$('#card-dl').addEventListener('click', () => downloadPng(cardSvg(state.S, state.key, { week: weekLabel() }), `launch-survival-week-${weekLabel()}.png`, 1));

// ---- cohort table ----
function fillLpFilter() {
  const sel = $('#coh-lp');
  sel.innerHTML += state.S.launchpads.map((l) => `<option value="${l.id}">${esc(l.name)}</option>`).join('');
  sel.addEventListener('change', () => {
    state.lp = sel.value;
    renderCohorts();
  });
}

function renderCohorts() {
  const S = state.S;
  const c = S.combos[state.key];
  const names = Object.fromEntries(S.launchpads.map((l) => [l.id, l.name]));
  const cols = [
    { id: 'day', label: 'Launch day', v: (r) => r.day },
    { id: 'lp', label: 'Launchpad', v: (r) => names[r.lp] },
    { id: 'n', label: 'Sampled', v: (r) => r.n, num: true },
    { id: 'o1', label: 'Alive at 1d', v: (r) => r.obs[1]?.p ?? -1, num: true, cell: (r) => cellRate(r.obs[1], r.bf[1]) },
    { id: 'o7', label: 'Alive at 7d', v: (r) => r.obs[7]?.p ?? -1, num: true, cell: (r) => cellRate(r.obs[7], r.bf[7]) },
    { id: 'o30', label: 'Alive at 30d', v: (r) => r.obs[30]?.p ?? -1, num: true, cell: (r) => cellRate(r.obs[30], r.bf[30]) },
    { id: 'now', label: 'Alive now', v: (r) => r.now?.p ?? -1, num: true, cell: (r) => (r.now && r.now.n ? `${pct(r.now.p)} <span class="n">${r.now.k}/${r.now.n}, ~${r.now.age}d old</span>` : '<span class="n">-</span>') },
    { id: 'grad', label: 'Graduated', v: (r) => r.grad, num: true },
  ];
  let rows = c.cohorts.filter((r) => !state.lp || r.lp === state.lp);
  const col = cols.find((x) => x.id === state.sort.col) || cols[0];
  rows = [...rows].sort((a, b) => {
    const x = col.v(a);
    const y = col.v(b);
    return (x < y ? -1 : x > y ? 1 : 0) * state.sort.dir;
  });
  const t = $('#cohorts');
  t.innerHTML =
    `<thead><tr>${cols.map((x) => `<th scope="col" class="${x.num ? 'num' : ''}" aria-sort="${x.id === state.sort.col ? (state.sort.dir > 0 ? 'ascending' : 'descending') : 'none'}"><button data-col="${x.id}">${x.label}</button></th>`).join('')}</tr></thead>` +
    `<tbody>${rows
      .map((r) => `<tr>${cols.map((x) => `<td class="${x.num ? 'num' : ''}">${x.cell ? x.cell(r) : esc(x.v(r))}</td>`).join('')}</tr>`)
      .join('')}</tbody>`;
  t.querySelectorAll('th button').forEach((b) =>
    b.addEventListener('click', () => {
      const id = b.dataset.col;
      state.sort = { col: id, dir: state.sort.col === id ? -state.sort.dir : -1 };
      renderCohorts();
    })
  );
}
function cellRate(o, b) {
  const obs = o && o.n ? `${pct(o.p)} <span class="n">${o.k}/${o.n}</span>` : '<span class="n">pending</span>';
  const bf = b && b.n ? ` <span class="bf" title="Backfilled: traded at least $${state.S.backfillMinVolume} that day">[${pct(b.p, 0)}]</span>` : '';
  return obs + bf;
}

// ---- check a token ----
$('#check-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const mint = $('#check-mint').value.trim();
  const out = $('#check-out');
  if (!mint) return;
  out.innerHTML = '<p class="small">Reading the chain and CoinGecko…</p>';
  try {
    const r = await (await fetch(`/api/check?mint=${encodeURIComponent(mint)}`)).json();
    out.innerHTML = renderCheck(r);
  } catch (err) {
    out.innerHTML = `<p class="warn">Check failed: ${esc(err.message)}</p>`;
  }
});

function verdict(s) {
  const t = th();
  if (!s || s.error) return { alive: false, why: 'CoinGecko has no pool data for this token.' };
  const okR = s.reserveUsd >= t.reserve;
  const okT = s.trades24h >= t.trades;
  return { alive: okR && okT, why: `Token liquidity ${usd(Math.round(s.reserveUsd))} (CoinGecko's total across the token's pools; ${okR ? 'meets' : 'below'} ${usd(t.reserve)}), ${s.trades24h} trades in 24h on its top pools (${okT ? 'meets' : 'below'} ${t.trades}).` };
}

function renderCheck(r) {
  if (r.error && !r.onchain) return `<p class="warn">${esc(r.error)}</p>`;
  if (r.error) return `<p class="warn">${esc(r.error)}</p>`;
  const o = r.onchain || {};
  const c = r.creation || {};
  const s = r.coingecko;
  const v = verdict(s);
  const lines = [];
  lines.push(`<p class="verdict ${v.alive ? 'ok' : 'dead'}">${v.alive ? 'Alive' : 'Not alive'} under the current rule. <span class="small">${esc(v.why)}</span></p>`);
  if (s && !s.error) lines.push(`<p><strong>${esc(s.name || '')} (${esc(s.symbol || '')})</strong>${s.graduated === true ? ' · graduated from its bonding curve' : s.graduated === false ? ` · still on its bonding curve (${s.graduationPct ?? "?"}% of the way to graduation)` : ''}${r.launchpadLabel ? ` · CoinGecko launchpad pool: ${esc(r.launchpadLabel)}` : ''}</p>`);
  if (o.error) lines.push(`<p class="warn">Mint read failed: ${esc(o.error)}</p>`);
  else if (o.isMint)
    lines.push(`<dl class="kv"><dt>Token program</dt><dd>${esc(o.tokenProgram)}</dd><dt>Supply</dt><dd>${esc(o.supply)} (raw, ${o.decimals} decimals)</dd><dt>Mint authority</dt><dd>${o.mintAuthority ? `<code>${esc(short(o.mintAuthority))}</code> (can still mint)` : 'none (revoked)'}</dd><dt>Freeze authority</dt><dd>${o.freezeAuthority ? `<code>${esc(short(o.freezeAuthority))}</code>` : 'none'}</dd><dt>Read at slot</dt><dd>${o.slot ?? '?'}</dd></dl>`);
  else lines.push('<p class="warn">No account found on Solana mainnet for that address.</p>');
  if (c && c.signature)
    lines.push(`<p>Created ${c.blockTime ? fmtDate(c.blockTime) : ''} in <a href="https://solscan.io/tx/${esc(c.signature)}" target="_blank" rel="noopener">${esc(short(c.signature))}</a>, which called <strong>${c.launchpad ? esc(c.launchpad.family) : 'no launchpad program we track'}</strong>${c.launchpad ? ` (<code>${esc(short(c.launchpad.program))}</code>)` : ''}.</p>`);
  else if (c && c.tooManyTxs) lines.push('<p class="small">Too many transactions to reach the creation transaction with a public RPC (we stop after 6,000).</p>');
  else if (c && c.error) lines.push(`<p class="warn">Creation lookup failed: ${esc(c.error)}</p>`);
  const pools = s && !s.error ? (s.pools && s.pools.length ? s.pools : s.topPools || []) : [];
  if (pools.length) {
    const sum = pools.reduce((a, p) => a + p.reserveUsd, 0);
    const listed = s.pools && s.pools.length ? 'every pool CoinGecko lists for the token' : "the token's top pools only (the full pool list did not load)";
    lines.push(`<table class="mini"><caption class="small">Pool reserves, ${listed}</caption><thead><tr><th>Pool</th><th>DEX</th><th class="num">Pool reserve</th><th class="num">Trades 24h</th></tr></thead><tbody>${pools
      .map((p) => `<tr><td><code>${esc(short(p.address))}</code></td><td>${esc(p.dex || '')}</td><td class="num">${usd(Math.round(p.reserveUsd))}</td><td class="num">${p.trades24h}</td></tr>`)
      .join('')}</tbody><tfoot><tr><td colspan="2">Sum of pool reserves</td><td class="num">${usd(Math.round(sum))}</td><td></td></tr><tr><td colspan="2">Token liquidity (CoinGecko token total, used by the rule)</td><td class="num">${usd(Math.round(s.reserveUsd))}</td><td></td></tr></tfoot></table>`);
    const diff = Math.abs(sum - s.reserveUsd);
    if (diff >= 1 && diff > 0.05 * Math.max(sum, s.reserveUsd))
      lines.push(`<p class="small">CoinGecko reports these two figures separately and they differ here: the token total is ${usd(Math.round(s.reserveUsd))}, the pools above add up to ${usd(Math.round(sum))}. The alive rule uses the token total, the same figure the dashboard uses.</p>`);
  }
  lines.push(`<p class="small">Fetched ${esc(r.fetchedAt)}. <a href="https://www.coingecko.com/en/api" target="_blank" rel="noopener">Data by CoinGecko API</a>.</p>`);
  return lines.join('');
}

// ---- wallet ----
function provider() {
  return window.phantom?.solana || window.solflare || window.backpack || window.solana || null;
}
$('#wallet-connect').addEventListener('click', async () => {
  const p = provider();
  if (!p) {
    $('#wallet-out').innerHTML = '<p class="warn">No Solana wallet extension found. Paste an address instead.</p>';
    return;
  }
  try {
    const r = await p.connect();
    const pk = (r && r.publicKey) || p.publicKey;
    $('#wallet-addr').value = pk.toString();
    checkWallet(pk.toString());
  } catch (e) {
    $('#wallet-out').innerHTML = `<p class="warn">Wallet connection refused: ${esc(e.message || e)}</p>`;
  }
});
$('#wallet-go').addEventListener('click', () => checkWallet($('#wallet-addr').value.trim()));

async function checkWallet(owner) {
  const out = $('#wallet-out');
  if (!owner) return;
  out.innerHTML = '<p class="small">Reading token accounts…</p>';
  try {
    const r = await (await fetch(`/api/wallet?owner=${encodeURIComponent(owner)}`)).json();
    if (r.error) return (out.innerHTML = `<p class="warn">${esc(r.error)}</p>`);
    const rows = r.tokens.filter((t) => t.checked).map((t) => ({ ...t, v: verdict(t.state) }));
    const fromLp = rows.filter((t) => t.launchpad);
    const alive = rows.filter((t) => t.v.alive);
    out.innerHTML =
      `<p>${r.totalHoldings} token balance${r.totalHoldings === 1 ? '' : 's'}. Checked ${rows.length}: <strong>${alive.length} alive</strong>, ${rows.length - alive.length} not. ${fromLp.length} still show a launchpad pool on CoinGecko.</p>` +
      `<table class="mini"><thead><tr><th>Token</th><th>Launchpad pool</th><th class="num">Liquidity</th><th class="num">Trades 24h</th><th>Status</th></tr></thead><tbody>${rows
        .sort((a, b) => (b.state?.reserveUsd || 0) - (a.state?.reserveUsd || 0))
        .map(
          (t) =>
            `<tr><td>${t.state && !t.state.error ? esc(t.state.symbol || '') : ''} <code>${esc(short(t.mint))}</code></td><td>${esc(t.launchpad || '')}</td><td class="num">${t.state && !t.state.error ? usd(Math.round(t.state.reserveUsd)) : '-'}</td><td class="num">${t.state && !t.state.error ? t.state.trades24h : '-'}</td><td>${t.v.alive ? 'alive' : 'not alive'}</td></tr>`
        )
        .join('')}</tbody></table><p class="small">Fetched ${esc(r.fetchedAt)}. <a href="https://www.coingecko.com/en/api" target="_blank" rel="noopener">Data by CoinGecko API</a>.</p>`;
  } catch (e) {
    out.innerHTML = `<p class="warn">${esc(e.message)}</p>`;
  }
}

// ---- methodology ----
function renderMethod() {
  const S = state.S;
  const names = Object.fromEntries(S.launchpads.map((l) => [l.id, l.name]));
  const sizes = S.launchpads
    .map((l) => {
      const z = S.sampleSizes[l.id];
      const v = S.verification[l.id] || {};
      return `<tr><td>${esc(l.name)}</td><td><code>${esc(l.id)}</code></td><td class="num">${z.tokens.toLocaleString('en-US')}</td><td class="num">${z.days}</td><td class="num">${(z.chain || 0).toLocaleString('en-US')}</td><td class="num">${z.backfilled.toLocaleString('en-US')}</td><td class="num">${v.match ?? 0} of ${v.checked ?? 0}</td></tr>`;
    })
    .join('');
  const ex = Object.entries(S.verification)
    .flatMap(([lp, v]) => v.examples.slice(0, 1).map((e) => `<li>${esc(names[lp] || lp)}: mint <code>${esc(short(e.mint))}</code>, created in <a href="https://solscan.io/tx/${esc(e.signature)}" target="_blank" rel="noopener">${esc(short(e.signature))}</a> via ${esc(e.family || 'unknown')} (${e.result})</li>`))
    .join('');
  const snaps = S.snapshots.map((s) => `<li>${fmtDate(s.at)}: ${s.tokens.toLocaleString('en-US')} tokens checked, ${s.missing.toLocaleString('en-US')} had no pool data</li>`).join('');
  $('#method').innerHTML = `
  <h3>How launches are sampled</h3>
  <p>Two sources, both chosen so that dead launches are not left out:</p>
  <ul>
    <li><strong>CoinGecko megafilter, while launches are young.</strong> For each launchpad we ask the megafilter endpoint for pools on that launchpad's DEX, sorted by creation time, one time slice at a time, and keep the newest launches in each slice. We measured that the index holds close to every new pool for about a week (37 pump.fun pools a minute, the same rate we count on chain), so we only keep launches that were at most ${S.excludedLate.lateDays} days old when we found them. Busy launchpads are sampled; quiet ones (Moonit, LetsBonk, Bags) are close to complete.</li>
    <li><strong>Solana itself, for older pump.fun launches.</strong> Every pump.fun create transaction passes the program's mint-authority account <code>TSLv…okM</code>, and no other instruction does, so its signature history is the list of pump.fun launches. For each day from 7 to 36 days ago we jump to six times of day, read the creates just before each, and open them to get the mint. ${(S.sampleSizes['pump-fun']?.chain || 0).toLocaleString('en-US')} pump.fun launches come from this.</li>
  </ul>
  <p>${S.excludedLate.total.toLocaleString('en-US')} launches we found in the index when they were already older than ${S.excludedLate.lateDays} days are kept out of every number on this page, except the "Why the sampling method matters" chart, which shows how much they would distort it. There is no equivalent onchain shortcut for the other launchpads yet, so their 30-day numbers fill in as our own daily snapshots age.</p>
  <h3>How a token is judged alive</h3>
  <p>Once a day we fetch every sampled token younger than 31 days with CoinGecko's multi-token endpoint and record its total liquidity across pools, the buys and sells in the last 24 hours on its top pools, and whether it has graduated from its bonding curve. "Alive at N days" uses the snapshot taken when the token was between N and N+1 days old. Survival at an age mixes different launch days: the 30-day number comes from tokens launched about a month ago, the 1-day number from yesterday's launches.</p>
  <h3>Observed versus backfilled</h3>
  <p>Observed numbers use the liquidity rule and only exist once a snapshot catches the token at that age. Our first snapshot was taken on ${S.snapshots.length ? fmtDate(S.snapshots[0].at) : 'n/a'}. It already caught the onchain-sampled pump.fun launches at their 7 and 30 day ages; launches found young reach day 7 and day 30 in later snapshots. Backfilled numbers cover a fixed sample of up to 30 launches per launchpad and day: we read hourly OHLCV for the launch pool and the AMM pool it migrated to (for the onchain pump.fun sample, the bonding curve address comes from the create transaction, since CoinGecko stops listing dead pools but keeps their candles), and count the token as active on day N if at least $${S.backfillMinVolume.toLocaleString('en-US')} traded in the 24 hours starting N days after launch. Past liquidity is not available, so backfilled numbers are shown separately and never mixed with observed ones.</p>
  <h3>Migrations and dead pools</h3>
  <p>A token that graduates from a bonding curve to an AMM pool (for example pump.fun to PumpSwap) keeps its mint, and we judge the token, not the pool, so it counts once. A pool is treated as dead when its liquidity or its 24-hour trade count is under the threshold. Untouched bonding curves still show some liquidity on paper (the unsold tokens), which is why the rule also needs recent trades. Tokens for which CoinGecko returns no data at all are counted as dead.</p>
  <h3>Onchain checks</h3>
  <p>For a sample of tokens per launchpad we page back through the mint's transaction history on Solana mainnet to its first transaction and check which launchpad program it called (pump.fun <code>6EF8…F6P</code>, Raydium LaunchLab <code>LanM…uj</code> with the LetsBonk platform config for LetsBonk, Meteora DBC <code>dbci…aqN</code> for Meteora DBC and Bags, Moonit <code>Moon…rG</code>). The "Check a token" box runs the same check live.</p>
  <ul>${ex}</ul>
  <div class="table-wrap"><table class="mini"><thead><tr><th>Launchpad</th><th>CoinGecko DEX id</th><th class="num">Sampled launches</th><th class="num">Launch days</th><th class="num">From Solana</th><th class="num">Backfilled</th><th class="num">Onchain match</th></tr></thead><tbody>${sizes}</tbody></table></div>
  <h3>Caveats</h3>
  <ul>
    <li>This is a sample, not a census. Intervals shown are 95% Wilson intervals for the sampled share.</li>
    <li>Sampling takes the newest launches in each time slice, so for busy launchpads the sample clusters in short bursts.</li>
    <li>CoinGecko liquidity for a bonding curve pool is its own estimate. Trades count buys and sells on the token's top pools only.</li>
    <li>Launchpads not listed here (or launches made directly on an AMM) are not covered.</li>
    <li>LetsBonk and other Raydium LaunchLab platforms are separated by CoinGecko's DEX label; Believe-style launches on Meteora DBC are grouped under Meteora DBC.</li>
  </ul>
  <h3>Fetch log</h3>
  <ul>${snaps}</ul>
  <p class="small">Summary built ${fmtDate(S.generatedAt)}. CoinGecko API calls made by the ingest job so far: ${S.apiCalls.total.toLocaleString('en-US')} over ${S.apiCalls.runs} runs.</p>`;
}

main().catch((e) => {
  $('#meta').textContent = 'Could not load data: ' + e.message;
});
