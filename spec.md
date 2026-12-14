# Spec — Seat Reclaim (prototype)

_Source of product decisions: `product_note.md`. This file turns them into a build plan._

## Context

Maya, Head of IT at a 1,200-person company, pays for 1,400 AI seats across Claude, OpenAI and Copilot. Renewal is in 3 months and the CFO wants anything not earning its keep cut. Vendor dashboards show logins, which aren't real use. She has ~15 minutes a week.

The prototype gives her one homepage that shows which seats are worth taking back and lets her nudge or reclaim them.

**Key rules (from `product_note.md`):**
- **Active day** = at least one real request that day (prompt sent or suggested prompt accepted). Logins don't count.
- **Buckets over the last 30 days:** Unused (0 active days) · Rarely used (1–3) · Active (4+). Same for every vendor.
- **Excluded:** new joiners (< 30 days) and people on leave are shown greyed out, with no actions.
- **Actions:** Nudge and Reclaim are independent. Rows show "Nudged X days ago". Nudged seats move to a separate Nudged section, oldest nudge first.
- **Homepage (top → bottom):** $/month headline → bucket counts → action list (Unused, then Rarely used) → Nudged section → Excluded.

**Stack:** Next.js 16 (App Router), React 19, Tailwind 4, Supabase (already wired via `/api/health`).

## Working rules

1. **Mobile-first**, responsive design.
2. **Commit after each decision or change**, but **always ask for approval before committing**.
3. Before every commit, **check `git status`** and confirm `.env.local` and no keys or secrets are staged.
4. Every slice prompt has the same structure: **Context · Task (requirements) · Left out · Done check**.
5. Every slice ends with a report in two parts:
   - **I did:** what was built, and how it meets each done-check item.
   - **You do:** what the user tests, in order.
6. Update `product_note.md` whenever a decision is made.

## Build plan

| Slice | Goal | Status |
|---|---|---|
| **A** | Sample data: 50 seats, messy on purpose, covering every case | Built |
| **B** | Local build: complete UI on the sample data | Built |
| **C** | Deploy, with Nudge/Reclaim actions saved | Built and deployed |

---

## Slice A — Sample data

### Context
Slices B and C need realistic data that exercises every rule in this spec. Real vendor data is messy, so the sample should be too. That way the UI gets built to handle the mess rather than a clean happy path. The data is fake, with made-up names.

