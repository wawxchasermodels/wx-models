#!/usr/bin/env python3
"""01-01-2027 (Benjamin 12-31-2026 1:41 PM PT "Yeah just do zoomable"): county lines + county names for the Zoomable view only.

Source: tools/wa_maps/assets/basemap/cb_2023_us_county_500k.pkl (US Census Bureau cartographic boundaries, 1:500,000;
WA, OR, ID, MT, WY, CO, UT, NV, CA, ND, SD, NE, KS, AK).
Output: tools/fast/site/slayers/zoom/data/counties.json, loaded lazily by slayers/zoom/counties.js.
  lines:  shared county borders once each (state borders are left out: the map already draws its own state lines)
  labels: [name, lon, lat, size] with the name point inside the county and size = sqrt(area) in degrees
Coordinates rounded to 3 decimals (~100 m), simplified for a light download.
"""
import json, pickle, sys
from pathlib import Path
from shapely.geometry import LineString, MultiLineString
from shapely.ops import unary_union, linemerge

ROOT = Path(__file__).resolve().parents[3]
SRC = ROOT / "tools/wa_maps/assets/basemap/cb_2023_us_county_500k.pkl"
OUT = ROOT / "tools/fast/site/slayers/zoom/data/counties.json"
TOL = float(sys.argv[1]) if len(sys.argv) > 1 else 0.004
ND = 3

rows = pickle.load(open(SRC, "rb"))
by_state = {}
from shapely import coverage_simplify
from shapely.geometry import MultiPolygon
for st in sorted({p["STUSPS"] for p, _ in rows}):
    gs = [g.buffer(0) for p, g in rows if p["STUSPS"] == st]
    # simplify each state's counties together so shared borders stay identical (no slivers / double lines)
    polys = []
    for g in gs:
        polys += [g] if g.geom_type == "Polygon" else list(g.geoms)
    simp = coverage_simplify(polys, TOL, simplify_boundary=True)
    by_state[st] = list(simp)
for p, g in []:
    pass

def parts(geom):
    if geom.is_empty:
        return []
    if isinstance(geom, LineString):
        return [geom]
    if hasattr(geom, "geoms"):
        out = []
        for g in geom.geoms:
            out += parts(g)
        return out
    return []

lines = []
for st, gs in by_state.items():
    merged = unary_union([g.boundary for g in gs])          # county borders, shared edges once
    states = unary_union(gs).boundary                        # the state's own outline = state / country / coast borders
    inner = merged.difference(states.buffer(1e-6))
    try:
        inner = linemerge(inner)
    except Exception:
        pass
    for ln in parts(inner):
        cs = []
        for x, y in ln.coords:
            q = [round(x, ND), round(y, ND)]
            if not cs or cs[-1] != q:
                cs.append(q)
        if len(cs) >= 2:
            lines.append(cs)

labels = []
for p, g in rows:
    gg = g if g.geom_type == "Polygon" else max(g.geoms, key=lambda q: q.area)
    pt = gg.representative_point()
    size = (g.area ** 0.5)
    labels.append([p["NAME"], round(pt.x, ND), round(pt.y, ND), round(size, 3), p["STUSPS"]])
labels.sort(key=lambda r: -r[3])

data = {"v": 1, "src": "US Census Bureau cb_2023_us_county_500k", "lines": lines,
        "labels": [[n, x, y, s] for n, x, y, s, st in labels]}
OUT.write_text(json.dumps(data, separators=(",", ":"), ensure_ascii=False))
print(OUT, OUT.stat().st_size, "bytes; lines", len(lines), "pts", sum(len(l) for l in lines), "labels", len(labels))
