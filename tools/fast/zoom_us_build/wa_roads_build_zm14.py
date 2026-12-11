"""Zoomable: Washington secondary + local roads (12-10 PM, Benjamin: "a lot of roads aren't loading when I zoom in").
Source: Census TIGER 2024 ROADS per county (public domain, https://www2.census.gov/geo/tiger/TIGER2024/ROADS/tl_2024_53<ccc>_roads.zip), kept: S1200 secondary roads ("s"),
S1400 local / rural roads and S1500 4WD / forest trails ("l"). Interstates / US / state routes stay in the numbered layer (data/us/t_*.json). Lines are simplified (~1.5 m), cut at
tile edges (0.125 degree tiles) and stored as integer deltas in 1e-5 degree units from the tile's SW corner: a JSON array of lines [x0, y0, dx, dy, ...].
Output: <out>/data/us/wa/s_<ix>_<iy>.json (1 degree) and l_<ix>_<iy>.json (0.125 degree); ix = floor((lon + 180) * n), iy = floor(lat * n) and index.json (tile -> [bytes]).
Usage: wa_roads_build.py <tiger dir with 53xxx.zip> <site/slayers/zoom dir>"""
# 12-11 AM (Benjamin: "only include main forest service roads, not all forest service roads"): Forest Service roads are kept only when they are a main road, i.e. named with a plain
# FS road number of at most 4 digits and no spur suffix (NFS Rd 020, NFS Rd 110, NFS Rd 5400). Dropped: numbered spurs (NFS Rd 5400-3, Usfs 5900-510 Rd, NFS Rd 54004, 7-digit numbers),
# unnumbered "Usfs" / "Usfs Rd" / "Forest Svc Rd", FS trails, and unnamed roads whose midpoint is inside a National Forest (USFS EDW forest boundaries, Region 6).
import pickle, re
from fsclass import fs_named, fs_main
NF = pickle.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "nf_r6.pkl"), "rb"))
import collections as _c; fsdrop = _c.Counter()
import zipfile, shapefile, io, json, os, sys, glob, math, collections
from shapely.geometry import shape, box, LineString
from shapely import STRtree
T, Z = sys.argv[1], sys.argv[2]
OUT = os.path.join(Z, "data/us/wa"); os.makedirs(OUT, exist_ok=True)
Q = 1e5; NN = {"s": 1, "l": 8}   # secondary roads in 1 degree tiles, local roads in 0.125 degree tiles
tiles = {"s": collections.defaultdict(list), "l": collections.defaultdict(list)}
nlines = collections.Counter()
for fp in sorted(glob.glob(T + "/53*.zip")):
    z = zipfile.ZipFile(fp); nm = lambda e: [n for n in z.namelist() if n.lower().endswith(e)][0]
    rd = shapefile.Reader(shp=io.BytesIO(z.read(nm(".shp"))), shx=io.BytesIO(z.read(nm(".shx"))), dbf=io.BytesIO(z.read(nm(".dbf"))), encoding="latin1")
    for sr in rd.iterShapeRecords():
        mt = sr.record["MTFCC"]
        cls = "s" if mt == "S1200" else "l" if mt in ("S1400", "S1500") else None
        if not cls or len(sr.shape.points) < 2: continue
        fn = (sr.record["FULLNAME"] or "").strip()
        if fs_named(fn):
            if not fs_main(fn): fsdrop["named minor FS"] += 1; continue
        elif not fn and NF.contains(LineString(sr.shape.points).interpolate(0.5, normalized=True)):
            fsdrop["unnamed in NF"] += 1; continue
        g = LineString(sr.shape.points).simplify(1.5e-5, preserve_topology=False)
        if g.is_empty or g.length < 4e-5: continue
        x0, y0, x1, y1 = g.bounds; N = NN[cls]
        for ix in range(math.floor((x0 + 180) * N), math.floor((x1 + 180) * N) + 1):
            for iy in range(math.floor(y0 * N), math.floor(y1 * N) + 1):
                bx = box(ix / N - 180, iy / N, (ix + 1) / N - 180, (iy + 1) / N)
                part = g if bx.contains(g) else g.intersection(bx)
                parts = [part] if part.geom_type == "LineString" else [p for p in getattr(part, "geoms", []) if p.geom_type == "LineString"]
                for p in parts:
                    if p.is_empty or len(p.coords) < 2: continue
                    c = [(round((x - (ix / N - 180)) * Q), round((y - iy / N) * Q)) for x, y in p.coords]
                    d = [c[0][0], c[0][1]]; last = c[0]
                    for q in c[1:]:
                        if q != last: d += [q[0] - last[0], q[1] - last[1]]; last = q
                    if len(d) >= 4: tiles[cls][(ix, iy)].append(d); nlines[cls] += 1
    print(os.path.basename(fp), dict(nlines), flush=True)
idx = {}
for cls in ("s", "l"):
    idx[cls] = {"n": NN[cls], "tiles": {}}
    for (ix, iy), t in tiles[cls].items():
        b = json.dumps(t, separators=(",", ":")); k = f"{ix}_{iy}"
        open(os.path.join(OUT, f"{cls}_{k}.json"), "w").write(b); idx[cls]["tiles"][k] = len(b)
json.dump({"v": 1, "q": Q, "src": "Census TIGER 2024 ROADS (public domain), Washington counties; S1200 (s) / S1400 + S1500 (l)", **idx}, open(os.path.join(OUT, "index.json"), "w"), separators=(",", ":"))
print({c: (len(idx[c]["tiles"]), sum(idx[c]["tiles"].values()), max(idx[c]["tiles"].values())) for c in idx}); print(dict(fsdrop))
