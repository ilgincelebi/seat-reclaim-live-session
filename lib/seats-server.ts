// Server-only: reads and writes seats in Supabase with the secret key. Never import this from a Client Component.
import "server-only";
import { connection } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { activityStrip, daysSinceNudge, evaluateSeat, todayIso, type EvaluatedSeat, type RawSeat } from "./seat-rules.ts";
import { applySeatAction, type SeatAction } from "./seat-actions.ts";
import type { UiSeat } from "./dashboard.ts";

export type SeatsResult =
  | { ok: true; asOf: string; seats: UiSeat[] }
  | { ok: false; message: string };

const COLUMNS =
  "seat_id,person_name,email,department,vendor,plan,monthly_cost_usd,cost_estimated,active_days_30d,last_active_date,bucket,section,excluded_reason,last_nudged_at,as_of,raw";

type SeatRow = {
  seat_id: string;
  person_name: string;
  email: string;
  department: string | null;
  vendor: UiSeat["vendor"];
  plan: string | null;
  monthly_cost_usd: number | string | null;
  cost_estimated: boolean;
  active_days_30d: number;
  last_active_date: string | null;
  bucket: UiSeat["bucket"];
  section: UiSeat["section"];
  excluded_reason: UiSeat["excluded_reason"];
  last_nudged_at: string | null;
  as_of: string;
  raw: RawSeat & { activity?: unknown; start_date?: unknown };
};

function db(): SupabaseClient | null {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

function toUiSeat(r: SeatRow, today: string): UiSeat {
  const asOf = String(r.as_of);
  return {
    seat_id: r.seat_id,
    person_name: r.person_name,
    email: r.email,
    department: r.department,
    vendor: r.vendor,
    plan: r.plan,
    monthly_cost_usd: r.monthly_cost_usd === null ? null : Number(r.monthly_cost_usd),
    cost_estimated: r.cost_estimated,
    active_days_30d: r.active_days_30d,
    last_active_date: r.last_active_date,
    bucket: r.bucket,
    section: r.section,
    excluded_reason: r.excluded_reason,
    // Counted to the real date, so "Nudged today" becomes "Nudged 3 days ago" over time.
    days_since_nudge: daysSinceNudge(r.last_nudged_at, today),
    // Display only: which of the 30 days had real use. The bucket itself comes from the DB.
    strip: activityStrip(r.raw?.activity, asOf, r.raw?.start_date),
  };
}

export async function loadSeats(): Promise<SeatsResult> {
  // Fresh data on every request, never at build time.
  await connection();

  const supabase = db();
  if (!supabase) {
    return { ok: false, message: "The app isn't connected to the seat database. Add SUPABASE_URL and SUPABASE_SECRET_KEY to the environment, then redeploy or restart." };
  }

  const { data, error } = await supabase
    .from("seats")
    .select(COLUMNS)
    .neq("section", "reclaimed")
    .order("seat_id")
    .returns<SeatRow[]>();
  if (error) {
    console.error("loadSeats failed:", error.message);
    return { ok: false, message: "Seat data couldn't be loaded from the database. Check the connection, then reload the page." };
  }
  if (!data.length) {
    return { ok: false, message: "There are no seats to review. Run npm run data:seed to load the sample data." };
  }

  const today = todayIso();
  return { ok: true, asOf: String(data[0].as_of), seats: data.map((r) => toUiSeat(r, today)) };
}

/** The columns an action can change, taken from a freshly evaluated seat. */
function rowUpdate(s: EvaluatedSeat, raw: RawSeat, now: Date) {
  return {
    last_nudged_at: s.last_nudged_at,
    days_since_nudge: s.days_since_nudge,
    active_since_nudge: s.active_since_nudge,
    reclaimed_at: s.reclaimed_at,
    bucket: s.bucket,
    section: s.section,
    excluded_reason: s.excluded_reason,
    raw,
    updated_at: now.toISOString(),
  };
}

export type SaveResult = { ok: true; seat: UiSeat } | { ok: false };

/**
 * Saves one action: re-runs the seat rules on the changed row, writes it, then logs the action.
 * If the log write fails, the seat is put back so the two tables never disagree.
 */
export async function saveSeatAction(seatId: string, action: SeatAction): Promise<SaveResult> {
  const supabase = db();
  if (!supabase) return { ok: false };

  const { data: row, error: readError } = await supabase
    .from("seats")
    .select(COLUMNS)
    .eq("seat_id", seatId)
    .returns<SeatRow[]>()
    .maybeSingle();
  if (readError || !row) {
    console.error(`saveSeatAction(${seatId}, ${action}) read failed:`, readError?.message ?? "no such seat");
    return { ok: false };
  }

  const now = new Date();
  const asOf = String(row.as_of);
  const applied = applySeatAction(row.raw, action, asOf, now);
  if (!applied.ok) {
    console.error(`saveSeatAction(${seatId}, ${action}) refused: seat is in section ${applied.section}`);
    return { ok: false };
  }

  if (!applied.changed) return { ok: true, seat: toUiSeat(row, now.toISOString().slice(0, 10)) };

  const update = rowUpdate(applied.seat, applied.raw, now);
  const { data: saved, error: writeError } = await supabase
    .from("seats")
    .update(update)
    .eq("seat_id", seatId)
    .select(COLUMNS)
    .returns<SeatRow[]>()
    .single();
  if (writeError || !saved) {
    console.error(`saveSeatAction(${seatId}, ${action}) write failed:`, writeError?.message);
    return { ok: false };
  }

  const { error: logError } = await supabase.from("seat_actions").insert({ seat_id: seatId, action });
  if (logError) {
    console.error(`saveSeatAction(${seatId}, ${action}) log failed, restoring seat:`, logError.message);
    const previous = evaluateSeat(row.raw, asOf, now.toISOString().slice(0, 10));
    await supabase.from("seats").update(rowUpdate(previous, row.raw, now)).eq("seat_id", seatId);
    return { ok: false };
  }

  return { ok: true, seat: toUiSeat(saved, now.toISOString().slice(0, 10)) };
}
