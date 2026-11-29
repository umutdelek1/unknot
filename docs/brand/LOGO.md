# Unknot logo

The mark is one rope. It writes **"un"** and is then pulled into a straight line: the knot that would follow "un" is
already gone, and the rope's wave (down, up, down: debts running both ways) nets out into the single line that
moves. In the lockup that line is the baseline the word `unknot` stands on.

![Final set](final-set.png)

## 1. Concepts

Ten single-colour concepts, each drawn on a 64 grid with the same 4.5 stroke (`concepts/*.svg`, generator
`build/concepts.py`). The contact sheet shows each at 128, 64, 32 and 16 px, on paper and reversed on ink, plus the
16 px raster enlarged four times.

![Contact sheet](concepts.png)

| # | Concept | Idea |
| --- | --- | --- |
| 01 | Overhand knot (previous mark) | The knot from DESIGN §6, which opens into a line |
| 02 | Loop on the rule | A rope makes one loop and runs on along a ledger rule |
| 03 | Pentagon, one rope released | Five companies; one side of the loop is let go |
| 04 | Open u over the rule | A "u" as an open loop, above a ledger rule |
| 05 | Loop over the double rule | A loop in the rope over the bookkeeper's double rule ("this adds up") |
| 06 | Stamp seal | A double-ring stamp holding a small loop on a line |
| 07 | Net bars | Two opposite debts and the short bar that is their difference |
| 08 | "un" rope into a line | One rope writes "un" and runs out straight |
| 09 | Figure-eight opened | A figure-eight whose second loop has been pulled straight |
| 10 | Seal monogram u | A "u" in a seal ring |

## 2. Scores

1 = poor, 5 = strong. **16 px**: legible as a favicon (judged on the enlarged 16 px raster). **Silhouette**: recognisable
as a shape, not confused with a generic icon. **Story**: tells "untie / net out" without a caption. **DESIGN.md**: fits
the ledger, paper and ink system (§1, §6, §11). **1-colour**: works in one colour and reversed with no change.
**Original**: unlike existing brand marks, Solana's logo and common icon shapes, as far as a designer's knowledge goes
(no trademark search was possible from this session).

| # | Concept | 16 px | Silhouette | Story | DESIGN.md | 1-colour | Original | **Total** |
| --- | --- | :-: | :-: | :-: | :-: | :-: | :-: | :-: |
| 01 | Overhand knot | 2 | 3 | 4 | 4 | 4 | 4 | **21** |
| 02 | Loop on the rule | 4 | 2 | 2 | 4 | 5 | 3 | **20** |
| 03 | Pentagon released | 3 | 2 | 3 | 3 | 4 | 2 | **17** |
| 04 | Open u over the rule | 5 | 3 | 2 | 4 | 5 | 2 | **21** |
| 05 | Loop over double rule | 2 | 3 | 4 | 5 | 4 | 4 | **22** |
| 06 | Stamp seal | 2 | 2 | 2 | 4 | 3 | 2 | **15** |
| 07 | Net bars | 3 | 1 | 3 | 2 | 5 | 1 | **15** |
| 08 | **"un" rope into a line** | 4 | 5 | 4 | 4 | 5 | 4 | **26** |
| 09 | Figure-eight opened | 3 | 4 | 5 | 4 | 5 | 3 | **24** |
| 10 | Seal monogram u | 4 | 3 | 1 | 3 | 5 | 1 | **17** |

Reasoning, briefly:

- **01** carries the story but has seven crossings in 30 px; at 16 px it fills in to a blot (reads as a bow or pretzel).
- **02** is clear at 16 px but reads as a circle on a line (a coin, a sun on the horizon); the crossing that makes it a
  rope disappears where the circle meets the line.
- **03** reads as a house or a generic "network" icon; dots on a pentagon are common in network and crypto marks.
- **04** is the cleanest at 16 px, but a U over a bar is a magnet or a "u" with an underline; nothing in it unties.
- **05** is the best fit to the ledger idea, but the loop and two rules merge into grey at 16 px.
- **06** loses its inner content below 32 px; ringed seals are everywhere.
- **07** is the "swap" icon of every banking app.
- **08** keeps one stroke, a distinctive shape that holds at 16 px, a hint of the name ("un"), and a story you can tell in
  one sentence. Risk: at a glance it can read as a waveform; the round bowls and the long tail keep it apart.
- **09** tells the story best, but its wide, thin shape is small in a square favicon and close to infinity-loop marks.
- **10** says nothing about netting; "u in a circle" marks are common.

**Winner by score: 08, "un" rope into a line (26).** Runner-up 09 (24).

## 3. Refinement

Iterations (screens in the session notes, values in `build/build_logo.py`):

1. **Letters on one baseline, short tail**: read as "uL" or a square wave; the tail was a foot, not a line.
2. **Long tail on the baseline:** the line read as a line, but the n's foot and the line made an "L" corner.
3. **The n's right stem drops 8 units below the u's baseline before it turns** (kept): the "u" and "n" read as letters,
   and the line below reads as the rule the rope is pulled onto.