### Task (requirements)
Create `data/seats.json` (raw, messy) and `data/README.md` (what's in it and why).

**Scope update (user decision, 2026-12-14):** Slice A also includes **the rule** (`lib/seat-rules.ts`) working on the sample data, **a Supabase table** (`public.seats`, plus the `public.seat_summary` view) that the user can inspect, and **thorough tests**. Still no UI.

**Each seat row has:**
- `seat_id`, `person_name`, `email`, `department`
- `vendor` (Claude / OpenAI / Copilot), `plan`, `monthly_cost_usd`
- `start_date` (the employee's start date), `on_leave` (true/false/missing)
- `activity`: list of dates with request counts for the last 30+ days, split into `prompts` and `accepted_suggestions`, plus `logins`
- `last_nudged_at` (nullable), `reclaimed_at` (nullable)

**Fixed reference date** of `2026-12-14` ("today"), so buckets are the same on every run.

**Must cover (at least the counts shown):**
- Unused (0 active days) ≥ 12, Rarely used (1–3) ≥ 10, Active (4+) ≥ 12
- "Login-only" seats: logins but no prompts, so they count as Unused (≥ 4)
- New joiners (start date < 30 days ago) ≥ 3, including one who is also Unused
- On leave ≥ 3, including one who is also Unused
- People holding more than one seat (≥ 4 people, at least one with all 3 vendors), where one seat is used and the other isn't
- Already nudged ≥ 5, with a mix of 1, 7, 14 and 25+ days ago, including one who became active after the nudge
- Activity older than 30 days only (was active, now Unused) ≥ 2
- Accepted suggestions only, with no typed prompts (counts as active) ≥ 2

**Messy on purpose (each at least once, listed in the README):**
- Inconsistent vendor casing or spelling (`copilot`, `Open AI`, `claude `)
- Email casing or whitespace that differs for the same person across seats
- Missing `on_leave` field; `null` vs empty string
- Cost as a string (`"30"`) or missing; different prices per plan
- Duplicate activity entries for the same day
- Activity date in the future, or before the start date
- Name with extra spaces or non-ASCII characters (e.g. `José`, `Zoë`)
- Missing department

**README** shows a table of each case → which `seat_id`s cover it → the expected bucket, so Slice B can be checked against it.

### Left out
- No UI, no API routes (those come in B and C)
- No Nudge/Reclaim write actions (Slice C)
- The raw data stays messy; cleaning happens only inside the rule, and the original is kept in `seats.raw`
- No real vendor data or vendor API integration
- No team data, 90-day trends or per-vendor thresholds

### Done check
- [ ] `data/seats.json` is valid JSON with exactly **50** seat rows
- [ ] Every "Must cover" case meets its minimum count, and the README maps it to seat IDs
- [ ] Every "Messy" case appears at least once, and the README lists where
- [ ] The README gives the expected bucket per seat (Unused / Rarely used / Active / Excluded) and the expected $/month total for Unused + Rarely used
- [ ] All names are invented and there are no real people or real company emails (use `example.com`)
- [ ] `npm test` passes: unit tests for every rule, plus all 50 seats checked against hand-declared expectations
- [ ] `public.seats` in Supabase holds 50 rows, and `npm run data:verify` passes against `data/expected.json`
- [ ] Re-running `npm run data:seed` gives the same result (it's repeatable)
- [ ] `tsc` and `eslint` are clean
- [ ] `git status` shows no `.env*` or key files; commit only after approval

---

## Slice B — Local build, complete UI

_Status: built 2026-12-14. Approved with the one-row-per-seat and Reclaim confirm + Undo defaults._

**Build notes (choices made while building; change them if you disagree):**
- The **Active tile isn't tappable**. Active seats aren't listed, so filtering to them would show an empty list. It's shown greyed, with "Active seats need no action."
- In the Reclaim confirm, **focus starts on "Keep seat"**, the safe choice, so pressing Enter by mistake doesn't reclaim.
- Each row has a **30-day strip**: one cell per day, filled only on days of real use. This shows "a login isn't real use" visually.
- Excluded rows are greyed with a tinted background and grey strip, but their text stays readable (WCAG AA).

### Context
Slice A gave us `public.seats` in Supabase: 50 seats already bucketed by `lib/seat-rules.ts`, plus the `public.seat_summary` view. Slice B builds the one screen Maya uses, running locally on that data. She has ~15 minutes a week and isn't technical, so the page must answer "whose, and what do I do?" at a glance, on her phone as well as her laptop. Nudge and Reclaim work on screen in this slice, but saving them to the database is Slice C.

### Task (requirements)

**Data**
- The homepage is a Server Component that reads `public.seats` from Supabase on the server, using the existing `SUPABASE_URL` / `SUPABASE_SECRET_KEY`. The key never reaches the browser.
- Use the stored `bucket`, `section` and cost values; don't re-derive them in the UI.
- If Supabase is unreachable, show a plain-language error state rather than a crash.

**Homepage, top → bottom (decision 4, "Money first")**
1. **Headline:** "$1,080/month in Unused + Rarely used seats", with the as-of date underneath ("Based on the last 30 days, to 14 Dec 2026").
2. **Bucket counts:** three tappable tiles (Unused 19 · Rarely used 12 · Active 13). Tapping one filters the action list to that bucket; tapping again clears the filter.
3. **Action list:** Unused first, then Rarely used. Within each bucket, highest monthly cost first, then name A→Z.
4. **Nudged section:** a heading with a count, sorted by days since nudge, oldest first. Each row shows "Nudged X days ago".
5. **Excluded section:** greyed out, with the reason ("New joiner" / "On leave") and no action buttons.
- Active seats aren't listed, only counted in the tile.

**Seat row (card on mobile, table-like row on desktop)**
- Person name, department (or "—"), vendor label (Claude / OpenAI / Copilot), plan, $/month ("est." if `cost_estimated`), active days in the last 30, last active date ("Never" if null).
- Buttons: **Nudge** and **Reclaim**, independent of each other (decision 3).

**Actions (on screen only; not saved until Slice C)**
- **Nudge:** the row moves to the Nudged section as "Nudged today". Nudging an already-nudged seat resets it to today.
- **Reclaim:** a confirm step ("Reclaim Claude seat from Amara Okafor? Saves $30/month."), then the row leaves the page and the headline and tiles update. An **Undo** link appears for ~5 seconds.
- A page refresh resets everything to the database state. That's expected in this slice.

**Design**
- **Mobile-first:** designed at 375px wide, then scaled up to tablet and desktop. No horizontal scroll at 375px.
- Tap targets at least 44px. Fully keyboard-usable, with visible focus. Colour isn't the only signal (bucket names are written out). Text contrast meets WCAG AA.
- Calm, plain-language copy with no jargon ("seat", not "license entitlement").
- Tailwind only; no new UI library unless agreed first.

**Code**
- Read the relevant Next.js 16 guides in `node_modules/next/dist/docs/` before writing code.
- Keep any display logic (sorting, the money format, "X days ago") in small pure functions with unit tests next to the existing ones.

**Open decisions for this slice (proposed defaults; confirm or change)**
- People with more than one seat: **one row per seat**, plus a small "+2 other seats" hint on the person.
- Reclaim gets a **confirm step and Undo**, to address the "wrong seat" fear. Nudge has no confirm.

### Left out
- Saving Nudge/Reclaim to Supabase, plus auth and deploy (Slice C)
- Actually sending a nudge (email or Slack), or calling a vendor API (non-goal)
- Search, a vendor filter, CSV export, team views, 90-day trends
- Showing the `data_issues` flags (kept in the data for later)

### Done check
- [ ] `npm run dev` → `localhost:3000` shows the homepage built from Supabase data, top to bottom in the agreed order
- [ ] Headline and tiles match `seat_summary`: $1,080 · 19 / 12 / 13. The Nudged section has 5, Excluded has 6, and the action list has 26 rows
- [ ] The Nudged section is in order S011 (30d) → S009 (14d) → S021 / S027 (7d) → S012 (1d)
- [ ] The 6 excluded seats are greyed out with their reasons and have no buttons
- [ ] Nudge moves a row into Nudged as "today". Reclaim confirms, removes the row, lowers the headline by that seat's cost, and Undo restores it
- [ ] Tapping a tile filters the action list, and tapping again clears it
- [ ] At 375px there's no horizontal scroll and every button can be tapped. It also looks right at 768px and 1280px
- [ ] Keyboard only: you can reach and use every button, with visible focus
- [ ] No secret key in the browser bundle (search the built client JS for the key name and value)
- [ ] `npm test`, `tsc`, `eslint` and `npm run build` all pass
- [ ] `git status` shows no `.env*` or key files; commit and push only after approval

## Slice C — Deploy, with actions saved

_Status: built and deployed 2026-12-14. Approved with Vercel Authentication, real-date nudge ageing, and the `seat_actions` log._

**Build notes**
- **Access changed after build (2026-12-14):** the site is now **public**, with Vercel Authentication off, so anyone with the link can try the demo. The data is fictional sample data. Anyone can nudge or reclaim, so run `npm run data:seed` before a demo. A nightly reset can be added later if needed.
- Undo on a seat whose reclaim never saved is a harmless no-op, so a slow network can't lose a seat.
- If the log write fails, the seat change is reverted, so `seats` and `seat_actions` never disagree.
- Save errors appear in the fixed bottom bar next to Undo, so Maya sees them wherever she has scrolled.
- Nudge age is counted in UTC days.

### Context
Slice B gave Maya a complete homepage, but Nudge and Reclaim are lost on refresh and it only runs on a laptop. Slice C makes her actions stick and puts the page on a URL she can open on her phone. The Vercel project `seat-reclaim-live-session` is already linked, and Supabase already holds the 50 seats. Once it's deployed, a public URL with a working Reclaim button is a real risk, so access must be protected.

### Task (requirements)

**Saving actions**
- Nudge, Reclaim and Undo become **Server Actions** that write to Supabase with the server key. The key never reaches the browser.
- Write to the seat's `last_nudged_at` / `reclaimed_at`, then **re-run `lib/seat-rules.ts`** on the row and store the new `bucket` / `section` / `days_since_nudge`. The rule stays the single source of truth.
- **Reclaimed seats** get a new section, `reclaimed`. They leave the page and the totals, and the `seat_summary` view excludes them.
- **Action log:** a new `seat_actions` table (seat, action, timestamp) records every Nudge, Reclaim and Undo. It's the evidence behind "we warned them," and the basis for the CFO conversation later.
- **Optimistic UI:** the screen updates immediately. If the save fails, the change is rolled back and a plain message says what happened ("Couldn't save the reclaim for Amara Okafor. Check your connection and try again.").
- **Undo** within 5 seconds clears `reclaimed_at` and logs an `undo` action.
- **Days since nudge** is counted from the real current date when the page loads, so "Nudged today" becomes "Nudged 3 days ago" over time. Usage buckets stay as of the data snapshot (14 Dec 2026), because the sample data doesn't change.

**Protecting access**
- Turn on **Vercel Deployment Protection (Vercel Authentication)**, so only signed-in members of your Vercel team can open the deployed URL. No login code is needed in the app.

**Deploy**
- Set `SUPABASE_URL` and `SUPABASE_SECRET_KEY` as Vercel environment variables (Production and Preview).
- Deploy `main` to Vercel production.
- `npm run data:seed` still resets the demo to the original 50 seats, including clearing the action log.

### Left out
- In-app login, roles, or multiple admins (Vercel protection covers the prototype)
- Actually sending nudges (email or Slack), or calling vendor APIs (non-goal)
- A screen for the action log, or a CFO report (data is captured; UI later)
- Live vendor data, scheduled refreshes, or moving the data date forward
- A custom domain

### Done check
- [ ] Nudge → refresh → the seat is still in Nudged as "Nudged today", and `seats` plus `seat_actions` in Supabase show it
- [ ] Reclaim → refresh → the seat is gone, the headline is lower, `seat_summary` matches, and `seat_actions` has the reclaim
- [ ] Undo → refresh → the seat is back and the log shows `undo`
- [ ] A forced save failure rolls the screen back and shows a plain error
- [ ] Unit tests cover the new `reclaimed` rule and the action logic; `npm test`, `tsc`, `eslint` and `npm run build` all pass
- [ ] Deployed: the production URL loads on a phone, and the numbers match Supabase
- [x] Changed by decision: the production URL is **public** and opens in a signed-out private window
- [ ] No secret in the browser bundle or the repo; `npm run data:seed` resets the demo
- [ ] `git status` is clean of `.env*`; commit and push only after approval
