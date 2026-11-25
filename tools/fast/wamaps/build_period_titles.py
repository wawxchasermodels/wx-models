"""WA Maps / Studio wafc period titles (11-25-26, Benjamin t3384u).

Rasterize Impact titles so period/max maps show the PT day range from the
window start through the window end, with no spaces around the hyphen:

  Wednesday-Thursday Possible Wind Gusts
  Wednesday Possible Wind Gusts          (single-day window)

The same rule is applied to Total Precipitation, Total Snowfall, Kuchera
Snowfall, and Snow Depth from 0". 12-hour / 24-hour products and single-day
low/high titles are unchanged. The Impact font is never served; only these
PNGs are. Static undated precip.png / snow.png / kuchera.png / snod.png are
left in place (legacy wording, no day prefix).

  python3 build_period_titles.py <site/wamaps/kit>
  KIT_VIEWS=full,west,east,passes  (default)
"""
import json, os, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFont

KIT = sys.argv[1]
IMPACT = "/workspace/usa_alerts/impact.ttf"
DAYS = ("Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday")
# (filename prefix, product wording) — wording otherwise unchanged except gusts,
# which Benjamin renamed from "Predicted Max Wind Gusts" to "Possible Wind Gusts".
PRODUCTS = (
    ("gust", "Possible Wind Gusts"),
    ("precip", "Total Precipitation"),
    ("snow", "Total Snowfall"),
    ("kuchera", "Kuchera Snowfall"),
    ("snod", "Snow Depth from 0\""),
)
# Cascade passes view only carries low/high/gust/precip/snow
PASS_PREFIXES = {"gust", "precip", "snow"}


def period_label(d0, d1=None):
    if not d1 or d0 == d1:
        return d0
    return f"{d0}-{d1}"


def period_title(word, d0, d1=None):
    return f"{period_label(d0, d1)} {word}"


def write_title(path, txt, W, H, top, size, maxw):
    s = size
    dummy = ImageDraw.Draw(Image.new("L", (10, 10)))
    while True:
        fo = ImageFont.truetype(IMPACT, s)
        bb = dummy.textbbox((0, 0), txt, font=fo)
        if bb[2] - bb[0] <= maxw or s < 40:
            break
        s -= 2
    im = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    dd = ImageDraw.Draw(im)
    bb = dd.textbbox((0, 0), txt, font=fo)
    x = (W - (bb[2] - bb[0])) / 2 - bb[0]
    y = top - bb[1]
    dd.text((x + 8, y + 8), txt, font=fo, fill=(0, 0, 0))
    dd.text((x, y), txt, font=fo, fill=(255, 255, 255))
    im.save(path, optimize=True)
    return s, bb[2] - bb[0]


def main():
    views = os.environ.get("KIT_VIEWS", "full,west,east,passes").split(",")
    for view in views:
        d = f"{KIT}/{view}"
        size = json.load(open(f"{d}/totals.json"))["title_px"]
        t = np.asarray(Image.open(f"{d}/titles/low_Saturday.png"))[..., 3]
        tys, _ = np.nonzero(t > 128)
        top = int(tys.min())
        W, H = t.shape[1], t.shape[0]
        # same fit as build_gust_titles.py / gust_map maxw
        maxw = W - 600 if (W > t.shape[0] * 1.2 or view == "full") else W - 80
        n = 0
        smallest = size
        prefixes = PRODUCTS if view != "passes" else tuple(p for p in PRODUCTS if p[0] in PASS_PREFIXES)
        for prefix, word in prefixes:
            for d0 in DAYS:
                txt = period_title(word, d0)
                s, _ = write_title(f"{d}/titles/{prefix}_{d0}.png", txt, W, H, top, size, maxw)
                smallest = min(smallest, s); n += 1
                for d1 in DAYS:
                    if d1 == d0:
                        continue
                    txt = period_title(word, d0, d1)
                    s, _ = write_title(f"{d}/titles/{prefix}_{d0}-{d1}.png", txt, W, H, top, size, maxw)
                    smallest = min(smallest, s); n += 1
        print(view, "title_px", size, "min_px", smallest, "maxw", maxw, "wrote", n)


if __name__ == "__main__":
    main()