4. **Optical balance:** the n's arch is lifted 0.6 units so its round top lines up with the flat caps of the stems
   (round shapes look lower than flat ones at the same height); the bowls were widened from radius 6.5 to 6.75 so the
   counters stay open at stroke 5.5; one corner radius (6) for the turn into the line, close to the bowl radius, so the
   rope bends the same way everywhere. The mark is centred on the 64 grid (bounds 2.5–61.5 × 13.25–50.75).
5. **Pixel-snapped small sizes:** a 32 px drawing (stroke 3, stems and the line on pixel centres, so every straight edge
   lands on a pixel boundary) and a 16 px drawing (stroke 2, stems on whole pixels, bowls radius 2). The review sheet
   shows the master scaled to 16 and 32 px next to them: the master goes grey at 16 px, the snapped versions stay
   black. They are used for `favicon.ico`.
6. **Checked at 16, 32, 64, 180 and 512 px** on paper, desk, ink, white and black (`final-set.png`).

### Brand designer review, and what changed

- *"The lockup says 'un' twice: the symbol and the word are the same height, so it reads 'UN unknot'."* The symbol now
  runs from the wordmark's ascender to its baseline, a little taller than the lowercase, so it reads as a sign beside
  the word, not as more letters.
- *"The rope is heavier than the type."* In the lockup the rope stroke is 0.10 em, close to the heavy strokes of
  Fraunces 600; the standalone symbol keeps its bolder 5.5/64 stroke, which favicon sizes need.
- *"The line hangs below the word."* The line's lower edge now sits on the baseline plus the letters' overshoot (the
  bottom of "u" and "o"), so rope and word stand on one line.
- *"The untie animation is invisible at masthead size."* The loop in the knotted tail was enlarged from 16 to 26 units
  tall (about 6 px in the masthead).

## 4. Wordmark

Kept: lowercase `unknot` in **Fraunces 600 italic** (DESIGN §6), now with fixed settings: optical size 36,
`SOFT` 0, tracking −0.005 em, HarfBuzz kerning. The italic is the clerk's hand in the ledger, and its slant follows the
rope's pull to the right. In the app the wordmark is live text in the SVG, set in the app's own `next/font` Fraunces,
so it aligns to the rope by SVG baseline; in the brand files it is converted to outlines (Fraunces is SIL OFL 1.1).

## 5. Files

| File | Use |
| --- | --- |
| `unknot-symbol.svg` / `.png` (512) | Symbol, ink, 64 and up |
| `unknot-symbol-reversed.svg` / `.png` | Symbol, paper, for ink backgrounds |
| `unknot-symbol-32.svg` / `.png`, `unknot-symbol-16.svg` / `.png` | Pixel-snapped symbol for 32 and 16 px |
| `unknot-lockup.svg` / `.png` (1200 wide) | Symbol + wordmark, ink |
| `unknot-lockup-reversed.svg` / `.png` | Lockup, paper, for ink backgrounds |
| `og-image.png` | Copy of the Open Graph / Twitter card |
| `masthead-*.png` | The lockup in the app's masthead (1440, 390, Turkish; untie at 0, 300 and 600 ms) |

The same SVG/PNG set is in `app/public/brand/`. Next.js app router icon files in `app/app/`: `favicon.ico` (16, 32 and
48 px; the snapped drawings on paper), `icon.svg` (ink, paper when the browser is dark), `apple-icon.png` (180 px,
on paper), `opengraph-image.png` and `twitter-image.png` (1200 × 630, with `.alt.txt`).

Colours: `ink #1F2633`, `paper #F8F5EE`. One colour only; no green or red in the mark (green and red keep their meaning
in the interface). Clear space: the height of the n's arch on every side. Minimum size: 16 px symbol, 96 px wide lockup.

**Open Graph figures** come from `reference-models/demo_expected.json`: invoices sum to €199,000; `total_closed_eur`
70,900, so €128,100 remain after two rounds; round 2 `cash_used_eur` 15,400 (round 1 used none). They are labelled a
simulation on devnet.

## 6. Rebuilding

```bash
pip install fonttools brotli uharfbuzz
```

```bash
python3 docs/brand/build/build_logo.py <Fraunces-Italic-variable.woff2> <out-dir>
```

```bash
NODE_PATH="$(npm root -g)" node docs/brand/build/render.mjs <out-dir> <fonts-dir>
```

`build_logo.py` writes every SVG and `logo-geometry.ts` (copy it to `app/components/ui/`); `render.mjs` writes the PNGs,
the icon files and the OG image (`build/og.html`) and needs `fraunces-ro.woff2` and `plex-500.woff2` in `<fonts-dir>`.
`favicon.ico` is packed from the 16/32/48 px tiles with Pillow. `contact-sheet.mjs`, `review.mjs` and
`masthead.mjs` make the review images.
