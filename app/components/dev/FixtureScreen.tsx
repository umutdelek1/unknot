"use client";

// Development-only (app/dev/fixtures). Installs the fixture before React reads storage (this module loads before the
// tree hydrates), renders the real screen and plays the fixture's scripted steps. When every step is done and the
// screen is ready, <html data-fixture="ready"> tells the screenshot script (scripts/design-screenshots.mjs) to shoot.

import { Suspense, useEffect, useRef } from "react";
import { useT } from "@/components/LanguageProvider";
import { AuditScreen } from "@/components/audit/AuditScreen";
import { ClusterScreen } from "@/components/sandbox/ClusterScreen";
import { RoundScreen } from "@/components/sandbox/RoundScreen";
import { LoadingLedger } from "@/components/ui";
import { fixtureScreen, type FixtureStep } from "@/lib/dev/fixtures/gate";
import { installFixture } from "@/lib/dev/fixtures/install";
import type { MessageKey } from "@/lib/i18n";

const FIXTURE_PREFIX = "/dev/fixtures/";
if (typeof window !== "undefined" && location.pathname.startsWith(FIXTURE_PREFIX)) {
  installFixture(decodeURIComponent(location.pathname.slice(FIXTURE_PREFIX.length)));
}

const STEP_TIMEOUT_MS = 20_000;

async function waitFor<T>(find: () => T | null, timeout = STEP_TIMEOUT_MS): Promise<T> {
  const until = performance.now() + timeout;
  for (;;) {
    const found = find();
    if (found) return found;
    if (performance.now() > until) throw new Error("fixture step timed out");
    await new Promise((r) => setTimeout(r, 100));
  }
}

// A Button keeps its loading label ("Signing…") in the DOM, hidden, after its own label: match the start.
const enabledButton = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("main button")].find((b) => b.textContent?.trim().startsWith(label) && !b.disabled) ?? null;

export function FixtureScreen({ id }: { id: string }) {
  const t = useT();
  // The language is read from storage after the first render: the steps look labels up with the current one.
  const tRef = useRef(t);
  tRef.current = t;
  const fixture = fixtureScreen(id);

  useEffect(() => {
    if (!fixture) return;
    let live = true;
    const root = document.documentElement;
    root.dataset.fixture = "running";
    const run = async (step: FixtureStep) => {
      if ("button" in step) {
        (await waitFor(() => enabledButton(tRef.current(step.button as MessageKey)))).click();
        if (step.wait) await waitFor(() => document.querySelector(step.wait!));
      } else if ("text" in step) {
        const text = tRef.current(step.text as MessageKey);
        await waitFor(() => (document.body.textContent?.includes(text) ? true : null));
      } else if ("click" in step) {
        const el = await waitFor(() => {
          const e = document.querySelector<HTMLElement>(step.click);
          return e && !(e as HTMLButtonElement).disabled ? e : null;
        });
        el.click();
        if (step.wait) await waitFor(() => document.querySelector(step.wait!));
      } else {
        const el = await waitFor(() => document.querySelector<HTMLInputElement>(step.on));
        el.focus();
        for (let i = 0; i < step.times; i++) {
          // A range input moves on the arrow keys natively; React listens to the input event that follows.
          const next = Math.min(Number(el.max || 100), Number(el.value) + (step.key === "ArrowLeft" ? -1 : 1) * Number(el.step || 1));
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, String(next));
          el.dispatchEvent(new Event("input", { bubbles: true }));
        }
      }
    };
    (async () => {
      try {
        await waitFor(() => document.querySelector(fixture.ready));
        for (const step of fixture.steps ?? []) {
          if (!live) return;
          await run(step);
        }
        if (live) root.dataset.fixture = "ready";
      } catch (e) {
        if (live) root.dataset.fixture = `failed: ${e instanceof Error ? e.message : String(e)}`;
      }
    })();
    return () => {
      live = false;
    };
    // The steps run once per fixture (labels are looked up through tRef with the language of the moment).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  if (!fixture) return null;
  if (fixture.screen === "round") return <RoundScreen />;
  if (fixture.screen === "audit") {
    return (
      <Suspense fallback={<main className="mx-auto max-w-audit px-6 pt-10"><LoadingLedger rows={9} /></main>}>
        <AuditScreen />
      </Suspense>
    );
  }
  return <ClusterScreen />;
}
