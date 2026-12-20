#!/usr/bin/env python3
"""Observations 'Precip type' radar: MRMS surface precipitation type class mapping guard (12-19-2026, Benjamin pt4284u).

NOAA MRMS Surface Precipitation Type (conus_pcpn_typ) classes, as drawn by the NCEP WMS legend:
  WS warm stratiform rain (4,80,164) | S snow (200,200,200) | C convective rain (255,50,50) | H hail (150,0,150)
  CS cool stratiform RAIN (110,255,255) | ST tropical stratiform rain (0,249,0) | CT tropical convective rain (0,151,0)
Every class except snow is liquid precipitation, so the Observations precip-type radar must paint CS as Rain, never as Mixed
(before 12-19 CS was painted Mixed, so plain rain at 33-41 F, e.g. Portland / Salem / Walla Walla / Lewiston, showed pink/purple).
Static check of the WebGL classifier in web/forecast/obs/obsimg.js (the file the fast site build copies to public/obs/)."""
import re, sys, pathlib
root = pathlib.Path(__file__).resolve().parents[2]
src = (root / "web/forecast/obs/obsimg.js").read_text()
i0 = src.find("if(flagged){float ds=")
i1 = src.find("float a=", i0) if i0 >= 0 else -1
m = src[i0:i1] if i0 >= 0 and i1 > i0 else None
if not m:
    print("FAIL: precip-type classifier block not found in obsimg.js"); sys.exit(1)
blk = m
fails = []
if "vec3(110.,255.,255.)" not in blk:
    fails.append("cool stratiform reference colour (110,255,255) missing from classifier")
if re.search(r"k\s*=\s*1(\.|;)", blk):
    fails.append("classifier assigns Mixed (k=1): MRMS has no mixed class; cool stratiform is cool stratiform rain")
if not re.search(r"if\s*\(\s*ds<=dm\s*&&\s*ds<=dr\s*\)\s*\{\s*k\s*=\s*2\.?\s*;?\s*\}", blk):
    fails.append("snow rule (snow grey -> k=2) missing or changed")
leg = re.search(r"const PT_KEY = (\[.*?\]);", src, re.S)
if not leg or '"Mixed"' not in leg.group(1) or "Sleet" in leg.group(1):
    fails.append("precip-type key must label the pink/purple row 'Mixed' (never 'Sleet / mix')")
if fails:
    print("FAIL obs precip-type classes:"); [print("  - " + f) for f in fails]; sys.exit(1)
print("PASS obs precip-type classes: snow -> Snow, warm/cool stratiform, convective, hail, tropical -> Rain; no MRMS class painted Mixed")
