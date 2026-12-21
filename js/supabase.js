// One shared Supabase client, loaded straight from the CDN (no build step).
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from './config.js';

export const configured = !/PASTE_/.test(SUPABASE_PUBLISHABLE_KEY) && /^https:\/\//.test(SUPABASE_URL);

export const sb = createClient(SUPABASE_URL, configured ? SUPABASE_PUBLISHABLE_KEY : 'not-configured', {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    // PKCE puts the sign-in code in ?code=… so it never collides with the #tab routing
    flowType: 'pkce',
  },
});
