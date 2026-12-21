import { isMarakez } from './components.js';
import { go } from './main.js';
import { renderBank } from './raw.js';
import { S, applyMarket, loadSnapshot } from './state.js';
import { Store } from './store.js';
import { Auth, onProfile } from './auth.js';
import { teamChanged } from './team.js';
import { $, esc } from './util.js';

/* ---------- PROJECTS: team members save a market scan setup and come back to it ----------
   Storage: Supabase Postgres (store.js). Names come from each member's profile; changes from
   teammates arrive live over Supabase Realtime (watchProjects below). P.base is the row version
   the user opened, so a save never silently overwrites someone else's. */
export const P = { active: null, savedStr: '', base: null, list: null, names: {}, msg: '', creating: false, confirmDel: null, busy: false, conflict: null, q: '', closing: false };

export function setsToObj(f) { return Object.fromEntries(Object.entries(f).filter(([, v]) => v && v.size).map(([k, v]) => [k, [...v].sort()])); }
export function pricingState() {
  const fr = $('#tab-pricing iframe.pricing');
  try { if (fr && fr.contentWindow && fr.contentWindow.mmsState) return { district: S.pricingDistrict, state: fr.contentWindow.mmsState() }; } catch (e) {}
  return window.MMS_PRICING_INIT || null;
}
export function captureState() {
  const B = S.bm;
  return { market: S.market, snapshot: S.snap && S.snap.date, pricingDistrict: S.pricingDistrict || null,
    overview: { f: setsToObj(S.f), npv: B.npv, sec: S.ovSec, cm: S.cm },
    bench: { base: B.base, comps: [...B.comps].sort(), ptype: [...B.ptype].sort(), bedrooms: [...B.bedrooms].sort(), from: B.from, to: B.to },
    pricing: pricingState() };
}
export async function applyState(st) {
  st = st || {};
  const entry = st.snapshot && S.index.find(e => e.date === st.snapshot);
  if (entry && entry !== S.snap) { await loadSnapshot(entry); $('#snapSel').value = S.index.indexOf(entry); }
  if (st.market) { S.market = st.market; try { localStorage.setItem('mms_market', st.market); } catch (e) {} }
  applyMarket(true);
  const o = st.overview || {}, b = st.bench || {};
  S.f = Object.fromEntries(Object.entries(o.f || {}).map(([k, v]) => [k, new Set(v)]));
  if (o.npv != null) S.bm.npv = o.npv;
  S.ovSec = o.sec || 'supply'; S.cm = o.cm || {};
  Object.assign(S.bm, { base: b.base || null, comps: new Set(b.comps || []), ptype: new Set(b.ptype || []), bedrooms: new Set(b.bedrooms || []), from: b.from || '', to: b.to || '', ran: !!(b.base || (b.comps || []).length) });
  window.MMS_PRICING_INIT = st.pricing || null;
  S.pricingDistrict = (st.pricing && st.pricing.district) || st.pricingDistrict || null;
  const pr = $('#tab-pricing'); if (pr) { pr.dataset.loaded = ''; pr.innerHTML = ''; }
  $('#tab-overview').innerHTML = ''; renderBank();
}

