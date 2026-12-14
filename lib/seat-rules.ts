// Seat Reclaim rules — the single source of truth for buckets, exclusions and sections.
// Pure functions: no I/O, no clock. Pass `asOf` explicitly so results are reproducible.
//
// Rules (see product_note.md):
// - Active day: a day with >= 1 real request (prompt sent OR suggested prompt accepted). Logins don't count.
// - Window: the last 30 days including asOf, i.e. [asOf - 29d, asOf].
// - Bucket: unused (0 active days), rarely_used (1–3), active (4+).
// - Excluded: new joiner (employed < 30 days) or on leave. Visible, but no actions.
// - Section: excluded > active > nudged > action.

export type Vendor = "claude" | "openai" | "copilot";
export type Bucket = "unused" | "rarely_used" | "active";
export type Section = "action" | "nudged" | "active" | "excluded" | "reclaimed";
export type ExcludedReason = "new_joiner" | "on_leave" | null;

export const WINDOW_DAYS = 30;
export const RARELY_USED_MAX_DAYS = 3; // 1..3 active days = rarely used
export const NEW_JOINER_DAYS = 30;

// How each vendor is written when the data is clean (and how the UI shows it).
export const VENDOR_LABELS: Record<Vendor, string> = { claude: "Claude", openai: "OpenAI", copilot: "Copilot" };

// Default monthly list price used when a seat's cost is missing or unreadable.
export const DEFAULT_PRICES: Record<Vendor, Record<string, number>> = {
  claude: { team: 30, enterprise: 60 },
  openai: { team: 30, enterprise: 60 },
  copilot: { m365: 30 },
};

export type RawActivity = {
  date?: unknown;
  prompts?: unknown;
  accepted_suggestions?: unknown;
  logins?: unknown;
};

export type RawSeat = {
  seat_id?: unknown;
  person_name?: unknown;
  email?: unknown;
  department?: unknown;
  vendor?: unknown;
  plan?: unknown;
  monthly_cost_usd?: unknown;
  start_date?: unknown;
  on_leave?: unknown;
  activity?: unknown;
  last_nudged_at?: unknown;
  reclaimed_at?: unknown;
};

export type EvaluatedSeat = {
  seat_id: string;
  person_name: string;
  email: string;
  department: string | null;
  vendor: Vendor | null;
  plan: string | null;
  monthly_cost_usd: number | null;
  cost_estimated: boolean;
  start_date: string | null;
  on_leave: boolean;
  last_nudged_at: string | null;
  days_since_nudge: number | null;
  active_since_nudge: boolean;
  reclaimed_at: string | null;
  active_days_30d: number;
  last_active_date: string | null;
  bucket: Bucket;
  excluded_reason: ExcludedReason;
  section: Section;
  data_issues: string[];
};

// ---------- date helpers (UTC, date-only) ----------

const DAY_MS = 24 * 60 * 60 * 1000;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Parse "YYYY-MM-DD" or a full ISO timestamp to a UTC day number. Returns null if unreadable. */
export function toDayNumber(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const s = value.trim();
  if (!s) return null;
  const datePart = s.slice(0, 10);
  if (!ISO_DATE.test(datePart)) return null;
  const ms = Date.parse(`${datePart}T00:00:00Z`);
  if (Number.isNaN(ms)) return null;
  // Reject rollovers like 2026-02-31
  if (new Date(ms).toISOString().slice(0, 10) !== datePart) return null;
  return Math.floor(ms / DAY_MS);
}

export function dayNumberToIso(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

// ---------- field normalizers ----------

export function normalizeVendor(value: unknown): Vendor | null {
  if (typeof value !== "string") return null;
  const v = value.toLowerCase().replace(/[\s_-]+/g, "");
  if (v === "claude" || v === "anthropic") return "claude";
  if (v === "openai" || v === "chatgpt") return "openai";
  if (v === "copilot" || v === "microsoftcopilot" || v === "m365copilot") return "copilot";
  return null;
}

export function normalizeEmail(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

export function normalizeName(value: unknown): string {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ").normalize("NFC") : "";
}

export function normalizeText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const t = value.trim();
  return t ? t : null;
}

/** true / "true" / "yes" / 1 → true. Missing, null, "" and anything else → false. */
export function normalizeOnLeave(value: unknown): boolean {
  if (value === true || value === 1) return true;
  if (typeof value === "string") return ["true", "yes", "y", "1"].includes(value.trim().toLowerCase());
  return false;
}

/** Number or numeric string ("30", "$30.00") → number. Missing/unreadable/negative → null. */
export function parseCost(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) && value >= 0 ? value : null;
  if (typeof value === "string") {
    const cleaned = value.replace(/[$,\s]/g, "");
    if (!cleaned) return null;
    const n = Number(cleaned);
    return Number.isFinite(n) && n >= 0 ? n : null;
  }
  return null;
}

