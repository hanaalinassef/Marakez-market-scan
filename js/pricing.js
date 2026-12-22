import { getFile } from './bundle.js';
import { P, captureState, renderProjBar } from './projects.js';
import { S, emptyMarket, getJSON, isCom } from './state.js';
import { $, esc } from './util.js';

/* ---------- PRICING (the existing Market Scan dashboard) ----------
   The look and features come from pricing-template.html in this repo; the stored page only supplies
   its data line (const D=…). So a template change goes live for every district and snapshot with a deploy.
   If the template can't be loaded, the stored page is shown as it is. */
let tplP = null;
export function pricingTemplate() {
  if (!tplP) tplP = fetch('pricing-template.html', { cache: 'no-cache' })
    .then(r => { if (!r.ok) throw new Error('template ' + r.status); return r.text(); })
    .then(t => { if (!/^const D=/m.test(t)) throw new Error('template has no data line'); return t; })
    .catch(e => { tplP = null; throw e; });
  return tplP;
}
const dataLine = html => { const m = /^const D=.*$/m.exec(html); return m ? m[0] : null; };
// the page learns its snapshot date and market (used on the PDF slides)
const withMeta = (html, page) => html.replace(/<head>/i, () => `<head><script>window.MMS_META=${JSON.stringify({ snapshot: page.snapshot || (pricingPages && pricingPages.snapshot) || null, market: page.market || 'residential' })}<\/script>`);
export async function pricingHtml(file) {
  const stored = await getFile(file), line = dataLine(stored);
  if (!line) return stored;
  try { const t = await pricingTemplate(); return t.replace(/^const D=.*$/m, () => line); }
  catch (e) { console.warn('Pricing template not used:', e.message); return stored; }
}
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
  pricingHtml(page.file).then(html => { $('iframe.pricing', el).srcdoc = withMeta(html, page); }, err => { el.dataset.loaded = ''; $('iframe.pricing', el).srcdoc = `<p style="font:13px sans-serif;color:#6b7488">Could not load this pricing page: ${esc(err.message)}</p>`; });
  $('#prFull').onclick = e => { e.preventDefault(); const w = window.open('', '_blank'); pricingHtml(page.file).then(html => { if (w) w.location = URL.createObjectURL(new Blob([withMeta(html, page)], { type: 'text/html' })); }); };
  $('iframe.pricing', el).onload = () => setTimeout(() => {
    if (!P.active) return;
    const saved = JSON.parse(P.savedStr || '{}'), cur = captureState();
    if (!saved.pricing || saved.pricing.district === S.pricingDistrict) { saved.pricing = cur.pricing; P.savedStr = JSON.stringify(saved); renderProjBar(); }
  }, 400);
  $('#prDistrict').onchange = e => { S.pricingDistrict = e.target.value; renderPricing(); };
}
