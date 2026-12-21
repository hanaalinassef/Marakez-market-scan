import { getFile } from './bundle.js';
import { P, captureState, renderProjBar } from './projects.js';
import { S, emptyMarket, getJSON, isCom } from './state.js';
import { $, esc } from './util.js';

/* ---------- PRICING (the existing Market Scan dashboard) ---------- */
export let pricingPages = null;
export async function renderPricing() {
  const el = $('#tab-pricing');
  if (!pricingPages) { try { pricingPages = await getJSON('pricing/pages.json'); } catch (e) { el.innerHTML = '<div class="empty">Pricing pages have not been built yet.</div>'; return; } }
  const pages = pricingPages.pages.filter(p => (p.market || 'residential') === S.market);
  if (!pages.length) { el.dataset.loaded = ''; return emptyMarket(el); }
  const cur = S.pricingDistrict && pages.some(p => p.district === S.pricingDistrict) ? S.pricingDistrict : (pages.find(p => p.district === 'West Cairo') || pages[0]).district;
  S.pricingDistrict = cur;
  const page = pages.find(p => p.district === cur);
  if (el.dataset.loaded === page.file) return;
  el.dataset.loaded = page.file;
  el.innerHTML = `<div class="row" style="margin-bottom:10px"><h1 style="margin-right:12px">Pricing · ${isCom() ? 'Commercial' : 'Residential'}</h1>
    <select class="inp" id="prDistrict">${pages.map(p => `<option ${p.district === cur ? 'selected' : ''}>${esc(p.district)}</option>`).join('')}</select>
    <span class="note">Nominal vs NPV price per sqm and ticket, BUA and value by project · data as of ${page.snapshot || pricingPages.snapshot}${(page.snapshot || pricingPages.snapshot) !== S.snap.date ? ' (always the latest snapshot)' : ''}</span>
    <a class="note" style="margin-left:auto" href="#" id="prFull">Open full screen ↗</a></div>
    <iframe class="pricing"></iframe>`;
  getFile(page.file).then(html => { $('iframe.pricing', el).srcdoc = html; }, err => { el.dataset.loaded = ''; $('iframe.pricing', el).srcdoc = `<p style="font:13px sans-serif;color:#6b7488">Could not load this pricing page: ${esc(err.message)}</p>`; });
  $('#prFull').onclick = e => { e.preventDefault(); const w = window.open('', '_blank'); getFile(page.file).then(html => { if (w) w.location = URL.createObjectURL(new Blob([html], { type: 'text/html' })); }); };
  $('iframe.pricing', el).onload = () => setTimeout(() => {
    if (!P.active) return;
    const saved = JSON.parse(P.savedStr || '{}'), cur = captureState();
    if (!saved.pricing || saved.pricing.district === S.pricingDistrict) { saved.pricing = cur.pricing; P.savedStr = JSON.stringify(saved); renderProjBar(); }
  }, 400);
  $('#prDistrict').onchange = e => { S.pricingDistrict = e.target.value; renderPricing(); };
}
