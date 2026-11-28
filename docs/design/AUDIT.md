# Unknot — UI audit (baseline, before the redesign)

Source: the development fixture screens (`/dev/fixtures/<id>`; `app/lib/dev/fixtures`) photographed by
`app/scripts/design-screenshots.mjs` at 1440 × 900, 1280 × 800 and 390 × 844 in English and at 1440 × 900 in Turkish:
56 full-page shots in `docs/design/baseline/` (stored as 256-colour PNGs to keep the repository small, so the 3 % paper
noise is flattened in them; the script itself writes full-colour shots). `docs/design/baseline/report.json` holds every layout shift the browser
recorded (Layout Instability API, with the elements that moved), the horizontal overflow and the page height per shot.
The fixtures run the real screens on a simulated demo ledger (the app's own solver and Codama encoders, checked by
`app/test/dev-fixtures.test.ts`: round 1 closes €33,000, round 2 €37,900 with €15,400 of cash, and the audit passes every
check), so what is measured here is what the jury would see, minus devnet latency.

## Summary

| Screen (1440 × 900) | CLS | Overflow-x at 390 px |
| --- | --- | --- |
| welcome | 0 | 0 |
| cluster | 0.150 | 276 px |
| cluster, devnet slow | 0.168 | 276 px |
| round 1 settled | 0.132 | 387 px |
| round 2 budgets | 0.132 | 304 px |
| fraud desk (after a rejection) | 0.135 | 304 px |
| audit | 0.112 | 0 |
| loading | 0.047 | 0 |

CLS above 0.1 counts as "poor" (web.dev). Every screen with a cluster is over it, at every width, and most of it comes
from one cause (item 1). At 1280 × 800 the values are higher (0.17–0.20) because the same pixel shift covers more of a
smaller viewport.

## Layout shifts, overflows, misalignments and jumps

Each item: what happens, the evidence (shot and/or report entry), the cause in code.

1. **The masthead grows twice after load and pushes the whole page down by 48 px.** At 450 ms the Start over button
   appears (the cluster is known) and the right group wraps: masthead 60 → 80 px. At 620 ms the chain clock gets its
   first value and the Verified seal wraps onto a second line: 80 → 108 px. `nav` moves from y 64 to y 108, `main` from
   y 104 to y 148. Largest source in `report.json` on every cluster, round, fraud and audit shot (shifts at t ≈ 450 ms and
   t ≈ 620 ms, value 0.047 + 0.103 at 1440). The welcome masthead (no Start over) is 60 px high and the cluster's is
   104 px, so the page also jumps between screens. Cause: `Masthead.tsx` grid `md:grid-cols-[1fr_auto_1fr]`, where the
   right column gets only (1200 − centre) / 2 ≈ 420 px, and `flex-wrap` on the right group; `StartOver` is rendered only
   when `sb.cluster` exists. Shots: `cluster-1440x900.png` vs `welcome-1440x900.png`.
2. **The Verified seal sits on its own line, under the buttons.** Same cause as 1. It reads as an afterthought and
   makes the masthead 104 px high (`round-1-settled-1440x900.png`, top right).
3. **Status strips push the page down.** "Devnet is slow to answer" (`RpcNotice`), the config notice and the relayer-low
   notice are inserted into the flow under the nav: the page grows by 36 px and moves as the strip comes and goes
   (`devnet-slow-1440x900.png`: page height 2319 → 2355 px, CLS 0.150 → 0.168). Cause: `AppChrome.tsx` renders them
   between `nav` and `children`.
4. **Lines that appear and disappear under the hero.** The amber eligibility line (`data-testid="eligibility"`), the
   syncing line and the "invoice is on-chain" line are rendered conditionally, so the sections below move when they
   come and go (`cluster-upload-1440x900.png` shows the line, `cluster-1440x900.png` does not; the accounts start at
   different y). Cause: `ClusterScreen.tsx` conditional `<p>`s with no reserved height.
5. **The hero buttons change width.** The action group grows from 173 to 308 px when the view arrives, because "Open round"
   mounts only once `view` exists (report: `div.flex.flex-col.items-end.gap-2` w 173 → 308 at t ≈ 605 ms), and it swaps with
   "Go to round 1" (a different width) when a round is active. Cause: `ClusterScreen.tsx` hero, no fixed slot.
