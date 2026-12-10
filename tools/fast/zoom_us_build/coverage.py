import json, math, collections
D = "/workspace/wx-models-site/zoomfix3_20261209/tools/fast/site/slayers/zoom/data"
L48 = "AL AZ AR CA CO CT DE DC FL GA ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split()
def norm(s): return " ".join(s.lower().replace("-", " ").replace(".", "").split())
def km(a, b): return 111.2 * math.hypot(a[0] - b[0], (a[1] - b[1]) * math.cos(math.radians(a[0])))
gn = collections.defaultdict(list)
for l in open("/workspace/mapgen/data/us_places_geonames.tsv", encoding="utf-8"):
    f = l.rstrip("\n").split("\t")
    if len(f) >= 6: gn[norm(f[0])].append((float(f[1]), float(f[2]), f[3]))
towns = collections.Counter()
for t in json.load(open(D + "/places_us.json"))["places"]: towns[t["st"]] += 1
old = collections.Counter()
for fn, k in (("towns.json", "towns"),):
    for t in json.load(open(D + "/" + fn))[k]:
        c = [g for g in gn.get(norm(t["n"]), []) if km((t["lat"], t["lon"]), g[:2]) < 30]
        if c: old[c[0][2]] += 1
rc = json.load(open("road_counts.json")); idx = json.load(open("us_out/index.json"))
rows = []
for st in L48:
    i, u, s = (rc.get(f"{st}|{c}", 0) for c in ("interstate", "us", "state"))
    rows.append((st, i, u, s, towns[st] + old[st]))
print("state  interstate us state | towns(10k+ new + existing PNW)")
for r in rows: print("%-3s %5d %5d %5d | %5d" % r)
print("ZERO roads:", [r[0] for r in rows if r[1] + r[2] + r[3] == 0], " ZERO towns:", [r[0] for r in rows if r[4] == 0])
json.dump({r[0]: dict(interstate=r[1], us=r[2], state=r[3], towns=r[4]) for r in rows}, open("coverage.json", "w"), indent=1)
