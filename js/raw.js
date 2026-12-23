import { downloadCSV, renderFilterbar } from './components.js';
import { renderTab } from './main.js';
import { S, fxNote, getJSON, isCom, loadSnapshot, npvFactor } from './state.js';
import { $, COMMERCIAL, esc, fmtInt, h } from './util.js';
import { Auth } from './auth.js';
import { ingest, isPlansHead, parsePlans, readBlob } from './ingest.js';
import { sb } from './supabase.js';
import { BUCKET } from './bundle.js';

/* ---------- RAW DATA ---------- */
export const RAWCOLS = [['id', 'Listing ID'], ['district', 'District'], ['zone', 'Zone'], ['subzone', 'Sub Zone'], ['developer', 'Developer'], ['project', 'Project'], ['phase', 'Phase'], ['ptype', 'Type'], ['position', 'Position'],
  ['bedrooms', 'Beds', 'n'], ['bua', 'BUA', 'n'], ['land', 'Land', 'n'], ['finishing', 'Finishing'], ['delivery', 'Delivery'], ['ready', 'Ready by'], ['total', 'Total price', 'n'], ['curr', 'Priced in'], ['sqm', 'Price/sqm', 'n'], ['npv', 'NPV price/sqm', 'n'],
  ['maxtotal', 'Max total price', 'n'], ['years', 'Min yrs', 'n'], ['maxyears', 'Max yrs', 'n'], ['dp', 'Min DP %', 'n'], ['cash', 'Cash price', 'n']];
export function renderRaw() {
  const tab = $('#tab-raw');
  if (!$('#rawTable', tab)) { tab.innerHTML = '<div id="rawBank"></div><div id="rawTable"></div>'; renderBank(); }
  const el = $('#rawTable', tab), R = S.raw;
  let U = S.U;
  if (R.q) { const q = R.q.toLowerCase(); U = U.filter(u => (u.project + ' ' + u.developer + ' ' + u.phase + ' ' + u.id).toLowerCase().includes(q)); }
  const get = (u, k) => k === 'npv' ? (u.sqm > 0 ? u.sqm * npvFactor(u.years, u.dp, S.bm.npv) : null) : u[k];
  const isNum = RAWCOLS.find(c => c[0] === R.sort)?.[2];
  U = [...U].sort((a, b) => { const x = get(a, R.sort), y = get(b, R.sort); return isNum || R.sort === 'bedrooms' ? ((+x || 0) - (+y || 0)) * R.dir : String(x).localeCompare(String(y)) * R.dir; });
  const per = 100, pages = Math.max(1, Math.ceil(U.length / per)); R.page = Math.min(R.page, pages - 1);
  const cell = (u, [k, , n]) => { const v = get(u, k); if (v == null || v === '') return '<td>–</td>'; return n ? `<td class="n">${k === 'dp' || k === 'years' || k === 'maxyears' ? v : fmtInt(v)}</td>` : `<td>${esc(v)}</td>`; };
  el.innerHTML = `<div class="row" style="margin-bottom:10px"><h1 style="margin-right:12px">Raw Data · ${isCom() ? 'Commercial' : 'Residential'}</h1><span class="note">${fmtInt(U.length)} units · unit-level data behind every chart · data as of ${S.snap.date}${fxNote(U) ? ' · all prices in EGP; ' + fxNote(U) : ''}</span>
   <input type="search" class="inp num" id="rawQ" style="width:260px;margin-left:auto" placeholder="Search project, developer, phase, ID" value="${esc(R.q)}"><button class="btn ghost" id="rawCsv">Export to Excel (CSV)</button></div>
   <div class="tw"><table><thead><tr>${RAWCOLS.map(([k, l, n]) => `<th class="${n ? 'n' : ''}" data-k="${k}">${l}${R.sort === k ? (R.dir > 0 ? ' ▲' : ' ▼') : ''}</th>`).join('')}</tr></thead>
   <tbody>${U.slice(R.page * per, R.page * per + per).map(u => `<tr>${RAWCOLS.map(c => cell(u, c)).join('')}</tr>`).join('')}</tbody></table></div>
   <div class="pager"><button class="btn ghost" id="rawPrev" ${R.page ? '' : 'disabled'}>‹ Prev</button>Page ${R.page + 1} of ${pages}<button class="btn ghost" id="rawNext" ${R.page < pages - 1 ? '' : 'disabled'}>Next ›</button></div>`;
  el.querySelectorAll('th[data-k]').forEach(th => th.onclick = () => { const k = th.dataset.k; R.dir = R.sort === k ? -R.dir : -1; R.sort = k; renderRaw(); });
  $('#rawQ').onchange = e => { R.q = e.target.value; R.page = 0; renderRaw(); };
  $('#rawPrev').onclick = () => { R.page--; renderRaw(); }; $('#rawNext').onclick = () => { R.page++; renderRaw(); };
  $('#rawCsv').onclick = () => downloadCSV(`Market scan raw ${S.snap.date}`, RAWCOLS.map(c => c[1]), U.map(u => RAWCOLS.map(([k]) => { const v = get(u, k); return v == null ? '' : k === 'npv' ? Math.round(v) : v; })));
}

