import { VOLVAL, card, catPool, chartMode, columns, composition, fmtBua, fmtBuaAxis, group, isMarakez, optionsFor, ovCard, ranked, seg } from './components.js';
import { P } from './projects.js';
import { FILTERS, S, filtered, fxNote, isCom, npvFactor } from './state.js';
import { $, avg, esc, fmtInt, fmtK, fmtM, fmtMoney, pct, sum } from './util.js';

/* ---------- Overview side menu (same layout as the Pricing tab's) ---------- */
export function renderOvSide() {
  const el = $('#ovSide'); if (!el) return;
  const open = new Set([...el.querySelectorAll('details[open]')].map(d => d.dataset.k)), top = el.scrollTop, lists = {}, qs = {};
  el.querySelectorAll('details[data-k]').forEach(d => { const o = $('.fo', d), q = $('input[type=search]', d); if (o) lists[d.dataset.k] = o.scrollTop; if (q) qs[d.dataset.k] = q.value; });
  const n = filtered().length;
  const blk = ([k, label]) => {
    S.f[k] = S.f[k] || new Set();
    const opts = optionsFor(k, S.U, S.f, k), sel = S.f[k], val = !sel.size ? '' : sel.size === 1 ? [...sel][0] : sel.size + ' selected';
    return `<details class="fx" data-k="${k}" ${open.has(k) ? 'open' : ''}><summary><span class="lab">${esc(label)}</span><span class="val" title="${esc(val)}">${esc(val)}</span></summary>
      ${opts.length > 8 ? `<input type="search" data-fs="${k}" placeholder="Search ${esc(label.toLowerCase())}…" value="${esc(qs[k] || '')}">` : ''}
      <div class="fl"><a data-fa="${k}">Select all</a><a data-fc="${k}">Clear</a></div>
      <div class="fo">${opts.map(o => `<label data-t="${esc(String(o.v).toLowerCase())}"><input type="checkbox" data-f="${k}" value="${esc(o.v)}" ${sel.has(String(o.v)) ? 'checked' : ''}><span>${esc(o.v)}</span><em>${fmtInt(o.n)}</em></label>`).join('') || '<div class="note">No options</div>'}</div></details>`;
  };
  el.innerHTML = `<div class="sbx"><div class="sbh">Chart settings</div><div class="sbb">
      <div class="sl">Data</div>
      <div class="npvbox side" title="Discount rate used for every NPV figure"><span class="lbl">NPV rate</span><button type="button" data-d="-0.5">−</button><input type="number" step="0.5" min="0" max="60" value="${S.bm.npv}"><span>%</span><button type="button" data-d="0.5">+</button></div></div></div>
    <div class="sbx"><div class="sbh">Filters <a class="rs" data-reset>Reset</a><span class="cnt">${fmtInt(n)} of ${fmtInt(S.U.length)} units</span></div><div class="sbb">${FILTERS.map(blk).join('')}</div></div>`;
  el.scrollTop = top;
  el.querySelectorAll('details[data-k]').forEach(d => { const o = $('.fo', d); if (o && lists[d.dataset.k]) o.scrollTop = lists[d.dataset.k]; const q = $('input[type=search]', d); if (q && q.value) filterOpts(d, q.value); });
  const inp = $('.npvbox input', el), setNpv = v => { v = Math.max(0, Math.min(60, Math.round(v * 2) / 2)); if (!isFinite(v)) return; S.bm.npv = v; inp.value = v; renderOverview(); };
  el.querySelectorAll('.npvbox button').forEach(b => b.onclick = () => setNpv(S.bm.npv + +b.dataset.d));
  inp.onchange = () => setNpv(+inp.value);
}
export function filterOpts(d, q) { q = q.toLowerCase(); d.querySelectorAll('.fo label').forEach(l => l.style.display = !q || l.dataset.t.includes(q) ? '' : 'none'); }
export function ovFiltersChanged() { renderOvSide(); renderOverview(); }
document.addEventListener('change', e => { const t = e.target; if (!t.matches('#ovSide input[data-f]')) return; const s = S.f[t.dataset.f]; t.checked ? s.add(t.value) : s.delete(t.value); ovFiltersChanged(); });
document.addEventListener('input', e => { const t = e.target; if (t.matches('#ovSide input[data-fs]')) filterOpts(t.closest('details'), t.value); });
document.addEventListener('click', e => { const t = e.target.closest('#ovSide [data-fa],#ovSide [data-fc],#ovSide [data-reset],#ovToggle'); if (!t) return;
  if (t.id === 'ovToggle') { S.sideOff = !S.sideOff; $('#tab-overview').classList.toggle('noside', S.sideOff); t.title = t.ariaLabel = S.sideOff ? 'Show filters' : 'Hide filters'; t.classList.toggle('off', !!S.sideOff); return; }
  if (t.dataset.reset !== undefined) S.f = {};
  else { const k = t.dataset.fa || t.dataset.fc, s = S.f[k], d = t.closest('details');
    if (t.dataset.fc) s.clear(); else d.querySelectorAll('.fo label').forEach(l => { if (l.style.display !== 'none') s.add($('input', l).value); }); }
  ovFiltersChanged(); });

