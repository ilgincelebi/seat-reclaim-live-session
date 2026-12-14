# Product Note — Seat Reclaim

_Living document. Updated as decisions are made during solution discovery._

## User

**Maya, Head of IT** at a 1,200-person company.
- Senior enough to get the tough questions, not technical enough to read logs, short on time.
- Company bought **1,400 AI licenses** across Claude, OpenAI and Copilot. Some people hold more than one.
- **Renewal is in 3 months.**
- CFO asked her to cut anything that isn't earning its keep.
- Has **~15 minutes a week** for this.

> "I'm paying for 1,400 AI licenses and I'd bet a third of them haven't been touched in a month. Just tell me whose, and what to do about it."

## Jobs to be done

- See the idle seats
- Take action on the idle seats
- Defend the money spent to the CFO
- Make the right decision on seat count at renewal

## Pains & fears

**Pains**
- Can't see which seats are unused
- Vendor login data doesn't mean much — a login isn't real use
- Can't take action on unused seats

**Fears**
- Reclaiming a seat from the wrong person

## Goals

- Decide on seats, reclaim seats
- Save money on unused seats

## Success metrics

- **Leading:** money saved; unused seats reclaimed
- **Lagging (vendor side):** retention and renewal of the vendor account

## Non-goals

- Going into vendor APIs to take action there

---

## Decisions

### 1. Meaning of "unused" — usage buckets
- **Window:** last 30 days
- **Buckets** (by active days in the window):
  - **Unused** — 0 active days
  - **Rarely used** — 1–3 active days
  - **Active** — 4+ active days
- Same threshold for all vendors (no per-vendor tuning).
- **Active day** = a day with at least **one real request**: a prompt sent, or a suggested prompt accepted. Logins alone don't count.

### 2. Excluded seats
- **New joiners** (< 30 days) and **people on leave** are visible but **greyed out, no actions**.

### 3. Actions
- **Nudge** and **Reclaim** are **independent** — Maya can reclaim without nudging first.
- Each row shows **"Nudged X days ago"**.
- Nudged seats move out of the main list into a **separate "Nudged" section** below it, sorted by days since nudge (oldest first).

### 4. Homepage layout (top → bottom) — "Money first"
1. **Headline:** "$X/month in Unused + Rarely used seats"
2. **Bucket counts:** Unused / Rarely used / Active
3. **Action list:** Unused first, then Rarely used
4. **Nudged section**
5. **Excluded** (greyed out)
- Header kept compact so the list starts above the fold.

---

## What I will build (first cut)

- Homepage as above, with 30-day usage buckets across Claude, OpenAI, Copilot
- Nudge and Reclaim actions per seat, with "days since nudge"
- Nudged section and greyed-out Excluded section

## Left out (for now)

- 90-day window / trend arrows
- Per-vendor thresholds
- Team usage medians / team context
- Nudge → wait → auto-resurface ("ready to reclaim") logic
- Vendor API actions (non-goal)

### 5. Seat rows and Reclaim safety
- **People with more than one seat:** one row per seat, with a small "+N other seats" hint on the person.
- **Reclaim** has a confirm step ("Reclaim Claude seat from Amara Okafor? Saves $30/month.") and a ~5-second **Undo**. **Nudge** is instant, with no confirm.
- Active seats aren't listed, only counted in their tile. Tapping a bucket tile filters the action list.
- Action list order: Unused → Rarely used, then highest $/month first, then name A→Z.

## Rule details (confirmed 2026-12-14)

- **30-day window** = today plus the 29 days before it. Activity from 30 days ago is outside.
- **New joiner** = employed fewer than 30 days. Day 30 is no longer a new joiner.
- **On leave + new joiner** → the reason shown is "on leave".
- **Excluded beats Nudged:** a nudged person who goes on leave moves to Excluded.
- **Nudged, then became Active** → leaves the Nudged section and is flagged "active since nudge".
- **Missing cost** → the vendor/plan list price is used and marked as estimated. Missing `on_leave` → treated as not on leave.
- **$ headline** includes nudged seats (they still cost money) but not excluded ones.

### 6. Saved actions and access (Slice C, 2026-12-14)
- **Actions are saved.** Nudge, Reclaim and Undo write to the database and survive a refresh.
- **Reclaimed seats leave the page and every total.** The $ headline drops by that seat's cost.
- **Action log:** every Nudge, Reclaim and Undo is recorded with seat and time. It's the evidence for "we warned them" and for the CFO conversation. There's no screen for it yet.
- **"Nudged X days ago" counts from the real date**, so nudges age day by day. Usage buckets stay as of the data snapshot (14 Dec 2026).
- **Access: public.** Anyone with the link can open the demo and act on it. It's sample data only, and `npm run data:seed` resets it. If strangers keep messing it up, the next step is a nightly reset. Login and roles are still left out.
- **If a save fails,** the screen goes back to how it was and says so plainly.

## Open questions

