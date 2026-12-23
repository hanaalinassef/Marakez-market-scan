# Marakez Market Scan on Supabase

Live at **https://marakez-market-scan.vercel.app** (Vercel project `marakez-market-scan`).
A static site: `marakez-market-scan.html` + `css/` + `js/`. No build step. The market data lives in the private Supabase Storage bucket `market-data` (members read, admins upload), not in the page.

Deploy by pushing to `main` on GitHub (Vercel builds every push). Don't deploy with `npx vercel deploy --prod` from a local folder: the next push would replace it. Pull before editing (`vercel.json` serves the dashboard at `/`; `.vercelignore` keeps the original copy, setup files and tokens out).
ES modules don't run from `file://`, so open it through a web server, e.g. `python -m http.server`.

## Files
| File | What it does |
|---|---|
| `js/app.js` | Entry: data bundle → sign-in gate → dashboard |
| `js/config.js` | Supabase URL and publishable key (**fill in the key**) |
| `js/supabase.js` | Supabase client from the jsDelivr CDN |
| `js/auth.js` | Sign-in / sign-up / email link, roles, pending-approval screen |
| `js/store.js` | Projects and team in Postgres, Realtime channel |
| `js/bundle.js` | Serves `data/…` and `pricing/…` requests from the private `market-data` bucket |
| `js/util.js`, `state.js`, `components.js` | Helpers, app state + data loading, shared UI/chart builders |
| `js/overview.js`, `pricing.js`, `benchmark.js`, `raw.js`, `projects.js`, `trends.js` | One module per tab |
| `js/main.js` | Tab routing and boot |
| `pricing-template.html` | The Pricing dashboard itself (charts, filters, exports). The Pricing tab joins it with the data line (`const D=…`) of the stored page, so editing this file and deploying updates every district and snapshot at once; uploads build new pages on it too. If it can't be loaded, the stored page is shown as is |
| `supabase/migrations/…_marakez_init.sql` | Tables, RLS, triggers, admin rule, Realtime |
| `marakez-market-scan.original.html` | Untouched copy of the page before this change; still contains all data and has no sign-in: never deploy or share it |
| `supabase/migrations/…_market_data_bucket.sql` | Private storage bucket and its policies |

## Setup
1. Restore/open the Supabase project and run the migration (SQL editor, or `supabase db push`).
2. Put the project's publishable (or anon) key in `js/config.js`.
3. Supabase → Authentication → URL Configuration: set **Site URL** to the deployed page URL and add it (and `http://localhost:8000/**` for local testing) to **Redirect URLs**, so confirmation and sign-in links come back to the app.
4. Sign up with `hanaalinassef@gmail.com` and confirm the email: that account becomes **admin** automatically.

## Access model
- New accounts are **pending** and see nothing until an admin sets them to **Member** (Projects tab → Team).
- Members and admins read, create and edit all team projects; only the author or an admin can delete one.
- Admin is granted to `hanaalinassef@gmail.com` only once its email is confirmed; it can't be demoted, and users can't change their own role or email in `profiles` (column grants + RLS).
- Author, editor, timestamps and version are set by a database trigger. Saves check the version so a teammate's newer save is never silently overwritten.
- Realtime: the Projects list, the open project's "someone saved after you" notice, the team list, and approval of a pending account all update live.

## Known limits
- Any approved member can upload a raw sheet on Raw Data. The browser builds the snapshot, trends and Pricing pages (`js/ingest.js`) and saves them to the `market-data` bucket under new, time-stamped paths; the list of snapshots, Pricing pages and the current trends file is kept in the `market_catalog` table, switched only after every file is saved. Keep the tab open until it says Ready.
- A Nawy Radar payment plans sheet can go with a raw sheet (optional, or found in the same workbook). Each unit's plan lengths get the down payment of the closest matching plan (same project, then phase, single or multi family, nearest length, delivery type, Original before Offer before Cash Discount), and every plan a project offers is added to its Pricing pages (payment plans Table view and info card). The sheet is kept in the bank and noted on the snapshot's index entry as `plans`. A plans sheet can also be applied on its own to a snapshot already in the bank (Apply plans): its stored raw sheet(s) are read back and the snapshot and Pricing pages re-built, without saving the raw sheet again. After an upload the page reloads by itself and shows the result.
- Only admins can delete stored files, so files replaced by a member's upload stay in the bucket (harmless; an admin's later upload tidies them).

## Notifications
- Database triggers write every change (sign-ups, access changes, renames, project create/save/delete, new sheets) to `public.activity`; see `supabase/migrations/20261210040000_activity_notifications.sql`.
- The site shows them live in the bell in the header (`js/activity.js`). Each person's "Email me about changes" switch is in the Team tab (`public.notify_prefs`).
- Emails (switched off in the site for now: `EMAIL_ALERTS = false` in `js/config.js`): the database calls the `notify` Edge Function (`supabase/functions/notify`), which sends through Resend. Set `RESEND_API_KEY` in Supabase → Edge Functions → Secrets. With Resend's test sender, emails only reach the address the Resend account was made with; to email teammates, verify a domain in Resend and set `NOTIFY_FROM` (e.g. `Market Scan <alerts@marakez.net>`).
- Sign-ups are emailed to admins only; repeated saves of one project by one person email at most once per 30 minutes; renames show in the bell only.
