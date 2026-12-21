// notify: emails one activity row (written by the database triggers) to team members who switched emails on.
// Called by the database (pg_net) with {"id": <activity id>}. It needs no caller secret: it only ever sends
// a real, recent activity row, at most once (emailed_at), so calling it again does nothing.
// Secrets (Supabase → Edge Functions → Secrets): RESEND_API_KEY (required to send), NOTIFY_FROM (optional sender).
import { createClient } from 'npm:@supabase/supabase-js@2';

const SITE = 'https://marakez-market-scan.vercel.app';
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const SUBJECT: Record<string, string> = {
  signup: 'New sign-up waiting for approval', joined: 'New team member', access: 'Team access changed',
  name: 'Team member renamed', project: 'Project updated', sheet: 'New market data uploaded',
};

Deno.serve(async req => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  let id: number;
  try { id = Number((await req.json()).id); } catch { return json({ error: 'bad body' }, 400); }
  if (!Number.isInteger(id)) return json({ error: 'bad id' }, 400);

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  // claim the row: only once, and only while it is fresh
  const since = new Date(Date.now() - 15 * 60e3).toISOString();
  const { data: rows, error } = await db.from('activity').update({ emailed_at: new Date().toISOString() })
    .eq('id', id).is('emailed_at', null).gte('created_at', since).select();
  if (error) return json({ error: error.message }, 500);
  const a = rows?.[0];
  if (!a) return json({ skipped: 'not found, old or already emailed' });
  if (a.kind === 'name') return json({ skipped: 'renames are shown in the site only' });

  // repeated saves of one project by one person: one email per half hour
  if (a.kind === 'project') {
    const { count } = await db.from('activity').select('id', { count: 'exact', head: true })
      .eq('kind', 'project').eq('target', a.target).eq('actor_id', a.actor_id).neq('id', a.id)
      .not('emailed_at', 'is', null).gte('created_at', new Date(Date.now() - 30 * 60e3).toISOString());
    if (count) return json({ skipped: 'project saved again within 30 minutes' });
  }

  const key = Deno.env.get('RESEND_API_KEY');
  if (!key) return json({ skipped: 'RESEND_API_KEY is not set' });

  // recipients: approved people with emails on, not the person who made the change; sign-ups go to admins only
  const { data: prefs } = await db.from('notify_prefs').select('user_id').eq('email_on', true);
  const ids = (prefs || []).map(p => p.user_id).filter(u => u !== a.actor_id);
  if (!ids.length) return json({ skipped: 'nobody to email' });
  const roles = a.kind === 'signup' ? ['admin'] : ['member', 'admin'];
  const { data: people } = await db.from('profiles').select('email').in('id', ids).in('role', roles);
  if (!people?.length) return json({ skipped: 'nobody to email' });

  const link = `${SITE}/#${a.link || 'overview'}`;
  const when = new Date(a.created_at).toLocaleString('en-GB', { timeZone: 'Africa/Cairo', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#001e61;max-width:520px">
    <div style="font-weight:700;letter-spacing:.08em;margin-bottom:14px">MARAKEZ <span style="font-weight:400">MARKET SCAN</span></div>
    <p style="font-size:16px;margin:0 0 8px">${esc(a.summary)}.</p>
    <p style="color:#6b7a99;margin:0 0 18px">${esc(when)} (Cairo time)</p>
    <a href="${link}" style="display:inline-block;background:#001e61;color:#fff;padding:9px 16px;border-radius:8px;text-decoration:none;font-weight:700">${a.kind === 'signup' ? 'Review in the Team tab' : 'Open Market Scan'}</a>
    <p style="color:#6b7a99;font-size:12px;margin-top:22px">You get these because email alerts are on for you. Turn them off in the Team tab.</p></div>`;
  const from = Deno.env.get('NOTIFY_FROM') || 'Marakez Market Scan <onboarding@resend.dev>';

  const results = [];
  for (const p of people) {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [p.email], subject: `${SUBJECT[a.kind] || 'Update'}: ${a.summary}`.slice(0, 180), html, text: `${a.summary}.\n${when} (Cairo time)\n${link}` }),
    });
    results.push({ to: p.email, status: r.status, ...(r.ok ? {} : { error: (await r.text()).slice(0, 300) }) });
  }
  console.log(JSON.stringify({ activity: a.id, results }));
  return json({ sent: results });
});
