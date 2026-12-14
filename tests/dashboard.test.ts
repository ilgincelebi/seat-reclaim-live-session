// Tests for homepage display logic (lib/dashboard.ts) and the activity strip.
// Includes an end-to-end check: raw sample data → rule → view, matching the Slice B done check.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  buildView,
  compareAction,
  formatDate,
  formatUsd,
  nudge,
  nudgedLabel,
  otherSeatsLabel,
  reclaim,
  reclaimPrompt,
  undoReclaim,
  activeDaysLabel,
  type UiSeat,
} from "../lib/dashboard.ts";
import { activityStrip, evaluateSeat, type RawSeat } from "../lib/seat-rules.ts";

const AS_OF = "2026-12-14";

const mk = (o: Partial<UiSeat>): UiSeat => ({
  seat_id: "X",
  person_name: "Pat Doe",
  email: "pat@example.com",
  department: "Ops",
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
  ...o,
});

// The full sample, mapped the same way the server does it.
const raw: RawSeat[] = JSON.parse(readFileSync("data/seats.json", "utf8"));
const sample: UiSeat[] = raw.map((r) => {
  const e = evaluateSeat(r, AS_OF);
  return {
    seat_id: e.seat_id,
    person_name: e.person_name,
    email: e.email,
    department: e.department,
    vendor: e.vendor!,
    plan: e.plan,
    monthly_cost_usd: e.monthly_cost_usd,
    cost_estimated: e.cost_estimated,
    active_days_30d: e.active_days_30d,
    last_active_date: e.last_active_date,
    bucket: e.bucket,
    section: e.section,
    excluded_reason: e.excluded_reason,
    days_since_nudge: e.days_since_nudge,
    strip: activityStrip(r.activity, AS_OF, r.start_date),
  };
});

describe("formatting", () => {
  test("usd", () => {
    assert.equal(formatUsd(1080), "$1,080");
    assert.equal(formatUsd(30), "$30");
    assert.equal(formatUsd(29.5), "$29.50");
    assert.equal(formatUsd(0), "$0");
  });
  test("date", () => {
    assert.equal(formatDate("2026-12-14"), "14 Dec 2026");
    assert.equal(formatDate("2026-01-05T10:00:00Z"), "5 Jan 2026");
    assert.equal(formatDate(null), "Never");
    assert.equal(formatDate("garbage"), "Unknown");
  });
  test("nudged label", () => {
    assert.equal(nudgedLabel(0), "Nudged today");
    assert.equal(nudgedLabel(1), "Nudged 1 day ago");
    assert.equal(nudgedLabel(14), "Nudged 14 days ago");
    assert.equal(nudgedLabel(null), "");
  });
  test("active days label", () => {
    assert.equal(activeDaysLabel(1), "1 day of real use");
    assert.equal(activeDaysLabel(0), "0 days of real use");
  });
  test("other seats label", () => {
    assert.equal(otherSeatsLabel(undefined), "");
    assert.equal(otherSeatsLabel(["openai"]), "Also has OpenAI");
    assert.equal(otherSeatsLabel(["openai", "copilot"]), "Also has OpenAI and Copilot");
  });
  test("reclaim prompt", () => {
    assert.equal(
      reclaimPrompt(mk({ person_name: "Amara Okafor", vendor: "claude", monthly_cost_usd: 30 })),
      "Reclaim Claude seat from Amara Okafor? Saves $30/month.",
    );
    assert.equal(reclaimPrompt(mk({ monthly_cost_usd: null })), "Reclaim Claude seat from Pat Doe?");
  });
});

describe("sorting", () => {
  test("unused before rarely used, then $ high→low, then name", () => {
    const list = [
      mk({ seat_id: "a", bucket: "rarely_used", monthly_cost_usd: 60, person_name: "Zed" }),
      mk({ seat_id: "b", bucket: "unused", monthly_cost_usd: 30, person_name: "Bea" }),
      mk({ seat_id: "c", bucket: "unused", monthly_cost_usd: 60, person_name: "Cal" }),
      mk({ seat_id: "d", bucket: "unused", monthly_cost_usd: 30, person_name: "Abe" }),
    ].sort(compareAction);
    assert.deepEqual(list.map((s) => s.seat_id), ["c", "d", "b", "a"]);
  });
  test("missing cost sorts as $0, last within its bucket", () => {
    const list = [mk({ seat_id: "n", monthly_cost_usd: null }), mk({ seat_id: "y", monthly_cost_usd: 30 })].sort(compareAction);
    assert.deepEqual(list.map((s) => s.seat_id), ["y", "n"]);
  });
});

