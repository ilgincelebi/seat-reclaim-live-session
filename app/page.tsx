import { Suspense } from "react";
import { loadSeats } from "@/lib/seats-server.ts";
import { Dashboard } from "./dashboard";

export default function Home() {
  return (
    <main className="mx-auto w-full max-w-[960px] px-4 pb-24 pt-6 sm:px-6 md:pt-10">
      <Suspense fallback={<LoadingState />}>
        <Seats />
      </Suspense>
    </main>
  );
}

async function Seats() {
  const result = await loadSeats();
  if (!result.ok) return <ErrorState message={result.message} />;
  return <Dashboard initialSeats={result.seats} asOf={result.asOf} />;
}

function LoadingState() {
  return (
    <div aria-busy="true" aria-live="polite">
      <p className="sr-only">Loading seats…</p>
      <div className="h-4 w-40 rounded bg-line" />
      <div className="mt-4 h-10 w-3/4 rounded bg-line" />
      <div className="mt-6 grid grid-cols-3 gap-2">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-16 rounded-lg bg-line" />
        ))}
      </div>
      <div className="mt-8 space-y-3">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-28 rounded-lg bg-line/70" />
        ))}
      </div>
    </div>
  );
}

function ErrorState({ message }: { message: string }) {
  return (
    <div role="alert" className="rounded-lg border border-line bg-surface p-5">
      <h1 className="text-lg font-semibold">Seat data isn&apos;t available</h1>
      <p className="mt-2 text-slate">{message}</p>
    </div>
  );
}
