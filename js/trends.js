import { S, getJSON, isCom } from './state.js';
import { $, esc, fmtInt, fmtK, pct, sum } from './util.js';

/* ---------- TRENDS & ABSORPTION ---------- */
export async function renderTrends() {
  const el = $('#tab-trends');
  if (!S.trends) S.trends = await getJSON('data/trends.json');
  const T = S.trends[S.market] || (S.trends.snapshots ? S.trends : { snapshots: [], projects: {}, absorption: [] }), snaps = T.snapshots;
  if (snaps.length < 2) {
    el.innerHTML = `<h1>Trends &amp; Absorption · ${isCom() ? 'Commercial' : 'Residential'}</h1><p class="sub">Price movement and sales absorption between stored snapshots</p>
    <div class="empty">${snaps.length ? `One ${S.market} snapshot stored so far (${snaps[0]}).` : `No ${S.market} snapshots stored yet.`} Upload the next ${S.market} sheet on <b>Raw Data</b> and this page fills in automatically:<br><br>
    <b>Price trends</b>: average price/sqm and ticket per project across snapshots<br><b>Absorption</b>: listings that disappeared between two snapshots (sold or withdrawn), new listings added, and absorption rate per project</div>`;
    return;
  }
  const from = S.trFrom || snaps[snaps.length - 2], to = S.trTo || snaps[snaps.length - 1];
  const A = T.absorption.filter(a => a.from === from && a.to === to && (!S.trDistrict || a.district === S.trDistrict)).filter(a => a.start || a.end);
  const tot = { start: sum(A, a => a.start), gone: sum(A, a => a.gone), added: sum(A, a => a.added), end: sum(A, a => a.end) };
  const months = Math.max(0.1, (new Date(to) - new Date(from)) / 2.63e9);
  const pr = Object.entries(T.projects).filter(([, p]) => !S.trDistrict || p.district === S.trDistrict).map(([name, p]) => {
    const a = p.points.find(x => x.date === from), b = p.points.find(x => x.date === to); return { name, dev: p.developer, a, b };
  }).filter(r => r.a && r.b).map(r => ({ ...r, ch: r.b.psm / r.a.psm - 1 })).sort((x, y) => y.ch - x.ch);
  const districts = [...new Set(Object.values(T.projects).map(p => p.district))].sort();
  el.innerHTML = `<h1>Trends &amp; Absorption</h1><p class="sub">Comparing ${from} → ${to} (${months.toFixed(1)} months)</p>
   <div class="row" style="margin-bottom:12px"><label class="note">From <select class="inp" id="trFrom">${snaps.map(s => `<option ${s === from ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
   <label class="note">To <select class="inp" id="trTo">${snaps.map(s => `<option ${s === to ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
   <label class="note">District <select class="inp" id="trD"><option value="">All</option>${districts.map(d => `<option ${d === S.trDistrict ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></label></div>
   <div class="kpis"><div class="kpi"><div class="k">Listings at start</div><div class="v">${fmtInt(tot.start)}</div></div><div class="kpi"><div class="k">Disappeared (sold / withdrawn)</div><div class="v">${fmtInt(tot.gone)}</div></div>
   <div class="kpi"><div class="k">New listings</div><div class="v">${fmtInt(tot.added)}</div></div><div class="kpi"><div class="k">Absorption rate</div><div class="v org">${pct(tot.gone / tot.start)}</div></div><div class="kpi"><div class="k">Units absorbed / month</div><div class="v">${fmtInt(tot.gone / months)}</div></div></div>
   <p class="note">Absorption is based on listing IDs: a unit listed in the first snapshot and missing from the second counts as absorbed. Withdrawn units count too, so read it as an upper bound on sales.</p>
   <div class="grid"><div class="card wide"><div class="ch"><h2>Absorption by project</h2></div><div class="tw"><table><thead><tr><th>Project</th><th>Developer</th><th class="n">Start</th><th class="n">Absorbed</th><th class="n">New</th><th class="n">End</th><th class="n">Rate</th></tr></thead><tbody>
   ${A.sort((a, b) => b.gone - a.gone).map(a => `<tr><td>${esc(a.project)}</td><td>${esc(a.developer)}</td><td class="n">${a.start}</td><td class="n">${a.gone}</td><td class="n">${a.added}</td><td class="n">${a.end}</td><td class="n">${a.start ? pct(a.gone / a.start, 0) : '–'}</td></tr>`).join('')}</tbody></table></div></div>
   <div class="card wide"><div class="ch"><h2>Price / sqm change by project</h2></div><div class="tw"><table><thead><tr><th>Project</th><th class="n">${from}</th><th class="n">${to}</th><th class="n">Change</th></tr></thead><tbody>
   ${pr.map(r => `<tr><td>${esc(r.name)}</td><td class="n">${fmtK(r.a.psm)}</td><td class="n">${fmtK(r.b.psm)}</td><td class="n ${r.ch > 0 ? 'pos' : 'neg'}">${(r.ch > 0 ? '+' : '') + pct(r.ch)}</td></tr>`).join('')}</tbody></table></div></div></div>`;
  $('#trFrom').onchange = e => { S.trFrom = e.target.value; renderTrends(); }; $('#trTo').onchange = e => { S.trTo = e.target.value; renderTrends(); };
  $('#trD').onchange = e => { S.trDistrict = e.target.value; renderTrends(); };
}
