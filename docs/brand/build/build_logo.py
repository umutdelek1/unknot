"""Builds the Unknot mark, lockup, favicon sources and the masthead geometry.

Usage: python3 build_logo.py <fraunces-italic-variable.woff2|ttf> <out-dir>
Needs: fonttools, brotli, uharfbuzz (pip). The wordmark is Fraunces (SIL OFL 1.1) at wght 600, opsz 36, SOFT 0,
italic, converted to outlines so the SVG files need no font. Geometry is in the comments of each function.
"""
import json, os, sys
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.boundsPen import BoundsPen
import uharfbuzz as hb

INK, PAPER = "#1F2633", "#F8F5EE"


def num(v):
    return ("%.2f" % v).rstrip("0").rstrip(".")


def rope(x0, x1, x2, top, base, line, rt, end, arch_lift=0.0):
    """The rope writes "u" (stems x0, x1) and "n" (stems x1, x2) and is then pulled straight.

    The u bowl sits on `base`; the n's right stem goes on down to `line`, turns with radius `rt` and runs straight to
    `end`. `arch_lift` raises the n's arch a little so its round top lines up optically with the flat stem caps.
    """
    r, r2 = (x1 - x0) / 2, (x2 - x1) / 2
    a = top + r2 - arch_lift
    return (
        f"M{num(x0)} {num(top)} V{num(base - r)} A{num(r)} {num(r)} 0 0 0 {num(x1)} {num(base - r)} "
        f"V{num(a)} A{num(r2)} {num(r2)} 0 0 1 {num(x2)} {num(a)} "
        f"V{num(line - rt)} A{num(rt)} {num(rt)} 0 0 0 {num(x2 + rt)} {num(line)} H{num(end)}"
    )


def knotted_tail(start, line, end, loop):
    """The tail before it is untied: the same rope with one loop on the line, drawn from the far end back to the n's
    foot, so that erasing it with stroke-dashoffset clears the foot first while the straight line is drawn outwards."""
    c = start + (end - start) * 0.5  # where the loop sits on the line
    return (
        f"M{num(end)} {num(line)} H{num(c + loop * 0.9)} "
        f"C{num(c - loop * 0.9)} {num(line)} {num(c - loop * 1.1)} {num(line - loop * 2)} {num(c)} {num(line - loop * 2)} "
        f"C{num(c + loop * 1.1)} {num(line - loop * 2)} {num(c + loop * 0.9)} {num(line)} {num(c - loop * 0.9)} {num(line)} "
        f"H{num(start)}"
    )


# Master, 64 grid (64 px and up). Stroke 5.5. Bounds 2.5..61.5 x 13.25..50.75: centred on 32.
MASTER = dict(x0=5.25, x1=18.75, x2=32.25, top=16, base=40, line=48, rt=6, end=58.75, arch_lift=0.6)
MASTER_SW = 5.5
# 32 px: stroke 3, stems and the line on pixel centres (.5), so every straight edge lands on a pixel boundary.
P32 = dict(x0=3.5, x1=10.5, x2=17.5, top=8.5, base=19.5, line=23.5, rt=3, end=28.5, arch_lift=0)
P32_SW = 3
# 16 px: stroke 2, stems on whole pixels (edges on pixel boundaries), bowls reduced to radius 2.
P16 = dict(x0=2, x1=6, x2=10, top=4, base=9, line=12, rt=2, end=14, arch_lift=0)
P16_SW = 2
# In the lockup the rope is a little lighter than in the symbol (0.10 em), close to the wordmark's heavy strokes.
LOCKUP_SW = 10


def svg(d, sw, vb, color=INK, bg=None, extra_paths=(), title="Unknot"):
    w, h = vb[2], vb[3]
    rect = f'<rect x="{num(vb[0])}" y="{num(vb[1])}" width="{num(w)}" height="{num(h)}" fill="{bg}"/>' if bg else ""
    paths = "".join(f'<path d="{p}"/>' for p in (d, *extra_paths))
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{" ".join(num(v) for v in vb)}" role="img" aria-label="{title}">'
        f'{rect}<g fill="none" stroke="{color}" stroke-width="{num(sw)}" stroke-linecap="round" stroke-linejoin="round">'
        f"{paths}</g></svg>\n"
    )