/* project bar under the header: name, unsaved state, Save / Close */
export function dirty() { return !!P.active && JSON.stringify(captureState()) !== P.savedStr; }
export function renderProjBar() {
  const bar = $('#projBar'); if (!bar) return;
  if (!P.active) { bar.hidden = true; return; }
  bar.hidden = false;
  const d = dirty(), a = P.active;
  bar.innerHTML = `<span class="pb-name"><span class="pb-k">${a.kind === 'land' ? 'New land' : 'Existing'}</span>${esc(a.name)}${a.district ? ` <span class="pb-d">· ${esc(a.district)}</span>` : ''}</span>
    <span class="pb-st ${d ? 'dirty' : ''}">${P.busy ? 'Saving…' : d ? '● Unsaved changes' : '✓ Saved ' + esc(fmtWhen(a.updatedAt))}</span>
    ${P.conflict ? `<span class="pb-cf">${esc(P.conflict)} <a data-pb="force">Save mine anyway</a> · <a data-pb="theirs">Load theirs</a></span>` : ''}
    ${P.closing ? `<span class="pb-cf">Close with unsaved changes? <a data-pb="saveclose">Save and close</a> · <a data-pb="discard">Discard</a> · <a data-pb="stay">Cancel</a></span>` : ''}
    <span class="pb-act"><button class="btn sm" data-pb="save" ${d && !P.busy ? '' : 'disabled'}>Save</button><button class="btn ghost sm light" data-pb="close">Close project</button></span>`;
}
export function fmtWhen(iso) { if (!iso) return ''; const d = new Date(iso); return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) + ' · ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }); }
setInterval(() => { if (P.active && !P.busy) { const bar = $('#projBar .pb-st'); const d = dirty(); if (bar && bar.classList.contains('dirty') !== d) renderProjBar(); } }, 1500);
window.addEventListener('beforeunload', e => { if (dirty()) { e.preventDefault(); e.returnValue = ''; } });
document.addEventListener('click', async e => {
  const t = e.target.closest('[data-pb]'); if (!t) return;
  const a = t.dataset.pb;
  if (a === 'save' || a === 'force' || a === 'saveclose') { await saveActive(a === 'force'); if (a === 'saveclose' && !P.conflict && !dirty()) closeActive(); return; }
  if (a === 'theirs') { P.conflict = null; await openProject(P.active.id); return; }
  if (a === 'close') { if (dirty()) { P.closing = true; renderProjBar(); } else closeActive(); return; }
  if (a === 'discard') { closeActive(); return; }
  if (a === 'stay') { P.closing = false; renderProjBar(); }
});
export async function saveActive(force) {
  if (!P.active) return;
  P.busy = true; P.conflict = null; renderProjBar();
  const state = captureState();
  try {
    const r = await Store.save(P.active, state, P.base, force);
    if (r.conflict) { const who = r.project.updatedByName || (await Store.names([r.project.updatedById]))[r.project.updatedById] || 'Someone'; P.conflict = `${who} saved this project at ${fmtWhen(r.project.updatedAt)}, after you opened it.`; }
    else { P.active = { ...P.active, ...r.project }; P.base = r.project.version; P.savedStr = JSON.stringify(state); P.list = null; }
  } catch (err) { P.conflict = 'Not saved: ' + err.message; }
  P.busy = false; renderProjBar(); if (S.tab === 'projects') renderProjects();
}
export function closeActive() { P.active = null; P.closing = false; P.conflict = null; window.MMS_PRICING_INIT = null; renderProjBar(); if (S.tab === 'projects') renderProjects(); }
export async function openProject(id) {
  try {
    const p = await Store.get(id);
    P.active = { id: p.id || id, kind: p.kind, name: p.name, district: p.district, updatedAt: p.updatedAt };
    P.base = p.version; P.closing = false; P.conflict = null;
    await applyState(p.state);
    P.savedStr = JSON.stringify(captureState());
    // the Pricing setup only reports itself once its page is open: keep the saved one as the baseline
    renderProjBar(); go('overview');
  } catch (err) { P.msg = 'Could not open: ' + err.message; renderProjects(); }
}

