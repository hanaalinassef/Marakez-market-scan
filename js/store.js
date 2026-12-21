// Persistence for Projects and the team list, in Supabase Postgres (RLS decides who sees and changes what).
// The database sets author, editor, timestamps and version; the browser never sends them.
import { sb } from './supabase.js';

const COLS = 'id,kind,name,district,author_id,updated_by,created_at,updated_at,version';
const row2p = r => ({ id: r.id, kind: r.kind, name: r.name, district: r.district, authorId: r.author_id, updatedById: r.updated_by, createdAt: r.created_at, updatedAt: r.updated_at, version: r.version });
const fail = error => { throw new Error(error.message || 'Request failed'); };

export const Store = {
  kind: 'supabase',
  init() { return Promise.resolve(); },

  async names(ids) { // profile id -> display name
    ids = [...new Set(ids)].filter(Boolean);
    if (!ids.length) return {};
    const { data, error } = await sb.from('profiles').select('id,display_name,email').in('id', ids);
    if (error) return {};
    return Object.fromEntries(data.map(p => [p.id, p.display_name || p.email.split('@')[0]]));
  },

  async list() {
    const { data, error } = await sb.from('projects').select(COLS).order('updated_at', { ascending: false });
    if (error) fail(error);
    return data.map(row2p);
  },

  async get(id) {
    const { data, error } = await sb.from('projects').select(COLS + ',state').eq('id', id).maybeSingle();
    if (error) fail(error);
    if (!data) throw new Error('This project no longer exists.');
    return { ...row2p(data), state: data.state || {} };
  },

  // returns {project} or {conflict, project}; base is the version the user opened, force skips the check
  async save(p, state, base, force) {
    const fields = { kind: p.kind, name: p.name, district: p.district || '', state };
    if (!p.id) {
      const { data, error } = await sb.from('projects').insert(fields).select(COLS).single();
      if (error) fail(error);
      return { project: row2p(data) };
    }
    let q = sb.from('projects').update(fields).eq('id', p.id);
    if (!force && base != null) q = q.eq('version', base);
    const { data, error } = await q.select(COLS);
    if (error) fail(error);
    if (data.length) return { project: row2p(data[0]) };
    const cur = await sb.from('projects').select(COLS).eq('id', p.id).maybeSingle();
    if (cur.error) fail(cur.error);
    if (!cur.data) throw new Error('This project no longer exists.');
    return { conflict: true, project: row2p(cur.data) };
  },

  async del(id) {
    const { data, error } = await sb.from('projects').delete().eq('id', id).select('id');
    if (error) fail(error);
    if (!data.length) throw new Error('Only the person who started this project, or an admin, can delete it.');
  },

  /* team (admins) */
  async members() {
    const { data, error } = await sb.from('profiles').select('id,email,display_name,role,created_at').order('created_at');
    if (error) fail(error);
    return data;
  },
  async setRole(id, role) {
    const { error } = await sb.rpc('set_member_role', { target: id, new_role: role });
    if (error) fail(error);
  },

  /* realtime */
  watch(onProject, onProfile) {
    return sb.channel('mms-team')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'projects' }, onProject)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, onProfile)
      .subscribe();
  },
};
