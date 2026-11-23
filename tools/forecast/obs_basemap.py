#!/usr/bin/env python3
"""Build the Observations tab basemap (web/forecast/obs/basemap.json) from Natural Earth 1:10m (public domain).

  python tools/forecast/obs_basemap.py [out.json]

Layers: land, lakes, state/province lines, country borders, populated places (city labels) and state/province label points, clipped to western North America and the NE Pacific,
in two detail levels (lo for zoomed-out views, hi for zoomed-in). Coordinates are lon/lat x 1000 as integers.
Small-town labels come from GeoNames (cities500 + the Canada dump, CC BY 4.0, credit "GeoNames, geonames.org"), downloaded
once into ~/.cache/geonames and baked into the JSON; the site never calls GeoNames at runtime.
Run once; the output is a static file served with the site. Uses cartopy's Natural Earth downloader.

11-23 (Benjamin 9:47 AM PT "On satellite, still need to draw the map lines for Hawaii, Alaska, and the eastern us"): the GOES-West
full disk under every satellite view reaches far past BBOX (Hawaii is south of 24 N, the eastern US east of 88 W, the western
Aleutians and Chukotka west of 180), so the lines stopped there and the clipped land rings drew fake straight "coastlines" along
88 W, 24 N, 76 N and 180. The lines now continue over XBOX (longitudes are continuous: east of 180 is stored as lon - 360, so
170 E = -190), drawn from the same Natural Earth layers at the same look. Everything inside BBOX is byte-identical to before
(the extra rings are only the part outside BBOX, appended), and "seams" lists the clip edges the coast stroke must skip.
Labels (places / towns / regions) keep BBOX. --keep-labels <old basemap.json> reuses them instead of downloading GeoNames."""
import json, math, os, sys
from shapely.geometry import Point
from shapely.prepared import prep
import cartopy.io.shapereader as shp
from shapely.geometry import box, mapping
from shapely.ops import unary_union

BBOX = box(-180, 24, -88, 76)
# 11-23: the line extension (continuous longitudes). 130 E to 10 W, 30 S to 89 N covers the whole GOES-West full disk the satellite views
# can show (limb ~141 E / 56 W at the equator) plus the most zoomed-out Studio camera, with its own clip edges well off any view.
XBOX = box(-230, -30, -10, 89)
XTOL = {"lo": 0.03, "hi": 0.01}   # outside BBOX: only seen zoomed out (hi starts at 0.6 px/km, so 0.01 deg ~1 km stays under ~1 px)
X_STATES = {"USA", "CAN", "MEX"}   # state / province lines outside BBOX: the same three countries the original box had
SEAMS = {"x": [-230000, -180000, -88000, -10000], "y": [-30000, 24000, 76000, 89000],
         # the BBOX rings were clipped before they were simplified, so a few of their clip edges end on a coast vertex just off the
         # edge (e.g. 24 N across Mexico ends at 107.085 W, 24.015 N). "near" = [axis, value, from, to] edges where a segment with both
         # ends within tol[lod] of the edge, inside its span and at least min long, is a clip edge too (tiny real islets stay drawn)
         "near": [["x", -180000, 24000, 76000], ["x", -88000, 24000, 76000], ["y", 24000, -180000, -88000], ["y", 76000, -180000, -88000]],
         "tol": {"lo": 30, "hi": 6}, "min": 300}
_args = [a for a in sys.argv[1:] if not a.startswith("--")]
KEEP = sys.argv[sys.argv.index("--keep-labels") + 1] if "--keep-labels" in sys.argv else None
if KEEP: _args.remove(KEEP)
OUT = _args[0] if _args else os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "web", "forecast", "obs", "basemap.json")
TOL = {"lo": 0.03, "hi": 0.006}


def geoms(cat, name):
    return [g for g in shp.Reader(shp.natural_earth("10m", cat, name)).geometries() if g.intersects(BBOX)]


def densify(c, step=0.1):
    """Add points so no segment is longer than `step` degrees: straight lon/lat runs such as the 49th parallel must
    curve once projected (Lambert), instead of being drawn as one long straight chord."""
    out = [c[0]]
    for (x0, y0), (x1, y1) in zip(c, c[1:]):
        n = max(1, int(math.ceil(max(abs(x1 - x0), abs(y1 - y0)) / step)))
        out += [(x0 + (x1 - x0) * j / n, y0 + (y1 - y0) * j / n) for j in range(1, n + 1)]
    return out


def split_water(lines, land):
    """Split border lines into land and water runs (water runs are drawn dashed: Haro Strait, Boundary Pass, Juan de Fuca)."""
    pl = prep(land)
    out = {True: [], False: []}
    for c in lines:
        run, wet = [c[0]], None
        for a, b in zip(c, c[1:]):
            w = not pl.contains(Point((a[0] + b[0]) / 2e3, (a[1] + b[1]) / 2e3))
            if wet is not None and w != wet:
                out[wet].append(run); run = [a]
            run.append(b); wet = w
        if len(run) > 1: out[bool(wet)].append(run)
    return out


