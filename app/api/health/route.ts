import { connection } from "next/server";
import { createClient } from "@supabase/supabase-js";

// Server-only health check: writes a row to preflight_check and returns the latest row.
export async function GET() {
  // Opt into request-time rendering so the insert never runs at build time.
  await connection();

  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) {
    return Response.json(
      { ok: false, error: "Missing SUPABASE_URL or SUPABASE_SECRET_KEY" },
      { status: 500 },
    );
  }

  const supabase = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { error: insertError } = await supabase
    .from("preflight_check")
    .insert({ note: `health check ${new Date().toISOString()}` });
  if (insertError) {
    return Response.json({ ok: false, error: insertError.message }, { status: 500 });
  }

  const { data, error } = await supabase
    .from("preflight_check")
    .select("id, note, created_at")
    .order("created_at", { ascending: false })
    .limit(1)
    .single();
  if (error) {
    return Response.json({ ok: false, error: error.message }, { status: 500 });
  }

  return Response.json({ ok: true, latest: data });
}
