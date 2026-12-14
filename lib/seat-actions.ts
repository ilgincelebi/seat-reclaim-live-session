// Pure logic for saved actions (Nudge, Reclaim, Undo). No I/O, so it is unit-tested (tests/seat-actions.test.ts).
// The server action (app/actions.ts) loads the row, calls applySeatAction, then writes the result back.
import { evaluateSeat, type EvaluatedSeat, type RawSeat, type Section } from "./seat-rules.ts";

export type SeatAction = "nudge" | "reclaim" | "undo";

export const SEAT_ACTIONS: readonly SeatAction[] = ["nudge", "reclaim", "undo"];

/** Which sections each action is allowed from. Excluded and Active seats get no actions. */
const ALLOWED_FROM: Record<SeatAction, readonly Section[]> = {
  nudge: ["action", "nudged"],
  reclaim: ["action", "nudged"],
  undo: ["reclaimed"],
};

export type ApplyResult =
  | { ok: true; changed: boolean; raw: RawSeat; seat: EvaluatedSeat }
  | { ok: false; reason: "not_allowed"; section: Section };

/**
 * Applies an action to a seat's raw record and re-runs the seat rules on it.
 * `now` is the real time of the action; `asOf` is the data snapshot date.
 */
export function applySeatAction(raw: RawSeat, action: SeatAction, asOf: string, now: Date): ApplyResult {
  const today = now.toISOString().slice(0, 10);
  const before = evaluateSeat(raw, asOf, today);
  // Undo on a seat that isn't reclaimed (e.g. the reclaim never saved) is a no-op, not an error.
  if (action === "undo" && before.section !== "reclaimed") return { ok: true, changed: false, raw, seat: before };
  if (!ALLOWED_FROM[action].includes(before.section)) {
    return { ok: false, reason: "not_allowed", section: before.section };
  }

  const next: RawSeat = { ...raw };
  if (action === "nudge") next.last_nudged_at = now.toISOString();
  if (action === "reclaim") next.reclaimed_at = now.toISOString();
  if (action === "undo") next.reclaimed_at = null;

  return { ok: true, changed: true, raw: next, seat: evaluateSeat(next, asOf, today) };
}

export function isSeatAction(value: unknown): value is SeatAction {
  return typeof value === "string" && (SEAT_ACTIONS as readonly string[]).includes(value);
}

const ACTION_NOUN: Record<SeatAction, string> = { nudge: "nudge", reclaim: "reclaim", undo: "undo" };

/** Plain error shown when a save fails. Says what happened and what to do. */
export function saveFailedMessage(action: SeatAction, personName: string): string {
  if (action === "undo") {
    return `Couldn't undo the reclaim for ${personName}. The seat is still reclaimed. Check your connection and try again.`;
  }
  return `Couldn't save the ${ACTION_NOUN[action]} for ${personName}. Check your connection and try again.`;
}
