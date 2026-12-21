import { renderTab } from './main.js';
import { renderOverview } from './overview.js';
import { P } from './projects.js';
import { FILTERS, S, filtered, isCom, passes } from './state.js';
import { $, esc, fmtInt, fmtMoney, h, pct, sum } from './util.js';

/* ---------- multi-select control ---------- */
export function multiSelect({ label, options, selected, onChange, single = false, width }) {
  const wrap = h('div', { class: 'ms' });
  const btn = h('button', { type: 'button' });
  const setLabel = () => {
    btn.textContent = !selected.size ? label : selected.size === 1 ? `${label}: ${[...selected][0]}` : `${label}: ${selected.size} selected`;
    btn.classList.toggle('act', selected.size > 0);
  };
  setLabel();
  const pop = h('div', { class: 'pop' });
  if (width) pop.style.width = width;
  const search = h('input', { type: 'search', placeholder: 'Search…' });
  const links = h('div', { class: 'links' }, single ? '<a data-a="clear">Clear</a>' : '<a data-a="all">Select all</a><a data-a="clear">Clear</a>');
  const list = h('div', { class: 'opts' });
  const draw = () => {
    const q = search.value.toLowerCase();
    list.innerHTML = options.filter(o => !q || String(o.v).toLowerCase().includes(q)).slice(0, 400).map(o =>
      `<label><input type="${single ? 'radio' : 'checkbox'}" ${selected.has(String(o.v)) ? 'checked' : ''} data-v="${esc(o.v)}">${esc(o.label ?? o.v ?? '')}${o.n != null ? `<em>${fmtInt(o.n)}</em>` : ''}</label>`).join('') || '<div class="note">No matches</div>';
  };
  search.oninput = draw;
  list.onchange = e => {
    S.msKeep = { label, scroll: list.scrollTop, q: search.value };
    const v = e.target.dataset.v;
    if (single) { selected.clear(); selected.add(v); wrap.classList.remove('open'); }
    else e.target.checked ? selected.add(v) : selected.delete(v);
    setLabel(); onChange();
  };
  links.onclick = e => {
    const a = e.target.dataset.a; if (!a) return;
    if (a === 'clear') selected.clear();
    if (a === 'all') { const q = search.value.toLowerCase(); options.filter(o => !q || String(o.v).toLowerCase().includes(q)).forEach(o => selected.add(String(o.v))); }
    S.msKeep = { label, scroll: list.scrollTop, q: search.value };
    draw(); setLabel(); onChange();
  };
  btn.onclick = e => { e.stopPropagation(); document.querySelectorAll('.ms.open').forEach(m => m !== wrap && m.classList.remove('open')); wrap.classList.toggle('open'); if (wrap.classList.contains('open')) { draw(); search.focus(); } };
  pop.onclick = e => e.stopPropagation();
  pop.append(search, links, list); wrap.append(btn, pop);
  // reopen after a redraw if this was the dropdown being used, at the same scroll position
  const k = S.msKeep;
  if (k && k.label === label && !single) { S.msKeep = null; search.value = k.q || ''; wrap.classList.add('open'); draw(); requestAnimationFrame(() => { list.scrollTop = k.scroll; }); }
  return wrap;
}
document.addEventListener('click', () => { S.msKeep = null; document.querySelectorAll('.ms.open').forEach(m => m.classList.remove('open')); });

export function optionsFor(field, pool, f, skip) {
  const cnt = new Map();
  for (const u of pool) if (passes(u, f, skip)) { const v = String(u[field] ?? ''); if (v) cnt.set(v, (cnt.get(v) || 0) + 1); }
  for (const v of (f[field] || [])) if (!cnt.has(v)) cnt.set(v, 0);
  const num = field === 'bedrooms' || field === 'dyear';
  return [...cnt].map(([v, n]) => ({ v, n })).sort((a, b) => num ? a.v - b.v : field === 'project' || field === 'developer' ? a.v.localeCompare(b.v) : b.n - a.n);
}

