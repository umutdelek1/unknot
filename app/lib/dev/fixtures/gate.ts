// Development-only fixture screens (docs/design/PLAN.md, "G. Acceptance checks"). They feed the real screens with the
// demo data so every state can be rendered and photographed without devnet. A production build answers 404.
// Relative imports only, so node:test can load this file.

export function fixturesEnabled(nodeEnv: string | undefined = process.env.NODE_ENV): boolean {
  return nodeEnv !== "production";
}

/** Which chain state a fixture serves (lib/dev/fixtures/simulate.ts builds them in order). */
export type FixtureStage =
  | "none"
  | "cluster-upload"
  | "cluster"
  | "round1-closed"
  | "round1-settled"
  | "round2-funding"
  | "round2-closed"
  | "round2-settled"
  | "round2-claimed";

/** How the fixture's fake server answers. */
export type FixtureNetwork = "ok" | "hang" | "slow" | "create-fails";

/** A scripted interaction the fixture plays once the screen is ready (dev-only, so screenshots need no clicking). */
export type FixtureStep =
  /** Click the element matching a CSS selector, then wait for `wait` to appear. */
  | { click: string; wait?: string }
  /** Click the button whose text is this English label (translated to the language on screen). */
  | { button: string; wait?: string }
  /** Wait until this English text (translated to the language on screen) is on the page. */
  | { text: string }
  /** Press a key on the element matching `on`, `times` times. */
  | { key: string; on: string; times: number };

export interface FixtureScreen {
  id: string;
  title: string;
  /** What the real route would show. */
  screen: "cluster" | "round" | "audit";
  stage: FixtureStage;
  network: FixtureNetwork;
  steps?: readonly FixtureStep[];
  /** Selector that marks the screen as settled for a screenshot. */
  ready: string;
}

export const FIXTURE_SCREENS: readonly FixtureScreen[] = [
  { id: "welcome", title: "Welcome (no cluster)", screen: "cluster", stage: "none", network: "ok", ready: "[data-testid=welcome]" },
  { id: "cluster-upload", title: "Cluster, last invoice to upload", screen: "cluster", stage: "cluster-upload", network: "ok", ready: "[data-testid=accounts]" },
  { id: "cluster", title: "Cluster, ready to open round 1", screen: "cluster", stage: "cluster", network: "ok", ready: "[data-testid=accounts]" },
  {
    id: "round-1-closing",
    title: "Round 1, Solve then Settle (closing animation)",
    screen: "round",
    stage: "round1-closed",
    network: "ok",
    steps: [{ button: "Solve", wait: "[data-testid=preview]" }, { button: "Settle in one transaction" }],
    ready: "[data-testid=rope-graph]",
  },
  { id: "round-1-settled", title: "Round 1 settled", screen: "round", stage: "round1-settled", network: "ok", ready: "[data-testid=confirmed-settlement]" },
  { id: "round-2-budgets", title: "Round 2, budgets in, funding window open", screen: "round", stage: "round2-funding", network: "ok", ready: "[data-testid=budgets]" },
  {
    id: "round-2-slider",
    title: "Round 2 settled, liquidity slider at 30 %",
    screen: "round",
    stage: "round2-settled",
    network: "ok",
    steps: [{ key: "ArrowRight", on: "[data-testid=slider]", times: 30 }],
    ready: "[data-testid=confirmed-settlement]",
  },
  { id: "round-2-settled", title: "Round 2 settled", screen: "round", stage: "round2-settled", network: "ok", ready: "[data-testid=confirmed-settlement]" },
  {
    id: "fraud-desk",
    title: "Fraud desk after a rejection (BudgetDeficit)",
    screen: "round",
    stage: "round2-closed",
    network: "ok",
    steps: [{ click: "[data-testid=attack-overbudget-button]", wait: "[data-testid=attack-error]" }],
    ready: "[data-testid=fraud-desk]",
  },
  { id: "audit", title: "Audit, every check verified", screen: "audit", stage: "round2-claimed", network: "ok", ready: "[data-testid=audited-seal]" },
  { id: "loading", title: "Loading (the chain does not answer)", screen: "cluster", stage: "cluster", network: "hang", ready: "main" },
  {
    id: "error",
    title: "Error after Create new cluster",
    screen: "cluster",
    stage: "none",
    network: "create-fails",
    steps: [{ click: "[data-testid=welcome] button", wait: "[role=alert]" }],
    ready: "[data-testid=welcome]",
  },
  {
    id: "devnet-slow",
    title: "Devnet slow to answer",
    screen: "cluster",
    stage: "cluster",
    network: "slow",
    steps: [{ text: "Devnet is slow to answer." }],
    ready: "[data-testid=accounts]",
  },
  {
    id: "start-over",
    title: "Start over dialog",
    screen: "cluster",
    stage: "cluster",
    network: "ok",
    steps: [{ click: "[aria-haspopup=dialog]", wait: "dialog[open]" }],
    ready: "[data-testid=accounts]",
  },
];

export function fixtureScreen(id: string): FixtureScreen | null {
  return FIXTURE_SCREENS.find((s) => s.id === id) ?? null;
}
