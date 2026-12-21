// Activity bell: the latest changes on the site (sign-ups, access, sheets, projects), live.
// Rows are written by database triggers; "unread" = newer than when you last opened the bell, made by someone else.
import { Auth } from './auth.js';
import { EMAIL_ALERTS } from './config.js';
import { sb } from './supabase.js';
import { esc } from './util.js';

const A = { items: [], prefs: { email_on: false, seen_at: new Date().toISOString() }, open: false, el: null };
const ICON = { signup: '👤', joined: '👤', access: '🔑', name: '✎', project: '📁', sheet: '📊' };

export const prefs = () => A.prefs;
export async function setEmailAlerts(on) {
  const { data, error } = await sb.from('notify_prefs').upsert({ user_id: Auth.user.id, email_on: on, seen_at: A.prefs.seen_at }).select().single();
  if (error) throw new Error(error.message);
  A.prefs = data;
}

const ago = iso => {
  const s = (Date.now() - new Date(iso)) / 1000;
  if (s < 60) return 'just now'; if (s < 3600) return Math.floor(s / 60) + ' min ago'; if (s < 86400) return Math.floor(s / 3600) + ' h ago';
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
};
const unread = () => A.items.filter(a => a.actor_id !== Auth.user.id && a.created_at > A.prefs.seen_at).length;

function render() {
  const n = unread(), btn = A.el.querySelector('.bell');
  btn.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>${n ? `<b>${n > 99 ? '99+' : n}</b>` : ''}`;
  btn.title = n ? `${n} new change${n === 1 ? '' : 's'}` : 'Recent changes';
  const panel = A.el.querySelector('.bellp');
  panel.hidden = !A.open;
  if (!A.open) return;
  // keep the list on screen whatever the header layout: line it up under the bell, inside the window
  const r = btn.getBoundingClientRect(), w = Math.min(380, innerWidth - 16);
  Object.assign(panel.style, { width: w + 'px', top: r.bottom + 8 + 'px', left: Math.max(8, Math.min(r.right - w, innerWidth - w - 8)) + 'px' });
  const seen = A.prefs.seen_at;
  panel.innerHTML = `<div class="bellh"><b>Recent changes</b>${EMAIL_ALERTS ? `<span class="note">${A.prefs.email_on ? 'Email alerts on' : 'Email alerts off'} · <a class="lnk" data-go="team">settings</a></span>` : ''}</div>
    ${A.items.length ? `<ul>${A.items.map(a => `<li class="${a.actor_id !== Auth.user.id && a.created_at > seen ? 'new' : ''}" data-go="${esc(a.link || '')}">
      <span class="ic">${ICON[a.kind] || '•'}</span><span><span class="t">${esc(a.summary)}</span><span class="note">${esc(ago(a.created_at))}</span></span></li>`).join('')}</ul>`
      : '<div class="note" style="padding:14px">No changes yet. Sign-ups, access changes, new sheets and project saves will show here.</div>'}`;
  panel.querySelectorAll('[data-go]').forEach(x => x.onclick = () => { const t = x.dataset.go; if (t) location.hash = '#' + t; toggle(false); });
}

async function markSeen() {
  const now = new Date().toISOString();
  const { data } = await sb.from('notify_prefs').upsert({ user_id: Auth.user.id, email_on: A.prefs.email_on, seen_at: now }).select().single();
  A.prefs = data || { ...A.prefs, seen_at: now };
}
function toggle(open) {
  const wasOpen = A.open; A.open = open; render();
  if (wasOpen && !open) markSeen().then(render); // what you saw stops counting as new once you close the list
}

export async function startActivity(host) {
  A.el = document.createElement('div'); A.el.className = 'bellw';
  A.el.innerHTML = '<button type="button" class="bell" aria-label="Recent changes"></button><div class="bellp" hidden></div>';
  host.prepend(A.el);
  A.el.querySelector('.bell').onclick = e => { e.stopPropagation(); toggle(!A.open); };
  document.addEventListener('click', e => { if (A.open && !A.el.contains(e.target)) toggle(false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && A.open) toggle(false); });

  const [{ data: p }, { data: items }] = await Promise.all([
    sb.from('notify_prefs').select('*').eq('user_id', Auth.user.id).maybeSingle(),
    sb.from('activity').select('id,kind,actor_id,actor_name,summary,link,created_at').order('created_at', { ascending: false }).limit(50),
  ]);
  if (p) A.prefs = p;
  else { const { data } = await sb.from('notify_prefs').insert({ user_id: Auth.user.id }).select().single(); if (data) A.prefs = data; }
  A.items = items || [];
  render();
  sb.channel('mms-activity').on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'activity' }, ({ new: a }) => {
    A.items = [a, ...A.items.filter(x => x.id !== a.id)].slice(0, 50); render();
  }).subscribe();
  setInterval(() => { if (A.open) render(); }, 60e3); // keep "x min ago" fresh
}