6. **No small-screen layout.** At 390 px every data screen overflows horizontally: cluster 276 px, round 304–469 px,
   fraud desk 304 px. Account cards stay three in a row, company names truncate to a single letter ("K", "R"), amounts
   break onto a second line ("Net −\n€26,000"). The round screen keeps its 11 rem | 1fr | 22 rem grid, so the fraud desk
   covers the title and "Claim for all members" lies on top of the desk (`cluster-390x844.png`,
   `round-2-settled-390x844.png`). Cause: fixed `grid-cols-3` (`ClusterScreen.tsx`), fixed
   `grid-cols-[11rem_minmax(0,1fr)_22rem]` (`RoundScreen.tsx`), no responsive variants.
7. **The SETTLED stamp widens the "Closes" column.** Rows with a stamp push their amount left. The amounts in that
   column no longer align on the right (`round-1-settled-1440x900.png`, "Invoices closed": €6,000 and €3,000 stand
   80 px left of the other rows). Cause: the stamp is inline in the cell (`RoundScreen.tsx` `SettlementTable`).
8. **Tables overflow the page instead of their box on small screens.** The ledger's Debtor/Debit/Credit/… columns are
   cut off by the viewport, not scrolled inside the table (`cluster-390x844.png`). Cause: `LedgerTable` has no
   `overflow-x-auto` wrapper of its own; the page overflows (item 6).
9. **The active nav tab moves its label.** The active link gets `border-b-2 pb-1`, so its box is 2 px taller than the
   others. All three labels are tracked uppercase 12 px, which also reads as generic chrome. Cause: `AppChrome.tsx`.
10. **The "Who owes whom" table is cut off at 1440 px.** Its Total column is outside its 682 px box. A scrollbar
    appears inside the table and the last column shows only "€" (`cluster-1440x900.png`, bottom-right of the debt
    table). Cause: `DebtTable.tsx` (auto layout, 15 px mono, `max-w-40` names) inside `col-span-7`.
11. **The rope graph resizes after its first paint and is hard to read.** React Flow measures its nodes and calls
    `fitView` from a ResizeObserver, so the graph box changes after paint (report, `round-1-closing-1440x900.png`:
    `figure[data-testid=rope-graph]` h 400 → 341 px, y +59 px). The dev server logs "[React Flow]: The parent
    container needs a width and a height" on every round screen. The graph fills about 55 % of its 22 rem box. Labels
    collide (`€6,000` over `€31,000` on the M↔S2 pair). The two D↔L ropes overlap near the seals. Names sit in small
    paper boxes that cover ropes. The "React Flow" attribution shows under every graph. The closing animation (500 ms
    ink, 300 ms thin) passes almost unseen on a 1080p recording because the graph is small and nothing focuses the
    eye on the cycle that closes. Cause: `RopeGraph.tsx` (React Flow, `fitView`, `h-[22rem]`), `rope.ts` (`circleLayout`
    290 × 120 ellipse, one `SEPARATION` for all ropes).
12. **The round figure and its caption jump.** Before Solve the 72 px figure is an em dash, a short line that looks like
    a rendering fault (`round-2-budgets-1440x900.png`). When the preview arrives the caption grows from one line to two
    and the cluster-debt line moves 35 px down (report, `round-1-closing`: `p[data-testid=figure-caption]` h 24 → 48,
    `p[data-testid=cluster-debt]` y +35). Cause: `RoundScreen.tsx` result section, no reserved caption height.
13. **The round header reflows with the phase.** The button group's width depends on which buttons exist: Solve
    appears and disappears, and the label widths differ. The title column's width changes with it, and the status
    sentence wraps differently per phase: "Funding is closed. Solve, then settle." takes 2 lines in English and 3 in
    Turkish (`fraud-desk-1440x900.png`, `fraud-desk-1440x900-tr.png`). Everything below moves when the phase changes.
    Cause: `RoundScreen.tsx` header `flex justify-between` without fixed slots.
14. **Audit evidence links wrap under their text, and the results arrive late.** Long evidence lines push their
    Explorer link onto a line of its own, so the right edge is ragged (`audit-1440x900.png`, checks 3, 4, 5, 9). The
    check list mounts after the reads and moves down 50 px when the form's status line appears (report: `section.mt-10`
    y 699 → 749 at t ≈ 1138 ms). Cause: `AuditScreen.tsx`, evidence as inline text + link, no reserved status line.
