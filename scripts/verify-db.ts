// Reads every row back from Supabase and compares it to data/expected.json (hand-declared intent).
// Run: npm run data:verify
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY;
if (!url || !key) {
  console.error("Missing SUPABASE_URL or SUPABASE_SECRET_KEY in .env.local");
  process.exit(1);
}
const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

type Expected = {
  seat_id: string;
  bucket: string;
  active_days_30d: number;
  section: string;
  excluded_reason: string | null;
  days_since_nudge: number | null;
  monthly_cost_usd: number;
};
const expected: { summary: Record<string, unknown>; seats: Expected[] } = JSON.parse(
  readFileSync("data/expected.json", "utf8"),
);

const { data: rows, error } = await supabase
  .from("seats")
  .select("seat_id,bucket,active_days_30d,section,excluded_reason,days_since_nudge,monthly_cost_usd");
if (error) throw new Error(error.message);

const failures: string[] = [];
if (rows.length !== expected.seats.length) failures.push(`row count ${rows.length} ≠ ${expected.seats.length}`);
const byId = new Map(rows.map((r) => [r.seat_id, r]));
for (const e of expected.seats) {
  const r = byId.get(e.seat_id);
  if (!r) {
    failures.push(`${e.seat_id}: missing in DB`);
    continue;
  }
  for (const k of ["bucket", "active_days_30d", "section", "excluded_reason", "days_since_nudge"] as const) {
    if (r[k] !== e[k]) failures.push(`${e.seat_id}.${k}: db=${r[k]} expected=${e[k]}`);
  }
  if (Number(r.monthly_cost_usd) !== e.monthly_cost_usd)
    failures.push(`${e.seat_id}.monthly_cost_usd: db=${r.monthly_cost_usd} expected=${e.monthly_cost_usd}`);
}

const { data: summary, error: sErr } = await supabase.from("seat_summary").select("*").single();
if (sErr) throw new Error(sErr.message);
for (const [k, v] of Object.entries(expected.summary)) {
  if (String(summary[k]) !== String(v)) failures.push(`summary.${k}: db=${summary[k]} expected=${v}`);
}

if (failures.length) {
  console.error(`FAIL — ${failures.length} mismatch(es):\n` + failures.join("\n"));
  process.exit(1);
}
console.log(`PASS — ${rows.length} rows and summary in Supabase match data/expected.json`);