function toCount(value: unknown): number {
  const n = typeof value === "string" ? Number(value.trim()) : value;
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

// ---------- core rules ----------

export function bucketFor(activeDays: number): Bucket {
  if (activeDays <= 0) return "unused";
  if (activeDays <= RARELY_USED_MAX_DAYS) return "rarely_used";
  return "active";
}

/**
 * Count distinct active days in the 30-day window.
 * Ignores: logins, future dates, dates before start_date, unreadable dates. Duplicate days count once.
 */
export function countActiveDays(
  activity: unknown,
  asOfDay: number,
  startDay: number | null,
): { activeDays: number; activeDayNumbers: number[]; lastActiveDay: number | null; issues: string[] } {
  const issues = new Set<string>();
  if (activity !== undefined && activity !== null && !Array.isArray(activity)) {
    issues.add("activity_not_a_list");
    return { activeDays: 0, activeDayNumbers: [], lastActiveDay: null, issues: [...issues] };
  }
  const rows = (activity as RawActivity[] | null | undefined) ?? [];
  const windowStart = asOfDay - (WINDOW_DAYS - 1);
  const seenDays = new Set<number>();
  const activeDays = new Set<number>();
  let lastActiveDay: number | null = null;

  for (const row of rows) {
    const day = toDayNumber(row?.date);
    if (day === null) {
      issues.add("unreadable_activity_date");
      continue;
    }
    if (seenDays.has(day)) issues.add("duplicate_activity_day");
    seenDays.add(day);
    if (day > asOfDay) {
      issues.add("activity_in_future");
      continue;
    }
    if (startDay !== null && day < startDay) {
      issues.add("activity_before_start_date");
      continue;
    }
    const isReal = toCount(row.prompts) + toCount(row.accepted_suggestions) > 0;
    if (!isReal) continue;
    if (lastActiveDay === null || day > lastActiveDay) lastActiveDay = day;
    if (day >= windowStart) activeDays.add(day);
  }
  return {
    activeDays: activeDays.size,
    activeDayNumbers: [...activeDays].sort((a, b) => a - b),
    lastActiveDay,
    issues: [...issues],
  };
}

/**
 * 30 booleans, oldest day first (index 29 = asOf): true where the day was an active day.
 * Used for the per-seat usage strip in the UI.
 */
export function activityStrip(activity: unknown, asOf: string, startDate: unknown): boolean[] {
  const asOfDay = toDayNumber(asOf);
  if (asOfDay === null) throw new Error(`Invalid asOf date: ${asOf}`);
  const { activeDayNumbers } = countActiveDays(activity, asOfDay, toDayNumber(startDate));
  const active = new Set(activeDayNumbers);
  const windowStart = asOfDay - (WINDOW_DAYS - 1);
  return Array.from({ length: WINDOW_DAYS }, (_, i) => active.has(windowStart + i));
}

/**
 * Usage (buckets, exclusions) is measured as of `asOf`, the data snapshot date.
 * Days since nudge is counted to `today` (the real date), so nudges age even while the snapshot is frozen.
 */
export function evaluateSeat(raw: RawSeat, asOf: string, today: string = asOf): EvaluatedSeat {
  const asOfDay = toDayNumber(asOf);
  if (asOfDay === null) throw new Error(`Invalid asOf date: ${asOf}`);
  const todayDay = toDayNumber(today);
  if (todayDay === null) throw new Error(`Invalid today date: ${today}`);
  const issues: string[] = [];

  const seat_id = normalizeText(raw.seat_id) ?? "";
  if (!seat_id) issues.push("missing_seat_id");

  const vendor = normalizeVendor(raw.vendor);
  if (!vendor) issues.push("unknown_vendor");
  else if (raw.vendor !== VENDOR_LABELS[vendor]) issues.push("vendor_name_not_canonical");

  const rawEmail = typeof raw.email === "string" ? raw.email : "";
  const email = normalizeEmail(raw.email);
  if (!email) issues.push("missing_email");
  else if (rawEmail !== email) issues.push("email_not_canonical");

  const person_name = normalizeName(raw.person_name);
  if (!person_name) issues.push("missing_name");
  else if (raw.person_name !== person_name) issues.push("name_whitespace");

  const department = normalizeText(raw.department);
  if (!department) issues.push("missing_department");

  const plan = normalizeText(raw.plan)?.toLowerCase() ?? null;

  let monthly_cost_usd = parseCost(raw.monthly_cost_usd);
  let cost_estimated = false;
  if (monthly_cost_usd === null) {
    issues.push("missing_or_unreadable_cost");
    const fallback = vendor && plan ? DEFAULT_PRICES[vendor]?.[plan] : undefined;
    if (fallback !== undefined) {
      monthly_cost_usd = fallback;
      cost_estimated = true;
    }
  } else if (typeof raw.monthly_cost_usd === "string") {
    issues.push("cost_as_text");
  }

  if (!("on_leave" in raw) || raw.on_leave === undefined) issues.push("on_leave_missing");
  else if (typeof raw.on_leave !== "boolean") issues.push("on_leave_not_boolean");
  const on_leave = normalizeOnLeave(raw.on_leave);

  const startDay = toDayNumber(raw.start_date);
  if (startDay === null) issues.push("missing_start_date");

  const { activeDays, lastActiveDay, issues: activityIssues } = countActiveDays(
    raw.activity,
    asOfDay,
    startDay,
  );
  issues.push(...activityIssues);
  const bucket = bucketFor(activeDays);

  const nudgeDay = toDayNumber(raw.last_nudged_at);
  const days_since_nudge = nudgeDay === null ? null : Math.max(0, todayDay - nudgeDay);
  const active_since_nudge = nudgeDay !== null && lastActiveDay !== null && lastActiveDay > nudgeDay;

  const reclaimDay = toDayNumber(raw.reclaimed_at);

  // on_leave wins over new_joiner when both are true (more specific reason to hold off).
  let excluded_reason: ExcludedReason = null;
  if (on_leave) excluded_reason = "on_leave";
  else if (startDay !== null && asOfDay - startDay < NEW_JOINER_DAYS) excluded_reason = "new_joiner";

  // Reclaimed wins over everything: the seat is gone, so it leaves every list and total.
  let section: Section;
  if (reclaimDay !== null) section = "reclaimed";
  else if (excluded_reason) section = "excluded";
  else if (bucket === "active") section = "active";
  else if (nudgeDay !== null) section = "nudged";
  else section = "action";

  return {
    seat_id,
    person_name,
    email,
    department,
    vendor,
    plan,
    monthly_cost_usd,
    cost_estimated,
    start_date: startDay === null ? null : dayNumberToIso(startDay),
    on_leave,
    last_nudged_at: nudgeDay === null ? null : dayNumberToIso(nudgeDay),
    days_since_nudge,
    active_since_nudge,
    reclaimed_at: reclaimDay === null ? null : dayNumberToIso(reclaimDay),
    active_days_30d: activeDays,
    last_active_date: lastActiveDay === null ? null : dayNumberToIso(lastActiveDay),
    bucket,
    excluded_reason,
    section,
    data_issues: issues,
  };
}

export type Summary = {
  as_of: string;
  total_seats: number;
  unused: number;
  rarely_used: number;
  active: number;
  excluded: number;
  nudged: number;
  reclaimable_monthly_usd: number; // Unused + Rarely used, not excluded (includes nudged)
  seats_with_estimated_cost: number;
};

export function summarize(allSeats: EvaluatedSeat[], asOf: string): Summary {
  const seats = allSeats.filter((s) => s.section !== "reclaimed"); // reclaimed seats leave the totals
  const live = seats.filter((s) => s.section !== "excluded");
  const reclaimable = live.filter((s) => s.bucket !== "active");
  return {
    as_of: asOf,
    total_seats: seats.length,
    unused: live.filter((s) => s.bucket === "unused").length,
    rarely_used: live.filter((s) => s.bucket === "rarely_used").length,
    active: live.filter((s) => s.bucket === "active").length,
    excluded: seats.length - live.length,
    nudged: live.filter((s) => s.section === "nudged").length,
    reclaimable_monthly_usd: reclaimable.reduce((sum, s) => sum + (s.monthly_cost_usd ?? 0), 0),
    seats_with_estimated_cost: reclaimable.filter((s) => s.cost_estimated).length,
  };
}

/** Whole days from a nudge date to today (0 = today). Null when never nudged or unreadable. */
export function daysSinceNudge(lastNudgedAt: unknown, today: string): number | null {
  const n = toDayNumber(lastNudgedAt);
  const t = toDayNumber(today);
  if (n === null || t === null) return null;
  return Math.max(0, t - n);
}

/** Today's date as YYYY-MM-DD in UTC. */
export function todayIso(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}