describe("view on the full sample (Slice B done check numbers)", () => {
  const v = buildView(sample, null);
  test("headline $1,080", () => assert.equal(formatUsd(v.reclaimableUsd), "$1,080"));
  test("tiles 19 / 12 / 13", () => assert.deepEqual(v.counts, { unused: 19, rarely_used: 12, active: 13 }));
  test("action list has 26 rows, no active/nudged/excluded", () => {
    assert.equal(v.action.length, 26);
    assert.ok(v.action.every((s) => s.section === "action" && s.bucket !== "active"));
  });
  test("action list: all Unused before any Rarely used", () => {
    const firstRare = v.action.findIndex((s) => s.bucket === "rarely_used");
    assert.ok(firstRare > 0);
    assert.ok(v.action.slice(firstRare).every((s) => s.bucket === "rarely_used"));
  });
  test("nudged order S011 → S009 → S021/S027 → S012", () => {
    const ids = v.nudged.map((s) => s.seat_id);
    assert.equal(ids.length, 5);
    assert.equal(ids[0], "S011");
    assert.equal(ids[1], "S009");
    assert.deepEqual(new Set(ids.slice(2, 4)), new Set(["S021", "S027"]));
    assert.equal(ids[4], "S012");
  });
  test("6 excluded", () => assert.equal(v.excluded.length, 6));
  test("multi-seat hint: Amara's OpenAI seat knows about her Claude and Copilot seats", () =>
    assert.equal(otherSeatsLabel(v.otherSeats.get("S002")), "Also has Claude and Copilot"));
  test("single-seat people have no hint", () => assert.equal(v.otherSeats.get("S035"), undefined));
  test("filter Unused → only unused rows", () => {
    const f = buildView(sample, "unused");
    assert.ok(f.action.length > 0 && f.action.every((s) => s.bucket === "unused"));
    assert.equal(f.reclaimableUsd, v.reclaimableUsd, "filter doesn't change the headline");
  });
  test("filter Rarely used → only rarely used rows", () =>
    assert.ok(buildView(sample, "rarely_used").action.every((s) => s.bucket === "rarely_used")));
});

describe("activity strip", () => {
  test("30 cells, filled count = active days, for every sample seat", () => {
    for (const s of sample) {
      assert.equal(s.strip.length, 30, s.seat_id);
      assert.equal(s.strip.filter(Boolean).length, s.active_days_30d, s.seat_id);
    }
  });
  test("today is the last cell", () => {
    const strip = activityStrip([{ date: AS_OF, prompts: 1 }], AS_OF, null);
    assert.equal(strip[29], true);
    assert.equal(strip.filter(Boolean).length, 1);
  });
  test("login-only seat has an empty strip", () => {
    const s = sample.find((x) => x.seat_id === "S005")!;
    assert.equal(s.strip.filter(Boolean).length, 0);
  });
});

describe("actions", () => {
  test("nudge moves an action seat to Nudged today", () => {
    const after = nudge(sample, "S002");
    const s = after.find((x) => x.seat_id === "S002")!;
    assert.equal(s.section, "nudged");
    assert.equal(s.days_since_nudge, 0);
    const v = buildView(after, null);
    assert.equal(v.action.length, 25);
    assert.equal(v.nudged.length, 6);
    assert.equal(v.nudged.at(-1)!.seat_id, "S002", "newest nudge goes last");
    assert.equal(v.reclaimableUsd, 1080, "nudging doesn't change the money");
  });
  test("re-nudging resets to today", () => {
    const s = nudge(sample, "S011").find((x) => x.seat_id === "S011")!;
    assert.equal(s.days_since_nudge, 0);
  });
  test("nudge on an excluded seat does nothing", () =>
    assert.deepEqual(nudge(sample, "S047"), sample));
  test("does not mutate input", () => {
    const before = JSON.stringify(sample);
    nudge(sample, "S002");
    reclaim(sample, "S002");
    assert.equal(JSON.stringify(sample), before);
  });
  test("reclaim removes the seat and lowers the headline by its cost", () => {
    const { seats, removed } = reclaim(sample, "S007"); // Claude enterprise $60, unused
    assert.equal(removed?.seat.seat_id, "S007");
    const v = buildView(seats, null);
    assert.equal(v.reclaimableUsd, 1020);
    assert.equal(v.counts.unused, 18);
    assert.equal(v.action.length, 25);
  });
  test("reclaim from Nudged works too", () => {
    const { seats } = reclaim(sample, "S011");
    assert.equal(buildView(seats, null).nudged.length, 4);
  });
  test("reclaim an excluded seat is refused", () => {
    const r = reclaim(sample, "S047");
    assert.equal(r.removed, null);
    assert.equal(r.seats, sample);
  });
  test("reclaim unknown id is a no-op", () => assert.equal(reclaim(sample, "NOPE").removed, null));
  test("undo puts it back exactly", () => {
    const { seats, removed } = reclaim(sample, "S007");
    assert.deepEqual(undoReclaim(seats, removed!), sample);
  });
  test("undo twice doesn't duplicate", () => {
    const { seats, removed } = reclaim(sample, "S007");
    const once = undoReclaim(seats, removed!);
    assert.equal(undoReclaim(once, removed!).length, 50);
  });
  test("reclaiming a multi-seat holder's seat updates the hint on their other seats", () => {
    const { seats } = reclaim(sample, "S002");
    assert.equal(otherSeatsLabel(buildView(seats, null).otherSeats.get("S001")), "Also has Copilot");
  });
});
