// Pure display logic for the homepage: grouping, sorting, formatting and on-screen actions.
// No React, no I/O, so it can be unit-tested (tests/dashboard.test.ts).
// Buckets/sections come from the database (computed by lib/seat-rules.ts); nothing here re-derives them.

export type Bucket = "unused" | "rarely_used" | "active";
export type Section = "action" | "nudged" | "active" | "excluded" | "reclaimed";

export type UiSeat = {
  seat_id: string;
  person_name: string;
  email: string;
  department: string | null;
  vendor: "claude" | "openai" | "copilot";
  plan: string | null;
  monthly_cost_usd: number | null;
  cost_estimated: boolean;
  active_days_30d: number;
  last_active_date: string | null;
  bucket: Bucket;
  section: Section;
  excluded_reason: "new_joiner" | "on_leave" | null;
  days_since_nudge: number | null;
  strip: boolean[]; // 30 days, oldest first
};

export type BucketFilter = "unused" | "rarely_used" | null;

export const VENDOR_LABEL: Record<UiSeat["vendor"], string> = {
  claude: "Claude",
  openai: "OpenAI",
  copilot: "Copilot",
};

export const BUCKET_LABEL: Record<Bucket, string> = {
  unused: "Unused",
  rarely_used: "Rarely used",
  active: "Active",
};

export const EXCLUDED_LABEL = { new_joiner: "New joiner", on_leave: "On leave" } as const;

// ---------- formatting ----------

export function formatUsd(n: number): string {
  const rounded = Math.round(n * 100) / 100;
  const hasCents = rounded % 1 !== 0;
  return `$${rounded.toLocaleString("en-US", {
    minimumFractionDigits: hasCents ? 2 : 0,
    maximumFractionDigits: 2,
  })}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-14" → "14 Dec 2026". Locale- and timezone-independent, so server and browser agree. */
export function formatDate(iso: string | null): string {
  if (!iso) return "Never";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return "Unknown";
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
}

export function nudgedLabel(days: number | null): string {
  if (days === null) return "";
  if (days <= 0) return "Nudged today";
  if (days === 1) return "Nudged 1 day ago";
  return `Nudged ${days} days ago`;
}

export function activeDaysLabel(n: number): string {
  return n === 1 ? "1 day of real use" : `${n} days of real use`;
}

// ---------- sorting ----------

const BUCKET_ORDER: Record<Bucket, number> = { unused: 0, rarely_used: 1, active: 2 };
const byName = (a: UiSeat, b: UiSeat) => a.person_name.localeCompare(b.person_name, "en");

/** Unused → Rarely used, then highest $/month first, then name A→Z, then seat id (stable). */
export function compareAction(a: UiSeat, b: UiSeat): number {
  return (
    BUCKET_ORDER[a.bucket] - BUCKET_ORDER[b.bucket] ||
    (b.monthly_cost_usd ?? 0) - (a.monthly_cost_usd ?? 0) ||
    byName(a, b) ||
    a.seat_id.localeCompare(b.seat_id)
  );
}

/** Oldest nudge first, then name A→Z. */
export function compareNudged(a: UiSeat, b: UiSeat): number {
  return (b.days_since_nudge ?? 0) - (a.days_since_nudge ?? 0) || byName(a, b) || a.seat_id.localeCompare(b.seat_id);
}

// ---------- view model ----------

export type View = {
  reclaimableUsd: number;
  counts: Record<Bucket, number>;
  action: UiSeat[];
  nudged: UiSeat[];
  excluded: UiSeat[];
  otherSeats: Map<string, UiSeat["vendor"][]>; // seat_id → other vendors the same person holds
};

export function buildView(allSeats: UiSeat[], filter: BucketFilter): View {
  const seats = allSeats.filter((s) => s.section !== "reclaimed"); // reclaimed seats leave the page and totals
  const live = seats.filter((s) => s.section !== "excluded");
  const counts: Record<Bucket, number> = { unused: 0, rarely_used: 0, active: 0 };
  for (const s of live) counts[s.bucket] += 1;

  const reclaimableUsd = live
    .filter((s) => s.bucket !== "active")
    .reduce((sum, s) => sum + (s.monthly_cost_usd ?? 0), 0);

  const action = seats
    .filter((s) => s.section === "action" && (filter === null || s.bucket === filter))
    .sort(compareAction);
  const nudged = seats.filter((s) => s.section === "nudged").sort(compareNudged);
  const excluded = seats.filter((s) => s.section === "excluded").sort(byName);

  const byPerson = new Map<string, UiSeat[]>();
  for (const s of seats) byPerson.set(s.email, [...(byPerson.get(s.email) ?? []), s]);
  const otherSeats = new Map<string, UiSeat["vendor"][]>();
  for (const s of seats) {
    const others = (byPerson.get(s.email) ?? []).filter((o) => o.seat_id !== s.seat_id).map((o) => o.vendor);
    if (others.length) otherSeats.set(s.seat_id, others);
  }

  return { reclaimableUsd, counts, action, nudged, excluded, otherSeats };
}

export function otherSeatsLabel(vendors: UiSeat["vendor"][] | undefined): string {
  if (!vendors?.length) return "";
  const names = vendors.map((v) => VENDOR_LABEL[v]);
  return `Also has ${names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`}`;
}

// ---------- on-screen actions (optimistic; saved by app/actions.ts) ----------

/** Puts a seat back as it was (rollback after a failed save), or swaps in the saved version from the server. */
export function replaceSeat(seats: UiSeat[], seat: UiSeat): UiSeat[] {
  return seats.map((s) => (s.seat_id === seat.seat_id ? seat : s));
}

/** Nudge: action or nudged seats move to Nudged as "today". Other sections are left untouched. */
export function nudge(seats: UiSeat[], seatId: string): UiSeat[] {
  return seats.map((s) =>
    s.seat_id === seatId && (s.section === "action" || s.section === "nudged")
      ? { ...s, section: "nudged", days_since_nudge: 0 }
      : s,
  );
}

/** Reclaim: removes the seat. Returns the removed seat and its index so Undo can put it back. */
export function reclaim(
  seats: UiSeat[],
  seatId: string,
): { seats: UiSeat[]; removed: { seat: UiSeat; index: number } | null } {
  const index = seats.findIndex((s) => s.seat_id === seatId);
  if (index === -1) return { seats, removed: null };
  const seat = seats[index];
  if (seat.section === "excluded") return { seats, removed: null }; // excluded seats have no actions
  return { seats: [...seats.slice(0, index), ...seats.slice(index + 1)], removed: { seat, index } };
}

export function undoReclaim(seats: UiSeat[], removed: { seat: UiSeat; index: number }): UiSeat[] {
  if (seats.some((s) => s.seat_id === removed.seat.seat_id)) return seats;
  const i = Math.min(removed.index, seats.length);
  return [...seats.slice(0, i), removed.seat, ...seats.slice(i)];
}

export function reclaimPrompt(seat: UiSeat): string {
  const cost = seat.monthly_cost_usd === null ? "" : ` Saves ${formatUsd(seat.monthly_cost_usd)}/month.`;
  return `Reclaim ${VENDOR_LABEL[seat.vendor]} seat from ${seat.person_name}?${cost}`;
}
