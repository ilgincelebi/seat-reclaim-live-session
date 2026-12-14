// Unit tests for each rule in lib/seat-rules.ts. Run: npm test
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  bucketFor,
  countActiveDays,
  evaluateSeat,
  normalizeVendor,
  normalizeEmail,
  normalizeName,
  normalizeOnLeave,
  parseCost,
  toDayNumber,
  summarize,
  daysSinceNudge,
  todayIso,
  type RawSeat,
} from "../lib/seat-rules.ts";

const AS_OF = "2026-12-14";
const asOfDay = toDayNumber(AS_OF)!;
const ago = (n: number) => new Date((asOfDay - n) * 86_400_000).toISOString().slice(0, 10);
const prompt = (n: number, prompts = 1, accepted = 0, logins = 1) => ({
  date: ago(n),
  prompts,
  accepted_suggestions: accepted,
  logins,
});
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
const seat = (over: Partial<RawSeat>) => evaluateSeat({ ...base, ...over }, AS_OF);

describe("bucketFor: thresholds", () => {
  test("0 → unused", () => assert.equal(bucketFor(0), "unused"));
  test("1 → rarely_used", () => assert.equal(bucketFor(1), "rarely_used"));
  test("3 → rarely_used (upper edge)", () => assert.equal(bucketFor(3), "rarely_used"));
  test("4 → active (lower edge)", () => assert.equal(bucketFor(4), "active"));
  test("30 → active", () => assert.equal(bucketFor(30), "active"));
});

describe("active day definition", () => {
  test("a prompt counts", () => assert.equal(countActiveDays([prompt(1)], asOfDay, null).activeDays, 1));
  test("an accepted suggestion alone counts", () =>
    assert.equal(countActiveDays([prompt(1, 0, 1)], asOfDay, null).activeDays, 1));
  test("logins alone do NOT count", () =>
    assert.equal(countActiveDays([prompt(1, 0, 0, 9)], asOfDay, null).activeDays, 0));
  test("several requests on one day = one active day", () =>
    assert.equal(countActiveDays([prompt(1, 50, 20)], asOfDay, null).activeDays, 1));
  test("duplicate entries for the same day count once and are flagged", () => {
    const r = countActiveDays([prompt(3), prompt(3), prompt(5)], asOfDay, null);
    assert.equal(r.activeDays, 2);
    assert.ok(r.issues.includes("duplicate_activity_day"));
  });
  test("numeric strings for counts are accepted", () =>
    assert.equal(countActiveDays([{ date: ago(2), prompts: "3" }], asOfDay, null).activeDays, 1));
  test("negative / junk counts are treated as 0", () =>
    assert.equal(countActiveDays([{ date: ago(2), prompts: -4, accepted_suggestions: "abc" }], asOfDay, null).activeDays, 0));
});

describe("30-day window", () => {
  test("today counts", () => assert.equal(countActiveDays([prompt(0)], asOfDay, null).activeDays, 1));
  test("29 days ago is inside", () => assert.equal(countActiveDays([prompt(29)], asOfDay, null).activeDays, 1));
  test("30 days ago is outside", () => assert.equal(countActiveDays([prompt(30)], asOfDay, null).activeDays, 0));
  test("old activity still sets last_active_date", () => {
    const r = countActiveDays([prompt(45)], asOfDay, null);
    assert.equal(r.activeDays, 0);
    assert.equal(r.lastActiveDay, asOfDay - 45);
  });
  test("future dates are ignored and flagged", () => {
    const r = countActiveDays([{ date: "2026-12-20", prompts: 3 }], asOfDay, null);
    assert.equal(r.activeDays, 0);
    assert.ok(r.issues.includes("activity_in_future"));
  });
  test("activity before start date is ignored and flagged", () => {
    const r = countActiveDays([prompt(10), prompt(2)], asOfDay, asOfDay - 5);
    assert.equal(r.activeDays, 1);
    assert.ok(r.issues.includes("activity_before_start_date"));
  });
  test("unreadable dates are skipped and flagged", () => {
    const r = countActiveDays([{ date: "12/01/2026", prompts: 1 }, { date: "2026-02-31", prompts: 1 }, { prompts: 1 }], asOfDay, null);
    assert.equal(r.activeDays, 0);
    assert.ok(r.issues.includes("unreadable_activity_date"));
  });
  test("activity that is not a list is flagged, not thrown", () => {
    const r = countActiveDays("oops", asOfDay, null);
    assert.equal(r.activeDays, 0);
    assert.ok(r.issues.includes("activity_not_a_list"));
  });
  test("missing activity = 0 active days", () => assert.equal(countActiveDays(undefined, asOfDay, null).activeDays, 0));
  test("timestamps are read by their date part", () =>
    assert.equal(countActiveDays([{ date: `${ago(1)}T23:59:00Z`, prompts: 1 }], asOfDay, null).activeDays, 1));
});

