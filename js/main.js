import { renderBenchmark } from './benchmark.js';
import { renderFilterbar } from './components.js';
import { renderOverview } from './overview.js';
import { renderPricing } from './pricing.js';
import { renderProjects } from './projects.js';
import { renderBank, renderRaw } from './raw.js';
import { S, emptyMarket, getJSON, loadSnapshot, setMarket } from './state.js';
import { renderTeam } from './team.js';
import { renderTrends } from './trends.js';
import { $ } from './util.js';

/* ---------- tabs & boot (boot runs from app.js once a team member is signed in) ---------- */
export function renderTab() {
  document.querySelectorAll('#tabs a').forEach(a => a.classList.toggle('on', a.dataset.tab === S.tab));
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('on', t.id === 'tab-' + S.tab));
  if (S.tab === 'team') return renderTeam();
  if (!S.U.length && (S.tab === 'overview' || S.tab === 'benchmark')) return emptyMarket($('#tab-' + S.tab));
  ({ overview: renderOverview, pricing: renderPricing, benchmark: renderBenchmark, projects: renderProjects, raw: renderRaw, trends: renderTrends, team: renderTeam })[S.tab]();
}
export function go(tab) { S.tab = tab; history.replaceState(null, '', '#' + tab); renderFilterbar(); renderTab(); }

// keep the sticky filter bar just under the (two-row) header
{ const hdr = document.getElementById('top'), setH = () => document.documentElement.style.setProperty('--hh', hdr.offsetHeight + 'px'); new ResizeObserver(setH).observe(hdr); setH(); }
export async function boot() {
  document.querySelectorAll('#tabs a').forEach(a => a.onclick = () => go(a.dataset.tab));
  document.querySelectorAll('#mktSw button').forEach(b => b.onclick = () => setMarket(b.dataset.mk));
  try { S.index = await getJSON('data/index.json'); } catch (e) { $('#loading').textContent = 'Could not load data: ' + e.message; return; }
  if (!S.index.length) { $('#loading').textContent = 'No snapshots yet. Add a raw sheet to raw/ and run the pipeline.'; return; }
  const sel = $('#snapSel');
  sel.innerHTML = S.index.map((s, i) => `<option value="${i}">${s.date}${i === 0 ? ' (latest)' : ''}</option>`).join('');
  sel.onchange = async () => { await loadSnapshot(S.index[+sel.value]); $('#tab-overview').innerHTML = ''; renderFilterbar(); renderBank(); renderTab(); };
  await loadSnapshot(S.index[0]);
  window.addEventListener('hashchange', () => { const t = location.hash.slice(1); if (t !== S.tab && ['overview', 'pricing', 'benchmark', 'projects', 'raw', 'trends', 'team'].includes(t)) go(t); });
  const t = location.hash.slice(1); go(['overview', 'pricing', 'benchmark', 'projects', 'raw', 'trends', 'team'].includes(t) ? t : 'overview');
}
