# Habit Tracker

## Project
- React 19 + TypeScript + Tailwind v4 + Vite PWA app
- Backend: Supabase (auth + Postgres)
- Deployed to GitHub Pages at https://mculnane.github.io/habit-tracker/
- Repo: https://github.com/mculnane/habit-tracker (public)

## Commands
- `npm run dev` — local dev server
- `npm run build` — production build (outputs to `dist/`)
- `npm run lint` — ESLint
- `npm test` — vitest, runs under TZ=Europe/London so calendar-day tests are deterministic
- npm is at `/usr/local/bin/npm` — prefix Bash calls with `export PATH="/usr/local/bin:$PATH"` if npm is not found

## Architecture
- Uses `HashRouter` (not BrowserRouter) for GitHub Pages compatibility
- Base path: `/habit-tracker/`
- Auth: Supabase OTP code entry (8-digit) with `implicit` flow type — works in standalone PWA context
- Email template customized in Supabase dashboard to include `{{ .Token }}` for OTP code
- `AuthenticatedApp` component ensures data hooks only run after session is confirmed (RLS needs `auth.uid()`)
- Supabase client configured in `src/lib/supabase.ts`
- Env vars: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`
- DoNow sort: `src/lib/deadlinePressure.ts` `getUrgencyScore()` returns `remaining / daysLeft` — higher = more urgent. Tasks you must do today sort first.
- Every-N-days (`custom_days`) tasks are not period-based: they are scheduled from the last completion (or creation). Hidden until N days have passed, score 1 on the due day, +1 per overdue day. `useCompletions` fetches their recent history with a second query, since their `period_key` is just the completion date. Older rows still carry the legacy `YYYY-CDnnn` block keys; nothing reads those any more.
- Manage sort: `src/lib/sortTasks.ts` `getUrgencyWeight()` — static frequency-based (no completion data available)
- Both paths go through `sortByUrgency()` which uses urgencyScore when available, falls back to weight
- Signed-in screens need a session. To see them without signing in, point `VITE_SUPABASE_URL` at a small stand-in server and put a made-up session in `localStorage` under `sb-<first part of its hostname>-auth-token` before the app loads

## Tonight's read
Optional: one thing from Readwise Reader at the top of Do Now each day, turned on per device by pasting a Readwise access token into Manage.
- `src/lib/reader.ts` calls Reader's API straight from the browser, `src/lib/tonight.ts` is the picking rule, and `src/lib/tonightStore.ts` holds the state, which the screens share through `src/hooks/useTonight.ts`
- Token, list and card all sit in `localStorage` under `tonight`, never in Supabase. The token opens the whole Readwise account, and `localStorage` is shared by every site on `mculnane.github.io`, so nothing untrusted should be hosted there
- Buttons act at once, even while Reader is being asked something. So every answer in the store is checked against what's there when it arrives: keep that up when adding to it
- Reader allows 20 lists a minute, hence a page of Later every four seconds, and only what has changed after the first time. Its API can archive an article but can't put one in the Shortlist
- `src/lib/fakeReader.ts` stands in for Reader in the tests. Use invented titles: the repo is public

## Known Issues
- Supabase free tier: 2 auth emails/hour — be careful with testing
- PWA standalone mode opens links in Safari (different context) — magic links won't work, hence OTP
- User data is private (Supabase RLS) despite public repo — source code is visible but data is not
- `npm run lint` should pass cleanly (0 errors, 0 warnings)

## Data
- `user_id` column exists on both tables with `DEFAULT auth.uid()` — backfill complete
- RLS policies scoped to `auth.uid() = user_id` — queries auto-filter by user, no explicit `.eq()` needed in code
- Supabase project ID: `fujsrzbfxtbiiycejaxd`
- **The project is shared — this app does not own it.** The free tier allows two projects across the whole account, so four apps live here: habit-tracker (`tasks`, `completions`), fabian's arena (`fabians_arena_progress`) and the world cup sweepstake (`sweep_*`) all share `public`, and Occupation Road has its own `occupation_road` schema. Consequences: `public` is not yours alone, so prefix or namespace anything new; **never run `supabase db push`** against it, since the CLI would treat the other apps' migrations as remote-only (apply DDL via the Supabase MCP `apply_migration`, prefixed per-app, as the others do); and storage buckets and `storage.objects` policy names are project-global, so both need an app-specific name. A new schema also has to be added by hand to Settings → API → Exposed schemas — no migration can do it, and until it is every anon query returns `PGRST106`.
- Capacity is the thing to watch, and it is not database size — 13 MB against 500 MB. The limits that bite are per-project and **pool across every app and schema here**: 1 GB storage and 5 GB egress a month. Occupation Road is an image-carrying essay site and two more of its kind are planned in this project, so egress is the number to check if anything starts failing. Moving images to Vercel Blob is the cheaper fix before upgrading the plan.
- `sort_order` column exists in `tasks` table but is no longer used — kept to avoid migration
- `tasks.frequency_type` is enforced by a DB CHECK constraint (`tasks_frequency_type_check`) as well as the `FrequencyType` union in `src/lib/types.ts` — adding a frequency type needs a migration that drops and re-adds the constraint (see `habit_tracker_allow_weekdays_frequency`) plus the mirror in `supabase-setup.sql`