/* ---------- DATA BANK + UPLOAD (Raw Data tab) ---------- */
export const REQ = [ // column checks for a new raw sheet: [label, accepted names, why it matters, required?]
  ['Project Name', ['Project Name'], 'every chart', true],
  ['Developer Name', ['Developer Name'], 'every chart', true],
  ['Total price', ['Min Total Unit Price', 'Standard Total Price'], 'prices and value', true],
  ['District', ['Districts', 'District'], 'district filters and pages', false],
  ['Price per sqm', ['Min SQM Price', 'Price/Sqm'], 'price per sqm (else worked out from price ÷ BUA)', false],
  ['Gross BUA', ['Gross BUA'], 'BUA charts and price per sqm', false],
  ['Installment years', ['Min Installment Years', 'Installment Years 1 Price'], 'NPV and payment plans', false],
  ['Down payment', ['Min Down Payment'], 'NPV and payment plans', false],
  ['Listing ID', ['Detailed Property ID'], 'absorption (matching units between sheets)', false],
];
export const mb = b => (b / 1048576).toFixed(b < 1048576 ? 2 : 1) + ' MB';
export const UP = { res: true, com: false, file: null, ws: null, rows: null, head: null, usd: 0, rate: '', date: '', checks: null, busy: false, msg: '',
  pfile: null, plans: null, pmsg: '', psheet: null }; // optional payment plans sheet; pdate: snapshot to apply it to on its own
