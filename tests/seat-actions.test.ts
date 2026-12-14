// Slice C: saved actions (pure part). The server action calls applySeatAction and writes the result.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { applySeatAction, isSeatAction, saveFailedMessage } from "../lib/seat-actions.ts";
import { evaluateSeat, summarize, type RawSeat } from "../lib/seat-rules.ts";
import { buildView, replaceSeat, type UiSeat } from "../lib/dashboard.ts";

const AS_OF = "2026-12-14";
const NOW = new Date("2026-12-14T10:30:00Z");
const LATER = new Date("2026-12-17T08:00:00Z");

const base: RawSeat = {
  seat_id: "T1",
  person_name: "Test Person",
  email: "test.person@example.com",
  department: "QA",
  vendor: "claude",
  plan: "team",
  monthly_cost_usd: 30,
  start_date: "2024-01-01",
  on_leave: false,
  activity: [],
  last_nudged_at: null,
  reclaimed_at: null,
};

describe("nudge", () => {
  test("action seat → nudged today, timestamp saved", () => {
    const r = applySeatAction(base, "nudge", AS_OF, NOW);
    assert.ok(r.ok && r.changed);
    assert.equal(r.seat.section, "nudged");
    assert.equal(r.seat.days_since_nudge, 0);
    assert.equal(r.raw.last_nudged_at, NOW.toISOString());
  });
  test("nudge again resets the clock", () => {
    const r = applySeatAction({ ...base, last_nudged_at: "2026-11-14" }, "nudge", AS_OF, NOW);
    assert.ok(r.ok);
    assert.equal(r.seat.days_since_nudge, 0);
  });
  test("a nudge made on a later real date still shows as today", () => {
    const r = applySeatAction(base, "nudge", AS_OF, LATER);
    assert.ok(r.ok);
    assert.equal(r.seat.days_since_nudge, 0);
    assert.equal(r.seat.bucket, "unused"); // usage still measured at the snapshot
  });
  test("excluded seat is refused", () => {
    const r = applySeatAction({ ...base, on_leave: true }, "nudge", AS_OF, NOW);
    assert.deepEqual(r, { ok: false, reason: "not_allowed", section: "excluded" });
  });
  test("reclaimed seat is refused", () => {
    const r = applySeatAction({ ...base, reclaimed_at: AS_OF }, "nudge", AS_OF, NOW);
    assert.equal(r.ok, false);
  });
  test("does not mutate the input", () => {
    const input = { ...base };
    applySeatAction(input, "nudge", AS_OF, NOW);
    assert.equal(input.last_nudged_at, null);
  });
});

describe("reclaim", () => {
  test("action seat → reclaimed", () => {
    const r = applySeatAction(base, "reclaim", AS_OF, NOW);
    assert.ok(r.ok && r.changed);
    assert.equal(r.seat.section, "reclaimed");
    assert.equal(r.seat.reclaimed_at, "2026-12-14");
  });
  test("nudged seat can be reclaimed (independent of nudge)", () => {
    const r = applySeatAction({ ...base, last_nudged_at: "2026-12-07" }, "reclaim", AS_OF, NOW);
    assert.ok(r.ok);
    assert.equal(r.seat.section, "reclaimed");
  });
  test("excluded seat is refused", () =>
    assert.equal(applySeatAction({ ...base, start_date: "2026-12-01" }, "reclaim", AS_OF, NOW).ok, false));
  test("active seat is refused", () => {
    const activity = ["2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"].map((date) => ({ date, prompts: 2 }));
    assert.equal(applySeatAction({ ...base, activity }, "reclaim", AS_OF, NOW).ok, false);
  });
  test("already reclaimed is refused (no double reclaim)", () =>
    assert.equal(applySeatAction({ ...base, reclaimed_at: AS_OF }, "reclaim", AS_OF, NOW).ok, false));
});

