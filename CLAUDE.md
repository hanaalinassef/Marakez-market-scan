# Marakez Market Scan

Market intelligence dashboard for Marakez: a static site (`marakez-market-scan.html`, `css/`, `js/`) with Supabase handling sign-in, team access, saved projects, activity, and market data storage. See `README-supabase.md` for the backend, access model and setup.

## Deploying

- **Deploy by pushing to `main` on GitHub** (`hanaalinassef/Marakez-market-scan`). Vercel's Git integration builds every push to `main`.
- **Never deploy directly to Vercel** (no `vercel`, `vercel deploy` or `vercel --prod`).
- After pushing, check the commit's **Vercel** status on GitHub (`gh api repos/hanaalinassef/Marakez-market-scan/commits/<sha>/status`). If it isn't `success`, say so. Don't report the change as live until it is.
- `vercel.json` serves `marakez-market-scan.html` at `/`. `.vercelignore` decides what gets deployed: only the app files (`marakez-market-scan.html`, `pricing-template.html`, `css/`, `js/`, `fonts/`, `vercel.json`).

## This repository is public

Anyone can read every file and every past commit. So:

- Never commit market data: raw Nawy Radar sheets (`.xlsx`, `.csv`), snapshot or trends JSON, or any page with data embedded. Market data lives in the Supabase `market-data` bucket and is uploaded through the Raw Data tab.
- Never commit `marakez-market-scan.original.html`, the old single-file page with all data embedded and no sign-in.
- Never commit secrets: `.env*`, `.vercel/`, Supabase service-role keys, `RESEND_API_KEY`. The Supabase URL and publishable key in `js/config.js` are public by design. Row Level Security in `supabase/migrations/` is what protects the data.

## Code layout

- `js/app.js` is the entry point. The order matters: the data bundle shim, then the sign-in gate (`auth.js`), then the dashboard (`main.js`).
- There is one module per tab: `overview.js`, `pricing.js`, `benchmark.js`, `projects.js`, `raw.js`, `trends.js`, `team.js`. Shared state is in `state.js`, UI helpers in `components.js` and `util.js`.
- `pricing-template.html` is the Pricing dashboard (charts, filters, exports), with no data in it. The Pricing tab fills it with the data line of the stored Pricing page, so edits to it go live for every district and snapshot on deploy.
- `fonts/` holds D-DIN (SIL Open Font License, `fonts/OFL-D-DIN.txt`), used by the Pricing page and its exports where DINOT is not installed.
- `js/ingest.js` turns an uploaded raw sheet into the snapshot, trends and Pricing pages, in the browser.
- `js/store.js` and `js/supabase.js` handle data access. `js/activity.js` is the notification bell.
- No build step and no external framework: plain ES modules loaded straight by the browser.

## Database changes

- Schema changes go in a new, time-stamped file in `supabase/migrations/`. Never edit a migration that has already been applied.
- Applying a migration needs access to the Supabase project. Pushing to GitHub doesn't apply it, so say clearly when a change needs one applied.
- Keep the RLS policies intact: pending accounts see nothing, and only admins change roles.

## Working here

- Make changes in a clone of this repository, not in any other copy of the files.
- Test locally before pushing, for example with `python -m http.server` from the repository root, then open `/marakez-market-scan.html`. Sign-in and data come from the live Supabase project.
- Commit to `main` only when the person asks to deploy. One clear commit message per change.
