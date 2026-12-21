import { addCSVIcon, group, multiSelect, optionsFor } from './components.js';
import { go } from './main.js';
import { P } from './projects.js';
import { S, isCom, npvFactor } from './state.js';
import { $, PALETTE, avg, esc, fmtInt, fmtK, fmtM, fmtMoney, h, pct } from './util.js';

/* ---------- BENCHMARKING ---------- */
export function renderBenchmark() {
  const el = $('#tab-benchmark'), B = S.bm;
  const projects = group(S.U, 'project').map(g => ({ v: g.key, n: g.n, label: `${g.key} — ${g.units[0].developer}` })).sort((a, b) => a.v.localeCompare(b.v));
  el.innerHTML = `<h1>Price Benchmarking · ${isCom() ? 'Commercial' : 'Residential'}</h1><p class="sub">Benchmark a project's pricing against its competitive set · data as of ${S.snap.date}</p>
  <div class="steps">
   <div class="step"><h3>1 · Your project (baseline)</h3><p>Every competitor is shown as % above or below it. Optional: leave empty to just compare projects side by side.</p><div class="row" id="bmBase"></div></div>
   <div class="step"><h3>2 · Competitors</h3><p>Pick projects by name, or add every project in a district / sub zone in one go.</p>
     <div class="row" id="bmComp"></div><div class="chips" id="bmChips"></div></div>
   <div class="step"><h3>3 · Compare on</h3><p>Only units matching these filters are included.</p>
     <div class="row" id="bmFilt"></div></div>
   <div class="row"><button class="btn" id="bmRun">Generate report</button><span class="note" id="bmMsg"></span></div>
  </div><div id="bmOut"></div>`;
  const baseSel = new Set(B.base ? [B.base] : []);
  $('#bmBase').append(multiSelect({ label: 'Search your project', options: projects, selected: baseSel, single: true, width: '380px', onChange: () => { B.base = [...baseSel][0] || null; B.comps.delete(B.base); renderBenchmark(); } }));
  if (B.base) { const x = h('span', { class: 'chip' }, `${esc(B.base)}<b>×</b>`); x.querySelector('b').onclick = () => { B.base = null; renderBenchmark(); }; $('#bmBase').append(x); }
  $('#bmComp').append(multiSelect({ label: 'Add competitors by name', options: projects.filter(p => p.v !== B.base), selected: B.comps, width: '380px', onChange: () => renderBenchmark() }));
  const areaSel = new Set();
  const areas = [...group(S.U, 'district').map(g => ({ v: 'District: ' + g.key, n: new Set(g.units.map(u => u.project)).size })), ...group(S.U, 'subzone').map(g => ({ v: 'Sub Zone: ' + g.key, n: new Set(g.units.map(u => u.project)).size }))];
  $('#bmComp').append(multiSelect({ label: 'Add all projects in an area', options: areas, selected: areaSel, single: true, width: '320px', onChange: () => {
    const [kind, name] = [...areaSel][0].split(': '); const f = kind === 'District' ? 'district' : 'subzone';
    S.U.forEach(u => { if (u[f] === name && u.project !== B.base) B.comps.add(u.project); }); renderBenchmark(); } }));
  if (B.comps.size) { const clr = h('a', { class: 'note', style: 'cursor:pointer;color:var(--nav);font-weight:700' }, 'Clear all'); clr.onclick = () => { B.comps.clear(); renderBenchmark(); }; $('#bmComp').append(clr); }
  for (const p of B.comps) { const x = h('span', { class: 'chip' }, `${esc(p)}<b>×</b>`); x.querySelector('b').onclick = () => { B.comps.delete(p); renderBenchmark(); }; $('#bmChips').append(x); }
  const pool = S.U.filter(u => u.project === B.base || B.comps.has(u.project));
  const o = (field) => optionsFor(field, pool.length ? pool : S.U, {}, null);
  $('#bmFilt').append(multiSelect({ label: 'Property type', options: o('ptype'), selected: B.ptype, onChange: () => {} }));
  $('#bmFilt').append(multiSelect({ label: 'Bedrooms', options: o('bedrooms'), selected: B.bedrooms, onChange: () => {} }));
  const years = [...new Set(S.U.map(u => u.dyear).filter(Boolean))].sort();
  const ysel = (id, v, l) => `<label class="note">${l} <select class="inp" id="${id}"><option value="">Any</option>${years.map(y => `<option ${y === v ? 'selected' : ''}>${y}</option>`).join('')}</select></label>`;
  $('#bmFilt').insertAdjacentHTML('beforeend', ysel('bmFrom', B.from, 'Delivery from') + ysel('bmTo', B.to, 'to') + `<label class="note">NPV rate % <input class="num" id="bmNpv" type="number" step="0.5" value="${B.npv}"></label>`);
  $('#bmFrom').onchange = e => B.from = e.target.value; $('#bmTo').onchange = e => B.to = e.target.value;
  $('#bmNpv').onchange = e => { B.npv = +e.target.value || 0; if (B.ran) drawBenchmark(); };
  const n = (B.base ? 1 : 0) + B.comps.size;
  $('#bmRun').disabled = n < 1; $('#bmMsg').textContent = n < 1 ? 'Select a project' : n === 1 ? `Report on ${esc(B.base || [...B.comps][0])}` : `Comparing ${B.base ? esc(B.base) + ' vs ' : ''}${B.comps.size} project${B.comps.size === 1 ? '' : 's'}`;
  $('#bmRun').onclick = () => { B.ran = true; drawBenchmark(); $('#bmOut').scrollIntoView({ behavior: 'smooth' }); };
  if (B.ran && n >= 1) drawBenchmark();
}

