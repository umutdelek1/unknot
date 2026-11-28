import { notFound, redirect } from "next/navigation";
import { FixtureScreen } from "@/components/dev/FixtureScreen";
import { fixtureScreen, fixturesEnabled } from "@/lib/dev/fixtures/gate";
import { fixtureSandboxState } from "@/lib/dev/fixtures/simulate";

// Development only: a real screen fed with the simulated demo ledger (lib/dev/fixtures). A production build answers 404.
export default async function FixturePage({
  params,
  searchParams,
}: {
  params: Promise<{ screen: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!fixturesEnabled()) notFound();
  const { screen } = await params;
  const fixture = fixtureScreen(screen);
  if (!fixture) notFound();
  // The audit reads its round from the query string (?cluster=&n=): point it at round 2 of the fixture cluster.
  const query = await searchParams;
  if (fixture.screen === "audit" && !query.round && !query.cluster) {
    const next = new URLSearchParams({ cluster: fixtureSandboxState().cluster, n: "2" });
    if (typeof query.lang === "string") next.set("lang", query.lang);
    redirect(`/dev/fixtures/${screen}?${next}`);
  }
  return <FixtureScreen id={screen} />;
}