export function renderFilterbar() {
  const bar = $('#filterbar'); bar.innerHTML = '';
  bar.style.display = 'none'; return; // filters live in the Overview side menu now
  bar.style.display = 'flex';
  bar.append(h('span', { class: 'lbl' }, 'Filters'));
  for (const [k, label] of FILTERS) {
    S.f[k] = S.f[k] || new Set();
    bar.append(multiSelect({ label, options: optionsFor(k, S.U, S.f, k), selected: S.f[k], onChange: () => { renderFilterbar(); renderTab(); } }));
  }
  // NPV rate: one setting shared by Overview, Raw Data and Benchmarking
  const npv = h('span', { class: 'npvbox', title: 'Discount rate used for every NPV figure' },
    `<span class="lbl">NPV</span><button type="button" data-d="-0.5">−</button><input type="number" step="0.5" min="0" max="60" value="${S.bm.npv}"><span>%</span><button type="button" data-d="0.5">+</button>`);
  const inp = $('input', npv);
  const setNpv = v => { v = Math.max(0, Math.min(60, Math.round(v * 2) / 2)); if (!isFinite(v)) return; S.bm.npv = v; inp.value = v; renderTab(); };
  npv.querySelectorAll('button').forEach(b => b.onclick = () => setNpv(S.bm.npv + +b.dataset.d));
  inp.onchange = () => setNpv(+inp.value);
  bar.append(npv);
  const n = filtered().length;
  bar.append(h('span', { class: 'count' }, `${fmtInt(n)} of ${fmtInt(S.U.length)} units`));
  const r = h('span', { class: 'reset' }, 'Reset'); r.onclick = () => { S.f = {}; renderFilterbar(); renderTab(); }; bar.append(r);
}

