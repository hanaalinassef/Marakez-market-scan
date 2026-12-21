// Market data (data/*.json, pricing/*) lives in the private Supabase Storage bucket "market-data".
// Only approved members can read it (storage RLS), so the page itself carries no data.
// fetch() for those relative paths is answered from the bucket, so the rest of the app is unchanged.
import { sb } from './supabase.js';

export const BUCKET = 'market-data';
const cache = new Map();

// The catalog (index, pricing page list, trends pointer) is read from Postgres: always current.
const CATALOG = { 'data/index.json': 'index', 'pricing/pages.json': 'pages', 'data/trends.json': 'trends' };
const EMPTY = { index: [], pages: { snapshot: null, pages: [] }, trends: null };
export async function catalogGet(key) {
  const { data, error } = await sb.from('market_catalog').select('value').eq('key', key).maybeSingle();
  if (error) throw new Error(key + ': ' + error.message);
  return data ? data.value : EMPTY[key];
}
export async function catalogSet(key, value) {
  const { error } = await sb.from('market_catalog').upsert({ key, value });
  if (error) throw new Error('Could not save the ' + key + ': ' + error.message);
}
const emptyTrends = { residential: { snapshots: [], projects: {}, absorption: [] }, commercial: { snapshots: [], projects: {}, absorption: [] } };

// file text by path, downloaded once per page load (data files are never overwritten, so this can't go stale)
export function getFile(path) {
  if (!cache.has(path)) {
    cache.set(path, (async () => {
      if (CATALOG[path]) {
        const v = await catalogGet(CATALOG[path]);
        if (path === 'data/trends.json') return v && v.file ? getFile(v.file) : JSON.stringify(emptyTrends);
        return JSON.stringify(v);
      }
      const { data, error } = await sb.storage.from(BUCKET).download(path);
      if (error) { const e = new Error(path + ': ' + (error.message || 'not found')); e.status = error.status || error.statusCode || 404; throw e; }
      return data.text();
    })().catch(e => { cache.delete(path); throw e; }));
  }
  return cache.get(path);
}

export const clearFileCache = () => cache.clear();

const J = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json' } });
const _fetch = window.fetch.bind(window);
window.fetch = async (url, opt = {}) => {
  // requests to Supabase and other origins go straight through
  if (url instanceof Request) return _fetch(url, opt);
  // storage objects: always revalidate, so a new upload shows up at once
  if (/\/storage\/v1\/object\//.test(String(url))) return _fetch(url, { ...opt, cache: 'no-cache' });
  if (/^[a-z]+:\/\//i.test(String(url))) return _fetch(url, opt);
  const path = String(url).split('#')[0].split('?')[0].replace(/^\.?\//, '');
    if (/^(data|pricing)\//.test(path)) {
    try { return new Response(await getFile(path), { headers: { 'content-type': path.endsWith('.json') ? 'application/json' : 'text/html' } }); }
    catch (e) { return new Response(e.message, { status: Number(e.status) || 404 }); }
  }
  return _fetch(url, opt);
};
