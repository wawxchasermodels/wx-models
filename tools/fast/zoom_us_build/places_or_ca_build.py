#!/usr/bin/env python3
"""Build lazy-loaded detail place packs for Oregon (places_or.json) and California (places_ca.json).
Progressive zoom-in detail comparable to Washington's places_more.json, loaded on demand only when
panning/zooming into OR or CA so initial page load stays zero-cost.
"""
import collections, json, math, os, re, sqlite3, sys

sys.path.insert(0, "/workspace/mapgen")
try:
    from place_exclude import is_excluded
except Exception:
    is_excluded = lambda n, s=None: n.lower() == "stimson crossing"

DATA_DIR = sys.argv[1] if len(sys.argv) > 1 else "/workspace/wx-models-site/perf_instant_20261227/tools/fast/site/slayers/zoom/data"

def norm(s):
    s = " ".join(s.lower().replace("-", " ").replace(".", "").split())
    # Mt. Shasta / Mount Shasta and St. Helens / Saint Helens are the same town.
    return re.sub(r"\b(mt|ft|st)\b", lambda m: {"mt": "mount", "ft": "fort", "st": "saint"}[m.group(0)], s)

def km(a, b):
    return 111.2 * math.hypot(a[0] - b[0], (a[1] - b[1]) * math.cos(math.radians(a[0])))

# Existing places already loaded at startup
have = {}
for fn, key in (("towns.json", "towns"), ("places.json", "places"), ("places_more.json", "places"), ("places_us.json", "places")):
    fp = os.path.join(DATA_DIR, fn)
    if not os.path.isfile(fp):
        continue
    for t in json.load(open(fp, encoding="utf-8"))[key]:
        have.setdefault(norm(t["n"]), []).append((t["lat"], t["lon"]))

# Zoom tiers matching progressive WA zoom-in density
def fz_for(pop, is_city=False):
    if pop >= 7000: return 7.4
    if pop >= 4000: return 7.8
    if pop >= 2000: return 8.3
    if pop >= 1000: return 8.9
    if pop >= 500:  return 9.5
    if is_city:     return 9.8
    return 10.3

# Optional GeoNames SQLite lookup for population of small Census places
geo_pop = {}
sql_path = "/workspace/mapgen/data/us_geonames_named.sqlite"
if os.path.isfile(sql_path):
    try:
        con = sqlite3.connect(sql_path)
        for tbl in con.execute("SELECT name FROM sqlite_master WHERE type='table'"):
            cols = [r[1] for r in con.execute(f"PRAGMA table_info({tbl[0]})")]
            if {"name", "admin1", "population"}.issubset(set(cols)):
                for n, st, pop in con.execute(f"SELECT name, admin1, population FROM {tbl[0]} WHERE admin1 IN ('OR','CA') AND population > 0"):
                    k = (st, norm(n))
                    if pop > geo_pop.get(k, 0):
                        geo_pop[k] = int(pop)
        con.close()
    except Exception:
        pass

cands = {"OR": [], "CA": []}
seen = {"OR": {}, "CA": {}}

def add_cand(st, name, la, lo, pop, is_city=False):
    for pre in ("City of ", "Town of "):
        if name.startswith(pre):
            name = name[len(pre):]
    name = name.strip()
    if not name or len(name) > 24 or is_excluded(name, st):
        return
    # Skip generic / noisy Census CDP names
    low = name.lower()
    if any(w in low for w in ("afb", "air force", "naval ", "marine corps", "indian reservation", "rancheria", "unorganized")):
        return
    k = norm(name)
    if any(km((la, lo), p) < 10 for p in have.get(k, [])):
        return
    if any(km((la, lo), p) < 8 for p in seen[st].get(k, [])):
        return
    seen[st].setdefault(k, []).append((la, lo))
    cands[st].append({
        "n": name,
        "lat": round(la, 4),
        "lon": round(lo, 4),
        "pop": int(pop),
        "st": st,
        "fz": fz_for(pop, is_city),
    })

# 1) GeoNames populated places TSV
with open("/workspace/mapgen/data/us_places_geonames.tsv", encoding="utf-8") as fh:
    for line in fh:
        f = line.rstrip("\n").split("\t")
        if len(f) < 6:
            continue
        n, la, lo, st, pop, code = f[0], float(f[1]), float(f[2]), f[3], int(f[4] or 0), f[5]
        if st not in ("OR", "CA") or code == "PPLX":
            continue
        add_cand(st, n, la, lo, pop, is_city=(code in ("PPLA", "PPLA2", "PPLA3", "PPL")))

# 2) US Census 2023 Gazetteer places (all incorporated cities/towns + CDPs in OR & CA)
with open("/workspace/mapgen/data/2023_Gaz_place_national.txt", encoding="utf-8") as fh:
    fh.readline()
    for line in fh:
        f = [x.strip() for x in line.split("\t")]
        if len(f) < 12:
            continue
        st, raw_name, la, lo = f[0], f[3], float(f[10]), float(f[11])
        if st not in ("OR", "CA"):
            continue
        is_city = raw_name.endswith(" city") or raw_name.endswith(" town")
        name = raw_name
        for suf in (" city", " town", " CDP", " village", " borough"):
            if name.endswith(suf):
                name = name[:-len(suf)]
                break
        pop = geo_pop.get((st, norm(name)), 350 if is_city else 200)
        add_cand(st, name, la, lo, pop, is_city=is_city)

for st in ("OR", "CA"):
    rows = sorted(cands[st], key=lambda p: (p["fz"], -p["pop"], p["n"]))
    out_path = os.path.join(DATA_DIR, f"places_{st.lower()}.json")
    payload = {
        "v": 1,
        "src": f"GeoNames (CC BY 4.0) + US Census 2023 Gazetteer (public domain) zoom-in places for {st}; lazy-loaded on demand",
        "places": rows,
    }
    with open(out_path, "w", encoding="utf-8") as fh:
        json.dump(payload, fh, ensure_ascii=False, separators=(",", ":"))
    kb = os.path.getsize(out_path) / 1024.0
    print(f"{st}: wrote {len(rows)} places ({kb:.1f} KB) -> {out_path}")
    print("  by fz:", sorted(collections.Counter(p["fz"] for p in rows).items()))
    print("  top 15:", [p["n"] for p in rows[:15]])
