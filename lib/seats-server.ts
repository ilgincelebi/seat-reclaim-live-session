// Server-only: reads seats from Supabase with the secret key. Never import this from a Client Component.
import "server-only";
import { connection } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { activityStrip } from "./seat-rules.ts";
import type { UiSeat } from "./dashboard.ts";

export type SeatsResult =
  | { ok: true; asOf: string; seats: UiSeat[] }
  | { ok: false; message: string };

const COLUMNS =
  "seat_id,person_name,email,department,vendor,plan,monthly_cost_usd,cost_estimated,active_days_30d,last_active_date,bucket,section,excluded_reason,days_since_nudge,as_of,raw";

export async function loadSeats(): Promise<SeatsResult> {
  // Fresh data on every request, never at build time.
  await connection();

  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) {
    return { ok: false, message: "The app isn't connected to the seat database. Add SUPABASE_URL and SUPABASE_SECRET_KEY to .env.local, then restart." };
  }

  const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await supabase.from("seats").select(COLUMNS).order("seat_id");
  if (error) {
    console.error("loadSeats failed:", error.message);
    return { ok: false, message: "Seat data couldn't be loaded from the database. Check the connection, then reload the page." };
  }
  if (!data.length) {
    return { ok: false, message: "There are no seats in the database yet. Run npm run data:seed to load the sample data." };
  }

  const asOf = String(data[0].as_of);
  const seats: UiSeat[] = data.map((r) => ({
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
    days_since_nudge: r.days_since_nudge,
    // Display only: which of the 30 days had real use. The bucket itself comes from the DB.
    strip: activityStrip(r.raw?.activity, asOf, r.raw?.start_date),
  }));
  return { ok: true, asOf, seats };
}
