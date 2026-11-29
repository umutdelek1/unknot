import { notFound } from "next/navigation";
import { FIXTURE_SCREENS, fixturesEnabled } from "@/lib/dev/fixtures/gate";

export const metadata = { title: "Fixtures — Unknot" };

// Development only: the list of fixture screens. Plain links, so every fixture loads in a fresh page.
export default function FixturesIndex() {
  if (!fixturesEnabled()) notFound();
  return (
    <main className="mx-auto flex max-w-page flex-col gap-6 px-6 py-12">
      <h1 className="font-serif text-h1">Fixture screens</h1>
      <p className="text-body text-ink-muted">Development only. Each screen reads a simulated demo ledger; nothing is sent to devnet. Add ?lang=tr for Turkish.</p>
      <ul className="flex flex-col gap-2">
        {FIXTURE_SCREENS.map((s) => (
          <li key={s.id}>
            <a className="underline underline-offset-4" href={`/dev/fixtures/${s.id}`}>{s.id}</a>
            <span className="text-small text-ink-muted"> {s.title}</span>
          </li>
        ))}
      </ul>
    </main>
  );
}
