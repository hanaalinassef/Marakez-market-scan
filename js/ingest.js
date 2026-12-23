// In-browser data pipeline: turns a Nawy Radar raw sheet into the files the dashboard reads
// (data/snapshots/<date>.json, data/index.json, data/trends.json, pricing/*.html, pricing/pages.json)
// and saves them to the private "market-data" bucket. Admin only (storage RLS).
// Output formats match the files the original server pipeline produced.
import { sb } from './supabase.js';
import { BUCKET, clearFileCache, catalogGet, catalogSet } from './bundle.js';
import { COMMERCIAL } from './util.js';

/* ---------- value parsing (xlsx cells or csv text) ---------- */
const txt = v => v instanceof Date ? ymd(v) : String(v ?? '').trim();
const dash = v => { const s = txt(v); return s === '' ? '-' : s; };
const num = v => {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return isFinite(v) ? v : null;
  const s = String(v).trim().replace(/,/g, '').replace(/%$/, '');
  if (!s || s === '-') return null;
  const n = Number(s); return isFinite(n) ? n : null;
};
// percentages arrive as 0.1 (xlsx), "10.0%" or "10" (csv): always return percent units (10)
const pct = v => {
  if (typeof v === 'string' && v.trim().endsWith('%')) return num(v);
  const n = num(v); return n == null ? null : n <= 1 ? +(n * 100).toFixed(4) : n;
};
function ymd(v) {
  const p2 = n => String(n).padStart(2, '0');
  if (v instanceof Date) { if (isNaN(v)) return ''; const d = new Date(v.getTime() + 12 * 3600e3); return d.toISOString().slice(0, 10); }
  if (typeof v === 'number' && v > 20000 && v < 80000) return new Date(Math.round((v - 25569) * 864e5)).toISOString().slice(0, 10);
  const s = String(v ?? '').trim(); if (!s || s === '-') return '';
  const m = s.match(/^(\d{4})-(\d{2})(?:-(\d{2}))?/); if (m) return `${m[1]}-${m[2]}-${m[3] || '01'}`;
  const d = new Date(s); return isNaN(d) ? '' : `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
}
const titleIfLower = s => s && s === s.toLowerCase() ? s.replace(/\b\w/g, c => c.toUpperCase()) : s;
const round2 = v => Math.round(v * 100) / 100;

/* ---------- payment plans sheet (Nawy Radar "Raw Payment Plans") ---------- */
export const PLAN_COLS = { id: 'Payment Plan ID', project: 'Project Name', phase: 'Phase Name', cat: 'Property Category', delivery: 'Delivery Type',
  ptype: 'Payment Type', itype: 'Installment Type', disc: 'Discount', dp: 'Down Payment', m1: '1 Months', m3: '3 Months', m6: '6 Months',
  bulk: 'Total Bulk Payments %', delpay: 'Delivery Payment', years: 'Installment Years', maint: 'Maintenance', developer: 'Developer Name', district: 'Districts' };
export const isPlansHead = head => ['Project Name', 'Down Payment', 'Installment Years'].every(c => head.includes(c)) && (head.includes('Payment Plan ID') || head.includes('Payment Type'));
const key = s => txt(s).toLowerCase().replace(/\s+/g, ' ');
// one row per plan; percentages kept in percent points (a sheet of fractions, 0.1 for 10%, is scaled up)
export function parsePlans(rows, head) {
  const has = n => head.includes(n), g = (r, k) => has(PLAN_COLS[k]) ? r[PLAN_COLS[k]] : '';
  const P = [];
  for (const r of rows) {
    const project = txt(g(r, 'project')), years = num(g(r, 'years')), dp = num(String(g(r, 'dp')).replace('%', ''));
    if (!project || years == null || dp == null) continue;
    const n = k => num(String(g(r, k)).replace('%', ''));
    P.push({ id: txt(g(r, 'id')), project, phase: txt(g(r, 'phase')), cat: txt(g(r, 'cat')), delivery: txt(g(r, 'delivery')), ptype: txt(g(r, 'ptype')), itype: txt(g(r, 'itype')),
      disc: n('disc'), dp, m1: n('m1'), m3: n('m3'), m6: n('m6'), bulk: n('bulk'), delpay: n('delpay'), years, maint: n('maint'), developer: txt(g(r, 'developer')), district: txt(g(r, 'district')) });
  }
  if (P.length && P.every(p => p.dp <= 1)) for (const p of P) for (const k of ['disc', 'dp', 'm1', 'm3', 'm6', 'bulk', 'delpay', 'maint']) if (p[k] != null) p[k] = round2(p[k] * 100);
  return P;
}
const unitFamily = ptype => COMMERCIAL.test(ptype) ? 'commercial' : /town|twin|villa|duplex villa|standalone/i.test(ptype) ? 'single family' : 'multi family';
const PTYPE_RANK = { original: 0, offer: 1 };
export function plansIndex(P) { const m = new Map(); for (const p of P) { const k = key(p.project); if (!m.has(k)) m.set(k, []); m.get(k).push(p); } return m; }
// the plan behind a unit's price at y years: same project, then same phase, family, nearest length, delivery type, Original before Offer before Cash Discount, Equal installments
const lexLess = (a, b) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i]; return false; };
function matchPlan(list, u, y) {
  let best = null, bk = null;
  for (const p of list) {
    const k = [key(p.phase) !== key(u.phase) ? 1 : 0, key(p.cat) !== u.fam ? 1 : 0, Math.abs(p.years - y), key(p.delivery) !== key(u.delivery) ? 1 : 0,
      PTYPE_RANK[key(p.ptype)] ?? 2, key(p.itype) === 'equal' ? 0 : 1, p.dp];
    if (!bk || lexLess(k, bk)) { best = p; bk = k; }
  }
  if (!best) return null;
  return { p: best, lvl: bk[0] || bk[1] ? 2 : bk[2] ? 1 : 0 };
}

/* ---------- rows -> units ---------- */
export function parseUnits(rows, head, { cat, usdRate, plans = null, stats = {} }) {
  const PI = plans ? plansIndex(plans) : null;
  const has = n => head.includes(n), pick = (...ns) => ns.find(has);
  const C = {
    id: pick('Detailed Property ID'), district: pick('Districts', 'District'), zone: pick('Zone'), subzone: pick('Sub zone', 'Sub Zone'),
    developer: pick('Developer Name'), project: pick('Project Name'), phase: pick('Phase Name'), subphase: pick('Sub Phase'),
    ptype: pick('Property Type'), position: pick('Unit Position'), finishing: pick('Finishing Status'), delivery: pick('Delivery Type'),
    floor: pick('Floor Number'), beds: pick('Number Of Bedrooms', 'No. of Bedrooms'), baths: pick('Number Of Bathrooms', 'No. of Bathrooms'), bua: pick('Gross BUA'),
    roof: pick('Roof Area'), garden: pick('Garden Area'), land: pick('Land Area'),
    total: pick('Min Total Unit Price', 'Standard Total Price'), sqm: pick('Min SQM Price', 'Price/Sqm'),
    years: pick('Min Installment Years'), dp: pick('Min Down Payment'), maxtotal: pick('Max Total Unit Price', 'Max Unit Price'),
    maxyears: pick('Max Installment Years'), maxdp: pick('Max Down Payment'), curr: pick('Currency', 'Original Currency'),
    ready: pick('Ready By'), maint: pick('Maintenance'), storage: pick('Has Storage Unit'), cash: pick('Cash Price', 'Cash Discount Price'),
  };
  const planCols = head.map(h => [h, (h.match(/^Installment Years (\d+) Price$/) || [])[1]]).filter(x => x[1]).map(([h, y]) => [h, +y]).sort((a, b) => a[1] - b[1]);
  const g = (r, k) => C[k] ? r[C[k]] : '';
  const units = [];
  for (const r of rows) {
    const project = txt(g(r, 'project')), ptype = txt(g(r, 'ptype'));
    let total = num(g(r, 'total'));
    if (!project || !(total > 0)) continue;
    const category = COMMERCIAL.test(ptype) ? 'commercial' : 'residential';
    if (cat !== 'both' && category !== cat) continue;
    const curr = txt(g(r, 'curr')) || 'EGP', fx = curr === 'USD' ? usdRate : 1;
    const bua = num(g(r, 'bua'));
    total *= fx;
    let sqm = num(g(r, 'sqm')); sqm = sqm != null ? sqm * fx : bua > 0 ? total / bua : null;
    const mt = num(g(r, 'maxtotal')), maxtotal = mt != null ? mt * fx : total;
    const cashRaw = num(g(r, 'cash')), cash = cashRaw != null ? cashRaw * fx : null;
    const ready = ymd(g(r, 'ready'));
    // plan lengths this unit is priced at ("Installment Years N Price"), with prices
    const offered = planCols.map(([h, y]) => [y, num(r[h])]).filter(x => x[1] != null && x[1] > 0).map(([y, p]) => [y, p * fx]);
    // a sheet without Min Installment Years (Nawy Radar V3): the standard plan is the offered plan priced at the total price (longest such), else the longest
    let years = num(g(r, 'years')), maxyears = num(g(r, 'maxyears'));
    if (years == null && offered.length) { const same = offered.filter(o => Math.abs(o[1] - total) < 1); years = (same.length ? same : offered).at(-1)[0]; }
    if (maxyears == null) maxyears = offered.length ? Math.max(years ?? 0, offered.at(-1)[0]) : years;
    let dp = pct(g(r, 'dp')), maxdp = pct(g(r, 'maxdp'));
    // down payment of each plan length: from the payment plans sheet when given, else interpolated between the shortest and longest plan
    const list = PI && PI.get(key(project)), mu = { phase: txt(g(r, 'phase')), fam: unitFamily(ptype), delivery: txt(g(r, 'delivery')) };
    const matched = new Map(); let worst = -1;
    if (list) for (const y of new Set([...offered.map(o => o[0]), ...(years != null ? [years] : []), ...(maxyears != null ? [maxyears] : [])])) {
      if (!(y > 0)) continue; const m = matchPlan(list, mu, y); if (m) { matched.set(y, m.p); worst = Math.max(worst, m.lvl); } }
    if (dp == null && years != null) dp = years > 0 ? matched.get(years)?.dp ?? null : 100;
    if (maxdp == null) maxdp = maxyears > 0 ? matched.get(maxyears)?.dp ?? dp : maxyears === 0 ? 100 : dp;
    if (PI) { const q = !list ? 'none' : !offered.length && years == null ? 'none' : ['exact', 'nearest', 'project'][Math.max(0, worst)]; stats[q] = (stats[q] || 0) + 1; }
    const dpAt = y => { if (matched.has(y)) return matched.get(y).dp; if (!(maxyears > years) || dp == null || maxdp == null) return dp ?? 0; if (y <= years) return dp; if (y >= maxyears) return maxdp; return round2(dp + (maxdp - dp) * (y - years) / (maxyears - years)); };
    // payment plans: [years, price, down payment %]
    const plans = [];
    if (cash != null) plans.push([0, Math.round(cash), 100]);
    for (const [y, p] of offered) plans.push([y, Math.round(p), dpAt(y)]);
    if (!planCols.length && years != null) { plans.push([years, Math.round(total), dp ?? 0]); if (maxyears > years) plans.push([maxyears, Math.round(maxtotal), maxdp ?? 0]); }
    const position = txt(g(r, 'position')), delivery = txt(g(r, 'delivery'));
    units.push({
      id: txt(g(r, 'id')), category, district: txt(g(r, 'district')), zone: txt(g(r, 'zone')), subzone: txt(g(r, 'subzone')),
      developer: txt(g(r, 'developer')), project, phase: txt(g(r, 'phase')), ptype,
      position: position === '-' ? '' : position, finishing: txt(g(r, 'finishing')), delivery: titleIfLower(delivery),
      bedrooms: (b => b === '-' ? '' : b)(txt(g(r, 'beds'))), curr,
      bua, land: num(g(r, 'land')), total: Math.round(total), sqm: sqm == null ? null : Math.round(sqm), maxtotal: Math.round(maxtotal),
      years, maxyears, dp, maxdp, cash: cash == null ? null : Math.round(cash), maint: pct(g(r, 'maint')), ready: ready.slice(0, 7),
      plans,
      // raw text kept for the Pricing pages' filters
      P: {
        'Districts': dash(g(r, 'district')), 'Sub zone': dash(g(r, 'subzone')), 'Zone': dash(g(r, 'zone')), 'Sub Phase': dash(g(r, 'subphase')),
        'Unit Position': dash(position), 'Number Of Bedrooms': dash(g(r, 'beds')), 'Delivery Type': dash(delivery),
        'Floor Number': dash(g(r, 'floor')), 'Number Of Bathrooms': dash(g(r, 'baths')), 'Roof Area': dash(g(r, 'roof')), 'Garden Area': dash(g(r, 'garden')),
        'Max Down Payment': maxdp == null ? '-' : String(+(maxdp / 100).toFixed(4)), 'Ready By': ready ? ready + ' 00:00:00' : '-',
        'Maintenance': (m => m == null ? '-' : String(m))(pct(g(r, 'maint'))), 'Has Storage Unit': dash(g(r, 'storage')), 'Original Currency': curr,
        phase: txt(g(r, 'phase')), subphase: (s => s === '-' ? '' : s)(txt(g(r, 'subphase'))), land: (l => l === '-' ? '' : l)(txt(g(r, 'land'))),
      },
    });
  }
  return units;
}

/* ---------- snapshot file (columnar, dictionary-encoded) ---------- */
const CAT_F = ['district', 'zone', 'subzone', 'developer', 'project', 'phase', 'ptype', 'subtype', 'position', 'finishing', 'delivery', 'bedrooms', 'curr'];
const NUM_F = ['bua', 'land', 'total', 'sqm', 'maxtotal', 'years', 'maxyears', 'dp', 'maxdp', 'cash', 'maint'];
export function encodeSnapshot(units, date, source) {
  const dict = {}, cat = {}, numc = {};
  for (const f of CAT_F) {
    const vals = [...new Set(units.map(u => u[f] ?? ''))].sort(); dict[f] = vals;
    const ix = new Map(vals.map((v, i) => [v, i])); cat[f] = units.map(u => ix.get(u[f] ?? ''));
  }
  for (const f of NUM_F) numc[f] = units.map(u => u[f] ?? null);
  return { date, source, n: units.length, dict, cat, num: numc, id: units.map(u => u.id), ready: units.map(u => u.ready || '') };
}
export function decodeSnapshot(d) {
  const out = new Array(d.n);
  for (let i = 0; i < d.n; i++) {
    const u = { id: d.id[i], ready: d.ready[i] };
    for (const f in d.cat) u[f] = d.dict[f][d.cat[f][i]];
    for (const f in d.num) u[f] = d.num[f][i];
    u.category = COMMERCIAL.test(u.ptype) ? 'commercial' : 'residential';
    out[i] = u;
  }
  return out;
}

/* ---------- trends & absorption across all snapshots ---------- */
export function buildTrends(snaps) { // snaps: [{date, units}] any order
  const sorted = [...snaps].sort((a, b) => a.date.localeCompare(b.date)), out = {};
  for (const market of ['residential', 'commercial']) {
    const S = sorted.map(s => ({ date: s.date, units: s.units.filter(u => u.category === market) })).filter(s => s.units.length);
    const projects = {}, absorption = [];
    for (const s of S) {
      const by = new Map(); for (const u of s.units) { if (!by.has(u.project)) by.set(u.project, []); by.get(u.project).push(u); }
      for (const [name, us] of by) {
        const p = projects[name] || (projects[name] = { developer: '', district: '', points: [] });
        p.developer = us[0].developer; p.district = us[0].district;
        const mean = k => { const v = us.map(u => u[k]).filter(x => x != null); return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null; };
        p.points.push({ date: s.date, units: us.length, psm: mean('sqm'), ticket: mean('total') });
      }
    }
    for (let i = 0; i < S.length; i++) for (let j = i + 1; j < S.length; j++) {
      const ids = s => { const m = new Map(); for (const u of s.units) { if (!u.id) continue; if (!m.has(u.project)) m.set(u.project, new Set()); m.get(u.project).add(u.id); } return m; };
      const A = ids(S[i]), B = ids(S[j]);
      for (const name of new Set([...A.keys(), ...B.keys()])) {
        const a = A.get(name) || new Set(), b = B.get(name) || new Set();
        let gone = 0, added = 0; for (const x of a) if (!b.has(x)) gone++; for (const x of b) if (!a.has(x)) added++;
        const p = projects[name] || {};
        absorption.push({ from: S[i].date, to: S[j].date, project: name, developer: p.developer || '', district: p.district || '', start: a.size, gone, added, end: b.size });
      }
    }
    out[market] = { snapshots: S.map(s => s.date), projects, absorption };
  }
  return out;
}

/* ---------- Pricing pages (same template, new data line) ---------- */
const BASE = ['Districts', 'Developer Name', 'Project Name', 'Property Type', 'Unit Position', 'Number Of Bedrooms', 'Finishing Status', 'Delivery Type', 'Min Installment Years', 'Max Installment Years'];
const EXTRA = ['Sub zone', 'Zone', 'Sub Phase', 'Floor Number', 'Number Of Bathrooms', 'Roof Area', 'Garden Area', 'Max Down Payment', 'Ready By', 'Maintenance', 'Has Storage Unit', 'Original Currency'];
const isNumStr = s => s !== '' && s !== '-' && isFinite(Number(s));
const sortVals = vals => { const n = vals.filter(isNumStr), o = vals.filter(v => !isNumStr(v)); return n.length ? [...n.sort((a, b) => a - b), ...o.sort()] : vals.sort(); };
const colVal = (u, c) => c === 'Developer Name' ? u.developer : c === 'Project Name' ? u.project : c === 'Property Type' ? u.ptype : c === 'Finishing Status' ? u.finishing || '-'
  : c === 'Min Installment Years' ? String(u.years ?? 0) : c === 'Max Installment Years' ? String(u.maxyears ?? u.years ?? 0) : u.P[c] ?? '-';

export function buildPricingData(units, district, tplD, planSheet = null) {
  const distinct = c => new Set(units.map(u => colVal(u, c))).size;
  const base = BASE.filter(c => c !== 'Number Of Bedrooms' || units.some(u => u.P['Number Of Bedrooms'] !== '-'));
  const extra = EXTRA.filter(c => { const n = distinct(c); return c === 'Sub zone' ? n >= 2 : n >= 2 && n <= 60; });
  const cols = [...base, ...extra];
  const main = [base[0], ...(extra.includes('Sub zone') ? ['Sub zone'] : []), ...base.slice(1)];
  const more = extra.filter(c => c !== 'Sub zone');
  const dict = {}, ix = {};
  for (const c of cols) { dict[c] = sortVals([...new Set(units.map(u => colVal(u, c)))]); ix[c] = new Map(dict[c].map((v, i) => [v, i])); }
  const rows = units.map(u => [...cols.map(c => ix[c].get(colVal(u, c))), u.sqm ?? 0, u.total, u.years ?? 0, u.dp ?? 0, u.bua ?? -1, u.maxtotal ?? u.total]);
  const plans = units.map(u => u.plans || []);
  const planYears = [...new Set(plans.flat().map(p => p[0]))].sort((a, b) => a - b);
  // every plan each project offers (payment plans sheet): [phase, family, delivery, payment type, installment type, discount, down payment, 1, 3, 6 months, bulk, delivery payment, years, maintenance]
  let pp;
  if (planSheet) {
    const PI = plansIndex(planSheet), com = units.some(u => u.category === 'commercial'), res = units.some(u => u.category === 'residential'); pp = {};
    for (const name of new Set(units.map(u => u.project))) {
      const list = (PI.get(key(name)) || []).filter(p => key(p.cat) === 'commercial' ? com : res), seen = new Set(), out = [];
      for (const p of list) { const row = [p.phase, p.cat, p.delivery, p.ptype, p.itype, p.disc, p.dp, p.m1, p.m3, p.m6, p.bulk, p.delpay, p.years, p.maint];
        const k = JSON.stringify(row); if (!seen.has(k)) { seen.add(k); out.push(row); } }
      out.sort((a, b) => a[0].localeCompare(b[0]) || a[12] - b[12] || a[6] - b[6]);
      if (out.length) pp[name] = out;
    }
  }
  return { ...(pp ? { pp } : {}), defaults: tplD.defaults, extra: units.map(u => [u.id, u.P.phase, u.P.subphase, u.P.land]), cols, main, more, dict, rows, cur: 'EGP', bands: tplD.bands, district, npv: tplD.npv ?? 16, plans, planYears };
}
export function pricingPage(template, D) {
  const L = template.split('\n'), i = L.findIndex(l => l.startsWith('const D='));
  if (i < 0) throw new Error('The pricing template has no data line.');
  L[i] = 'const D=' + JSON.stringify(D).replace(/<\//g, '<\\/') + ';';
  return L.join('\n');
}
const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'x';

/* ---------- storage ----------
   Data files are never overwritten: each upload writes new paths (stamped), so no cache can serve an old copy.
   The catalog (index, pricing page list, trends pointer) lives in Postgres and is switched last. */
export async function readBlob(path) { const { data, error } = await sb.storage.from(BUCKET).download(path); if (error) throw new Error(path + ': ' + error.message); return data; }
async function readJSON(path) { return JSON.parse(await readText(path)); }
async function readText(path) { const { data, error } = await sb.storage.from(BUCKET).download(path); if (error) throw new Error(path + ': ' + error.message); return data.text(); }
async function write(path, body, type) {
  const { error } = await sb.storage.from(BUCKET).upload(path, body instanceof Blob ? body : new Blob([body], { type }), { upsert: true, contentType: type, cacheControl: '31536000' });
  if (error) throw new Error(`Could not save ${path}: ${error.message}`);
}
async function removeOld(paths) { // best effort: superseded files nobody points to any more
  const list = [...new Set(paths.filter(Boolean))];
  if (list.length) await sb.storage.from(BUCKET).remove(list).catch(() => {});
}
const stamp = () => new Date().toISOString().replace(/\D/g, '').slice(0, 14);

/* ---------- the whole run ---------- */
// reuseRaw: the bank path of a raw sheet already stored (re-building a snapshot with a payment plans sheet), so it is not saved again
export async function ingest({ rows, head, file, cat, date, usdRate, plansFile = null, plans = null, reuseRaw = null, progress = () => {} }) {
  progress('Reading the units…');
  const match = {}, units = parseUnits(rows, head, { cat, usdRate, plans, stats: match });
  if (!units.length) throw new Error(`No ${cat === 'both' ? '' : cat + ' '}units with a project name and a price were found.`);
  const usd = units.filter(u => u.curr === 'USD').length;
  if (usd && !(usdRate > 0)) throw new Error(`${usd} units are priced in USD: enter the EGP per USD rate.`);
  const ts = stamp();

  const index = await catalogGet('index');
  const entry0 = index.find(e => e.date === date);
  // same date: keep the other market's units, replace this market's
  let keep = [];
  if (entry0) {
    progress('Merging with the existing ' + date + ' snapshot…');
    const old = decodeSnapshot(await readJSON('data/' + entry0.file));
    keep = cat === 'both' ? [] : old.filter(u => u.category !== cat);
  }
  const all = [...keep, ...units];

  let rawPath = reuseRaw;
  if (!rawPath) {
    progress('Saving the raw sheet to the bank…');
    rawPath = `raw/${date}_${cat}_${ts}_${file.name.replace(/[^\w.\-() ]+/g, '_')}`;
    await write(rawPath, file, file.type || 'application/octet-stream');
  }
  let plansEntry = entry0 && entry0.plans || null;
  if (plans && plansFile) {
    progress('Saving the payment plans sheet to the bank…');
    const pPath = `raw/${date}_plans_${ts}_${plansFile.name.replace(/[^\w.\-() ]+/g, '_')}`;
    await write(pPath, plansFile, plansFile.type || 'application/octet-stream');
    plansEntry = { file: plansFile.name, raw: pPath, plans: plans.length, projects: new Set(plans.map(p => p.project)).size };
  }

  progress('Building the snapshot…');
  const snapPath = `snapshots/${date}_${ts}.json`;
  await write('data/' + snapPath, JSON.stringify(encodeSnapshot(all, date, file.name)), 'application/json');

  // index entry
  const sources = [...(entry0 && entry0.sources || []).filter(s => cat !== 'both' && s.cat !== cat && s.cat !== 'both'), { file: file.name, raw: rawPath, cat, units: units.length }];
  const cats = new Set(sources.map(s => s.cat));
  const usdAll = all.filter(u => u.curr === 'USD').length;
  const entry = {
    date, file: snapPath, source: sources[0].file, sources,
    cat: cats.has('both') || (cats.has('residential') && cats.has('commercial')) ? 'both' : [...cats][0],
    units: all.length, projects: new Set(all.map(u => u.project)).size, developers: new Set(all.map(u => u.developer)).size,
  };
  if (plansEntry) entry.plans = plansEntry;
  if (usdAll) entry.fx = usd ? { USD: usdRate, as_of: new Date().toLocaleDateString('en-CA'), source: 'Rate entered at upload', usd_units: usdAll } : (entry0 && entry0.fx);
  const newIndex = [...index.filter(e => e.date !== date), entry].sort((a, b) => b.date.localeCompare(a.date));

  progress('Updating trends & absorption…');
  const snaps = [{ date, units: all }];
  for (const e of newIndex) if (e.date !== date) snaps.push({ date: e.date, units: decodeSnapshot(await readJSON('data/' + e.file)) });
  const trends0 = await catalogGet('trends'), trendsPath = `data/trends_${ts}.json`;
  await write(trendsPath, JSON.stringify(buildTrends(snaps)), 'application/json');

  // Pricing always shows the latest snapshot: rebuild it for the markets in this upload when this date is the newest
  let pricingNote = '', pages = null, dropped = [];
  if (newIndex[0].date === date) {
    const pages0 = await catalogGet('pages');
    const tplFile = (pages0.pages[0] || {}).file;
    if (!tplFile) pricingNote = ' Pricing pages were not rebuilt (no template page in the bank).';
    else {
      const stored = await readText(tplFile), tplD = JSON.parse(stored.split('\n').find(l => l.startsWith('const D=')).slice(8).replace(/;\s*$/, ''));
      // new pages are built on the repo's pricing-template.html (the stored page only lends its settings)
      let template = stored;
      try { const r = await fetch('pricing-template.html', { cache: 'no-cache' }); if (r.ok) { const t = await r.text(); if (/^const D=/m.test(t)) template = t; } } catch (e) {}
      const markets = [...new Set(units.map(u => u.category))];
      const made = [];
      for (const m of markets) {
        const mu = units.filter(u => u.category === m);
        const groups = [['All', mu], ...[...new Set(mu.map(u => u.district))].map(d => [d, mu.filter(u => u.district === d)])
          .sort((a, b) => (a[0] === 'Others') - (b[0] === 'Others') || b[1].length - a[1].length)];
        for (const [d, us] of groups) {
          progress(`Building the ${m} Pricing page for ${d}…`);
          const f = `pricing/${m}-${slug(d)}_${ts}.html`;
          await write(f, pricingPage(template, buildPricingData(us, d, tplD, plans)), 'text/plain');
          made.push({ district: d, market: m, file: f, snapshot: date, note: `${us.length} units; ${new Set(us.map(u => u.project)).size} projects; ${new Set(us.map(u => u.developer)).size} developers; ${us.filter(u => u.cash != null).length} cash units` });
        }
      }
      const kept = pages0.pages.filter(p => !markets.includes(p.market || 'residential'));
      dropped = pages0.pages.filter(p => markets.includes(p.market || 'residential')).map(p => p.file);
      pages = { snapshot: date, pages: [...made, ...kept] };
      pricingNote = ` Pricing rebuilt for ${made.length} page${made.length === 1 ? '' : 's'}.`;
    }
  } else pricingNote = ' Pricing keeps showing the newer ' + newIndex[0].date + ' snapshot.';

  progress('Publishing…');
  if (pages) await catalogSet('pages', pages);
  await catalogSet('trends', { file: trendsPath });
  await catalogSet('index', newIndex); // last: the new snapshot appears only once everything is saved
  await removeOld([...dropped, trends0 && trends0.file, entry0 && entry0.file !== snapPath && 'data/' + entry0.file]);
  clearFileCache();
  return { entry, pricingNote, units: units.length, match: plans ? match : null };
}
