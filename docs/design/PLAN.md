# Unknot — redesign implementation plan

For an implementing model to carry out in ONE step, with no design judgment needed. Read `CLAUDE.md` ("Redesign
rules"), `docs/design/DIRECTION.md` (why) and `docs/design/AUDIT.md` (what is wrong) first. Where this plan and
`docs/DESIGN.md` disagree, this plan wins (owner decision: shadows and texture allowed where they add depth). Everything
not mentioned here stays as it is.

Ground rules for the implementer:
- Do not touch `programs/`, `docs/SPEC.md`, `app/app/api/`, `app/lib/sandbox/{chain,tx,round,setup,attacks,api,meta,storage,token,derive,liquidity,invoices,demo,budget-input}.ts`,
  `app/lib/audit/`, `app/lib/notices/`, `packages/`. The rope maths file `app/lib/sandbox/rope.ts` may only get **new**
  exports (section E); existing exports and their behaviour stay, so `app/test/rope.test.ts` keeps passing.
- Keep every `data-testid`, `role`, `aria-*`, `data-*` attribute that exists today. Keep every i18n key; add Turkish for
  every new string in `app/lib/i18n.ts` (the strings to add are listed in each section, with their Turkish).
- No new runtime dependency. Fonts stay Fraunces, IBM Plex Sans, IBM Plex Mono via `next/font/google`.
- Verify with the fixture screens (`/dev/fixtures/<id>`, dev server) and `node app/scripts/design-screenshots.mjs`.

---

## A. Tokens and global system

All in `app/app/globals.css` `@theme` (Tailwind v4). Replace the current colour block, keep the cleared defaults
(`--color-*: initial` etc.), and add the new groups.

### A.1 Colours

```css
--color-desk: #dcd6c8;          /* page background (linen) */
--color-desk-deep: #cfc8b7;     /* masthead band bottom, sheet stack edges */
--color-paper: #f8f5ee;         /* sheets */
--color-paper-raised: #fdfbf6;  /* slips/cards on a sheet, inputs' focus fill */
--color-paper-sunk: #efeae0;    /* inputs, selected rows, disabled buttons */
--color-paper-edge-1: #f1ece1;  /* first stacked sheet under a sheet */
--color-paper-edge-2: #e8e2d4;  /* second stacked sheet */
--color-rule: #ddd5c4;
--color-rule-strong: #b9ae96;
--color-rule-blue: #c9d3dc;     /* ledger row ruling */
--color-margin-red: #c4554a;    /* ledger margin, always used at 45 % opacity */
--color-ink: #1f2633;
--color-ink-muted: #545963;
--color-ink-faint: #7a7c79;
--color-green-ink: #14532d;
--color-green-wash: #e2ece2;
--color-stamp-red: #b42318;
--color-red-wash: #f6e3df;
--color-amber-ink: #8a5a00;
--color-transparent: transparent;
--color-current: currentColor;
```

`html` and `body` background become `var(--color-desk)`. `::selection` stays `paper-sunk` / `ink`.
Contrast (WCAG 2.1, computed): ink on paper 13.9:1, ink on desk 10.5:1, ink-muted on paper 6.5:1, ink-muted on desk
4.9:1, ink-muted on paper-sunk 5.9:1, paper on green-ink 8.4:1, green-ink on desk 6.3:1, stamp-red on paper 6.0:1,
stamp-red on red-wash 5.3:1, amber-ink on paper 5.4:1. `ink-faint` is 3.9:1 on paper and 2.9:1 on desk: use it only
for the "—" placeholder, disabled controls and input placeholders (never for information a reader needs); any helper
text that was `ink-faint` becomes `ink-muted`.

### A.2 Fonts

`app/app/layout.tsx`: keep the three `next/font/google` calls; add `adjustFontFallback: true` explicitly to each and add
`preload: true`. Keep `display: "swap"` (the size-adjusted fallback keeps the swap shift below 0.001; `optional` would
risk a Georgia hero on the first, recorded visit). Add `weight: ["400", "500", "600"]` only where it exists already.

### A.3 Type scale (replace the `--text-*` block)

| Token | Size / line height | Family, weight | Extra |
| --- | --- | --- | --- |
| `figure-hero` | 112 / 104 px | Fraunces 600 | `opsz` 144, `letter-spacing: -0.025em`, lining tabular |
| `figure` | 88 / 88 px | Fraunces 600 | round result figure; `opsz` 144, `-0.02em` |
| `figure-sm` | 54 / 60 px | Fraunces 600 | slider figures (was inline 3.375rem) |
| `title` | 64 / 64 px | Fraunces 500 | welcome headline; `opsz` 144, `-0.02em`, `text-wrap: balance` |
| `h1` | 44 / 48 px | Fraunces 500 | `opsz` 96, `-0.01em`, `text-wrap: balance` |
| `h2` | 30 / 36 px | Fraunces 500 | `opsz` 72 |
| `h3` | 18 / 24 px | Plex Sans 600 | |
| `lead` | 18 / 28 px | Plex Sans 400 | welcome and audit intro paragraphs |
| `body` | 16 / 24 px | Plex Sans 400 | |
| `small` | 14 / 20 px | Plex Sans 400 | |
| `label` | 13 / 18 px | Plex Sans 500 | sentence case, no tracking (replaces uppercase labels, see A.3.1) |
| `colhead` | 11 / 16 px | Plex Sans 600 | uppercase, `letter-spacing: 0.06em` — table column heads ONLY |
| `mono` | 15 / 22 px | Plex Mono 400 | tabular |
| `mono-small` | 13 / 18 px | Plex Mono 400 | tabular |
| `button` | 15 / 20 px | Plex Sans 600 | |

Keep the old token names `display` (= `figure`) as an alias so nothing breaks: `--text-display: 5.5rem; --text-display--line-height: 5.5rem;`.

The euro sign of `figure-hero` and `figure`: wrap the currency symbol in `<span class="figure-currency">` (CSS:
`font-size: 0.55em; vertical-align: 0.62em; margin-right: 0.04em; color: var(--color-ink-muted)`). Do this inside a new
`app/components/ui/Figure.tsx` (`<Figure units={bigint|null} size="hero"|"figure"|"sm" count?: boolean ms?: number />`)
that splits `formatUnits` output on the first `€` (or `−€`); it renders `CountingAmount` for counting figures, keeps
`data-testid`/`data-units` passed through, and prints `—` (EM_DASH) in `ink-faint` at the same box height when null.

#### A.3.1 Uppercase labels → sentence case

Replace `uppercase tracking-[0.08em]` + `text-label` with `text-label` (sentence case, 500) in: AppChrome nav,
Masthead cluster line and seal label, AccountCard rows (already sentence case), LiquiditySlider `dt`s, Welcome note,
AuditScreen input labels, FraudDesk attempt counter, RoundRail times. Use `text-colhead` (uppercase) only for `<th>`
column heads (LedgerTable, DebtTable, SettlementTable, BudgetsTable, SettlementNotices table, AwaitingAcceptance).
The two "Simulation — nothing is written on-chain" / "Preview — nothing is written on-chain" badges keep uppercase
(they are stamps): class `text-colhead`.

### A.4 Spacing, layout, radii

- Spacing base 4 px stays (`--spacing: 0.25rem`). Steps used: 4, 8, 12, 16, 24, 32, 48, 64, 96.
- `--container-page: 75rem` (1200 px) stays; page side padding 24 px (≥ 768), 16 px below.
- Radii: `--radius-input: 3px; --radius-card: 4px; --radius-sheet: 6px; --radius-seal: 50%`. Nothing larger.

### A.5 Shadows (new `--shadow-*` tokens; the `--shadow-*: initial` reset stays above them)

```css
--shadow-sheet: 0 1px 0 rgb(31 38 51 / 0.05), 0 1px 2px rgb(31 38 51 / 0.06), 0 8px 16px -8px rgb(31 38 51 / 0.16), 0 24px 48px -24px rgb(31 38 51 / 0.22);
--shadow-slip: 0 1px 0 rgb(31 38 51 / 0.05), 0 2px 4px -1px rgb(31 38 51 / 0.10), 0 8px 14px -10px rgb(31 38 51 / 0.18);
--shadow-lift: 0 1px 0 rgb(31 38 51 / 0.05), 0 6px 10px -4px rgb(31 38 51 / 0.14), 0 18px 28px -16px rgb(31 38 51 / 0.24);
--shadow-inset: inset 0 1px 2px rgb(31 38 51 / 0.10);
--shadow-primary: inset 0 1px 0 rgb(255 255 255 / 0.12), 0 1px 2px rgb(20 83 45 / 0.25), 0 4px 8px -4px rgb(20 83 45 / 0.35);
--shadow-dialog: 0 2px 4px rgb(31 38 51 / 0.08), 0 32px 64px -24px rgb(31 38 51 / 0.40);
```

Light comes from the top: every shadow has x = 0. Ink (text, ropes, stamps, figures) never gets a shadow.

### A.6 Texture (in `globals.css`, inline SVG data URIs, no files)

- **Desk linen** on `body` (replaces the current body noise):
  `background-color: var(--color-desk); background-image: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='320' height='320'><filter id='f'><feTurbulence type='fractalNoise' baseFrequency='0.012 0.9' numOctaves='3' seed='7' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 0.12  0 0 0 0 0.15  0 0 0 0 0.2  0 0 0 0.9 0'/></filter><rect width='100%' height='100%' filter='url(%23f)' opacity='0.07'/></svg>"), url(<the existing 0.9 noise svg, opacity 0.03>); background-repeat: repeat;`
- **Paper grain** utility `@utility paper-grain`: `background-color: var(--color-paper); background-image: url(<existing noise svg with opacity 0.04>);`
- **Ledger ruling** utility `@utility ledger-ruled`: rows get `border-bottom: 1px solid var(--color-rule-blue)`; the table
  wrapper gets two left margin lines: `background-image: linear-gradient(to right, transparent 30px, rgb(196 85 74 / 0.45) 30px, rgb(196 85 74 / 0.45) 31px, transparent 31px, transparent 33px, rgb(196 85 74 / 0.45) 33px, rgb(196 85 74 / 0.45) 34px, transparent 34px)`
  (a 1 px + 1 px red double margin at x = 30 and 33 px; it is a hard-stop line, not a colour gradient).
- **Ink in paper**: `.stamp, .rope-ink { mix-blend-mode: multiply; }` (add class `stamp` to the Stamp root element).

### A.7 Motion tokens

```css
--ease-ink: cubic-bezier(0.2, 0.7, 0.2, 1);   /* paper, stamps (exists) */
--ease-flow: cubic-bezier(0.65, 0, 0.35, 1);  /* ink flowing along a rope */
--dur-hover: 120ms;  --dur-lift: 180ms;  --dur-stamp: 180ms;  --dur-focus: 240ms;  --dur-knot: 1200ms;
```

Counting figures stay 600 ms (big figure) and 250 ms (slider) — `CountingAmount` defaults are unchanged. Transitions
name their properties (`transition-property: transform, box-shadow`), never `all`. Everything is wrapped in
`@media (prefers-reduced-motion: no-preference)` or checked with `useReducedMotion()`.

---

## B. Layout stability fixes

One fix per `AUDIT.md` item (same numbers). Each must hold at 1440, 1280 and 390 px wide and in Turkish.

1. **Masthead height** — `app/components/ui/Masthead.tsx`: implement C.2 (fixed `h-[72px]` ≥ 1024 / `h-[104px]` below, grid
   `grid-cols-[auto_minmax(0,1fr)_auto]`, no `flex-wrap`, fixed-width slots for clock, toggle and Start over). In
   `app/components/sandbox/AppChrome.tsx` always pass a `demoAction` slot: when there is no cluster pass
   `<span aria-hidden="true" className="inline-block w-[7.5rem]" />`. Target: no shift from the masthead in `report.json`; masthead
   height identical on welcome and cluster.
2. **Seal on its own line** — fixed by 1 (one row ≥ 1024; label `sr-only` < 1280).
3. **Status strips** — `AppChrome.tsx`: move `RpcNotice`, `config-notice` and `relayer-low` into the fixed bottom dock of C.4.
   Target: `devnet-slow` page height equals `cluster` page height.
4. **Conditional lines** — `app/components/sandbox/ClusterScreen.tsx`: the eligibility line is always rendered with
   `min-h-5` (empty = `" "`, keep `data-testid="eligibility"` only when it has text — render
   `<p data-testid={text ? "eligibility" : undefined}>`). The syncing line and the invoice-created line render into
   one shared status slot `min-h-5` inside the hero (left column, under the caption), the syncing text taking
   precedence. `role`/`aria-live`/`data-testid` attributes unchanged.
5. **Hero buttons** — `ClusterScreen.tsx`: the primary slot `div.min-w-[11.5rem]` always rendered; while `view` is null
   it holds a disabled primary `Button` "Open round" (same label, so the width is already right). "Go to round n" and
   "Open round" render in the same slot with `w-full`.
6. **Small screens** — `ClusterScreen.tsx` accounts `grid-cols-1 md:grid-cols-3 xl:grid-cols-5`; hero grid one column
   below `lg` (1024); `RoundScreen.tsx` grid becomes `grid-cols-1 lg:grid-cols-[11rem_minmax(0,1fr)] xl:grid-cols-[11rem_minmax(0,1fr)_22rem]`;
   below `lg` the rail renders as a horizontal list (`flex gap-4 overflow-x-auto`), below `xl` the fraud desk moves under the
   main column (`xl:col-start-3 xl:row-start-1`, otherwise in flow after the main column). `html { overflow-x: clip }`
   is NOT allowed as a fix; every overflow must be removed at its source. Target: `overflowX` = 0 in `report.json`
   for every 390 px shot.
7. **Stamp in "Closes"** — `RoundScreen.tsx` `SettlementTable`: the "Closes" `td` gets `relative pr-[5.75rem]`; the Stamp is
   `absolute right-2 top-1/2 -translate-y-1/2` (C.7). Amounts align on the right edge of the reserved padding in every row.
8. **Tables in their box** — every table wrapper (`LedgerTable`, `DebtTable`, `SettlementTable`, `BudgetsTable`,
   `SettlementNotices`, `AwaitingAcceptance`, audit tables) is `overflow-x-auto` with `overscroll-behavior-x: contain`,
   and the table has a `min-w-[…]` (ledger 56 rem, budgets 40 rem, settlement 40 rem, debt 40.75 rem).
9. **Nav** — C.3 (inset box-shadow underline, sentence case, fixed `h-12`).
10. **DebtTable** — `app/components/sandbox/DebtTable.tsx`: `table-fixed`, `text-mono-small` cells, widths of D.3 (first
    10 rem, members 5 rem, total 5.75 rem); names `truncate` with `title`. Total column fully visible at 1280 and 1440.
11. **Rope graph** — section E (plain SVG, fixed viewBox, `aspect-[720/440]` wrapper; no React Flow, no ResizeObserver).
    Target: no shift whose source is `figure[data-testid=rope-graph]` or its children; no React Flow console warning.
12. **Round figure** — `RoundScreen.tsx`: `<Figure size="figure" …>` with `h-[88px]` box; null prints a full-height `—` in
    `ink-faint`; the caption `p[data-testid=figure-caption]` gets `min-h-12` (two lines reserved) and
    `max-w-[36rem]`; the cluster-debt line follows in a fixed `min-h-5` line.
13. **Round header** — `RoundScreen.tsx`: header = `grid grid-cols-[minmax(0,1fr)_auto] gap-6`; title column fixed
    content (`h1`, status `min-h-12` two lines, audit link); button column `flex justify-end gap-3 min-w-[22rem]`
    (fits Solve 136 px + Settle 212 px + gap at their widest); Solve is always rendered while the round is not settled
    or aborted and is `disabled` (not removed) when `canSolve` is false; the countdown under Settle sits in an
    absolutely positioned line (`absolute right-0 top-full mt-1`) inside a `relative` wrapper so it adds no height.
14. **Audit** — `app/components/audit/AuditScreen.tsx`: evidence rows `grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 items-baseline`
    (text left, link right, never wrapping under); the form's status line (`RPC source…`) always rendered with
    `min-h-5`; the results list region gets `min-h-[24rem]` while the audit runs, showing `LoadingLedger rows={9}` in it.
15. **Loading** — `ClusterScreen.tsx`: while `!view || partial`, render the hero `Sheet` with the same grid and min-height
    (520 px) containing: the "Outstanding" label, an em dash figure in the reserved 104 px box, the "Reading the chain."
    caption, and the graph area as an empty `aspect-[720/440]` box with `LoadingLedger rows={4}` inside it; below it the
    accounts grid with five empty slips of the final height (176 px). Same for `RoundScreen.tsx` (`LoadingLedger` inside a
    Sheet of the result section's size).
16. **Fraud desk** — `app/components/sandbox/FraudDesk.tsx`: each attempt row is `grid grid-cols-[minmax(0,1fr)_auto] gap-x-3`
    with the name column `min-w-[9rem]` and the button `max-w-[12rem]`; the result block below a row opens with the
    grid-rows transition of F (no layout jump in one frame; it still grows, but over 180 ms and only once per attempt);
    the "Round figures unchanged …" sentence lives in a reserved `min-h-10` line under the intro, empty (`" "`)
    until the first result.
17. **Scrollbar** — `app/app/globals.css`: `html { scrollbar-gutter: stable; }`.
18. **Font swap** — no change beyond A.2 (explicit `adjustFontFallback: true`, keep `swap`).
19. **Number widths** — all figures go through `Figure` (tabular lining, fixed box height); slider `dd` captions get
    `min-h-5` and `tabular-nums`.
20. **Turkish wrapping** — fixed slots in 1, 5, 13 and 16 are sized for the wider language (values above). Add to the
    acceptance run (G) the TR shots of `fraud-desk` and `round-2-budgets`: the status sentence ≤ 2 lines, attempt names
    ≤ 3 lines.

---

## C. Shell and primitives

### C.1 New primitive `app/components/ui/Sheet.tsx`

```tsx
export function Sheet({ as = "section", stack = 0, pad = "md", className, children, ...rest })
// classes: "relative isolate rounded-sheet paper-grain shadow-sheet border border-rule/70"
// pad: sm = "p-5", md = "p-8" (32 px), lg = "p-12 max-[1360px]:p-10 max-md:p-5"
// stack 1 or 2: renders aria-hidden <span>s BEFORE children:
//   <span className="absolute inset-x-1.5 -bottom-[3px] h-full -z-10 rounded-sheet bg-paper-edge-1 border border-rule/70 shadow-slip" />
//   stack 2 adds <span className="absolute inset-x-3 -bottom-[6px] h-full -z-20 rounded-sheet bg-paper-edge-2 border border-rule/70" />
```

Export it from `app/components/ui/index.ts`.

### C.2 Masthead (`app/components/ui/Masthead.tsx`)

- Fixed height: `h-[72px]` at ≥ 1024 px (one row), `h-[104px]` below (two rows). It never depends on what is in it.
- Grid at ≥ 1024: `grid-cols-[auto_minmax(0,1fr)_auto]` (was `1fr auto 1fr`, which squeezed the right group and wrapped
  the seal onto a second line — AUDIT 2). Centre text: `text-label text-ink-muted truncate text-center`, sentence case:
  "Demo cluster · BLM2…Udiy · devnet" (no uppercase).
- Right group, in order, `flex items-center gap-4 whitespace-nowrap`: clock (`w-[8ch]` fixed, right-aligned), language
  toggle (`w-[4.5rem]` fixed), the Start over slot (`w-[7.5rem]` fixed: when there is no cluster render an empty
  `<span aria-hidden className="w-[7.5rem]" />` so the group never changes width), the seal.
- Seal: 24 px ring icon + label "Verified on Solana" (sentence case, `text-label font-semibold text-green-ink`). Below 1280 px only the icon shows (label `sr-only`).
- Masthead background: transparent on the desk; under it the existing double rule becomes `h-px bg-ink` + 2 px gap +
  `h-px bg-ink/25`.
- Logo: wordmark `font-serif text-[22px] leading-none font-semibold italic`, knot mark 30 × 20 unchanged.

### C.3 Screen nav (AppChrome)

`h-12 flex items-end gap-8`, links `text-[15px] leading-6 font-medium` sentence case, inactive `text-ink-muted`, active
`text-ink` with `box-shadow: inset 0 -2px 0 var(--color-ink)` (an underline that takes no layout space; replaces
`border-b-2 pb-1`, which moved the active label by 2 px — AUDIT 9). Fixed `min-w` per link is not needed after this.

### C.4 Status strips → status dock

`RpcNotice`, `config-notice`, `relayer-low` (AppChrome) stop being inserted into the page flow (AUDIT 3). Render them inside one
`<div className="pointer-events-none fixed inset-x-0 bottom-4 z-40 flex flex-col items-center gap-2 px-4">`; each
notice is a `pointer-events-auto max-w-[40rem] rounded-card border border-rule-strong bg-paper-raised px-4 py-2.5 shadow-lift text-small text-ink`.
Roles, aria-live and `data-testid`s unchanged. Enter: opacity 0 → 1 and y 8 → 0 over 180 ms `ease-ink`.

### C.5 Buttons (`app/components/ui/Button.tsx`)

| Variant | Rest | Hover | Active | Disabled |
| --- | --- | --- | --- | --- |
| primary | `bg-green-ink text-paper border-green-ink shadow-primary` | bg `color-mix(in oklab, green-ink, ink 10%)` | `translate-y-px`, `shadow-inset` | `bg-paper-sunk text-ink-faint border-rule-strong shadow-none` |
| secondary | `bg-paper-raised text-ink border-ink/80 shadow-[0_1px_0_rgb(31_38_51/0.06)]` | `bg-paper` | `translate-y-px shadow-inset` | same as primary disabled |
| danger | `bg-paper-raised text-stamp-red border-stamp-red/80` | `bg-red-wash` | `translate-y-px` | same as primary disabled |

Sizes: default `h-11 px-5 rounded-input text-button`; compact (`size="sm"`, new prop) `h-8 px-3 text-small` — use it
for the Claim buttons in BudgetsTable instead of the `h-8! px-3!` overrides. Transition: `transition-[background-color,box-shadow,transform] duration-[120ms]`.
The existing inline-grid label/loading technique stays (it already keeps width fixed).

### C.6 Slips: AccountCard

`rounded-card border border-rule bg-paper-raised p-5 shadow-slip`. Name: `text-[15px] leading-5 font-semibold line-clamp-2 min-h-10`
(two lines reserved, no truncation to one letter — AUDIT 6). Monogram 36 px. Rows: owes / owed / net, `h-8` each,
values `font-mono text-mono tabular-nums`, `min-w-[9ch] text-right`.

### C.7 Stamps

`Stamp` root gets `stamp` class (multiply). Sizes unchanged. SETTLED stamps in tables are positioned
`absolute right-3 top-1/2 -translate-y-1/2` inside a cell that has `relative pr-[5.5rem]` reserved (AUDIT 7), so a
stamp never widens the column.

### C.8 Tables

All data tables live in a `Sheet pad="sm"` (or the existing bordered box becomes `rounded-card border border-rule bg-paper-raised shadow-slip`).
- Head row: `h-9 border-b border-ink text-colhead text-ink-muted`.
- Body rows: `h-9` (36 px), `border-b border-rule-blue` for LedgerTable, `border-rule` elsewhere; last row no border.
- Totals row (DebtTable, any Σ row): `border-t-[3px] border-double border-ink`.
- Numbers: right-aligned, `font-mono text-mono tabular-nums whitespace-nowrap`.
- LedgerTable: keep the existing red margin column; replace its colour with the `ledger-ruled` margin (A.6).

### C.9 Dialog (StartOver)

`<dialog>`: `w-[min(30rem,calc(100vw-2rem))] rounded-sheet border border-rule paper-grain p-8 shadow-dialog`;
`::backdrop { background: rgb(31 38 51 / 0.35); }` (no blur). Title `text-h2 font-serif`; body `text-body text-ink-muted`;
buttons right-aligned, Cancel (secondary) then Start over (secondary, it is destructive but not a program rejection, so
not red). Enter: opacity 0 → 1, scale 0.98 → 1, 180 ms `ease-ink` (reduced motion: none).

### C.10 Inputs (Audit, budget inputs)

`h-11 rounded-input border border-rule-strong bg-paper-sunk px-3 shadow-inset font-mono text-mono-small`;
focus: `bg-paper-raised border-ink` + the global focus ring. Placeholder `text-ink-faint`.

---

## D. Welcome and cluster

Both screens are `ClusterScreen` (`app/components/sandbox/ClusterScreen.tsx`): `Welcome` when there is no cluster,
`ClusterBody` and the hero otherwise. The page wrapper `Page` becomes `main.mx-auto.flex.max-w-page.flex-col.gap-8.px-6.pt-8.pb-24 max-md:px-4`.

### D.1 Welcome (`app/components/sandbox/Welcome.tsx`, `WelcomeKnot.tsx`)

Structure (all inside one `Sheet stack={2} pad="lg"` with `data-testid="welcome"` moved onto the Sheet):

```
grid grid-cols-12 gap-x-6 items-center  (≥ 1024)   |  single column (< 1024), knot above the headline at 100 % width, max 360 px tall
├─ col-span-6: text column (max-w-[34rem])
│   h1#welcome-h          text-title font-serif (64/64), "Untie supply-chain debt."
│   p                     mt-5 text-lead text-ink-muted (18/28)
│   ol[data-testid=welcome-steps]  mt-8, border-t border-rule; each li: grid-cols-[2.5rem_1fr] gap-x-4 py-4 border-b border-rule
│       numeral: font-serif text-h2 text-ink (I. II. III.) — a real sequence, keep
│       h2: text-h3; p: mt-1 text-small text-ink-muted (14/20, max 2 lines at 1280)
│   div.mt-8 flex items-center gap-x-6: the one Button (primary) + the "Connecting…" status in a fixed slot `min-w-[14rem] h-5`
│   p[data-testid=welcome-note]  mt-6 border-l-2 border-rule-strong pl-4 text-small text-ink-muted
└─ col-span-6: WelcomeKnot, `w-full aspect-[560/420]`
```

Sizes: at 1440 × 900 the sheet spans x 120 → 1320, padding 48 px; its top is at y = 72 (masthead) + 48 (nav) + 32 = 152;
min-height 600 px; the button must be above y = 820. At 1280 × 800 padding 40 px, title 56/56 (`max-[1360px]:text-[3.5rem] max-[1360px]:leading-[3.5rem]`),
steps copy may wrap to two lines, button above y = 740. At 390 × 844: one column, padding 20 px, title 40/44, knot 100 % wide.

**WelcomeKnot, rebuilt as the hero image.** viewBox `0 0 560 420`. Five seals (circle r = 22, `fill: paper`,
1 px ink ring, inner ring r = 15 at 0.6 px) at the pentagon of E.1 scaled by 0.78 around (280, 210):
M (280, 42), S1 (477, 168), S2 (402, 317), L (158, 317), D (83, 168). Ten ropes, stroke `ink`, widths 3, 2.5, 2.5, 2, 2, 2, 1.75, 1.75, 1.5, 1.5,
`stroke-linecap: round`, each a cubic path that crosses at least two other ropes (the tangle). Use these "knot" paths
(start seal → end seal, controls chosen to cross the centre):

```
M→S1  M280 42  C380 260 150 250 477 168
M→S2  M280 42  C120 210 470 120 402 317
D→M   M83 168  C330 330 400 40 280 42
S1→S2 M477 168 C240 120 300 420 402 317
S1→L  M477 168 C300 300 260 90 158 317
L→D   M158 317 C360 300 40 60 83 168
S2→L  M402 317 C280 150 260 420 158 317
D→L   M83 168  C250 120 60 380 158 317
M→L   M280 42  C450 300 120 120 158 317
S2→M  M402 317 C150 330 420 200 280 42
```

The "untied" state: every rope becomes a horizontal line `M40 {y} H 560` that leaves the sheet's right edge, at
y = 66 + 36 × k for rope k (k = 0…9), and the seals slide to x = 40 on lines 0, 2, 4, 6, 8 (seal i on line 2i).
Animation (once per tab, existing `reserveWelcomeKnot()` gate): 0–200 ms the knot holds; 200–1400 ms each rope morphs
`d` from knot to line (`motion.path`, `ease-flow`, stagger 40 ms by rope index); seals move with `ease-ink` over
1000 ms starting at 300 ms. The resting state is the untied lines, in every mode — unchanged behaviour:
`app/e2e/ui-preferences.mjs` checks that every path ends on its `data-resting-path` and that reduced motion or an
already-played tab shows the resting state at once (`data-motion="still"`). The knot is what a first visit sees for
1.4 s; the lines are the promise kept. `data-testid="welcome-knot"`, `data-motion` and `data-resting-path` stay.

New i18n strings: none.

### D.2 Cluster hero

Replace the current `<section aria-labelledby="hero-h">` with a `Sheet stack={2} pad="lg"` (keep `aria-labelledby="hero-h"`
and the `sr-only` h1):

```
grid grid-cols-12 gap-x-6 (≥ 1024)
├─ col-span-5 flex flex-col
│   p.text-label.text-ink-muted                     "Outstanding" (new string; TR "Açık bakiye")
│   p[data-testid=outstanding][data-units]           <Figure size="hero" units={total?.amount ?? null}/>  — height reserved: h-[104px]
│   p.text-body.text-ink-muted.mt-2.min-h-6          "across 10 invoices" (+ "· n awaiting acceptance") or the partial/reading text
│   p[data-testid=eligibility].text-small.min-h-5.mt-1  the amber eligibility line — ALWAYS rendered; empty = " " (AUDIT 4)
│   div.mt-auto.pt-8.flex.items-center.gap-3
│       primary slot: div.min-w-[11.5rem] → Open round | Go to round n (AUDIT 5)
│       Button variant="secondary": Create new cluster
└─ col-span-7: <RopeGraph …/> (E), aspect 720/440, `data-testid="rope-graph"` stays on its figure
```

At 1440: sheet min-height 520 px, figure 112 px. At 1280: figure 96/92 (`max-[1360px]:text-[6rem] max-[1360px]:leading-[5.75rem]`).
Below 1024: one column, figure 64/64, graph under the actions at full width.
`total.count` keeps its `font-mono tabular-nums` span. Remove the old "Who owes whom" section's RopeGraph (the graph now
lives in the hero); the h2 "Who owes whom" stays above the DebtTable.

What moves on the cluster: only the logo knot (existing) and nothing else. The figure does not count up on the cluster.

### D.3 Cluster body order and sizes

1. **Accounts** — h2 "Accounts" (text-h2), then `ul[data-testid=accounts]` `grid grid-cols-5 gap-4` (≥ 1200), `grid-cols-3`
   (768–1199), `grid-cols-1` (< 768). AccountCard as C.6 (min-height 176 px).
2. **Ledger** — `Sheet pad="sm"` full width containing h2 "Ledger" (inside the sheet, `px-3 pt-2 pb-4`), LedgerTable, and
   the footnote. Ledger table columns get fixed widths: Date `w-[8.5rem]`, Invoice `w-[9.5rem]`, Seller and Debtor `auto`
   with `truncate max-w-[14rem]`, Debit/Credit/Outstanding `w-[7.5rem]` right, Tx `w-[8rem]`. Below 1024 the sheet gets
   `overflow-x-auto` with `min-w-[56rem]` on the table (scrolls inside its sheet, never the page — AUDIT 8).
3. **Who owes whom + Upload** — `grid grid-cols-12 gap-6`: DebtTable in `col-span-7` (in a `Sheet pad="sm"`), Upload
   in `col-span-5`; below 1200 px both span 12. The 7-column width at 1200 px is 682 px, so the DebtTable gets
   `table-fixed`, cells in `text-mono-small` (13 px) and fixed widths: first column `w-[10rem]`, the five member columns
   `w-[5rem]` each, Total `w-[5.75rem]` = 40.75 rem = 652 px, which fits (AUDIT 10). Amounts stay exact (no "€48k").
4. **Debtor's desk** (AwaitingAcceptance) — unchanged structure, its list inside a `Sheet pad="md"`; the empty sentence
   "Nothing is waiting for acceptance or eligibility." stays a plain `p` on the desk (no sheet) so an empty state is not
   a big empty card.

Page gaps: hero → accounts 48 px, then 48 px between sections (`gap-12` on the inner wrapper).

---

## E. Rope graph

Rebuild `app/components/sandbox/RopeGraph.tsx` as plain SVG. Remove the `@xyflow/react` import and its CSS import from
this file (the dependency may stay in package.json; nothing else uses it — check with grep and, if unused, remove it
from `app/package.json` and the lockfile with `pnpm --filter @unknot/app remove @xyflow/react`). Props, `data-testid`s
(`rope-graph` on the figure with `data-state` and `data-cycles`, `rope` on each rope `<g>` with `data-invoice`,
`data-remaining`, `data-closed`, `rope-seal` on each seal), the `aria-label` of the image and the figcaption stay.

### E.1 Geometry (new exports in `app/lib/sandbox/rope.ts`)

- `export const VIEW = { w: 720, h: 440 } as const;`
- `export function pentagonLayout(count: number): Point[]` — for count = 5 returns exactly, in member order
  (sortMembers order = M, S1, S2, L, D in the demo):
  `[{x:360,y:56},{x:612,y:168},{x:516,y:356},{x:204,y:356},{x:108,y:168}]`
  (centre (360, 218), rx 265, ry 170, angles −90°, −18°, 54°, 126°, 198°, rounded). For other counts it falls back to
  `circleLayout(count, 265, 170)` translated by (360, 218).
- The SVG is `viewBox="0 0 720 440"`, `width="100%"`, `className="block h-auto w-full"`, inside a wrapper with
  `aspect-[720/440]` so its box is known before paint (AUDIT 11: no fitView, no ResizeObserver, no React Flow warning).
- Seal: circle r = 28 (`SEAL_RADIUS` stays 28), fill `paper-raised`, stroke `ink` 1.25, plus inner ring r = 23 at 0.5 px;
  monogram letters `font-serif` 17 px, `font-variant-caps: normal`, centred. Seal shadow: an ellipse under it
  `rx 24 ry 5` at (cx, cy + 30), fill `rgb(31 38 51 / 0.10)` (the seal stands on the paper). Name: two lines max, 12/14 px
  Plex Sans 500, centred, starts at cy + 42, `paint-order: stroke` with a 4 px `paper` stroke as a halo (no box). For the
  top seal (y < 100) the name goes **above** the seal instead (starts at cy − 42 − 28 for two lines) so it never sits on
  ropes leaving downwards.

### E.2 Ropes

- `export function ropeGeometryV2(from, to, slack, bow)` (new; keep `ropeGeometry` as is): same cubic construction,
  RIM = 32 at the debtor end, 36 at the seller end (room for the dot), perpendicular offset `bow` px to the right of the
  direction of travel, gravity sag added to both control points' y: `sag = 4 + 28 × slack`.
- `bow`: for a pair of members with ropes in both directions (demo: M↔S2, D↔L) each rope gets `bow = 22`, so the two
  curves separate by 44 px at their middle, symmetrically; a single rope gets `bow = 0` (it hangs only by its sag).
  Compute pairs from the invoices: key = sorted (debtor, seller).
- Several invoices with the same debtor and seller (not in the demo, possible on chain): bow = 22 + 14 × k for the k-th.
- Stroke: width `ropeWidth(remaining, largest)` (unchanged 2–10 px), colour `ink`, `stroke-linecap: round`. Twist
  core: a second path with the same `d`, stroke `paper` at 0.28 opacity, width `max(0.75, 0.22 × width)`,
  `stroke-dasharray: "7 6"` — reads as rope at 1080p, invisible below 3 px width.
- Seller end: a filled circle r = 3.5 at the rim point (the debt arrives there).
- Closed in full: 1.25 px `rule-strong` dashed `5 4`, no core, no dot, no label (unchanged meaning).

### E.3 Labels

- Box: `rect` h = 20, w = `text.length × 7.25 + 14`, rx = 3, fill `paper-raised`, stroke `rule-strong` 0.75, plus a
  1 px `shadow`: a second rect offset y + 1 with fill `rgb(31 38 51 / 0.08)` drawn first. Text: Plex Mono 12 px,
  tabular, `ink`, centred, baseline y + 4.
- Placement: `placeLabels` (unchanged) with stops `[0.5, 0.42, 0.58, 0.34, 0.66, 0.26, 0.74]` along the rope.
  Collision rule (new function `placeLabelsV2`, wraps `placeLabels`): obstacles = every seal circle box and its name box;
  after the along-rope search, a label whose best cost is > 0 is tried at perpendicular offsets ±14 and ±28 px from its
  best stop (positive = away from the graph centre first); the least-cost position wins; ties by rope id. Deterministic.
  Labels never leave the viewBox: clamp centre x to [w/2 + 4, 720 − w/2 − 4], y to [14, 426].
- Order of drawing: all ropes, then all seals, then all labels (labels on top of seals' names only when unavoidable).

### E.4 Hover and focus

- Each rope `<g>` gets `tabIndex={0}`, `role="img"` and `aria-label={t("{0} owes {1} {2}", debtorName, sellerName, amount)}`
  (new string; TR "{0}, {1} şirketine {2} borçlu"). Seals get `tabIndex={0}` and
  `aria-label={t("{0}: owes {1}, owed {2}", name, owes, owed)}` (new; TR "{0}: borcu {1}, alacağı {2}").
- Hover/focus of a rope: other ropes and labels fade to opacity 0.25 (120 ms), the rope's label text goes `font-weight 600`.
  Hover/focus of a seal: only its own ropes stay at 1.
- A one-line readout under the graph, **always rendered** with fixed height `h-5` (`text-small text-ink-muted`, `aria-live="polite"`):
  empty = " "; on hover/focus of a rope "Kantelberg Machinebouw NV owes Ravelstein Staal BV €48,000"; of a seal
  "Kantelberg Machinebouw NV: owes €94,000, owed €68,000". The figcaption sentence stays under it.
- During the closing animation hover effects are off (`pointer-events: none` on the svg while `data-state="playing"`).

### E.5 Settle animation timeline (one closing cycle, times from the cycle's start)

Existing constants stay: `INK_MS = 500`, `THIN_MS = 300`, `GAP_MS = 150` (tested). New in rope.ts:
`export const FOCUS_MS = 240; export const DELTA_MS = 600;` and
`export function closingMs(cycles: number) { return cycles === 0 ? 0 : cycles * (FOCUS_MS + INK_MS + THIN_MS + GAP_MS) - GAP_MS + FOCUS_MS; }`
(`playbackMs` stays as it is).

| t (ms) | What happens | How |
| --- | --- | --- |
| 0 | Focus: ropes and seals not in this cycle → opacity 0.3; the cycle's seals' rings → 2 px | 240 ms `ease-ink` |
| 240 | Ink: green-ink stroke runs along rope i of n | `.rope-ink` dash, duration 500/n ms, delay i × 500/n, `ease-flow`, width + 0.5 |
| 240 + (i+1)·500/n | Rope i's label shows the new amount; a delta label `−€9,000` (Plex Mono 12 px 600, `green-ink`) appears at the label, rises 8 px and fades | 600 ms `ease-ink` (DELTA_MS), overlaps the next steps |
| 740 | Thin: width and sag go to the new remaining amount; ropes closed in full turn into the dashed trace | 300 ms `ease-ink` (`stroke-width`, `d`) |
| 1040 | Gap | 150 ms |
| 1190 | Next cycle starts at its own t = 0 (focus moves to the next cycle) |  |
| end | Focus released: everything back to opacity 1 | 240 ms |

Then (existing behaviour, unchanged order): `onPlayed` → the logo knot unties (600 ms), the big figure counts from €0
(600 ms), the SETTLED stamps press one by one (180 ms, 90 ms apart). Round 1 of the demo (4 cycles) plays in
4 × 1190 − 150 + 240 = 4850 ms. Reduced motion: final state at once (unchanged).

Implementation: keep the existing timer-driven `live` state in RopeGraph; add `focus: Set<string> | null` (invoice ids of
the current cycle) and `deltas: Map<string, {amount: bigint, key: string}>`. Seals of the cycle = debtors and sellers of
its steps. The 1080p check: at 1920 × 1080 the graph is ≥ 640 px wide on the round screen, the delta labels are
legible, and nothing outside the graph moves while it plays.

---

## F. Other screens (inherit only; no structural change)

- **Round** (`RoundScreen.tsx`): keep the three-column grid. Wrap the main column's result section + graph in one
  `Sheet pad="md"`; the big figure uses `<Figure size="figure" count …/>` (88 px; `data-testid="figure"` kept); the
  figure box has `h-[88px]` reserved; when the figure is `null` show the em dash at the same height (AUDIT 12). The
  header's button group gets a fixed width slot `min-w-[19rem] justify-end` so "Solve" appearing/disappearing does not
  move the title (AUDIT 13). `round-status` line gets `min-h-12` (two lines reserved). Budgets, settlement and notices
  tables use C.8. RoundRail: sentence-case times, the active step's 2 px ink bar unchanged.
- **Fraud desk** (`FraudDesk.tsx`): the card becomes `Sheet stack={1} pad="sm"` (a case file). Result rows reserve
  their space: each attempt row's result area is rendered collapsed with `grid-rows-[0fr]` → `grid-rows-[1fr]`
  (CSS grid-template-rows transition, 180 ms) instead of mounting abruptly; the REJECTED stamp keeps its press.
  Danger buttons as C.5; disabled ones as C.5 disabled.
- **Liquidity slider**: figures use `<Figure size="sm" count ms={250}/>`; the track gets a 2 px `rule-strong` base with
  a 2 px `ink` fill up to the thumb (CSS `background: linear-gradient(to right, var(--color-ink) var(--p), var(--color-rule-strong) var(--p))`
  — a hard-stop fill, not a decorative gradient); thumb 16 × 16 px square `ink` with `shadow-slip`. Badge text
  `text-colhead`. Section wrapped in `Sheet pad="md"`.
- **Audit** (`AuditScreen.tsx`): the report (from the h1 to the seal) sits in one `Sheet stack={2} pad="lg"` at
  `max-w-audit`; inputs as C.10; each check row's evidence list uses `grid grid-cols-[1fr_auto] gap-x-3` so the Explorer
  link stays on the line of its evidence instead of wrapping under it (AUDIT 14). VERIFIED stamps keep their place. The
  big AUDITED seal gets `stamp` (multiply).
- **Next round** (`NextRoundScreen.tsx`): budgets inputs as C.10, table as C.8, inside a `Sheet pad="md"`.
- **Loading** (`LoadingLedger`): stays, inside the same box the content will occupy (cluster: the hero sheet's height
  `min-h-[520px]`, so content does not jump when it arrives — AUDIT 15).
- **Error / Notice**: `Notice` keeps `role="alert"`; it is a slip (`rounded-card border border-rule-strong bg-paper-raised shadow-slip px-4 py-3`),
  program rejections keep `bg-red-wash`.

---

## G. Acceptance checks

Run on the dev server: `node app/scripts/design-screenshots.mjs --base http://localhost:3000 --out docs/design/after`,
then compare `docs/design/after/` with `docs/design/baseline/`. All must hold; paste the summary in the commit message.

### G.1 Measured (from `docs/design/after/report.json`)

1. Every shot `state: "ready"`.
2. CLS ≤ 0.02 on every 1440 and 1280 shot, ≤ 0.05 on every 390 shot (baseline: 0.13–0.30).
3. `overflowX` = 0 on every shot (baseline: 276–469 px at 390).
4. No layout-shift source whose element is the masthead, `nav`, `figure[data-testid=rope-graph]` or a `[data-testid=figure]`.
5. `devnet-slow` page height = `cluster` page height (± 0 px).
6. The masthead is 72 px high on every 1440 shot (measure `header` in the screenshot: the double rule is at y 72–75).

### G.2 Visual, per fixture (1440 × 900 unless noted)

| Fixture | Must show |
| --- | --- |
| `welcome` | Desk linen visible around a stacked sheet; headline 64 px left, knot drawing right (cols 7–12), one green button above y 820; nothing centred. 1280: button above y 740. |
| `cluster` | Hero sheet with €199,000 at 112 px (cols 1–5) and the rope graph (cols 6–12) above the fold; five account slips in one row starting above y 900; one green button (Open round). Debt table's Total column fully visible. |
| `cluster-upload` | Same as cluster, plus the amber eligibility line; the accounts row at the **same y** as in `cluster`. |
| `round-1-closing` | Settled state after the animation: dashed traces for invoices closed in full, delta labels gone, figure €33,000, SETTLED stamps aligned in the reserved column. Record the animation once at 1920 × 1080 (Playwright video) and check: the cycle in focus is obvious, the ink and the deltas are legible, nothing outside the graph moves while it plays. |
| `round-1-settled` | "Claim for all members" is the only green button; the Fraud desk is a stacked sheet on the right. |
| `round-2-budgets` | Figure box shows a full-height grey "—"; Solve and the disabled Settle with the countdown under it; header title not wrapped differently from `round-2-settled`. |
| `round-2-slider` | Slider at 30 %, filled track up to the thumb, two `figure-sm` figures, "Simulation" stamp badge. |
| `round-2-settled` | €37,900, "closed with €15,400 of cash", cluster debt €199,000 → €128,100. |
| `fraud-desk` | REJECTED stamp with BudgetDeficit in red (the only red on the page), rows below unmoved beyond the opened result; TR: attempt names ≤ 3 lines. |
| `audit` | One stacked report sheet, nine VERIFIED stamps, evidence links on the same line as their text, AUDITED seal. |
| `loading` | Hero sheet and five empty slips at their final sizes; "Reading the ledger…". |
| `error` | The Notice slip with "Try again" under the welcome sheet; no red (not a program rejection). |
| `devnet-slow` | The slow strip in the bottom dock, page content not moved. |
| `start-over` | Dialog: paper sheet with `shadow-dialog`, ink backdrop at 35 %, no blur. |

### G.3 Code checks

1. `grep -rnE "backdrop-blur|blur\(|rounded-(xl|2xl|3xl)|linear-gradient|radial-gradient" app/components app/app` → only the
   ledger margin hard-stop lines (A.6) and the slider fill (F) use `linear-gradient`, both hard stops.
2. `grep -rn "from \"@xyflow/react\"" app` → nothing.
3. Every new string is in `app/lib/i18n.ts` in both languages; `app/test/i18n.test.ts` passes.
4. Banned words (CLAUDE.md, EN and TR) do not appear in `app/` UI strings.
5. `pnpm -r test`, `pnpm -r typecheck`, `pnpm --filter @unknot/app build` pass; `app/test/dev-fixtures.test.ts` and
   `app/test/rope.test.ts` unchanged and passing.
6. One primary (green) button per screen: count `.bg-green-ink` buttons in each fixture shot's DOM ≤ 1
   (add this as a check in `design-screenshots.mjs`: `document.querySelectorAll("button.bg-green-ink:not(:disabled)").length`).
7. `prefers-reduced-motion: reduce` (Playwright `reducedMotion: "reduce"`): `round-1-closing` reaches its final state with
   `data-state="done"` in under 1 s, no welcome knot animation (`data-motion="still"`).