describe("undo", () => {
  test("reclaimed seat → back where it was, nudge kept", () => {
    const nudged = { ...base, last_nudged_at: "2026-12-07" };
    const reclaimed = applySeatAction(nudged, "reclaim", AS_OF, NOW);
    assert.ok(reclaimed.ok);
    const undone = applySeatAction(reclaimed.raw, "undo", AS_OF, NOW);
    assert.ok(undone.ok && undone.changed);
    assert.equal(undone.raw.reclaimed_at, null);
    assert.equal(undone.seat.section, "nudged");
    assert.equal(undone.seat.days_since_nudge, 7);
  });
  test("undo on a seat that isn't reclaimed is a harmless no-op", () => {
    const r = applySeatAction(base, "undo", AS_OF, NOW);
    assert.ok(r.ok);
    assert.equal(r.changed, false);
    assert.equal(r.seat.section, "action");
  });
});

describe("whole sample: reclaim moves the totals, undo restores them", () => {
  const raw: RawSeat[] = JSON.parse(readFileSync("data/seats.json", "utf8"));
  const before = summarize(raw.map((r) => evaluateSeat(r, AS_OF)), AS_OF);
  const target = raw.find((r) => evaluateSeat(r, AS_OF).section === "action")!;
  const cost = evaluateSeat(target, AS_OF).monthly_cost_usd!;
  const reclaimed = applySeatAction(target, "reclaim", AS_OF, NOW);
  assert.ok(reclaimed.ok);
  const afterRaw = raw.map((r) => (r === target ? reclaimed.raw : r));
  const after = summarize(afterRaw.map((r) => evaluateSeat(r, AS_OF)), AS_OF);

  test("headline drops by the seat's cost", () =>
    assert.equal(after.reclaimable_monthly_usd, before.reclaimable_monthly_usd - cost));
  test("total drops by one", () => assert.equal(after.total_seats, before.total_seats - 1));
  test("undo gives back the original summary", () => {
    const undone = applySeatAction(reclaimed.raw, "undo", AS_OF, NOW);
    assert.ok(undone.ok);
    const restored = summarize(afterRaw.map((r) => (r === reclaimed.raw ? undone.raw : r)).map((r) => evaluateSeat(r, AS_OF)), AS_OF);
    assert.deepEqual(restored, before);
  });
});

describe("client helpers", () => {
  const mk = (over: Partial<UiSeat>): UiSeat => ({
    seat_id: "S1",
    person_name: "A",
    email: "a@x.com",
    department: "D",
    vendor: "claude",
    plan: "team",
    monthly_cost_usd: 30,
    cost_estimated: false,
    active_days_30d: 0,
    last_active_date: null,
    bucket: "unused",
    section: "action",
    excluded_reason: null,
    days_since_nudge: null,
    strip: Array(30).fill(false),
    ...over,
  });
  test("buildView drops reclaimed seats from lists and $", () => {
    const v = buildView([mk({}), mk({ seat_id: "S2", section: "reclaimed", monthly_cost_usd: 60 })], null);
    assert.equal(v.reclaimableUsd, 30);
    assert.equal(v.action.length, 1);
    assert.equal(v.counts.unused, 1);
  });
  test("replaceSeat rolls a seat back to its earlier state", () => {
    const original = mk({});
    const nudged = mk({ section: "nudged", days_since_nudge: 0 });
    assert.deepEqual(replaceSeat([nudged], original), [original]);
  });
  test("isSeatAction rejects anything else", () => {
    assert.ok(isSeatAction("nudge") && isSeatAction("reclaim") && isSeatAction("undo"));
    assert.ok(!isSeatAction("delete") && !isSeatAction(undefined) && !isSeatAction(1));
  });
  test("error messages are plain and say what to do", () => {
    assert.equal(
      saveFailedMessage("reclaim", "Amara Okafor"),
      "Couldn't save the reclaim for Amara Okafor. Check your connection and try again.",
    );
    assert.match(saveFailedMessage("undo", "Amara Okafor"), /still reclaimed/);
  });
});
