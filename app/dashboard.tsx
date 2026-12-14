"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  BUCKET_LABEL,
  EXCLUDED_LABEL,
  VENDOR_LABEL,
  activeDaysLabel,
  buildView,
  formatDate,
  formatUsd,
  nudge,
  nudgedLabel,
  otherSeatsLabel,
  reclaim,
  reclaimPrompt,
  replaceSeat,
  undoReclaim,
  type BucketFilter,
  type UiSeat,
} from "@/lib/dashboard.ts";
import { saveFailedMessage, type SeatAction } from "@/lib/seat-actions.ts";
import { saveAction } from "./actions.ts";

const UNDO_MS = 5000;

type Removed = { seat: UiSeat; index: number };

export function Dashboard({ initialSeats, asOf }: { initialSeats: UiSeat[]; asOf: string }) {
  const [seats, setSeats] = useState(initialSeats);
  const [filter, setFilter] = useState<BucketFilter>(null);
  const [confirming, setConfirming] = useState<UiSeat | null>(null);
  const [undo, setUndo] = useState<Removed | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [error, setError] = useState("");
  const dialogRef = useRef<HTMLDialogElement>(null);

  const view = useMemo(() => buildView(seats, filter), [seats, filter]);

  // Open/close the native modal when a reclaim is being confirmed.
  useEffect(() => {
    const d = dialogRef.current;
    if (!d) return;
    if (confirming && !d.open) d.showModal();
    if (!confirming && d.open) d.close();
  }, [confirming]);

  // Undo window.
  useEffect(() => {
    if (!undo) return;
    const t = setTimeout(() => setUndo(null), UNDO_MS);
    return () => clearTimeout(t);
  }, [undo]);

  /** Saves on the server. The screen has already changed; on failure, `rollback` puts it back. */
  async function save(seat: UiSeat, action: SeatAction, rollback: () => void, onSaved?: (saved: UiSeat) => void) {
    let ok = false;
    try {
      const result = await saveAction(seat.seat_id, action);
      ok = result.ok;
      if (result.ok) onSaved?.(result.seat);
    } catch {
      ok = false; // network down or the server didn't answer
    }
    if (!ok) {
      rollback();
      setError(saveFailedMessage(action, seat.person_name));
    }
  }

  function onNudge(seat: UiSeat) {
    setError("");
    setSeats((s) => nudge(s, seat.seat_id));
    setAnnouncement(`Nudged ${seat.person_name}. Their ${VENDOR_LABEL[seat.vendor]} seat moved to Nudged.`);
    void save(
      seat,
      "nudge",
      () => setSeats((s) => replaceSeat(s, seat)),
      (saved) => setSeats((s) => replaceSeat(s, saved)),
    );
  }

  function onConfirmReclaim() {
    if (!confirming) return;
    const { seats: next, removed } = reclaim(seats, confirming.seat_id);
    setConfirming(null);
    if (!removed) return;
    setError("");
    setSeats(next);
    setUndo(removed);
    setAnnouncement(`Reclaimed ${VENDOR_LABEL[removed.seat.vendor]} seat from ${removed.seat.person_name}.`);
    void save(removed.seat, "reclaim", () => {
      setSeats((s) => undoReclaim(s, removed));
      setUndo((u) => (u?.seat.seat_id === removed.seat.seat_id ? null : u));
    });
  }

  function onUndo() {
    if (!undo) return;
    const restored = undo;
    setError("");
    setSeats((s) => undoReclaim(s, restored));
    setAnnouncement(`Undone. ${restored.seat.person_name}'s seat is back.`);
    setUndo(null);
    void save(restored.seat, "undo", () => setSeats((s) => reclaim(s, restored.seat.seat_id).seats));
  }

  const toggle = (b: Exclude<BucketFilter, null>) => setFilter((f) => (f === b ? null : b));

  return (
    <>
      {/* Headline */}
      <header>
        <p className="text-sm text-slate">Seat review, last 30 days to {formatDate(asOf)}</p>
        <h1 className="mt-2 text-[1.75rem] font-semibold leading-tight tracking-tight sm:text-4xl">
          <span className="text-signal">{formatUsd(view.reclaimableUsd)}</span> a month goes to seats with little
          or no real use.
        </h1>
        <p className="mt-3 max-w-[62ch] text-[0.95rem] leading-relaxed text-slate">
          Real use means a prompt sent or a suggestion accepted on that day. Logins don&apos;t count. New joiners
          and people on leave are left out of the total.
        </p>
      </header>

      {/* Bucket tiles */}
      <section aria-label="Seats by usage" className="mt-6 grid grid-cols-3 gap-2 sm:gap-3">
        <Tile
          label={BUCKET_LABEL.unused}
          hint="0 days"
          count={view.counts.unused}
          pressed={filter === "unused"}
          onClick={() => toggle("unused")}
        />
        <Tile
          label={BUCKET_LABEL.rarely_used}
          hint="1–3 days"
          count={view.counts.rarely_used}
          pressed={filter === "rarely_used"}
          onClick={() => toggle("rarely_used")}
        />
        <div className="flex min-h-[76px] flex-col justify-between rounded-lg border border-line bg-paper px-3 py-2.5">
          <span className="text-sm text-slate">
            {BUCKET_LABEL.active} <span className="whitespace-nowrap">(4+ days)</span>
          </span>
          <span className="text-2xl font-semibold text-slate">{view.counts.active}</span>
        </div>
      </section>
      <p className="mt-2 text-xs text-slate">
        {filter ? (
          <>
            Showing {BUCKET_LABEL[filter].toLowerCase()} seats only.{" "}
            <button type="button" onClick={() => setFilter(null)} className="font-medium text-signal underline underline-offset-2">
              Show all
            </button>
          </>
        ) : (
          "Tap Unused or Rarely used to filter the list. Active seats need no action."
        )}
      </p>

      {/* To review */}
      <Section
        title="To review"
        count={view.action.length}
        note="Unused first, then rarely used. Most expensive first."
      >
        {view.action.length === 0 ? (
          <Empty>
            {filter
              ? `No ${BUCKET_LABEL[filter].toLowerCase()} seats left to review.`
              : "Nothing left to review. Every unused or rarely used seat has been nudged or reclaimed."}
          </Empty>
        ) : (
          view.action.map((s) => (
            <SeatRow
              key={s.seat_id}
              seat={s}
              others={otherSeatsLabel(view.otherSeats.get(s.seat_id))}
              onNudge={() => onNudge(s)}
              onReclaim={() => setConfirming(s)}
            />
          ))
        )}
      </Section>

      {/* Nudged */}
      <Section title="Nudged" count={view.nudged.length} note="Waiting to see if they start using it. Oldest nudge first.">
        {view.nudged.length === 0 ? (
          <Empty>No one has been nudged yet.</Empty>
        ) : (
          view.nudged.map((s) => (
            <SeatRow
              key={s.seat_id}
              seat={s}
              others={otherSeatsLabel(view.otherSeats.get(s.seat_id))}
              onNudge={() => onNudge(s)}
              onReclaim={() => setConfirming(s)}
            />
          ))
        )}
      </Section>

      {/* Excluded */}
      <Section title="Not now" count={view.excluded.length} note="New joiners and people on leave. Shown for reference, no actions.">
        {view.excluded.length === 0 ? (
          <Empty>No new joiners or people on leave.</Empty>
        ) : (
          view.excluded.map((s) => (
            <SeatRow key={s.seat_id} seat={s} others={otherSeatsLabel(view.otherSeats.get(s.seat_id))} />
          ))
        )}
      </Section>

      {/* Reclaim confirm. Focus lands on "Keep seat" first: the safe choice for a destructive action. */}
      <dialog
        ref={dialogRef}
        onClose={() => setConfirming(null)}
        aria-labelledby="reclaim-title"
        className="m-auto w-[calc(100%-2rem)] max-w-md rounded-xl border border-line bg-surface p-0 text-ink shadow-xl"
      >
        {confirming && (
          <div className="p-5">
            <h2 id="reclaim-title" className="text-lg font-semibold leading-snug">
              {reclaimPrompt(confirming)}
            </h2>
            <p className="mt-2 text-sm text-slate">
              {activeDaysLabel(confirming.active_days_30d)} in the last 30 days. Last real use:{" "}
              {formatDate(confirming.last_active_date)}.
            </p>
            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={() => setConfirming(null)}
                className="min-h-11 rounded-lg border border-line px-4 font-medium hover:bg-paper"
              >
                Keep seat
              </button>
              <button
                type="button"
                onClick={onConfirmReclaim}
                className="min-h-11 rounded-lg bg-ink px-4 font-medium text-white hover:bg-ink/90"
              >
                Reclaim seat
              </button>
            </div>
          </div>
        )}
      </dialog>

      {/* Bottom bar: save errors and Undo, always in view wherever Maya has scrolled. */}
      {(undo || error) && (
        <div className="fixed inset-x-0 bottom-0 z-10 flex flex-col gap-2 p-3 sm:bottom-4 sm:left-1/2 sm:right-auto sm:w-[28rem] sm:-translate-x-1/2 sm:p-0">
          {error && (
            <div
              role="alert"
              className="flex items-center justify-between gap-3 rounded-lg border border-[#b42318] bg-[#fef3f2] px-4 py-3 text-[#7a271a] shadow-lg"
            >
              <span className="text-sm">{error}</span>
              <button
                type="button"
                onClick={() => setError("")}
                className="min-h-11 shrink-0 rounded-md px-3 font-semibold underline underline-offset-2 hover:bg-[#b42318]/10"
              >
                Dismiss
              </button>
            </div>
          )}
          {undo && (
            <div className="flex items-center justify-between gap-3 rounded-lg bg-ink px-4 py-3 text-white shadow-lg">
              <span className="text-sm">
                Reclaimed {VENDOR_LABEL[undo.seat.vendor]} seat from {undo.seat.person_name}.
              </span>
              <button
                type="button"
                onClick={onUndo}
                className="min-h-11 shrink-0 rounded-md px-3 font-semibold text-white underline underline-offset-2 hover:bg-white/10"
              >
                Undo
              </button>
            </div>
          )}
        </div>
      )}

      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </>
  );
}

