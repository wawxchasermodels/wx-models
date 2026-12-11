#!/usr/bin/env python3
"""Zoomable view: extra place tiers (smaller towns, suburbs, Seattle-area neighbourhoods) shown only at closer zooms.
Source: GeoNames US dump (CC BY 4.0, https://download.geonames.org/export/dump/US.zip), Washington state only.
Never labels names in mapgen/place_exclude.py (Stimson Crossing) nor Shaker Church (Benjamin 12-09). Names that are already in
slayers/zoom/data/towns.json (within 25 km) or places.json are skipped. Output: slayers/zoom/data/places_more.json.
Usage: build_zoom_places.py US.txt"""
import json, math, sys, os
sys.path.insert(0, "/workspace/mapgen")
try:
    from place_exclude import is_excluded
except Exception:
    is_excluded = lambda n, s=None: n.lower() == "stimson crossing"
HERE = os.path.dirname(os.path.abspath(__file__))
D = os.path.join(HERE, "site/slayers/zoom/data")
EXTRA_EXCLUDE = {"shaker church", "stimson crossing"}
FAMOUS = ["Ballard", "Fremont", "Capitol Hill", "Queen Anne", "West Seattle", "Wallingford", "Green Lake", "Georgetown", "University District", "Northgate", "Magnolia", "Columbia City"]
NEIGH = FAMOUS + ["Belltown", "Beacon Hill", "Greenwood", "Lake City", "Rainier Valley", "Ravenna", "Phinney Ridge", "Crown Hill", "Madison Park", "Leschi", "Alki", "Fauntleroy", "Delridge", "South Park",
    "Roosevelt", "Eastlake", "SoDo", "Pioneer Square", "First Hill", "Interbay", "Montlake", "Madrona", "Maple Leaf", "Wedgwood", "View Ridge", "Juanita", "Kingsgate", "Wilburton", "Sand Point", "Bitter Lake",
    "Laurelhurst", "Seward Park", "South Lake Union", "Fairhaven", "Opportunity", "Veradale", "Trentwood", "Browne's Addition", "Manito", "Greenacres", "Seaview"]
def norm(s): return " ".join(s.lower().replace("-", " ").split())
def km(a, b): return 111.2 * math.hypot(a[0] - b[0], (a[1] - b[1]) * math.cos(math.radians(a[0])))
towns = json.load(open(os.path.join(D, "towns.json")))["towns"] + json.load(open(os.path.join(D, "places.json")))["places"]
have = {}
for t in towns: have.setdefault(norm(t["n"]), []).append((t["lat"], t["lon"]))
out = {}
for l in open(sys.argv[1], encoding="utf-8"):
    f = l.rstrip("\n").split("\t")
    if len(f) < 15 or f[10] != "WA" or f[6] != "P" or f[7] not in ("PPL", "PPLA", "PPLA2", "PPLX"): continue
    n, la, lo, pop, code = f[1], float(f[4]), float(f[5]), int(f[14] or 0), f[7]
    for pre in ("City of ", "Town of "):
        if n.startswith(pre): n = n[len(pre):]
    if len(n) > 24 or n.startswith("Joint Base"): continue
    k = norm(n)
    if k in EXTRA_EXCLUDE or is_excluded(n, "WA"): continue
    if any(km((la, lo), p) < 25 for p in have.get(k, [])): continue
    if code == "PPLX":
        if n not in NEIGH and pop < 3000: continue
        if n == "Broadway" or n == "Westlake" and la < 47.5: continue
        fz = 10.6 if n in FAMOUS else 11.4
    else:
        if pop < 50: continue   # 12-10 PM (Benjamin: really small communities like Verlot must show when zoomed in): populations 50-299 added as the deepest tiers
        fz = 8.6 if pop >= 8000 else 9.4 if pop >= 3000 else 10.0 if pop >= 1000 else 10.8 if pop >= 300 else 11.5 if pop >= 100 else 12.1
    key = (k, round(la, 1), round(lo, 1))
    if key in out and out[key]["pop"] >= pop: continue
    out[key] = {"n": n, "lat": round(la, 5), "lon": round(lo, 5), "pop": pop, "fz": fz, "kind": "nb" if code == "PPLX" else "sm"}
    if code != "PPLX" and pop < 300: out[key]["k"] = 0.78 if pop >= 100 else 0.7   # label size factor (towns 1.0, the extra tiers 0.88, 100-299 people 0.78, under 100 0.7): smaller place, never bigger label
# big cities for the zoomed-out (continental) view: the same label as a town, fz 0 (GeoNames populations); the page lists them with the other major cities
MAJ_CITIES = [("San Francisco", 37.77493, -122.41942, 827526), ("Los Angeles", 34.05223, -118.24368, 3820914), ("San Diego", 32.71571, -117.16472, 1404452), ("Sacramento", 38.58157, -121.4944, 513624),
    ("Las Vegas", 36.17497, -115.13722, 641903), ("Phoenix", 33.44838, -112.07404, 1650070), ("Denver", 39.73915, -104.9847, 729019), ("Albuquerque", 35.08449, -106.65114, 564559),
    ("Edmonton", 53.55014, -113.46871, 1010899), ("Winnipeg", 49.8844, -97.14704, 705244)]
for n, la, lo, pop in MAJ_CITIES: out[(norm(n), round(la, 1), round(lo, 1))] = {"n": n, "lat": la, "lon": lo, "pop": pop, "fz": 0, "kind": "mj"}
P = sorted(out.values(), key=lambda p: (p["fz"], -p["pop"], p["n"]))
# one name once per ~3 km (GeoNames lists some places twice)
keep = []
for p in P:
    if any(norm(q["n"]) == norm(p["n"]) and km((p["lat"], p["lon"]), (q["lat"], q["lon"])) < 8 for q in keep): continue
    keep.append(p)
json.dump({"v": 1, "src": "GeoNames (CC BY 4.0) Washington populated places and Seattle-area neighbourhoods; excluded: Stimson Crossing, Shaker Church", "places": keep}, open(os.path.join(D, "places_more.json"), "w"), ensure_ascii=False, separators=(",", ":"))
import collections
print(len(keep), collections.Counter(p["fz"] for p in keep))