def wordmark(font_path, text="unknot", opsz=36, tracking=-10):
    """Outlines of `text`, shaped with HarfBuzz; units of the font (2000/em), y up, baseline 0. Returns (d, bounds, advance)."""
    f = TTFont(font_path)
    f.flavor = None
    inst = instantiateVariableFont(f, {"opsz": opsz, "wght": 600, "SOFT": 0})
    tmp = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".wordmark.ttf")
    inst.save(tmp)
    blob = hb.Blob.from_file_path(tmp)
    font = hb.Font(hb.Face(blob))
    buf = hb.Buffer()
    buf.add_str(text)
    buf.guess_segment_properties()
    hb.shape(font, buf, {"kern": True, "liga": False})
    glyf = TTFont(tmp).getGlyphSet()
    order = TTFont(tmp).getGlyphOrder()
    pen = SVGPathPen(glyf)
    bp = BoundsPen(glyf)
    x = 0
    for info, pos in zip(buf.glyph_infos, buf.glyph_positions):
        name = order[info.codepoint]
        # flip y (SVG is y down); tracking in font units
        glyf[name].draw(TransformPen(pen, (1, 0, 0, -1, x + pos.x_offset, -pos.y_offset)))
        glyf[name].draw(TransformPen(bp, (1, 0, 0, -1, x + pos.x_offset, -pos.y_offset)))
        x += pos.x_advance + tracking
    os.remove(tmp)
    return pen.getCommands(), bp.bounds, x - tracking


def lockup(font_path, color=INK):
    """Symbol + wordmark. The rope's straight line sits on the wordmark's baseline and its top on the ascender of "k",
    so the line the knot opens into is the line the word stands on. Units: 1 = 1/100 em of the wordmark."""
    d, (bx0, by0, bx1, by1), adv = wordmark(font_path)
    em = 2000
    k = 100 / em  # font units -> lockup units
    asc = -by0 * k  # height of the ascender (top of "k"/"t") above the baseline, in lockup units
    m = MASTER
    # The rope's top edge meets the ascender; the line's lower edge sits on the baseline plus the letters' overshoot
    # (the bottom of "u", "o"), so rope and word stand on the same line.
    mark_sw = LOCKUP_SW
    overshoot = by1 * k
    s = (asc + overshoot - mark_sw) / (m["line"] - m["top"])
    ox = -m["x0"] * s + mark_sw / 2  # mark's left edge at x = 0
    oy = overshoot - mark_sw / 2 - m["line"] * s  # line's lower edge at the overshoot
    mark_w = m["end"] * s + ox + mark_sw / 2
    gap = 22  # 0.22 em between the end of the rope and the wordmark
    wx = mark_w + gap - bx0 * k
    left, right = 0, wx + bx1 * k
    top, bottom = -asc, overshoot
    vb = (left, top, right - left, bottom - top)
    t = lambda key: m[key] * s + ox
    u = lambda key: m[key] * s + oy
    mark = rope(t("x0"), t("x1"), t("x2"), u("top"), u("base"), u("line"), m["rt"] * s, t("end"), m["arch_lift"] * s)
    svgtxt = (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{" ".join(num(v) for v in vb)}" role="img" aria-label="Unknot">'
        f'<path d="{mark}" fill="none" stroke="{color}" stroke-width="{num(mark_sw)}" stroke-linecap="round" stroke-linejoin="round"/>'
        f'<path d="{d}" fill="{color}" transform="translate({num(wx)} 0) scale({k})"/></svg>\n'
    )
    foot = t("x2") + m["rt"] * s
    info = dict(
        scale=s, stroke=mark_sw, mark_width=mark_w, gap=gap, ascender=asc, viewBox=vb, text_x=wx,
        body=rope(t("x0"), t("x1"), t("x2"), u("top"), u("base"), u("line"), m["rt"] * s, foot, m["arch_lift"] * s),
        line=f"M{num(foot)} {num(u('line'))} H{num(t('end'))}",
        knot=knotted_tail(foot, u("line"), t("end"), 13),
    )
    return svgtxt, info


