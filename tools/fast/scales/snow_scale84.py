#!/usr/bin/env python3
"""Snow key to 84 in (Benjamin t3305u, 11-21-26 4:20 PM PT: "keep the colors, increase it to 84 at the high end, add more
transitional colors ... every snow product"). One generator for both snow color families on the site; prints the JSON that is
pasted into site/viewer.js (SNOW_84) and site/wamaps.js (SNOW84_B), and is imported by tools/wa_maps/snow_map.py (WA graphics).

A) Model-site snowfall key (manifest products snow/snow1..48/kuchera/kuch6..48/esnow*/nsnow*; every model): the same 9 anchor
   colors in the same order (menu_maps.SNOW_ANCH). 0.1-10 in anchors stay where they were; the upper anchors are stretched so the
   top color lands on 84 (15->18, 24->30, 36->54, 48->84, even in log inches). 38 bins (was 15), colors blended between the anchors
   in OKLab (smooth, no muddy mid tones), bin color = blend at the bin middle. 84+ = the top anchor color.
B) WA graphics / WA forecast map key (snow_map.py PEDGES/PCOLS, wamaps.js SNOW/SNOD): every existing band keeps its color at its
   value; each band is split in two, the upper half drawn halfway (OKLab) to the next color; new 72-78 / 78-84 steps blend the
   60-72 grey toward the white top, which now starts at 84 (was 72). Labels stay on the old numbers plus 84+.
"""
import json, sys

def _lin(c): c /= 255.0; return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
def _gam(c): c = 12.92 * c if c <= 0.0031308 else 1.055 * c ** (1 / 2.4) - 0.055; return max(0, min(255, round(c * 255)))
def to_oklab(rgb):
    r, g, b = (_lin(x) for x in rgb)
    l = (0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b) ** (1 / 3)
    m = (0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b) ** (1 / 3)
    s = (0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b) ** (1 / 3)
    return (0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s, 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
            0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s)
def from_oklab(L):
    l = (L[0] + 0.3963377774 * L[1] + 0.2158037573 * L[2]) ** 3
    m = (L[0] - 0.1055613458 * L[1] - 0.0638541728 * L[2]) ** 3
    s = (L[0] - 0.0894841775 * L[1] - 1.2914855480 * L[2]) ** 3
    return (_gam(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s), _gam(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
            _gam(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s))
def mix(a, b, t): A, B = to_oklab(a), to_oklab(b); return from_oklab([x + (y - x) * t for x, y in zip(A, B)])
hx = lambda c: "#%02x%02x%02x" % tuple(c)
rgb = lambda h: tuple(int(h[i:i + 2], 16) for i in (1, 3, 5))

# ---- A) model-site key
OLD_A_LEVELS = [0.1, 0.5, 1, 2, 3, 4, 6, 8, 10, 12, 15, 18, 24, 30, 36, 48]
OLD_A_ANCH = [(0.1, "#e3eef9"), (1, "#9cc7ea"), (3, "#4f8fd6"), (6, "#2c4fae"), (10, "#5a2f9e"), (15, "#9b3fb0"), (24, "#d77fc4"),
              (36, "#f2c6dc"), (48, "#fbe9f0")]
A_ANCH = [(0.1, "#e3eef9"), (1, "#9cc7ea"), (3, "#4f8fd6"), (6, "#2c4fae"), (10, "#5a2f9e"), (18, "#9b3fb0"), (30, "#d77fc4"),
          (54, "#f2c6dc"), (84, "#fbe9f0")]
A_LEVELS = [0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 2.5, 3, 3.5, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13.5, 15, 16.5, 18, 20, 22, 24, 27, 30, 33, 36,
            40, 44, 48, 54, 60, 66, 72, 78, 84]
A_TICKS = [0.1, 1, 2, 3, 4, 6, 8, 10, 12, 15, 18, 24, 30, 36, 48, 60, 72, 84]
def at(anch, v):
    if v <= anch[0][0]: return rgb(anch[0][1])
    for (a, ca), (b, cb) in zip(anch, anch[1:]):
        if v <= b: return mix(rgb(ca), rgb(cb), (v - a) / (b - a))
    return rgb(anch[-1][1])
def scale_a():
    mids = [(a + b) / 2 for a, b in zip(A_LEVELS, A_LEVELS[1:])]
    return dict(levels=[float(x) for x in A_LEVELS], colors=[hx(at(A_ANCH, v)) for v in mids], ticks=[float(t) for t in A_TICKS],
                over=A_ANCH[-1][1], under=None)

# ---- B) WA graphics key
OLD_B_EDGES = [0.1, 1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 18, 21, 24, 30, 36, 42, 48, 60, 72]
OLD_B_COLS = [(190, 215, 240), (140, 185, 235), (90, 150, 225), (50, 110, 205), (30, 75, 175), (25, 45, 140), (105, 75, 185), (140, 85, 205),
              (175, 95, 215), (205, 90, 200), (225, 75, 165), (240, 105, 160), (250, 140, 185), (250, 175, 210), (245, 205, 230), (255, 230, 242),
              (238, 238, 250), (205, 205, 222), (170, 170, 192), (255, 255, 255)]
B_MID = {0.1: 0.5}   # split points (default = arithmetic middle); 0.1-1 splits at 0.5
def scale_b():
    """edges (lower edge of each band, last = top band start) / cols / labels; 84+ white."""
    E0 = OLD_B_EDGES[:-1] + [72, 84]                      # 72-84 replaces 72+ ; 84+ is the new top band
    C0 = OLD_B_COLS[:-1]                                    # band colors 0.1 .. 60-72 unchanged
    top = OLD_B_COLS[-1]
    E, C, L = [], [], []
    for i in range(len(C0)):
        a, b = E0[i], E0[i + 1]; nxt = C0[i + 1] if i + 1 < len(C0) else None
        E.append(a); C.append(C0[i]); L.append("" if i == 0 else "%g" % a)
        mid = B_MID.get(a, (a + b) / 2); nc = mix(C0[i], nxt, 0.5) if nxt else mix(C0[i], top, 1 / 3.0)
        E.append(mid); C.append(nc); L.append("")
    # 72-84: two steps from the 60-72 grey toward white (72-78, 78-84), then 84+ white
    E += [72, 78]; C += [mix(C0[-1], top, 0.55), mix(C0[-1], top, 0.8)]; L += ["72", ""]
    E.append(84); C.append(top); L.append("84+")
    # (the 60-72 band's upper half, 66-72, is the first step toward white; 60-66 keeps the old grey)
    return dict(edges=[float(x) for x in E], cols=[list(c) for c in C], labs=L)

if __name__ == "__main__":
    out = dict(a=scale_a(), b=scale_b())
    json.dump(out, sys.stdout, separators=(",", ":")) if "--compact" in sys.argv else json.dump(out, sys.stdout, indent=1)
