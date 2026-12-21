// Sign-in gate. The dashboard boots only for team members (role member or admin).
// New accounts are 'pending' until an admin approves them; the owner email is made admin by the database.
import { sb, configured } from './supabase.js';
import { esc } from './util.js';

export const Auth = { user: null, profile: null, isAdmin: false };
const listeners = new Set();
export const onProfile = f => { listeners.add(f); return () => listeners.delete(f); };

let resolveReady, started = false, meChannel = null;
const ready = new Promise(r => { resolveReady = r; });
const G = { mode: 'loading', msg: '', busy: false, email: '', name: '' };
const redirectTo = () => location.origin + location.pathname;

/* ---------- gate UI ---------- */
function gate() {
  let g = document.getElementById('authGate');
  if (!g) { g = document.createElement('div'); g.id = 'authGate'; g.className = 'ag'; document.body.append(g); }
  return g;
}
function hideGate() { const g = document.getElementById('authGate'); if (g) g.remove(); }

function render() {
  const g = gate(), m = G.mode;
  const brand = '<div class="ag-brand">MARAKEZ <span>MARKET SCAN</span></div>';
  const msg = G.msg ? `<div class="summary ag-msg">${G.msg}</div>` : '';
  if (m === 'loading') { g.innerHTML = `<div class="card ag-box">${brand}<p class="note">Checking your sign-in…</p></div>`; return; }
  if (m === 'config') {
    g.innerHTML = `<div class="card ag-box">${brand}<h1>Setup needed</h1><p class="sub">Add your Supabase project URL and publishable key to <b>js/config.js</b>, then reload.</p></div>`; return;
  }
  if (m === 'pending' || m === 'error') {
    const p = Auth.profile;
    g.innerHTML = `<div class="card ag-box">${brand}<h1>${m === 'pending' ? 'Waiting for approval' : 'Can’t open the dashboard'}</h1>
      <p class="sub">${m === 'pending' ? `You’re signed in as <b>${esc(p ? p.email : Auth.user.email)}</b>. An admin needs to approve your account before you can see the market scan. This page opens by itself once you’re approved.` : ''}</p>
      ${msg}<div class="ag-links"><a class="lnk" data-ag="recheck">Check again</a> · <a class="lnk" data-ag="signout">Sign out</a></div></div>`;
    return;
  }
  if (m === 'sent') {
    g.innerHTML = `<div class="card ag-box">${brand}<h1>Check your email</h1><p class="sub">${G.msg}</p><div class="ag-links"><a class="lnk" data-ag="signin">Back to sign in</a></div></div>`; return;
  }
  const up = m === 'signup';
  g.innerHTML = `<form class="card ag-box" id="agForm" novalidate>${brand}
    <h1>${up ? 'Create an account' : 'Sign in'}</h1><p class="sub">${up ? 'An admin approves new accounts before they can see the data.' : 'Use your Marakez team account.'}</p>
    ${up ? `<label class="ag-f"><span class="note">Name</span><input class="inp" name="name" maxlength="80" autocomplete="name" value="${esc(G.name)}" required></label>` : ''}
    <label class="ag-f"><span class="note">Email</span><input class="inp" type="email" name="email" autocomplete="email" value="${esc(G.email)}" required></label>
    <label class="ag-f"><span class="note">Password</span><input class="inp" type="password" name="password" minlength="8" autocomplete="${up ? 'new-password' : 'current-password'}" required></label>
    ${msg}
    <button class="btn" type="submit" ${G.busy ? 'disabled' : ''}>${G.busy ? 'Please wait…' : up ? 'Create account' : 'Sign in'}</button>
    <div class="ag-links">${up ? '<a class="lnk" data-ag="signin">I already have an account</a>' : '<a class="lnk" data-ag="link">Email me a sign-in link</a> · <a class="lnk" data-ag="signup">Create an account</a>'}</div>
  </form>`;
  const f = g.querySelector('#agForm');
  f.onsubmit = e => { e.preventDefault(); submit(f); };
  (f.querySelector(up ? '[name=name]' : G.email ? '[name=password]' : '[name=email]') || {}).focus?.();
}

function show(mode, msg = '') { G.mode = mode; G.msg = msg; G.busy = false; render(); }
function remember(f) { if (!f) return; const d = new FormData(f); G.email = String(d.get('email') || '').trim(); G.name = String(d.get('name') || '').trim(); }

