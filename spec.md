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
| **A** | Sample data: 50 seats, messy on purpose, covering every case | Prompt ready (below) |
| **B** | Local build: complete UI on the sample data | Prompt to be written after A |
| **C** | Deploy, with Nudge/Reclaim actions saved | Prompt to be written after B |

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
_Prompt to be written after Slice A is done._

## Slice C — Deploy, with actions saved
_Prompt to be written after Slice B is done._
