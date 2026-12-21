// Supabase project settings. Both values are public by design (the browser needs them);
// Row Level Security in supabase/migrations is what protects the data.
// Find them in Supabase → Project Settings → API (or "Connect").
export const SUPABASE_URL = 'https://pkotvxedtnzfaxsiklpy.supabase.co';
export const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_xgH-i8NBDG-AoOR83C6oXA_ThcAfVzR';

// Email alerts: the "notify" Edge Function is deployed but needs RESEND_API_KEY in Supabase (Edge Functions → Secrets).
// Set to true once that key is saved, to show the "Email me about changes" setting again.
export const EMAIL_ALERTS = false;