def rings(g, tol, polys, clip=None):
    # BBOX (original lines): clip, then simplify, exactly as before. Extension (clip given): simplify, then clip, so every clip edge
    # stays exactly on its seam line (simplifying after the clip let a seam end on a nearby coast vertex, e.g. 87.99 W in Hudson Bay,
    # and that slanted seam was then stroked as a fake coastline).
    g = g.intersection(BBOX).simplify(tol, preserve_topology=polys) if clip is None else g.simplify(tol, preserve_topology=polys).intersection(clip)
    out = []
    parts = getattr(g, "geoms", [g])
    for p in parts:
        if p.is_empty: continue
        if p.geom_type == "Polygon":
            for r in [p.exterior] + list(p.interiors):
                c = [[round(x * 1000), round(y * 1000)] for x, y in r.coords]
                if len(c) >= 4: out.append(c)
        elif p.geom_type == "LineString":
            c = [[round(x * 1000), round(y * 1000)] for x, y in densify(list(p.coords))]
            if len(c) >= 2: out.append(c)
        elif hasattr(p, "geoms"):
            out += rings(p, 0, polys, clip)
    return out


# label anchor points for the faint state/province names (hand-placed near each region's visual centre)
REGIONS = [
    ("Washington", "WA", -120.5, 47.4), ("Oregon", "OR", -120.6, 43.9), ("Idaho", "ID", -114.6, 44.2), ("Montana", "MT", -109.6, 47.0),
    ("California", "CA", -119.8, 37.6), ("Nevada", "NV", -116.9, 39.3), ("Utah", "UT", -111.6, 39.3), ("Wyoming", "WY", -107.5, 43.0),
    ("Arizona", "AZ", -111.7, 34.3), ("Colorado", "CO", -105.5, 39.0), ("New Mexico", "NM", -106.1, 34.4), ("Alaska", "AK", -151.0, 64.5),
    ("North Dakota", "ND", -100.4, 47.4), ("South Dakota", "SD", -100.2, 44.4), ("Nebraska", "NE", -99.8, 41.5),
    ("British Columbia", "BC", -124.5, 54.0), ("Alberta", "AB", -114.5, 55.0), ("Saskatchewan", "SK", -105.9, 54.5),
    ("Yukon", "YT", -135.5, 63.5), ("Northwest Territories", "NT", -119.0, 64.0), ("Manitoba", "MB", -97.5, 55.0),
]


def places():
    out = []
    for r in shp.Reader(shp.natural_earth("10m", "cultural", "populated_places_simple")).records():
        g, a = r.geometry, r.attributes
        if BBOX.contains(g) and a["adm0_a3"] in ("USA", "CAN", "MEX"):
            out.append([a["name"], round(g.x, 3), round(g.y, 3), int(a["scalerank"]), int(a["pop_max"])])
    return sorted(out, key=lambda p: (p[3], -p[4]))


GN = "https://download.geonames.org/export/dump/"
GN_CACHE = os.path.expanduser("~/.cache/geonames")
US_STATES = {"WA", "OR", "ID", "MT", "CA", "NV", "UT", "WY", "AK"}
CA_PROV = {"01", "02", "11", "12", "13"}          # Alberta, British Columbia, Saskatchewan, Yukon, Northwest Territories
SKIP_IDS = {"5771312"}   # GeoNames ids left out on purpose (names that clash with the site's own wording rules)
PPL_OK = {"PPL", "PPLA", "PPLA2", "PPLA3", "PPLA4", "PPLC", "PPLS", "PPLL", "PPLF"}


def gn_rows(name, member):
    import io, urllib.request, zipfile
    os.makedirs(GN_CACHE, exist_ok=True)
    z = os.path.join(GN_CACHE, name)
    if not os.path.exists(z):
        urllib.request.urlretrieve(GN + name, z)
    with zipfile.ZipFile(z) as zf, zf.open(member) as f:
        for line in io.TextIOWrapper(f, encoding="utf-8"):
            yield line.rstrip("\n").split("\t")