/* ---------- small chart helpers ---------- */
export function group(units, key) {
  const m = new Map();
  for (const u of units) { const k = typeof key === 'function' ? key(u) : u[key]; if (k === '' || k == null) continue; let g = m.get(k); if (!g) m.set(k, g = { key: k, n: 0, v: 0, b: 0, units: [] }); g.n++; g.v += u.total; g.b += u.bua > 0 ? u.bua : 0; g.units.push(u); }
  return [...m.values()];
}
export const csvCell = v => /[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : v;
export function downloadCSV(name, header, rows) {
  const txt = '﻿' + [header, ...rows].map(r => r.map(csvCell).join(',')).join('\n');
  const a = h('a', { href: URL.createObjectURL(new Blob([txt], { type: 'text/csv' })), download: name + '.csv' }); document.body.append(a); a.click(); a.remove();
}
export function card(title, { wide = false, right = '' } = {}) {
  const c = h('div', { class: 'card' + (wide ? ' wide' : '') });
  c.innerHTML = `<div class="ch"><h2>${esc(title)}</h2><div class="r">${right}</div></div><div class="cb"></div>`;
  return c;
}
export function addCSVIcon(c, name, header, rows) {
  const i = h('span', { class: 'icon', title: 'Download this chart\'s data' }, 'CSV'); i.onclick = () => downloadCSV(name, header, rows()); $('.r', c).append(i);
}
export function hbars(items, { fmt = fmtInt, share = false, color = '', limit = 15, total } = {}) {
  const shown = items.slice(0, limit), max = Math.max(...shown.map(i => i.val), 0) || 1, tot = total ?? sum(items, i => i.val);
  return `<div class="hb">` + shown.map(i => `<div class="l" title="${esc(i.label)}">${esc(i.label)}</div><div class="t" title="${esc(i.tip || '')}"><i class="${color}" style="width:${(i.val / max * 100).toFixed(1)}%"></i></div><div class="n">${share ? pct(i.val / tot) : fmt(i.val)}</div>`).join('') + `</div>` +
    (items.length > limit ? `<div class="note" style="margin-top:6px">Top ${limit} of ${items.length}</div>` : '');
}
export function vbars(items, fmt = fmtInt) {
  const max = Math.max(...items.map(i => i.val), 0) || 1;
  return `<div class="vb">${items.map(i => `<div class="c" title="${esc(i.label)}: ${fmt(i.val)}"><i style="height:${(i.val / max * 100).toFixed(1)}%"><span>${fmt(i.val)}</span></i></div>`).join('')}</div><div class="vbl">${items.map(i => `<div>${esc(i.label)}</div>`).join('')}</div>`;
}
export const seg = (opts, cur, attr) => `<span class="seg">${opts.map(([v, l]) => `<button data-${attr}="${v}" class="${v === cur ? 'on' : ''}">${l}</button>`).join('')}</span>`;

/* ---------- OVERVIEW (Marakez brand: navy #001E61 + orange #D9620C, tints and neutrals) ---------- */
export const NAVY = 'var(--nav)', ORANGE = 'var(--org)';
// categorical palette built from the two brand colours, their tints and a neutral
export const BRAND = ['#001E61', '#D9620C', '#4A6AAE', '#F2A15F', '#8FA3CF', '#9E4A0B', '#C6D0E6', '#F8D2B0', '#5B6478', '#B5BCCB'];
export const brandAt = i => BRAND[i % BRAND.length];
export const isMarakez = s => /marakez/i.test(s || '');
// S.ovSec and S.cm start in state.js
export const chartMode = id => S.cm[id] || 'value';

document.addEventListener('mousemove', e => {
  const t = e.target.closest && e.target.closest('[data-tip]'), tip = $('#tip');
  if (!t) { tip.style.display = 'none'; return; }
  tip.innerHTML = t.dataset.tip; tip.style.display = 'block';
  tip.style.left = Math.min(e.clientX + 14, innerWidth - tip.offsetWidth - 8) + 'px'; tip.style.top = Math.min(e.clientY + 14, innerHeight - tip.offsetHeight - 8) + 'px';
});

// All / SF / MF switch: catId names the switch, catPool applies it
export const CATS = [['all', 'All'], ['sf', 'SF'], ['mf', 'MF']];
export const catOf = catId => isCom() ? 'all' : S.cm[catId + ':cat'] || 'all';
export const catPool = (catId, pool) => { const c = catOf(catId); return c === 'all' ? pool : pool.filter(u => u.category === (c === 'sf' ? 'Single Family' : 'Multi Family')); };
export function ovCard(box, id, title, { wide = false, toggle = null, csv = null, note = '', cat = null } = {}) {
  const c = h('div', { class: 'card' + (wide ? ' wide' : '') });
  const cur = S.cm[id] || (toggle && toggle[0][0]);
  const tg = toggle ? `<span class="seg sm">${toggle.map(([v, l]) => `<button data-v="${esc(v)}" class="${cur === v ? 'on' : ''}">${esc(l)}</button>`).join('')}</span>` : '';
  const ct = cat && !isCom() ? `<span class="seg sm">${CATS.map(([v, l]) => `<button data-c="${v}" class="${catOf(cat) === v ? 'on' : ''}" title="${v === 'all' ? 'All categories' : v === 'sf' ? 'Single Family only' : 'Multi Family only'}">${l}</button>`).join('')}</span>` : '';
  c.innerHTML = `<div class="ch"><h2>${esc(title)}</h2><div class="r">${tg}${ct}</div></div>${note ? `<p class="note" style="margin:-4px 0 10px">${note}</p>` : ''}<div class="cb"></div>`;
  if (toggle) c.querySelectorAll('.seg button[data-v]').forEach(b => b.onclick = () => { S.cm[id] = b.dataset.v; renderOverview(); });
  if (cat) c.querySelectorAll('.seg button[data-c]').forEach(b => b.onclick = () => { S.cm[cat + ':cat'] = b.dataset.c; renderOverview(); });
  if (csv) addCSVIcon(c, title, csv[0], csv[1]);
  $(box).append(c);
  return $('.cb', c);
}
export const VOLVAL = [['value', 'Value'], ['bua', 'BUA']];
export const fmtBuaAxis = v => v >= 1e6 ? (v / 1e6).toFixed(v % 1e6 ? 1 : 0) + 'M' : v >= 1000 ? Math.round(v / 1000) + 'k' : fmtInt(v);
export const fmtBua = v => !isFinite(v) ? '–' : v >= 1e6 ? (v / 1e6).toFixed(2) + 'M m²' : v >= 1e3 ? Math.round(v / 1e3) + 'k m²' : fmtInt(v) + ' m²';

/* ranked bars: navy, Marakez in orange, optional extra columns */
export function ranked(items, { fmt = fmtInt, maxH = 340, extra } = {}) {
  const max = Math.max(...items.map(i => i.val), 0) || 1;
  return `<div class="rk" style="max-height:${maxH}px">${items.map((i, n) => `<div class="rr${i.mk ? ' mk' : ''}" data-tip="${esc(i.tip || '')}"><span class="ix">${n + 1}</span><span class="l">${esc(i.label)}</span><span class="t"><i style="width:${(i.val / max * 100).toFixed(2)}%"></i></span><span class="n">${fmt(i.val)}</span>${extra ? `<span class="x">${extra(i)}</span>` : ''}</div>`).join('')}</div>`;
}

/* composition: one 100% bar + legend table */
export function composition(items, { unit = 'units', top = 8 } = {}) {
  const sorted = [...items].sort((a, b) => b.val - a.val), tot = sum(sorted, i => i.val) || 1;
  let shown = sorted.slice(0, top); const rest = sorted.slice(top);
  if (rest.length) shown.push({ label: `Other (${rest.length})`, val: sum(rest, i => i.val), n: sum(rest, i => i.n), v: sum(rest, i => i.v), b: sum(rest, i => i.b) });
  return `<div class="comp">${shown.map((i, k) => `<i style="width:${(i.val / tot * 100).toFixed(3)}%;background:${brandAt(k)}" data-tip="${esc(`<b>${i.label}</b><br>${pct(i.val / tot, 1)} · ${fmtMoney(i.v)} · ${fmtBua(i.b)} · ${fmtInt(i.n)} units`)}"></i>`).join('')}</div>
  <table class="lg"><tbody>${shown.map((i, k) => `<tr><td><i style="background:${brandAt(k)}"></i>${esc(i.label)}</td><td class="n"><b>${pct(i.val / tot, 1)}</b></td><td class="n">${fmtMoney(i.v)}</td><td class="n">${fmtBua(i.b)}</td></tr>`).join('')}</tbody></table>`;
}

/* columns with a value axis, optionally stacked */
export const niceMax = m => { if (!(m > 0)) return 1; const p = Math.pow(10, Math.floor(Math.log10(m))), f = m / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 4 ? 4 : f <= 5 ? 5 : f <= 8 ? 8 : 10) * p; };
export function columns(cats, series, { fmt = fmtInt, H = 280, mark } = {}) {
  const W = 560, P = { l: 46, r: 8, t: 22, b: 36 };
  const totals = cats.map((_, i) => sum(series, s => s.vals[i] || 0)), max = niceMax(Math.max(...totals, 0) * 1.08);
  const step = (W - P.l - P.r) / cats.length, bw = Math.min(40, step * 0.62), Y = v => H - P.b - v / max * (H - P.t - P.b);
  let g = '';
  for (let t = 0; t <= 4; t++) { const v = max / 4 * t; g += `<line x1="${P.l}" x2="${W - P.r}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)" ${t ? 'stroke-dasharray="2 3"' : ''}/><text x="${P.l - 6}" y="${Y(v) + 4}" font-size="10.5" text-anchor="end" opacity=".65">${fmt(v)}</text>`; }
  cats.forEach((c, i) => {
    const x = P.l + step * i + (step - bw) / 2; let acc = 0;
    series.forEach(s => { const v = s.vals[i] || 0; if (!v) return; const col = mark && mark(c) ? ORANGE : s.color;
      g += `<rect x="${x}" y="${Y(acc + v)}" width="${bw}" height="${Y(acc) - Y(acc + v)}" fill="${col}" data-tip="${esc(`<b>${c}</b>${series.length > 1 ? ' · ' + s.name : ''}<br>${fmt(v)}`)}"/>`; acc += v; });
    g += `<text x="${x + bw / 2}" y="${Y(acc) - 5}" font-size="10.5" font-weight="700" text-anchor="middle">${totals[i] ? fmt(totals[i]) : ''}</text><text x="${x + bw / 2}" y="${H - P.b + 15}" font-size="10.5" text-anchor="middle" opacity=".8">${esc(c)}</text>`;
  });
  const legend = series.length > 1 ? `<div class="legend">${series.map(s => `<span><i style="background:${s.color};border-radius:2px"></i>${esc(s.name)}</span>`).join('')}</div>` : '';
  return `<svg viewBox="0 0 ${W} ${H}" width="100%">${g}</svg>${legend}`;
}
