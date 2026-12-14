// Seeds Supabase `seats` from data/seats.json, using lib/seat-rules.ts to compute buckets.
// Replaces the table contents so re-running gives the same result.
// Run: npm run data:seed   (reads SUPABASE_URL / SUPABASE_SECRET_KEY from .env.local)
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { evaluateSeat, summarize, type RawSeat } from "../lib/seat-rules.ts";

const AS_OF = "2026-12-14";

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY;
if (!url || !key) {
  console.error("Missing SUPABASE_URL or SUPABASE_SECRET_KEY in .env.local");
  process.exit(1);
}
const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

const raw: RawSeat[] = JSON.parse(readFileSync("data/seats.json", "utf8"));
const rows = raw.map((r) => ({ ...evaluateSeat(r, AS_OF), as_of: AS_OF, raw: r, updated_at: new Date().toISOString() }));

const bad = rows.filter((r) => !r.seat_id || !r.vendor);
if (bad.length) {
  console.error("Refusing to seed: rows without seat_id or vendor:", bad.map((r) => r.seat_id));
  process.exit(1);
}

// Reset the demo: clear the action log first, then the seats (seat_actions references seats).
const { error: logDelError } = await supabase.from("seat_actions").delete().gt("id", 0);
if (logDelError) throw new Error(`action log delete failed: ${logDelError.message}`);

const { error: delError } = await supabase.from("seats").delete().neq("seat_id", "");
if (delError) throw new Error(`delete failed: ${delError.message}`);

const { error: insError } = await supabase.from("seats").insert(rows);
if (insError) throw new Error(`insert failed: ${insError.message}`);

const { data: dbSummary, error: sumError } = await supabase.from("seat_summary").select("*").single();
if (sumError) throw new Error(`summary failed: ${sumError.message}`);

console.log("Seeded", rows.length, "seats. Action log cleared.");
console.log("Local rule summary:", summarize(rows, AS_OF));
console.log("Supabase summary:  ", dbSummary);
