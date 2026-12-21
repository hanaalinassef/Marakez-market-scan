import { renderFilterbar } from './components.js';
import { renderTab } from './main.js';
import { renderBank } from './raw.js';
import { $, COMMERCIAL, SINGLE, esc, fmtInt } from './util.js';

// note shown wherever converted prices appear
export const fxNote = U => { const fx = S.snap && S.snap.fx, n = U.filter(u => u.curr === 'USD').length;
  return fx && n ? `${fmtInt(n)} USD-priced unit${n === 1 ? '' : 's'} converted at ${fx.USD} EGP/USD (${esc(fx.as_of)})` : ''; };

export const S = {
  sideOff: true, // Overview filter menu starts closed
  ovSec: 'supply', cm: {}, // Overview section and per-chart modes
  index: [], snap: null, ALL: [], U: [], trends: null, tab: 'overview',
  market: (() => { try { return localStorage.getItem('mms_market') || 'residential'; } catch (e) { return 'residential'; } })(),
  f: {},            // global filters: field -> Set
  mode: 'volume',   // overview volume/value
  bm: { base: null, comps: new Set(), ptype: new Set(), bedrooms: new Set(), from: '', to: '', npv: 16, ran: false },
  raw: { q: '', sort: 'total', dir: -1, page: 0 },
};
export const FILTERS = [
  ['district', 'District'], ['subzone', 'Sub Zone'], ['developer', 'Developer'], ['project', 'Project'], ['category', 'Category'],
  ['ptype', 'Property Type'], ['bedrooms', 'Bedrooms'], ['finishing', 'Finishing'], ['delivery', 'Delivery Type'], ['dyear', 'Delivery Year'],
];

/* ---------- NPV (same method as the Market Scan skill) ----------
   Down payment at signing; balance in equal quarterly installments over the plan years, first one a quarter after signing;
   annual rate converted to an effective quarterly rate. No plan years = cash = NPV equals nominal. */
export function npvFactor(years, dpPct, rate) {
  if (!(years > 0)) return 1;
  const q = Math.pow(1 + rate / 100, 0.25) - 1, n = Math.max(1, Math.round(years * 4)), dp = Math.min(1, (dpPct || 0) / 100);
  return dp + (1 - dp) / n * (q > 0 ? (1 - Math.pow(1 + q, -n)) / q : n);
}

/* ---------- data loading ---------- */
export async function getJSON(url) { const r = await fetch(url, { cache: 'no-cache' }); if (r.status === 401 || r.redirected && /login/.test(r.url)) { throw new Error('login'); } if (!r.ok) throw new Error(url + ' ' + r.status); return r.json(); }

export async function loadSnapshot(entry) {
  $('#loading').style.display = 'block';
  const d = await getJSON('data/' + entry.file);
  const U = new Array(d.n), C = d.cat, N = d.num, D = d.dict;
  for (let i = 0; i < d.n; i++) {
    const u = { id: d.id[i], ready: d.ready[i] };
    for (const f in C) u[f] = D[f][C[f][i]];
    for (const f in N) u[f] = N[f][i];
    u.dyear = u.ready ? u.ready.slice(0, 4) : '';
    u.category = COMMERCIAL.test(u.ptype) ? 'Commercial' : SINGLE.test(u.ptype) ? 'Single Family' : 'Multi Family';
    U[i] = u;
  }
  S.snap = entry; S.ALL = U; applyMarket(false);
  $('#loading').style.display = 'none';
}

/* ---------- master market switch: Residential / Commercial ---------- */
export const isCom = () => S.market === 'commercial';
export function applyMarket(reset = true) {
  S.U = S.ALL.filter(u => (u.category === 'Commercial') === isCom());
  if (reset) { // filters, picks and selections from the other market don't carry over
    S.f = {}; S.raw.page = 0; S.bm.base = null; S.bm.comps.clear(); S.bm.ptype.clear(); S.bm.bedrooms.clear(); S.bm.ran = false;
    S.pricingDistrict = null; const p = $('#tab-pricing'); if (p) p.dataset.loaded = '';
  }
  S.bankCat = S.market;
  document.querySelectorAll('#mktSw button').forEach(b => { const on = b.dataset.mk === S.market; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
}
export function setMarket(m) {
  if (m === S.market) return;
  S.market = m; try { localStorage.setItem('mms_market', m); } catch (e) {}
  applyMarket(true); const ov = $('#tab-overview'); if (ov) ov.innerHTML = ''; renderFilterbar(); renderBank(); renderTab();
}
export function emptyMarket(el) {
  if (el.id === 'tab-overview') el.classList.remove('noside');
  el.innerHTML = `<div class="empty" style="margin-top:20px"><b>No ${S.market} units in the ${esc(S.snap.date)} snapshot.</b><br><br>Upload a ${S.market} raw sheet from the Raw Data tab, pick another snapshot, or switch the market at the top.</div>`;
}

/* ---------- filtering ---------- */
export function passes(u, f, skip) {
  for (const k in f) { if (k === skip) continue; const s = f[k]; if (s && s.size && !s.has(String(u[k]))) return false; }
  return true;
}
export const filtered = () => S.U.filter(u => passes(u, S.f));