def towns(nat):
    """GeoNames populated places in the obs domain: [name, lon, lat, pop]. Places with no population are kept only in
    sparse areas (no populated place within 8 km), so remote coasts such as northern Vancouver Island still get names."""
    keep = {}
    def ok(r):
        return r[0] not in SKIP_IDS and r[6] == "P" and r[7] in PPL_OK and ((r[8] == "US" and r[10] in US_STATES) or (r[8] == "CA" and r[10] in CA_PROV))
    for r in gn_rows("cities500.zip", "cities500.txt"):
        if ok(r): keep[r[0]] = [r[1], float(r[5]), float(r[4]), int(r[14] or 0)]
    zero = []
    for r in gn_rows("CA.zip", "CA.txt"):
        if ok(r) and r[0] not in keep:
            if int(r[14] or 0): keep[r[0]] = [r[1], float(r[5]), float(r[4]), int(r[14])]
            else: zero.append([r[1], float(r[5]), float(r[4]), 0])
    pts = list(keep.values())
    cell = {}
    for p in pts: cell.setdefault((int(p[1] * 5), int(p[2] * 10)), []).append(p)
    def near(p, km):
        i, j = int(p[1] * 5), int(p[2] * 10)
        for a in (-1, 0, 1):
            for b in (-1, 0, 1):
                for q in cell.get((i + a, j + b), []):
                    if math.hypot((q[1] - p[1]) * 111 * math.cos(math.radians(p[2])), (q[2] - p[2]) * 111) < km: return True
        return False
    sparse = [z for z in zero if not near(z, 8)]
    # drop duplicates of the Natural Earth cities (same place, already labelled in the bigger style)
    def dup(p):
        return any((abs(c[1] - p[1]) < 0.06 and abs(c[2] - p[2]) < 0.04) or (c[0] == p[0] and abs(c[1] - p[1]) < 0.3 and abs(c[2] - p[2]) < 0.2) for c in nat)
    def junk(n):   # administrative areas, census-designated compounds and camp names that read badly as town labels
        return any(w in n for w in ("Trust Area", "Headquarters", "Reserve", " Camp", "(historical)")) or ("-" in n and " " in n)
    out = [[p[0], round(p[1], 3), round(p[2], 3), p[3]] for p in pts + sparse
           if BBOX.contains(Point(p[1], p[2])) and not dup(p) and not junk(p[0])]
    return sorted(out, key=lambda p: -p[3])


from shapely import affinity
_EAST, _WEST = box(0, -90, 180, 90), box(-180, -90, 0, 90)


def shifted(g):
    """g with its eastern-hemisphere part moved to lon - 360 (continuous across the dateline for the Pacific-centred views)."""
    out = []
    for half, dx in ((_WEST, 0), (_EAST, -360)):
        if g.intersects(half):
            h = g.intersection(half)
            if not h.is_empty: out.append(affinity.translate(h, xoff=dx) if dx else h)
    return out


def xgeoms(cat, name, keep=None):
    out = []
    for r in shp.Reader(shp.natural_earth("10m", cat, name)).records():
        if keep and not keep(r.attributes): continue
        out += [h for h in shifted(r.geometry) if h.intersects(XBOX)]
    return out


def extension(res):
    """Append the lines outside BBOX (XBOX minus BBOX) to every line layer; inside BBOX nothing changes."""
    X = XBOX.difference(BBOX)
    land = unary_union(xgeoms("physical", "land"))
    lakes = [g for g in xgeoms("physical", "lakes") if g.area > 0.02]
    states = xgeoms("cultural", "admin_1_states_provinces_lines", lambda a: a.get("ADM0_A3") in X_STATES)
    borders = xgeoms("cultural", "admin_0_boundary_lines_land")
    for lod, tol in XTOL.items():
        L = res[lod]
        L["land"] += rings(land, tol, True, X)
        L["lakes"] += sum((rings(g, tol, True, X) for g in lakes if g.area > (0.02 if lod == "hi" else 0.15)), [])
        L["states"] += sum((rings(g, tol, False, X) for g in states), [])
        bw = split_water(sum((rings(g, tol, False, X) for g in borders), []), land)
        L["borders"] += bw[False]; L["borders_sea"] += bw[True]
    res["linebox"] = [round(v) for v in XBOX.bounds]
    res["seams"] = SEAMS


def main():
    land = unary_union(geoms("physical", "land"))
    lakes = [g for g in geoms("physical", "lakes") if g.area > 0.02]
    states = geoms("cultural", "admin_1_states_provinces_lines")
    borders = geoms("cultural", "admin_0_boundary_lines_land")
    if KEEP:
        old = json.load(open(KEEP))
        res = {k: old[k] for k in ("credit", "scale", "places", "towns", "regions")}
    else:
        nat = places()
        res = {"credit": "Basemap: Natural Earth (public domain). Town names: GeoNames (CC BY 4.0)", "scale": 1000, "places": nat, "towns": towns(nat),
               "regions": [list(r) for r in REGIONS]}
    for lod, tol in TOL.items():
        res[lod] = {
            "land": rings(land, tol, True),
            "lakes": sum((rings(g, tol, True) for g in lakes if g.area > (0.02 if lod == "hi" else 0.15)), []),
            "states": sum((rings(g, tol, False) for g in states), []),
        }
        bw = split_water(sum((rings(g, tol, False) for g in borders), []), land)
        res[lod]["borders"], res[lod]["borders_sea"] = bw[False], bw[True]
    extension(res)
    os.makedirs(os.path.dirname(os.path.abspath(OUT)), exist_ok=True)
    json.dump(res, open(OUT, "w"), separators=(",", ":"))
    print(OUT, os.path.getsize(OUT), "bytes", {k: {l: len(v) for l, v in res[k].items()} for k in TOL}, len(res["places"]), "places", len(res["towns"]), "towns")


if __name__ == "__main__":
    main()