export function drawBenchmark() {
  const B = S.bm, out = $('#bmOut');
  const keep = u => (u.project === B.base || B.comps.has(u.project)) && (!B.ptype.size || B.ptype.has(u.ptype)) && (!B.bedrooms.size || B.bedrooms.has(u.bedrooms)) &&
    (!B.from || (u.dyear && u.dyear >= B.from)) && (!B.to || (u.dyear && u.dyear <= B.to));
  const U = S.U.filter(keep).filter(u => u.sqm > 0);
  if (!U.length) { out.innerHTML = '<div class="empty" style="margin-top:16px">No units match these filters.</div>'; return; }
  const rows = group(U, 'project').map(g => {
    const us = g.units, npv = us.map(u => u.sqm * npvFactor(u.years, u.dp, B.npv));
    return { project: g.key, developer: us[0].developer, district: us[0].subzone || us[0].district, n: g.n, bua: avg(us.filter(u => u.bua > 0), u => u.bua),
      ticket: avg(us, u => u.total), tmin: Math.min(...us.map(u => u.total)), tmax: Math.max(...us.map(u => u.total)),
      psm: avg(us, u => u.sqm), pmin: Math.min(...us.map(u => u.sqm)), pmax: Math.max(...us.map(u => u.sqm)), npv: avg(npv),
      years: avg(us, u => u.years), dp: avg(us, u => u.dp), dyear: us.map(u => u.dyear).filter(Boolean).sort()[0] || '–', units: us };
  }).sort((a, b) => b.psm - a.psm);
  const base = rows.find(r => r.project === B.base);
  rows.forEach(r => { r.idx = base ? r.psm / base.psm - 1 : NaN; r.idxN = base ? r.npv / base.npv - 1 : NaN; });
  // baseline is always orange; competitors take the other palette colours in order
  const color = {}, others = PALETTE.filter((_, k) => k !== 1); let ci = 0;
  rows.forEach(r => { color[r.project] = r.project === B.base ? PALETTE[1] : others[ci++ % others.length]; });
  const comps = rows.filter(r => r.project !== B.base);
  const cls = v => !isFinite(v) ? '' : v > 0 ? 'pos' : 'neg';
  const sg = v => !isFinite(v) ? '–' : (v > 0 ? '+' : '') + pct(v);

  // written insights
  const ins = [];
  const hi = rows[0], lo = rows[rows.length - 1];
  if (base && comps.length) {
    const above = comps.filter(r => r.psm > base.psm).length;
    ins.push(`<b>${esc(base.project)}</b> averages <b>EGP ${fmtInt(base.psm)}/sqm</b> (EGP ${fmtInt(base.npv)} NPV); ${above} of ${comps.length} competitors price above it and ${comps.length - above} below.`);
    const cAvg = avg(comps.flatMap(r => r.units), u => u.sqm), cNpv = avg(comps.flatMap(r => r.units), u => u.sqm * npvFactor(u.years, u.dp, B.npv));
    ins.push(`Competitive set average (unit-weighted): EGP ${fmtInt(cAvg)}/sqm nominal, EGP ${fmtInt(cNpv)} NPV, so the baseline sits <b class="${cls(base.psm / cAvg - 1)}">${sg(base.psm / cAvg - 1)}</b> nominal and <b class="${cls(base.npv / cNpv - 1)}">${sg(base.npv / cNpv - 1)}</b> on NPV.`);
  }
  if (rows.length > 1) ins.push(`Price spread: ${esc(hi.project)} is highest at EGP ${fmtInt(hi.psm)}/sqm, ${esc(lo.project)} lowest at EGP ${fmtInt(lo.psm)} (a ${pct(hi.psm / lo.psm - 1, 0)} gap).`);
  const entry = [...rows].sort((a, b) => a.tmin - b.tmin)[0];
  ins.push(`Lowest entry ticket: ${esc(entry.project)} from ${fmtMoney(entry.tmin)}.`);
  const longest = [...rows].sort((a, b) => b.years - a.years)[0], lowDp = [...rows].sort((a, b) => a.dp - b.dp)[0];
  ins.push(`Longest average plan: ${esc(longest.project)} (${longest.years.toFixed(1)} yrs); lowest average down payment: ${esc(lowDp.project)} (${lowDp.dp.toFixed(1)}%).`);
  const npvGap = [...rows].sort((a, b) => (a.npv / a.psm) - (b.npv / b.psm))[0];
  ins.push(`Biggest NPV discount from payment terms: ${esc(npvGap.project)} (NPV ${pct(1 - npvGap.npv / npvGap.psm, 0)} below nominal).`);

  if (rows.length === 1) { // single project: describe it instead of comparing
    const r = rows[0]; ins.length = 0;
    ins.push(`<b>${esc(r.project)}</b> (${esc(r.developer)}, ${esc(r.district)}): ${r.n} units averaging <b>EGP ${fmtInt(r.psm)}/sqm</b>, EGP ${fmtInt(r.npv)} at ${B.npv}% NPV (${pct(1 - r.npv / r.psm, 0)} below nominal).`);
    ins.push(`Price per sqm ranges ${fmtK(r.pmin)} – ${fmtK(r.pmax)}; tickets ${fmtMoney(r.tmin)} – ${fmtMoney(r.tmax)} (avg ${fmtMoney(r.ticket)}) for an average ${fmtInt(r.bua)} m².`);
    ins.push(`Average plan ${r.dp.toFixed(1)}% down over ${r.years.toFixed(1)} years · first delivery ${r.dyear}.`);
  }
  out.innerHTML = `<div class="sectionhead"><h2>Report</h2><span class="hint">${fmtInt(U.length)} units · NPV at ${B.npv}% · simple averages over units</span></div>
  <div class="grid">
   <div class="card wide"><div class="ch"><h2>Insights</h2></div><ul class="insights">${ins.map(i => `<li>${i}</li>`).join('')}</ul></div>
   <div class="card wide" id="bmTable"><div class="ch"><h2>Pricing index${base ? ' vs ' + esc(base.project) : ''}</h2><div class="r"></div></div>
   <div class="tw"><table><thead><tr><th>Project</th><th>Developer</th><th>Location</th><th class="n">Units</th><th class="n">Avg BUA</th><th class="n">Avg ticket</th><th class="n">Ticket range</th><th class="n">Price/sqm range</th><th class="n">Avg price/sqm</th><th class="n">NPV price/sqm</th>${base ? '<th class="n">vs base</th><th class="n">vs base NPV</th>' : ''}<th class="n">Avg yrs</th><th class="n">Avg DP</th><th>First delivery</th></tr></thead><tbody>
   ${rows.map(r => `<tr class="${r.project === B.base ? 'base' : ''}"><td><i style="display:inline-block;width:9px;height:9px;border-radius:50%;background:${color[r.project]};margin-right:6px"></i>${esc(r.project)}</td><td>${esc(r.developer)}</td><td>${esc(r.district)}</td><td class="n">${r.n}</td><td class="n">${fmtInt(r.bua)}</td><td class="n">${fmtM(r.ticket)}</td><td class="n">${fmtM(r.tmin)} – ${fmtM(r.tmax)}</td><td class="n">${fmtK(r.pmin)} – ${fmtK(r.pmax)}</td><td class="n"><b>${fmtInt(r.psm)}</b></td><td class="n" style="color:var(--org)"><b>${fmtInt(r.npv)}</b></td>${base ? `<td class="n ${cls(r.idx)}">${r.project === B.base ? 'base' : sg(r.idx)}</td><td class="n ${cls(r.idxN)}">${r.project === B.base ? 'base' : sg(r.idxN)}</td>` : ''}<td class="n">${r.years.toFixed(1)}</td><td class="n">${r.dp.toFixed(1)}%</td><td>${r.dyear}</td></tr>`).join('')}
   </tbody></table></div></div>
   <div class="card"><div class="ch"><h2>Avg price / sqm — nominal &amp; NPV</h2></div><div id="bmBars"></div><div class="legend"><span><i style="background:var(--nav)"></i>Nominal</span><span><i style="background:var(--org)"></i>NPV @ ${B.npv}%</span></div></div>
   <div class="card"><div class="ch"><h2>Every unit: BUA vs ticket price</h2></div><div id="bmScatter"></div></div>
   <div class="card wide"><div class="ch"><h2>Product mix (share of each project's units)</h2></div><div id="bmMix"></div></div>
  </div>`;
  addCSVIcon($('#bmTable'), 'Price benchmark ' + S.snap.date, ['Project', 'Developer', 'Location', 'Units', 'Avg BUA', 'Avg ticket', 'Min ticket', 'Max ticket', 'Min price/sqm', 'Max price/sqm', 'Avg price/sqm', `NPV price/sqm @${B.npv}%`, 'vs base', 'vs base NPV', 'Avg years', 'Avg DP %'],
    () => rows.map(r => [r.project, r.developer, r.district, r.n, Math.round(r.bua), Math.round(r.ticket), r.tmin, r.tmax, r.pmin, r.pmax, Math.round(r.psm), Math.round(r.npv), isFinite(r.idx) ? (r.idx * 100).toFixed(1) + '%' : '', isFinite(r.idxN) ? (r.idxN * 100).toFixed(1) + '%' : '', r.years.toFixed(1), r.dp.toFixed(1)]));

  // nominal + NPV paired bars
  const max = Math.max(...rows.map(r => r.psm));
  $('#bmBars').innerHTML = `<div class="hb" style="grid-template-columns:minmax(110px,160px) 1fr 60px">${rows.map(r => `<div class="l" style="${r.project === B.base ? 'font-weight:700' : ''}">${esc(r.project)}</div><div><div class="t" style="height:9px;margin-bottom:2px"><i style="width:${r.psm / max * 100}%"></i></div><div class="t" style="height:9px"><i class="o" style="width:${r.npv / max * 100}%"></i></div></div><div class="n" style="font-size:11px">${fmtK(r.psm)}<br><span style="color:var(--org)">${fmtK(r.npv)}</span></div>`).join('')}</div>`;

  // scatter
  const W = 560, H = 330, P = { l: 52, r: 12, t: 10, b: 34 };
  const pts = U.filter(u => u.bua > 0), xs = pts.map(u => u.bua), ys = pts.map(u => u.total / 1e6);
  const xmax = Math.max(...xs) * 1.05, ymax = Math.max(...ys) * 1.05;
  const X = v => P.l + v / xmax * (W - P.l - P.r), Y = v => H - P.b - v / ymax * (H - P.t - P.b);
  const ticks = (m, n = 5) => Array.from({ length: n + 1 }, (_, i) => m / n * i);
  let svg = `<svg viewBox="0 0 ${W} ${H}" width="100%">`;
  ticks(ymax).forEach(t => svg += `<line x1="${P.l}" x2="${W - P.r}" y1="${Y(t)}" y2="${Y(t)}" stroke="var(--line)"/><text x="${P.l - 6}" y="${Y(t) + 3}" font-size="10" text-anchor="end">${t.toFixed(0)}M</text>`);
  ticks(xmax).forEach(t => svg += `<text x="${X(t)}" y="${H - P.b + 14}" font-size="10" text-anchor="middle">${t.toFixed(0)}</text>`);
  svg += `<text x="${(W + P.l) / 2}" y="${H - 4}" font-size="10.5" text-anchor="middle">BUA m²</text>`;
  pts.sort((a, b) => (a.project === B.base) - (b.project === B.base)).forEach(u => svg += `<circle cx="${X(u.bua).toFixed(1)}" cy="${Y(u.total / 1e6).toFixed(1)}" r="${u.project === B.base ? 3.6 : 2.6}" fill="${color[u.project]}" fill-opacity=".7"><title>${esc(u.project)} · ${esc(u.ptype)} · ${fmtInt(u.bua)} m² · ${fmtMoney(u.total)} · ${fmtK(u.sqm)}/sqm</title></circle>`);
  svg += '</svg>';
  $('#bmScatter').innerHTML = svg + `<div class="legend">${rows.map(r => `<span><i style="background:${color[r.project]}"></i>${esc(r.project)}</span>`).join('')}</div>`;

  // product mix heat map
  const types = [...new Set(U.map(u => u.ptype + (u.position ? ' · ' + u.position : '')))].sort();
  $('#bmMix').innerHTML = `<div class="tw"><table><thead><tr><th>Project</th>${types.map(t => `<th class="n">${esc(t)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => {
    const c = {}; r.units.forEach(u => { const k = u.ptype + (u.position ? ' · ' + u.position : ''); c[k] = (c[k] || 0) + 1; });
    return `<tr class="${r.project === B.base ? 'base' : ''}"><td>${esc(r.project)} (${r.n})</td>${types.map(t => { const s = (c[t] || 0) / r.n; return `<td class="n" style="background:rgba(0,30,97,${(s * .55).toFixed(2)});color:${s > .45 ? '#fff' : 'inherit'}">${s ? Math.round(s * 100) + '%' : '—'}</td>`; }).join('')}</tr>`;
  }).join('')}</tbody></table></div>`;
}