/* Projects tab */
export async function renderProjects() {
  const el = $('#tab-projects');
  if (!P.list) {
    el.innerHTML = '<h1>Projects</h1><p class="sub">Loading saved projects…</p>';
    try { P.list = await Store.list(); P.names = await Store.names(P.list.flatMap(p => [p.authorId, p.updatedById]).filter(Boolean)); }
    catch (err) { el.innerHTML = `<h1>Projects</h1><div class="empty">${esc(err.message)}<br><br>Check that the database setup in supabase/migrations has been applied.</div>`; return; }
  }
  const who = p => P.names[p.authorId] || p.authorName || 'Someone', by = p => P.names[p.updatedById] || p.updatedByName || who(p);
  const q = P.q.toLowerCase(), rows = P.list.filter(p => !q || (p.name + ' ' + p.district + ' ' + who(p)).toLowerCase().includes(q));
  const mk = [...new Set(S.ALL.filter(u => isMarakez(u.developer)).map(u => u.project))].sort();
  const districts = [...new Set([...S.ALL.map(u => u.district), 'East Cairo', 'West Cairo', 'North Coast', 'Red Sea', 'New Capital', 'Sokhna'].filter(Boolean))].sort();
  const canDel = p => Auth.isAdmin || p.authorId === Auth.user.id;
  el.innerHTML = `<div class="row" style="margin-bottom:4px"><h1 style="margin-right:12px">Projects</h1><span class="note">Save a market scan setup, then come back to it any time. Projects are shared with the team and update live.</span>
     <span style="margin-left:auto" class="row"><input type="search" class="inp" id="pjQ" placeholder="Search projects" value="${esc(P.q)}" style="width:200px"><button class="btn" id="pjNew">+ New project</button></span></div>
   ${P.msg ? `<div class="summary" style="margin:10px 0">${P.msg}</div>` : ''}
   ${P.creating ? `<div class="card pjnew"><div class="ch"><h2>NEW PROJECT</h2></div>
      <div class="row" style="gap:18px;margin-bottom:10px"><label class="pjr"><input type="radio" name="pjk" value="existing" ${P.creating.kind !== 'land' ? 'checked' : ''}> <b>Existing project</b> <span class="note">one of the Marakez projects</span></label>
        <label class="pjr"><input type="radio" name="pjk" value="land" ${P.creating.kind === 'land' ? 'checked' : ''}> <b>New land opportunity</b> <span class="note">custom name and district</span></label></div>
      <div class="row">${P.creating.kind !== 'land'
        ? `<label class="note">Marakez project <select class="inp" id="pjMk">${mk.map(n => `<option ${P.creating.name === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}<option value="__other" ${P.creating.other ? 'selected' : ''}>Other Marakez project…</option></select></label>${P.creating.other ? `<input class="inp" id="pjOther" placeholder="Project name" value="${esc(P.creating.otherName || '')}" style="width:220px">` : ''}`
        : `<label class="note">Name <input class="inp" id="pjName" placeholder="e.g. Plot near Eastvale" value="${esc(P.creating.name || '')}" style="width:240px"></label><label class="note">District <select class="inp" id="pjDist"><option value="">Choose…</option>${districts.map(d => `<option ${P.creating.district === d ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></label>`}
        <button class="btn" id="pjCreate">Create and open</button><a class="lnk" id="pjCancel">Cancel</a></div>
      <p class="note" style="margin:8px 0 0">The project starts from the dashboard's current setup (market, snapshot, Overview filters, NPV rate, benchmark set and Pricing page). Change anything, then press <b>Save</b> in the project bar.</p></div>` : ''}
   ${rows.length ? `<div class="tw" style="margin-top:12px"><table class="pjt"><thead><tr><th>Project</th><th>Type</th><th>District</th><th>Started by</th><th>Last modified</th><th></th></tr></thead><tbody>${rows.map(p => `<tr${P.active && P.active.id === p.id ? ' class="base"' : ''}>
      <td><b>${esc(p.name)}</b></td><td><span class="cat ${p.kind === 'land' ? 'commercial' : ''}">${p.kind === 'land' ? 'New land opportunity' : 'Existing project'}</span></td><td>${esc(p.district || '–')}</td><td>${esc(who(p))}</td>
      <td>${esc(fmtWhen(p.updatedAt))}<span class="note"> · ${esc(by(p))}</span></td>
      <td class="n">${P.confirmDel === p.id ? `Delete? <a class="lnk" data-pj-del2="${esc(p.id)}">Delete</a> · <a class="lnk" data-pj-nodel>Keep</a>` : `${P.active && P.active.id === p.id ? '<span class="note">open</span>' : `<a class="lnk" data-pj-open="${esc(p.id)}">Open</a>`} ${canDel(p) ? ` · <a class="lnk" data-pj-del="${esc(p.id)}">Delete</a>` : ''}`}</td></tr>`).join('')}</tbody></table></div>`
     : `<div class="empty" style="margin-top:14px">${P.list.length ? 'No projects match your search.' : 'No projects yet. Press <b>+ New project</b> to start one.'}</div>`}
   `;
  const v = id => $(id, el);
  v('#pjQ').oninput = e => { P.q = e.target.value; const pos = e.target.selectionStart; renderProjects().then(() => { const i = $('#pjQ'); i.focus(); i.setSelectionRange(pos, pos); }); };
  v('#pjNew').onclick = () => { P.creating = { kind: 'existing', name: mk[0] || '' }; P.msg = ''; renderProjects(); };
  if (P.creating) {
    el.querySelectorAll('input[name=pjk]').forEach(r => r.onchange = () => { P.creating = { kind: r.value, name: r.value === 'existing' ? mk[0] || '' : '' }; renderProjects(); });
    if (v('#pjMk')) v('#pjMk').onchange = e => { const o = e.target.value === '__other'; P.creating.other = o; if (!o) P.creating.name = e.target.value; renderProjects(); };
    if (v('#pjOther')) v('#pjOther').oninput = e => P.creating.otherName = e.target.value;
    if (v('#pjName')) v('#pjName').oninput = e => P.creating.name = e.target.value;
    if (v('#pjDist')) v('#pjDist').onchange = e => P.creating.district = e.target.value;
    v('#pjCancel').onclick = () => { P.creating = false; renderProjects(); };
    v('#pjCreate').onclick = createProject;
  }
  el.querySelectorAll('[data-pj-open]').forEach(a => a.onclick = async () => { if (dirty()) { P.msg = 'Save or close the open project first (bar at the top).'; renderProjects(); return; } await openProject(a.dataset.pjOpen); });
  el.querySelectorAll('[data-pj-del]').forEach(a => a.onclick = () => { P.confirmDel = a.dataset.pjDel; renderProjects(); });
  el.querySelectorAll('[data-pj-nodel]').forEach(a => a.onclick = () => { P.confirmDel = null; renderProjects(); });
  el.querySelectorAll('[data-pj-del2]').forEach(a => a.onclick = async () => { const id = a.dataset.pjDel2; try { await Store.del(id); if (P.active && P.active.id === id) closeActive(); P.list = null; } catch (err) { P.msg = 'Could not delete: ' + esc(err.message); } P.confirmDel = null; renderProjects(); });
}
export async function createProject() {
  const c = P.creating, kind = c.kind === 'land' ? 'land' : 'existing';
  const name = (kind === 'existing' && c.other ? c.otherName : c.name || '').trim();
  let district = kind === 'land' ? c.district : '';
  if (kind === 'existing' && !c.other) { const u = S.ALL.find(x => x.project === name); district = u ? u.district : ''; }
  if (!name) { P.msg = 'Give the project a name.'; return renderProjects(); }
  if (kind === 'land' && !district) { P.msg = 'Choose the district of the land opportunity.'; return renderProjects(); }
  if (dirty()) { P.msg = 'Save or close the open project first (bar at the top).'; return renderProjects(); }
  try {
    if (!pricingState() && district) { S.pricingDistrict = district; const pr = $('#tab-pricing'); if (pr) { pr.dataset.loaded = ''; pr.innerHTML = ''; } } // Pricing opens on the project's district
    const state = captureState(), r = await Store.save({ kind, name, district }, state, null, true);
    P.active = { id: r.project.id, kind, name, district, updatedAt: r.project.updatedAt }; P.base = r.project.version; P.savedStr = JSON.stringify(state);
    P.creating = false; P.list = null; P.msg = `<b>${esc(name)}</b> created. Set up the Overview, Benchmarking and Pricing tabs as you like, then press <b>Save</b> in the project bar.`;
    renderProjBar(); renderProjects();
  } catch (err) { P.msg = 'Could not create: ' + esc(err.message); renderProjects(); }
}

/* ---------- live updates from teammates (Supabase Realtime) ---------- */
let liveTimer = null;
function refreshSoon() { // coalesce bursts of changes into one re-render
  clearTimeout(liveTimer);
  liveTimer = setTimeout(() => { if (S.tab === 'projects' && !P.creating) renderProjects(); }, 300);
}
async function onProjectChange({ eventType, new: row, old }) {
  P.list = null;
  const id = (row && row.id) || (old && old.id);
  if (P.active && id === P.active.id) {
    if (eventType === 'DELETE') {
      P.msg = `<b>${esc(P.active.name)}</b> was deleted by a teammate, so it was closed.`; closeActive();
    } else if (row.version > P.base && row.updated_by !== Auth.user.id) {
      const who = (await Store.names([row.updated_by]))[row.updated_by] || 'Someone';
      P.conflict = `${who} saved this project at ${fmtWhen(row.updated_at)}, after you opened it.`; renderProjBar();
    }
  }
  refreshSoon();
}
function onProfileChange() { P.list = null; teamChanged(); refreshSoon(); }
export function watchProjects() {
  Store.watch(onProjectChange, onProfileChange);
  onProfile(() => { teamChanged(); if (S.tab === 'projects') refreshSoon(); });
}
