import zipfile, shapefile, io, re, json, glob, os, collections, pickle, sys
from shapely.geometry import shape, mapping, LineString, MultiLineString
from shapely.ops import linemerge
T = "/workspace/zoomscrub_20261210/tiger"
FIPS_ST = {"01":"AL","04":"AZ","05":"AR","06":"CA","08":"CO","09":"CT","10":"DE","11":"DC","12":"FL","13":"GA","16":"ID","17":"IL","18":"IN","19":"IA","20":"KS","21":"KY","22":"LA","23":"ME","24":"MD","25":"MA","26":"MI","27":"MN","28":"MS","29":"MO","30":"MT","31":"NE","32":"NV","33":"NH","34":"NJ","35":"NM","36":"NY","37":"NC","38":"ND","39":"OH","40":"OK","41":"OR","42":"PA","44":"RI","45":"SC","46":"SD","47":"TN","48":"TX","49":"UT","50":"VT","51":"VA","53":"WA","54":"WV","55":"WI","56":"WY"}
BAD = re.compile(r"\b(Bus|Alt|Byp|Bypass|Spr|Spur|Conn|Cnnctr|Loop|Trk|Truck|Scenic|Temp|Lp|Con)\b", re.I)
def parse(rt, name):
    n = " ".join((name or "").split())
    if BAD.search(n): return None
    if rt == "I":
        m = re.match(r"^I-? ?(\d{1,3})([A-Za-z]?)$", n) or re.match(r"^I- (\d{1,3})$", n)
        return ("interstate", "I-" + m.group(1)) if m else None
    if rt == "U":
        m = re.match(r"^US (?:Hwy|Rte|Highway|Route) (\d{1,3})(?: [NSEW]{1,2})?$", n)   # 12-12: "US Hwy 97 N" pieces too
        return ("us", "US-" + m.group(1)) if m else None
    if rt == "S":
        m = re.match(r"^(?:[NSEW]{1,2} )?(?:State|St|SR|Hwy)\s*(?:Hwy|Rte|Route|Highway|Rd|Road)?\s*(\d{1,3})(?: ?[NSEW]{1,2}| ?[A-Za-z])?$", n)
        return ("state", "S-" + m.group(1)) if m else None
    return None
S1200_ST = {"NV", "NM", "VT", "WY", "ID", "DE", "ND", "NE", "LA", "ME"}   # states whose S1100 layer has under 10 state-route pieces
loose = collections.defaultdict(list)   # 12-12: unnamed / street-named primary + secondary pieces per state (gap fill)
by = collections.defaultdict(list)   # (cls, key) -> [(st, geom)]
cnt = collections.Counter()
for fp in sorted(glob.glob(T + "/*.zip")):
    f = os.path.basename(fp)[:2]; st = FIPS_ST.get(f)
    if not st: continue
    z = zipfile.ZipFile(fp); nm = lambda e: [n for n in z.namelist() if n.lower().endswith(e)][0]
    rd = shapefile.Reader(shp=io.BytesIO(z.read(nm(".shp"))), shx=io.BytesIO(z.read(nm(".shx"))), dbf=io.BytesIO(z.read(nm(".dbf"))), encoding="latin1")
    for sr in rd.iterShapeRecords():
        r = sr.record; mt = r["MTFCC"]; rt = r["RTTYP"]
        if rt == "S" and mt not in ("S1100", "S1200"): continue   # 12-12: S1200 state-route pieces kept in every state (were dropped outside S1200_ST, so routes had gaps)
        p = parse(rt, r["FULLNAME"])
        if len(sr.shape.points) < 2: continue
        if not p:
            if mt in ("S1100", "S1200") and not BAD.search(r["FULLNAME"] or ""): loose[st].append(shape(sr.shape.__geo_interface__))
            continue
        g = shape(sr.shape.__geo_interface__)
        by[(p[0], p[1], st)].append(g); cnt[(st, p[0])] += 1
# 12-12 gap fill: from each loose end of a route, walk the street-named pieces (at most 10 pieces / 12 km) to another loose end of the SAME route; that path joins the route
def nk(c): return (round(c[0], 5), round(c[1], 5))
added = collections.Counter()
for st, segs in loose.items():
    adj = collections.defaultdict(list)
    for i, g in enumerate(segs):
        for part in (list(g.geoms) if g.geom_type.startswith("Multi") else [g]):
            cs = list(part.coords); a_, b_ = nk(cs[0]), nk(cs[-1]); L = part.length * 111.0
            adj[a_].append((b_, i, L)); adj[b_].append((a_, i, L))
    for key in [k for k in by if k[2] == st]:
        ends = collections.Counter()
        for g in by[key]:
            for part in (list(g.geoms) if g.geom_type.startswith("Multi") else [g]):
                cs = list(part.coords); ends[nk(cs[0])] += 1; ends[nk(cs[-1])] += 1
        nodes = set(ends); dang = [n for n, c in ends.items() if c == 1 and n in adj]
        got = set()
        for s0 in dang:
            best = {s0: (0.0, [])}; fr = [(s0, 0.0, [])]; hit = None
            while fr and hit is None:
                nf = []
                for n, d, path in fr:
                    for (m, i, L) in adj[n]:
                        if i in path: continue
                        d2 = d + L
                        if d2 > 12 or len(path) >= 10: continue
                        if m in nodes and m != s0: hit = path + [i]; break
                        if m not in best or best[m][0] > d2: best[m] = (d2, path + [i]); nf.append((m, d2, path + [i]))
                    if hit: break
                fr = nf
            if hit: got.update(hit)
        for i in got: by[key].append(segs[i]); added[key[0]] += 1
print("gap fill", dict(added), flush=True)
print("raw", sum(cnt.values()), flush=True)
pickle.dump({k: [g.wkb for g in v] for k, v in by.items()}, open("roads_raw.pkl", "wb"))
