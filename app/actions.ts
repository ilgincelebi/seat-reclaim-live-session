"use server";

// Server Actions for the homepage. They run on the server only; the Supabase key never reaches the browser.
// Access is protected by Vercel Authentication (Deployment Protection) on the deployed site.
import { isSeatAction } from "@/lib/seat-actions.ts";
import { saveSeatAction, type SaveResult } from "@/lib/seats-server.ts";

const SEAT_ID = /^[A-Za-z0-9_-]{1,40}$/;

export async function saveAction(seatId: unknown, action: unknown): Promise<SaveResult> {
  // Inputs come from the browser: never trust them.
  if (typeof seatId !== "string" || !SEAT_ID.test(seatId) || !isSeatAction(action)) return { ok: false };
  try {
    return await saveSeatAction(seatId, action);
  } catch (e) {
    console.error("saveAction failed:", e instanceof Error ? e.message : e);
    return { ok: false };
  }
}