async function submit(f) {
  remember(f);
  const pw = String(new FormData(f).get('password') || '');
  if (!/^\S+@\S+\.\S+$/.test(G.email)) return show(G.mode, 'Enter a valid email address.');
  if (pw.length < 8) return show(G.mode, 'Passwords are at least 8 characters.');
  if (G.mode === 'signup' && !G.name) return show(G.mode, 'Enter your name.');
  G.busy = true; G.msg = ''; render();
  if (G.mode === 'signup') {
    const { data, error } = await sb.auth.signUp({ email: G.email, password: pw, options: { data: { display_name: G.name }, emailRedirectTo: redirectTo() } });
    if (error) return show('signup', esc(error.message));
    if (!data.session) return show('sent', `We sent a confirmation link to <b>${esc(G.email)}</b>. Open it on this device to finish creating your account.`);
    return; // signed in straight away (email confirmation off): onAuthStateChange takes over
  }
  const { error } = await sb.auth.signInWithPassword({ email: G.email, password: pw });
  if (error) return show('signin', /confirm/i.test(error.message) ? 'Confirm your email first: open the link we sent you.' : esc(error.message));
}

async function sendLink() {
  remember(document.getElementById('agForm'));
  if (!/^\S+@\S+\.\S+$/.test(G.email)) return show('signin', 'Enter your email above, then press “Email me a sign-in link”.');
  G.busy = true; render();
  const { error } = await sb.auth.signInWithOtp({ email: G.email, options: { shouldCreateUser: false, emailRedirectTo: redirectTo() } });
  if (error) return show('signin', esc(error.message));
  show('sent', `If <b>${esc(G.email)}</b> has an account, a sign-in link is on its way. Open it on this device.`);
}

document.addEventListener('click', e => {
  const a = e.target.closest('#authGate [data-ag]'); if (!a) return;
  const k = a.dataset.ag;
  if (k === 'signin' || k === 'signup') { remember(document.getElementById('agForm')); show(k); }
  if (k === 'link') sendLink();
  if (k === 'signout') signOut();
  if (k === 'recheck') loadProfile();
});

/* ---------- session and profile ---------- */
function setProfile(p) {
  Auth.profile = p; Auth.isAdmin = p.role === 'admin';
  if (p.role === 'admin' || p.role === 'member') {
    hideGate();
    if (!started) { started = true; resolveReady(Auth); }
  } else {
    if (started) { location.reload(); return; } // access was removed while the dashboard was open
    show('pending');
  }
  listeners.forEach(f => { try { f(p); } catch (e) { console.error(e); } });
}

function watchMe() { // role changes (approval, removal) reach this tab live
  if (meChannel) return;
  meChannel = sb.channel('me-' + Auth.user.id)
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'profiles', filter: `id=eq.${Auth.user.id}` }, ({ new: p }) => setProfile({ ...Auth.profile, ...p }))
    .subscribe();
}

async function loadProfile() {
  if (!Auth.user) return;
  const { data, error } = await sb.from('profiles').select('id,email,display_name,role,created_at').eq('id', Auth.user.id).maybeSingle();
  if (error) return show('error', esc(error.message));
  if (!data) return show('error', 'Your account has no profile row. Ask an admin to check the database setup (supabase/migrations).');
  watchMe(); setProfile(data);
}

async function onSession(session) {
  const user = session && session.user;
  if (!user) {
    if (Auth.user) { location.reload(); return; } // signed out (here or in another tab)
    if (G.mode === 'loading') show('signin');
    return;
  }
  const same = Auth.user && Auth.user.id === user.id;
  Auth.user = user;
  if (!same || !Auth.profile) await loadProfile();
}

export async function startAuth() {
  if (!configured) { show('config'); return new Promise(() => {}); }
  render();
  // run Supabase calls outside the auth callback (calling the client inside it can deadlock)
  sb.auth.onAuthStateChange((_event, session) => setTimeout(() => onSession(session), 0));
  const { data } = await sb.auth.getSession();
  await onSession(data.session);
  return ready;
}

export async function signOut() { await sb.auth.signOut(); location.reload(); }

export async function updateDisplayName(name) {
  const { data, error } = await sb.from('profiles').update({ display_name: name.slice(0, 80) }).eq('id', Auth.user.id).select('id,email,display_name,role,created_at').single();
  if (error) throw new Error(error.message);
  Auth.profile = data; return data;
}