def main(font_path, out):
    os.makedirs(out, exist_ok=True)
    m = rope(**MASTER)
    vb64 = (0, 0, 64, 64)
    files = {
        "unknot-symbol.svg": svg(m, MASTER_SW, vb64),
        "unknot-symbol-reversed.svg": svg(m, MASTER_SW, vb64, color=PAPER),
        "unknot-symbol-32.svg": svg(rope(**P32), P32_SW, (0, 0, 32, 32)),
        "unknot-symbol-16.svg": svg(rope(**P16), P16_SW, (0, 0, 16, 16)),
        # tiles: ink mark on paper, for favicon.ico and the apple touch icon (iOS rounds the corners itself)
        "tile-16.svg": svg(rope(**P16), P16_SW, (0, 0, 16, 16), bg=PAPER),
        "tile-32.svg": svg(rope(**P32), P32_SW, (0, 0, 32, 32), bg=PAPER),
        "tile-48.svg": svg(m, MASTER_SW, (-8, -8, 80, 80), bg=PAPER),
        "tile-180.svg": svg(m, MASTER_SW, (-14, -14, 92, 92), bg=PAPER),
    }
    # icon.svg: transparent, ink in a light browser chrome and paper in a dark one
    files["icon.svg"] = (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">'
        f"<style>path{{stroke:{INK}}}@media (prefers-color-scheme:dark){{path{{stroke:{PAPER}}}}}</style>"
        f'<path d="{m}" fill="none" stroke-width="{num(MASTER_SW)}" stroke-linecap="round" stroke-linejoin="round"/></svg>\n'
    )
    lk, info = lockup(font_path)
    files["unknot-lockup.svg"] = lk
    files["unknot-lockup-reversed.svg"] = lockup(font_path, PAPER)[0]
    for name, text in files.items():
        with open(os.path.join(out, name), "w") as fh:
            fh.write(text)
    ts = os.path.join(out, "logo-geometry.ts")
    with open(ts, "w") as fh:
        vb = " ".join(num(v) for v in info["viewBox"])
        fh.write(
            "// Generated by docs/brand/build/build_logo.py from the lockup geometry; edit that script, not this file.\n"
            "// Units: 1 = 1/100 em of the wordmark. The rope's straight line sits on the wordmark's baseline (y = 0).\n"
            f'export const LOCKUP_VIEWBOX = "{vb}";\n'
            f"export const LOCKUP_WIDTH = {num(info['viewBox'][2])};\n"
            f"export const LOCKUP_HEIGHT = {num(info['viewBox'][3])};\n"
            f"export const ROPE_STROKE = {num(info['stroke'])};\n"
            f"export const WORDMARK_X = {num(info['text_x'])};\n"
            "/** The rope writing \"un\", up to the foot of the n. */\n"
            f'export const ROPE_BODY = "{info["body"]}";\n'
            "/** The straight line the rope is pulled into. */\n"
            f'export const ROPE_LINE = "{info["line"]}";\n'
            "/** The same stretch of rope with a loop in it, drawn from the far end back to the foot. */\n"
            f'export const ROPE_KNOT = "{info["knot"]}";\n'
        )
    geo = dict(
        master=dict(d=m, stroke=MASTER_SW, viewBox=vb64),
        lockup={k: v for k, v in info.items() if k not in ("body", "line", "knot")},
    )
    with open(os.path.join(out, "geometry.json"), "w") as fh:
        json.dump(geo, fh, indent=1)
    print(json.dumps(geo["lockup"], indent=1))


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