function Tile(props: { label: string; hint: string; count: number; pressed: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={props.pressed}
      onClick={props.onClick}
      className={`flex min-h-[76px] flex-col justify-between rounded-lg border px-3 py-2.5 text-left transition-colors ${
        props.pressed ? "border-signal bg-signal text-white" : "border-line bg-surface hover:border-signal"
      }`}
    >
      <span className={`text-sm ${props.pressed ? "text-white/85" : "text-slate"}`}>
        {props.label} <span className="whitespace-nowrap">({props.hint})</span>
      </span>
      <span className="text-2xl font-semibold">{props.count}</span>
    </button>
  );
}

function Section(props: { title: string; count: number; note: string; children: React.ReactNode }) {
  const id = `section-${props.title.toLowerCase().replace(/\s+/g, "-")}`;
  return (
    <section aria-labelledby={id} className="mt-10">
      <div className="flex items-baseline gap-2 border-b border-line pb-2">
        <h2 id={id} className="text-lg font-semibold">
          {props.title}
        </h2>
        <span className="text-slate">{props.count}</span>
      </div>
      <p className="mt-2 text-sm text-slate">{props.note}</p>
      <ul className="mt-3 divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">{props.children}</ul>
    </section>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <li className="px-4 py-6 text-sm text-slate">{children}</li>;
}

function SeatRow(props: { seat: UiSeat; others: string; onNudge?: () => void; onReclaim?: () => void }) {
  const { seat: s, others } = props;
  const excluded = s.section === "excluded";
  const plan = s.plan ? ` ${s.plan.charAt(0).toUpperCase()}${s.plan.slice(1)}` : "";
  const status = excluded
    ? EXCLUDED_LABEL[s.excluded_reason!]
    : s.section === "nudged"
      ? nudgedLabel(s.days_since_nudge)
      : BUCKET_LABEL[s.bucket];

  return (
    <li className={`px-4 py-4 md:grid md:grid-cols-[minmax(0,1.3fr)_minmax(0,1.2fr)_5.5rem_auto] md:items-center md:gap-5 ${excluded ? "bg-paper text-slate" : ""}`}>
      {/* Who */}
      <div className="flex items-start justify-between gap-3 md:block">
        <div className="min-w-0">
          <p className={`font-semibold ${excluded ? "text-slate" : ""}`}>{s.person_name}</p>
          <p className={`text-sm ${excluded ? "" : "text-slate"}`}>
            {VENDOR_LABEL[s.vendor]}
            {plan}, {s.department ?? "No department"}
          </p>
          {others && <p className={`mt-0.5 text-xs ${excluded ? "" : "text-slate"}`}>{others}</p>}
        </div>
        {/* Cost on mobile */}
        <Cost seat={s} className="md:hidden" />
      </div>

      {/* Usage */}
      <div className="mt-3 md:mt-0">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span
            className={`rounded px-1.5 py-0.5 font-medium ${
              excluded ? "border border-line bg-surface text-slate" : s.section === "nudged" ? "bg-signal/10 text-signal-dark" : "bg-paper text-ink"
            }`}
          >
            {status}
          </span>
          <span className={excluded ? "" : "text-slate"}>
            {activeDaysLabel(s.active_days_30d)}
          </span>
        </div>
        <Strip strip={s.strip} muted={excluded} activeDays={s.active_days_30d} />
        <p className={`mt-1 text-xs ${excluded ? "" : "text-slate"}`}>Last real use: {formatDate(s.last_active_date)}</p>
      </div>

      {/* Cost on desktop */}
      <Cost seat={s} className="hidden text-right md:block" />

      {/* Actions */}
      {!excluded && props.onNudge && props.onReclaim ? (
        <div className="mt-4 grid grid-cols-2 gap-2 md:mt-0 md:flex">
          <button
            type="button"
            onClick={props.onNudge}
            aria-label={`Nudge ${s.person_name} about their ${VENDOR_LABEL[s.vendor]} seat`}
            className="min-h-11 rounded-lg border border-signal px-4 font-medium text-signal hover:bg-signal/5"
          >
            {s.section === "nudged" ? "Nudge again" : "Nudge"}
          </button>
          <button
            type="button"
            onClick={props.onReclaim}
            aria-label={`Reclaim ${VENDOR_LABEL[s.vendor]} seat from ${s.person_name}`}
            className="min-h-11 rounded-lg bg-ink px-4 font-medium text-white hover:bg-ink/90"
          >
            Reclaim
          </button>
        </div>
      ) : (
        <div className="hidden md:block md:w-[12.5rem]" aria-hidden="true" />
      )}
    </li>
  );
}

function Cost({ seat, className }: { seat: UiSeat; className: string }) {
  return (
    <p className={`shrink-0 text-right ${className}`}>
      <span className="font-semibold">{seat.monthly_cost_usd === null ? "—" : formatUsd(seat.monthly_cost_usd)}</span>
      <span className="text-sm text-slate">/mo</span>
      {seat.cost_estimated && <span className="block text-xs text-slate">estimated</span>}
    </p>
  );
}

/** 30 cells, oldest → today. Filled = a day with real use. */
function Strip({ strip, muted, activeDays }: { strip: boolean[]; muted: boolean; activeDays: number }) {
  return (
    <div
      role="img"
      aria-label={`Real use on ${activeDays} of the last 30 days`}
      className="mt-1.5 flex h-4 gap-[2px]"
    >
      {strip.map((on, i) => (
        <span
          key={i}
          className={`flex-1 rounded-[2px] ${on ? (muted ? "bg-muted" : "bg-signal") : "bg-line"} ${i === 29 ? "ring-1 ring-slate/40" : ""}`}
        />
      ))}
    </div>
  );
}
