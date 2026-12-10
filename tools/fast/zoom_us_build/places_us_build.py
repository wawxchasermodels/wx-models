import json, math, sys, os, collections
sys.path.insert(0, "/workspace/mapgen")
try:
    from place_exclude import is_excluded
except Exception:
    is_excluded = lambda n, s=None: n.lower() == "stimson crossing"
D = "/workspace/wx-models-site/zoomfix3_20261209/tools/fast/site/slayers/zoom/data"
L48 = set("AL AZ AR CA CO CT DE DC FL GA ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split())
def norm(s): return " ".join(s.lower().replace("-", " ").replace(".", "").split())
def km(a, b): return 111.2 * math.hypot(a[0] - b[0], (a[1] - b[1]) * math.cos(math.radians(a[0])))
have = {}
for f, k in (("towns.json", "towns"), ("places.json", "places"), ("places_more.json", "places")):
    for t in json.load(open(os.path.join(D, f)))[k]: have.setdefault(norm(t["n"]), []).append((t["lat"], t["lon"]))
TIER = [(1000000, 0), (400000, 4.6), (150000, 5.2), (75000, 5.8), (40000, 6.3), (20000, 6.7), (10000, 7.2)]
out = []; per = collections.Counter()
for l in open("/workspace/mapgen/data/us_places_geonames.tsv", encoding="utf-8"):
    f = l.rstrip("\n").split("\t")
    if len(f) < 6: continue
    n, la, lo, st, pop, code = f[0], float(f[1]), float(f[2]), f[3], int(f[4] or 0), f[5]
    if st not in L48 or pop < 10000 or code == "PPLX": continue
    for pre in ("City of ", "Town of "):
        if n.startswith(pre): n = n[len(pre):]
    if len(n) > 22 or is_excluded(n, st): continue
    k = norm(n)
    if any(km((la, lo), p) < 25 for p in have.get(k, [])): continue
    fz = next(z for p, z in TIER if pop >= p)
    out.append({"n": n, "lat": round(la, 4), "lon": round(lo, 4), "pop": pop, "st": st, "fz": fz, "kind": "mj" if fz == 0 else "us"})
out.sort(key=lambda p: (p["fz"], -p["pop"]))
keep = []
for p in out:   # same name once per 8 km
    if any(norm(q["n"]) == norm(p["n"]) and km((p["lat"], p["lon"]), (q["lat"], q["lon"])) < 8 for q in keep): continue
    keep.append(p); per[p["st"]] += 1
json.dump({"v": 1, "src": "GeoNames (CC BY 4.0) US populated places, population 10000+, lower 48; names already in towns.json / places*.json are skipped", "places": keep}, open("places_us.json", "w"), ensure_ascii=False, separators=(",", ":"))
print(len(keep), os.path.getsize("places_us.json") // 1024, "KB", collections.Counter(p["fz"] for p in keep))
json.dump(per, open("town_counts.json", "w"))