export function loadSheetJS() {
  if (window.XLSX) return Promise.resolve();
  return new Promise((ok, no) => { const sc = h('script', { src: 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js' }); sc.onload = ok; sc.onerror = () => no(new Error('Could not load the Excel reader')); document.head.append(sc); });
}
export const CATL = { residential: 'Residential', commercial: 'Commercial', both: 'Residential + Commercial', plans: 'Payment plans' };
export function renderBank() {
  const el = $('#rawBank'); if (!el) return;
  if (!$('#upStrip', el)) el.innerHTML = `<div class="card upstrip" id="upStrip"></div><div class="card" id="bankCard" style="margin-bottom:18px"></div>`;
  renderUpload();
  const f = S.bankCat || 'all';
  const items = S.index.flatMap((s, i) => [...(s.sources || [{ file: s.source, raw: s.raw, cat: s.cat || 'residential' }]), ...(s.plans ? [{ file: s.plans.file, raw: s.plans.raw, cat: 'plans' }] : [])].map(x => ({ ...x, date: s.date, i, latest: i === 0 })))
    .filter(x => f === 'all' || x.cat === f || x.cat === 'both' || x.cat === 'plans');
  $('#bankCard').innerHTML = `<div class="ch"><h2>DATA BANK</h2><div class="r"><span class="note">${items.length} sheet${items.length === 1 ? '' : 's'}</span><span class="seg sm">${[['all', 'All'], ['residential', 'Residential'], ['commercial', 'Commercial']].map(([v, l]) => `<button data-bc="${v}" class="${f === v ? 'on' : ''}">${l}</button>`).join('')}</span></div></div>
    <div class="tw" style="max-height:300px"><table><thead><tr><th>Snapshot</th><th>Category</th><th>Source sheet</th><th></th></tr></thead><tbody>${items.map(x => `<tr${S.snap && x.date === S.snap.date ? ' class="base"' : ''}><td><b>${esc(x.date)}</b>${x.latest ? ' <span class="chip" style="padding:1px 8px">latest</span>' : ''}</td><td><span class="cat ${x.cat}">${CATL[x.cat] || x.cat}</span></td><td>${esc(x.file || '')}</td>
      <td><a class="lnk" data-view="${x.i}">View</a>${x.raw ? ` · <a class="lnk" data-dl="${esc(x.raw)}" data-name="${esc(x.file || '')}">Download</a>` : ''}</td></tr>`).join('') || `<tr><td colspan="4" class="note">No ${f} sheets in the bank yet.</td></tr>`}</tbody></table></div>
    <p class="note" style="margin:8px 0 0">Every sheet stays in the bank. A residential and a commercial sheet with the same date are combined into one snapshot. A payment plans sheet uploaded with a raw sheet gives every plan its down payment and the plan details in Pricing. Trends &amp; Absorption compares snapshots once there are two or more.</p>`;
  el.querySelectorAll('[data-bc]').forEach(b => b.onclick = () => { S.bankCat = b.dataset.bc; renderBank(); });
  el.querySelectorAll('[data-dl]').forEach(a => a.onclick = async () => { // original sheets are kept in the private bucket
    const { data, error } = await sb.storage.from(BUCKET).download(a.dataset.dl);
    if (error) { alert('This sheet’s original file is not stored in the bank (it was added before uploads went to Supabase).'); return; }
    const l = h('a', { href: URL.createObjectURL(data), download: a.dataset.name || a.dataset.dl.split('/').pop() }); document.body.append(l); l.click(); l.remove(); });
  el.querySelectorAll('[data-view]').forEach(a => a.onclick = async () => { const i = +a.dataset.view; $('#snapSel').value = i; await loadSnapshot(S.index[i]); renderFilterbar(); renderBank(); renderTab(); });
}
export function upCat() { return UP.res && UP.com ? 'both' : UP.res ? 'residential' : UP.com ? 'commercial' : ''; }
export function renderUpload() {
  const el = $('#upStrip'); if (!el) return;
  const c = UP.checks, cat = upCat(), needRate = UP.usd > 0;
  const clash = UP.date && cat && S.index.find(s => s.date === UP.date && (s.sources || [{ cat: s.cat || 'residential' }]).some(x => x.cat === cat || x.cat === 'both' || cat === 'both'));
  el.innerHTML = `<div class="ups">
    <h2>ADD A NEW RAW SHEET</h2>
    <label class="btn ghost sm" style="cursor:pointer">Choose file<input type="file" id="upFile" accept=".xlsx,.xls,.csv" hidden></label>
    <span class="note upf">${UP.file ? `${esc(UP.file.name)} · ${mb(UP.file.size)}` : 'Nawy Radar export, .xlsx or .csv'}</span>
    <span class="upc"><label><input type="checkbox" id="upRes" ${UP.res ? 'checked' : ''}> Residential</label><label><input type="checkbox" id="upCom" ${UP.com ? 'checked' : ''}> Commercial</label></span>
    <label class="note">Date <input type="date" class="inp" id="upDate" value="${esc(UP.date)}"></label>
    ${needRate ? `<label class="note" title="${UP.usd} units are priced in USD; they are converted to EGP at this rate">EGP per USD <input type="number" class="inp" id="upRate" min="1" step="0.01" value="${esc(UP.rate)}" style="width:80px"></label>` : ''}
    <button class="btn sm" id="upGo" ${c && c.ok && UP.date && cat && !UP.busy && (!needRate || +UP.rate > 0) ? '' : 'disabled'}>${UP.busy ? 'Uploading…' : 'Upload'}</button>
   </div>
   <div class="ups upp">
    <h2>ADD PAYMENT PLANS SHEET <span class="opt">(optional)</span></h2>
    <label class="btn ghost sm" style="cursor:pointer">${UP.pfile ? 'Change' : 'Choose file'}<input type="file" id="upPlans" accept=".xlsx,.xls,.csv" hidden></label>
    <span class="note upf">${UP.pfile ? `${esc(UP.pfile.name)} · ${mb(UP.pfile.size)}` : 'Nawy Radar Raw Payment Plans, for down payments and plan details'}</span>
    ${UP.pfile ? '<a class="lnk" id="upPlansX">Remove</a>' : ''}
    ${planCover()}
   </div>
   ${UP.plans && !UP.file && bankSheets().length ? `<div class="ups upa">
    <span class="h2s"></span>
    <label class="note">Data sheet <select id="upPSheet" class="inp">${bankSheets().map((x, i) => `<option value="${i}"${i === pSheet() ? ' selected' : ''}>${esc(x.file)} · ${esc(CATL[x.cat] || x.cat)} · ${esc(x.date)}${x.plans ? ' · has plans' : ''}</option>`).join('')}</select></label>
    <button class="btn sm" id="upPApply"${UP.busy ? ' disabled' : ''}>${UP.busy ? 'Applying…' : 'Apply plans'}</button>
    <span class="note" style="flex-basis:100%">No raw sheet chosen: the plans are applied to the data sheet picked here, which is re-built from the bank.</span>
   </div>` : ''}
   ${UP.pmsg ? `<p class="note" style="margin:4px 0 0">${UP.pmsg}</p>` : ''}
   ${c ? `<div class="upk"><span><b>${fmtInt(c.rows)}</b> units · <b>${fmtInt(c.projects)}</b> projects · <b>${fmtInt(c.developers)}</b> developers · <b>${c.districts}</b> districts</span>${c.cols.map(([l, ok, why, req]) => (!ok && UP.plans && /down payment|installment/i.test(l) ? [l + ' (plans sheet)', true, why, req] : [l, ok, why, req])).map(([l, ok, why, req]) => `<span class="ck ${ok ? 'ok' : req ? 'bad' : 'warn'}" title="${ok ? 'found' : (req ? 'missing: needed for ' : 'missing: affects ') + esc(why)}">${ok ? '✓' : req ? '✗' : '!'} ${l}</span>`).join('')}</div>` : ''}
   ${clash ? `<p class="note" style="color:var(--org);margin:6px 0 0">The bank already has a ${CATL[cat].toLowerCase()} sheet for ${esc(UP.date)}. Uploading replaces it.</p>` : ''}
   ${c && !cat ? '<p class="note" style="color:var(--org);margin:6px 0 0">Tick Residential, Commercial or both.</p>' : ''}
   ${UP.msg ? `<div class="summary" style="margin:8px 0 0;padding:8px 12px">${UP.msg}</div>` : ''}`;
  $('#upFile', el).onchange = e => checkFile(e.target.files[0]);
  $('#upPlans', el).onchange = e => checkPlans(e.target.files[0]);
  if ($('#upPSheet', el)) { UP.psheet = +$('#upPSheet', el).value; $('#upPSheet', el).onchange = e => { UP.psheet = +e.target.value; }; $('#upPApply', el).onclick = applyPlans; }
  if ($('#upPlansX', el)) $('#upPlansX', el).onclick = () => { Object.assign(UP, { pfile: null, plans: null, pmsg: '', psheet: null }); renderUpload(); };
  $('#upDate', el).onchange = e => { UP.date = e.target.value; renderUpload(); };
  $('#upRes', el).onchange = e => { UP.res = e.target.checked; renderUpload(); };
  $('#upCom', el).onchange = e => { UP.com = e.target.checked; renderUpload(); };
  if ($('#upRate', el)) $('#upRate', el).oninput = e => { UP.rate = e.target.value; const b = $('#upGo', el); if (b && UP.checks && UP.checks.ok && UP.date && upCat() && !UP.busy) b.disabled = !(+UP.rate > 0); };
  $('#upGo', el).onclick = doUpload;
}
// how much of the units sheet the plans sheet covers (by project name)
function planCover() {
  if (!UP.plans) return '';
  const pr = new Set(UP.plans.map(p => p.project.trim().toLowerCase()));
  let txt = `<b>${fmtInt(UP.plans.length)}</b> plans · <b>${fmtInt(pr.size)}</b> projects`;
  if (UP.rows) { const pk = UP.head.includes('Project Name') ? 'Project Name' : null, us = pk ? UP.rows.filter(r => String(r[pk]).trim()) : [];
    const hit = us.filter(r => pr.has(String(r[pk]).trim().toLowerCase())).length, pct = us.length ? Math.round(100 * hit / us.length) : 0;
    txt += ` · <span class="ck ${pct >= 90 ? 'ok' : 'warn'}" title="units whose project has at least one plan in the plans sheet">${pct >= 90 ? '✓' : '!'} covers ${pct}% of units</span>`; }
  return `<span class="note">${txt}</span>`;
}
async function readBook(f) { await loadSheetJS(); return XLSX.read(await f.arrayBuffer(), { type: 'array', cellDates: true }); }
const headOf = ws => (XLSX.utils.sheet_to_json(ws, { header: 1, range: 0 })[0] || []).map(x => String(x).trim());
function plansFromBook(wb) {
  for (const n of wb.SheetNames) { const ws = wb.Sheets[n], head = headOf(ws); if (isPlansHead(head)) return parsePlans(XLSX.utils.sheet_to_json(ws, { defval: '' }).map(r => trimKeys(r)), head); }
  return null;
}
const trimKeys = r => { const o = {}; for (const k in r) o[k.trim()] = r[k]; return o; };
export async function checkPlans(f, wb) {
  if (!f) return;
  Object.assign(UP, { pfile: f, plans: null, pmsg: 'Reading the payment plans…' }); renderUpload();
  try {
    const P = plansFromBook(wb || await readBook(f));
    if (!P) throw new Error('No sheet in this file has the payment plan columns (Project Name, Down Payment, Installment Years, Payment Type).');
    if (!P.length) throw new Error('The payment plans sheet has no plans with a down payment and installment years.');
    Object.assign(UP, { plans: P, pmsg: '' });
  } catch (e) { Object.assign(UP, { pfile: null, plans: null, pmsg: '<b>Could not use the payment plans file.</b> ' + esc(e.message) }); }
  renderUpload();
}
// the units sheet of a workbook: the first with a project name and a total price column
function unitsSheet(wb) {
  for (const n of wb.SheetNames) { const ws = wb.Sheets[n], head = headOf(ws);
    if (head.includes('Project Name') && (head.includes('Min Total Unit Price') || head.includes('Standard Total Price'))) return { n, ws, head }; }
  return null;
}
// after an upload: reload the dashboard so it shows the new data, and show the result message again once it has reloaded
const MSGK = 'mms-upload-msg';
function reloadWith(msg) { UP.msg = msg + ' <span class="note">Refreshing…</span>'; renderUpload(); try { sessionStorage.setItem(MSGK, msg); } catch (e) {} setTimeout(() => location.reload(), 600); }
try { const m = sessionStorage.getItem(MSGK); if (m) { UP.msg = m; sessionStorage.removeItem(MSGK); } } catch (e) {}
// a payment plans sheet on its own: re-build a stored snapshot from its raw sheet(s) in the bank with the plans
// raw data sheets in the bank, newest first, for applying a plans sheet on its own
function bankSheets() { return S.index.flatMap(e => (e.sources || [{ file: e.source, raw: e.raw, cat: e.cat || 'residential' }]).filter(x => x.raw).map(x => ({ ...x, date: e.date, plans: !!e.plans, e }))); }
// default: the sheet whose file name starts with the plans file's date (261210…), else the newest
function pSheet() { const L = bankSheets(); if (UP.psheet != null && UP.psheet < L.length) return UP.psheet;
  const n = UP.pfile ? UP.pfile.name : '', m = n.match(/^(\d{6})/), cat = /commercial/i.test(n) ? 'commercial' : /residential/i.test(n) ? 'residential' : '';
  const day = x => !m || x.file.startsWith(m[1]) || x.date.replace(/-/g, '').slice(2) === m[1];
  let i = L.findIndex(x => day(x) && (!cat || x.cat === cat || x.cat === 'both')); if (i < 0) i = L.findIndex(day); return i < 0 ? 0 : i; }
export async function applyPlans() {
  const sh = bankSheets()[pSheet()]; if (!sh || !UP.plans) return;
  const e = sh.e, srcs = [sh];
  UP.busy = true; UP.msg = 'Starting…'; renderUpload();
  const tot = {}; let note = '';
  try {
    for (const [i, src] of srcs.entries()) {
      const say = m => { UP.msg = esc(`${srcs.length > 1 ? `${CATL[src.cat] || src.cat} sheet: ` : ''}${m}`) + ' <span class="note">Keep this tab open.</span>'; renderUpload(); };
      say('Reading ' + src.file + ' from the bank…'); await loadSheetJS();
      if (!src.raw) throw new Error('The ' + e.date + ' snapshot has no raw sheet in the bank to re-build from.');
      const wb = XLSX.read(await (await readBlob(src.raw)).arrayBuffer(), { type: 'array', cellDates: true }), pick = unitsSheet(wb);
      if (!pick) throw new Error(src.file + ' has no units sheet.');
      const rows = XLSX.utils.sheet_to_json(pick.ws, { defval: '' });
      const r = await ingest({ rows, head: pick.head, file: { name: src.file }, cat: src.cat, date: e.date, usdRate: e.fx && e.fx.USD || null,
        plans: UP.plans, plansFile: i === 0 ? UP.pfile : null, reuseRaw: src.raw, progress: say });
      for (const k in r.match || {}) tot[k] = (tot[k] || 0) + r.match[k];
      note = r.pricingNote || note;
    }
    UP.busy = false;
    UP.msg = `<b>Ready:</b> the payment plans are applied to ${esc(sh.file)} (${esc(CATL[sh.cat] || sh.cat)}, ${esc(e.date)}).${esc(note)} Down payments: ${fmtInt(tot.exact || 0)} units matched exactly, ${fmtInt(tot.nearest || 0)} to the nearest plan length, ${fmtInt(tot.project || 0)} at project level, ${fmtInt(tot.none || 0)} without a plan.`;
    Object.assign(UP, { pfile: null, plans: null, pmsg: '', psheet: null });
    return reloadWith(UP.msg);
  } catch (err) { UP.busy = false; UP.msg = '<b>Not applied.</b> ' + esc(err.message); }
  renderUpload();
}
export async function checkFile(f) {
  if (!f) return;
  Object.assign(UP, { file: f, ws: null, rows: null, head: null, usd: 0, checks: null, msg: 'Reading the sheet…' }); renderUpload();
  try {
    await loadSheetJS();
    const wb = XLSX.read(await f.arrayBuffer(), { type: 'array', cellDates: true });
    const pick = unitsSheet(wb);
    if (!pick) throw new Error('No sheet in this file has a “Project Name” column and a total price column (Min Total Unit Price or Standard Total Price).');
    const data = XLSX.utils.sheet_to_json(pick.ws, { defval: '' }), col = names => names.find(n => pick.head.includes(n));
    const uniq = k => k ? new Set(data.map(r => String(r[k]).trim()).filter(Boolean)).size : 0;
    const cols = REQ.map(([l, names, why, req]) => [l, !!col(names), why, req]);
    const ptk = col(['Property Type']), types = ptk ? data.map(r => String(r[ptk])) : [], isCom = t => COMMERCIAL.test(t);
    UP.res = !types.length || types.some(t => t && !isCom(t)); UP.com = types.some(isCom);
    UP.ws = pick.ws; UP.rows = data; UP.head = pick.head;
    if (!UP.plans) { const P = plansFromBook(wb); if (P && P.length) Object.assign(UP, { pfile: f, plans: P, pmsg: 'Payment plans found in the same workbook.' }); }
    const ck = col(['Currency', 'Original Currency']); UP.usd = ck ? data.filter(r => String(r[ck]).trim() === 'USD').length : 0;
    if (UP.usd && !UP.rate) UP.rate = String((S.index.find(e => e.fx && e.fx.USD) || {}).fx?.USD || '');
    UP.checks = { sheet: pick.n, rows: data.length, projects: uniq('Project Name'), developers: uniq('Developer Name'), districts: uniq(col(['Districts', 'District'])), cols, ok: cols.every(c => c[1] || !c[3]) && data.length > 0 };
    const m = f.name.match(/^(\d{2})(\d{2})(\d{2})/);
    UP.date = m ? `20${m[1]}-${m[2]}-${m[3]}` : new Date().toLocaleDateString('en-CA');
    UP.msg = UP.checks.ok ? (UP.usd ? `${fmtInt(UP.usd)} units are priced in USD: check the EGP per USD rate before uploading.` : '') : '<b>This sheet can\'t be used yet:</b> a required column is missing (marked ✗).';
  } catch (e) { UP.checks = null; UP.msg = '<b>Could not read this file.</b> ' + esc(e.message); }
  renderUpload();
}
export async function doUpload() {
  if (!UP.rows || !UP.date || !upCat()) return;
  UP.busy = true; UP.msg = 'Starting…'; renderUpload();
  try {
    const r = await ingest({ rows: UP.rows, head: UP.head, file: UP.file, cat: upCat(), date: UP.date, usdRate: +UP.rate || null,
      plans: UP.plans, plansFile: UP.plans ? UP.pfile : null,
      progress: m => { UP.msg = esc(m) + ' <span class="note">Keep this tab open.</span>'; renderUpload(); } });
    UP.busy = false;
    const mt = r.match, ms = mt ? ` Down payments: ${fmtInt(mt.exact || 0)} units matched exactly, ${fmtInt(mt.nearest || 0)} to the nearest plan length, ${fmtInt(mt.project || 0)} at project level, ${fmtInt(mt.none || 0)} without a plan.` : '';
    UP.msg = `<b>Ready:</b> snapshot ${esc(UP.date)} is stored (${fmtInt(r.entry.units)} units, ${fmtInt(r.entry.projects)} projects).${esc(r.pricingNote)}${esc(ms)}`;
    Object.assign(UP, { file: null, ws: null, rows: null, head: null, checks: null, usd: 0, pfile: null, plans: null, pmsg: '' });
    reloadWith(UP.msg);
  } catch (e) { UP.busy = false; UP.msg = '<b>Not uploaded.</b> ' + esc(e.message); renderUpload(); }
}
