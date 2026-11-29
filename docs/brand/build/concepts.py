import os, math
import os.path
OUT=os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'concepts')
INK='#1F2633'
SW=4.5
def svg(body, sw=SW):
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none" stroke="{INK}" stroke-width="{sw}" stroke-linecap="round" stroke-linejoin="round">{body}</svg>\n'
KNOT=("M26.7 15.6 C21.7 15.1,19.9 12.1,19.2 8.1 L18.8 7.1 L18.3 6.2 L17.7 5.3 L16.9 4.5 L16.1 3.7 L15.1 3.0 L14.1 2.5 L13.1 2.0 L12.1 1.7 L11.0 1.5 L10.0 1.4 L9.1 1.5 L8.2 1.6 L7.4 1.9 L6.8 2.3 L6.3 2.8 L5.9 3.4 L5.7 4.0 L5.7 4.6 L5.8 5.3 L6.2 6.0 L6.7 6.6 L7.3 7.3 L8.1 7.9 L9.0 8.4 L10.1 8.8 L11.2 9.2 L12.4 9.5 L13.7 9.6 L15.0 9.7 L16.3 9.6 L17.6 9.5 L18.8 9.2 L19.9 8.8 L21.0 8.4 L21.9 7.9 L22.7 7.3 L23.3 6.6 L23.8 6.0 L24.1 5.3 L24.3 4.6 L24.3 4.0 L24.1 3.4 L23.7 2.8 L23.2 2.3 L22.6 1.9 L21.8 1.6 L20.9 1.5 L20.0 1.4 L19.0 1.5 L17.9 1.7 L16.9 2.0 L15.9 2.5 L14.9 3.0 L13.9 3.7 L13.1 4.5 L12.3 5.3 L11.7 6.2 L11.2 7.1 L10.8 8.1 C10.1 12.1,8.3 15.1,3.3 15.6")
def pent():
    c=(32,30); r=20
    pts=[(c[0]+r*math.cos(math.radians(a)), c[1]+r*math.sin(math.radians(a))) for a in (-90,-18,54,126,198)]
    p=lambda i: f'{pts[i][0]:.1f} {pts[i][1]:.1f}'
    edges=''.join(f'<path d="M{p(i)} L{p((i+1)%5)}"/>' for i in (3,4,0,1))
    dots=''.join(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="4.2" fill="{INK}" stroke="none"/>' for x,y in pts)
    # released rope: from node 2 hangs straight right
    rule='<path d="M6 57 H58"/>'
    return edges+dots+rule
C={
 '01-knot-to-line': f'<g transform="translate(2 13) scale(2)" stroke-width="{SW/2}"><path d="{KNOT}"/></g>',
 '02-loop-on-rule': '<path d="M6 50 H32 A17 17 0 0 0 32 16 A17 17 0 0 0 32 50 H58"/>',
 '03-pentagon-released': pent(),
 '04-open-u-on-rule': '<path d="M18 9 V29 A14 14 0 0 0 46 29 V9"/><path d="M8 55 H56"/>',
 '05-loop-double-rule': '<path d="M6 44 H24 C36 44 42 34 38 24 C34 14 20 16 22 28 C24 40 40 44 58 44"/><path d="M6 53 H58" stroke-width="2.5"/>',
 '06-stamp-seal': f'<circle cx="32" cy="32" r="27" stroke-width="3.2"/><circle cx="32" cy="32" r="22" stroke-width="1.6"/><path d="M15 40 H32 A8.5 8.5 0 0 0 32 23 A8.5 8.5 0 0 0 32 40 H49" stroke-width="3.6"/>',
 '07-net-bars': '<path d="M8 16 H54 M47 10 L54 16 L47 22"/><path d="M42 32 H10 M17 26 L10 32 L17 38"/><path d="M8 49 H24" stroke-width="7" stroke-linecap="butt"/><path d="M8 57 H56" stroke-width="1.8"/>',
 '08-un-rope-to-line': '<path d="M7 16 V31 A8.5 8.5 0 0 0 24 31 V27 A8.5 8.5 0 0 1 41 27 V42 Q41 48 47 48 H58"/>',
 '09-loop-opened': '<path d="M32 32 C26 22 8 20 8 32 C8 44 26 42 32 32 C38 22 46 22 58 22"/>',
 '10-seal-monogram-u': '<circle cx="32" cy="32" r="27" stroke-width="3.2"/><path d="M21 21 V34 A11 11 0 0 0 43 34 V21 M43 34 V44" stroke-width="5"/>',
}
names={
 '01-knot-to-line':'Overhand knot (current mark)',
 '02-loop-on-rule':'Loop on the rule',
 '03-pentagon-released':'Pentagon, one rope released',
 '04-open-u-on-rule':'Open u over the rule',
 '05-loop-double-rule':'Loop over the double rule',
 '06-stamp-seal':'Stamp seal',
 '07-net-bars':'Net bars',
 '08-un-rope-to-line':'"un" rope into a line',
 '09-loop-opened':'Figure-eight opened',
 '10-seal-monogram-u':'Seal monogram u',
}
os.makedirs(OUT,exist_ok=True)
for k,b in C.items():
    open(f'{OUT}/{k}.svg','w').write(svg(b))
import json; json.dump(names, open(os.path.join(OUT, "names.json"), "w"), indent=1)
