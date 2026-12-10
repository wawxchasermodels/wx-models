import pickle, json, sys, os, math, collections
from shapely import wkb
from shapely.ops import linemerge
from shapely.geometry import MultiLineString, box
from shapely import clip_by_rect
OUT = sys.argv[1]; TOL = 0.0010; DEC = 4; TW, TH = 6, 4; LON0, LAT0 = -126, 24
os.makedirs(OUT, exist_ok=True)
raw = pickle.load(open("roads_raw.pkl", "rb"))
tiles = collections.defaultdict(lambda: {"r": [], "s": []}); over = []; per = collections.Counter(); keys = set()
SPACING = {"interstate": 0.45, "us": 0.7, "state": 0.9}
def shield_pts(coords, cls, key, st):
    out = []; L = [0]
    for a, b in zip(coords, coords[1:]): L.append(L[-1] + math.hypot((b[0] - a[0]) * math.cos(math.radians(a[1])), b[1] - a[1]))
    tot = L[-1]
    if tot < 0.12: return out
    sp = SPACING[cls]; n = max(1, int(tot // sp)); h = (hash(key + st) % 997) / 997.0
    for i in range(n):
        t = ((i + 0.5 + (h - 0.5) * 0.4) / n) * tot
        for j in range(len(coords) - 1):
            if L[j + 1] >= t:
                f = (t - L[j]) / ((L[j + 1] - L[j]) or 1); out.append((coords[j][0] + f * (coords[j + 1][0] - coords[j][0]), coords[j][1] + f * (coords[j + 1][1] - coords[j][1]))); break
    return out
for (cls, ref, st), ws in sorted(raw.items()):
    lines = []
    for w in ws:
        g = wkb.loads(w); lines += list(g.geoms) if g.geom_type.startswith("Multi") else [g]
    m = linemerge(MultiLineString(lines)) if len(lines) > 1 else lines[0]
    parts = list(m.geoms) if m.geom_type == "MultiLineString" else [m]
    num = int(ref.split("-")[1]); rank = 1.0 if (cls == "interstate" or (cls == "us" and num < 100)) else 7.0
    rf = ref if cls == "interstate" else ref.replace("-", " ")
    for p in parts:
        if cls == "interstate":
            s = p.simplify(0.03, preserve_topology=False)
            if not s.is_empty and len(s.coords) > 1: over.append({"type": "Feature", "properties": {"cls": cls, "ref": rf, "rank": rank}, "geometry": {"type": "LineString", "coordinates": [[round(x, 2), round(y, 2)] for x, y in s.coords]}})
        s = p.simplify(TOL, preserve_topology=False)
        if s.is_empty or len(s.coords) < 2: continue
        per[(st, cls)] += 1; keys.add((cls, ref))
        x0, y0, x1, y1 = s.bounds
        for ix in range(int((x0 - LON0) // TW), int((x1 - LON0) // TW) + 1):
            for iy in range(int((y0 - LAT0) // TH), int((y1 - LAT0) // TH) + 1):
                b = (LON0 + ix * TW, LAT0 + iy * TH, LON0 + (ix + 1) * TW, LAT0 + (iy + 1) * TH)
                c = clip_by_rect(s, *b)
                if c.is_empty: continue
                cs = list(c.geoms) if c.geom_type in ("MultiLineString", "GeometryCollection") else [c]
                for q in cs:
                    if q.geom_type != "LineString" or len(q.coords) < 2: continue
                    co = [[round(x, DEC), round(y, DEC)] for x, y in q.coords]
                    t = tiles[(ix, iy)]; t["r"].append({"c": cls[0], "f": rf, "k": rank, "p": co})
                    for (sx, sy) in shield_pts(list(q.coords), cls, ref, st):
                        t["s"].append([cls[0], ref, round(sx, 4), round(sy, 4)])
idx = {}
for (ix, iy), t in sorted(tiles.items()):
    fn = f"t_{ix}_{iy}.json"; json.dump(t, open(os.path.join(OUT, fn), "w"), separators=(",", ":"))
    idx[f"{ix}_{iy}"] = [len(t["r"]), len(t["s"]), os.path.getsize(os.path.join(OUT, fn))]
json.dump({"type": "FeatureCollection", "features": over}, open(os.path.join(OUT, "roads_over.json"), "w"), separators=(",", ":"))
json.dump({"v": 1, "tw": TW, "th": TH, "lon0": LON0, "lat0": LAT0, "tiles": idx}, open(os.path.join(OUT, "index.json"), "w"), separators=(",", ":"))
json.dump(sorted(list(k) for k in keys), open("route_keys.json", "w"))
json.dump({f"{s}|{c}": n for (s, c), n in per.items()}, open("road_counts.json", "w"))
tot = sum(v[2] for v in idx.values()); print("tiles", len(idx), "KB", tot // 1024, "max", max(v[2] for v in idx.values()) // 1024, "over", os.path.getsize(os.path.join(OUT, "roads_over.json")) // 1024, "shields", sum(v[1] for v in idx.values()))