describe("normalizers (messy input)", () => {
  test("vendor casing/spaces/spelling", () => {
    for (const v of ["Claude", "claude ", "CLAUDE", " anthropic"]) assert.equal(normalizeVendor(v), "claude");
    for (const v of ["OpenAI", "Open AI", "open_ai", "ChatGPT"]) assert.equal(normalizeVendor(v), "openai");
    for (const v of ["copilot", "Copilot", "Microsoft Copilot", "M365 Copilot"]) assert.equal(normalizeVendor(v), "copilot");
  });
  test("unknown vendor → null", () => {
    assert.equal(normalizeVendor("Gemini"), null);
    assert.equal(normalizeVendor(undefined), null);
  });
  test("email trim + lowercase", () => assert.equal(normalizeEmail(" Amara.Okafor@EXAMPLE.com "), "amara.okafor@example.com"));
  test("name trims and collapses spaces, keeps accents", () => {
    assert.equal(normalizeName("  Daniel   Kim "), "Daniel Kim");
    assert.equal(normalizeName("Zoë Whitfield"), "Zoë Whitfield");
  });
  test("decomposed accents are normalized to the composed form", () =>
    assert.equal(normalizeName("José"), "José"));
  test("on_leave variants", () => {
    assert.equal(normalizeOnLeave(true), true);
    assert.equal(normalizeOnLeave("yes"), true);
    assert.equal(normalizeOnLeave("TRUE"), true);
    assert.equal(normalizeOnLeave(false), false);
    assert.equal(normalizeOnLeave(""), false);
    assert.equal(normalizeOnLeave(null), false);
    assert.equal(normalizeOnLeave(undefined), false);
    assert.equal(normalizeOnLeave("no"), false);
  });
  test("cost variants", () => {
    assert.equal(parseCost(30), 30);
    assert.equal(parseCost("30"), 30);
    assert.equal(parseCost("$60.00"), 60);
    assert.equal(parseCost(""), null);
    assert.equal(parseCost("thirty"), null);
    assert.equal(parseCost(-5), null);
    assert.equal(parseCost(undefined), null);
  });
});

describe("evaluateSeat: cost", () => {
  test("missing cost falls back to list price and is marked estimated", () => {
    const s = seat({ monthly_cost_usd: undefined, vendor: "Claude", plan: "Enterprise" });
    assert.equal(s.monthly_cost_usd, 60);
    assert.equal(s.cost_estimated, true);
    assert.ok(s.data_issues.includes("missing_or_unreadable_cost"));
  });
  test("cost as text is parsed and flagged", () => {
    const s = seat({ monthly_cost_usd: "30" });
    assert.equal(s.monthly_cost_usd, 30);
    assert.equal(s.cost_estimated, false);
    assert.ok(s.data_issues.includes("cost_as_text"));
  });
  test("missing cost with unknown plan stays null (not guessed)", () => {
    const s = seat({ monthly_cost_usd: undefined, plan: "platinum" });
    assert.equal(s.monthly_cost_usd, null);
    assert.equal(s.cost_estimated, false);
  });
});

describe("evaluateSeat: exclusions", () => {
  test("new joiner: started 29 days ago → excluded", () => {
    const s = seat({ start_date: ago(29) });
    assert.equal(s.excluded_reason, "new_joiner");
    assert.equal(s.section, "excluded");
  });
  test("started exactly 30 days ago → NOT a new joiner", () => {
    const s = seat({ start_date: ago(30) });
    assert.equal(s.excluded_reason, null);
    assert.equal(s.section, "action");
  });
  test("on leave → excluded, bucket still computed", () => {
    const s = seat({ on_leave: true, activity: [prompt(1), prompt(2)] });
    assert.equal(s.excluded_reason, "on_leave");
    assert.equal(s.section, "excluded");
    assert.equal(s.bucket, "rarely_used");
  });
  test("on leave AND new joiner → reason is on_leave", () =>
    assert.equal(seat({ on_leave: true, start_date: ago(3) }).excluded_reason, "on_leave"));
  test("missing on_leave → not on leave, flagged", () => {
    const rest: RawSeat = { ...base };
    delete rest.on_leave;
    const s = evaluateSeat(rest, AS_OF);
    assert.equal(s.on_leave, false);
    assert.ok(s.data_issues.includes("on_leave_missing"));
  });
  test("missing start date → not a new joiner, flagged", () => {
    const s = seat({ start_date: null });
    assert.equal(s.excluded_reason, null);
    assert.ok(s.data_issues.includes("missing_start_date"));
  });
});

