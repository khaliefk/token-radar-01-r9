'use strict';
const R = window.RADAR;
const $ = (s) => document.querySelector(s);
const fmt$ = (v) => {
  if (v >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B';
  if (v >= 1e6) return '$' + (v / 1e6).toFixed(1) + 'M';
  if (v >= 1e3) return '$' + (v / 1e3).toFixed(1) + 'K';
  return '$' + Math.round(v);
};
const fmtN = (v, d = 3) => Number(v).toFixed(d);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

let share = R.scenario.defaultShare;
let capMult = 1;
let verdictFilter = 'all';
let tierFilter = 'all';
let query = '';
let sortKey = 'rank';
let sortDir = 1;

function sliceOf(capital, tvl) {
  const ref = Math.max(25000, tvl * 0.005);
  return Math.min(0.05, capital / (capital + ref));
}

function econ(row) {
  const capital = row.outlay.capital * capMult;
  const total = capital + row.outlay.gasTotal;
  const slice = sliceOf(capital, row.tvl);
  const drop = row.expectedValue * share * slice;
  const net = drop - total;
  const perHour = net / Math.max(0.25, row.outlay.hours);
  const verdict = net > 0 && perHour >= 15 ? 'farm' : net > 0 ? 'marginal' : 'skip';
  return { drop, net, perHour, verdict, slice, capital, total };
}

function renderTop() {
  const a = R.accounting;
  $('#topmeta').innerHTML =
    `snapshot <b>${esc(R.asOf)}</b> · DefiLlama sealed fetch<br>` +
    `<b>${a.ranked}</b> ranked · <b>${a.watchlist}/40</b> watchlist · <b>${a.live}</b> already live · <b>${a.setAside}</b> set aside`;
  const m = R.metrics;
  $('#formulaStrip').innerHTML =
    `<span><span class="k">value if launch</span> = <b>exp(scale + age + growth + offsets)</b></span>` +
    `<span><span class="k">expected value</span> = <b>value × token-record odds</b></span>` +
    `<span><span class="k">board checksum</span> <b>${esc(R.checksum)}</b></span>` +
    `<span><span class="k">board total</span> <b>${fmt$(R.boardTotal)}</b> expected</span>` +
    `<span><span class="k">recompute check</span> <b>${fmtN(R.recomputeDiff, 4)}%</b> max drift</span>`;
  const loo = m.loo;
  const cards = [
    ['Leave-one-out Spearman', fmtN(loo.spearman), `TVL alone ${fmtN(m.tvlOnly)} · radar-8 ${fmtN(m.r8.spearman)}`],
    ['Out-of-sample median miss', '×' + fmtN(loo.medianMiss, 2), `within 2× for ${(loo.within2x * 100).toFixed(1)}% of priced tokens`],
    ['Band honesty p25–p75', (loo.coverage50 * 100).toFixed(1) + '%', `target 50% · median width ×${fmtN(loo.medianWidth50, 1)}`],
    ['Walk-forward by listing date', (R.validation.walkForward.coverage * 100).toFixed(1) + '%', `Spearman ${fmtN(R.validation.walkForward.spearman)} · n=${R.validation.walkForward.n}`],
    ['Token-record odds', 'AUC ' + fmtN(R.validation.odds.auc), `Brier ${fmtN(R.validation.odds.brier)} · base rate ${(R.validation.odds.baseRate * 100).toFixed(1)}%`],
    ['Terms kept / placebo', `${R.validation.keptCount}/${R.validation.ablation.length}`, `shuffled labels ${fmtN(R.validation.placebo[0].spearman)} · shuffled ages ${fmtN(R.validation.placebo[1].spearman)}`],
  ];
  $('#evidence').innerHTML = cards
    .map((c) => `<div class="card"><div class="lab">${c[0]}</div><div class="big">${c[1]}</div><div class="small">${c[2]}</div></div>`)
    .join('');
}

function renderAccounting() {
  const a = R.accounting;
  const parts = [
    ['ranked', a.ranked, '#f5b83d'],
    ['live', a.live, '#2dd4bf'],
    ['set aside', a.setAside, '#64748c'],
  ];
  const stack = parts
    .map(([n, v, c]) => `<div style="flex:${v};background:${c}">${v}</div>`)
    .join('');
  const reasons = a.reasons
    .map((r) => `<div><b>${r.n}</b> ${esc(r.reason)} <span class="ex">e.g. ${r.examples.map(esc).join(', ')}</span></div>`)
    .join('');
  $('#accounting').innerHTML =
    `<div class="stack">${stack}</div>` +
    `<div class="legend"><b>${a.ranked} ranked</b> = ${a.watchlist} watchlist + ${a.adjacent} adjacent (at or above the $50M floor) + ${a.early} early below it.<br>` +
    `<b>${a.live} already live</b> carry a token record; ${a.priced} of them price the model.<br>` +
    `<b>${a.setAside} set aside</b> are products of tokens that already trade:${reasons}</div>`;
}

function renderAblationMini() {
  const ab = R.validation.ablation;
  const max = Math.max(...ab.map((x) => Math.abs(x.delta)), 0.01);
  $('#ablationMini').innerHTML = ab
    .map((x) => {
      const w = Math.round((Math.abs(x.delta) / max) * 100);
      const sign = x.delta >= 0 ? '+' : '−';
      return `<div class="ablrow"><span class="nm">${esc(x.term)}</span><span class="bar"><span class="fill${x.delta < 0 ? ' neg' : ''}" style="width:${w}%"></span></span><span class="dv">${sign}${fmtN(Math.abs(x.delta))}</span><span class="keep ${x.kept ? 'yes' : 'no'}">${x.kept ? 'kept' : 'absorbed'}</span></div>`;
    })
    .join('') +
    `<p class="note">Each bar is the leave-one-out Spearman lost when that term is removed and the model refit. Growth shows near zero under refit because the category offsets already carry its signal; it stays in the formula so a protocol's own seven-day move still shifts its estimate.</p>`;
}

function renderScenario() {
  const counts = { farm: 0, marginal: 0, skip: 0 };
  for (const row of R.rows) counts[econ(row).verdict]++;
  $('#scenario').innerHTML =
    `<div class="val">${(share * 100).toFixed(1)}%</div>` +
    `<input type="range" id="shareRange" min="0.5" max="10" step="0.5" value="${share * 100}">` +
    `<p>Share of launch value paid to farmers collectively. A farmer's slice scales with parked capital against a pool reference of 0.5% of TVL.</p>` +
    `<div class="val" style="font-size:16px">capital ×${capMult}</div>` +
    `<input type="range" id="capRange" min="0.5" max="10" step="0.5" value="${capMult}">` +
    `<p>Capital per protocol relative to the plan's base. Verdicts and net-per-hour figures update live; the ranking itself does not move.</p>` +
    `<div class="vcounts"><span style="color:var(--green)">Farm now ${counts.farm}</span><span style="color:var(--amber)">Marginal ${counts.marginal}</span><span style="color:var(--red)">Skip ${counts.skip}</span></div>`;
  $('#shareRange').addEventListener('input', (e) => {
    share = Number(e.target.value) / 100;
    renderScenario();
    renderBoard();
  });
  $('#capRange').addEventListener('input', (e) => {
    capMult = Number(e.target.value);
    renderScenario();
    renderBoard();
  });
}

const COLUMNS = [
  ['rank', '#'],
  ['verdict', 'Verdict'],
  ['name', 'Protocol'],
  ['tvl', 'TVL'],
  ['valueIfLaunch', 'Value if launch'],
  ['odds', 'Odds'],
  ['expectedValue', 'Expected value'],
  ['band', 'Band p25–p75'],
  ['outlay', 'Farm outlay'],
  ['netPerHour', 'Net / hour'],
  ['change7d', '7d'],
  ['ageDays', 'Age'],
];

function visibleRows() {
  let rows = R.rows.filter((r) => {
    if (tierFilter !== 'all' && r.tier !== tierFilter) return false;
    if (verdictFilter !== 'all' && econ(r).verdict !== verdictFilter) return false;
    if (query) {
      const q = query.toLowerCase();
      if (!r.name.toLowerCase().includes(q) && !r.category.toLowerCase().includes(q) && !r.slug.includes(q)) return false;
    }
    return true;
  });
  const keyOf = (r) => {
    if (sortKey === 'verdict') return econ(r).perHour;
    if (sortKey === 'outlay') return r.outlay.total;
    if (sortKey === 'band') return r.bandHigh / r.bandLow;
    if (sortKey === 'netPerHour') return econ(r).perHour;
    if (sortKey === 'name') return r.name;
    return r[sortKey] ?? 0;
  };
  rows.sort((a, b) => {
    const ka = keyOf(a);
    const kb = keyOf(b);
    const cmp = typeof ka === 'string' ? ka.localeCompare(kb) : ka - kb;
    return cmp * sortDir;
  });
  return rows;
}

function verdictPill(v) {
  const label = v === 'farm' ? 'Farm now' : v === 'marginal' ? 'Marginal' : 'Skip';
  return `<span class="pill ${v}">${label}</span>`;
}

function renderBoard() {
  $('#boardHead').innerHTML = COLUMNS.map(
    ([k, label]) => `<th data-k="${k}">${label}${sortKey === k ? (sortDir === 1 ? ' ↑' : ' ↓') : ''}</th>`,
  ).join('');
  for (const th of document.querySelectorAll('#boardHead th')) {
    th.addEventListener('click', () => {
      const k = th.dataset.k;
      if (sortKey === k) sortDir = -sortDir;
      else { sortKey = k; sortDir = k === 'rank' || k === 'name' ? 1 : -1; }
      renderBoard();
    });
  }
  const rows = visibleRows();
  $('#rowCount').textContent = `${rows.length} of ${R.rows.length} protocols`;
  $('#boardBody').innerHTML = rows
    .map((r) => {
      const e = econ(r);
      const chg = r.change7d === null ? 'n/a' : `<span class="${r.change7d >= 0 ? 'up' : 'down'}">${r.change7d >= 0 ? '+' : ''}${fmtN(r.change7d, 1)}%</span>`;
      return `<tr data-slug="${esc(r.slug)}">
        <td>${r.rank}</td>
        <td>${verdictPill(e.verdict)}</td>
        <td class="proto"><span class="nm">${esc(r.name)}</span><br><span class="meta">${esc(r.slug)} · ${esc(r.tier)} · ${esc(r.category)}</span></td>
        <td>${fmt$(r.tvl)}</td>
        <td>${fmt$(r.valueIfLaunch)}</td>
        <td>${fmtN(r.odds, 2)}</td>
        <td><b>${fmt$(r.expectedValue)}</b></td>
        <td>${fmt$(r.bandLow)} – ${fmt$(r.bandHigh)}</td>
        <td>${fmt$(r.outlay.total)} · ${r.outlay.weeks}w</td>
        <td>${e.perHour >= 0 ? '+' : '−'}$${fmtN(Math.abs(e.perHour), 0)}</td>
        <td>${chg}</td>
        <td>${r.ageDays === null ? 'n/a' : r.ageDays + 'd'}</td>
      </tr>`;
    })
    .join('');
  for (const tr of document.querySelectorAll('#boardBody tr')) {
    tr.addEventListener('click', () => openDetail(tr.dataset.slug));
  }
  $('#boardNote').textContent =
    'Ranked by expected value: the value if a token launched at this record, weighted by how often protocols with a similar record already carry one. The band is the middle half of leave-one-out errors, so it is the honest spread, not a promise.';
}

function openDetail(slug) {
  const r = R.rows.find((x) => x.slug === slug);
  if (!r) return;
  const e = econ(r);
  const comp = Object.entries(r.comp);
  const maxAbs = Math.max(...comp.map(([, v]) => Math.abs(v)), 0.01);
  const compHtml = comp
    .map(([k, v]) => {
      const w = Math.round((Math.abs(v) / maxAbs) * 100);
      const left = v >= 0 ? 50 : 50 - w / 2;
      return `<div class="compbar"><span class="nm">${esc(k)}</span><span class="bar"><span class="fill${v < 0 ? ' neg' : ''}" style="left:${left}%;width:${w / 2}%"></span></span><span class="dv">${v >= 0 ? '+' : '−'}${fmtN(Math.abs(v), 2)}</span></div>`;
    })
    .join('');
  const steps = r.steps.map((s, i) => `<li><b>Step ${i + 1}.</b> ${esc(s)}</li>`).join('');
  $('#drawerBody').innerHTML =
    `<h2>${esc(r.name)}</h2>` +
    `<p class="note">${esc(r.slug)} · ${esc(r.tier)} · ${esc(r.category)} · ${r.chains.map(esc).join(', ')} · listed ${r.listedAt ?? 'unknown'}${r.ageDays !== null ? ` (${r.ageDays} days tokenless)` : ''}</p>` +
    `<p>${verdictPill(e.verdict)} <span class="note">at a ${(share * 100).toFixed(1)}% farmer share</span></p>` +
    `<div class="dgrid">
      <div class="card"><div class="lab">Value if launch</div><div class="big">${fmt$(r.valueIfLaunch)}</div><div class="small">band ${fmt$(r.bandLow)} – ${fmt$(r.bandHigh)}</div></div>
      <div class="card"><div class="lab">Expected value</div><div class="big">${fmt$(r.expectedValue)}</div><div class="small">odds ${fmtN(r.odds, 2)} × value</div></div>
      <div class="card"><div class="lab">Scenario drop</div><div class="big">${fmt$(e.drop)}</div><div class="small">slice ${(e.slice * 100).toFixed(3)}% of the farmer pool</div></div>
      <div class="card"><div class="lab">Net per hour</div><div class="big">${e.perHour >= 0 ? '+' : '−'}$${fmtN(Math.abs(e.perHour), 0)}</div><div class="small">net ${e.net >= 0 ? '+' : '−'}${fmt$(Math.abs(e.net))} over ${fmtN(r.outlay.hours, 1)} hands-on hours</div></div>
    </div>` +
    `<h2>How the value is built (log units)</h2>${compHtml}` +
    `<h2>Farm plan: ${fmt$(e.total)} over ${r.outlay.weeks} weeks</h2>` +
    `<p class="note">Capital ${fmt$(e.capital)} parked, gas ${fmt$(r.outlay.gasTotal)} across ${r.outlay.actionsPerWeek} actions a week, about ${fmtN(r.outlay.hours, 1)} hands-on hours in total.</p>` +
    `<ol class="steps">${steps}</ol>`;
  $('#drawer').hidden = false;
  $('#scrim').hidden = false;
  location.hash = 'detail=' + slug;
}

function closeDetail() {
  $('#drawer').hidden = true;
  $('#scrim').hidden = true;
  if (location.hash.startsWith('#detail=')) history.replaceState(null, '', '#tab=board');
}

function renderLive() {
  $('#liveCount').textContent = `${R.live.length} protocols already carry a token record; ${R.accounting.priced} publish a market cap and price the model.`;
  $('#liveHead').innerHTML = ['Protocol', 'Category', 'TVL', 'Market cap'].map((h) => `<th>${h}</th>`).join('');
  $('#liveBody').innerHTML = R.live
    .map((r) => `<tr><td class="proto"><span class="nm">${esc(r.name)}</span><br><span class="meta">${esc(r.slug)}</span></td><td>${esc(r.category)}</td><td>${fmt$(r.tvl)}</td><td>${r.mcap === null ? 'n/a' : fmt$(r.mcap)}</td></tr>`)
    .join('');
}

function renderAside() {
  $('#asideCount').textContent = `${R.setAside.length} pre-token protocols set aside as products of tokens that already trade.`;
  $('#asideHead').innerHTML = ['Protocol', 'Category', 'TVL', 'Reason'].map((h) => `<th>${h}</th>`).join('');
  $('#asideBody').innerHTML = R.setAside
    .map((r) => `<tr><td class="proto"><span class="nm">${esc(r.name)}</span><br><span class="meta">${esc(r.slug)}</span></td><td>${esc(r.category)}</td><td>${fmt$(r.tvl)}</td><td>${esc(r.reason)}</td></tr>`)
    .join('');
}

function scatterSvg() {
  const pts = R.pricedSet;
  const W = 520;
  const H = 340;
  const pad = 44;
  const xs = pts.map((p) => Math.log10(p.looPred));
  const ys = pts.map((p) => Math.log10(p.mcap));
  const lo = Math.min(...xs, ...ys) - 0.3;
  const hi = Math.max(...xs, ...ys) + 0.3;
  const X = (v) => pad + ((v - lo) / (hi - lo)) * (W - pad - 10);
  const Y = (v) => H - pad - ((v - lo) / (hi - lo)) * (H - pad - 10);
  const dots = pts.map((p, i) => `<circle cx="${X(xs[i]).toFixed(1)}" cy="${Y(ys[i]).toFixed(1)}" r="3" fill="#f5b83d" opacity="0.75"><title>${esc(p.slug)}</title></circle>`).join('');
  const ticks = [7, 8, 9, 10, 11].filter((t) => t >= lo && t <= hi);
  const grid = ticks.map((t) => `<line x1="${X(t)}" y1="${pad - 14}" x2="${X(t)}" y2="${H - pad}" stroke="#2a3444"/><text x="${X(t) - 8}" y="${H - pad + 16}">1e${t}</text><line x1="${pad}" y1="${Y(t)}" x2="${W - 10}" y2="${Y(t)}" stroke="#2a3444"/><text x="${pad - 30}" y="${Y(t) + 3}">1e${t}</text>`).join('');
  return `<svg width="${W}" height="${H}" role="img" aria-label="Leave-one-out predicted versus actual market cap">${grid}<line x1="${X(lo)}" y1="${Y(lo)}" x2="${X(hi)}" y2="${Y(hi)}" stroke="#2dd4bf" stroke-dasharray="5 4"/>${dots}<text x="${W / 2 - 60}" y="${H - 4}">predicted (leave-one-out)</text><text x="6" y="${pad - 22}">actual</text></svg>`;
}

function renderModel() {
  const m = R.metrics;
  const v = R.validation;
  const ablRows = v.ablation
    .map((x) => `<tr><td>${esc(x.term)}</td><td>${x.delta >= 0 ? '+' : '−'}${fmtN(Math.abs(x.delta))}</td><td>${x.kept ? 'kept' : 'absorbed'}</td></tr>`)
    .join('');
  const catRows = R.params.catTable
    .map((c) => `<tr><td>${esc(c.category)}</td><td>${c.n}</td><td>${c.ageSlope >= 0 ? '+' : '−'}${fmtN(Math.abs(c.ageSlope))}</td><td>${c.offset >= 0 ? '+' : '−'}${fmtN(Math.abs(c.offset))}</td><td>${fmtN(c.medianG)}</td></tr>`)
    .join('');
  $('#modelCards').innerHTML =
    `<div class="modelgrid">
      <div class="panel"><h2>Leave-one-out, priced set (n=${R.pricedSet.length})</h2>
        <p>Spearman <b>${fmtN(m.loo.spearman)}</b> · Kendall ${fmtN(m.loo.kendall)} · median miss ×${fmtN(m.loo.medianMiss, 2)} · log RMSE ${fmtN(m.loo.rmseLog, 2)}.<br>
        TVL alone scores ${fmtN(m.tvlOnly)}. Paired bootstrap against the TVL-only ranking: win probability ${(m.bootVsScale.pWin * 100).toFixed(1)}%, median Spearman gain ${fmtN(m.bootVsScale.medianDiff)}.<br>
        Against radar-8, the previous entry (Spearman ${fmtN(m.r8.spearman)}): paired bootstrap win probability <b>${(m.bootVsR8.pWin * 100).toFixed(1)}%</b>, median gain ${fmtN(m.bootVsR8.medianDiff)}.</p>
        ${scatterSvg()}
      </div>
      <div class="panel"><h2>Ablation: what each term earns</h2>
        <table><thead><tr><th>Term removed</th><th>Δ Spearman</th><th>Verdict</th></tr></thead><tbody>${ablRows}</tbody></table>
        <p>Placebo checks: shuffling category labels scores ${fmtN(v.placebo[0].spearman)} and shuffling age windows ${fmtN(v.placebo[1].spearman)}, against ${fmtN(m.loo.spearman)} for the real assignment. The terms carry signal, not noise.</p>
        <p>Walk-forward by listing date (expanding window, ${v.walkForward.folds} folds, n=${v.walkForward.n}): band coverage ${(v.walkForward.coverage * 100).toFixed(1)}%, Spearman ${fmtN(v.walkForward.spearman)}. Weaker than the pooled fit, and shown as it is.</p>
      </div>
      <div class="panel"><h2>The formula</h2>
        <p>ln(value) = intercept + ${fmtN(R.params.alpha, 2)}·ln(TVL) + age-window × ln(age) × (chain-band slope + category slope) + ${fmtN(R.params.sizeC, 1)}·window·(ln TVL − ${fmtN(R.params.sizeRef, 1)}) + ${fmtN(R.params.momC, 1)}·window·growth-rel + ${fmtN(R.params.youngC, 2)}·young + ${fmtN(R.params.ethC, 2)}·(Ethereum-first − mean) + ${fmtN(R.params.gC, 1)}·growth-rel + shrunk category, macro and chain-band offsets.</p>
        <p>Growth-rel is the seven-day change minus the category median among priced tokens. The age window is a trapezoid in log-age peaking between ${R.params.ageWin[1]} and ${R.params.ageWin[2]} tokenless days: in the priced set, multiples peak for protocols a few months past listing, and the model says so instead of hiding it.</p>
        <p>Token-record odds come from a logistic model blended with gradient-boosted trees over TVL, age, growth, chain mix and category token rates, cross-validated at AUC ${fmtN(v.odds.auc)} and Brier ${fmtN(v.odds.brier)}. Expected value multiplies the launch value by these odds.</p>
      </div>
      <div class="panel"><h2>Category table (priced fit)</h2>
        <table><thead><tr><th>Category</th><th>n</th><th>Age slope</th><th>Offset</th><th>Median growth</th></tr></thead><tbody>${catRows}</tbody></table>
      </div>
    </div>`;
}

function showTab(name) {
  for (const b of document.querySelectorAll('#tabs button')) b.classList.toggle('on', b.dataset.tab === name);
  for (const t of ['board', 'live', 'aside', 'model']) $('#tab-' + t).hidden = t !== name;
}

function applyHash() {
  const h = location.hash;
  if (h.startsWith('#detail=')) { showTab('board'); openDetail(h.slice(8)); return; }
  if (h.startsWith('#tab=')) { showTab(h.slice(5)); return; }
  if (h.startsWith('#verdict=')) {
    verdictFilter = h.slice(9);
    for (const b of document.querySelectorAll('#verdictSeg button')) b.classList.toggle('on', b.dataset.v === verdictFilter);
    showTab('board');
    renderBoard();
  }
}

renderTop();
renderAccounting();
renderAblationMini();
renderScenario();
renderBoard();
renderLive();
renderAside();
renderModel();

for (const b of document.querySelectorAll('#tabs button')) b.addEventListener('click', () => showTab(b.dataset.tab));
for (const b of document.querySelectorAll('#verdictSeg button')) {
  b.addEventListener('click', () => {
    verdictFilter = b.dataset.v;
    for (const x of document.querySelectorAll('#verdictSeg button')) x.classList.toggle('on', x === b);
    renderBoard();
  });
}
for (const b of document.querySelectorAll('#tierSeg button')) {
  b.addEventListener('click', () => {
    tierFilter = b.dataset.t;
    for (const x of document.querySelectorAll('#tierSeg button')) x.classList.toggle('on', x === b);
    renderBoard();
  });
}
$('#search').addEventListener('input', (e) => { query = e.target.value; renderBoard(); });
$('#drawerClose').addEventListener('click', closeDetail);
$('#scrim').addEventListener('click', closeDetail);
window.addEventListener('hashchange', applyHash);
applyHash();