export function renderOverview() {
  const tab = $('#tab-overview');
  if (!$('#ovMain', tab)) { tab.innerHTML = '<div class="ovwrap"><aside id="ovSide"></aside><div id="ovMain"></div></div>'; tab.classList.toggle('noside', !!S.sideOff); renderOvSide(); }
  const el = $('#ovMain', tab), U = filtered(), NPV = S.bm.npv;
  const projects = new Set(U.map(u => u.project)), devs = new Set(U.map(u => u.developer)), totalV = sum(U, u => u.total);
  const withBua = U.filter(u => u.bua > 0), priced = U.filter(u => u.sqm > 0);
  const npvOf = u => u.sqm * npvFactor(u.years, u.dp, NPV);
  const psm = avg(priced, u => u.sqm), npvPsm = avg(priced, npvOf);
  const scope = S.f.district?.size ? [...S.f.district].join(', ') : 'All districts';
  const secs = [['supply', 'Supply'], ['product', 'Product'], ['pricing', 'Pricing'], ['terms', 'Payment Terms']];
  el.innerHTML = `<div class="ovhead"><button class="mtg" id="ovToggle" title="${S.sideOff ? 'Show' : 'Hide'} filters" aria-label="${S.sideOff ? 'Show' : 'Hide'} filters">☰</button><div><h1>${isCom() ? 'COMMERCIAL' : 'RESIDENTIAL'} MARKET OVERVIEW — ${esc(scope.toUpperCase())}</h1><p class="sub">Primary market · snapshot of ${S.snap.date}${fxNote(U) ? ' · ' + fxNote(U) : ''}</p></div></div>
  <div class="kpis">
    <div class="kpi"><div class="k">Value listed</div><div class="v">${fmtMoney(totalV)}</div></div>
    <div class="kpi"><div class="k">Volume · total BUA</div><div class="v">${fmtInt(sum(withBua, u => u.bua))} <small>m²</small></div></div>
    <div class="kpi"><div class="k">Developers · projects</div><div class="v">${fmtInt(devs.size)} · ${fmtInt(projects.size)}</div></div>
    <div class="kpi"><div class="k">Units listed</div><div class="v">${fmtInt(U.length)}</div></div>
    <div class="kpi"><div class="k">Avg price / sqm · nominal</div><div class="v nav">${fmtK(psm)} <small>EGP</small></div></div>
    <div class="kpi"><div class="k">Avg price / sqm · NPV ${NPV}%</div><div class="v org">${fmtK(npvPsm)} <small>EGP</small></div></div>
    ${isCom() ? `<div class="kpi"><div class="k">Avg ticket</div><div class="v">${fmtM(avg(U, u => u.total))} <small>EGP</small></div></div>` : `<div class="kpi"><div class="k">Avg ticket · MF · SF</div><div class="v">${fmtM(avg(U.filter(u => u.category === 'Multi Family'), u => u.total))} · ${fmtM(avg(U.filter(u => u.category === 'Single Family'), u => u.total))} <small>EGP</small></div></div>`}
    <div class="kpi"><div class="k">Avg payment plan</div><div class="v">${avg(U, u => u.dp).toFixed(1)}% · ${avg(U, u => u.years).toFixed(1)} yrs</div></div>
  </div>
  <div class="sectionhead">${seg(secs, S.ovSec, 'sec')}</div>
  <div class="grid2" id="ov-body"></div>`;
  el.querySelectorAll('[data-sec]').forEach(b => b.onclick = () => { S.ovSec = b.dataset.sec; renderOverview(); });
  const B = '#ov-body';
  const valOf = (g, m) => m === 'value' ? g.v : g.b;
  const gCsv = key => [['Item', 'Value EGP', 'BUA m2', 'Units'], () => group(U, key).map(g => [g.key, Math.round(g.v), Math.round(g.b), g.n])];
  const compCard = (id, title, key, withCat) => { const m = chartMode(id), pool = withCat ? catPool(id, U) : U;
    ovCard(B, id, title, { toggle: VOLVAL, cat: withCat ? id : null, csv: [['Item', 'Value EGP', 'BUA m2', 'Units'], () => group(pool, key).map(g => [g.key, Math.round(g.v), Math.round(g.b), g.n])] }).innerHTML =
      pool.length ? composition(group(pool, key).map(g => ({ label: g.key, val: valOf(g, m), n: g.n, v: g.v, b: g.b }))) : '<div class="empty">No units in this category under the current filters.</div>'; };
  const rankCard = (id, title, key, opts = {}) => { const m = chartMode(id), gs = group(U, key), tot = sum(gs, g => valOf(g, m));
    const it = gs.map(g => ({ label: g.key, val: valOf(g, m) / tot * 100, n: g.n, v: g.v, b: g.b, mk: isMarakez(key === 'developer' ? g.key : g.units[0].developer),
      tip: `<b>${esc(g.key)}</b><br>${fmtMoney(g.v)} · ${fmtBua(g.b)}<br>${fmtInt(g.n)} units` })).sort((a, b) => b.val - a.val);
    ovCard(B, id, title, { toggle: VOLVAL, csv: gCsv(key), ...opts }).innerHTML = ranked(it, { fmt: v => v.toFixed(1) + '%', extra: i => m === 'value' ? (i.v >= 1e9 ? (i.v / 1e9).toFixed(1) + 'B' : fmtM(i.v)) : fmtBua(i.b) }); };

  if (S.ovSec === 'supply') {
    { // district table
      const m = chartMode('district'), gs = group(U, 'district'), tot = sum(gs, g => valOf(g, m));
      const it = gs.map(g => ({ label: g.key, val: valOf(g, m) / tot * 100, n: g.n, v: g.v, b: g.b, p: avg(g.units.filter(u => u.sqm > 0), u => u.sqm), q: avg(g.units.filter(u => u.sqm > 0), npvOf), pr: new Set(g.units.map(u => u.project)).size })).sort((a, b) => b.val - a.val);
      const max = Math.max(...it.map(i => i.val));
      ovCard(B, 'district', 'SUPPLY BY DISTRICT', { wide: true, toggle: VOLVAL, csv: [['District', 'Projects', 'Value EGP', 'BUA m2', 'Avg price/sqm', `NPV price/sqm @${NPV}%`], () => it.map(i => [i.label, i.pr, Math.round(i.v), Math.round(i.b), Math.round(i.p), Math.round(i.q)])] }).innerHTML =
        `<div class="tw" style="max-height:none;border:0"><table class="dt"><thead><tr><th>District</th><th style="width:34%">Share of ${m === 'value' ? 'value' : 'BUA'}</th><th class="n">Projects</th><th class="n">Value</th><th class="n">BUA</th><th class="n">Price/sqm</th><th class="n">NPV/sqm</th></tr></thead><tbody>${it.map(i =>
          `<tr><td><b>${esc(i.label)}</b></td><td><span class="sh"><i style="width:${(i.val / max * 100).toFixed(1)}%"></i><em>${i.val.toFixed(1)}%</em></span></td><td class="n">${i.pr}</td><td class="n">${fmtMoney(i.v)}</td><td class="n">${fmtInt(i.b)} m²</td><td class="n" style="color:var(--nav)"><b>${fmtK(i.p)}</b></td><td class="n" style="color:var(--org)"><b>${fmtK(i.q)}</b></td></tr>`).join('')}</tbody></table></div>`;
    }
    rankCard('subzone', 'SUPPLY BY SUB ZONE', 'subzone');
    rankCard('developer', 'SUPPLY BY DEVELOPER', 'developer', { note: 'Marakez highlighted in orange' });
    { // projects, phases as navy tints
      const m = chartMode('proj'), gs = group(U, 'project').map(g => ({ g, val: valOf(g, m) })).sort((a, b) => b.val - a.val), max = gs[0]?.val || 1;
      const tints = ['#001E61', '#2B4A8C', '#5674B3', '#8399CC', '#AFBEDF', '#D3DCEE'];
      const f = m === 'value' ? v => (v / 1e9).toFixed(2) + ' Bn' : fmtBua;
      ovCard(B, 'proj', 'SUPPLY BY PROJECT AND PHASE', { wide: true, toggle: VOLVAL, note: 'Each shade is one phase, largest first · Marakez projects in orange · scroll for all projects',
        csv: [['Project', 'Developer', 'Phase', 'Value EGP', 'BUA m2', 'Units'], () => group(U, u => u.project + '\u0001' + u.developer + '\u0001' + (u.phase || '–')).map(g => [...g.key.split('\u0001'), Math.round(g.v), Math.round(g.b), g.n])] }).innerHTML =
        `<div class="rk ph" style="max-height:520px">${gs.map(({ g, val }, n) => {
          const ph = group(g.units, u => u.phase || '–').sort((a, b) => valOf(b, m) - valOf(a, m)), mk = isMarakez(g.units[0].developer);
          return `<div class="rr${mk ? ' mk' : ''}"><span class="ix">${n + 1}</span><span class="l" title="${esc(g.key)} · ${esc(g.units[0].developer)}">${esc(g.key)}<small>${esc(g.units[0].developer)}</small></span><span class="t">${ph.map((p, k) =>
            `<i style="width:${(valOf(p, m) / max * 100).toFixed(3)}%;background:${mk ? ['#D9620C', '#E8873F', '#F2A15F', '#F8C08F', '#FBD9BC'][k % 5] : tints[k % tints.length]}" data-tip="${esc(`<b>${g.key}</b> · ${p.key}<br>${fmtMoney(p.v)} · ${fmtBua(p.b)} · ${fmtInt(p.n)} units`)}"></i>`).join('')}</span><span class="n">${f(val)}</span></div>`; }).join('')}</div>`;
    }
  } else if (S.ovSec === 'product') {
    compCard('category', 'CATEGORY MIX', 'category');
    compCard('ptype', 'UNIT TYPE MIX', 'ptype');
    compCard('beds', 'BEDROOM MIX', u => u.bedrooms === '' ? '' : u.bedrooms === '0' ? 'Studio' : u.bedrooms + ' BR', true);
    compCard('finishing', 'FINISHING MIX', 'finishing', true);
    compCard('delivery', 'DELIVERY STATUS MIX', 'delivery', true);
    { const m = chartMode('pipe'), years = [...new Set(U.map(u => u.dyear).filter(Boolean))].sort(), cats = ['Multi Family', 'Single Family', 'Commercial'].filter(c => U.some(u => u.category === c));
      const col = { 'Multi Family': '#001E61', 'Single Family': '#D9620C', 'Commercial': '#8FA3CF' };
      ovCard(B, 'pipe', 'DELIVERY PIPELINE BY YEAR', { toggle: VOLVAL }).innerHTML = columns(years, cats.map(c => ({ name: c, color: col[c], vals: years.map(y => sum(U.filter(u => u.dyear === y && u.category === c), u => m === 'value' ? u.total : (u.bua > 0 ? u.bua : 0))) })),
        { fmt: m === 'value' ? v => (v / 1e9).toFixed(0) + ' Bn' : v => v >= 1e6 ? (v / 1e6).toFixed(2) + 'M' : v >= 1000 ? Math.round(v / 1000) + 'k' : fmtInt(v) }); }
    { const m = chartMode('inst'), pool = catPool('inst', U), yrs = [...new Set(pool.map(u => Math.round(u.years)))].sort((a, b) => a - b), w = u => m === 'value' ? u.total : (u.bua > 0 ? u.bua : 0);
      ovCard(B, 'inst', 'PAYMENT PLAN LENGTH', { toggle: VOLVAL, cat: 'inst', note: `${m === 'value' ? 'Value' : 'BUA'} offered on each shortest plan length · 8 years (Marakez standard) in orange` }).innerHTML = pool.length ?
        columns(yrs.map(y => y ? y + 'y' : 'Cash'), [{ name: m === 'value' ? 'Value' : 'BUA m²', color: '#001E61', vals: yrs.map(y => sum(pool.filter(u => Math.round(u.years) === y), w)) }], { mark: c => c === '8y', fmt: m === 'value' ? v => v >= 1e9 ? (v / 1e9).toFixed(v % 1e9 ? 1 : 0) + ' Bn' : (v / 1e6).toFixed(0) + ' mn' : fmtBuaAxis }) : '<div class="empty">No units in this category under the current filters.</div>'; }
    { const bands = [[0, 70, '<70'], [70, 100, '70–99'], [100, 130, '100–129'], [130, 150, '130–149'], [150, 170, '150–169'], [170, 200, '170–199'], [200, 250, '200–249'], [250, 300, '250–299'], [300, 400, '300–399'], [400, 1e9, '400+']];
      const pool = catPool('area', withBua);
      ovCard(B, 'area', 'TOTAL BUA BY UNIT SIZE BAND (m²)', { cat: 'area', note: 'Bands by unit BUA; bar height = total BUA in the band' }).innerHTML = pool.length ? columns(bands.map(b => b[2]), [{ name: 'BUA m²', color: '#4A6AAE', vals: bands.map(([a, b]) => sum(pool.filter(u => u.bua >= a && u.bua < b), u => u.bua)) }], { fmt: fmtBuaAxis }) : '<div class="empty">No units in this category under the current filters.</div>'; }
  } else if (S.ovSec === 'terms') {
    // every unit offers its shortest plan (Min DP / Min years) and its longest plan (Max DP / Max years)
    const m = chartMode('terms'), w = u => m === 'value' ? u.total : (u.bua > 0 ? u.bua : 0), totW = sum(U, w) || 1;
    const plansOf = u => { const a = [{ y: u.years || 0, dp: u.dp || 0 }]; if (u.maxyears > 0 && (u.maxyears !== u.years || (u.maxdp ?? u.dp) !== u.dp)) a.push({ y: u.maxyears, dp: u.maxdp ?? u.dp }); return a; };
    const yLab = y => y > 0 ? (Math.round(y * 10) / 10) + 'y' : 'Cash';
    const TOG = { toggle: VOLVAL };

    { // plan map: each distinct (down payment, years) offer is a bubble sized by the number of projects offering it
      const pts = new Map();
      group(U, 'project').forEach(g => { const seen = new Set(), mk = isMarakez(g.units[0].developer);
        g.units.forEach(u => plansOf(u).forEach(p => { const k = p.dp.toFixed(1) + '|' + p.y.toFixed(1); if (seen.has(k)) return; seen.add(k);
          let o = pts.get(k); if (!o) pts.set(k, o = { dp: p.dp, y: p.y, projects: [], mk: false }); o.projects.push(g.key); o.mk = o.mk || mk; })); });
      const P = [...pts.values()], W = 1100, H = 360, PD = { l: 56, r: 20, t: 16, b: 42 };
      const xmax = Math.max(8, Math.ceil(Math.max(...P.map(p => p.y)) + 1)), ymax = Math.min(100, Math.max(20, Math.ceil(Math.max(...P.map(p => p.dp)) / 5) * 5 + 5));
      const X = v => PD.l + v / xmax * (W - PD.l - PD.r), Y = v => H - PD.b - v / ymax * (H - PD.t - PD.b), rmax = Math.max(...P.map(p => p.projects.length));
      let g = '';
      for (let t = 0; t <= ymax; t += ymax > 40 ? 10 : 5) g += `<line x1="${PD.l}" x2="${W - PD.r}" y1="${Y(t)}" y2="${Y(t)}" stroke="var(--line)" stroke-dasharray="2 3"/><text x="${PD.l - 6}" y="${Y(t) + 4}" font-size="11" text-anchor="end" opacity=".65">${t}%</text>`;
      for (let t = 0; t <= xmax; t++) g += `<text x="${X(t)}" y="${H - PD.b + 16}" font-size="11" text-anchor="middle" opacity=".65">${t ? t + 'y' : 'Cash'}</text>`;
      g += `<text x="${(W + PD.l) / 2}" y="${H - 6}" font-size="11" text-anchor="middle" opacity=".8">Installment years</text><text transform="translate(14,${(H - PD.b + PD.t) / 2}) rotate(-90)" font-size="11" text-anchor="middle" opacity=".8">Down payment</text>`;
      g += `<circle cx="${X(8)}" cy="${Y(5)}" r="16" fill="none" stroke="var(--org)" stroke-width="1.5" stroke-dasharray="3 3"/>`;
      P.sort((a, b) => b.projects.length - a.projects.length).forEach(p => { const r = 4 + 14 * Math.sqrt(p.projects.length / rmax);
        g += `<circle cx="${X(p.y)}" cy="${Y(p.dp)}" r="${r.toFixed(1)}" fill="var(--nav)" fill-opacity=".5" stroke="var(--bg)" data-tip="${esc(`<b>${p.dp.toFixed(1)}% down · ${yLab(p.y)}</b><br>${p.projects.length} project${p.projects.length > 1 ? 's' : ''}: ${p.projects.slice(0, 12).join(', ')}${p.projects.length > 12 ? ' …' : ''}`)}"/>`; });
      P.filter(p => p.mk).forEach(p => { g += `<circle cx="${X(p.y)}" cy="${Y(p.dp)}" r="5.5" fill="var(--org)" stroke="var(--bg)" stroke-width="1.5" style="pointer-events:none"/>`; });
      ovCard(B, 'tmap', 'PAYMENT PLAN MAP — DOWN PAYMENT VS INSTALLMENT YEARS', { wide: true, note: 'Each bubble is a plan on offer (shortest and longest plan per unit); size = number of projects offering it · Marakez in orange',
        csv: [['Down payment %', 'Installment years', 'Projects', 'Project names'], () => P.map(p => [p.dp, p.y, p.projects.length, p.projects.join('; ')])] }).innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="100%">${g}</svg><div class="legend"><span><i style="background:var(--nav);opacity:.6"></i>Plans on offer</span><span><i style="background:var(--org)"></i>Marakez plans</span><span><i style="background:none;border:1.5px dashed var(--org)"></i>Marakez standard · 5% + 5% after 3 months · 8 years</span></div>`;
    }
    { // plan length concentration (shortest plan per unit), share of value / BUA
      const pool = catPool('tlen', U), tw = sum(pool, w) || 1, ys = [...new Set(pool.map(u => Math.round(u.years)))].sort((a, b) => a - b);
      ovCard(B, 'terms', 'PLAN LENGTH CONCENTRATION', { ...TOG, cat: 'tlen', note: `Share of ${m === 'value' ? 'value' : 'BUA'} by shortest plan offered` }).innerHTML = pool.length ?
        columns(ys.map(yLab), [{ name: 'Share', color: '#001E61', vals: ys.map(y => sum(pool.filter(u => Math.round(u.years) === y), w) / tw * 100) }], { fmt: v => v.toFixed(v < 10 ? 1 : 0) + '%', mark: c => c === '8y' }) : '<div class="empty">No units in this category under the current filters.</div>';
    }
    { // down payment concentration
      const bands = [[0, 0.01, '0%'], [0.01, 5, '<5%'], [5, 5.01, '5%'], [5.01, 10, '5–10%'], [10, 10.01, '10%'], [10.01, 15, '10–15%'], [15, 20.01, '15–20%'], [20.01, 30.01, '20–30%'], [30.01, 101, '30%+']];
      ovCard(B, 'terms', 'DOWN PAYMENT CONCENTRATION', { ...TOG, note: `Share of ${m === 'value' ? 'value' : 'BUA'} by lowest down payment offered` }).innerHTML =
        columns(bands.map(b => b[2]), [{ name: 'Share', color: '#D9620C', vals: bands.map(([a, b]) => sum(U.filter(u => (u.dp || 0) >= a && (u.dp || 0) < b), w) / totW * 100) }], { fmt: v => v.toFixed(v < 10 ? 1 : 0) + '%' });
    }
    { // maintenance deposit concentration
      const withM = U.filter(u => u.maint > 0), vals = [...new Set(withM.map(u => u.maint))].sort((a, b) => a - b), tw = sum(withM, w) || 1;
      ovCard(B, 'terms', 'MAINTENANCE DEPOSIT CONCENTRATION', { ...TOG, note: withM.length ? `Share of ${m === 'value' ? 'value' : 'BUA'} by maintenance deposit · ${fmtInt(U.length - withM.length)} units without a stated deposit excluded` : '' }).innerHTML =
        withM.length ? columns(vals.map(v => v + '%'), [{ name: 'Share', color: '#4A6AAE', vals: vals.map(v => sum(withM.filter(u => u.maint === v), w) / tw * 100) }], { fmt: v => v.toFixed(v < 10 ? 1 : 0) + '%' }) : '<div class="empty">No maintenance deposit in this snapshot. Re-run the pipeline to add it.</div>';
    }
    { // plan structure placeholder
      ovCard(B, 'tsoon', 'PLAN STRUCTURE — EQUAL / FRONT / BACK LOADED').innerHTML =
        `<div class="empty">Needs the payment plans sheet.<br><br>Once it's added, this card shows the mix of Equal, Front-loaded and Back-loaded plans, and each plan's schedule: down payment, 1 / 3 / 6-month payments, delivery payment and remaining installments.</div>`;
    }
    { // matrix: plan length x down payment
      const ys = [...new Set(U.map(u => Math.round(u.years)))].sort((a, b) => a - b);
      const dps = [[0, 0.01, '0%'], [0.01, 5.01, '≤5%'], [5.01, 10.01, '5–10%'], [10.01, 15.01, '10–15%'], [15.01, 20.01, '15–20%'], [20.01, 30.01, '20–30%'], [30.01, 101, '30%+']];
      const cell = (y, a, b) => sum(U.filter(u => Math.round(u.years) === y && (u.dp || 0) >= a && (u.dp || 0) < b), w) / totW * 100;
      const grid = ys.map(y => dps.map(([a, b]) => cell(y, a, b))), hi = Math.max(...grid.flat());
      ovCard(B, 'terms', 'DOWN PAYMENT × PLAN LENGTH', { wide: true, ...TOG, note: `Share of ${m === 'value' ? 'value' : 'BUA'} in each combination of shortest plan and its down payment · darker = more supply` }).innerHTML =
        `<div class="tw" style="border:0;max-height:none"><table class="mx"><thead><tr><th>Plan length</th>${dps.map(d => `<th class="n">${d[2]} down</th>`).join('')}<th class="n">Total</th></tr></thead><tbody>${ys.map((y, i) => `<tr><td><b>${yLab(y)}</b></td>${grid[i].map((v, j) => v >= 0.05 ? `<td class="n" style="background:rgba(0,30,97,${(0.05 + v / hi * 0.85).toFixed(2)});color:${v / hi > .45 ? '#fff' : 'inherit'}" data-tip="${esc(`<b>${yLab(y)} · ${dps[j][2]} down</b><br>${v.toFixed(1)}% of ${m === 'value' ? 'value' : 'BUA'}`)}">${v.toFixed(1)}%</td>` : (v > 0 ? '<td class="n e">&lt;0.1%</td>' : '<td class="n e">·</td>')).join('')}<td class="n"><b>${sum(grid[i]).toFixed(1)}%</b></td></tr>`).join('')}</tbody></table></div>`;
    }
    { // plans by project
      const rows = group(U, 'project').map(g => { const us = g.units, mk = isMarakez(us[0].developer);
        const sh = us.reduce((b, u) => u.years < b.years || (u.years === b.years && u.dp < b.dp) ? u : b, us[0]);
        const lg = us.reduce((b, u) => (u.maxyears || u.years) > (b.maxyears || b.years) ? u : b, us[0]);
        const mt = us.filter(u => u.maint > 0);
        return { p: g.key, d: us[0].developer, mk, v: g.v, b: g.b, sy: sh.years, sd: sh.dp, ly: lg.maxyears || lg.years, ld: lg.maxdp ?? lg.dp, mt: mt.length ? avg(mt, u => u.maint) : NaN,
          disc: 1 - avg(us.filter(u => u.sqm > 0), npvOf) / avg(us.filter(u => u.sqm > 0), u => u.sqm) }; }).sort((a, b) => b.v - a.v);
      const pl = (dp, y) => `${(+dp).toFixed(dp % 1 ? 1 : 0)}% · ${yLab(y)}`;
      ovCard(B, 'tproj', 'PAYMENT TERMS BY PROJECT', { wide: true, note: `Sorted by value listed · NPV discount = how far ${NPV}% NPV sits below nominal price per sqm · Marakez in orange`,
        csv: [['Project', 'Developer', 'Value EGP', 'BUA m2', 'Shortest plan DP %', 'Shortest plan years', 'Longest plan DP %', 'Longest plan years', 'Maintenance %', `NPV discount @${NPV}%`], () => rows.map(r => [r.p, r.d, Math.round(r.v), Math.round(r.b), r.sd, r.sy, r.ld, r.ly, isFinite(r.mt) ? r.mt.toFixed(1) : '', (r.disc * 100).toFixed(1) + '%'])] }).innerHTML =
        `<div class="tw" style="max-height:520px"><table><thead><tr><th>Project</th><th>Developer</th><th class="n">Value</th><th class="n">BUA</th><th class="n">Shortest plan</th><th class="n">Longest plan</th><th class="n">Maintenance</th><th class="n">NPV discount</th></tr></thead><tbody>${rows.map(r =>
          `<tr${r.mk ? ' style="color:var(--org);font-weight:700"' : ''}><td>${esc(r.p)}</td><td>${esc(r.d)}</td><td class="n">${fmtMoney(r.v)}</td><td class="n">${fmtBua(r.b)}</td><td class="n">${pl(r.sd, r.sy)}</td><td class="n">${pl(r.ld, r.ly)}</td><td class="n">${isFinite(r.mt) ? r.mt.toFixed(r.mt % 1 ? 1 : 0) + '%' : '–'}</td><td class="n" style="color:var(--org)">${pct(r.disc, 0)}</td></tr>`).join('')}</tbody></table></div>`;
    }
  } else {
    const psmRank = (id, title, key, minN = 1, withCat = false) => {
      const pool = withCat ? catPool(id, priced) : priced;
      const it = group(pool, key).filter(g => g.n >= minN).map(g => ({ label: g.key, val: avg(g.units, u => u.sqm), q: avg(g.units, npvOf), n: g.n, mk: isMarakez(key === 'developer' ? g.key : g.units[0].developer),
        tip: `<b>${esc(g.key)}</b><br>${fmtInt(g.n)} units<br>Nominal EGP ${fmtInt(avg(g.units, u => u.sqm))}<br>NPV @${NPV}% EGP ${fmtInt(avg(g.units, npvOf))}` })).sort((a, b) => b.val - a.val);
      ovCard(B, id, title, { cat: withCat ? id : null, csv: [['Item', 'Units', 'Avg price/sqm', `NPV price/sqm @${NPV}%`], () => it.map(i => [i.label, i.n, Math.round(i.val), Math.round(i.q)])] }).innerHTML = it.length ?
        `<div class="rkh"><span>Nominal</span><span style="color:var(--org)">NPV</span></div>` + ranked(it, { fmt: fmtK, extra: i => `<b style="color:var(--org)">${fmtK(i.q)}</b>` }) : '<div class="empty">No units in this category under the current filters.</div>';
    };
    psmRank('psz', 'PRICE / SQM BY SUB ZONE', 'subzone', 1, true);
    psmRank('ptp', 'PRICE / SQM BY UNIT TYPE', 'ptype');
    { // matrix: unit type x finishing
      const types = [...new Set(priced.map(u => u.ptype))].sort(), fins = [...new Set(priced.map(u => u.finishing).filter(Boolean))];
      const order = ['Not Finished Core Shell', 'Semi Finished', 'Flexi Finishing', 'Fully Finished', 'Fully Finished Furnished', 'Premium', 'Luxury', 'Ultra-Luxury'];
      fins.sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99));
      const cell = {}; priced.forEach(u => { const k = u.ptype + '\u0001' + u.finishing; (cell[k] = cell[k] || []).push(u); });
      const vals = Object.values(cell).map(a => avg(a, u => u.sqm)), lo = Math.min(...vals), hi = Math.max(...vals);
      ovCard(B, 'pfin', 'PRICE / SQM BY UNIT TYPE AND FINISHING', { wide: true, note: 'Average nominal price per sqm (EGP k) · darker = higher · hover for NPV and unit count',
        csv: [['Unit type', 'Finishing', 'Units', 'Avg price/sqm', `NPV price/sqm @${NPV}%`], () => Object.entries(cell).map(([k, a]) => [...k.split('\u0001'), a.length, Math.round(avg(a, u => u.sqm)), Math.round(avg(a, npvOf))])] }).innerHTML =
        `<div class="tw" style="border:0;max-height:none"><table class="mx"><thead><tr><th>Unit type</th>${fins.map(f => `<th class="n">${esc(f)}</th>`).join('')}</tr></thead><tbody>${types.map(t => `<tr><td><b>${esc(t)}</b></td>${fins.map(f => {
          const a = cell[t + '\u0001' + f]; if (!a) return '<td class="n e">·</td>'; const v = avg(a, u => u.sqm), s = (v - lo) / (hi - lo || 1);
          return `<td class="n" style="background:rgba(0,30,97,${(0.06 + s * 0.8).toFixed(2)});color:${s > .45 ? '#fff' : 'inherit'}" data-tip="${esc(`<b>${t}</b> · ${f}<br>Nominal EGP ${fmtInt(v)}<br>NPV @${NPV}% EGP ${fmtInt(avg(a, npvOf))}<br>${a.length} units`)}">${fmtK(v)}</td>`; }).join('')}</tr>`).join('')}</tbody></table></div>`;
    }
    psmRank('pdev', 'PRICE / SQM BY DEVELOPER (10+ UNITS)', 'developer', 10, true);
    psmRank('pfn', 'PRICE / SQM BY FINISHING', 'finishing', 1, true);
  }
}
