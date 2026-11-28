# Unknot — design direction: "The Counting-House Desk"

One committed direction for the frontend upgrade. It keeps Unknot's identity (ledger, paper, ink, stamps, ropes that
untie) and adds what the current screens lack: a surface they sit on, weight, and one memorable moment. Owner decision
(28 Nov 2026): the old bans on shadows and texture in `docs/DESIGN.md` §2, §5, §11 are lifted where they add depth.
Still banned: purple/neon, generic SaaS gradients, glassmorphism/blur, emoji, a centred generic hero, radius > 8 px.
The exact values are in `PLAN.md` §A; this file says why.

## About the research

The plan was to study stripe.press, ft.com, mercury.com, linear.app, vercel.com, are.na and klim.co.nz page by page.
None of them could be fetched from this session: the environment's network policy does not allow those hosts (ft.com
also refuses automated fetching). So this document quotes **no CSS values from those sites**. The references below
are named for what they are known for, from general design knowledge. Once the hosts are allowed they can be checked
and this section corrected; no decision below depends on an exact value taken from them.

| Reference | What we take | What we leave |
| --- | --- | --- |
| Stripe Press | The book as an object: a surface with weight, generous margins, one big typographic idea per page. | 3D book renders, dark covers. |
| Financial Times | A single paper tint the reader recognises at once; numbers set in the typeface's own tabular figures; one strong rule under the masthead. | The salmon colour itself, dense broadsheet columns. |
| Mercury | Calm banking: few colours, large figures, quiet controls, nothing shouts. | Gradient hero backgrounds, dark mode. |
| Linear / Vercel | Precision: every element aligned to a grid, crisp 1 px edges, fast and meaningful motion. | Dark-first themes, glow, gradients, glass. |
| Klim, Are.na | Type as the image: a big serif doing the work an illustration would do. | Experimental layouts that hide the data. |

## The idea in one sentence

**Unknot is an accountant's desk: sheets of ledger paper lie on a linen blotter, each sheet a little raised from the
desk and from the sheet below it, written in blue-black ink, stamped in green and red. In the middle of the desk lies a
knot of rope, and every settlement unties part of it.**

The current interface already draws the paper and the ink. It looks flat because everything is the *same* sheet:
page, cards, tables and graph share one tone, one 1 px border and no elevation, so nothing sits above anything else.
The fix is not decoration. It is the **desk**: a surface darker than the paper. Once the paper lies on something, it
can cast a shadow, stack and be lifted.

## Depth and layering (four planes)

1. **Desk** (page background): warm grey linen, `desk #DCD6C8`, with a fibre texture that runs horizontally (SVG
   `feTurbulence` with an anisotropic base frequency, 7 % multiply). It is never the background of content.
2. **Sheet** (sections: hero, ledger, upload, fraud desk, audit report): `paper #F8F5EE`, fine paper grain (4 %),
   a three-layer paper shadow (contact + near + far, ink-tinted, never grey), radius 6 px. A sheet that holds several
   pages (the hero ledger, the audit report) shows **two sheets stacked under it**: 3 px and 6 px offset edges in
   slightly darker paper tones. Physical, not a card UI.
