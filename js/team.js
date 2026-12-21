// Team tab: your account (name, Sign out), approved team members and people waiting for approval.
// Everyone with access sees the lists; only admins can change someone's access. Updates live.
import { prefs, setEmailAlerts } from './activity.js';
import { EMAIL_ALERTS } from './config.js';
import { Auth, signOut, updateDisplayName } from './auth.js';
import { P, dirty, fmtWhen } from './projects.js';
import { S } from './state.js';
import { Store } from './store.js';
import { $, esc } from './util.js';

const T = { list: null, msg: '' };
const ROLES = [['pending', 'Pending'], ['member', 'Member'], ['admin', 'Admin']];
const LABEL = Object.fromEntries(ROLES);

export function teamChanged() { T.list = null; if (S.tab === 'team') renderTeam(); }

export async function renderTeam() {
  const el = $('#tab-team'); if (!el) return;
  if (!T.list) {
    if (!el.innerHTML) el.innerHTML = '<h1>Team</h1><div class="note">Loading the team…</div>';
    try { T.list = await Store.members(); }
    catch (err) { el.innerHTML = `<h1>Team</h1><div class="empty">${esc(err.message)}</div>`; return; }
  }
  const me = Auth.profile, admin = Auth.isAdmin;
  const team = T.list.filter(m => m.role !== 'pending'), waiting = T.list.filter(m => m.role === 'pending');
  const access = m => admin
    ? `<select class="inp" data-role="${esc(m.id)}" ${m.id === Auth.user.id ? 'disabled title="You can’t change your own access"' : ''}>${ROLES.map(([v, l]) => `<option value="${v}" ${m.role === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`
    : `<span class="cat${m.role === 'admin' ? ' commercial' : ''}">${LABEL[m.role]}</span>`;
  const table = (rows, joined) => `<div class="tw"><table class="pjt"><thead><tr><th>Name</th><th>Email</th><th>${joined}</th><th>Access</th></tr></thead><tbody>${rows.map(m => `<tr${m.id === Auth.user.id ? ' class="base"' : ''}>
      <td><b>${esc(m.display_name || '–')}</b>${m.id === Auth.user.id ? ' <span class="note">(you)</span>' : ''}</td><td>${esc(m.email)}</td><td>${esc(fmtWhen(m.created_at))}</td><td>${access(m)}</td></tr>`).join('')}</tbody></table></div>`;

  el.innerHTML = `<div class="row" style="margin-bottom:4px"><h1 style="margin-right:12px">Team</h1><span class="note">Everyone with access to Marakez Market Scan. Changes show up live.</span></div>
    ${T.msg ? `<div class="summary" style="margin:10px 0">${T.msg}</div>` : ''}
    <div class="card" style="margin-top:12px"><div class="ch"><h2>YOUR ACCOUNT</h2></div>
      <div class="row" style="gap:16px">
        <label class="note">Your name <input class="inp" id="tmMe" value="${esc(me.display_name)}" placeholder="e.g. Selim" maxlength="80" style="width:180px"></label>
        <span class="note">${esc(me.email)} · <span class="cat${me.role === 'admin' ? ' commercial' : ''}">${LABEL[me.role]}</span></span>
        <button class="btn" id="tmOut" style="margin-left:auto">Sign out</button>
      </div>
      ${EMAIL_ALERTS ? `<label style="display:flex;align-items:flex-start;gap:8px;margin-top:12px;cursor:pointer"><input type="checkbox" id="tmMail" style="margin-top:3px;flex:none" ${prefs().email_on ? 'checked' : ''}>
        <span><b>Email me about changes</b> <span class="note">to ${esc(me.email)}: ${admin ? 'new sign-ups waiting for approval, ' : ''}access changes, new sheets and project saves by others. The bell at the top lists them too.</span></span></label>` : ''}
      <p class="note" style="margin:8px 0 0">Sign out so someone else can sign in with their own account on this computer.</p></div>
    <div class="card" style="margin-top:14px"><div class="ch"><h2>TEAM MEMBERS</h2><div class="r"><span class="note">${team.length} ${team.length === 1 ? 'person' : 'people'}</span></div></div>
      ${table(team, 'Joined')}</div>
    <div class="card" style="margin-top:14px"><div class="ch"><h2>WAITING FOR APPROVAL</h2><div class="r"><span class="note">${waiting.length ? `<b style="color:var(--org)">${waiting.length} waiting</b>` : 'nobody waiting'}</span></div></div>
      ${waiting.length ? table(waiting, 'Signed up') : '<div class="note">No one is waiting. New people sign up on the site’s sign-in screen and appear here.</div>'}
      <p class="note" style="margin:8px 0 0">${admin
        ? 'Set a person to <b>Member</b> to let them in. <b>Admins</b> can also approve people and delete any project. Set someone back to <b>Pending</b> to remove their access.'
        : 'An admin lets new people in. Ask an admin if someone you know is waiting.'}</p></div>`;

  $('#tmMe', el).onchange = async e => {
    const n = e.target.value.trim(); if (!n) { e.target.value = me.display_name; return; }
    try { await updateDisplayName(n); T.msg = ''; P.list = null; } catch (err) { T.msg = 'Could not save your name: ' + esc(err.message); }
    T.list = null; renderTeam();
  };
  if ($('#tmMail', el)) $('#tmMail', el).onchange = async e => {
    try { await setEmailAlerts(e.target.checked); T.msg = e.target.checked ? 'Email alerts are on.' : 'Email alerts are off.'; }
    catch (err) { T.msg = 'Could not change email alerts: ' + esc(err.message); }
    renderTeam();
  };
  $('#tmOut', el).onclick = e => {
    if (dirty() && !confirm('You have unsaved project changes. Sign out anyway?')) return;
    P.active = null; e.target.disabled = true; e.target.textContent = 'Signing out…'; signOut();
  };
  el.querySelectorAll('[data-role]').forEach(sel => sel.onchange = async () => {
    try { await Store.setRole(sel.dataset.role, sel.value); T.msg = ''; } catch (err) { T.msg = 'Not changed: ' + esc(err.message); }
    T.list = null; renderTeam();
  });
}