15. **Loading → content is a jump, not a fill.** The cluster shows a 5-row `LoadingLedger` (266 px) that is replaced by
    a 2,300 px page; nothing in the skeleton matches the hero's shape (`loading-1440x900.png`, report: `main` h 266 →
    514 → 780). Cause: `ClusterScreen.tsx` `LoadingLedger rows={5}`.
16. **The fraud desk pushes its own rows.** A result opens inline and moves the rows under it 52 px. The "Round figures
    unchanged" sentence is inserted above the list (+28 px) (report, `fraud-desk`: `li[data-testid=attack-ineligible]`
    y 447 → 475 → 527). In Turkish the attempt names wrap to five lines beside wide buttons ("Uygun / olmayan /
    faturayı / kullanmayı / dene", `fraud-desk-1440x900-tr.png`). Cause: `FraudDesk.tsx` rows with `justify-between` and an
    unconstrained button.
17. **Scrollbar appearing (risk, not measured headless).** Loading (900 px) and welcome (900 px) fit the viewport; the
    loaded cluster is 2,319 px. On systems with classic scrollbars (Windows, the jury's likely browser) the scrollbar
    appears when content loads and narrows the viewport by ~15 px, so the centred 1200 px page moves 7–8 px sideways.
    Headless Chromium uses overlay scrollbars, so `report.json` cannot show it. Cause: no `scrollbar-gutter` on `html`.
18. **Font swap: checked, no shift.** next/font preloads the three families and uses size-adjusted fallbacks; no
    shift in `report.json` comes from text reflow at first paint (all early shifts are item 1). Keep `display: "swap"`
    with the adjusted fallback; do not switch to `optional` (risk of a Georgia hero on a first, recorded visit).
19. **Numbers changing width: mostly handled.** The clock, tables and counting figures use tabular figures (`figures`,
    `tabular-nums`). The exceptions: the em dash placeholder is narrower than the figure it stands for (items 12, 15),
    and the slider's `dd` captions change length (0.006 in `round-2-slider`).
20. **Turkish text wrapping.** Besides 13 and 16: "Solana'da doğrulandı" is wider than "Verified on Solana" and sits on
    the masthead's second line (item 1). The round status sentence takes three lines in Turkish against two in
    English (item 13). The nav and table heads do not wrap. Button widths differ per language (measured on the
    fraud-desk shots: Settle ≈ 212 px EN / 202 px TR, Solve ≈ 106 px EN / 136 px TR), so fixed slots must be sized for
    the wider of the two.

## Why the interface feels flat

1. **One plane.** Page, cards, tables, graph and fraud desk share the same paper tone (`#F4F0E6` vs `#FBF8F1`, 2 %
   apart) and the same 1 px `rule` border. With no surface below the paper and no elevation, nothing sits above
   anything else; the eye has no order to follow (`cluster-1440x900.png`).
2. **No hero.** The most important figure on the cluster, €199,000, stands alone at the left with two buttons floating
   at the far right and 600 px of nothing between them. The graph that explains it is 1,000 px further down. On the
   welcome screen the knot illustration is 112 px wide next to a 40 px headline, and the right 40 % of the screen is
   empty (`welcome-1440x900.png`).
3. **Every label is the same uppercase 12 px tracked text.** Masthead, nav, table heads, slider labels, badges and the
   fraud counter all use it, so the hierarchy collapses into one voice. It is also the most common "template" tell.
4. **Monotone ink.** Near-black `#1C1B19` on beige with one green: the palette has no temperature contrast. Texture is
   a 3 % noise that does not show on video.
5. **The graph is a diagram, not an object.** Thin lines on the same paper, small seals, labels in boxes, the library
   attribution. The one visual metaphor of the product (ropes that untie) is drawn as a technical chart.
6. **Motion has nowhere to land.** The closing animation, the stamps and the count-up are well specified, but they
   happen in small elements spread over a long page, so a 1080p video frame shows little of them at once.

## Screenshots

`docs/design/baseline/<fixture>-<width>x<height>[-tr].png`, fixtures: `welcome`, `cluster-upload`, `cluster`,
`round-1-closing` (Solve, then Settle, photographed after the closing animation), `round-1-settled`, `round-2-budgets`,
`round-2-slider` (slider moved to 30 %), `round-2-settled`, `fraud-desk` (after a BudgetDeficit rejection), `audit`
(round 2, every check verified), `loading`, `error` (Create new cluster refused by the server), `devnet-slow`,
`start-over` (dialog open).