3. **Slip** (account cards, invoice slips, budget rows, stamps' cards): `paper-raised #FDFBF6` on the sheet,
   radius 4 px, a smaller two-layer shadow. Slips lift 2 px on hover only when they are interactive.
4. **Ink** (text, ropes, stamps): no shadow, ever. Stamps and the green rope ink use `mix-blend-mode: multiply`, so the
   paper grain shows through them, the way real ink sits *in* paper and not on it.

Depth is consistent: light comes from the top, so shadows fall down (y offset only, x = 0). There are three elevations and
no more. Shadows are tinted with the ink colour (`rgb(31 38 51 / α)`), which keeps them warm on the paper instead of
dirty grey.

## Texture

- **Linen desk:** horizontal fibres, visible on a 1080p video frame but never behind text.
- **Paper grain:** the existing 3 % noise, now only on sheets (4 %), so desk and sheet read as two materials.
- **Ledger ruling:** the ledger table uses accountant's columnar-pad ruling: faint blue horizontal rules every row
  (`rule-blue`), a red double margin line at the left (`margin-red`, 1 px + 1 px with a 2 px gap), and a double rule above
  totals, the bookkeeper's sign for "this adds up".
- **Ink wear:** stamps keep the `feTurbulence` displacement filter (`INK_WEAR_FILTER`) and gain multiply blending.
- All textures are inline SVG data URIs or CSS. No image files, no new dependency.

## Colour

Paper and ink, plus one accent each for success, rejection and waiting. The current palette is close. Two changes give it
character. The ink becomes **blue-black** (`#1F2633`), the colour of iron-gall ledger ink, instead of a tinted
near-black. The desk is a separate tone.

| Token | Hex | Role |
| --- | --- | --- |
| `desk` | `#DCD6C8` | Page background (linen) |
| `desk-deep` | `#CFC8B7` | Desk under the masthead, sheet edges |
| `paper` | `#F8F5EE` | Sheets |
| `paper-raised` | `#FDFBF6` | Slips and cards on a sheet |
| `paper-sunk` | `#EFEAE0` | Inputs, selected rows, the RPC strip |
| `rule` | `#DDD5C4` | Hairlines inside sheets |
| `rule-strong` | `#B9AE96` | Table head rules, slip borders |
| `rule-blue` | `#C9D3DC` | Ledger ruling (rows) |
| `margin-red` | `#C4554A` | Ledger margin line (always at 45 % opacity) |
| `ink` | `#1F2633` | Text, figures, ropes |
| `ink-muted` | `#545963` | Secondary text |
| `ink-faint` | `#7A7C79` | "—" placeholders, disabled controls only |
| `green-ink` | `#14532D` | The one primary action, closed amounts, SETTLED, VERIFIED, rope ink |
| `green-wash` | `#E2ECE2` | Closed rows |
| `stamp-red` | `#B42318` | Program rejections only |
| `red-wash` | `#F6E3DF` | Rejected row flash |
| `amber-ink` | `#8A5A00` | Waiting: countdowns, pending |

Green stays the single accent of success and the single primary button. Red stays reserved for the chain saying no.

## Type

The families stay **Fraunces, IBM Plex Sans and IBM Plex Mono**. They are part of Unknot's identity, the settlement-notice
PDF embeds the same faces, and keeping them means no new font download and no font-metric shift during the change. What
changes is how they are used:

- **Figures are the image.** The hero amount is Fraunces at optical size 144, weight 600, **112 px** on the cluster sheet
  (was 72), letter-spacing −0.025 em, lining tabular figures. The euro sign is set 0.6 em high, raised, in `ink-muted`.
  That one move makes the first screen memorable.
- **Headings** are Fraunces 500, optical size 72, sentence case, `text-wrap: balance`.
- **Labels** stop being tracked-out capitals everywhere. Plex Sans 500 at 13 px in sentence case; small caps
  (`font-variant-caps: all-small-caps`, 0.04 em) only for table column heads, the ledger's own convention.
- **Mono** is for what a machine wrote: amounts in tables, addresses, signatures, error names. Not for decoration.
- Fonts keep `display: "swap"` with next/font's size-adjusted fallbacks: the baseline measured no font-swap shift
  (AUDIT item 18), and `optional` could leave a recorded first visit in Georgia.

## Motion

- **One orchestrated moment per screen.** On the cluster, the knot in the hero unties once. On a round, the closing
  plays. Nothing else animates on its own.
- **Physical easing.** Paper and stamps move with `cubic-bezier(0.2, 0.7, 0.2, 1)` (`ease-ink`, existing). Ink flows
  with `cubic-bezier(0.65, 0, 0.35, 1)` (`ease-flow`). No bounce, no spring overshoot except the stamp's 4 % press.
- **Durations:** hover 120 ms; lift 180 ms; stamp 180 ms; figure count 900 ms; rope ink 500 ms per cycle; knot 1200 ms.
- Only `transform`, `opacity`, `stroke-dashoffset` and `stroke-width` animate. `prefers-reduced-motion` shows end states
  at once.

## The hero

**Welcome (no cluster):** a sheet on the desk, left-aligned, on a 12-column grid. Columns 1–6 hold the headline
"Untie supply-chain debt." (Fraunces 64 px), the lead paragraph, the three numbered steps (a real sequence) and the one
green button. Columns 7–12 hold the **knot**: a large ink drawing of five company seals tied together by ten tangled
ropes, drawn as one SVG on the sheet. On load it unties into five straight ledger lines that run off the sheet's right
edge (1200 ms, once per tab; with reduced motion the lines are shown at once). The image *is* the product's promise.
It carries no figures, so it needs no data.

**Cluster:** the first sheet is the ledger's front page. Left (5 columns): the outstanding figure at 112 px, under it
"outstanding across 10 invoices", the eligibility line and the one primary action. Right (7 columns): the rope graph,
large and fixed in size, the five seals on a pentagon. The figure and the knot are one composition: the debt and its
shape, seen together above the fold at 1440 × 900 and at 1280 × 800.

## Rope graph and settle animation (1080p video)

The graph is rebuilt as plain SVG with a fixed `viewBox` (no React Flow, no `fitView`, so it can never resize or blink).
Ropes are drawn as real rope: an ink stroke with a 1 px lighter core line that suggests twist. Thickness follows the
outstanding amount, and slack increases as a rope empties. Two-way debts bow apart symmetrically, so neither covers the
other.

The closing must read on a 1080p recording, at a glance, with no narration:

1. **Focus** (240 ms): the seals of the cycle darken their ring; everything outside the cycle fades to 35 %.
2. **Ink** (500 ms): green ink runs along the cycle's ropes in walk order, one continuous stroke around the loop.
3. **Amount** (overlaps ink): each rope's label flips from the old amount to the new one, and a small green `−€9,000`
   rises 8 px and fades (600 ms).
4. **Thin** (300 ms): ropes thin to their new width and sag. A rope closed in full turns into a dashed `rule-strong` trace.
5. **Gap** (150 ms), then the next cycle. After the last cycle the logo's knot unties, the big figure counts up and the
   SETTLED stamps land one by one (90 ms apart).

Exact coordinates, offsets and timings: `PLAN.md` §E.

## ASCII layouts

Welcome, 1440 × 900 (content 1200 px, 12 columns, 24 px gutters):

```
 desk ──────────────────────────────────────────────────────────────────────────────────────────
 ┌ masthead (on desk) ────────────────────────────────────────────────────────────────────────┐
 │ ⌇ unknot              No cluster open · devnet                 —:—:—  EN | TR   ◎ Verified │
 ╞════════════════════════════════════════════════════════════════════════════════════════════╡
   Cluster   Round   Audit
 ┌ sheet ─────────────────────────────────────────────────────────────────────────────────────┐▒
 │ Untie supply-chain debt.                       │          ◯━━━╮  ╭━━━◯                      │▒
 │ (64 px Fraunces, cols 1–6)                     │        ╭─┼─╮  ╳  ╭─┼─╮   knot unties into   │▒
 │ Lead paragraph, 2–3 lines, 60 ch               │     ◯━━╋━━╳━━━╳━━╋━━━◯  five ledger lines  │▒
 │ ─────────────────────────────────────────────  │        ╰─┼─╯  ╳  ╰─┼─╯   ──────────────▶    │▒
 │ I.   Create new cluster   one line of copy     │          ◯━━━╯  ╰━━━◯                      │▒
 │ II.  Round 1              one line of copy     │                                            │▒
 │ III. Round 2 + Fraud desk one line of copy     │                                            │▒
 │ [ Create new cluster ]  (the one green button) │                                            │▒
 │ ▏ This runs on devnet with a test token …      │                                            │▒
 └────────────────────────────────────────────────────────────────────────────────────────────┘▒
   ▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒ (shadow)
```

Cluster, 1440 × 900 (above the fold: masthead, hero sheet, top of the accounts strip):

```
 ┌ masthead ──────────────────────────────────────────────────────────────────────────────────┐
 │ ⌇ unknot           Demo cluster · BLM2…Udiy · devnet      10:00:41  EN | TR  Start over  ◎ │
 ╞════════════════════════════════════════════════════════════════════════════════════════════╡
   Cluster   Round   Audit
 ┌ hero sheet (two sheets stacked under it) ──────────────────────────────────────────────────┐
 │ Outstanding                        │             KM                                        │
 │ €199,000      (112 px, cols 1–5)   │      ZD ━━━━━━━◯━━━━━━━ RS        rope graph          │
 │ across 10 invoices                 │       ┃╲     ╱ ┃ ╲     ┃          (cols 6–12, fixed     │
 │ All invoices are eligible.         │       ┃  ╲ ╱   ┃   ╲   ┃           viewBox 720 × 440)  │
 │ [ Open round ]   Create new cluster│      LL ━━━━━━━━━━━━━━ OK                             │
 └────────────────────────────────────────────────────────────────────────────────────────────┘
 ┌ slip KM ─┐ ┌ slip RS ─┐ ┌ slip OK ─┐ ┌ slip LL ─┐ ┌ slip ZD ─┐   accounts: 5 slips in one row
 │ owes/owed│ │          │ │          │ │          │ │          │
 └──────────┘ └──────────┘ └──────────┘ └──────────┘ └──────────┘
 ┌ ledger sheet (columnar ruling, red margin) ──────────────┐ ┌ upload sheet ─────────────────┐
 │ Date  Invoice  Seller  Debtor  Debit  Credit  Outst.  Tx │ │ Drop a Peppol UBL invoice     │
 └──────────────────────────────────────────────────────────┘ └───────────────────────────────┘
```

## What this direction is not

Not a dark theme, not a dashboard of identical cards, not a gradient hero, not a newspaper pastiche with hairlines and
all-caps everywhere. The desk is the one new idea. Everything else is the existing ledger, given weight.
