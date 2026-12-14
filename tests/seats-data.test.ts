// Runs the rule over the 50-seat sample and checks it against hand-declared expectations
// (data/expected.json) plus the Slice A coverage minimums from spec.md. Run: npm test
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { evaluateSeat, summarize, type RawSeat } from "../lib/seat-rules.ts";

const AS_OF = "2026-12-14";
const raw: RawSeat[] = JSON.parse(readFileSync("data/seats.json", "utf8"));
const expected: {
  summary: Record<string, number | string>;
  seats: {
    seat_id: string;
    bucket: string;
    active_days_30d: number;
    section: string;
    excluded_reason: string | null;
    days_since_nudge: number | null;
    monthly_cost_usd: number;
    cases: string[];
  }[];
} = JSON.parse(readFileSync("data/expected.json", "utf8"));

const evaluated = raw.map((r) => evaluateSeat(r, AS_OF));
const byId = new Map(evaluated.map((s) => [s.seat_id, s]));
const casesCount = (name: string) => expected.seats.filter((e) => e.cases.includes(name)).length;

describe("dataset shape", () => {
  test("exactly 50 rows", () => assert.equal(raw.length, 50));
  test("seat_ids are unique", () => assert.equal(new Set(raw.map((r) => r.seat_id)).size, 50));
  test("expected.json covers every seat", () => assert.equal(expected.seats.length, 50));
  test("all emails use example.com", () => {
    for (const r of raw) assert.match(String(r.email).trim().toLowerCase(), /@example\.com$/);
  });
  test("reference date is fixed", () => assert.equal(expected.summary.as_of, AS_OF));
});

describe("each seat matches its declared expectation", () => {
  for (const e of expected.seats) {
    test(`${e.seat_id} → ${e.section}/${e.bucket} (${e.cases.join(", ") || "plain"})`, () => {
      const s = byId.get(e.seat_id);
      assert.ok(s, "seat evaluated");
      assert.equal(s.bucket, e.bucket, "bucket");
      assert.equal(s.active_days_30d, e.active_days_30d, "active days");
      assert.equal(s.section, e.section, "section");
      assert.equal(s.excluded_reason, e.excluded_reason, "excluded reason");
      assert.equal(s.days_since_nudge, e.days_since_nudge, "days since nudge");
      assert.equal(s.monthly_cost_usd, e.monthly_cost_usd, "cost");
      assert.notEqual(s.vendor, null, "vendor normalized");
    });
  }
});

describe("summary matches expectation", () => {
  const s = summarize(evaluated, AS_OF);
  for (const key of ["total_seats", "unused", "rarely_used", "active", "excluded", "nudged", "reclaimable_monthly_usd"] as const) {
    test(key, () => assert.equal(s[key], expected.summary[key]));
  }
});

describe("spec 'Must cover' minimums", () => {
  const live = evaluated.filter((s) => s.section !== "excluded");
  const min = (label: string, actual: number, n: number) =>
    test(`${label} ≥ ${n} (has ${actual})`, () => assert.ok(actual >= n));

  min("Unused", live.filter((s) => s.bucket === "unused").length, 12);
  min("Rarely used", live.filter((s) => s.bucket === "rarely_used").length, 10);
  min("Active", live.filter((s) => s.bucket === "active").length, 12);
  min("Login-only → Unused", casesCount("login_only"), 4);
  min("New joiners", evaluated.filter((s) => s.excluded_reason === "new_joiner").length, 3);
  min("On leave", evaluated.filter((s) => s.excluded_reason === "on_leave").length, 3);
  min("Nudged", evaluated.filter((s) => s.days_since_nudge !== null).length, 5);
  min("Stale (only >30d activity)", casesCount("stale_activity_older_than_30d"), 2);
  min("Accepted-suggestions only", casesCount("accepted_suggestions_only"), 2);

  test("a new joiner who is also Unused", () =>
    assert.ok(evaluated.some((s) => s.excluded_reason === "new_joiner" && s.bucket === "unused")));
  test("an on-leave person who is also Unused", () =>
    assert.ok(evaluated.some((s) => s.excluded_reason === "on_leave" && s.bucket === "unused")));
  test("nudge ages include ~1, 7, 14 and 25+ days", () => {
    const ages = evaluated.map((s) => s.days_since_nudge).filter((d): d is number => d !== null);
    assert.ok(ages.includes(1) && ages.includes(7) && ages.includes(14) && ages.some((d) => d >= 25));
  });
  test("someone active again after being nudged", () => assert.ok(evaluated.some((s) => s.active_since_nudge)));
  test("≥ 4 people hold more than one seat; one holds all 3 vendors, with mixed buckets", () => {
    const people = new Map<string, typeof evaluated>();
    for (const s of evaluated) people.set(s.email, [...(people.get(s.email) ?? []), s]);
    const multi = [...people.values()].filter((p) => p.length > 1);
    assert.ok(multi.length >= 4, `multi-seat people: ${multi.length}`);
    assert.ok(multi.some((p) => new Set(p.map((s) => s.vendor)).size === 3));
    for (const p of multi) assert.ok(new Set(p.map((s) => s.bucket)).size > 1, `${p[0].email} has mixed usage`);
  });
});

describe("spec 'Messy on purpose' cases are present and handled", () => {
  const issueCount = (issue: string) => evaluated.filter((s) => s.data_issues.includes(issue)).length;
  const has = (label: string, n: number) => test(`${label} (found ${n})`, () => assert.ok(n >= 1));

  test("vendor casing/spelling flagged on exactly the 4 messy rows", () =>
    assert.deepEqual(
      evaluated.filter((s) => s.data_issues.includes("vendor_name_not_canonical")).map((s) => s.seat_id),
      ["S010", "S011", "S013", "S034"],
    ));
  has("email casing/whitespace", issueCount("email_not_canonical"));
  has("on_leave missing", issueCount("on_leave_missing"));
  has("on_leave null or empty string", raw.filter((r) => r.on_leave === null || r.on_leave === "").length);
  has("cost as text", issueCount("cost_as_text"));
  has("cost missing", issueCount("missing_or_unreadable_cost"));
  has("duplicate activity day", issueCount("duplicate_activity_day"));
  has("activity in the future", issueCount("activity_in_future"));
  has("activity before start date", issueCount("activity_before_start_date"));
  has("name with extra spaces", issueCount("name_whitespace"));
  has("non-ASCII name", raw.filter((r) => /[^\x00-\x7F]/.test(String(r.person_name))).length);
  has("missing department", issueCount("missing_department"));
  test("clean rows carry no data issues (flags aren't noise)", () => {
    const clean = expected.seats.filter((e) => e.cases.length === 0).map((e) => byId.get(e.seat_id)!);
    assert.ok(clean.length >= 5);
    for (const s of clean) assert.deepEqual(s.data_issues, [], s.seat_id);
  });
  test("no seat ends up with an unknown vendor", () => assert.equal(issueCount("unknown_vendor"), 0));
});