describe("evaluateSeat: sections and nudges", () => {
  test("unused, not nudged → action", () => assert.equal(seat({}).section, "action"));
  test("rarely used, not nudged → action", () => assert.equal(seat({ activity: [prompt(2)] }).section, "action"));
  test("unused + nudged → nudged, with days since", () => {
    const s = seat({ last_nudged_at: `${ago(7)}T10:00:00Z` });
    assert.equal(s.section, "nudged");
    assert.equal(s.days_since_nudge, 7);
  });
  test("nudged today → 0 days", () => assert.equal(seat({ last_nudged_at: AS_OF }).days_since_nudge, 0));
  test("active + nudged → active section, active_since_nudge true", () => {
    const s = seat({ last_nudged_at: ago(20), activity: [prompt(1), prompt(3), prompt(5), prompt(8)] });
    assert.equal(s.section, "active");
    assert.equal(s.active_since_nudge, true);
  });
  test("activity only before the nudge → active_since_nudge false", () =>
    assert.equal(seat({ last_nudged_at: ago(5), activity: [prompt(10)] }).active_since_nudge, false));
  test("excluded beats nudged", () =>
    assert.equal(seat({ on_leave: true, last_nudged_at: ago(3) }).section, "excluded"));
  test("unreadable nudge date → treated as not nudged", () => {
    const s = seat({ last_nudged_at: "last tuesday" });
    assert.equal(s.section, "action");
    assert.equal(s.days_since_nudge, null);
  });
});

describe("evaluateSeat: reclaimed and real-date nudges (Slice C)", () => {
  test("reclaimed → reclaimed section", () => assert.equal(seat({ reclaimed_at: `${AS_OF}T09:00:00Z` }).section, "reclaimed"));
  test("reclaimed beats nudged", () =>
    assert.equal(seat({ reclaimed_at: AS_OF, last_nudged_at: ago(3) }).section, "reclaimed"));
  test("reclaimed beats active", () =>
    assert.equal(seat({ reclaimed_at: AS_OF, activity: [prompt(1), prompt(2), prompt(3), prompt(4)] }).section, "reclaimed"));
  test("reclaimed beats excluded", () => assert.equal(seat({ reclaimed_at: AS_OF, on_leave: true }).section, "reclaimed"));
  test("days since nudge counts to `today`, buckets stay at asOf", () => {
    const later = new Date((asOfDay + 3) * 86_400_000).toISOString().slice(0, 10);
    const s = evaluateSeat({ ...base, last_nudged_at: AS_OF, activity: [prompt(1)] }, AS_OF, later);
    assert.equal(s.days_since_nudge, 3);
    assert.equal(s.bucket, "rarely_used");
    assert.equal(s.active_days_30d, 1);
  });
  test("nudge later than the snapshot date → 0 days, never negative", () => {
    const later = new Date((asOfDay + 2) * 86_400_000).toISOString().slice(0, 10);
    assert.equal(evaluateSeat({ ...base, last_nudged_at: later }, AS_OF, later).days_since_nudge, 0);
  });
  test("invalid today throws", () => assert.throws(() => evaluateSeat(base, AS_OF, "nope")));
  test("daysSinceNudge", () => {
    assert.equal(daysSinceNudge(`${ago(4)}T23:00:00Z`, AS_OF), 4);
    assert.equal(daysSinceNudge(null, AS_OF), null);
    assert.equal(daysSinceNudge("garbage", AS_OF), null);
  });
  test("todayIso is UTC YYYY-MM-DD", () => assert.equal(todayIso(new Date("2026-12-14T23:59:00Z")), "2026-12-14"));
});

describe("evaluateSeat: guards", () => {
  test("invalid asOf throws", () => assert.throws(() => evaluateSeat(base, "not-a-date")));
  test("unknown vendor is flagged, not thrown", () =>
    assert.ok(seat({ vendor: "Gemini" }).data_issues.includes("unknown_vendor")));
  test("is pure: same input gives same output", () =>
    assert.deepEqual(seat({ activity: [prompt(1)] }), seat({ activity: [prompt(1)] })));
});

describe("summarize", () => {
  test("excluded seats are not counted in buckets or in $", () => {
    const seats = [
      seat({ seat_id: "a" }), // unused 30
      seat({ seat_id: "b", activity: [prompt(1)], monthly_cost_usd: 60 }), // rarely 60
      seat({ seat_id: "c", activity: [prompt(1), prompt(2), prompt(3), prompt(4)] }), // active
      seat({ seat_id: "d", on_leave: true }), // excluded unused
      seat({ seat_id: "e", last_nudged_at: ago(2) }), // nudged unused 30
    ];
    const s = summarize(seats, AS_OF);
    assert.equal(s.unused, 2);
    assert.equal(s.rarely_used, 1);
    assert.equal(s.active, 1);
    assert.equal(s.excluded, 1);
    assert.equal(s.nudged, 1);
    assert.equal(s.reclaimable_monthly_usd, 120);
  });
  test("reclaimed seats leave every count and the $", () => {
    const s = summarize([seat({ seat_id: "a" }), seat({ seat_id: "r", reclaimed_at: AS_OF, monthly_cost_usd: 60 })], AS_OF);
    assert.equal(s.total_seats, 1);
    assert.equal(s.unused, 1);
    assert.equal(s.reclaimable_monthly_usd, 30);
  });
});
