#!/usr/bin/env python3
"""Fast-style data for the browser-drawn viewer (any model): per step and per FIELD one 8-bit grayscale PNG on the model grid
(cropped to the views), value = lo + px/255*(hi-lo) with lo/hi per step in run.json. Static per (model, view): LUT (panel px ->
fractional grid row/col + north angle), towns slots; per view: base + towns layers; per (model, product, view): color key.
Colors, levels, titles and layout come from house_style / temp_maps / menu_maps (read-only, imported from tools/forecast).

  fast_encode.py static --model hrrr [--out D]            layers, LUTs, keys, model entry in manifest.json
  fast_encode.py steps  --model hrrr --cycle 2026102918 --steps 1-48 [--only-missing] [--out D] [--workers 4]
"""
import os, sys, json, argparse, datetime as dt, time, glob
import numpy as np
HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path: sys.path.insert(0, HERE)
import readers as RD
for p in (os.environ.get("WX_FORECAST_TOOLS"), os.path.join(HERE, "..", "forecast"), "/workspace/wx-models-site/live_main/tools/forecast"):
    if p and os.path.exists(os.path.join(p, "menu_maps.py")): sys.path.insert(0, os.path.abspath(p)); break

DPI = 100; STRIDE = 8; X2 = 2   # X2: hi-res copies of the fixed layers (static/x2/)
HRRR_LCC = dict(central_longitude=-97.5, central_latitude=38.5, standard_parallels=(38.5, 38.5))
GLOBAL_VIEWS = ("puget", "wa", "wwa", "ewa", "passes", "newa", "lm", "bc", "pnwt", "pnw", "wc", "na")
ASIA_WEST_MODELS = ("ifs", "aifs")   # 12-31-26: these two publish west to 94E (see static()); eps / aens / ifsw keep the old crop
ASIA_WEST_J0 = 376                  # column of 94.0E on the 0.25 deg grid rolled to 0..360
OLD_ECMWF_CROP = [8, 369, 557, 1421]  # the crop ifs / aifs runs published before 12-31-26 were encoded on
MODELS = {   # grid "lcc" = HRRR 3 km, "ll" = 0.25 deg global (lat 90 -> -90, lon rolled to 0..360)
    # 10-31 12:02 PM (Benjamin pt1876u): runs on the site = 4 for HRRR / RRFS / NBM / ECMWF / EPS / AIFS ENS, 3 for GFS / AIFS,
    # 2 for ECMWF 9 km (keep=). R2 ~3.6 -> ~6 GB; older runs still keep town files for the meteograms page (MG_KEEP).
    "hrrr": dict(grid="lcc", views=("puget", "wa", "wwa", "ewa", "passes", "newa", "lm", "pnwhr"), cycles=(0, 6, 12, 18), steps=list(range(1, 49)), keep=4),
    # 06/18Z added 10-29-26 7:24 PM (Benjamin). Checked on data.ecmwf.int / NOAA 10-29 18Z: GFS 06/18Z go to 384 h like 00/12Z;
    # ECMWF 0.25 06/18Z only to 144 h (3-hourly); AIFS 06/18Z to 360 h (6-hourly) like 00/12Z.
    # RRFS (NOAA, 3 km CONUS, operational since 2026): 00/06/12/18Z. 11-12-26 (Benjamin t2923u "Just push and deploy as long as it's good"):
    # every hour to 84 h (was hourly to 48 h then 3-hourly). Checked noaa-rrfs-ops-pds 11-11 06/12/18Z + 11-12 00Z: 2dfld/prslev 3 km and 13 km
    # f000-f084 all hourly; F49+ .idx carry 1 h APCP / MXUPHL / LTNG windows ("49-50 hour"), so no 3 h special case past F48.
    "rrfs": dict(grid="lcc", views=("puget", "wa", "wwa", "ewa", "passes", "newa", "lm", "pnwhr"), cycles=(0, 6, 12, 18), steps=list(range(1, 85)), keep=4),
    # 11-09 (Benjamin t2818u/t2819u): operational 13 km North American 2dfld (noaa-rrfs-ops-pds), rotated lat-lon.
    # Covers the full North Pacific on the site's na / pnw frames (CONUS 3 km RRFS stays on puget/wa/.../pnwhr). pnwt is
    # a few degrees past the CONUS west wall and is clean on this grid. Same steps/keep as CONUS RRFS; as_model=rrfs so
    # existing RRFS getters and products apply. Winds / accumulations read R.m so they stay on the NA files.
    "rrfsna": dict(grid="rotll", views=("na", "pnw", "wc", "pnwt"), cycles=(0, 6, 12, 18),
                   steps=list(range(1, 85)), keep=4, as_model="rrfs",
                   pole_longitude=67.0, pole_latitude=35.0, rlon0=299.0, rlat0=-36.9303, drot=0.1083),
    # NBM (NOAA National Blend, 2.5 km CONUS NDFD grid): 00/06/12/18Z, hourly to 36 h then 3-hourly to 168 h (stage 3, 10-30-26)
    # 11-10 (Benjamin t2825u): regular Pacific Northwest (pnw, "Pacific NW wide") and Pacific NW tight
    # (pnwt) on the NBM CONUS grid, same cameras as the global models. Existing CONUS views stay.
    # Published crop is kept unless WX_EXPAND_CROP=1 (adding these frames must not invalidate live runs).
    "nbm":  dict(grid="lcc", views=("puget", "wa", "wwa", "ewa", "passes", "newa", "lm", "pnwhr", "pnwt", "pnw"), cycles=(0, 6, 12, 18), steps=list(range(1, 37)) + list(range(39, 169, 3)), keep=4,
                 lcc=dict(central_longitude=-95.0, central_latitude=25.0, standard_parallels=(25.0, 25.0)), radius=6371200.0),
    "gfs":  dict(grid="ll", views=GLOBAL_VIEWS, cycles=(0, 6, 12, 18), steps=list(range(3, 361, 3)), keep=3),
    "ifs":  dict(grid="ll", views=GLOBAL_VIEWS, cycles=(0, 6, 12, 18), steps=list(range(3, 145, 3)) + list(range(150, 361, 6)),
                 steps_short=list(range(3, 145, 3)), short_cycles=(6, 18), keep=4, keep_long=True),
    "aifs": dict(grid="ll", views=GLOBAL_VIEWS, cycles=(0, 6, 12, 18), steps=list(range(6, 361, 6)), keep=3),
    # ECMWF IFS 9 km (Benjamin 10-31 1:58 AM "build the euro 9km option"): the same IFS run on ECMWF's free 0.1 deg open data
    # (ifs/0p1/oper, -sfc / -pl files, out about 2 h after the 0.25 deg files, since 10-20-26). Kept small: Washington-scale
    # views + Pacific NW tight only (no North America / Pacific NW wide), 0-144 h every 3 h, newest run only. The crop at 0.1 deg
    # (about 400 x 240 points) is smaller than the 0.25 deg global crop, so a run is ~1/3 the size of an ECMWF 0.25 run.
    "ifs9": dict(grid="ll", res=0.1, views=("puget", "wa", "wwa", "ewa", "passes", "newa", "lm", "bc", "pnwt"), cycles=(0, 6, 12, 18),
                 steps=list(range(3, 145, 3)), keep=2, as_model="ifs"),
    # ECMWF ENS (EPS) 0.25 open data, 50 perturbed members (no control in the open files), 00/12Z to 360 h. Mean/spread/probability
    # computed here from the members (the open em/es file only appears once the whole run is out). 10-30-26 (Benjamin's saved order).
    # 10-31 (Benjamin "06Z/18Z ensembles"): + 06/18Z, which ECMWF runs to 144 h only (3-hourly; we keep the 6-hourly steps);
    # keep_long keeps the newest 00/12Z run on the site too, so 360 h never drops off (same as "ifs")
    # 10-31 6:08 PM (Benjamin "Go for it on the eps 3 hourly"): 3-hourly to 144 h (as ECMWF publishes it), then 6-hourly to 360 h;
    # 06/18Z 3-hourly to 144 h. ~84 steps per 00/12Z run instead of 60 (publish ~40 % longer, ~+35 MB per run in R2)
    "eps":  dict(grid="ll", views=GLOBAL_VIEWS, cycles=(0, 6, 12, 18), steps=list(range(3, 145, 3)) + list(range(150, 361, 6)), keep=4, grid_from="ifs",
                 steps_short=list(range(3, 145, 3)), short_cycles=(6, 18), keep_long=True, note="3-hourly to F+144, then 6-hourly"),
    # AIFS ensemble (stage 4): 50 members, 00/06/12/18Z, 6-hourly to 360 h; 2 m temp + 500 mb height (z / g), same products as "eps"
    # 10-31: + 06/18Z (AIFS ENS 06/18Z run the full 360 h)
    "aens": dict(grid="ll", views=GLOBAL_VIEWS, cycles=(0, 6, 12, 18), steps=list(range(6, 361, 6)), keep=4, grid_from="ifs"),
    # 11-03 (Benjamin t2141u queue: "NOAA WaveWatch III ... swell period, swell period + significant wave height, significant wave height"):
    # NOAA GFS-Wave (WAVEWATCH III, global 0.25 deg, the same grid as GFS), public domain, NOAA's AWS open-data bucket. 00/06/12/18Z,
    # hourly to 120 h then 3-hourly to 384 h; kept 3-hourly to 120 h then 6-hourly to 384 h (84 steps). Wave fields only.
    "gfsw": dict(grid="ll", views=GLOBAL_VIEWS, cycles=(0, 6, 12, 18), steps=list(range(3, 121, 3)) + list(range(126, 385, 6)), keep=2, grid_from="gfs",
                 note="3-hourly to F+120, then 6-hourly"),
    # 11-03 (Benjamin t2169u, waves tab): NOAA OISST v2.1 daily sea surface temperature anomaly (NCEI, public domain), regridded from its
    # 0.125-offset 0.25 deg grid to the GFS 0.25 deg grid (same crop / layers); one "run" = the newest 14 daily analyses (tools/fast/oisst.py)
    "oisst": dict(grid="ll", views=GLOBAL_VIEWS, cycles=(0,), steps=list(range(0, 14 * 24, 24)), keep=1, grid_from="gfs", note="daily analyses, newest 14 days"),
    # 12-01 (Benjamin t3514u): EXPERIMENTAL ECMWF swell period + swell height >= 10 s, derived from the free IFS wave stream (pp1d, period-band heights h1012..h2530,
    # mean direction) and the 10 m wind (oper stream). Own model so no ECMWF run in R2 changes; hidden preview only (site-shipped pdata), 0.25 deg like "ifs"
    "ifsw": dict(grid="ll", views=("puget", "wa", "wwa", "ewa", "passes", "newa", "lm", "bc", "pnwt", "pnw", "wc", "na"), cycles=(0, 12), steps=list(range(3, 145, 3)) + list(range(150, 361, 6)), keep=1, grid_from="ifs",
                 note="experimental swell, 3-hourly to F+144 then 6-hourly to F+360 (same steps as the ECMWF 00/12Z run; wave stream has the six period bands to F+360)"),
    # 11-26 (Benjamin t3413u): NOAA CoastWatch / NESDIS-STAR multi-mission altimeter sea level anomaly (RADS NRT SLA, 0.25 deg, public), regridded to the GFS
    # 0.25 deg grid like OISST. Waves tab, next to the SST anomaly. Views where a 0.25 deg altimetry grid reads well: NE Pacific, North Pacific, West
    # Coast, Pacific NW (no Washington / Puget Sound / BC frames: 1-2 grid cells across the whole coast). One "run" = the newest 14 daily maps (tools/fast/sla.py)
    "sla": dict(grid="ll", views=("nepac", "npac", "wc", "pnw"), cycles=(0,), steps=list(range(0, 14 * 24, 24)), keep=1, grid_from="gfs", note="daily maps, newest 14 days"),
}
MINFO = {"rrfsna": dict(name="NOAA RRFS", site="RRFS NA", res="13 km", noaa=True),
         "aens": dict(name="ECMWF AIFS Ensemble", site="AIFS ENS", res="0.25\u00b0 \u00b7 50 members", credit_as="aifs"),
         "nbm": dict(name="NOAA NBM", site="NBM", res="2.5 km", noaa=True),
         "eps": dict(name="ECMWF Ensemble", site="ECMWF EPS", res="0.25\u00b0 \u00b7 50 members", credit_as="ifs"),
         "ifs9": dict(name="ECMWF IFS", site="ECMWF 9 km", res="9 km (0.1\u00b0)", credit_as="ifs"),
         "gfsw": dict(name="NOAA WaveWatch III", site="NOAA WW3", res="0.25\u00b0", noaa=True),
         "oisst": dict(name="NOAA OISST v2.1", site="NOAA OISST", res="0.25\u00b0 daily", noaa=True),
         "ifsw": dict(name="ECMWF Swell (exp.)", site="ECMWF Swell exp.", res="0.25\u00b0", credit_as="ifs"),

         "sla": dict(name="NOAA Sea Level Anomaly", site="NOAA Sea Height", res="0.25\u00b0 daily", noaa=True)}
def as_model(m): return MODELS.get(m, {}).get("as_model", m)   # ifs9 = IFS (same fields / products / units), only the files differ
def minfo(m):
    return MINFO.get(m) or RD.MODELS[m]
EPS_URL = "https://data.ecmwf.int/forecasts/{d}/{h:02d}z/ifs/0p25/enfo/{d}{h:02d}0000-{s}h-enfo-ef"
AENS_URL = "https://data.ecmwf.int/forecasts/{d}/{h:02d}z/aifs-ens/0p25/enfo/{d}{h:02d}0000-{s}h-enfo-pf"
ENS_SRC = {"eps": (EPS_URL, "gh", 1.0), "aens": (AENS_URL, "z", 1 / 9.80665)}   # 500 mb height: IFS ENS gh (m), AIFS ENS z (m2/s2)

NBM_URL = "https://noaa-nbm-grib2-pds.s3.amazonaws.com/blend.{d}/{h:02d}/core/blend.t{h:02d}z.core.f{s:03d}.co.grib2"
class NbmReader:
    """NBM core step: exact idx-line lookups ("VAR:level:time:extra") with HTTP ranges. Values on the NDFD 2.5 km Lambert grid,
    row 0 = south (like HRRR)."""
    def __init__(self, c, s):
        self.c, self.s, self.bytes = c, s, 0; self.url = NBM_URL.format(d=f"{c:%Y%m%d}", h=c.hour, s=s)
        self.idx = RD.get(self.url + ".idx").decode().splitlines()
    def get(self, var_level, tdesc, extra="", latlon=False):
        import eccodes as ec
        for k, l in enumerate(self.idx):
            p = l.split(":")
            if len(p) > 6 and f"{p[3]}:{p[4]}" == var_level and p[5] == tdesc and p[6] == extra:
                a = int(p[1]); b = int(self.idx[k + 1].split(":")[1]) - 1 if k + 1 < len(self.idx) else a + 40_000_000
                blob = RD.get(self.url, (a, b)); self.bytes += len(blob); g = ec.codes_new_from_message(blob)
                nx, ny = ec.codes_get(g, "Nx"), ec.codes_get(g, "Ny"); v = ec.codes_get_values(g).reshape(ny, nx)
                alt = ec.codes_get(g, "alternativeRowScanning") == 1   # NDFD grids: every other row runs east to west
                fix = (lambda a: np.concatenate([a[:1], a[1:]], 0)) if not alt else (lambda a: np.where((np.arange(ny) % 2 == 1)[:, None], a[:, ::-1], a))
                v = fix(np.where(v > 9e20, np.nan, v))
                if latlon:
                    la = ec.codes_get_array(g, "latitudes").reshape(ny, nx); lo = ec.codes_get_array(g, "longitudes").reshape(ny, nx)   # eccodes gives these in natural order
                    ec.codes_release(g); return la, np.where(lo > 180, lo - 360, lo), v
                ec.codes_release(g); return v
        raise KeyError(f"{var_level} {tdesc} {extra}")
def _nbm(var_level, tdesc, conv, every=1, extra=""):
    def g(R, m):
        if R.s % every: raise KeyError(var_level)
        return conv(R.get(var_level, tdesc(R.s), extra))
    return g
NBM_FIELDS = {
    "t2m":  (_nbm("TMP:2 m above ground", lambda s: f"{s} hour fcst", lambda k: (k - 273.15) * 1.8 + 32), "F"),
    "gust": (_nbm("GUST:10 m above ground", lambda s: f"{s} hour fcst", lambda v: v * 2.23694), "mph"),
    "tcc":  (_nbm("TCDC:surface", lambda s: f"{s} hour fcst", lambda v: np.clip(v, 0, 100)), "%"),
    "nq1":  (_nbm("APCP:surface", lambda s: f"{s - 1}-{s} hour acc fcst", lambda v: np.clip(v, 0, None) / 25.4), "in"),
    "nq6":  (_nbm("APCP:surface", lambda s: f"{s - 6}-{s} hour acc fcst", lambda v: np.clip(v, 0, None) / 25.4, every=6), "in"),
    "ns6":  (_nbm("ASNOW:surface", lambda s: f"{s - 6}-{s} hour acc fcst", lambda v: np.clip(v, 0, None) / 0.0254, every=6), "in"),
    "tstm": (_nbm("TSTM:surface", lambda s: f"{s - 3}-{s} hour acc fcst", lambda v: np.clip(v, 0, 100), every=3, extra="probability forecast"), "%"),
    "maxt": (_nbm("TMAX:2 m above ground", lambda s: f"{s - 12}-{s} hour max fcst", lambda k: (k - 273.15) * 1.8 + 32), "F"),   # 12 h periods end 00Z (max) / 12Z (min)
    "mint": (_nbm("TMIN:2 m above ground", lambda s: f"{s - 12}-{s} hour min fcst", lambda k: (k - 273.15) * 1.8 + 32), "F"),   # 12 h periods end 00Z (max) / 12Z (min)
}

class _NoSt:
    def field(self, *a, **k): raise StopIteration
# Stage 4 extras (10-30): per-step member params beyond 2 m temp + 500 mb height. name: (param, level, kind, scale, offset)
#   kind "ms": mean (+ sd); "p90": mean + 90th percentile; "pc": mean + chance >= threshold. Memory: one param's member stack at a time.
ENS_EXTRA = {"tp": ("tp", None, "p90", 39.3701, 0), "sf": ("sf", None, "p90", 393.701, 0), "10fg": (("10fg", "10fg3", "10fg6"), None, "p90", 2.23694, 0),   # ENS: 10fg / 10fg3 to 144 h (3 h max), 10fg (6 h) after
             "msl": ("msl", None, "ms", 0.01, 0), "t850": ("t", "850", "ms", 1.0, -273.15), "mucape": ("mucape", None, "pc", 1.0, 0),
             # old site "EPS lows / highs" = ENS mean of member extremes: 2 m max/min over the last 3 h (to 144 h) or 6 h (after), deg F
             "mx2t": (("mx2t3", "mx2t6"), None, "m", 1.8, -459.67), "mn2t": (("mn2t3", "mn2t6"), None, "m", 1.8, -459.67),
             # 10-30 meteograms page member grids only (mean not written as a map field): cloud cover %, precipitable water in
             # (IFS ENS tcwv; AIFS ENS has only tcw = vapour + cloud water)
             "tcc": ("tcc", None, "m", 1.0, 0), "pwat": (("tcwv", "tcw"), None, "m", 0.0393701, 0)}
# 10-30 meteograms page: per-member values at these places (old site's 22 meteogram towns + passes + a few more), one small
# mem_fFFF.json per ensemble step -> plumes / member views drawn in the browser. Names = run.json "points" names.
MEM_POINTS = ("Seattle", "Tacoma", "Everett", "Arlington", "Bellingham", "Olympia", "Portland", "Port Angeles", "Forks", "Aberdeen",
              "Ocean Shores", "Spokane", "Yakima", "Wenatchee", "Tri-Cities", "Walla Walla", "Moses Lake", "Ellensburg", "Pullman", "Omak",
              "Bellevue", "Granite Falls", "Mount Vernon", "Leavenworth", "North Bend", "Enumclaw", "Longview", "Centralia", "Port Townsend",
              "Sequim", "Chelan", "Winthrop", "Colville", "Packwood", "Skykomish", "Goldendale", "Shelton", "Monroe",
              "Snoqualmie", "Stevens", "White", "Blewett", "Chinook", "Satus", "Sherman", "Harts", "Wauconda", "Disautel",
              "Astoria", "Newport OR", "Mt. Baker Ski Area")
# Meteogram-only sample points (not drawn as map labels). Official NWS ASOS/AWOS pins
# (api.weather.gov/stations, retrieved 2026-11-03; same as regions/stations.json).
# "Newport OR" is distinct from Newport, WA in EXTRA_TOWNS["ewa"] (48.180 N, 117.043 W).
METEO_POINTS = (
    ("Astoria", 46.15694, -123.8825),      # KAST Astoria Regional Airport
    ("Newport OR", 44.58028, -124.05806),  # KONP Newport Municipal Airport
    ("Mt. Baker Ski Area", 48.861667, -121.678889),   # Heather Meadows base area, 4,300 ft (mtbaker.us GPS + mountain stats; 3DEP 4,221 ft)
    # 12-02-26 (Benjamin t3527u): Harts Pass (48.7207 N, 120.6701 W, 6,200 ft, same pin as temp_maps.WA_PASSES) is also listed here because the
    # baked R2 manifest town/pass slots predate it (scheduled runs copy those slots), so new runs would otherwise drop it. town_points() lets a
    # baked manifest slot win by name, so a later static republish does not duplicate it.
    ("Harts", 48.7207, -120.6701),
)
# 12-02-26 (Benjamin t3522u): Mt. Baker Ski Area is listed like a pass (Pass Forecaster rows + meteograms, elevation = ski area base) but is
# not a map label. Kind and the pass-height correction (LAPSE_T_F_PER_FT * (model ground - 4,300 ft), as for passes) are fixed per model.
METEO_KIND = {"Mt. Baker Ski Area": "pass", "Harts": "pass"}
METEO_C = {"hrrr": {"Mt. Baker Ski Area": -0.06, "Harts": -0.07}, "rrfs": {"Mt. Baker Ski Area": -1.53, "Harts": -0.33},
           "gfs": {"Mt. Baker Ski Area": -2.07, "Harts": -2.68}, "ifs": {"Mt. Baker Ski Area": -1.37, "Harts": -2.32},
           "eps": {"Mt. Baker Ski Area": -1.37, "Harts": -2.32}, "aens": {"Mt. Baker Ski Area": -1.37, "Harts": -2.32},
           "aifs": {"Mt. Baker Ski Area": -2.52, "Harts": -3.03}, "ifs9": {"Mt. Baker Ski Area": -0.16, "Harts": -2.4}}   # NBM: none (as for every NBM pass)
# LCC global (fi_g, fj_g) at those pins (HRRR/RRFS share the 3 km Lambert; NBM is its own).
# Crop-relative fi,fj = fi_g - crop[0], fj_g - crop[2], then nearest for 3 km grids.
# Checked 11-28-26 against the live manifest crop and the Newport WA slot (exact match).
METEO_LCC_IJ = {
    "hrrr": {"Astoria": (911.1110147189127, 224.78776459662578), "Newport OR": (855.9556477966942, 203.6697754507785),
             "Mt. Baker Ski Area": (993.713788257411, 306.1314464116234), "Harts": (982.1987002793566, 329.0136179880738)},
    "rrfs": {"Astoria": (911.1110147189127, 224.78776459662578), "Newport OR": (855.9556477966942, 203.6697754507785),
             "Mt. Baker Ski Area": (993.713788257411, 306.1314464116234), "Harts": (982.1987002793566, 329.0136179880738)},
    "nbm":  {"Astoria": (1153.2871848121822, 351.2489043547182), "Newport OR": (1082.2375307626676, 329.9112916071273),
             "Mt. Baker Ski Area": (1265.1284697232845, 446.9742283367163), "Harts": (1252.314250757434, 477.1081325182536)},
}
MEM_SCALE = {"2t": 10, "tp": 100, "sf": 10, "10fg": 1, "mx2t": 1, "mn2t": 1, "t850": 10, "gh": 1, "msl": 10, "mucape": 1, "tcc": 1, "pwat": 100,
             "kr": 10}   # stored as ints (value * scale)
# 12-14-26 (Benjamin t4069u, EPS Kuchera snow on the meteograms page): ECMWF ENS member Kuchera ratio "kr" at MEM_POINTS, 6-hourly steps only.
# Tmax = warmest of 2 m T and T at these levels that are above the member's ground (level pressure < its surface pressure sp);
# ratio = 12 + 2 (271.16 - Tmax) if Tmax > 271.16 K, else 12 + (271.16 - Tmax), floored at 0 (Kuchera 2006; same as the KSEA EPS
# Kuchera plume of 12-14). The browser multiplies each step's member snow water (sf increment) by the ratio at the end of the step.
# Points only: 2 m T and 850 mb T are reused from the messages already read; sp and T at 1000/925/700/600/500 add 6 x 50 messages a step.
KU_LEVS = (1000, 925, 850, 700, 600, 500)
def kuchera_ratio(tmax):
    """Official Kuchera (2006) / NOAA VLab snow-to-liquid ratio from column max T (K), capped [0, 30]."""
    tmax = np.asarray(tmax, float)
    d = 271.16 - tmax
    return np.clip(np.where(tmax > 271.16, 12.0 + 2.0 * d, 12.0 + d), 0.0, 30.0)
SPAG_LEVELS = (5520, 5760)   # 552 / 576 dam member lines (trough / ridge)

def _ens_member_blob(TM, url, rng, tries=4):
    """One ECMWF ENS / AIFS ENS member byte range. TM.get already walks the Google / AWS / ECMWF mirrors; this retries the
    whole walk on transient errors (including truncated reads) so one dropped member does not wipe the field for the step."""
    import http.client
    last = None
    for k in range(tries):
        try:
            blob = TM.get(url, rng)
            if not blob or len(blob) < 8: raise RuntimeError(f"short member message ({0 if not blob else len(blob)} bytes)")
            return blob
        except Exception as e:
            last = e
            if getattr(e, "code", None) == 404: raise   # not out yet: the cycle retries the step later
            msg = str(e)
            transient = isinstance(e, (TimeoutError, ConnectionError, OSError, http.client.IncompleteRead, RuntimeError)) or any(
                s in msg for s in ("503", "502", "500", "429", "timed out", "reset", "Incomplete", "EOF"))
            if not transient or k == tries - 1: raise
            time.sleep(1.5 * (k + 1))
    raise last

class EpsReader:
    """ECMWF ENS / AIFS ENS step: downloads the 50 member messages (HTTP ranges) and keeps running sums for 2 m temp and 500 mb
    height, plus (stage 4 extras) precip / snow / gust mean + 90th percentile, MSLP and 850 mb temp means, MUCAPE chance >= 500,
    member low centres and 500 mb member lines (spaghetti) on the model's cropped grid. f() = ensemble mean, extra() = the rest."""
    st = _NoSt()
    def __init__(self, c, s, kind="eps", crop=None, P=None):
        import eccodes as ec
        TM = RD
        from concurrent.futures import ThreadPoolExecutor
        self.c, self.s, self.bytes, self.crop = c, s, 0, crop
        url, zp, zs = ENS_SRC[kind]; base = url.format(d=f"{c:%Y%m%d}", h=c.hour, s=s)
        idx = [json.loads(l) for l in TM.get(base + ".index").decode().splitlines()]
        mem = [x for x in idx if x.get("type") in ("pf", "cf")]
        def fetch(x): return x, _ens_member_blob(TM, base + ".grib2", (x["_offset"], x["_offset"] + x["_length"] - 1))
        def decode(blob):
            self.bytes += len(blob); g = ec.codes_new_from_message(blob)
            ni, nj = ec.codes_get(g, "Ni"), ec.codes_get(g, "Nj")
            la0, lo0, d = ec.codes_get(g, "latitudeOfFirstGridPointInDegrees"), ec.codes_get(g, "longitudeOfFirstGridPointInDegrees"), ec.codes_get(g, "iDirectionIncrementInDegrees")
            v = ec.codes_get_values(g).reshape(nj, ni).astype(np.float64); ec.codes_release(g)
            if not hasattr(self, "lat"):
                self.lat = la0 - d * np.arange(nj); lon = (lo0 + d * np.arange(ni) + 180) % 360 - 180; self.o = np.argsort(lon); self.lon = lon[self.o]
            return v[:, self.o]
        acc = {}; self.X = {}; self.M = {}
        MP = [p for p in (P or []) if p["n"] in MEM_POINTS] if crop else []   # member values at these places (meteograms page)
        self.mem_names = [p["n"] for p in MP]
        # 11-02: the open-data index lists members in a shuffled order that differs per step, so every member list is sorted by the
        # real ECMWF member number and the numbers are stored with the values (mem json "num"): row k is the same member at every step.
        num_ = lambda x: int(x.get("number") or 0)
        self.MN = {}
        def memo(par, a, num):   # a: cropped member field -> one int per place; num: its ECMWF member number
            if not MP: return
            try: self.M.setdefault(par, []).append([None if v is None else int(round(v * MEM_SCALE[par])) for v in sample_pts(a, MP)]); self.MN.setdefault(par, []).append(num)
            except Exception as e: print(f"{kind} f{s:03d} members {par}: {str(e)[:80]}", flush=True)
        core = sorted([x for x in mem if x["param"] == "2t" or (x["param"] == zp and x.get("levelist") == "500")], key=num_)
        gh_members = []; ku = {}   # ku: member number -> {"2t" | "sp" | "t<lev>": values at MP (K / Pa)} for the Kuchera ratio
        with ThreadPoolExecutor(8) as ex:
            for x, blob in ex.map(fetch, core):
                par = "gh" if x["param"] == zp else x["param"]; v = decode(blob) * (zs if par == "gh" else 1.0)
                a = acc.setdefault(par, dict(n=0, s=np.zeros_like(v), q=np.zeros_like(v), c=np.zeros_like(v)))
                a["n"] += 1; a["s"] += v; a["q"] += v * v
                if par == "2t": a["c"] += v <= 273.15
                if par == "gh" and crop: gh_members.append(self._crop(v).astype(np.float32))
                if MP: memo(par, self._crop(v * (1.8 if par == "2t" else 1.0) - (459.67 if par == "2t" else 0.0)), num_(x))   # 2 m temp in deg F
                if MP and kind in ("eps", "aens") and par == "2t": ku.setdefault(num_(x), {})["2t"] = _pts_k(self._crop(v), MP)   # Kuchera (12-14)
            if len(acc) < 2 or min(a["n"] for a in acc.values()) < 40: raise RuntimeError(f"eps f{s}: only {[(k, a['n']) for k, a in acc.items()]} members")
            self.n = acc["2t"]["n"]; self.A = acc
            if not crop: return
            # extras: one param at a time (cropped member stacks, float32)
            for name, (par, lev, kind_, sc, off) in ENS_EXTRA.items():
                for p_ in (par if isinstance(par, tuple) else (par,)):   # first listed param this step carries (e.g. tcwv before tcw)
                    xs = sorted([x for x in mem if x["param"] == p_ and (lev is None or x.get("levelist") == lev)], key=num_)
                    if len(xs) >= 40: break
                if len(xs) < 40: continue
                if kind == "aens" and name in ("tp", "sf"): sc = sc / 1000.0   # AIFS ENS precip / snow water come in kg/m2 (mm), IFS ENS in m
                st = None; last_e = None
                for attempt in range(3):   # 12-19: retry the whole member stack; never publish a step that silently dropped this field
                    try:
                        st = np.stack([self._crop(decode(blob) * sc + off).astype(np.float32) for x, blob in ex.map(fetch, xs)])
                        break
                    except Exception as e:
                        last_e = e
                        print(f"{kind} f{s:03d} {name}: attempt {attempt + 1}/3 failed ({str(e)[:100]})", flush=True)
                        time.sleep(2 * (attempt + 1))
                if st is None:
                    raise RuntimeError(f"{kind} f{s:03d} {name}: member fetch failed after retries ({last_e})")
                if name in ("tp", "sf"): st = np.clip(st, 0, None)
                if name == "tcc" and float(np.nanmax(st)) <= 1.01: st = st * 100.0   # fraction -> %
                if MP and name in MEM_SCALE:
                    for a_, x_ in zip(st, xs): memo(name, a_, num_(x_))
                if MP and kind in ("eps", "aens") and name == "t850":
                    for a_, x_ in zip(st, xs): ku.setdefault(num_(x_), {})["t850"] = _pts_k(a_ - off, MP)
                self.X[name] = st.mean(0)
                if kind_ == "p90": self.X[name + "90"] = np.percentile(st, 90, axis=0)
                if kind_ == "pc": self.X[name + "p"] = (st >= 500).mean(0) * 100
                if name == "msl":
                    self.lows, self.X["lowp"] = self._lows(st)
                    # 11-01: a low's stack index k -> real ECMWF member number (ens json "mnum"; the site shows "Mem N"); sorted since 11-02
                    self.lows_num = [int(x.get("number") or 0) for x in xs]
                del st
            # 12-16 (Benjamin t4166u): AIFS ENS too (its open data has sp + T at all KU_LEVS for every member; 6-hourly steps already)
            if MP and kind in ("eps", "aens") and ku and s % 6 == 0:   # 12-16: 6-hourly steps only (saves EPS time); the page uses the next stored ratio for a 3 h step
                try: self._kuchera(mem, fetch, decode, ex, MP, num_, ku)
                except Exception as e: print(f"{kind} f{s:03d} members kr: {str(e)[:100]}", flush=True)
        if gh_members: self.spag = self._spag(np.stack(gh_members)); del gh_members
    def _crop(self, v):
        i0, i1, j0, j1 = self.crop; return roll_ll(v)[i0:i1, j0:j1]
    def _kuchera(self, mem, fetch, decode, ex, MP, num_, ku):
        """Member Kuchera ratio at MP -> self.M["kr"] (x10 ints, rows sorted by member number like every other member field)."""
        num_mp = len(MP)
        for p_, lev in [("sp", None)] + [("t", str(l)) for l in KU_LEVS if l != 850]:   # one param at a time (50 messages)
            xs = sorted([x for x in mem if x["param"] == p_ and (lev is None or x.get("levelist") == lev)], key=num_)
            if len(xs) < 40: raise RuntimeError(f"{p_}{lev or ''}: {len(xs)} members")
            for x, blob in ex.map(fetch, xs): ku.setdefault(num_(x), {})[p_ if lev is None else "t" + lev] = _pts_k(self._crop(decode(blob)), MP)
        need = ["2t", "sp"] + ["t%d" % l for l in KU_LEVS]
        for n in sorted(ku):
            d = ku[n]
            if any(k not in d for k in need): continue
            tm = np.array(d["2t"], float)
            for l in KU_LEVS: tm = np.fmax(tm, np.where(l * 100.0 < d["sp"], d["t%d" % l], np.nan))   # levels under the ground skipped
            r = kuchera_ratio(tm)
            self.M.setdefault("kr", []).append([None if not np.isfinite(v) else int(round(float(v) * MEM_SCALE["kr"])) for v in r]); self.MN.setdefault("kr", []).append(n)
        if len(self.M.get("kr", [])) < 40: self.M.pop("kr", None); self.MN.pop("kr", None); raise RuntimeError("fewer than 40 complete members")
        assert all(len(row) == num_mp for row in self.M["kr"])
    def _lows(self, st):
        """Member low centres (local MSLP minima at least 2 mb below their 5-deg surroundings) + share of members with a centre
        within ~300 km of each point (%). Positions are cropped-grid (row, col) like the town slots."""
        from scipy.ndimage import gaussian_filter, minimum_filter, uniform_filter, binary_dilation
        lows, dens = [], np.zeros(st.shape[1:], np.float32)
        yy, xx = np.mgrid[-12:13, -24:25]; disk = (yy / 12.0) ** 2 + (xx / 24.0) ** 2 <= 1   # 3 deg lat x 6 deg lon (~300 km at 50N)
        for k, p in enumerate(st):
            g = gaussian_filter(p.astype(float), 1.5)
            mn = (g == minimum_filter(g, size=21, mode="nearest")) & (uniform_filter(g, size=21, mode="nearest") - g >= 2.0) & (g < 1008)
            mn[:3] = mn[-3:] = False; mn[:, :3] = mn[:, -3:] = False
            r, c = np.nonzero(mn)
            for i, j in zip(r, c): lows.append([int(k), int(i), int(j), round(float(p[i, j]), 1)])
            if len(r): dens += binary_dilation(mn, structure=disk)
        return lows, dens / len(st) * 100
    def _spag(self, gh):
        """500 mb member lines at SPAG_LEVELS, on a 2x coarser grid, simplified; vertices as (row, col) * 10 integers."""
        import contourpy
        from scipy.ndimage import gaussian_filter
        out = {str(L): [] for L in SPAG_LEVELS}
        for k, z in enumerate(gh):
            zc = gaussian_filter(z.astype(float), 1.0)[::2, ::2]
            gen = contourpy.contour_generator(z=zc, line_type="Separate")
            for L in SPAG_LEVELS:
                for ln in gen.lines(L):
                    ln = _rdp(ln, 0.35)
                    if len(ln) < 3: continue
                    out[str(L)].append([k] + [int(round(v * 20)) for xy in ln for v in (xy[1], xy[0])])   # (row, col) on the full grid * 10
        return out
    def _mean(self, p): a = self.A[p]; return a["s"] / a["n"]
    def _sd(self, p): a = self.A[p]; mu = a["s"] / a["n"]; return np.sqrt(np.clip(a["q"] / a["n"] - mu * mu, 0, None))
    def f(self, name):
        if name == "t2m": return self.lat, self.lon, self._mean("2t")
        if name == "Z:500": return self.lat, self.lon, self._mean("gh")
        raise KeyError(name)
    def extra(self, name):
        if name == "t2sd": return self._sd("2t") * 1.8
        if name == "p32": return self.A["2t"]["c"] / self.n * 100.0
        if name == "z5sd": return self._sd("gh")
        raise KeyError(name)
    def cropped(self, name):   # already on the cropped grid (no roll / crop in step_job)
        if name not in self.X: raise KeyError(name)
        return self.X[name]
def _rdp(P, eps):
    """Ramer-Douglas-Peucker line simplification (iterative)."""
    P = np.asarray(P); n = len(P)
    if n < 3: return P
    keep = np.zeros(n, bool); keep[0] = keep[-1] = True; stack = [(0, n - 1)]
    while stack:
        a, b = stack.pop()
        if b <= a + 1: continue
        d = P[b] - P[a]; L = np.hypot(*d) or 1e-9; seg = P[a + 1:b] - P[a]
        dist = np.abs(seg[:, 0] * d[1] - seg[:, 1] * d[0]) / L; k = int(np.argmax(dist))
        if dist[k] > eps: keep[a + 1 + k] = True; stack += [(a, a + 1 + k), (a + 1 + k, b)]
    return P[keep]
def _ens(name):
    def g(R, m):
        if m not in ("eps", "aens"): raise KeyError(name)
        return R.extra(name)
    return g
class Cropped(np.ndarray): pass   # marker: getter already returned the model's cropped grid
def _ensc(src):
    def g(R, m):
        if m not in ("eps", "aens"): raise KeyError(src)
        return np.asarray(R.cropped(src)).view(Cropped)
    return g

def steps_for(m, hour):
    """Forecast hours a cycle of model m carries (ECMWF 0.25 06/18Z stop at 144 h)."""
    MD = MODELS[m]
    return MD["steps_short"] if hour in MD.get("short_cycles", ()) else MD["steps"]
NOAA = ("hrrr", "gfs", "rrfs", "rrfsna")

def _patch_models(M):
    """In-memory only (live tools untouched): RRFS pressure-level fields come from its prslev file."""
    if "rrfs" in M.MODELS and "prs" not in M.MODELS["rrfs"]: M.MODELS["rrfs"]["prs"] = M.MODELS["rrfs"]["url"].replace(".2dfld.", ".prslev.")
    # ECMWF 9 km: the IFS reader pointed at the 0.1 deg files (surface and pressure levels are separate files there)
    TM = M.TM
    if "ifs9" not in TM.MODELS:
        # ECMWF's own AWS mirror of the open data (same files; ~6x faster than data.ecmwf.int from the box, 14 vs 2.2 MB/s,
        # and it keeps the 2000-connection portal free): a 9 km step is ~114 MB of GRIB (39 fields)
        E9 = "https://ecmwf-forecasts.s3.eu-central-1.amazonaws.com/{d}/{h:02d}z/"
        TM.MODELS["ifs9"] = dict(TM.MODELS["ifs"], site="ECMWF 9 km", res="0.1\u00b0",
                                 url={"sfc": E9 + "ifs/0p1/oper/{d}{h:02d}0000-{s}h-oper-fc-sfc", "pl": E9 + "ifs/0p1/oper/{d}{h:02d}0000-{s}h-oper-fc-pl"})
    if "ifs9" not in M.MODELS: M.MODELS["ifs9"] = dict(M.MODELS["ifs"], site="ECMWF 9 km", res="0.1\u00b0")

def _f(key, conv): return lambda R, m: conv(np.asarray(R.f(key)[2], float))
def _raw(key, conv):
    def g(R, m):
        if m not in NOAA: raise KeyError(key)
        return conv(np.asarray(R._idx(key, R.url)[2], float))
    return g
def _apcp(R, m):
    if m in NOAA: return np.asarray(R.acc0("APCP:surface")[2], float) / 25.4
    tp = np.asarray(R.f("tp")[2], float); return tp * 1000 / 25.4 if m == "ifs" else tp / 25.4
def _refc(R, m):
    if m not in ("hrrr", "rrfs"): raise KeyError("refc")
    k = "REFC:entire atmosphere" + (" (considered as a single layer)" if m == "rrfs" else "")
    return np.clip(np.asarray(R._idx(k, R.url)[2], float), -10, 80)
def _ltng(R, m):
    if m == "hrrr": return np.clip(np.asarray(R._idx("LTNG:entire atmosphere", R.url)[2], float), 0, None)
    if m == "rrfs": return np.clip(np.asarray(R._idx("LTNG:entire atmosphere", R.url, (f"{R.s - 1}-{R.s} hour max fcst",))[2], float), 0, None)   # hourly max
    raise KeyError("ltng")
# Severe tab (Benjamin 10-31 9:15 AM "simulated radar + updraft helicity ... helicity streaks. 0-3km cape, surface cape, lapse rates",
# 9:30 AM "Severe tab, then ensembles"): HRRR / RRFS only, all from the files already read (checked 10-31 .idx: wrfsfc / RRFS 2dfld + prslev)
def _uh(R, m):   # 2-5 km updraft helicity, max over the hour ending at the step (RRFS hourly to F84 since 11-12-26; older runs past F48 were 3-hourly, last hour of each 3 h only)
    if m not in ("hrrr", "rrfs"): raise KeyError("uh")
    return np.clip(np.asarray(R._idx("MXUPHL:5000-2000 m above ground", R.url, (f"{R.s - 1}-{R.s} hour max fcst",))[2], float), 0, None)
def _cape3(R, m):
    if m not in ("hrrr", "rrfs"): raise KeyError("cape3")
    return np.clip(np.asarray(R._idx("CAPE:0-3000 m above ground", R.url)[2], float), 0, None)
def _srh03(R, m):   # 0-3 km storm-relative helicity (same files, fills the third channel of the "svr" pack)
    if m not in ("hrrr", "rrfs"): raise KeyError("srh03")
    return np.asarray(R._idx("HLCY:3000-0 m above ground", R.url)[2], float)
def _lr75(R, m):   # 700-500 mb lapse rate, C/km
    if m not in ("hrrr", "rrfs"): raise KeyError("lr75")
    t7, t5 = (np.asarray(R.f(k)[2], float) for k in ("T:700", "T:500")); z7, z5 = (np.asarray(R.f(k)[2], float) for k in ("Z:700", "Z:500"))
    return (t7 - t5) / np.maximum((z5 - z7) / 1000.0, 0.5)
FRZP_LEVS = (1000, 925, 850, 700, 600, 500)
KU_LEVS_NOAA = (1000, 950, 925, 900, 850, 800, 750, 700, 600, 500)
KU_LEVS_EC = (1000, 925, 850, 700, 600, 500)
# 12-29-26 (Benjamin): denser pressure levels for the freezing / snow level on the NOAA models. With ECMWF's 6 levels an 850 mb
# level under high terrain left a ~5,000 ft gap up to 700 mb and hid warm layers aloft. Kuchera keeps its own KU_LEVS_* sets.
FRZP_LEVS_HIRES = (1000, 950, 925, 900, 875, 850, 825, 800, 775, 750, 700, 600, 500)
FRZP_LEVS_BY_MODEL = {"hrrr": FRZP_LEVS_HIRES, "rrfs": FRZP_LEVS_HIRES, "gfs": KU_LEVS_NOAA}

def _rh_from_q(t_c, q, p_hpa):
    q = np.maximum(np.asarray(q, float), 0.0)
    e = q * p_hpa / np.maximum(0.622 + 0.378 * q, 1e-6)
    es = 6.112 * np.exp(17.67 * t_c / np.maximum(t_c + 243.5, 1.0))
    return np.clip(100.0 * e / np.maximum(es, 1e-6), 1.0, 100.0)

def _rh_from_td(t_c, td_c):
    e = 6.112 * np.exp(17.67 * td_c / np.maximum(td_c + 243.5, 1.0))
    es = 6.112 * np.exp(17.67 * t_c / np.maximum(t_c + 243.5, 1.0))
    return np.clip(100.0 * e / np.maximum(es, 1e-6), 1.0, 100.0)

def stull_wet_bulb_c(t_c, rh):
    """Stull (2011) wet-bulb temperature (C) from air temperature (C) and RH (%), clamped <= t_c."""
    t_c = np.asarray(t_c, float); rh = np.clip(np.asarray(rh, float), 1.0, 100.0)
    tw = (t_c * np.arctan(0.151977 * np.sqrt(rh + 8.313659))
          + np.arctan(t_c + rh) - np.arctan(rh - 1.676331)
          + 0.00391838 * (rh ** 1.5) * np.arctan(0.023101 * rh) - 4.686035)
    return np.minimum(tw, t_c)

def wet_bulb_c(t_c, rh, p_hpa=1013.25):
    """12-29-26: pressure-aware psychrometric wet-bulb temperature (C) from T (C), RH (%) and pressure (hPa), used for the snow
    level only (FRAM freezing rain keeps stull_wet_bulb_c). Solves es(Tw) - e = gamma (T - Tw) with Newton steps."""
    t_c = np.asarray(t_c, float)
    rh = np.clip(np.asarray(rh, float), 1.0, 100.0)
    gamma = np.maximum(np.asarray(p_hpa, float), 100.0) * (1004.67 / (0.62198 * 2.501e6))
    with np.errstate(invalid="ignore", over="ignore"):
        d = np.maximum(t_c + 243.5, 50.0)
        es = 6.112 * np.exp(17.67 * t_c / d)
        e = es * (rh / 100.0)
        tw = t_c - (es - e) / (es * (17.67 * 243.5) / (d * d) + gamma)
        for _ in range(4):
            d = np.maximum(tw + 243.5, 50.0)
            es_w = 6.112 * np.exp(17.67 * tw / d)
            tw = tw - (es_w - e - gamma * (t_c - tw)) / (es_w * (17.67 * 243.5) / (d * d) + gamma)
    return np.minimum(tw, t_c)

def _tw_profile(z_sfc, sp, levs, Z_list, T_list, RH_list, thresh=0.5, warm_sfc=None):
    """Wet-bulb profile for profile_crossing_ft, solved only where it can matter: walking down from the top, cells whose
    crossing is already found higher up are skipped, and cold cells (T <= thresh, so Tw <= thresh) are solved only when
    the next valid level below could be the crossing."""
    n = len(levs); out = [None] * n
    done = np.zeros(np.shape(z_sfc), bool)
    def ok(k):
        v = np.isfinite(Z_list[k]) & np.isfinite(T_list[k]) & (Z_list[k] > z_sfc + 1.0)
        return v if sp is None else v & (sp >= levs[k] * 100.0)
    oks = [ok(k) for k in range(n)]
    warm_below = np.ones_like(done) if warm_sfc is None else np.asarray(warm_sfc, bool); wb = [None] * n
    for k in range(n):   # is the next valid level below k possibly above thresh?
        wb[k] = warm_below
        warm_below = np.where(oks[k], T_list[k] > thresh, warm_below)
    for k in range(n - 1, -1, -1):
        T = T_list[k]; need = oks[k] & ~done & ((T > thresh) | wb[k])
        tw = np.array(T, float)
        if need.any():
            h = RH_list[k]; h = _rh_from_q(T[need], h[1][need], float(levs[k])) if isinstance(h, tuple) else h[need]
            tw[need] = wet_bulb_c(T[need], h, float(levs[k]))
        done |= need & (tw > thresh)
        out[k] = tw
    return out

def profile_crossing_ft(z_sfc, val_sfc, sp_pa, levs, Z_list, V_list, thresh=0.0):
    """Highest above-ground level (ft MSL) where a vertical profile crosses 'thresh' searching TOP-DOWN.
    Masks underground pressure levels (sp_pa < lev*100 or Z <= z_sfc + 1 m), handles warm noses/inversions,
    and extrapolates downward at 6.5 C/km when the entire above-ground column is <= thresh (e.g. cold mountain pass)."""
    z_sfc = np.asarray(z_sfc, float); val_sfc = np.asarray(val_sfc, float)
    sp = None if sp_pa is None else np.asarray(sp_pa, float)
    nodes_z = [np.asarray(Z_list[k], float) for k in range(len(levs) - 1, -1, -1)] + [z_sfc]
    nodes_v = [np.asarray(V_list[k], float) for k in range(len(levs) - 1, -1, -1)] + [val_sfc]
    nodes_ok = []
    for k in range(len(levs) - 1, -1, -1):
        p_pa = levs[k] * 100.0
        ok = np.isfinite(Z_list[k]) & np.isfinite(V_list[k]) & (Z_list[k] > z_sfc + 1.0)
        if sp is not None: ok = ok & (sp >= p_pa)
        nodes_ok.append(ok)
    nodes_ok.append(np.isfinite(z_sfc) & np.isfinite(val_sfc))

    out = np.full(z_sfc.shape, np.nan, float)
    z_hi = np.full(z_sfc.shape, np.nan, float)
    v_hi = np.full(z_sfc.shape, np.nan, float)
    has_hi = np.zeros(z_sfc.shape, bool)
    for zi, vi, oki in zip(nodes_z, nodes_v, nodes_ok):
        top_warm = oki & (~has_hi) & (vi > thresh)
        out = np.where(np.isnan(out) & top_warm, zi, out)
        cross = oki & has_hi & np.isnan(out) & (v_hi <= thresh) & (vi > thresh)
        w = (vi - thresh) / np.maximum(vi - v_hi, 1e-6)
        out = np.where(cross, zi + w * (z_hi - zi), out)
        z_hi = np.where(oki, zi, z_hi)
        v_hi = np.where(oki, vi, v_hi)
        has_hi = has_hi | oki

    cold_all = np.isnan(out) & np.isfinite(z_sfc) & np.isfinite(val_sfc)
    out = np.where(cold_all, np.maximum(0.0, z_sfc + (val_sfc - thresh) / 0.0065), out)
    return np.clip(out * 3.28084, 0.0, 20000.0)

def _frz_and_snwlvl(R, m):
    """Unified terrain-aware top-down freezing level (T=0 C, ft MSL) and wet-bulb snow level (Tw=0.5 C, ft MSL)
    across HRRR, RRFS, GFS, IFS, and AIFS."""
    if m not in ("hrrr", "rrfs", "gfs", "ifs", "aifs"): raise KeyError("frz")
    if "_frz_snw" in R.cache: return R.cache["_frz_snw"]
    t2m_c = np.asarray(R.f("t2m")[2], float) - 273.15
    try: td2m_c = np.asarray(R.f("td2m")[2], float) - 273.15
    except KeyError: td2m_c = t2m_c
    try: z_sfc = np.asarray(R.f("orog")[2], float)
    except KeyError: z_sfc = np.zeros_like(t2m_c)
    try: sp = np.asarray(R.f("sp")[2], float)
    except KeyError: sp = None
    sp_hpa = (sp / 100.0) if sp is not None else 1013.25 * np.exp(-np.maximum(z_sfc, 0.0) / 8400.0)
    tw2m_c = wet_bulb_c(t2m_c, _rh_from_td(t2m_c, td2m_c), sp_hpa)
    want_levs = FRZP_LEVS_BY_MODEL.get(m, FRZP_LEVS)
    if want_levs is not FRZP_LEVS and hasattr(R, "prefetch"):   # download the extra levels side by side
        R.prefetch([f"{v}:{p}" for p in want_levs for v in ("T", "Z", "Q")])
    levs, Z_list, T_list, Tw_list = [], [], [], []
    for p in want_levs:
        try:
            tp = np.asarray(R.f(f"T:{p}")[2], float) - 273.15
            zp = np.asarray(R.f(f"Z:{p}")[2], float)
        except KeyError:
            continue
        try:
            qp = np.asarray(R.f(f"Q:{p}")[2], float)
            rhp = ("q", qp)
        except KeyError:
            try: rhp = np.asarray(R.f(f"RH:{p}")[2], float)
            except KeyError: rhp = np.full_like(tp, 80.0)
        levs.append(p); Z_list.append(zp); T_list.append(tp); Tw_list.append(rhp if isinstance(rhp, tuple) else np.asarray(rhp, float))
    if not levs: raise KeyError("frz")
    Tw_list = _tw_profile(z_sfc, sp, levs, Z_list, T_list, Tw_list, 0.5, tw2m_c > 0.5)
    frz = profile_crossing_ft(z_sfc, t2m_c, sp, levs, Z_list, T_list, thresh=0.0)
    snw = np.minimum(frz, profile_crossing_ft(z_sfc, tw2m_c, sp, levs, Z_list, Tw_list, thresh=0.5))
    R.cache["_frz_snw"] = (frz, snw)
    return frz, snw

def _frz(R, m): return _frz_and_snwlvl(R, m)[0]
def _snwlvl(R, m): return _frz_and_snwlvl(R, m)[1]
def _frzp(R, m):
    if m not in ("ifs", "aifs"): raise KeyError("frzp")
    return _frz(R, m)

def _lr03(R, m):   # 0-3 km AGL lapse rate, C/km: 2 m temp vs the temperature 3 km above the model ground (pressure levels, linear in height)
    if m not in ("hrrr", "rrfs"): raise KeyError("lr03")
    zs = np.asarray(R.f("orog")[2], float); ts = np.asarray(R.f("t2m")[2], float); zt = zs + 3000.0
    Z, T = [], []
    for p in (1000, 925, 850, 750, 700, 600, 500, 400):
        try: Z.append(np.asarray(R.f(f"Z:{p}")[2], float)); T.append(np.asarray(R.f(f"T:{p}")[2], float))
        except KeyError: continue
    t3 = np.full(zs.shape, np.nan)
    for k in range(len(Z) - 1):
        hit = np.isnan(t3) & (Z[k] <= zt) & (Z[k + 1] >= zt); w = (zt - Z[k]) / np.maximum(Z[k + 1] - Z[k], 1.0)
        t3 = np.where(hit, T[k] + w * (T[k + 1] - T[k]), t3)
    return (ts - t3) / 3.0

def _asnow(R, m):
    if m == "ifs": return np.clip(_ec("sf")(R, m), 0, None) * 393.701
    if m == "aifs": return np.clip(_ec("sf")(R, m), 0, None) * 0.393701
    if m not in ("hrrr", "rrfs"): raise KeyError("asnow")
    return np.asarray(R.acc0("ASNOW:surface")[2], float) / 0.0254

def _prev_step(m, c, s):
    st = [0] + [x for x in steps_for(m, c.hour) if x < s]; return st[-1]

def _inc(R, m, what):
    """Water (in) that fell in this output interval: run total now minus at the previous step. what: 'tp' or 'sf'."""
    k = f"_inc_{what}"
    if k in R.cache: return R.cache[k]
    s0 = _prev_step(m, R.c, R.s)
    if m in NOAA:
        now = np.asarray(R.acc0("APCP:surface")[2], float) / 25.4
        prev = 0.0 if s0 == 0 else np.asarray(RD.Reader(getattr(R, "m", m), R.c, s0).acc0("APCP:surface")[2], float) / 25.4
    else:
        uf = 1 / 25.4 if m == "aifs" else 39.3701
        now = np.asarray(R.st.field(what)[2], float) * uf
        prev = 0.0 if s0 == 0 else np.asarray(RD.Step(R.m, R.c, s0).field(what)[2], float) * uf
    R.cache[k] = r = np.clip(now - prev, 0, None); return r

def _gfs_ptype_frac(R, key):
    """Interval-averaged GFS precip-type fraction (0..1) from GRIB2 'ave' records, de-averaging 6 h buckets at F006/F012/...
    into exact 3 h sub-bucket fractions when the preceding step is s-3. Falls back to instantaneous flag if ave is missing."""
    ck = f"_gfs_frac_{key}"
    if ck in R.cache: return R.cache[ck]
    try:
        a_now = np.clip(np.asarray(R.ave(key)[2], float), 0.0, 1.0)
        s0 = _prev_step("gfs", R.c, R.s)
        if R.s % 6 == 0 and s0 == R.s - 3 and s0 > 0:
            a_prev = np.clip(np.asarray(RD.Reader(getattr(R, "m", "gfs"), R.c, s0).ave(key)[2], float), 0.0, 1.0)
            frac = np.clip(2.0 * a_now - a_prev, 0.0, 1.0)
        else:
            frac = a_now
    except Exception:
        frac = (np.asarray(R._idx(key, R.url)[2], float) > 0.5).astype(float)
    R.cache[ck] = frac
    return frac

def _gsnow_inc(R, m):
    """GFS 10:1 snowfall increment (in) for this step: 10 * interval_APCP * interval_CSNOW_ave (pre-accumulated into 'asnow')."""
    if m != "gfs": raise KeyError("gsnow_inc")
    return 10.0 * _inc(R, "gfs", "tp") * _gfs_ptype_frac(R, "CSNOW:surface")

def _tmax_col(R, m):
    """Warmest temperature (K) of 2 m and above-ground pressure levels (1000..500 mb) for the Kuchera ratio."""
    t = np.asarray(R.f("t2m")[2], float)
    try: sp = np.asarray(R.f("sp")[2], float)
    except KeyError: sp = None
    levs = KU_LEVS_NOAA if m in NOAA else KU_LEVS_EC
    for lev in levs:
        try: tl = np.asarray(R.f(f"T:{lev}")[2], float)
        except KeyError: continue
        if sp is not None: tl = np.where(sp >= lev * 100.0, tl, -np.inf)
        t = np.maximum(t, tl)
    return t

def _hrrr_swe_inc(R):
    """HRRR snow water (in) in this output interval from run-total WEASD (0-N hour acc) de-accumulation."""
    k = "_inc_weasd"
    if k in R.cache: return R.cache[k]
    try:
        s0 = _prev_step(R.m, R.c, R.s)
        now = np.asarray(R.acc0("WEASD:surface")[2], float) / 25.4
        prev = 0.0 if s0 == 0 else np.asarray(RD.Reader(R.m, R.c, s0).acc0("WEASD:surface")[2], float) / 25.4
        r = np.clip(np.nan_to_num(now - prev, nan=0.0), 0, None)
    except Exception as e:
        print(f"[kinc] hrrr WEASD unavailable at F{R.s} ({e}); falling back to APCP x CSNOW", flush=True)
        r = _inc(R, "hrrr", "tp") * (np.asarray(R._idx(M_NO("csnow"), R.url)[2], float) > 0.5)
    R.cache[k] = r
    return r

def _rrfs_swe_inc(R, m):
    """RRFS / RRFS-NA snow water (in) in this output interval: interval APCP where ASNOW grows, capped at ASNOW/4
    during rain-dominated mixed hours (CRAIN > 0.5) to prevent rain contamination while preserving pure wet snow."""
    k = "_inc_rrfs_swe"
    if k in R.cache: return R.cache[k]
    try:
        s0 = _prev_step(R.m, R.c, R.s)
        now = np.asarray(R.acc0("ASNOW:surface")[2], float) / 0.0254
        prev = 0.0 if s0 == 0 else np.asarray(RD.Reader(R.m, R.c, s0).acc0("ASNOW:surface")[2], float) / 0.0254
        das = np.clip(np.nan_to_num(now - prev, nan=0.0), 0.0, None)
        ap = _inc(R, m, "tp")
        try: crain = np.asarray(R._idx(M_NO("crain"), R.url)[2], float) > 0.5
        except Exception: crain = np.zeros_like(ap, dtype=bool)
        swe = np.where(crain, np.minimum(ap, das / 4.0), ap)
        r = np.where(das > 0.001, swe, 0.0)
    except Exception as e:
        print(f"[kinc] {R.m} ASNOW unavailable at F{R.s} ({e}); falling back to APCP x CSNOW", flush=True)
        r = _inc(R, m, "tp") * (np.asarray(R._idx(M_NO("csnow"), R.url)[2], float) > 0.5)
    R.cache[k] = r
    return r

def _kinc(R, m):
    """Kuchera snowfall (in) in this output interval: snow water x ratio, where ratio = 12 + 2*(271.16 - Tmax) for
    Tmax > 271.16 K (warm side 2x slope) and 12 + (271.16 - Tmax) for Tmax <= 271.16 K (cold side 1x slope), capped [0, 30]."""
    if m not in ("hrrr", "rrfs", "rrfsna", "gfs", "ifs", "aifs"): raise KeyError("kinc")
    if m in ("ifs", "aifs"): swe = _inc(R, m, "sf")
    elif m == "hrrr": swe = _hrrr_swe_inc(R)
    elif m in ("rrfs", "rrfsna"): swe = _rrfs_swe_inc(R, m)
    else: swe = _inc(R, m, "tp") * _gfs_ptype_frac(R, "CSNOW:surface")
    return swe * kuchera_ratio(_tmax_col(R, m))

def fram_ilr(tw_c, rate_in_hr, wind_kt):
    """Official FRAM (Sanders & Barjenbruch 2016, Wea. Forecasting 31, 1041-1060, Eqs. 2-7) ice-to-liquid ratio
    from wet-bulb temp (C), precip rate (in/hr), and 10 m wind speed (kt).
    12-31-26 audit: replaced ad-hoc linear approximations and swapped weights with exact Eqs. (2)-(7)."""
    tw = np.asarray(tw_c, float); r = np.asarray(rate_in_hr, float); w = np.clip(np.asarray(wind_kt, float), 0.0, 30.0)
    tw_c7 = np.maximum(tw, -7.0)   # Sanders & Barjenbruch (2016) p. 1055: all Tw < -7 C set to -7 C
    ilr_p = 0.1395 * np.power(np.maximum(r, 0.02), -0.541)   # Eq. (2); dataset min P = 0.02 in/hr
    ilr_t = -0.0071 * (tw_c7 ** 3) - 0.1039 * (tw_c7 ** 2) - 0.3904 * tw_c7 + 0.5545   # Eq. (3)
    ilr_w = 0.0014 * (w ** 2) + 0.0027 * w + 0.7574   # Eq. (4)
    ilr = np.where(
        tw > -0.35,
        0.70 * ilr_p + 0.29 * ilr_t + 0.01 * ilr_w,   # Eq. (5)
        np.where(
            w > 12.0,
            0.73 * ilr_p + 0.01 * ilr_t + 0.26 * ilr_w,   # Eq. (6)
            0.79 * ilr_p + 0.20 * ilr_t + 0.01 * ilr_w,   # Eq. (7)
        ),
    )
    return np.where((tw <= 1.0) & (r > 0.0), np.clip(ilr, 0.0, 1.09), 0.0)

def _fzinc(R, m):
    """FRAM freezing rain ice accretion (in) in this output interval."""
    if m not in ("hrrr", "rrfs", "gfs", "ifs"): raise KeyError("fzinc")
    if m == "gfs": fz = _gfs_ptype_frac(R, "CFRZR:surface")
    elif m in NOAA: fz = (np.asarray(R._idx(M_NO("cfrzr"), R.url)[2], float) > 0.5).astype(float)
    else: fz = np.isin(np.rint(np.asarray(R.f("ptype")[2], float)), (3, 12)).astype(float)
    liq = _inc(R, m, "tp") * fz
    if not np.any(liq > 0): return liq
    dt_hr = max(1.0, float(R.s - _prev_step(m, R.c, R.s)))
    rate = liq / dt_hr
    t2m_c = np.asarray(R.f("t2m")[2], float) - 273.15
    try: td2m_c = np.asarray(R.f("td2m")[2], float) - 273.15
    except KeyError: td2m_c = t2m_c
    tw_c = stull_wet_bulb_c(t2m_c, _rh_from_td(t2m_c, td2m_c))
    try:
        u10 = np.asarray(R.f("u10")[2], float); v10 = np.asarray(R.f("v10")[2], float)
        wkt = np.hypot(u10, v10) * 1.94384
    except KeyError:
        wkt = np.full_like(t2m_c, 10.0)
    return liq * fram_ilr(tw_c, rate, wkt)
WAVE_URL = "https://data.ecmwf.int/forecasts/{d}/{h:02d}z/ifs/0p25/wave/{d}{h:02d}0000-{s}h-wave-fc"
def _wave(R, m):
    """ECMWF IFS wave model (WAM, open data 0.25 deg; the old site's 0.1 deg wave files are no longer published): significant wave
    height (ft), mean wave direction as a unit vector pointing where the waves travel, mean period (s). Land = swh -0.5 (drawn as land)."""
    if m != "ifs": raise KeyError("wave")
    if "_wave" in R.cache: return R.cache["_wave"]
    import eccodes as ec
    TM = RD
    base = WAVE_URL.format(d=f"{R.c:%Y%m%d}", h=R.c.hour, s=R.s)
    try: idx = [json.loads(l) for l in TM.get(base + ".index").decode().splitlines()]
    except Exception as e:
        if "404" in str(e): raise KeyError("wave")
        raise
    out = {}
    for par in ("swh", "mwd", "mwp"):
        r = next((x for x in idx if x["param"] == par), None)
        if r is None: raise KeyError("wave")
        g = ec.codes_new_from_message(TM.get(base + ".grib2", (r["_offset"], r["_offset"] + r["_length"] - 1)))
        ni, nj = ec.codes_get(g, "Ni"), ec.codes_get(g, "Nj"); lo0 = ec.codes_get(g, "longitudeOfFirstGridPointInDegrees")
        d = ec.codes_get(g, "iDirectionIncrementInDegrees"); mv = ec.codes_get(g, "missingValue")
        v = ec.codes_get_values(g).reshape(nj, ni).astype(float); ec.codes_release(g)
        v[v == mv] = np.nan; lon = (lo0 + d * np.arange(ni) + 180) % 360 - 180; out[par] = v[:, np.argsort(lon)]
    sea = np.isfinite(out["swh"]); th = np.radians(np.nan_to_num(out["mwd"]))   # mwd = direction waves come FROM (deg, meteorological)
    R.cache["_wave"] = r = dict(swh=np.where(sea, out["swh"] * 3.28084, -0.5), wdu=np.where(sea, -np.sin(th), 0.0), wdv=np.where(sea, -np.cos(th), 0.0),
                                mwp=np.where(sea, np.nan_to_num(out["mwp"]), 0.0))
    return r
# 12-01 (Benjamin t3514u) EXPERIMENTAL swell period / swell height from the free ECMWF IFS wave stream (model "ifsw"). Not a spectral partition:
#   swell height  = sqrt(sum of the 10 s+ period-band heights squared)  (h1012 h1214 h1417 h1721 h2125 h2530; swell under 10 s is not resolved)
#   swell period  = pp1d where the peak is >= 10 s; else the centre period of the strongest 10 s+ band if those bands hold >= 15 % of the wave energy
#                   (swh^2) (a long swell hiding under a wind-sea peak); else pp1d only if the peak passes the wave-age test
#                   c_p = g Tp / 2 pi  >  1.2 U10 cos(mwd - wind dir) (cos floored at 0.1); else no swell (0 s, drawn as no swell)
# Validated 11-29..12-01 against NDBC 46002/46005/46029/46041 swell period: MAE 0.9 s (see PREVIEW_swell_euro_20261201.md).
ESWL_URL = "https://data.ecmwf.int/forecasts/{d}/{h:02d}z/ifs/0p25/{st}/{d}{h:02d}0000-{s}h-{st}-fc"
ESWL_BANDS = (("h1012", 11.0), ("h1214", 13.0), ("h1417", 15.5), ("h1721", 19.0), ("h2125", 23.0), ("h2530", 27.5))
ESWL_WIND_AGE, ESWL_MIN_FRAC = 1.2, 0.15
def _ec_grid(base, idx, par):
    import eccodes as ec
    TM = RD
    r = next((x for x in idx if x["param"] == par), None)
    if r is None: raise KeyError("eswl " + par)
    g = ec.codes_new_from_message(TM.get(base + ".grib2", (r["_offset"], r["_offset"] + r["_length"] - 1)))
    ni, nj = ec.codes_get(g, "Ni"), ec.codes_get(g, "Nj"); lo0 = ec.codes_get(g, "longitudeOfFirstGridPointInDegrees")
    d = ec.codes_get(g, "iDirectionIncrementInDegrees"); mv = ec.codes_get(g, "missingValue")
    v = ec.codes_get_values(g).reshape(nj, ni).astype(float); ec.codes_release(g)
    v[v == mv] = np.nan; lon = (lo0 + d * np.arange(ni) + 180) % 360 - 180; return v[:, np.argsort(lon)]
def swell_calc(swh, mwd, pp1d, bands, u10, v10):
    """Experimental swell period (s; 0 = no distinct swell) and swell height (m) from IFS wave fields (m, deg, s) and the 10 m wind (m/s). Pure numpy, unit-tested."""
    g = 9.80665; Tc = np.array([c for _, c in ESWL_BANDS])
    E = np.stack([np.nan_to_num(b) ** 2 for b in bands]); El = E.sum(0); Et = np.nan_to_num(swh) ** 2
    Tb = Tc[E.argmax(0)]; U = np.hypot(u10, v10)
    wdir = (np.degrees(np.arctan2(-u10, -v10))) % 360   # direction the wind blows FROM
    cosd = np.maximum(np.cos(np.radians(mwd - wdir)), 0.1)
    swellpeak = pp1d * g / (2 * np.pi) > ESWL_WIND_AGE * U * cosd
    long_ok = El >= ESWL_MIN_FRAC * np.maximum(Et, 1e-9)
    T = np.where(pp1d >= 10, pp1d, np.where(long_ok, Tb, np.where(swellpeak, pp1d, 0.0)))
    return np.where(np.isfinite(T), T, 0.0), np.sqrt(El)
def _eswl(R, m):
    """Model "ifsw": experimental ECMWF swell period (s) and swell height >= 10 s (ft), plus the mean wave direction as arrows (two copies, one per packed product). Land -0.5."""
    if m != "ifsw": raise KeyError("eswl")
    if "_eswl" in R.cache: return R.cache["_eswl"]
    TM = RD
    d, h = f"{R.c:%Y%m%d}", R.c.hour; wb = ESWL_URL.format(d=d, h=h, st="wave", s=R.s); ob = ESWL_URL.format(d=d, h=h, st="oper", s=R.s)
    try:
        widx = [json.loads(l) for l in TM.get(wb + ".index").decode().splitlines()]; oidx = [json.loads(l) for l in TM.get(ob + ".index").decode().splitlines()]
    except Exception as e:
        if "404" in str(e): raise KeyError("eswl")
        raise
    A = {p: _ec_grid(wb, widx, p) for p in ("swh", "mwd", "pp1d") + tuple(b for b, _ in ESWL_BANDS)}
    u, v = _ec_grid(ob, oidx, "10u"), _ec_grid(ob, oidx, "10v")
    assert u.shape == A["swh"].shape == v.shape, (u.shape, A["swh"].shape)
    sea = np.isfinite(A["swh"]); pp = np.nan_to_num(A["pp1d"])
    T, Hs = swell_calc(A["swh"], np.nan_to_num(A["mwd"]), pp, [A[b] for b, _ in ESWL_BANDS], np.nan_to_num(u), np.nan_to_num(v))
    th = np.radians(np.nan_to_num(A["mwd"])); du, dv = np.where(sea, -np.sin(th), 0.0), np.where(sea, -np.cos(th), 0.0)
    # sea with no swell is stored as 0.25 (s / ft), never 0: the 8-bit decode of 0 can land a hair below the first level and paint as land (hover shows "no distinct swell" under 0.5 s)
    R.cache["_eswl"] = r = dict(eswp=np.where(sea, np.maximum(T, 0.25), -0.5), eswh=np.where(sea, np.maximum(Hs * 3.28084, 0.25), -0.5), eswu=du, eswv=dv, ehu=du, ehv=dv)
    return r
ESWL_FIELDS = ("eswp", "eswh", "eswu", "eswv", "ehu", "ehv")
# 11-03: NOAA GFS-Wave (WAVEWATCH III) global 0.25 deg on NOAA's AWS open-data bucket (public domain; NOMADS has the same files)
WW3_URL = "https://noaa-gfs-bdp-pds.s3.amazonaws.com/gfs.{d}/{h:02d}/wave/gridded/gfswave.t{h:02d}z.global.0p25.f{s:03d}.grib2"
WW3_PARS = {"swh": "HTSGW:surface", "dir": "DIRPW:surface", "swper": "SWPER:1 in sequence", "swdir": "SWDIR:1 in sequence",
            "per": "PERPW:surface"}
def _ww3(R, m):
    """NOAA WAVEWATCH III (GFS-Wave): significant wave height (ft; land -0.5), primary wave direction as a unit vector pointing where
    the waves travel, primary (partition 1) swell period (s; land -0.5) and its travel direction. Same layout as _wave (lon -180..180)."""
    if m != "gfsw": raise KeyError("ww3")
    if "_ww3" in R.cache: return R.cache["_ww3"]
    import eccodes as ec
    TM = RD
    url = WW3_URL.format(d=f"{R.c:%Y%m%d}", h=R.c.hour, s=R.s)
    idx = TM.get(url + ".idx").decode().splitlines(); out = {}
    for name, vl in WW3_PARS.items():
        k = next((k for k, l in enumerate(idx) if ":".join(l.split(":")[3:5]) == vl), None)
        if k is None: raise KeyError(f"ww3 {vl}")
        a = int(idx[k].split(":")[1]); b = int(idx[k + 1].split(":")[1]) - 1 if k + 1 < len(idx) else None
        blob = TM.get(url, (a, b) if b is not None else (a, a + 40_000_000)); g = ec.codes_new_from_message(blob)
        ni, nj = ec.codes_get(g, "Ni"), ec.codes_get(g, "Nj"); mv = ec.codes_get(g, "missingValue")
        v = ec.codes_get_values(g).reshape(nj, ni).astype(float); ec.codes_release(g)
        v[v == mv] = np.nan; out[name] = np.roll(v, ni // 2, axis=1)   # lon 0..360 -> -180..180 (roll_ll turns it back)
    sea = np.isfinite(out["swh"]); th = np.radians(np.nan_to_num(out["dir"])); ts = np.radians(np.nan_to_num(out["swdir"]))   # directions waves come FROM
    # no swell partition (pure wind sea, e.g. sheltered water): the primary wave period and direction stand in (no blank holes)
    sp = np.isfinite(out["swper"]) & sea; per = np.where(sp, np.nan_to_num(out["swper"]), np.nan_to_num(out["per"]))
    tsd = np.where(sp, ts, th)
    R.cache["_ww3"] = r = dict(swh=np.where(sea, out["swh"] * 3.28084, -0.5), wdu=np.where(sea, -np.sin(th), 0.0), wdv=np.where(sea, -np.cos(th), 0.0),
                               swper=np.where(sea, per, -0.5), swdu=np.where(sea, -np.sin(tsd), 0.0), swdv=np.where(sea, -np.cos(tsd), 0.0))
    return r
def _wv(R, m): return _ww3(R, m) if m == "gfsw" else _wave(R, m)
class _WaveOnlyR:   # gfsw: no atmosphere reader, the wave getters fetch their own GRIB ranges
    def __init__(self, c, s): self.c, self.s, self.cache, self.bytes = c, s, {}, 0
GFSW_FIELDS = ("swh", "wdu", "wdv", "swper", "swdu", "swdv")
def key_field(m): return "swh" if m == "gfsw" else "eswh" if m == "ifsw" else "t2m"
IVT_P = (1000, 925, 850, 700, 600, 500, 400, 300)
def _ivt(R, m):
    """Integrated vapor transport (kg/m/s), east and north parts: (1/g) * integral of q*V dp, 1000-300 mb, trapezoid over the
    standard levels; levels below ground (surface pressure) dropped. Same formula as the old site's IVT map (ifs, aifs; + gfs)."""
    if m not in ("ifs", "aifs", "gfs"): raise KeyError("ivt")
    if "_ivt" in R.cache: return R.cache["_ivt"]
    try: sp = np.asarray(R.f("sp")[2], float)
    except KeyError: sp = None
    qu, qv = [], []
    for lev in IVT_P:
        q = np.asarray(R.f(f"Q:{lev}")[2], float); u = np.asarray(R.f(f"U:{lev}")[2], float); v = np.asarray(R.f(f"V:{lev}")[2], float)
        qu.append(q * u); qv.append(q * v)
    P = np.array(IVT_P, float) * 100.0
    iu = np.zeros_like(qu[0]); iv = np.zeros_like(qv[0])
    for k in range(len(P) - 1):
        if sp is None:
            dp = P[k] - P[k + 1]
            qu_b, qv_b = qu[k], qv[k]
        else:
            p_bot = np.minimum(sp, P[k])
            dp = np.maximum(0.0, p_bot - P[k + 1])
            qu_b = np.where(sp >= P[k], qu[k], qu[k + 1])
            qv_b = np.where(sp >= P[k], qv[k], qv[k + 1])
        iu = iu + 0.5 * (qu_b + qu[k + 1]) * dp / 9.80665
        iv = iv + 0.5 * (qv_b + qv[k + 1]) * dp / 9.80665
    R.cache["_ivt"] = r = (iu, iv); return r
def _tcc(R, m):
    t = np.asarray(R.f("tcc")[2], float); return np.clip(t * 100.0 if np.nanmax(t) <= 1.01 else t, 0, 100)
def _ir(R, m):
    b = np.asarray(R.f("ir")[2], float) - 273.15; return np.clip(np.where(b > 60, np.nan, b), -100, 60)

def _ec(*params):   # ECMWF sfc param under any of its names (10fg is 10fg3 at 93-144 h, 10fg6 elsewhere on some runs)
    def g(R, m):
        if m in NOAA: raise KeyError(params[0])
        for p in params:
            try: return np.asarray(R.st.field(p)[2], float)
            except StopIteration: continue
        raise KeyError(params[0])
    return g
def _gust(R, m):
    if m == "ifs": return _ec("10fg", "10fg3", "10fg6")(R, m) * 2.23694
    return np.asarray(R.f("gust")[2], float) * 2.23694
def _mucape(R, m):   # ECMWF mucape; GFS/HRRR/RRFS most-unstable parcel = CAPE 255-0 mb above ground
    if m in NOAA: return np.asarray(R._idx("CAPE:255-0 mb above ground", R.url)[2], float)
    if m != "ifs": raise KeyError("mucape")
    return _ec("mucape")(R, m)
def _ltgp(R, m):
    """ECMWF lightning-potential PROXY (not flash density): convective precip in the last 6 h (3 h at F+3), in inches,
    kept only where MUCAPE >= 100 J/kg. ECMWF open data has no lightning field (checked 10-29-26)."""
    if m != "ifs": raise KeyError("ltgp")
    TM = RD
    cp = _ec("cp")(R, m); s0 = R.s - 6
    if s0 > 0:
        try: cp = cp - np.asarray(TM.Step(R.m, R.c, s0).field("cp")[2], float)
        except Exception as e: raise RuntimeError(f"cp f{s0}: {e}")
    return np.where(_ec("mucape")(R, m) >= 100, np.clip(cp, 0, None) * 1000 / 25.4, 0.0)

PRT_EDGES = (0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.4)   # in/h rate bins 1..8 (bin 8 = 0.4+)
def _prt(R, m):
    """Precip type + rate in one categorical byte: 0 = none, type * 16 + rate bin (1-8); types 0 rain, 1 snow, 2 sleet / mix,
    3 freezing rain. ECMWF: ptype + tprate. NOAA: categorical CRAIN/CSNOW/CICEP/CFRZR + PRATE. (old site: MSLP + precip type)"""
    if m == "aifs": return _prt_aifs(R, m)
    if m in ("nbm", "eps", "aens"): raise KeyError("prt")
    rate = np.asarray(R.f("prate")[2], float) * 3600 / 25.4   # kg m-2 s-1 -> in/h
    if m in NOAA:
        g = lambda k: np.asarray(R._idx(M_NO(k), R.url)[2], float) > 0.5
        typ = np.where(g("cfrzr"), 3, np.where(g("cicep"), 2, np.where(g("csnow"), 1, 0)))
    else:   # ECMWF ptype: 1 rain, 3 freezing rain, 5 snow, 6 wet snow, 7 rain/snow mix, 8 ice pellets, 12 freezing drizzle
        p = np.rint(np.asarray(R.f("ptype")[2], float))
        typ = np.select([np.isin(p, (3, 12)), np.isin(p, (7, 8)), np.isin(p, (5, 6))], [3, 2, 1], 0)
    b = np.digitize(rate, PRT_EDGES) + 1
    return np.where(rate >= PRT_EDGES[0], typ * 16 + b, 0).astype(float)
def _prt_aifs(R, m):
    """AIFS precip type + rate, same coding as _prt. ECMWF AIFS open data has NO ptype and no precipitation-rate field (checked 12-15-26 on the
    00-12Z index: tp, cp, sf only), so the type is derived the way the site's ECMWF MSLP + precipitation (qpf) product already does it for AIFS:
    the snowfall share of the 6 h period ending at the valid time, sf / tp (>= 70 % snow, 30-70 % mix, else rain). Rate = the 6 h mean of tp
    (in/h). Not available from AIFS, so never drawn: freezing rain / ice (that needs the instantaneous ptype). tp and sf are kg m-2 (mm)."""
    TM = RD; HS = RD
    s0 = _prev_step(m, R.c, R.s); per = max(1, R.s - s0)
    tp1 = np.asarray(R.st.field("tp")[2], float); sf1 = np.asarray(R.st.field("sf")[2], float)
    if s0 > 0:
        st0 = TM.Step(getattr(R, "m", m), R.c, s0); tp0 = np.asarray(st0.field("tp")[2], float); sf0 = np.asarray(st0.field("sf")[2], float)
    else: tp0 = sf0 = 0.0
    dtp = np.clip(tp1 - tp0, 0, None); dsf = np.clip(sf1 - sf0, 0, None)
    share = np.where(dtp > 1e-3, np.clip(dsf / np.maximum(dtp, 1e-9), 0, 1), 0.0)
    rate = dtp / 25.4 / per
    typ = np.where(share >= HS.SNOW_SHARE, 1, np.where(share >= HS.MIX_SHARE, 2, 0))
    b = np.digitize(rate, PRT_EDGES) + 1
    return np.where(rate >= PRT_EDGES[0], typ * 16 + b, 0).astype(float)
def M_NO(k):
    return RD.NO[k]

def _dsnod(R, m):
    """HRRR snow depth change since the run started (in): model snow depth now minus at F+0, so melt and settling count
    (Benjamin 10-26: melt-aware snow depth change for the Cascade pass view)."""
    if m not in ("hrrr", "rrfs"): raise KeyError("dsnod")
    a = np.asarray(R._idx("SNOD:surface", R.url)[2], float)
    R0 = RD.Reader(getattr(R, "m", m), R.c, 0); b = np.asarray(R0._idx("SNOD:surface", R0.url)[2], float)
    return np.clip((a - b) * 39.3701, -60, 60)

FIELDS = {   # name: (getter, units)
    "t2m":  (_f("t2m", lambda k: (k - 273.15) * 1.8 + 32), "F"),
    "gust": (_gust, "mph"),
    "mslp": (_f("msl", lambda p: p / 100.0), "mb"),
    "u10":  (_f("u10", lambda v: v * 1.94384), "kt"),
    "v10":  (_f("v10", lambda v: v * 1.94384), "kt"),
    "t850": (_f("T:850", lambda k: k - 273.15), "C"),
    "t700": (_f("T:700", lambda k: k - 273.15), "C"),
    "tcc":  (_tcc, "%"),
    "vis":  (_f("vis", lambda w: np.clip(w / 1609.34, 0, 10)), "mi"),
    "ir":   (_ir, "C"),
    "refc": (_refc, "dBZ"),
    "frz":  (_frz, "ft"),
    "snwlvl": (_snwlvl, "ft"),
    "frzp": (_frzp, "ft"),   # backward-compat alias for older cached JS
    "apcp": (_apcp, "in"),
    "asnow": (_asnow, "in"),
    # stage 1 (Benjamin 10-29-26 7:36 PM): instability + lightning
    "mucape": (_mucape, "J/kg"),
    "sbcape": (_raw("CAPE:surface", lambda v: v), "J/kg"),
    "ltng": (_ltng, "fl/km2/5min"),
    "ltgp": (_ltgp, "in"),
    "uh": (_uh, "m2/s2"), "cape3": (_cape3, "J/kg"), "srh03": (_srh03, "m2/s2"), "lr03": (_lr03, "C/km"), "lr75": (_lr75, "C/km"),   # Severe tab 10-31
    # 10-30 (Benjamin): 500 mb wind (AIFS and every model), 250 mb jet, 500 mb heights (for the height anomaly)
    "u500": (_f("U:500", lambda v: v * 1.94384), "kt"), "v500": (_f("V:500", lambda v: v * 1.94384), "kt"), "z500": (_f("Z:500", lambda z: z), "m"),
    "u250": (_f("U:250", lambda v: v * 1.94384), "kt"), "v250": (_f("V:250", lambda v: v * 1.94384), "kt"), "z250": (_f("Z:250", lambda z: z), "m"),
    "dsnod": (_dsnod, "in"),
    # 10-30 parity with the old site (global models first): levels, dewpoint, PW, precip type, 1000 mb height (thickness)
    "u850": (_f("U:850", lambda v: v * 1.94384), "kt"), "v850": (_f("V:850", lambda v: v * 1.94384), "kt"),
    "u925": (_f("U:925", lambda v: v * 1.94384), "kt"), "v925": (_f("V:925", lambda v: v * 1.94384), "kt"), "t925": (_f("T:925", lambda k: k - 273.15), "C"),
    "u700": (_f("U:700", lambda v: v * 1.94384), "kt"), "v700": (_f("V:700", lambda v: v * 1.94384), "kt"), "t500": (_f("T:500", lambda k: k - 273.15), "C"),
    "u300": (_f("U:300", lambda v: v * 1.94384), "kt"), "v300": (_f("V:300", lambda v: v * 1.94384), "kt"), "t300": (_f("T:300", lambda k: k - 273.15), "C"),
    "z300": (_f("Z:300", lambda z: z), "m"),   # 10-30 8 PM (Benjamin: "add 300mb wind to the products on the global maps"): height lines
    "z1000": (_f("Z:1000", lambda z: z), "m"),
    "d2m": (_f("td2m", lambda k: (k - 273.15) * 1.8 + 32), "F"),
    "pw": (_f("pwat", lambda v: v / 25.4), "in"),
    "prt": (_prt, "code"),
    "kinc": (_kinc, "in"), "fzinc": (_fzinc, "in"), "gsnow_inc": (_gsnow_inc, "in"),
    "swh": (lambda R, m: _wv(R, m)["swh"], "ft"), "wdu": (lambda R, m: _wv(R, m)["wdu"], "1"), "wdv": (lambda R, m: _wv(R, m)["wdv"], "1"),
    "swper": (lambda R, m: _ww3(R, m)["swper"], "s"), "swdu": (lambda R, m: _ww3(R, m)["swdu"], "1"), "swdv": (lambda R, m: _ww3(R, m)["swdv"], "1"),
    "eswp": (lambda R, m: _eswl(R, m)["eswp"], "s"), "eswh": (lambda R, m: _eswl(R, m)["eswh"], "ft"), "eswu": (lambda R, m: _eswl(R, m)["eswu"], "1"),
    "eswv": (lambda R, m: _eswl(R, m)["eswv"], "1"), "ehu": (lambda R, m: _eswl(R, m)["ehu"], "1"), "ehv": (lambda R, m: _eswl(R, m)["ehv"], "1"),
    "ivtu": (lambda R, m: _ivt(R, m)[0], "kg/m/s"), "ivtv": (lambda R, m: _ivt(R, m)[1], "kg/m/s"),
    # ECMWF ENS (model "eps" only)
    "t2sd": (_ens("t2sd"), "F"), "p32": (_ens("p32"), "%"), "z5sd": (_ens("z5sd"), "m"),
}
# ensemble-only fields (stage 4 extras): means reuse the deterministic names so the shared products / meteograms work
ENS_FIELDS = {"apcp": (_ensc("tp"), "in"), "apcp90": (_ensc("tp90"), "in"), "asnow": (_ensc("sf"), "in"), "asnow90": (_ensc("sf90"), "in"),
              "gust": (_ensc("10fg"), "mph"), "gust90": (_ensc("10fg90"), "mph"), "mslp": (_ensc("msl"), "mb"), "t850": (_ensc("t850"), "C"),
              "mucape": (_ensc("mucape"), "J/kg"), "pcape": (_ensc("mucapep"), "%"), "lowp": (_ensc("lowp"), "%"),
              "maxt": (_ensc("mx2t"), "F"), "mint": (_ensc("mn2t"), "F")}
# Packing (R2 write budget): fields used together share one RGB PNG (one channel each). A field not in a pack is its own
# grayscale PNG. run.json "packs" maps field -> [file name, channel]; the viewer reads either layout.
PACKS = {"wind": ("mslp", "u10", "v10"), "aloft": ("t850", "t700", "frz"), "accum": ("apcp", "asnow", "ltgp"),
         "conv": ("mucape", "sbcape", "ltng"), "sky": ("tcc", "vis", "ir"), "w500": ("u500", "v500", "z500"), "w250": ("u250", "v250", "z250"),
         "e2t": ("t2m", "t2sd", "p32"), "e500": ("z500", "z5sd"), "eqp": ("apcp", "apcp90", "asnow"), "eqs": ("asnow90", "gust", "gust90"),
         "emsl": ("mslp", "t850", "lowp"), "ecape": ("mucape", "pcape"),
         "w850": ("u850", "v850", "t925"), "w925": ("u925", "v925", "z1000"), "w700": ("u700", "v700", "t500"), "w300": ("u300", "v300", "t300"),
         "etx": ("maxt", "mint"), "moist": ("d2m", "pw", "prt"), "kfz": ("kinc", "fzinc"), "ivt": ("ivtu", "ivtv"), "wave": ("swh", "wdu", "wdv"), "swell": ("swper", "swdu", "swdv"),
         "eswlp": ("eswp", "eswu", "eswv"), "eswlh": ("eswh", "ehu", "ehv"),
         "nbm1": ("t2m", "gust", "tcc"), "svr": ("uh", "cape3", "srh03"), "lapse": ("lr03", "lr75"), "nbm2": ("nq1", "nq6", "ns6"), "nbm3": ("tstm", "maxt", "mint")}

IFS9_SKIP = {"swh", "wdu", "wdv"}   # ECMWF waves are 0.25 deg only (separate WAM files): not on the 9 km grid
# 11-20-26 (Benjamin "ship", t3265u): ECMWF 9 km stores ONLY the fields the WA forecast maps read (2 m temp, max gust, 10 m wind,
# precip and snow totals): no pressure-level file is pulled per step (~13 MB GRIB, ~270 KB to R2 per hour). Other ifs9 products
# simply do not show (the viewer lists only products whose fields a run carries).
# 11-20-26 (Benjamin 3:43 PM "Add Kuchera snow to the Euro 9 km"): + kinc, the standard Kuchera increment (_kinc: ECMWF 9 km snowfall water
# x ratio from the warmest of 2 m / 925 / 850 / 700 / 500 mb T, all from the 9 km files). Pulls just those 4 T messages from the 0.1 deg
# pressure-level file by byte range (~8 MB per step), not the whole file.
IFS9_ONLY = {"t2m", "gust", "u10", "v10", "apcp", "asnow", "kinc"}
SQRT_FIELDS = {"apcp", "asnow", "apcp90", "asnow90", "nq1", "nq6", "ns6", "ltgp", "kinc", "fzinc", "kuch", "fzra", "gsnow_inc"}
def q8(a, lo, hi): return np.clip(np.rint((a - lo) / (hi - lo) * 255), 0, 255).astype(np.uint8)
def rng(a):
    lo, hi = float(np.floor(np.nanmin(a))), float(np.ceil(np.nanmax(a))); return lo, max(hi, lo + 1)

def roll_ll(v):   # global lat/lon: lon -180.. -> 0..360 (0.25 deg: 1440 columns, 0.1 deg: 3600)
    return np.roll(v, -(v.shape[1] // 2), axis=1) if v.shape[1] in (1440, 3600) else v

PT_ONLY = ("frzp",)   # sampled at the town / pass points only: no map PNG (no new R2 files)
PT_FIELDS = ("frzp", "snwlvl", "t2m", "d2m", "pw", "kinc", "fzinc", "kuch", "fzra", "gust", "u10", "v10", "mslp", "apcp", "asnow", "tcc", "frz", "dsnod", "refc", "t850", "mucape",
             "nq1", "nq6", "ns6", "tstm", "maxt", "mint", "t2sd", "p32")
def meteo_extra_slots(m, crop):
    """Crop-relative slots for METEO_POINTS (Astoria, Newport OR, Mt. Baker Ski Area, Harts). Skips a point outside this model's crop."""
    if not crop or m not in MODELS:
        return []
    i0, i1, j0, j1 = crop
    ny, nx = i1 - i0, j1 - j0
    MD = MODELS[m]
    out = []
    for name, la, lo in METEO_POINTS:
        if MD["grid"] == "ll":
            rs = MD.get("res", 0.25)
            fi_g, fj_g = (90.0 - la) / rs, (lo % 360.0) / rs
        elif MD["grid"] == "lcc" and name in METEO_LCC_IJ.get(m, {}):
            fi_g, fj_g = METEO_LCC_IJ[m][name]
        else:
            continue
        fi, fj = fi_g - i0, fj_g - j0
        if MD["grid"] == "lcc":
            fi, fj = float(round(fi_g) - i0), float(round(fj_g) - j0)
        if 0 <= fi < ny - 1 and 0 <= fj < nx - 1:
            t = dict(n=name, k=METEO_KIND.get(name, "town"), fi=fi, fj=fj)
            c_ = METEO_C.get(m, {}).get(name)
            if c_ is not None: t["c"] = c_
            out.append(t)
    return out

def town_points(man, m):
    """Every town / pass slot of the model's views (deduped by name, A-Z): meteogram and Pass Forecaster sample points."""
    pts = {}
    md = (man.get("models") or {}).get(m) or {}
    for vid, V in (md.get("views") or {}).items():
        for t in V.get("towns", []):
            if t["name"] not in pts: pts[t["name"]] = dict(n=t["name"], k=t["kind"], fi=t["fi"], fj=t["fj"], **({"c": round(t["t2m_corr"], 2)} if "t2m_corr" in t else {}))
    for t in meteo_extra_slots(m, md.get("crop")):
        if t["n"] not in pts:
            pts[t["n"]] = t
    return sorted(pts.values(), key=lambda p: (p["n"].lower()))
def _pts_k(a, P):   # bilinear values at points as floats (NaN where missing), unrounded (Kuchera inputs, K / Pa)
    fi = np.clip(np.array([p["fi"] for p in P], float), 0, a.shape[0] - 1.001); fj = np.clip(np.array([p["fj"] for p in P], float), 0, a.shape[1] - 1.001)
    i, j = np.floor(fi).astype(int), np.floor(fj).astype(int); di, dj = fi - i, fj - j
    return a[i, j] * (1 - di) * (1 - dj) + a[i + 1, j] * di * (1 - dj) + a[i, j + 1] * (1 - di) * dj + a[i + 1, j + 1] * di * dj
def sample_pts(a, P):
    """Bilinear sample of a cropped grid at fractional (fi, fj) points (nearest grid point already applied for 3 km grids)."""
    fi = np.clip(np.array([p["fi"] for p in P], float), 0, a.shape[0] - 1.001); fj = np.clip(np.array([p["fj"] for p in P], float), 0, a.shape[1] - 1.001)
    i, j = np.floor(fi).astype(int), np.floor(fj).astype(int); di, dj = fi - i, fj - j
    v = a[i, j] * (1 - di) * (1 - dj) + a[i + 1, j] * di * (1 - dj) + a[i, j + 1] * (1 - di) * dj + a[i + 1, j + 1] * di * dj
    return [None if not np.isfinite(x) else round(float(x), 2) for x in v]

def step_job(args):
    m, c_str, s, crop, out, P = args if len(args) == 6 else (*args, None)
    ptv = {}
    from PIL import Image
    c = dt.datetime.strptime(c_str, "%Y%m%d%H").replace(tzinfo=dt.timezone.utc)
    i0, i1, j0, j1 = crop; t = time.time(); ranges, sizes, q = {}, {}, {}
    try: R = EpsReader(c, s, m, crop, P) if m in ("eps", "aens") else NbmReader(c, s) if m == "nbm" else _WaveOnlyR(c, s) if m in ("gfsw", "ifsw") else RD.Reader(m, c, s)
    except Exception as e: return s, None, str(e), 0, 0
    mg = as_model(m)   # getters see "ifs" for ifs9 (same params / units); R reads the 0.1 deg files
    for name, (get, units) in (NBM_FIELDS if m == "nbm" else dict(FIELDS, **ENS_FIELDS) if m in ("eps", "aens") else FIELDS).items():
        if m == "ifs9" and (name in IFS9_SKIP or name not in IFS9_ONLY): continue
        if m == "gfsw" and name not in GFSW_FIELDS: continue
        if m == "ifsw" and name not in ESWL_FIELDS: continue
        try: a = get(R, mg)
        except (KeyError, StopIteration): continue
        except Exception as e:
            if name == key_field(m) or "404" in str(e): return s, None, f"{name}: {e}", 0, time.time() - t   # step (or its prs file) not out yet: retry next pass
            print(f"{m} f{s:03d} {name}: {str(e)[:120]}", flush=True); continue
        if isinstance(a, Cropped): a = np.asarray(a, float)
        else:
            if MODELS[m]["grid"] == "ll": a = roll_ll(a)
            a = a[i0:i1, j0:j1]
        if not np.isfinite(a).any(): continue
        if name == "ir":
            from scipy.ndimage import gaussian_filter
            bad = ~np.isfinite(a)
            if bad.any():
                w = gaussian_filter((~bad).astype(float), 1.5); a = np.where(bad, gaussian_filter(np.where(bad, 0, a), 1.5) / np.maximum(w, 1e-6), a)
        if P and name in PT_FIELDS: ptv[name] = sample_pts(a, P)
        if name in PT_ONLY: continue
        a = np.where(np.isfinite(a), a, np.nanmin(a))
        if name == "prt": ranges[name] = [0.0, 255.0]; q[name] = np.clip(a, 0, 255).astype(np.uint8); continue
        if name in SQRT_FIELDS:   # precip totals: square-root steps (fine for light amounts); viewer decodes lo + (q/255)^2 (hi - lo)
            lo_, hi_ = rng(a); ranges[name] = [lo_, hi_, 2]; q[name] = q8(np.sqrt(np.clip((a - lo_) / (hi_ - lo_), 0, 1)), 0, 1); continue
        ranges[name] = rng(a); q[name] = q8(a, *ranges[name])
    packs = {}
    for pk, names in PACKS.items():
        got = [n for n in names if n in q]
        if len(got) < 2: continue
        ch = np.zeros(q[got[0]].shape + (3,), np.uint8)
        for k, n in enumerate(names):
            if n in q: ch[..., k] = q.pop(n); packs[n] = [pk, k]
        p = f"{out}/single/{pk}_f{s:03d}.png"; Image.fromarray(ch, "RGB").save(p, optimize=True); sizes[pk] = os.path.getsize(p)
    for name, a8 in q.items():
        p = f"{out}/single/{name}_f{s:03d}.png"; Image.fromarray(a8, "L").save(p, optimize=True); sizes[name] = os.path.getsize(p)
    ranges["_packs"] = packs
    if getattr(R, "lows", None) is not None or getattr(R, "spag", None):   # ensemble member low centres + 500 mb member lines
        p = f"{out}/single/ens_f{s:03d}.json"; json.dump(dict(n=R.n, lows=getattr(R, "lows", []), spag=getattr(R, "spag", {}), **({"mnum": R.lows_num} if getattr(R, "lows_num", None) else {})), open(p, "w"), separators=(",", ":"))
        sizes["ens"] = os.path.getsize(p)
    if getattr(R, "M", None):   # ensemble members at MEM_POINTS: {"n": [places], "s": {field: scale}, "v": {field: [[place values] per member]}}
        p = f"{out}/single/mem_f{s:03d}.json"; json.dump(dict(n=R.mem_names, s={k: MEM_SCALE[k] for k in R.M}, v=R.M, num=R.MN), open(p, "w"), separators=(",", ":"))
        sizes["mem"] = os.path.getsize(p)
    if ptv:   # town / pass values for meteograms (one small JSON per step, order = run.json "points")
        p = f"{out}/single/pts_f{s:03d}.json"; json.dump(ptv, open(p, "w"), separators=(",", ":")); sizes["pts"] = os.path.getsize(p)
    return s, sizes, ranges, getattr(R, "bytes", 0), time.time() - t

# ------------------------------------------------------------------------------------------------ climatology
CLIM_NPZ = {"z500": ("ncep_hgt500_mon_ltm_1991_2020.npz", "hgt"), "t850": ("ncep_t850_mon_ltm_1991_2020.npz", "t850"),
            "t2m": ("ncep_t2m_6h_ltm_1991_2020.npz", "t2m"), "pr": ("precip_mon_ltm_1991_2020.npz", "pr"),
            "pw": ("ncep_pw_mon_ltm_1991_2020.npz", "pw"),
            # 10-31 (Benjamin 12:35 PM "give me true mslp"): NCEP/NCAR R1 sea-level pressure monthly normals (PSL slp.mon.ltm.1991-2020.nc)
            "slp": ("ncep_slp_mon_ltm_1991_2020.npz", "slp")}
CLIM_UNITS = {"z500": "m", "t850": "C", "t2m": "F", "pr": "mm/day", "pw": "in", "slp": "mb"}
CLIM_SOURCE = {"pr": "PRISM 1991-2020 normals (US, 4 km) + CPC Global Unified Gauge 1991-2020 (land, 0.5 deg) + GPCP v2.3 1991-2020 (ocean, 2.5 deg); "
                     "built by clim/src/build_precip_clim.py"}
def _clim_src(fn):
    return next(p for p in (os.environ.get("WX_CLIM_DIR", ""), os.path.join(HERE, "clim"), "/workspace/wx-models-site/fast_deploy/clim")
                if p and os.path.exists(os.path.join(p, fn)))
def clim_static(m, out, LA, LO, var="z500", oro_m=None):
    """1991-2020 NCEP/NCAR R1 normals of `var` on the model's cropped grid (LA, LO 2-D, any grid kind), one 16-bit-in-RGB PNG
    per slot (value = lo + (R*256+G)/65535*(hi-lo)). z500, t850: 12 monthly means (the viewer blends the two months around the
    valid time like aifs_maps.clim_at). t2m: 12 months x 4 valid hours (00/06/12/18Z) from the 6-hourly normals (PSL stamp + 6 h,
    as temp_maps.clim_t2m), moved to model terrain with 6.5 C/km like temp_maps.clim_t2m, in F; the viewer blends months and hours."""
    from PIL import Image
    from scipy.interpolate import RegularGridInterpolator
    fn, key = CLIM_NPZ[var]; z = np.load(os.path.join(_clim_src(fn), fn)); h, cl, co = z[key].astype("f4"), z["lat"], z["lon"]
    pts = np.stack([np.asarray(LA, float), np.asarray(LO, float) % 360], -1)
    wrap = co[-1] - co[0] > 350
    if not wrap:   # regional source (precip): hold edge values outside it instead of extrapolating
        pts[..., 0] = np.clip(pts[..., 0], cl.min(), cl.max()); pts[..., 1] = np.clip(pts[..., 1], co.min(), co.max())
    def it(f):
        if wrap: f = np.concatenate([f, f[:, :1]], 1); xs = np.append(co, co[0] + 360.0)
        else: xs = co
        return RegularGridInterpolator((cl[::-1], xs), f[::-1], bounds_error=False, fill_value=None)(pts)
    slots = []
    if var == "t2m":
        vt = dt.datetime(2001, 1, 1) + dt.timedelta(hours=6) + np.arange(h.shape[0]) * dt.timedelta(hours=6)   # valid times (non-leap year)
        mon = np.array([t.month for t in vt]); hr = np.array([t.hour for t in vt])
        zfix = None if oro_m is None else -0.0065 * (oro_m - it(z["zs"]))
        for k in range(12):
            for hh in (0, 6, 12, 18):
                c = it(h[(mon == k + 1) & (hr == hh)].mean(0))
                if zfix is not None: c = c + zfix
                slots.append(c * 1.8 + 32)
    elif var == "pw":   # moved to model terrain with a 2.3 km water-vapor scale height (as the old site's PW anomaly)
        zf = 1.0 if oro_m is None else np.exp(-(oro_m - it(z["zs"])) / 2300.0)
        slots = [it(h[k]) * zf for k in range(12)]
    else: slots = [it(h[k]) for k in range(12)]
    files, ranges = [], []
    for k, a in enumerate(slots):
        lo, hi = float(np.floor(a.min())), float(np.ceil(a.max())); hi = max(hi, lo + 1)
        q = np.clip(np.rint((a - lo) / (hi - lo) * 65535), 0, 65535).astype(np.uint32)
        rgb = np.zeros(a.shape + (3,), np.uint8); rgb[..., 0] = q >> 8; rgb[..., 1] = q & 255
        f_ = f"static/clim_{var}_{m}_{k:02d}.png"; Image.fromarray(rgb, "RGB").save(f"{out}/{f_}", optimize=True)
        files.append(f_); ranges.append([lo, hi])
    d = dict(files=files, ranges=ranges, units=CLIM_UNITS[var], source=CLIM_SOURCE.get(var, "NCEP/NCAR Reanalysis 1 1991-2020 (NOAA PSL)"))
    if var == "t2m": d["hours"] = [0, 6, 12, 18]
    return d

def _mpl_hex(c, fallback="#1b1d22"):
    from matplotlib.colors import to_hex
    try: return to_hex(c, keep_alpha=False)
    except Exception: return fallback


def _font_weight(t):
    # house_style.font() bakes the weight into Montserrat-wNNN.ttf and leaves FontProperties at its default,
    # so get_fontweight() is "normal" even when the file is 600 / 700 / 800.
    fp = t.get_fontproperties()
    fname = fp.get_file() if hasattr(fp, "get_file") else ""
    base = os.path.basename(fname or "")
    if base.startswith("Montserrat-w") and base[12:15].isdigit(): return int(base[12:15])
    w = t.get_fontweight()
    if isinstance(w, (int, float)) and int(w) >= 200: return int(w)
    return {"ultralight": 200, "light": 300, "normal": 400, "regular": 400, "medium": 500,
            "semibold": 600, "demibold": 600, "bold": 700, "extrabold": 800, "black": 900}.get(str(w).lower(), 600)


def _halo_pt(t):
    for e in (t.get_path_effects() or []):
        lw = getattr(e, "_linewidth", None)
        if lw is None and isinstance(getattr(e, "_gc", None), dict): lw = e._gc.get("linewidth")
        if lw: return float(lw)
    return 2.6


def label_items(fig, ax):
    """Name labels and town / pass markers in figure fractions (same anchors as the towns PNG).

    Number artists ("88") are omitted: the viewer still paints the live value at the manifest slot.
    Placement and collision are whatever temp_maps already resolved; this only records the result.
    """
    fig.canvas.draw(); r = fig.canvas.get_renderer()
    Wd, Hd = fig.get_size_inches() * fig.dpi
    items = []
    for ln in getattr(ax, "lines", []):
        mk = ln.get_marker()
        if mk is None or mk in ("None", " ", ""): continue
        ms, mew = float(ln.get_markersize() or 0), float(ln.get_markeredgewidth() or 0)
        fill, stroke = _mpl_hex(ln.get_markerfacecolor()), _mpl_hex(ln.get_markeredgecolor(), "#ffffff")
        try: pts = ln.get_transform().transform(ln.get_xydata())
        except Exception: continue
        for x, y in pts:
            items.append(dict(k="m", mk=str(mk), x=round(float(x) / Wd, 5), y=round(1 - float(y) / Hd, 5),
                              ms=round(ms, 2), mew=round(mew, 2), fill=fill, stroke=stroke))
    for t in list(getattr(ax, "texts", [])):
        if not t.get_visible(): continue
        s = t.get_text()
        if not s or s == "88": continue
        bb = t.get_window_extent(r)
        items.append(dict(k="t", t=s, x=round(float(bb.x0) / Wd, 5), y=round(1 - (float(bb.y0) + float(bb.y1)) / 2 / Hd, 5),
                          size=round(float(t.get_fontsize()), 2), w=_font_weight(t),
                          style="italic" if t.get_fontstyle() == "italic" else "",
                          fill=_mpl_hex(t.get_color()), halo=round(_halo_pt(t), 2)))
    return items


def write_town_labels(path, items):
    if not items: return None
    os.makedirs(os.path.dirname(path), exist_ok=True)
    json.dump(dict(v=1, items=items), open(path, "w"), separators=(",", ":"))
    return path


def place_view_towns(TM, ax, vid, field):
    """Site town placement for one view (static() and the label export). "88" stands in for the live number."""
    f88 = lambda v: None if not np.isfinite(v) else "88"
    if vid in WA_LIKE and vid != "wa":
        l0, l1, a0, a1 = TM.VIEWS[vid]["ll"]; ins = lambda la_, lo_: a0 + 0.05 <= la_ <= a1 - 0.05 and l0 + 0.05 <= lo_ <= l1 - 0.05
        keepT, keepP = TM.WA_TOWNS, TM.WA_PASSES
        first = TOWN_SETS.get(vid, []); names = {t[0] for t in first}
        TM.WA_TOWNS = [t for t in first + [t for t in keepT if t[0] not in names] + EXTRA_TOWNS.get(vid, []) if ins(t[1], t[2])]
        TM.WA_PASSES = {k: v for k, v in {**keepP, **(BC_PASSES_FAST if vid in ("bc", "lm") else {})}.items() if ins(v[1], v[2])}
        try: return TM.towns(ax, "wa", field, f88) or []
        finally: TM.WA_TOWNS, TM.WA_PASSES = keepT, keepP
    return TM.towns(ax, vid, field, f88) or []


# ------------------------------------------------------------------------------------------------ static
def extra_views(TM, ccrs):
    lcc = lambda lon: ccrs.LambertConformal(central_longitude=lon, central_latitude=47.3, standard_parallels=(45, 49))
    TM.VIEWS.setdefault("wwa", dict(label="Western Washington", size=(16, 15), proj=lcc(-122.6), ll=(-126.0, -119.2, 45.5, 49.15), box=(-127.5, -117.5, 44.5, 50.2)))
    TM.VIEWS.setdefault("ewa", dict(label="Eastern Washington", size=(16, 15), proj=lcc(-118.6), ll=(-122.0, -115.2, 45.45, 49.15), box=(-123.5, -113.5, 44.5, 50.2)))
    # Benjamin 10-29-26 7:11 PM: fast site's "Pacific NW (high-res)" frame moved ~100 mi northwest, same zoom/size
    # (live site unchanged: this only edits the in-memory copy used by the fast encoder). 100 mi = 161 km: +71 mi N, +71 mi W at 46 N.
    if not TM.VIEWS["pnwhr"].get("fast_shift"):
        dlat, dlon = 113.8 / 111.2, -113.8 / (111.2 * np.cos(np.radians(46.0)))
        V0 = TM.VIEWS["pnwhr"]; l0, l1, a0, a1 = V0["ll"]; b0, b1, c0, c1 = V0["box"]
        TM.VIEWS["pnwhr"] = dict(V0, proj=ccrs.LambertConformal(central_longitude=-120 + dlon, central_latitude=45.5 + dlat, standard_parallels=(42, 49)),
                                 ll=(l0 + dlon, l1 + dlon, a0 + dlat, a1 + dlat), box=(b0 + dlon, b1 + dlon, c0 + dlat, c1 + dlat), fast_shift=True)
    # Puget Sound close-up (Benjamin's saved order 10-29): Olympia to Everett, Olympics' east slopes to the Cascade foothills
    TM.VIEWS.setdefault("puget", dict(label="Puget Sound", size=(16, 15), proj=lcc(-122.45), ll=(-123.65, -121.25, 46.95, 48.25), box=(-124.3, -120.6, 46.5, 48.7)))
    # Old-site parity (10-30-26): Southern BC + Lower Mainland (old "BC rain" tab), NE WA mountains (old snow tab)
    lcb = lambda lon, lat: ccrs.LambertConformal(central_longitude=lon, central_latitude=lat, standard_parallels=(lat - 2, lat + 2))
    TM.VIEWS.setdefault("bc", dict(label="Southern BC", size=(16, 15), proj=lcb(-123.4, 49.7), ll=(-126.25, -120.5, 47.95, 51.45), box=(-128.0, -118.8, 47.0, 52.4)))
    TM.VIEWS.setdefault("lm", dict(label="Lower Mainland", size=(16, 9.5), proj=lcb(-122.35, 49.2), ll=(-123.45, -121.25, 48.86, 49.6), box=(-124.3, -120.4, 48.5, 49.95)))
    TM.VIEWS.setdefault("newa", dict(label="NE WA mountains", size=(16, 11.5), proj=lcb(-118.55, 48.3), ll=(-120.15, -116.95, 47.6, 49.0), box=(-121.0, -116.1, 47.2, 49.4)))
    TM.VIEWS.setdefault("passes", dict(label="Cascade Passes", size=(16, 15), proj=lcc(-121.2), ll=(-123.9, -118.5, 46.2, 49.05), box=(-125, -117.5, 45.4, 49.8)))
    # 11-01 / 11-10: "West Coast" (wc). Same camera as the wave-only view (wave_views.py): Mercator,
    # Vancouver Island / Washington down to northern Baja (31.8-49.8 N), widened west over the Pacific
    # (to 152 W) so the offshore buoys fit. Shared towns list via REGION_TOWNS["wc"].
    TM.VIEWS.setdefault("wc", dict(label="West Coast", size=(16, 10.5), proj=ccrs.Mercator(central_longitude=-134),
                                   ll=(-152.0, -116.0, 31.8, 49.8), box=(-155.0, -113.0, 30.0, 51.5)))
    # 11-26 (t3413u) sea surface height anomaly frames (model "sla"): NE Pacific and North Pacific, plus the wave-only West Coast frame (same camera as
    # wave_views.py) so the SSH maps can use it without the wave-only flag. Mercator like the site's PNW / West Coast frames.
    TM.VIEWS.setdefault("nepac", dict(label="NE Pacific", size=(16, 10.5), proj=ccrs.Mercator(central_longitude=-139), ll=(-173.0, -108.0, 26.0, 58.0), box=(-177.0, -104.0, 22.0, 62.0)))
    TM.VIEWS.setdefault("npac", dict(label="North Pacific", size=(16, 10.5), proj=ccrs.Mercator(central_longitude=-177), ll=(140.0, 244.0, 8.0, 62.0), box=(136.0, 248.0, 4.0, 66.0)))
WA_LIKE = ("wa", "wwa", "ewa", "passes", "puget", "bc", "lm", "newa")
# Southern BC / Lower Mainland towns (old site's precip_map.py BC lists, lat-lon order), placed ahead of the WA towns
_BC = [("Vancouver", 49.2827, -123.1207), ("Victoria", 48.4284, -123.3656), ("Abbotsford", 49.0504, -122.3045), ("Nanaimo", 49.1659, -123.9401),
       ("Chilliwack", 49.1579, -121.9515), ("Hope", 49.383, -121.442), ("Squamish", 49.7016, -123.1558), ("Whistler", 50.1163, -122.9574),
       ("Pemberton", 50.3192, -122.8027), ("Port Alberni", 49.2339, -124.8055), ("Courtenay", 49.6866, -124.9936), ("Campbell River", 50.0244, -125.2475),
       ("Powell River", 49.8352, -124.5247), ("Sechelt", 49.4741, -123.7545), ("Duncan", 48.7787, -123.7079), ("Tofino", 49.153, -125.9066),
       ("Ucluelet", 48.942, -125.5466), ("Lillooet", 50.6864, -121.9364), ("Merritt", 50.1113, -120.7862), ("Lytton", 50.2316, -121.5824),
       ("Boston Bar", 49.8655, -121.444), ("Princeton", 49.459, -120.5062), ("Manning Park", 49.065, -120.785), ("Parksville", 49.319, -124.312),
       ("Port Renfrew", 48.555, -124.421), ("Gold River", 49.777, -126.051), ("Sooke", 48.374, -123.7262), ("Gold Bridge", 50.853, -122.838)]
_LM = [("Vancouver", 49.2827, -123.1207), ("Surrey", 49.1913, -122.849), ("Burnaby", 49.2488, -122.9805), ("Richmond", 49.1666, -123.1336),
       ("Abbotsford", 49.0504, -122.3045), ("Coquitlam", 49.2838, -122.7932), ("Chilliwack", 49.1579, -121.9515), ("North Vancouver", 49.32, -123.0724),
       ("New Westminster", 49.2057, -122.911), ("Delta (Ladner)", 49.0897, -123.082), ("Tsawwassen", 49.017, -123.083), ("White Rock", 49.0253, -122.8026),
       ("Langley", 49.1044, -122.66), ("Port Moody", 49.283, -122.8317), ("Maple Ridge", 49.2193, -122.6019), ("Mission", 49.133, -122.3089),
       ("Harrison Hot Springs", 49.3, -121.785), ("Agassiz", 49.238, -121.769), ("Hope", 49.383, -121.442), ("Squamish", 49.7016, -123.1558),
       ("Gibsons", 49.4, -123.505), ("Bellingham", 48.75, -122.48), ("Lynden", 48.946, -122.452), ("Point Roberts", 48.985, -123.068)]
BC_PASSES_FAST = {"Coquihalla Summit": ("Coquihalla", 49.594, -121.095, 4081), "Allison Pass": ("Allison", 49.124, -120.855, 4403),
                  "Duffey Lake Summit": ("Duffey", 50.37, -122.49, 4199)}
TOWN_SETS = {"bc": [(n, a, o, "r") for n, a, o in _BC], "lm": [(n, a, o, "r") for n, a, o in _LM],
             "newa": [("Colville", 48.546, -117.905, "r"), ("Chewelah", 48.276, -117.715, "r"), ("Metaline Falls", 48.862, -117.366, "r"),
                      ("Ione", 48.742, -117.418, "r"), ("Northport", 48.917, -117.781, "r"), ("Omak", 48.411, -119.528, "r"),
                      ("Okanogan", 48.361, -119.583, "l"), ("Oroville", 48.939, -119.435, "r"), ("Twisp", 48.364, -120.122, "r"),
                      ("Inchelium", 48.296, -118.199, "r"), ("Springdale", 48.058, -117.742, "r"), ("Usk", 48.311, -117.284, "r"),
                      ("Coulee Dam", 47.965, -118.976, "r"), ("Nespelem", 48.167, -118.973, "r"), ("Spokane", 47.66, -117.43, "r")]}
# Extra towns for the zoomed Western / Eastern Washington frames (Benjamin 10-29-26 7:26 PM: "more town labels").
# Appended after the site's own WA_TOWNS, so the site's placement code keeps its towns first and drops extras that collide.
EXTRA_TOWNS = {
    "puget": [("Lynnwood", 47.821, -122.315, "r"), ("Edmonds", 47.811, -122.377, "l"), ("Mukilteo", 47.945, -122.304, "l"),
              ("Marysville", 48.052, -122.177, "r"), ("Lake Stevens", 48.015, -122.064, "r"), ("Snohomish", 47.913, -122.098, "r"),
              ("Bothell", 47.762, -122.205, "r"), ("Kirkland", 47.681, -122.209, "l"), ("Redmond", 47.674, -122.121, "r"),
              ("Bellevue", 47.610, -122.201, "r"), ("Issaquah", 47.530, -122.033, "r"), ("Renton", 47.483, -122.217, "r"),
              ("Kent", 47.381, -122.235, "r"), ("Federal Way", 47.322, -122.313, "l"), ("Auburn", 47.307, -122.228, "r"),
              ("Puyallup", 47.185, -122.293, "r"), ("Lakewood", 47.172, -122.518, "l"), ("Gig Harbor", 47.329, -122.580, "l"),
              ("Port Orchard", 47.540, -122.636, "l"), ("Bremerton", 47.567, -122.633, "l"), ("Poulsbo", 47.736, -122.646, "l"),
              ("Kingston", 47.799, -122.498, "r"), ("Bainbridge Is.", 47.626, -122.521, "r"), ("Lacey", 47.034, -122.823, "r"),
              ("Yelm", 46.942, -122.606, "r"), ("Enumclaw", 47.204, -121.991, "r"), ("North Bend", 47.496, -121.787, "r"),
              ("Duvall", 47.742, -121.986, "r"), ("Monroe", 47.856, -121.971, "r"), ("Granite Falls", 48.084, -121.968, "r"),
              ("Belfair", 47.451, -122.827, "l"), ("Quilcene", 47.823, -122.876, "r"), ("Stanwood", 48.241, -122.370, "r"),
              ("Coupeville", 48.220, -122.686, "l"), ("Port Ludlow", 47.925, -122.684, "r")],
    "wwa": [("Lynden", 48.946, -122.452, "r"), ("Ferndale", 48.847, -122.591, "l"), ("Anacortes", 48.512, -122.613, "l"),
            ("Burlington", 48.476, -122.325, "r"), ("Sedro-Woolley", 48.504, -122.236, "r"), ("Concrete", 48.539, -121.749, "r"),
            ("Darrington", 48.255, -121.602, "r"), ("Coupeville", 48.220, -122.686, "l"), ("Friday Harbor", 48.534, -123.017, "l"),
            ("Sequim", 48.080, -123.102, "r"), ("Marysville", 48.052, -122.177, "r"), ("Granite Falls", 48.084, -121.968, "r"),
            ("Monroe", 47.856, -121.971, "r"), ("Skykomish", 47.709, -121.360, "r"), ("Bellevue", 47.610, -122.201, "r"),
            ("North Bend", 47.496, -121.787, "r"), ("Renton", 47.483, -122.217, "r"), ("Bremerton", 47.567, -122.633, "l"),
            ("Poulsbo", 47.736, -122.646, "l"), ("Enumclaw", 47.204, -121.991, "r"), ("Puyallup", 47.185, -122.293, "r"),
            ("Eatonville", 46.867, -122.266, "r"), ("Centralia", 46.716, -122.954, "l"), ("Morton", 46.558, -122.275, "r"),
            ("Packwood", 46.607, -121.672, "r"), ("Ocean Shores", 46.974, -124.156, "r"), ("Westport", 46.890, -124.104, "r"),
            ("Montesano", 46.981, -123.603, "r"), ("Raymond", 46.686, -123.733, "r"), ("Kelso", 46.147, -122.908, "l"),
            ("Battle Ground", 45.781, -122.533, "r"), ("Camas", 45.587, -122.400, "r"), ("Stevenson", 45.696, -121.884, "r"),
            ("Hoquiam", 46.981, -123.889, "l"), ("Quilcene", 47.823, -122.876, "r"), ("Ashford", 46.758, -122.031, "r")],
    "ewa": [("Chelan", 47.841, -120.016, "r"), ("Leavenworth", 47.596, -120.661, "l"), ("Cashmere", 47.522, -120.470, "r"),
            ("Quincy", 47.234, -119.852, "r"), ("Ephrata", 47.318, -119.553, "r"), ("Grand Coulee", 47.939, -118.997, "r"),
            ("Brewster", 48.096, -119.781, "r"), ("Tonasket", 48.705, -119.440, "r"), ("Republic", 48.648, -118.738, "r"),
            ("Kettle Falls", 48.611, -118.056, "r"), ("Newport", 48.180, -117.043, "r"), ("Deer Park", 47.954, -117.477, "r"),
            ("Davenport", 47.654, -118.150, "r"), ("Odessa", 47.333, -118.692, "r"), ("Ritzville", 47.127, -118.380, "r"),
            ("Cheney", 47.487, -117.576, "l"), ("Othello", 46.826, -119.175, "r"), ("Connell", 46.663, -118.861, "r"),
            ("Colfax", 46.880, -117.364, "r"), ("Dayton", 46.319, -117.972, "r"), ("Clarkston", 46.416, -117.045, "r"),
            ("Prosser", 46.207, -119.769, "l"), ("Sunnyside", 46.324, -120.008, "r"), ("Toppenish", 46.377, -120.308, "l"),
            ("Goldendale", 45.821, -120.822, "r"), ("Cle Elum", 47.195, -120.939, "r"), ("Coeur d'Alene", 47.678, -116.780, "r"),
            ("Sandpoint", 48.277, -116.553, "r"), ("Moscow", 46.732, -117.000, "r"), ("Hermiston", 45.840, -119.289, "r")],
}

def model_grid(m):
    """(la2d, lo2d, orog_ft or None, kind) on the model's own grid (lo2d in -180..180 for lcc, 0..360 for ll)."""
    import menu_maps as M
    if MODELS[m].get("grid_from"):   # same 0.25 grid as another model
        la, lo, oro = model_grid(MODELS[m]["grid_from"]); return la, lo, oro
    _patch_models(M)
    if m == "nbm":
        c = latest_published(m)
        for _ in range(6):
            try: la, lo, _v = NbmReader(c, 1).get("TMP:2 m above ground", "1 hour fcst", latlon=True); return la, lo, None
            except Exception: c -= dt.timedelta(hours=6)
        raise RuntimeError("no NBM run found")
    c = latest_published(m) or (dt.datetime.now(dt.timezone.utc) - dt.timedelta(hours=12)).replace(hour=0, minute=0, second=0, microsecond=0)
    for _ in range(4):   # the newest cycle may not be posted yet: fall back one cycle at a time
        try: R = M.Reader(m, c, MODELS[m]["steps"][0]); la, lo, _ = R.f("t2m"); break
        except Exception:
            c -= dt.timedelta(hours=6)
            while c.hour not in MODELS[m]["cycles"]: c -= dt.timedelta(hours=6)
    la, lo = np.asarray(la, float), np.asarray(lo, float)
    try: oro = np.asarray(R.f("orog")[2], float) * 3.28084
    except Exception: oro = None
    if MODELS[m]["grid"] == "ll":
        lo = np.mod(roll_ll(lo[None, :])[0], 360); la, lo = np.meshgrid(la, lo, indexing="ij")
        if oro is not None: oro = roll_ll(oro)
    return la, lo, oro

def latest_published(m):
    now = dt.datetime.now(dt.timezone.utc).replace(minute=0, second=0, microsecond=0)
    for b in range(4, 60):
        c = now - dt.timedelta(hours=b)
        if c.hour in MODELS[m]["cycles"]: return c

def static(m, out, views_only=None, x2_only=False):
    import matplotlib; matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    import cartopy.crs as ccrs, cartopy.feature as cf
    from matplotlib.colors import BoundaryNorm, to_hex
    import house_style as HS, temp_maps as TM, menu_maps as M
    HS.use_for_plots(); extra_views(TM, ccrs)
    pc = ccrs.PlateCarree(); MD = MODELS[m]; vids = MD["views"]
    only = tuple(v for v in os.environ.get("WX_VIEWS", "").split(",") if v)
    if only:
        missing = [v for v in only if v not in TM.VIEWS]
        if missing: raise KeyError(f"unknown views {missing}")
        vids = only
    la, lo, oro = model_grid(m); ny_, nx_ = la.shape
    if MD["grid"] == "lcc":
        rad = MD.get("radius", 6371229.0)
        hp = ccrs.LambertConformal(globe=ccrs.Globe(ellipse="sphere", semimajor_axis=rad, semiminor_axis=rad), **MD.get("lcc", HRRR_LCC))
        g = hp.transform_points(pc, lo, la); gx0, gy0 = g[0, 0, 0], g[0, 0, 1]
        d = 3000.0 if "lcc" not in MD else float(np.hypot(g[0, 1, 0] - gx0, g[0, 1, 1] - gy0))   # grid spacing (NBM 2539.7 m)
        def to_ij(LO_, LA_):
            hh = hp.transform_points(pc, LO_, LA_); return (hh[..., 1] - gy0) / d, (hh[..., 0] - gx0) / d
    elif MD["grid"] == "rotll":
        # RRFS NA 13 km: GRIB rotated lat-lon (southern pole 35S, 247E => cartopy north pole 35N, 67E).
        # First point geo (~157.38W, 1.56S) <-> rotated (299.0, -36.9303); row 0 is south, like HRRR.
        rp = ccrs.RotatedPole(pole_longitude=MD["pole_longitude"], pole_latitude=MD["pole_latitude"])
        rlon0, rlat0, drot = MD["rlon0"], MD["rlat0"], MD["drot"]
        def to_ij(LO_, LA_):
            pts = rp.transform_points(pc, LO_, LA_)
            rlon = np.mod(pts[..., 0], 360.0)
            rlon = np.where(rlon < rlon0 - 180.0, rlon + 360.0, rlon)
            return (pts[..., 1] - rlat0) / drot, (rlon - rlon0) / drot
    else:
        rs_ = MD.get("res", 0.25)
        def to_ij(LO_, LA_): return (90.0 - LA_) / rs_, np.mod(LO_, 360.0) / rs_
    views, luts = {}, {}
    for vid in vids:
        V = TM.VIEWS[vid]
        fig, ax, ky = TM.frame(vid); fig.set_dpi(DPI); ax.apply_aspect(); fig.canvas.draw()
        W, H = fig.get_size_inches() * DPI; b = ax.get_position()
        px, py, pw, ph = b.x0 * W, (1 - b.y1) * H, b.width * W, b.height * H
        x0, x1, y0, y1 = ax.get_extent(V["proj"])
        nx, ny = int(np.ceil(pw / STRIDE)) + 1, int(np.ceil(ph / STRIDE)) + 1
        gxp = np.arange(nx) * STRIDE; gyp = np.arange(ny) * STRIDE
        PX = x0 + (gxp[None, :] / pw) * (x1 - x0) + 0 * gyp[:, None]; PY = y1 - (gyp[:, None] / ph) * (y1 - y0) + 0 * gxp[None, :]
        ll = pc.transform_points(V["proj"], PX, PY); LO_, LA_ = ll[..., 0], ll[..., 1]
        fi, fj = to_ij(LO_, LA_)
        n2 = V["proj"].transform_points(pc, LO_, np.minimum(LA_ + 0.05, 89.9))
        ang = np.arctan2(-(n2[..., 1] - PY) / (y1 - y0) * ph, (n2[..., 0] - PX) / (x1 - x0) * pw)
        luts[vid] = (fi, fj, ang)
        views[vid] = dict(label=V["label"], fig=[int(round(W)), int(round(H))], size_in=[float(x) for x in fig.get_size_inches()],
                          panel=[px, py, pw, ph], stride=STRIDE, nx=nx, ny=ny, barbs_across=HS.BARBS_ACROSS.get(vid, 20))
        b_ = V["box"]
        if MD["grid"] == "ll":
            lob = np.mod(lo, 360); bl0, bl1 = np.mod(b_[0], 360), np.mod(b_[1], 360)
        elif MD["grid"] == "rotll" and b_[0] < -180:
            lob = np.where(lo > 0, lo - 360.0, lo); bl0, bl1 = b_[0], b_[1]
        else:
            lob = lo; bl0, bl1 = b_[0], b_[1]
        inlon = ((lob >= bl0) & (lob <= bl1)) if bl0 <= bl1 else ((lob >= bl0) | (lob <= bl1))
        mm = (la >= b_[2]) & (la <= b_[3]) & inlon
        if mm.any():
            ii, jj = np.where(mm); views[vid]["cut_abs"] = [int(ii.min()), int(ii.max() + 1), int(jj.min()), int(jj.max() + 1)]
        else:
            views[vid]["cut_abs"] = [ny_, 0, nx_, 0]   # empty: merge below is a no-op
        plt.close(fig)
    allfi = np.concatenate([l[0].ravel() for l in luts.values()]); allfj = np.concatenate([l[1].ravel() for l in luts.values()])
    ok = np.isfinite(allfi) & (allfi >= 0) & (allfi <= ny_ - 1) & (allfj >= 0) & (allfj <= nx_ - 1)
    i0 = max(0, int(np.floor(allfi[ok].min())) - 3); i1 = min(ny_, int(np.ceil(allfi[ok].max())) + 4)
    j0 = max(0, int(np.floor(allfj[ok].min())) - 3); j1 = min(nx_, int(np.ceil(allfj[ok].max())) + 4)
    for v_ in views.values():
        a_ = v_["cut_abs"]; i0, i1, j0, j1 = min(i0, a_[0]), max(i1, a_[1]), min(j0, a_[2]), max(j1, a_[3])
    mp0 = f"{out}/manifest.json"
    if os.path.exists(mp0):   # keep the published crop when it is a superset (runs already in R2 stay valid)
        oc = json.load(open(mp0)).get("models", {}).get(m, {}).get("crop")
        if oc:
            expanded = [min(i0, oc[0]), max(i1, oc[1]), min(j0, oc[2]), max(j1, oc[3])]
            # Adding a wider camera (NBM pnw/pnwt) would otherwise grow the crop and break live run PNGs.
            if expanded != list(oc) and not os.environ.get("WX_EXPAND_CROP"):
                print("crop kept at published", oc, "(would expand to", expanded, "; set WX_EXPAND_CROP=1 to expand)", flush=True)
                i0, i1, j0, j1 = oc
            else:
                i0, i1, j0, j1 = expanded
                print("crop kept/extended from", oc, "->", [i0, i1, j0, j1], flush=True)
    if m in ASIA_WEST_MODELS and MD["grid"] == "ll":
        # Benjamin 2026-12-31 1:55 PM PT ("it would be nice if it filled in at least as far west as this screenshot"):
        # ECMWF 0.25 and AIFS keep their north, south and east crop edges and extend west to 94E (column 376 of the 0.25 deg
        # 0..360 grid), so Zoomable shows data over China, Korea and Vietnam. Runs already in R2 stay on the old crop
        # [8, 369, 557, 1421]; the site places those by their own run.json grid (old runs age out in about a day).
        if j0 > ASIA_WEST_J0:
            print(m, "crop west edge extended for Asia", j0, "->", ASIA_WEST_J0, flush=True)
            j0 = ASIA_WEST_J0
    if m == "hrrr":
        # Benjamin 2026-12-25: publish the full HRRR CONUS grid (all 48 states and HRRR's true western offshore edge),
        # not the Pacific NW view crop. Step PNGs, LUTs, town slots and climatology all follow this crop.
        i0, i1, j0, j1 = 0, ny_, 0, nx_
        print("hrrr crop forced to full CONUS", [i0, i1, j0, j1], flush=True)
    os.makedirs(f"{out}/static", exist_ok=True)
    for vid, (fi, fj, ang) in luts.items():
        np.stack([fi - i0, fj - j0, ang], -1).astype("<f4").tofile(f"{out}/static/lut_{m}_{vid}.bin")
        views[vid]["lut"] = f"static/lut_{m}_{vid}.bin"
    def layer_fig(vid):
        fig, ax, ky = TM.frame(vid); fig.patch.set_alpha(0); ax.patch.set_alpha(0); return fig, ax, ky
    # 10-30 7:30 PM (Benjamin: "images are still blurry on the phone view"): every fixed layer (base, towns, key) is also saved
    # at 2x (static/x2/<same name>, e.g. 3200 px wide) from the same figure, so placement is identical; the viewer uses the x2
    # file only when its map bitmap is drawn above 1x (zoomed phone, retina desktop). 1x files are unchanged.
    os.makedirs(f"{out}/static/x2", exist_ok=True)
    def save(fig, path):
        fig.savefig(path, dpi=DPI, transparent=True)
        fig.savefig(path.replace("/static/", "/static/x2/"), dpi=DPI * X2, transparent=True)
        plt.close(fig); return os.path.getsize(path)
    def town_call(ax, vid, field):
        return place_view_towns(TM, ax, vid, field)
    crop_la, crop_lo = la[i0:i1, j0:j1], lo[i0:i1, j0:j1]
    if MD["grid"] == "ll":   # towns are all in the western hemisphere: sample on the part of the crop with lon 180..360 (-180..0, monotonic)
        wcols = np.where(crop_lo[0] >= 180)[0]; tw_la, tw_lo = crop_la[:, wcols], crop_lo[:, wcols] - 360
        tw_la1, tw_lo1 = tw_la[:, 0], tw_lo[0, :]   # town_values wants 1-D axes for regular lat/lon grids (bilinear)
    else: tw_la, tw_lo = crop_la, crop_lo; tw_la1, tw_lo1 = crop_la, crop_lo
    sizes = {}
    for vid in vids:
        if not os.path.exists(f"{out}/static/base_{vid}.png") or views_only:
            fig, ax, ky = layer_fig(vid)
            HS.outlines(ax, cf, res="10m" if vid in WA_LIKE else "50m"); HS.frame(ax)
            nt = len(fig.texts); HS.header(fig, "X", "X", "X", "X", "X")
            for t in fig.texts[nt:]: t.set_visible(False)
            sizes[f"base_{vid}"] = save(fig, f"{out}/static/base_{vid}.png")
        # towns: placement by the site's own code with "88" numbers; the grid point each number reads comes from sampling
        # lat and lon grids at the same pins (exact for both grid kinds), then mapped to fractional row/col
        fig, ax, ky = layer_fig(vid)
        arts = town_call(ax, vid, (tw_la1, tw_lo1, tw_la))
        tv_la = dict(getattr(ax, "town_values", {}) or {}); pr_la = dict(getattr(ax, "pass_raw", {}) or {})
        fig2, ax2, _ = layer_fig(vid); town_call(ax2, vid, (tw_la1, tw_lo1, tw_lo))
        tv_lo = dict(getattr(ax2, "town_values", {}) or {}); pr_lo = dict(getattr(ax2, "pass_raw", {}) or {}); plt.close(fig2)
        lab2key = {v[0]: k for k, v in TM.WA_PASSES.items()}
        fig.canvas.draw(); r = fig.canvas.get_renderer(); Wd, Hd = fig.get_size_inches() * fig.dpi; slots = []; last = None
        for t in arts:
            if t.get_text() != "88": last = t.get_text(); continue
            if not t.get_visible(): continue
            if last in tv_la: pla, plo, kind, el = tv_la[last], tv_lo.get(last), "town", None
            elif last in lab2key and lab2key[last] in pr_la: k_ = lab2key[last]; pla, plo, kind, el = pr_la[k_], pr_lo.get(k_), "pass", TM.WA_PASSES[k_][3]
            else: continue
            if plo is None or not (np.isfinite(pla) and np.isfinite(plo)): continue
            fi_, fj_ = to_ij(np.array([[plo]]), np.array([[pla]])); fi_, fj_ = float(fi_[0, 0]) - i0, float(fj_[0, 0]) - j0
            if MD["grid"] == "lcc": fi_, fj_ = float(round(fi_)), float(round(fj_))   # nearest 3 km point, like the site
            bb = t.get_window_extent(r)
            slot = dict(name=last, kind=kind, x=bb.x0 / Wd, y=1 - (bb.y0 + bb.y1) / 2 / Hd, fi=fi_, fj=fj_, size=t.get_fontsize(), color=t.get_color())
            if kind == "pass" and oro is not None:
                rr, cc = int(round(fi_)) + i0, int(round(fj_)) + j0
                slot["t2m_corr"] = float(TM.LAPSE_T_F_PER_FT * (oro[rr, cc] - el))
            slots.append(slot); t.set_visible(False)
        lab_items = label_items(fig, ax)
        lp = write_town_labels(f"{out}/static/labels_{vid}.json", lab_items)
        a_ = views[vid]["cut_abs"]; ch, cw = i1 - i0, j1 - j0
        views[vid]["cut"] = [max(0, a_[0] - i0), min(ch, a_[1] - i0), max(0, a_[2] - j0), min(cw, a_[3] - j0)]; del views[vid]["cut_abs"]
        views[vid]["towns"] = slots
        if lp: views[vid]["labels"] = f"static/labels_{vid}.json"
        if not os.path.exists(f"{out}/static/towns_{vid}.png") or views_only: sizes[f"towns_{vid}"] = save(fig, f"{out}/static/towns_{vid}.png")
        else: plt.close(fig)
        print(f"{m} {vid}: {len(slots)} town numbers", flush=True)
    # products
    def table(L, cm, ext):
        norm = BoundaryNorm(L, cm.N); mids = (np.asarray(L[:-1], float) + np.asarray(L[1:], float)) / 2
        cols = [to_hex(x) for x in cm(norm(mids))]
        under = to_hex(cm(norm(L[0] - 1e9))) if ext in ("min", "both") else None
        over = to_hex(cm(norm(L[-1] + 1e9))) if ext in ("max", "both") else None
        return dict(levels=[float(x) for x in L], colors=cols, under=under, over=over)
    REFC_L = np.arange(5, 80, 5)
    REFC_C = ["#04e9e7", "#019ff4", "#0300f4", "#02fd02", "#01c501", "#008e00", "#fdf802", "#e5bc00", "#fd9500", "#fd0000", "#d40000", "#bc0000", "#f800fd", "#9854c6"]
    FRZ_L = np.arange(0, 12001, 250); FRZ_A = [(0, "#3b2a7a"), (1000, "#2f63c8"), (2500, "#57c6e0"), (4000, "#9fe0b0"), (5500, "#f4e04d"), (7000, "#f2a33a"), (9000, "#d43f3a"), (12000, "#7d1f3f")]
    # Benjamin 10-31 1:53 AM "increase the wind gust scale to 120 mph": gust maps only (MSLP + 10 m wind keeps the shared
    # 0-100 house scale). 0-100 mph colors unchanged (house_style WIND_COLORS), then 100-120 mph indigo -> magenta -> orchid.
    GUST_L = np.arange(0, 121, 2); GUST_TICKS = list(range(0, 121, 10))
    GUST_C = list(HS.WIND_COLORS) + list(HS.smooth((GUST_L[50:-1] + GUST_L[51:]) / 2.0, [100, 106, 113, 120], ["#2b1c5d", "#6a1f7f", "#b2459f", "#e58bd6"]))
    CM = {"t2m": HS.temp_cmap(), "gust10": HS.cmap(GUST_C, HS.WIND_UNDER, "#f7e1f4"), "aifswind": HS.wind_cmap(), "t850": HS.t850_cmap(), "t700": HS.t850_cmap(),
          "tcc": M.ramp(M.TCC_LEVELS, M.TCC_ANCH), "ir": M.ramp(M.IR_LEVELS, M.IR_ANCH), "vis": HS.cmap(M.VIS_COLS, M.VIS_COLS[0], (0, 0, 0, 0)),
          "refc": HS.cmap(REFC_C, REFC_C[0], REFC_C[-1]), "frz": M.ramp(FRZ_L, FRZ_A), "snowlvl": M.ramp(FRZ_L, FRZ_A),
          "qpf": HS.rain_cmap(), "snow": M.ramp(M.SNOW_LEVELS, M.SNOW_ANCH)}
    CAPE_L = [100, 250, 500, 750, 1000, 1500, 2000, 2500, 3000, 4000, 5000]
    CAPE_A = [(100, "#d9e8c3"), (250, "#9fd27a"), (500, "#f2e34b"), (1000, "#f4a43a"), (2000, "#e2462f"), (3000, "#b0168e"), (5000, "#5c1a8c")]
    LTNG_L = [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 4, 8]
    LTNG_A = [(0.01, "#cfe3f7"), (0.1, "#7fb6ee"), (0.5, "#f2e34b"), (1, "#f4a43a"), (2, "#e2462f"), (8, "#b0168e")]
    LTGP_L = [0.01, 0.05, 0.1, 0.25, 0.5, 0.75, 1, 1.5, 2]
    LTGP_C = ["#e6dcf5", "#c3a6ec", "#9b6fe0", "#f2e34b", "#f4a43a", "#e8692f", "#d43f3a", "#8c1450"]   # 8 bands, no blends
    LTGP_A = [(0.01, "#e6dcf5"), (0.05, "#c3a6ec"), (0.1, "#9b6fe0"), (0.25, "#f2e34b"), (0.5, "#f4a43a"), (1, "#e2462f"), (2, "#8c1450")]
    JET_L = list(M.JET_LEVELS); W5_L = list(M.W500_LEVELS)
    CM.update(qpf1=CM["qpf"], qpf3=CM["qpf"], qpf6=CM["qpf"], qpf12=CM["qpf"], qpf24=CM["qpf"], qpf48=CM["qpf"], mslpqpf=CM["qpf"],
              snow1=CM["snow"], snow6=CM["snow"], gust6=CM["gust10"])
    T8A_L = np.arange(-15, 16, 1); SLPA_L = np.arange(-80, 31, 2)   # 11-02 (Benjamin t2103u): negative end 50 mb deeper (-30 -> -80)
    CM.update(t2ma=TM.t2a_cmap(), t850a=HS.cmap([HS._anom_color(27.0 * x) for x in (T8A_L[:-1] + T8A_L[1:]) / 2.0], HS.ANOM_UNDER, HS.ANOM_OVER))
    # -30..+30 mb unchanged (onto the +-450 m anomaly ramp); 11-02: below -30 the light grays turn through gray-lavender, lavender,
    # purple and deep violet to near-black violet at -80 (like the MSLP scale's deepest lows), under = darker still
    SLPA_DEEP = [(-30, "#d6d6d8"), (-38, "#b3a8c2"), (-46, "#b58ad8"), (-54, "#9a52cc"), (-62, "#7228a8"), (-70, "#4c0f74"), (-80, "#22052f")]
    _slpa_c = lambda x: HS._anom_color(15.0 * x) if x > -30 else HS.smooth([x], [v for v, _ in SLPA_DEEP[::-1]], [c for _, c in SLPA_DEEP[::-1]])[0]
    CM.update(mslpa=HS.cmap([_slpa_c(x) for x in (SLPA_L[:-1] + SLPA_L[1:]) / 2.0], "#12021a", HS.ANOM_OVER))
    CM.update(w500=M.ramp(M.W500_LEVELS, M.W500_ANCH), w250=M.ramp(M.JET_LEVELS, M.JET_ANCH), z500anom=HS.anom_cmap())
    CM["w300"] = CM["w250"]   # 300 mb wind: jet colors
    CM.update(mucape=M.ramp(CAPE_L, CAPE_A), sbcape=M.ramp(CAPE_L, CAPE_A), ltng=M.ramp(LTNG_L, LTNG_A), ltgp=HS.cmap(LTGP_C, LTGP_C[0], LTGP_C[-1]))
    CM["ltng6"] = CM["ltng"]
    DS_L = [-36, -24, -18, -12, -8, -6, -4, -2, -1, -0.5, 0.5, 1, 2, 4, 6, 8, 12, 18, 24, 36]
    DS_C = ["#5c3310", "#7a4a1d", "#94622e", "#ad7c43", "#c4975e", "#d6b07c", "#e4c89c", "#efdcbf", "#f6ece0", "#f4f5f7",
            "#e3eefa", "#c6dbef", "#9ecae1", "#6baed6", "#4292c6", "#2171b5", "#3a4fb0", "#5b2a9c", "#3d0f6b"]
    CM["dsnod"] = HS.cmap(DS_C, DS_C[0], DS_C[-1])
    # Benjamin 10-31 1:45 AM "need to increase the precipitation anomaly scale": +/-4 in saturated on long runs (GFS 00Z 10-31
    # F360: 15 % of Washington above +4 in, up to +14 in WA / +27 in on the BC coast; lows to -6.5 in). Range now +/-12 in, same
    # brown -> white -> green ramp (resampled to the new bins, white still centered on -0.1..0.1).
    PA_L = [-12, -8, -6, -4, -3, -2, -1, -0.5, -0.25, -0.1, 0.1, 0.25, 0.5, 1, 2, 3, 4, 6, 8, 12]
    PA_C0 = ["#543005", "#7f4a10", "#a6611a", "#c58a3c", "#dfc27d", "#ecdcb6", "#f6efe0", "#f5f5f5", "#e3f2e1", "#c7e9c0", "#a1d99b", "#74c476", "#41ab5d", "#238b45", "#005a32"]
    from matplotlib.colors import LinearSegmentedColormap as _LSC, to_hex as _hex
    _pa = _LSC.from_list("pa", PA_C0); PA_C = [_hex(_pa(k / (len(PA_L) - 2))) for k in range(len(PA_L) - 1)]
    PP_L = [0, 10, 25, 50, 75, 90, 110, 125, 150, 200, 300, 400]
    PP_C = ["#7f4a10", "#a6611a", "#c58a3c", "#dfc27d", "#f1e3c0", "#f5f5f5", "#c7e9c0", "#a1d99b", "#41ab5d", "#1f78b4", "#3a4fb0"]
    CM.update(qpfa=HS.cmap(PA_C, "#3d2004", "#00391f"), qpfpct=HS.cmap(PP_C, PP_C[0], "#5b2a9c"))
    FZ_L = [0.01, 0.05, 0.1, 0.15, 0.25, 0.35, 0.5, 0.75, 1.0, 1.5]
    CM.update(kuchera=CM["snow"], kuch24=CM["snow"], fzra=M.ramp(FZ_L, [(0.01, "#f3e6fb"), (0.1, "#c49de3"), (0.25, "#8e59c8"), (0.5, "#c51b7d"), (1.0, "#6d0f46"), (1.5, "#2b0f1f")]))
    T5_L = list(range(-50, 1, 1)); T3_L = list(range(-70, -19, 1)); W8_L = list(range(10, 91, 5)); TH_L = list(range(498, 601, 3)); SLP_L = list(range(960, 1051, 2))
    PW_L = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.75, 0.9, 1.0, 1.25, 1.5, 1.75, 2.0, 2.5]; PWA_L = [-1.2, -1, -0.8, -0.6, -0.4, -0.2, -0.1, 0.1, 0.2, 0.4, 0.6, 0.8, 1, 1.2]
    PT_L = []; PT_C = []
    PT_ANCH = [["#c7e9c0", "#a1d99b", "#74c476", "#41ab5d", "#238b45", "#f2e34b", "#f4a43a", "#e2462f"],     # rain
               ["#deebf7", "#c6dbef", "#9ecae1", "#6baed6", "#4292c6", "#2171b5", "#08519c", "#08306b"],     # snow
               ["#fde0ef", "#fbb4d9", "#f78ac4", "#f064b0", "#de3a9a", "#c51b7d", "#9b1563", "#6d0f46"],     # sleet / mix
               ["#efe1f6", "#dcc0ee", "#c49de3", "#a97bd6", "#8e59c8", "#7438b5", "#5a1f9a", "#3f0d73"]]     # freezing rain
    for t_ in range(4):
        for b_ in range(8): PT_L.append(t_ * 16 + b_ + 0.5); PT_C.append(PT_ANCH[t_][b_])
        if t_ < 3: PT_L.append(t_ * 16 + 8.5); PT_C.append("#f4f5f7")
    PT_L.append(3 * 16 + 8.5)
    PT_L = sorted(set(PT_L)); PT_C = PT_C[:len(PT_L) - 1]
    CM.update(t500w=M.ramp(T5_L, [(-50, "#2b0f52"), (-40, "#3b4cc0"), (-30, "#6baed6"), (-20, "#c6dbef"), (-12, "#fdd49e"), (-5, "#fc8d59"), (0, "#b30000")]),
              t300w=M.ramp(T3_L, [(-70, "#2b0f52"), (-60, "#3b4cc0"), (-50, "#6baed6"), (-42, "#c6dbef"), (-35, "#fdd49e"), (-28, "#fc8d59"), (-20, "#b30000")]),
              w850=M.ramp(W8_L, [(10, "#e8f1fb"), (25, "#8fbfe8"), (40, "#3b82d1"), (55, "#f2e34b"), (70, "#e2462f"), (90, "#8c1450")]),
              thick=M.ramp(TH_L, [(498, "#2b0f52"), (516, "#3b4cc0"), (528, "#6baed6"), (540, "#e8f1fb"), (552, "#fdd49e"), (570, "#fc8d59"), (600, "#b30000")]),
              slp=M.ramp(SLP_L, [(960, "#5b2a9c"), (980, "#3b82d1"), (1000, "#c6dbef"), (1012, "#f4f5f7"), (1024, "#fdd49e"), (1036, "#fc8d59"), (1050, "#b30000")]),
              pw=M.ramp(PW_L, [(0.1, "#f6efe0"), (0.4, "#c7e9c0"), (0.75, "#41ab5d"), (1.0, "#2171b5"), (1.5, "#7438b5"), (2.5, "#c51b7d")]),
              pwa=HS.cmap(["#7f4a10", "#a6611a", "#c58a3c", "#dfc27d", "#ecdcb6", "#f6efe0", "#f5f5f5", "#e3f2e1", "#c7e9c0", "#74c476", "#238b45", "#2171b5", "#3a4fb0"],
                          "#543005", "#5b2a9c"),
              ptype=HS.cmap(PT_C, PT_C[0], PT_C[-1]))
    IVT_L = [100, 150, 250, 300, 400, 500, 600, 700, 800, 1000, 1200, 1500]
    CM["ivt"] = M.ramp(IVT_L, [(100, "#e4e6ea"), (250, "#f7e28a"), (400, "#f3a64c"), (600, "#e0503a"), (800, "#b0245c"), (1200, "#6a2a8f"), (1500, "#c9a7e6")])
    WV_L = [0, 1, 2, 3, 4, 5, 6, 8, 10, 12, 14, 16, 18, 20, 24, 28, 32, 40]
    CM["waves"] = M.ramp(WV_L, [(0, "#283c96"), (2, "#2878c8"), (4, "#28afd2"), (6, "#32be8c"), (8, "#6ec846"), (10, "#c8dc3c"), (14, "#f0b432"),
                                (20, "#e6642d"), (28, "#c82846"), (40, "#8c1e78")])
    # 11-03 NOAA WW3 swell period (s): short wind-sea periods cool/pale, long-period groundswell warm to violet (surf-forecast convention)
    # 11-03 t2151u ("make wherever the swell period is a little more clear"): bold dark period lines on a wide white halo, big white
    # "14 s" labels with a dark core + tight drop shadow (viewer isobars shadow_lab), fewer / farther-apart labels, no tiny loops
    SWP_ISO = dict(field="swper", scale=1, every=2, min=6, sigma=1.2, sea_only=True, unit="s", color="#0d0f13", lw=1.9, halo=4.2,
                   lab_pt=12.5, suffix=" s", lab_gap=520, lab_sep=170, min_len=70, shadow_lab=True)
    SSTA_L = [x / 2 for x in range(-14, 15)]   # -7 .. +7 F every 0.5
    CM["ssta"] = M.ramp(SSTA_L, [(-7, "#2b0a5e"), (-5, "#2c3f9e"), (-3, "#3f86c6"), (-1.5, "#9cc9e6"), (-0.25, "#eef3f7"), (0.25, "#f7f1ea"),
                                 (1.5, "#f6c08a"), (3, "#ec7f3c"), (5, "#c8282d"), (7, "#6e0f2b")])
    # 11-26 (t3413u): sea surface height anomaly in inches, the SST anomaly's 28 colors on -14 .. +14 in (1 in bins; 2 in = 1 F step of the SST scale),
    # so the two ocean anomaly maps read the same way (blues below normal, oranges / reds above)
    SSHA_L = list(range(-14, 15))
    CM["ssha"] = M.ramp(SSHA_L, [(2 * x, c) for x, c in [(-7, "#2b0a5e"), (-5, "#2c3f9e"), (-3, "#3f86c6"), (-1.5, "#9cc9e6"), (-0.25, "#eef3f7"), (0.25, "#f7f1ea"),
                                                          (1.5, "#f6c08a"), (3, "#ec7f3c"), (5, "#c8282d"), (7, "#6e0f2b")]])
    SWP_L = [0, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 20, 22, 25]
    CM["swper"] = M.ramp(SWP_L, [(0, "#d9dde6"), (4, "#9fb3cf"), (6, "#5b8cc4"), (8, "#2f9fb0"), (10, "#3cb371"), (12, "#b5d334"), (14, "#f2c12e"),
                                 (16, "#ef7d2d"), (18, "#d7303a"), (20, "#a3215e"), (25, "#5a1570")])
    # Benjamin 11-01 7:30 AM "adjust the max wave height scale to go up to at least 60'", 7:38 AM "make the scale go to 85ft", 8:05 AM (after the
    # grey/pink 85c try) "let's start over ... I like the color scale here [the 60 ft one]. Basically keep the same order of colors, and just add a
    # couple more transitional shades up to the max wave height of 85": max wave products only (wavemax, wavemax24; Significant Wave Height keeps 0-40).
    # 0-40 ft: the original bins and colors, unchanged. 40-85 ft: 5 ft steps, the 60 ft scale's purple -> indigo -> lavender -> lilac with a
    # transitional shade between each of its colors, ending near-white lilac; over 85 = the same near-white lilac #f3ebff as before.
    # 11-01 9:15 AM (Benjamin t1993u "the change from neon cyan at 75-80 is the harshest change. So one in between there like a bright blue violet
    # would be good, let's try it"): the 75-80 bin is split at 77.5: 75-77.5 bright blue-violet #5b5bff, 77.5-80 neon cyan #00e5ff (rest unchanged).
    # Ticks stay every 5 ft (no 77.5 label). Keys _85v, manifest models.ifs.products_v.
    WVX_L = WV_L + [45, 50, 55, 60, 65, 70, 75, 77.5, 80, 85]
    # 11-01 9:16 AM (Benjamin t1996u "I think the numbers need to be fixed here to make it make more sense"): key cell widths ("kw", also read by
    # Studio's bar): every bin one cell except 75-77.5 and 77.5-80 at half a cell each, so 75-80 is one cell like every other 5 ft step and the
    # 75 / 80 / 85 numbers keep the same even rhythm, each on its color edge. Keys _85w.
    WVX_KW = [0.5 if a in (75, 77.5) else 1 for a in WVX_L[:-1]]
    CM["wavemax"] = M.ramp(WVX_L, [(0, "#283c96"), (2, "#2878c8"), (4, "#28afd2"), (6, "#32be8c"), (8, "#6ec846"), (10, "#c8dc3c"), (14, "#f0b432"),
                                   (20, "#e6642d"), (28, "#c82846"), (40, "#8c1e78"),
                                   (42.5, "#841f7f"), (47.5, "#6c2595"), (52.5, "#512da0"), (57.5, "#2b1873"), (62.5, "#9b1cff"), (67.5, "#e01cff"),
                                   (72.5, "#ff1fa6"), (76.25, "#5b5bff"), (78.75, "#00e5ff"), (82.5, "#c8ff1a")], over="#ffffff")
    # 11-01 8:12 AM NEON EXAMPLE (branch wave_scale_neon; Benjamin "Should we add more neon style colors for the highest waves ... make me an example...
    # highest waves almost jump off the scale colors"): 0-55 ft as the saved 85d scale; 55-60 a deep indigo trough so the neon pops, then
    # electric violet, neon magenta, hot pink, neon cyan, electric lime, over 85 pure white. Keys _85n, manifest models.ifs.products_n.
    # 11-01 8:53 AM (Benjamin t1992u "add a couple more numbers to the scale, maybe every 5 feet instead of every 10"): every 5 ft from 40 to 85
    # (one label per 5 ft bin); 0-40 keeps 0, 4, 8, 14, 20, 28 (1-8 ft bins there, 5 ft labels would crowd / fall between bins). Keys _85t.
    WVX_T = [0, 4, 8, 14, 20, 28, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85]
    FOG_L = list(range(20, 101, 10))
    CM["fog"] = M.ramp(FOG_L, [(20, "#e6e8eb"), (40, "#b9c4cf"), (60, "#7f95ab"), (80, "#4f6a8a"), (100, "#2c3f5f")])
    CM.update(d2m=CM["t2m"], feels=CM["t2m"], gustmax=CM["gust10"], t925w=CM["t850"], t850w=CM["t850"], t700w=CM["t700"])
    prods = {
        "t2m": dict(title="2 m Temperature", fields=["t2m"], key="Temp (\u00b0F)", ticks=HS.TEMP_TICKS, **table(HS.TEMP_LEVELS, CM["t2m"], "both"),
                    freeze=32, extra="32\u00b0F line dashed  \u00b7  {lo} to {hi}\u00b0F in view", pct=[0.5, 99.5]),
        "gust10": dict(title="10 m Wind Gusts", fields=["gust"], key="Gust (mph)", ticks=GUST_TICKS, **table(GUST_L, CM["gust10"], "max"),
                       extra=(M.gust_note(as_model(m)) if m in M.MODELS else "") + "  \u00b7  up to {hi} mph in view", pct=[1, 99.9]),
        "aifswind": dict(title="MSLP + 10 m Wind", fields=["mslp", "u10", "v10"], fill="wspd", key="10 m wind (mph)", ticks=HS.WIND_TICKS,
                         **table(HS.WIND_LEVELS, CM["aifswind"], "max"), spd_sigma=1.5, isobars=dict(every=4, sigma=6.0 if m == "hrrr" else 2.5 if m == "ifs9" else 1.0,
                         color=HS.ISOBAR_COLOR, lw=HS.ISOBAR_LW, halo=HS.ISOBAR_HALO), barbs=dict(color=HS.BARB_COLOR, length=HS.BARB_LENGTH, lw=HS.BARB_LW),
                         extra="isobars every 4 mb  \u00b7  barbs in kt  \u00b7  up to {hi} mph in view", pct=[0.5, 99.5]),
        "t850": dict(title="850 mb Temperature", fields=["t850"], key="850 mb temp (\u00b0C)", ticks=HS.T850_TICKS, tickfmt=True,
                     **table(HS.T850_LEVELS, CM["t850"], "both"), freeze=0, extra="0\u00b0C line dashed  \u00b7  {lo} to {hi}\u00b0C in view", pct=[0.5, 99.5], towns="none"),
        "t700": dict(title="700 mb Temperature", fields=["t700"], key="700 mb temp (\u00b0C)", ticks=HS.T850_TICKS, tickfmt=True,
                     **table(HS.T850_LEVELS, CM["t700"], "both"), freeze=0, extra="0\u00b0C line dashed  \u00b7  {lo} to {hi}\u00b0C in view", pct=[0.5, 99.5], towns="none"),
        "refc": dict(title="Composite Reflectivity", fields=["refc"], key="Reflectivity (dBZ)", ticks=[5, 15, 25, 35, 45, 55, 65, 75], tickfmt=True,
                     **table(REFC_L, CM["refc"], "max"), extra="simulated radar, strongest echo in the column  \u00b7  up to {hi} dBZ in view", pct=[0, 99.9], towns="names"),
        "qpf": dict(title="Precipitation Total", fields=["apcp"], key="Precip (in)", ticks=HS.QPF18_TICKS, tickfmt=True, keyver="_q18", _cm=HS.qpf18_cmap(),
                    **table(HS.QPF18_LEVELS, HS.qpf18_cmap(), "max"), extra="since the run started  \u00b7  liquid equivalent  \u00b7  max {hi} in in view",
                    pct=[0, 100], dec=2, fmt="in2", accum=True),
        "snow": dict(title="Snowfall Total", fields=["asnow"], key="Snow (in)", ticks=[0.1, 1, 3, 6, 10, 15, 24, 36, 48], tickfmt=True,
                     **table(M.SNOW_LEVELS, CM["snow"], "max"), extra="HRRR snowfall since the run started (model snow density)  \u00b7  max {hi} in in view",
                     pct=[0, 100], dec=1, fmt="in1", accum=True),
        "frz": dict(title="Freezing Level", fields=["frz"], key="Freezing level (ft)", ticks=[0, 2000, 4000, 6000, 8000, 10000, 12000], tickfmt=True,
                    **table(FRZ_L, CM["frz"], "both"), extra="height of the 0\u00b0C level above sea level  \u00b7  {lo} to {hi} ft in view", pct=[1, 99], fmt="ft100", towns="numbers"),
        "snowlvl": dict(title="Snow Level (estimate)", fields=["frz"], fill="snowlvl", key="Snow level (ft)", ticks=[0, 2000, 4000, 6000, 8000, 10000, 12000], tickfmt=True,
                        **table(FRZ_L, CM["snowlvl"], "both"), extra="estimate: freezing level minus 1,000 ft  \u00b7  {lo} to {hi} ft in view", pct=[1, 99], fmt="ft100", towns="numbers"),
        "tcc": dict(title="Total Cloud Cover", fields=["tcc"], key="Cloud (%)", ticks=[0, 20, 40, 60, 80, 100], tickfmt=True,
                    **table(M.TCC_LEVELS, CM["tcc"], "neither"), extra="all cloud layers combined, percent of sky", pct=[0, 100], towns="names"),
        "vis": dict(title="Surface Visibility", fields=["vis"], key="Visibility (mi)", ticks=M.VIS_LEVELS, tickfmt=True,
                    **table(M.VIS_LEVELS, CM["vis"], "max"), extra="model visibility, miles  \u00b7  blank = 7 mi or more  \u00b7  lowest {lo} mi in view",
                    pct=[0, 100], dec=1, fmt="vis"),
        "ir": dict(title="Simulated IR Satellite", fields=["ir"], key="Tops (\u00b0C)", ticks=[-80, -60, -40, -20, 0, 20, 40], tickfmt=True,
                   **table(M.IR_LEVELS, CM["ir"], "both"), extra="model cloud-top temperature, 10.7 \u00b5m  \u00b7  colors = cold, high tops", pct=[0, 100], towns="names"),
        "mucape": dict(title="Most Unstable CAPE", fields=["mucape"], key="MUCAPE (J/kg)", ticks=CAPE_L, tickfmt=True,
                       **table(CAPE_L, CM["mucape"], "max"), extra=("ECMWF most-unstable CAPE" if as_model(m) == "ifs" else "most-unstable parcel (lowest 255 mb)") +
                       "  \u00b7  blank under 100 J/kg  \u00b7  up to {hi} J/kg in view", pct=[0, 99.9], only=("ifs", "gfs", "hrrr", "rrfs")),
        "sbcape": dict(title="Surface-Based CAPE", fields=["sbcape"], key="SBCAPE (J/kg)", ticks=CAPE_L, tickfmt=True,
                       **table(CAPE_L, CM["sbcape"], "max"), extra="surface parcel  \u00b7  blank under 100 J/kg  \u00b7  up to {hi} J/kg in view",
                       pct=[0, 99.9], only=("gfs", "hrrr", "rrfs")),
        "ltng": dict(title="Lightning Threat", fields=["ltng"], key="Flashes per km\u00b2 per 5 min", ticks=LTNG_L, tickfmt=True,
                     **table(LTNG_L, CM["ltng"], "max"), extra="model lightning flash density  \u00b7  up to {hi} in view", pct=[0, 99.9], dec=2,
                     towns="names", only=("hrrr", "rrfs")),
        "ltgp": dict(title="Lightning Potential (proxy)", fields=["ltgp"], key="Conv. precip, 6 h (in)", ticks=LTGP_L,
                     tickfmt=True, **table(LTGP_L, CM["ltgp"], "max"),
                     extra="PROXY, not flash density: ECMWF has no free lightning field  \u00b7  6 h convective precip (3 h at F+3) where MUCAPE \u2265 100",
                     pct=[0, 99.9], dec=2, fmt="in2", towns="names", only=("ifs",)),
        "w500": dict(title="500 mb Wind", fields=["u500", "v500", "z500"], fill="wspd", wind=["u500", "v500"], spd_mult=1.0, key="Wind (kt)",
                     ticks=list(range(20, 151, 10)), tickfmt=True, **table(W5_L, CM["w500"], "max"), spd_sigma=2.0 if m == "hrrr" else 2.0 if m == "ifs9" else 0.8,
                     isobars=dict(field="z500", scale=0.1, every=6, sigma=7.0 if m == "hrrr" else 3.5 if m == "ifs9" else 1.5, color="#101114", lw=1.1, halo=2.6),
                     barbs=dict(u="u500", v="v500", color=HS.BARB_COLOR, length=HS.BARB_LENGTH, lw=HS.BARB_LW),
                     extra="speed in kt  \u00b7  shaded from 20 kt  \u00b7  heights every 6 dam  \u00b7  up to {hi} kt in view", pct=[0.5, 99.9], towns="names"),
        "w250": dict(title="250 mb Wind (jet)", fields=["u250", "v250", "z250"], fill="wspd", wind=["u250", "v250"], spd_mult=1.0, key="Wind (kt)",
                     ticks=list(range(50, 201, 25)), tickfmt=True, **table(JET_L, CM["w250"], "max"), spd_sigma=2.0 if m == "hrrr" else 2.0 if m == "ifs9" else 0.8,
                     isobars=dict(field="z250", scale=0.1, every=12, sigma=7.0 if m == "hrrr" else 3.5 if m == "ifs9" else 1.5, color="#101114", lw=1.1, halo=2.6),
                     barbs=dict(u="u250", v="v250", color=HS.BARB_COLOR, length=HS.BARB_LENGTH, lw=HS.BARB_LW),
                     extra="speed in kt  \u00b7  shaded from 50 kt  \u00b7  heights every 12 dam  \u00b7  up to {hi} kt in view", pct=[0.5, 99.9], towns="names"),
        # 10-30 8 PM (Benjamin: "Please add 300mb wind to the products on the global maps"): same look as the 250 mb jet map
        # (jet colors from 50 kt, barbs in kt); height lines every 12 dam (old site's 300 mb interval) from z300, which runs
        # encoded before 10-30 8 PM lack: the viewer then draws wind + barbs only (opt fields)
        "w300": dict(title="300 mb Wind (jet)", fields=["u300", "v300"], opt=["z300"], fill="wspd", wind=["u300", "v300"], spd_mult=1.0, key="Wind (kt)",
                     ticks=list(range(50, 201, 25)), tickfmt=True, **table(JET_L, CM["w250"], "max"), spd_sigma=0.8,
                     isobars=dict(field="z300", scale=0.1, every=12, sigma=1.5, color="#101114", lw=1.1, halo=2.6),
                     barbs=dict(u="u300", v="v300", color=HS.BARB_COLOR, length=HS.BARB_LENGTH, lw=HS.BARB_LW),
                     extra="speed in kt  \u00b7  shaded from 50 kt  \u00b7  heights every 12 dam  \u00b7  up to {hi} kt in view",
                     extra_noh="speed in kt  \u00b7  shaded from 50 kt  \u00b7  up to {hi} kt in view", pct=[0.5, 99.9], towns="names",
                     only=("gfs", "ifs", "aifs")),
        "z500anom": dict(title="500 mb Height Anomaly", fields=["z500"], fill="z500anom", key="Anomaly (m)", ticks=HS.ANOM_TICKS, tickfmt=True,
                         **table(HS.ANOM_LEVELS, CM["z500anom"], "both"),
                         isobars=dict(field="z500", scale=0.1, every=6, sigma=1.5, color="#101114", lw=1.25, halo=2.4),
                         extra="vs 1991-2020 NCEP/NCAR monthly mean  \u00b7  heights every 6 dam  \u00b7  {lo} to {hi} m in view", pct=[0.5, 99.5],
                         towns="names", clim="z500", only=("gfs", "ifs", "aifs", "eps", "aens")),
        # stage 2 (browser-only): precip in the last 1/6/24 h and MSLP + 6 h precip (differences of the run total in the browser)
        "qpf1": dict(title="1 h Precipitation", fields=["apcp"], window=1, fill="window", key="Precip (in)", ticks=[0.01, 0.05, 0.1, 0.25, 0.5, 1, 2], tickfmt=True,
                     **table(HS.RAIN_LEVELS, CM["qpf"], "max"), extra="liquid equivalent in the hour ending at the valid time  \u00b7  max {hi} in in view",
                     pct=[0, 100], dec=2, fmt="in2", only=("hrrr", "rrfs")),
        "qpf6": dict(title="6 h Precipitation", fields=["apcp"], window=6, fill="window", key="Precip (in)", ticks=[0.1, 0.5, 1, 2, 3, 4, 6], tickfmt=True,
                     **table(HS.RAIN_LEVELS, CM["qpf"], "max"), extra="liquid equivalent in the 6 h ending at the valid time  \u00b7  max {hi} in in view",
                     pct=[0, 100], dec=2, fmt="in2", only=("hrrr", "rrfs", "gfs", "ifs", "aifs")),
        "qpf24": dict(title="24 h Precipitation", fields=["apcp"], window=24, fill="window", key="Precip (in)", ticks=[0.1, 0.5, 1, 2, 3, 4, 6, 8], tickfmt=True,
                      **table(HS.RAIN_LEVELS, CM["qpf"], "max"), extra="liquid equivalent in the 24 h ending at the valid time  \u00b7  max {hi} in in view",
                      pct=[0, 100], dec=2, fmt="in2", only=("hrrr", "rrfs", "gfs", "ifs", "aifs")),
        "qpf3": dict(title="3 h Precipitation", fields=["apcp"], window=3, fill="window", key="Precip (in)", ticks=[0.1, 0.25, 0.5, 1, 2, 3], tickfmt=True,
                     **table(HS.RAIN_LEVELS, CM["qpf"], "max"), extra="liquid equivalent in the 3 h ending at the valid time  \u00b7  max {hi} in in view",
                     pct=[0, 100], dec=2, fmt="in2", only=("hrrr", "rrfs", "gfs", "ifs")),
        "qpf12": dict(title="12 h Precipitation", fields=["apcp"], window=12, fill="window", key="Precip (in)", ticks=[0.1, 0.5, 1, 2, 3, 4, 6], tickfmt=True,
                     **table(HS.RAIN_LEVELS, CM["qpf"], "max"), extra="liquid equivalent in the 12 h ending at the valid time  \u00b7  max {hi} in in view",
                     pct=[0, 100], dec=2, fmt="in2", only=("hrrr", "rrfs", "gfs", "ifs", "aifs")),
        "qpf48": dict(title="48 h Precipitation", fields=["apcp"], window=48, fill="window", key="Precip (in)", ticks=[0.1, 0.5, 1, 2, 4, 6, 8, 10], tickfmt=True,
                     **table(HS.RAIN_LEVELS, CM["qpf"], "max"), extra="liquid equivalent in the 48 h ending at the valid time  \u00b7  max {hi} in in view",
                     pct=[0, 100], dec=2, fmt="in2", only=("hrrr", "rrfs", "gfs", "ifs", "aifs")),
        "mslpqpf": dict(title="MSLP + 6 h Precipitation", fields=["apcp", "mslp"], window=6, fill="window", key="6 h precip (in)",
                        ticks=[0.1, 0.5, 1, 2, 3, 4, 6], tickfmt=True, **table(HS.RAIN_LEVELS, CM["qpf"], "max"),
                        isobars=dict(field="mslp", every=4, sigma=6.0 if m == "hrrr" else 2.5 if m == "ifs9" else 1.0, color=HS.ISOBAR_COLOR, lw=HS.ISOBAR_LW, halo=HS.ISOBAR_HALO),
                        extra="isobars every 4 mb  \u00b7  precip in the 6 h ending at the valid time  \u00b7  max {hi} in in view",
                        pct=[0, 100], dec=2, fmt="in2", towns="names", only=("hrrr", "rrfs", "gfs", "ifs", "aifs")),
        "snow1": dict(title="1 h Snowfall (rate)", fields=["asnow"], window=1, wfield="asnow", fill="window", key="Snow (in)", ticks=[0.1, 0.5, 1, 2, 3, 4], tickfmt=True,
                      **table(M.SNOW_LEVELS, CM["snow"], "max"), extra="snowfall in the hour ending at the valid time (model snow density)  \u00b7  max {hi} in in view",
                      pct=[0, 100], dec=1, fmt="in1", only=("hrrr", "rrfs")),
        "snow6": dict(title="6 h Snowfall", fields=["asnow"], window=6, wfield="asnow", fill="window", key="Snow (in)", ticks=[0.1, 1, 3, 6, 10, 15, 24], tickfmt=True,
                      **table(M.SNOW_LEVELS, CM["snow"], "max"), extra="snowfall in the 6 h ending at the valid time (model snow density)  \u00b7  max {hi} in in view",
                      pct=[0, 100], dec=1, fmt="in1", only=("hrrr", "rrfs")),
        "gust6": dict(title="6 h Max Wind Gust", fields=["gust"], window=6, wmax=True, wfield="gust", fill="window", key="Gust (mph)", ticks=GUST_TICKS,
                      **table(GUST_L, CM["gust10"], "max"), extra="highest gust over the model hours in the 6 h ending at the valid time  \u00b7  up to {hi} mph in view",
                      pct=[1, 99.9], only=("hrrr", "rrfs", "gfs", "ifs")),
        "ltng6": dict(title="6 h Max Lightning Threat", fields=["ltng"], window=6, wmax=True, wfield="ltng", fill="window", key="Flashes per km\u00b2 per 5 min",
                      ticks=LTNG_L, tickfmt=True, **table(LTNG_L, CM["ltng"], "max"), extra="highest hourly flash density in the 6 h ending at the valid time  \u00b7  up to {hi} in view",
                      pct=[0, 99.9], dec=2, towns="names", only=("hrrr", "rrfs")),
        "dsnod": dict(title="Snow Depth Change", fields=["dsnod"], key="Change (in)", ticks=[-24, -12, -6, -2, 0, 2, 6, 12, 24], tickfmt=True,
                      **table(DS_L, CM["dsnod"], "both"), extra="snow depth now minus at the start of the run (new snow, melt and settling)  \u00b7  {lo} to {hi} in in view",
                      pct=[0.5, 99.5], dec=1, fmt="in1s", only=("hrrr", "rrfs")),
        # stage 2 (browser-only): anomalies vs 1991-2020 normals (static climatology, value = field - normal in the browser)
        "t2ma": dict(title="2 m Temperature Anomaly", fields=["t2m"], fill="anom", anom="t2m", clim="t2m", key="Anomaly (\u00b0F)", ticks=list(TM.T2A_TICKS),
                     tickfmt=True, **table(TM.T2A_LEVELS, CM["t2ma"], "both"),
                     extra="vs 1991-2020 normal for the date and hour (NCEP/NCAR, adjusted to model terrain)  \u00b7  {lo} to {hi}\u00b0F in view",
                     pct=[0.5, 99.5]),
        "t850a": dict(title="850 mb Temperature Anomaly", fields=["t850"], fill="anom", anom="t850", clim="t850", key="Anomaly (\u00b0C)",
                      ticks=list(range(-15, 16, 3)), tickfmt=True, **table(T8A_L, CM["t850a"], "both"),
                      extra="vs 1991-2020 NCEP/NCAR monthly normal  \u00b7  {lo} to {hi}\u00b0C in view", pct=[0.5, 99.5], towns="none",
                      only=("hrrr", "rrfs", "gfs", "ifs", "aifs")),
        # 10-31 (Benjamin 12:35 PM "give me true mslp"): MSLP anomaly vs the 1991-2020 NCEP/NCAR monthly normal, isobars on top.
        # Preview-only (manifest products_x) until the go. Over high terrain both pressures are reduced to sea level differently
        # (ECMWF vs NCEP), so plateau anomalies carry a few mb of method bias.
        "mslpa": dict(title="MSLP Anomaly", fields=["mslp"], fill="anom", anom="mslp", clim="slp", key="Anomaly (mb)", ticks=list(range(-80, 31, 10)), keyver="_a80",
                      tickfmt=True, **table(SLPA_L, CM["mslpa"], "both"),
                      isobars=dict(field="mslp", every=4, sigma=2.5 if m == "ifs9" else 1.0, color=HS.ISOBAR_COLOR, lw=HS.ISOBAR_LW, halo=HS.ISOBAR_HALO), hl=True,
                      extra="vs 1991-2020 NCEP/NCAR monthly normal  \u00b7  isobars every 4 mb  \u00b7  {lo} to {hi} mb in view", pct=[0.5, 99.5],
                      towns="names", only=("gfs", "ifs", "aifs"), xprod=True),
        # 10-30 (Benjamin 1:05 PM): precipitation anomaly vs 1991-2020 normals for the same days (see CLIM_SOURCE["pr"])
        "qpfa": dict(title="Precipitation Anomaly", fields=["apcp"], fill="panom", anom="pr", clim="pr", key="Departure from normal (in)",
                     ticks=[-12, -8, -4, -2, -1, -0.25, 0.25, 1, 2, 4, 8, 12], tickfmt=True, **table(PA_L, CM["qpfa"], "both"),
                     extra="precip since the run started minus the 1991-2020 normal for those days  \u00b7  {lo} to {hi} in in view",
                     pct=[0.5, 99.5], dec=2, fmt="in2", towns="names", only=("hrrr", "rrfs", "gfs", "ifs", "aifs", "eps", "aens")),
        "qpfpct": dict(title="Precipitation, Percent of Normal", fields=["apcp"], fill="ppct", anom="pr", clim="pr", key="Percent of normal (%)",
                       ticks=[0, 25, 50, 75, 100, 150, 200, 300, 400], tickfmt=True, **table(PP_L, CM["qpfpct"], "max"),
                       extra="precip since the run started as a share of the 1991-2020 normal for those days (from 48 h on; normal floored at 0.05 in)  \u00b7  up to {hi}% in view",
                       pct=[0.5, 99.5], towns="names", only=("hrrr", "rrfs", "gfs", "ifs", "aifs", "eps", "aens")),
        "kuchera": dict(title="Snowfall Total (Kuchera)", fields=["kinc"], window=9999, sofar=True, wsum=True, wfield="kinc", fill="window", key="Snow (in)",
                        ticks=[0.1, 1, 3, 6, 10, 15, 24, 36, 48], tickfmt=True, **table(M.SNOW_LEVELS, CM["snow"], "max"),
                        extra="snow water x Kuchera ratio (warmest of 2 m to 500 mb)  \u00b7  since the run started  \u00b7  max {hi} in in view",
                        pct=[0, 100], dec=1, fmt="in1", only=("hrrr", "rrfs", "gfs", "ifs", "aifs")),
        "kuch24": dict(title="24 h Snowfall (Kuchera)", fields=["kinc"], window=24, wsum=True, wfield="kinc", fill="window", key="Snow (in)",
                       ticks=[0.1, 1, 3, 6, 10, 15, 24], tickfmt=True, **table(M.SNOW_LEVELS, CM["snow"], "max"),
                       extra="Kuchera snow in the 24 h ending at the valid time  \u00b7  max {hi} in in view", pct=[0, 100], dec=1, fmt="in1",
                       only=("hrrr", "rrfs", "gfs", "ifs", "aifs")),
        "fzra": dict(title="Freezing Rain Total", fields=["fzinc"], window=9999, sofar=True, wsum=True, wfield="fzinc", fill="window", key="Ice (in, liquid)",
                     ticks=[0.01, 0.05, 0.1, 0.25, 0.5, 0.75, 1], tickfmt=True, **table(FZ_L, CM["fzra"], "max"),
                     extra="precip that fell as freezing rain / drizzle since the run started (liquid amount)  \u00b7  max {hi} in in view",
                     pct=[0, 100], dec=2, fmt="in2", only=("hrrr", "rrfs", "gfs", "ifs")),
        # 10-30 parity with the old site's model menus (global models; HRRR/RRFS get them too where the fields exist)
        "ivt": dict(title="Integrated Vapor Transport (IVT)", fields=["ivtu", "ivtv"], fill="wspd", wind=["ivtu", "ivtv"], spd_mult=1.0, spd_sigma=1.0, key="IVT (kg/m/s)",
                    ticks=[150, 250, 400, 600, 800, 1000, 1200], tickfmt=True, **table(IVT_L, CM["ivt"], "max"),
                    barbs=dict(u="ivtu", v="ivtv", color="#1b1d22", length=HS.BARB_LENGTH, lw=1.0, arrows=True, min=250, ref=1000),
                    extra="water vapor carried by the wind, 1000-300 mb  ·  arrows where IVT is 250 or more  ·  up to {hi} in view", pct=[1, 99.9],
                    towns="none", only=("gfs", "ifs", "aifs")),
        "waves": dict(title="Significant Wave Height", fields=["swh", "wdu", "wdv"], key="Wave height (ft)", ticks=[0, 2, 4, 6, 8, 10, 14, 20, 28, 40],
                      tickfmt=True, **table(WV_L, CM["waves"], "max"),
                      barbs=dict(u="wdu", v="wdv", color="#1b1d22", length=HS.BARB_LENGTH, lw=1.0, arrows=True, min=0.5, ref=1, fixed=True),
                      extra="ECMWF wave model (WAM 0.25\u00b0)  \u00b7  arrows = mean wave direction  \u00b7  up to {hi} ft in view", pct=[0, 99.9],
                      only=("ifs", "gfsw")),
        # 11-03 (Benjamin t2141u queue): NOAA WAVEWATCH III swell period and swell period + significant wave height (gfsw only)
        "swper": dict(title="Swell Period", fields=["swper", "swdu", "swdv"], key="Swell period (s)", ticks=[4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 25],
                      tickfmt=True, **table(SWP_L, CM["swper"], "max"), isobars=SWP_ISO,
                      barbs=dict(u="swdu", v="swdv", color="#1b1d22", length=HS.BARB_LENGTH, lw=1.0, arrows=True, min=0.5, ref=1, fixed=True),
                      extra="time between swells (primary swell; wind-wave period where there is no swell)  \u00b7  lines every 2 s  \u00b7  arrows = swell direction"
                      "  \u00b7  up to {hi} s in view", pct=[0, 99.9], dec=0, towns="none", only=("gfsw",)),
        "swellhs": dict(title="Wave Height + Swell Period", fields=["swh", "swper", "swdu", "swdv"], fill="swh", key="Wave height (ft)", cmap_of="waves",
                        ticks=[0, 2, 4, 6, 8, 10, 14, 20, 28, 40], tickfmt=True, **table(WV_L, CM["waves"], "max"),
                        barbs=dict(u="swdu", v="swdv", color="#1b1d22", length=HS.BARB_LENGTH, lw=1.0, arrows=True, min=0.5, ref=1, fixed=True),
                        isobars=SWP_ISO,
                        extra="shaded = significant wave height  \u00b7  lines = swell period every 2 s"
                        "  \u00b7  arrows = swell direction  \u00b7  up to {hi} ft in view", pct=[0, 99.9], towns="none", only=("gfsw",)),
        # 12-01 (Benjamin t3514u): EXPERIMENTAL ECMWF swell period / swell height >= 10 s derived from the free IFS wave stream (model "ifsw", hidden preview)
        "eswp": dict(title="ECMWF Swell Period (experimental)", fields=["eswp", "eswu", "eswv"], key="Swell period (s)", ticks=[4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 25],
                     tickfmt=True, **table(SWP_L, CM["swper"], "max"), isobars=dict(SWP_ISO, field="eswp"), cmap_of="swper",
                     barbs=dict(u="eswu", v="eswv", color="#1b1d22", length=HS.BARB_LENGTH, lw=1.0, arrows=True, min=0.5, ref=1, fixed=True),
                     extra="EXPERIMENTAL, from ECMWF wave + wind data  \u00b7  lines every 2 s  \u00b7  arrows = mean wave direction"
                     "  \u00b7  up to {hi} s in view", pct=[0, 99.9], dec=0, only=("ifsw",)),
        "eswh": dict(title="ECMWF Swell Height \u2265 10 s (experimental)", fields=["eswh", "ehu", "ehv"], key="Swell height (ft)", ticks=WV_PK_T,
                     tickfmt=True, keyver="_40p", **table(WV_PK_L, CM["waves"], "max"), cmap_of="waves",
                     barbs=dict(u="ehu", v="ehv", color="#1b1d22", length=HS.BARB_LENGTH, lw=1.0, arrows=True, min=0.5, ref=1, fixed=True),
                     extra="EXPERIMENTAL, 10 s+ waves only  \u00b7  arrows = mean wave direction  \u00b7  up to {hi} ft in view", pct=[0, 99.9], only=("ifsw",)),
        # 11-03 (Benjamin t2169u): NOAA OISST v2.1 daily SST anomaly (land is below min_show: the basemap shows through)
        "ssta": dict(title="Sea Surface Temperature Anomaly", fields=["ssta"], key="SST anomaly (\u00b0F)", ticks=[-7, -6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7],
                     tickfmt=True, **table(SSTA_L, CM["ssta"], "both"), min_show=-8.0, dec=1,
                     extra="NOAA OISST v2.1 daily analysis vs its 1991-2020 normal for the date  \u00b7  {lo} to {hi}\u00b0F in view", pct=[0.5, 99.5],
                     towns="names", only=("oisst",)),
        # 11-26 (t3413u): NOAA CoastWatch multi-mission altimeter sea level anomaly (RADS NRT SLA), inches (hover also shows cm); land / no data is below min_show
        "ssha": dict(title="Sea Surface Height Anomaly", fields=["ssha"], key="Sea height anomaly (in)", ticks=list(range(-14, 15, 2)),
                     tickfmt=True, **table(SSHA_L, CM["ssha"], "both"), min_show=-15.0, dec=1,
                     extra="altimetry vs the 1993-2012 mean sea surface  \u00b7  {lo} to {hi} inches in view",
                     pct=[0.5, 99.5], towns="names", only=("sla",)),
        "wavemax": dict(title="Estimated Max Wave Height", fields=["swh"], fill="hmax", key="Max wave (ft)", ticks=WVX_T, tickfmt=True, keyver="_85w", kw=WVX_KW,
                        **table(WVX_L, CM["wavemax"], "max"), extra="1.86 x significant height (largest of ~1000 waves, Rayleigh; as the old site)"
                        "  \u00b7  up to {hi} ft in view", pct=[0, 99.9], only=("ifs",)),
        "wavemax24": dict(title="24 h Max Wave Height (est.)", fields=["swh"], window=24, wmax=True, wfield="swh", wscale=1.86, fill="window", cmap_of="wavemax",
                          key="Max wave (ft)", ticks=WVX_T, tickfmt=True, keyver="_85w", kw=WVX_KW, **table(WVX_L, CM["wavemax"], "max"),
                          extra="1.86 x the highest significant height over the model hours in the 24 h ending at the valid time  \u00b7  up to {hi} ft in view",
                          pct=[0, 99.9], only=("ifs",)),
        "fog": dict(title="Fog Risk Index", fields=["t2m", "d2m", "u10", "v10"], fill="fog", key="Fog risk", ticks=[20, 40, 60, 80, 100], tickfmt=True,
                    **table(FOG_L, CM["fog"], "neither"), extra="our index: dewpoint spread + light wind (+ model visibility on HRRR/RRFS), damped in rain"
                    "  ·  not a model fog forecast", pct=[0, 100], only=("hrrr", "rrfs", "gfs", "ifs", "aifs")),
        "d2m": dict(title="2 m Dewpoint", fields=["d2m"], key="Dewpoint (\u00b0F)", ticks=HS.TEMP_TICKS, **table(HS.TEMP_LEVELS, CM["t2m"], "both"),
                    extra="{lo} to {hi}\u00b0F in view", pct=[0.5, 99.5], only=("hrrr", "rrfs", "gfs", "ifs", "aifs")),
        "feels": dict(title="Feels-Like Temperature", fields=["t2m", "d2m", "u10", "v10"], fill="feels", key="Feels like (\u00b0F)", ticks=HS.TEMP_TICKS,
                      **table(HS.TEMP_LEVELS, CM["t2m"], "both"), freeze=32,
                      extra="wind chill at 50\u00b0F and below, heat index at 80\u00b0F and above (NWS formulas)  \u00b7  {lo} to {hi}\u00b0F in view", pct=[0.5, 99.5],
                      only=("hrrr", "rrfs", "gfs", "ifs", "aifs")),
        "gustmax": dict(title="Peak Wind Gust So Far", fields=["gust"], window=9999, sofar=True, wmax=True, wfield="gust", fill="window", key="Gust (mph)",
                        ticks=GUST_TICKS, **table(GUST_L, CM["gust10"], "max"),
                        extra="highest gust at any hour since the run started  \u00b7  up to {hi} mph in view", pct=[1, 99.9], only=("hrrr", "rrfs", "gfs", "ifs")),
        "t925w": dict(title="925 mb Temperature + Wind", fields=["t925", "u925", "v925"], fill="t925", key="925 mb temp (\u00b0C)", ticks=HS.T850_TICKS, tickfmt=True,
                      **table(HS.T850_LEVELS, CM["t850"], "both"), freeze=0, barbs=dict(u="u925", v="v925", color=HS.BARB_COLOR, length=HS.BARB_LENGTH, lw=HS.BARB_LW),
                      extra="0\u00b0C line dashed  \u00b7  barbs in kt  \u00b7  {lo} to {hi}\u00b0C in view", pct=[0.5, 99.5], towns="none", only=("hrrr", "rrfs", "gfs", "ifs", "aifs")),
        "t850w": dict(title="850 mb Temperature + Wind", fields=["t850", "u850", "v850"], fill="t850", key="850 mb temp (\u00b0C)", ticks=HS.T850_TICKS, tickfmt=True,
                      **table(HS.T850_LEVELS, CM["t850"], "both"), freeze=0, barbs=dict(u="u850", v="v850", color=HS.BARB_COLOR, length=HS.BARB_LENGTH, lw=HS.BARB_LW),
                      extra="0\u00b0C line dashed  \u00b7  barbs in kt  \u00b7  {lo} to {hi}\u00b0C in view", pct=[0.5, 99.5], towns="none", only=("hrrr", "rrfs", "gfs", "ifs", "aifs")),
        "t700w": dict(title="700 mb Temperature + Wind", fields=["t700", "u700", "v700"], fill="t700", key="700 mb temp (\u00b0C)", ticks=HS.T850_TICKS, tickfmt=True,
                      **table(HS.T850_LEVELS, CM["t700"], "both"), freeze=0, barbs=dict(u="u700", v="v700", color=HS.BARB_COLOR, length=HS.BARB_LENGTH, lw=HS.BARB_LW),
                      extra="0\u00b0C line dashed  \u00b7  barbs in kt  \u00b7  {lo} to {hi}\u00b0C in view", pct=[0.5, 99.5], towns="none", only=("hrrr", "rrfs", "gfs", "ifs", "aifs")),
        "t500w": dict(title="500 mb Temperature + Wind", fields=["t500", "u500", "v500"], fill="t500", key="500 mb temp (\u00b0C)", ticks=list(range(-50, 1, 5)), tickfmt=True,
                      **table(T5_L, CM["t500w"], "both"), barbs=dict(u="u500", v="v500", color=HS.BARB_COLOR, length=HS.BARB_LENGTH, lw=HS.BARB_LW),
                      extra="barbs in kt  \u00b7  {lo} to {hi}\u00b0C in view", pct=[0.5, 99.5], towns="none", only=("hrrr", "rrfs", "gfs", "ifs", "aifs")),
        "t300w": dict(title="300 mb Temperature + Wind", fields=["t300", "u300", "v300"], fill="t300", key="300 mb temp (\u00b0C)", ticks=list(range(-70, -19, 5)), tickfmt=True,
                      **table(T3_L, CM["t300w"], "both"), barbs=dict(u="u300", v="v300", color=HS.BARB_COLOR, length=HS.BARB_LENGTH, lw=HS.BARB_LW),
                      extra="barbs in kt  \u00b7  {lo} to {hi}\u00b0C in view", pct=[0.5, 99.5], towns="none", only=("hrrr", "rrfs", "gfs", "ifs", "aifs")),
        "w850": dict(title="850 mb Wind", fields=["u850", "v850"], fill="wspd", wind=["u850", "v850"], spd_mult=1.0, spd_sigma=1.0, key="Wind (kt)", ticks=[10, 20, 30, 40, 50, 60, 70, 80],
                     tickfmt=True, **table(W8_L, CM["w850"], "max"), barbs=dict(u="u850", v="v850", color=HS.BARB_COLOR, length=HS.BARB_LENGTH, lw=HS.BARB_LW),
                     extra="barbs in kt  \u00b7  up to {hi} kt in view", pct=[1, 99.9], towns="none", only=("hrrr", "rrfs", "gfs", "ifs", "aifs")),
        "thick": dict(title="1000-500 mb Thickness + MSLP", fields=["z500", "z1000", "mslp"], fill="thick", key="Thickness (dam)", ticks=list(range(498, 601, 12)), tickfmt=True,
                      **table(TH_L, CM["thick"], "both"), freeze=540,
                      isobars=dict(field="mslp", every=4, sigma=6.0 if m == "hrrr" else 2.5 if m == "ifs9" else 1.0, color=HS.ISOBAR_COLOR, lw=HS.ISOBAR_LW, halo=HS.ISOBAR_HALO),
                      extra="540 dam line dashed (rain/snow rule of thumb)  \u00b7  isobars every 4 mb  \u00b7  {lo} to {hi} dam in view", pct=[0.5, 99.5], towns="none",
                      only=("hrrr", "rrfs", "gfs", "ifs", "aifs")),
        "slp": dict(title="Sea-Level Pressure", fields=["mslp"], key="MSLP (mb)", ticks=list(range(960, 1051, 10)), tickfmt=True, **table(SLP_L, CM["slp"], "both"),
                    isobars=dict(field="mslp", every=4, sigma=6.0 if m == "hrrr" else 2.5 if m == "ifs9" else 1.0, color=HS.ISOBAR_COLOR, lw=HS.ISOBAR_LW, halo=HS.ISOBAR_HALO), hl=True,
                    extra="isobars every 4 mb  \u00b7  H / L = high and low centers  \u00b7  {lo} to {hi} mb in view", pct=[0.5, 99.5], towns="none",
                    only=("hrrr", "rrfs", "gfs", "ifs", "aifs", "eps", "aens")),
        "pw": dict(title="Precipitable Water", fields=["pw"], key="PW (in)", ticks=[0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 2.5], tickfmt=True, **table(PW_L, CM["pw"], "max"),
                   extra="water in the whole air column  \u00b7  up to {hi} in in view", pct=[0.5, 99.5], dec=2, fmt="in2", only=("hrrr", "rrfs", "gfs", "ifs", "aifs")),
        "pwa": dict(title="Precipitable Water Anomaly", fields=["pw"], fill="anom", anom="pw", clim="pw", key="Anomaly (in)", ticks=[-1, -0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75, 1],
                    tickfmt=True, **table(PWA_L, CM["pwa"], "both"),
                    extra="vs 1991-2020 NCEP/NCAR monthly normal moved to model terrain  \u00b7  {lo} to {hi} in in view", pct=[0.5, 99.5], dec=2,
                    only=("hrrr", "rrfs", "gfs", "ifs", "aifs")),
        "ptype": dict(title="MSLP + Precipitation Type", fields=["prt", "mslp"], fill="prt", key="Precip type (light to heavy)",
                      ticks=[4.5, 20.5, 36.5, 52.5], tickfmt=True, **table(PT_L, CM["ptype"], "neither"),
                      isobars=dict(field="mslp", every=4, sigma=6.0 if m == "hrrr" else 2.5 if m == "ifs9" else 1.0, color=HS.ISOBAR_COLOR, lw=HS.ISOBAR_LW, halo=HS.ISOBAR_HALO),
                      extra="precip type and rate at the valid time  \u00b7  isobars every 4 mb", pct=[0, 100], towns="names", ticklabels=["Rain", "Snow", "Sleet / mix", "Freezing rain"],
                      only=("hrrr", "rrfs", "gfs", "ifs")),
    }
    if m == "aifs":   # 12-15 (Benjamin t4108u): AIFS has no ptype field; type derived from the 6 h snowfall share (see _prt_aifs), 3 classes, no freezing rain
        n3 = PT_L.index(40.5) + 1
        cm3 = HS.cmap(PT_C[:n3 - 1], PT_C[0], PT_C[n3 - 2])   # own colormap for 3 types, so every bin keeps its color
        prods["ptype"] = dict(prods["ptype"], **table(PT_L[:n3], cm3, "neither"), _cm=cm3, ticks=[4.5, 20.5, 36.5], ticklabels=["Rain", "Snow", "Sleet / mix"],
                              extra="AIFS has no precip type: type from the 6 h snowfall share, rate is the 6 h mean  \u00b7  isobars every 4 mb", only=("aifs",))
    # Overnight 10-30 (go-live audit gap 5): the old site's period variants. All browser-side sums / maxima of fields every run
    # already stores (snow water, Kuchera and freezing-rain increments, gust), so no new R2 data per run; only keys are added.
    SNOW_T = {6: [0.1, 1, 3, 6, 10, 15, 24], 12: [0.1, 1, 3, 6, 10, 15, 24], 24: [0.1, 1, 3, 6, 10, 15, 24, 36], 48: [0.1, 1, 3, 6, 10, 15, 24, 36, 48]}
    snow_how = "ECMWF snowfall water x 10 (10:1)" if as_model(m) in ("ifs", "aifs", "eps", "aens") else "model snow density"
    prods["snow6"]["only"] = ("hrrr", "rrfs", "ifs", "aifs")
    prods["snow6"]["extra"] = f"snowfall in the 6 h ending at the valid time ({snow_how})  \u00b7  max {{hi}} in in view"
    for h in (12, 24, 48):
        prods[f"snow{h}"] = dict(prods["snow6"], cmap_of="snow", title=f"{h} h Snowfall", window=h, ticks=SNOW_T[h],
                                 extra=f"snowfall in the {h} h ending at the valid time ({snow_how})  \u00b7  max {{hi}} in in view")
    for h in (6, 12, 48):
        prods[f"kuch{h}"] = dict(prods["kuch24"], cmap_of="snow", title=f"{h} h Snowfall (Kuchera)", window=h, ticks=SNOW_T[h],
                                 extra=f"Kuchera snow in the {h} h ending at the valid time  \u00b7  max {{hi}} in in view")
    for h in (6, 12, 24, 48):
        prods[f"fzra{h}"] = dict(prods["fzra"], cmap_of="fzra", title=f"{h} h Freezing Rain", window=h, sofar=False,
                                 extra=f"precip that fell as freezing rain / drizzle in the {h} h ending at the valid time (liquid amount)  \u00b7  max {{hi}} in in view")
    for h in (12, 24):
        prods[f"gust{h}"] = dict(prods["gust6"], cmap_of="gust10", title=f"{h} h Max Wind Gust", window=h,
                                 extra=f"highest gust over the model hours in the {h} h ending at the valid time  \u00b7  up to {{hi}} mph in view")
    # Severe tab (10-31): HRRR / RRFS. "xprod": published under the manifest's products_x (only the new viewer lists them,
    # so the production page keeps its product list until Benjamin's go)
    UH_L = [25, 50, 75, 100, 150, 200, 250, 300, 400]
    UH_A = [(25, "#9be7ff"), (50, "#2ec7f0"), (75, "#3fcf4f"), (100, "#f4e04d"), (150, "#f39a2c"), (200, "#e03a2f"), (300, "#b5179e"), (400, "#5c1a8c")]
    C3_L = [25, 50, 75, 100, 150, 200, 250, 300, 400]
    C3_A = [(25, "#d9e8c3"), (50, "#9fd27a"), (100, "#f2e34b"), (150, "#f4a43a"), (250, "#e2462f"), (400, "#8c1450")]
    LR_L = [4, 5, 5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10]
    LR_A = [(4, "#2c3e7a"), (5.5, "#5b7fc0"), (6.5, "#c9d3df"), (7, "#f2e34b"), (7.5, "#f4a43a"), (8.5, "#e2462f"), (9.5, "#8c1450"), (10, "#5c1a8c")]
    SRH_L = [50, 100, 150, 200, 250, 300, 400, 500, 600]
    SRH_A = [(50, "#d9e8f5"), (100, "#9cc3e6"), (150, "#9fd27a"), (200, "#f2e34b"), (300, "#f4a43a"), (400, "#e2462f"), (600, "#8c1450")]
    CM.update(uh=M.ramp(UH_L, UH_A), cape3=M.ramp(C3_L, C3_A), lr03=M.ramp(LR_L, LR_A), srh03=M.ramp(SRH_L, SRH_A))
    CM.update(uhs=CM["uh"], lr75=CM["lr03"], refuh=CM["refc"])
    SV = dict(only=("hrrr", "rrfs"), xprod=True, towns="names")
    prods["uh"] = dict(title="2-5 km Updraft Helicity", fields=["uh"], key="Updraft helicity (m\u00b2/s\u00b2)", ticks=UH_L, tickfmt=True,
                       **table(UH_L, CM["uh"], "max"), extra="highest in the hour ending at the valid time  \u00b7  75+ = rotating storm (supercell)  \u00b7  up to {hi} in view",
                       pct=[0, 100], **SV)
    prods["uhs"] = dict(prods["uh"], title="Updraft Helicity Streaks", window=9999, wmax=True, wfield="uh", fill="window", sofar=True,
                        extra="highest hourly 2-5 km updraft helicity since the run started = storm tracks  \u00b7  up to {hi} in view")
    prods["refuh"] = dict(prods["refc"], title="Simulated Radar + Updraft Helicity", fields=["refc", "uh"], fill="refc", cmap_of="refc",
                          isobars=dict(field="uh", every=75, min=75, sigma=0.7, color="#101114", lw=1.6, halo=2.2),
                          extra="composite reflectivity  \u00b7  black rings = 2-5 km updraft helicity 75, 150, 225 m\u00b2/s\u00b2 (rotating storms)", **SV)
    prods["cape3"] = dict(title="0-3 km CAPE", fields=["cape3"], key="0-3 km CAPE (J/kg)", ticks=C3_L, tickfmt=True, **table(C3_L, CM["cape3"], "max"),
                          extra="low-level instability (surface parcel, lowest 3 km)  \u00b7  blank under 25 J/kg  \u00b7  up to {hi} J/kg in view", pct=[0, 99.9], **SV)
    prods["srh03"] = dict(title="0-3 km Storm-Relative Helicity", fields=["srh03"], key="SRH (m\u00b2/s\u00b2)", ticks=SRH_L, tickfmt=True,
                          **table(SRH_L, CM["srh03"], "max"), extra="spin available to storms in the lowest 3 km  \u00b7  blank under 50  \u00b7  up to {hi} in view", pct=[0, 99.9], **SV)
    prods["lr03"] = dict(title="0-3 km Lapse Rate", fields=["lr03"], key="Lapse rate (\u00b0C/km)", ticks=[4, 5, 6, 7, 8, 9, 10], tickfmt=True,
                         **table(LR_L, CM["lr03"], "both"), extra="temperature drop per km, ground to 3 km above it  \u00b7  9.8 = dry adiabatic  \u00b7  {lo} to {hi} in view",
                         pct=[0.5, 99.5], dec=1, **SV)
    prods["lr75"] = dict(prods["lr03"], title="700-500 mb Lapse Rate", fields=["lr75"], cmap_of="lr03",
                         extra="temperature drop per km between 700 and 500 mb  \u00b7  7+ = steep (stronger updrafts, hail)  \u00b7  {lo} to {hi} in view")
    ALLP = {k: dict(v) for k, v in prods.items()}   # before the per-model filter (ensemble picks shared products below)
    for v in ALLP.values(): v.pop("only", None)
    prods = {k: v for k, v in prods.items() if as_model(m) in v.pop("only", (as_model(m),))}
    if m == "gfsw":   # NOAA WW3: wave products only (products without an only= list are atmosphere products)
        prods = {k: v for k, v in prods.items() if set(v["fields"]) <= set(GFSW_FIELDS)}
        if "waves" in prods: prods["waves"]["extra"] = "arrows = primary wave direction  \u00b7  up to {hi} ft in view"
    if m == "oisst": prods = {k: v for k, v in prods.items() if k == "ssta"}
    if m == "ifsw": prods = {k: v for k, v in prods.items() if k in ("eswp", "eswh")}
    if m == "sla": prods = {k: v for k, v in prods.items() if k == "ssha"}
    if m == "ifs9":   # 9 km: no waves (0.25 deg only) and no anomalies (would need 0.1 deg climatology files: more R2 space)
        prods = {k: v for k, v in prods.items() if not v.get("clim") and not set(v["fields"]) & IFS9_SKIP}
    if m == "nbm":   # National Blend: its own period fields (1/6 h precip, 6 h snow, 3 h thunder, 12 h max/min)
        prods = {k: prods[k] for k in ("t2m", "gust10", "tcc")}
        prods["gust10"]["extra"] = "NBM gust at the valid time  \u00b7  up to {hi} mph in view"
        TS_L = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100]; TS_A = [(10, "#d9e8c3"), (20, "#9fd27a"), (40, "#f2e34b"), (60, "#f4a43a"), (80, "#e2462f"), (100, "#8c1450")]
        CM.update(nqpf1=CM["qpf"], nqpf6=CM["qpf"], nsnow6=CM["snow"], ntstm=M.ramp(TS_L, TS_A), nmaxt=CM["t2m"], nmint=CM["t2m"])
        prods["nqpf1"] = dict(title="1 h Precipitation", fields=["nq1"], key="Precip (in)", ticks=[0.01, 0.05, 0.1, 0.25, 0.5, 1, 2], tickfmt=True,
                              **table(HS.RAIN_LEVELS, CM["qpf"], "max"), extra="NBM liquid equivalent in the hour ending at the valid time (to 36 h)  \u00b7  max {hi} in in view",
                              pct=[0, 100], dec=2, fmt="in2")
        prods["nqpf6"] = dict(title="6 h Precipitation", fields=["nq6"], key="Precip (in)", ticks=[0.1, 0.5, 1, 2, 3, 4, 6], tickfmt=True,
                              **table(HS.RAIN_LEVELS, CM["qpf"], "max"), extra="NBM liquid equivalent in the 6 h ending at the valid time (every 6 h)  \u00b7  max {hi} in in view",
                              pct=[0, 100], dec=2, fmt="in2")
        prods["nsnow6"] = dict(title="6 h Snowfall", fields=["ns6"], key="Snow (in)", ticks=[0.1, 1, 3, 6, 10, 15, 24], tickfmt=True,
                               **table(M.SNOW_LEVELS, CM["snow"], "max"), extra="NBM snowfall in the 6 h ending at the valid time (every 6 h)  \u00b7  max {hi} in in view",
                               pct=[0, 100], dec=1, fmt="in1")
        for h in (12, 24, 48, 9999):   # overnight 10-30: NBM 12 / 24 / 48 h and run-total precip + snow = sums of the 6 h fields
            lab = "since the run started" if h == 9999 else f"in the {h} h ending at the valid time"
            prods["nqpf" + ("tot" if h == 9999 else str(h))] = dict(prods["nqpf6"], cmap_of="qpf", title="Precipitation Total" if h == 9999 else f"{h} h Precipitation",
                fields=["nq6"], window=h, wstep=6, wsum=True, wfield="nq6", fill="window", sofar=h == 9999, **({} if h == 9999 else dict(ticks=[0.1, 0.5, 1, 2, 3, 4, 6, 8, 10])),
                **(dict(ticks=HS.QPF18_TICKS, keyver="_q18", _cm=HS.qpf18_cmap(), **table(HS.QPF18_LEVELS, HS.qpf18_cmap(), "max")) if h == 9999 else {}),
                extra=f"NBM liquid equivalent {lab} (sum of the 6 h amounts)  \u00b7  max {{hi}} in in view")
            prods["nsnow" + ("tot" if h == 9999 else str(h))] = dict(prods["nsnow6"], cmap_of="snow", title="Snowfall Total" if h == 9999 else f"{h} h Snowfall",
                fields=["ns6"], window=h, wstep=6, wsum=True, wfield="ns6", fill="window", sofar=h == 9999, ticks=SNOW_T[48],
                extra=f"NBM snowfall {lab} (sum of the 6 h amounts)  \u00b7  max {{hi}} in in view")
        prods["ntstm"] = dict(title="Thunderstorm Chance (3 h)", fields=["tstm"], key="Chance (%)", ticks=TS_L, tickfmt=True,
                              **table(TS_L, CM["ntstm"], "neither"), extra="NBM chance of thunder in the 3 h ending at the valid time (every 3 h)", pct=[0, 100], towns="names")
        prods["nmaxt"] = dict(title="12 h High Temperature", fields=["maxt"], key="Temp (\u00b0F)", ticks=HS.TEMP_TICKS, **table(HS.TEMP_LEVELS, CM["t2m"], "both"),
                              freeze=32, extra="NBM highest temperature in the 12 h ending at the valid time  \u00b7  {lo} to {hi}\u00b0F in view", pct=[0.5, 99.5])
        prods["nmint"] = dict(title="12 h Low Temperature", fields=["mint"], key="Temp (\u00b0F)", ticks=HS.TEMP_TICKS, **table(HS.TEMP_LEVELS, CM["t2m"], "both"),
                              freeze=32, extra="NBM lowest temperature in the 12 h ending at the valid time  \u00b7  {lo} to {hi}\u00b0F in view", pct=[0.5, 99.5])
    if m in ("eps", "aens"):   # ensemble: mean versions of the shared products plus spread / probability maps
        prods = {k: ALLP[k] for k in ("t2m", "t2ma", "z500anom", "t850a", "qpf", "qpf6", "qpf24", "qpf48", "mslpqpf", "gust10", "mucape", "qpfa", "qpfpct")
                 if k not in ("mucape", "gust10") or m == "eps"}   # AIFS ENS open data has no gust or CAPE
        for k in ("t850a", "qpf", "qpf6", "qpf24", "qpf48", "mslpqpf", "gust10", "mucape", "qpfa", "qpfpct"):
            if k in prods: prods[k]["title"] += " (ens. mean)"; prods[k]["extra"] = "mean of 50 members  \u00b7  " + prods[k]["extra"]
        if m == "eps": prods["gust10"]["extra"] = "mean of 50 members' max gust in the 3 h (to F+144) or 6 h (after) ending at the valid time  \u00b7  up to {hi} mph in view"
        if m == "eps": prods["mucape"]["extra"] = "mean of 50 members  \u00b7  blank under 100 J/kg  \u00b7  up to {hi} J/kg in view"
        CM.update(eqpf90=CM["qpf"], esnow=CM["snow"], esnow90=CM["snow"], egust90=CM["gust10"], epcape=None, elows=None, spag=None)
        prods["eqpf90"] = dict(title="Precipitation Total, 90th Percentile", fields=["apcp90"], key="Precip (in)", ticks=HS.QPF18_TICKS, tickfmt=True, keyver="_q18", _cm=HS.qpf18_cmap(),
                               **table(HS.QPF18_LEVELS, HS.qpf18_cmap(), "max"), extra="reasonable high end: 5 of 50 members are wetter  \u00b7  since the run started  \u00b7  max {hi} in in view",
                               pct=[0, 100], dec=2, fmt="in2", accum=True)
        prods["esnow"] = dict(title="Snowfall Total (ens. mean, 10:1)", fields=["asnow"], key="Snow (in)", ticks=[0.1, 1, 3, 6, 10, 15, 24, 36, 48], tickfmt=True,
                              **table(M.SNOW_LEVELS, CM["snow"], "max"), extra="mean of 50 members' snowfall water x 10  \u00b7  since the run started  \u00b7  max {hi} in in view",
                              pct=[0, 100], dec=1, fmt="in1", accum=True)
        for h in (6, 12, 24, 48):   # overnight 10-30: ens-mean snow per window (difference of the mean totals = mean of the members' windows)
            prods[f"esnow{h}"] = dict(prods["esnow"], cmap_of="snow", title=f"{h} h Snowfall (ens. mean, 10:1)", window=h, wfield="asnow", fill="window", accum=False,
                                      ticks=SNOW_T[h], extra=f"mean of 50 members' snowfall water x 10 in the {h} h ending at the valid time  \u00b7  max {{hi}} in in view")
        prods["qpf12"] = dict(ALLP["qpf12"], cmap_of="qpf", title="12 h Precipitation (ens. mean)", extra="mean of 50 members  \u00b7  " + ALLP["qpf12"]["extra"])
        if m == "eps":
            for h in (12, 24):
                prods[f"gust{h}"] = dict(ALLP["gust6"], cmap_of="gust10", title=f"{h} h Max Wind Gust (ens. mean)", window=h,
                                         extra=f"highest of the 6-hourly ens-mean max gusts in the {h} h ending at the valid time  \u00b7  up to {{hi}} mph in view")
        prods["esnow90"] = dict(prods["esnow"], title="Snowfall Total, 90th Percentile (10:1)", fields=["asnow90"],
                                extra="reasonable high end: 5 of 50 members are snowier  \u00b7  10:1  \u00b7  since the run started  \u00b7  max {hi} in in view")
        if m == "eps": prods["egust90"] = dict(title="Wind Gusts, 90th Percentile", fields=["gust90"], key="Gust (mph)", ticks=GUST_TICKS, **table(GUST_L, CM["gust10"], "max"),
                                extra="5 of 50 members gust higher (max in the 6 h ending at the valid time)  \u00b7  up to {hi} mph in view", pct=[1, 99.9])
        PC_L = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100]; CM["epcape"] = M.ramp(PC_L, [(10, "#d9e8c3"), (30, "#f2e34b"), (50, "#f4a43a"), (70, "#e2462f"), (100, "#8c1450")])
        if m == "eps":
            prods["epcape"] = dict(title="Chance of MUCAPE 500+ J/kg", fields=["pcape"], key="Chance (%)", ticks=PC_L, tickfmt=True, **table(PC_L, CM["epcape"], "neither"),
                                   extra="share of the 50 members with most-unstable CAPE of 500 J/kg or more", pct=[0, 100], towns="names")
        # 10-30 8:30 PM (Benjamin: "the ensemble low centers had the top 10 strongest, the weakest, and the ensemble mean pressure
        # at the center of the bullseye"): old site's look (ens_maps.py p_lows): blue "low within R km" fill, navy "within 25 km"
        # swatch in the key, dots colored by central pressure, red mean L + pressure and the strongest / weakest list (viewer).
        LP_L = [5, 10, 15, 20, 25, 30, 40, 50, 60, 70, 80, 90, 100]   # ens_maps.STRIKE_LEVELS / STRIKE_ANCH
        CM["elows"] = M.ramp(LP_L, [(5, "#eef4fa"), (15, "#c9def0"), (30, "#8fbfe2"), (50, "#4f97cf"), (70, "#2a6db5"), (100, "#1d3f8f")])
        prods["elows"] = dict(title="Ensemble Low Centers", fields=["lowp", "mslp"], fill="lowp", key="Low within 300 km (%)", ticks=[5, 10, 20, 30, 50, 70, 90], tickfmt=True,
                              **table(LP_L, CM["elows"], "neither"),
                              isobars=dict(field="mslp", every=4, sigma=1.0, color=HS.ISOBAR_COLOR, lw=HS.ISOBAR_LW, halo=HS.ISOBAR_HALO),
                              lows=True, core=dict(km=25, min=5, color="#0a1442"), extra="dots = member lows (color = mb), L = mean low (mb)",
                              pct=[0, 100], towns="names")
        prods["elows"]["under"] = "#f4f5f7"
        prods["spag"] = dict(title="500 mb Spaghetti (552 / 576 dam)", fields=["z500", "z5sd"], fill="z5sd", key="Spread (m)", ticks=[0, 20, 40, 60, 80, 100, 120, 140, 160],
                             tickfmt=True, **table(list(range(0, 161, 10)), M.ramp(list(range(0, 161, 10)), [(0, "#ffffff"), (60, "#e9e9e9"), (160, "#a9a9a9")]), "max"),
                             spag=True, extra="blue = each member's 552 dam line, red = 576 dam  \u00b7  black = ensemble mean  \u00b7  gray = spread",
                             pct=[0.5, 99.5], towns="names")
        CM["spag"] = M.ramp(list(range(0, 161, 10)), [(0, "#ffffff"), (60, "#e9e9e9"), (160, "#a9a9a9")])
        if m == "eps":   # old site's "EPS lows / highs" (WA tabs): mean of the members' 2 m max / min, worst of the 24 h ending at the valid time
            CM.update(ehigh=CM["t2m"], elow=CM["t2m"])
            prods["ehigh"] = dict(title="24 h High Temperature (ens. mean)", fields=["maxt"], window=24, wmax=True, wfield="maxt", fill="window", key="Temp (\u00b0F)",
                                  ticks=HS.TEMP_TICKS, **table(HS.TEMP_LEVELS, CM["t2m"], "both"), freeze=32,
                                  extra="mean of 50 members' 2 m max (3 h / 6 h periods), highest in the 24 h ending at the valid time  \u00b7  {lo} to {hi}\u00b0F in view",
                                  pct=[0.5, 99.5])
            prods["elow"] = dict(prods["ehigh"], title="24 h Low Temperature (ens. mean)", fields=["mint"], wmax=False, wmin=True, wfield="mint",
                                 extra="mean of 50 members' 2 m min (3 h / 6 h periods), lowest in the 24 h ending at the valid time  \u00b7  {lo} to {hi}\u00b0F in view")
        prods["t2ma"]["title"] = "2 m Temperature Anomaly (ens. mean)"
        prods["t2m"]["title"] = "2 m Temperature (ens. mean)"; prods["t2m"]["extra"] = "mean of 50 members  \u00b7  " + prods["t2m"]["extra"]
        prods["z500anom"]["title"] = "500 mb Height Anomaly (ens. mean)"
        SD_L = list(range(0, 13)); SD_A = [(0, "#f7fbff"), (2, "#c6dbef"), (4, "#6baed6"), (6, "#fdd49e"), (8, "#fc8d59"), (12, "#b30000")]
        P_L = [5, 10, 20, 30, 40, 50, 60, 70, 80, 90, 95, 100]; P_A = [(5, "#e8f1fb"), (30, "#8fbfe8"), (50, "#3b82d1"), (70, "#2a4fb0"), (90, "#5b2a9c"), (100, "#2b0f52")]
        Z_L = list(range(0, 161, 10)); Z_A = [(0, "#f7f7f7"), (20, "#d9ecd0"), (40, "#9fd27a"), (60, "#f2e34b"), (90, "#f4a43a"), (120, "#e2462f"), (160, "#8c1450")]
        CM.update(et2sd=M.ramp(SD_L, SD_A), ep32=M.ramp(P_L, P_A), ez500=M.ramp(Z_L, Z_A))
        prods["et2sd"] = dict(title="2 m Temperature Spread", fields=["t2sd"], key="Spread (\u00b0F)", ticks=[0, 2, 4, 6, 8, 10, 12], tickfmt=True,
                              **table(SD_L, CM["et2sd"], "max"), extra="standard deviation of 50 members  \u00b7  higher = less certain  \u00b7  up to {hi}\u00b0F in view",
                              pct=[0.5, 99.5], dec=1)
        prods["ep32"] = dict(title="Chance of Freezing (2 m)", fields=["p32"], key="Freezing (%)", ticks=[5, 10, 20, 30, 50, 70, 90, 100], tickfmt=True,
                             **table(P_L, CM["ep32"], "neither"), extra="share of the 50 members with 2 m temp at or below 32\u00b0F", pct=[0, 100])
        prods["ez500"] = dict(title="500 mb Height Mean + Spread", fields=["z500", "z5sd"], fill="z5sd", key="Spread (m)", ticks=[0, 20, 40, 60, 80, 100, 120, 140, 160],
                              tickfmt=True, **table(Z_L, CM["ez500"], "max"),
                              isobars=dict(field="z500", scale=0.1, every=6, sigma=1.5, color="#101114", lw=1.25, halo=2.4),
                              extra="lines = mean height every 6 dam  \u00b7  colors = spread of 50 members  \u00b7  up to {hi} m in view", pct=[0.5, 99.5], towns="names")
    if "vis" in prods: prods["vis"]["over"] = None
    for k in ("mucape", "sbcape", "ltng", "ltgp"):
        if k in prods: prods[k]["min_show"] = prods[k]["levels"][0]
    if "ep32" in prods: prods["ep32"]["min_show"] = 5
    for k, v in (("eqpf90", None), ("esnow", None), ("esnow90", None), ("epcape", 10)):
        if k in prods: prods[k]["min_show"] = v if v is not None else prods[k]["levels"][0]
    for k in ("w500", "w250", "w300"):
        if k in prods: prods[k]["under"] = "#f4f5f7"   # light below the first level so barbs and height lines stay readable
    if "mslpqpf" in prods: prods["mslpqpf"]["under"] = "#f4f5f7"
    if "w850" in prods: prods["w850"]["under"] = "#f4f5f7"   # light below 10 kt (was black)   # light background so the dark isobars read (no blanking)
    if "ntstm" in prods: prods["ntstm"]["min_show"] = 10
    for k in ("uh", "uhs", "cape3", "srh03", "refuh"):
        if k in prods: prods[k]["min_show"] = prods[k]["levels"][0]
    for k in ("waves", "wavemax", "wavemax24", "swper", "swellhs", "eswp", "eswh"):   # land (swh -0.5) drawn in the basemap land tone (11-01: wavemax24 too, its land was black)
        if k in prods: prods[k]["under"] = "#ece8df"
    for k in ("fog", "ivt"):   # light below the first level (old site: clear over the light basemap)
        if k in prods: prods[k]["under"] = "#f4f5f7"
    if "ptype" in prods: prods["ptype"]["under"] = "#f4f5f7"
    for k in ("nqpf1", "nqpf6", "nsnow6"):
        if k in prods: prods[k]["min_show"] = prods[k]["levels"][0]
    if as_model(m) in ("ifs", "aifs") and "snow" in prods:
        prods["snow"]["extra"] = "ECMWF snowfall water x 10 (10:1)  \u00b7  since the run started  \u00b7  max {hi} in in view"
        prods["snow"]["title"] = "Snowfall Total (10:1)"
    for k in ("kuchera", "kuch24", "fzra"):
        if k in prods: prods[k]["min_show"] = prods[k]["levels"][0]
    for k in ("qpf", "snow", "refc", "qpf1", "qpf3", "qpf6", "qpf12", "qpf24", "qpf48", "snow1", "snow6", "ltng6"):
        if k in prods: prods[k]["min_show"] = prods[k]["levels"][0]   # blank below the first level (like the site)
    for k in prods:   # overnight 10-30 period variants: blank below the first level like their base products
        if k[:4] in ("snow", "kuch", "fzra", "nqpf", "nsno", "esno") and k[-1].isdigit() or k in ("nqpftot", "nsnowtot"): prods[k]["min_show"] = prods[k]["levels"][0]
    KEY_PIDS = set(filter(None, os.environ.get("WX_KEY_PIDS", "").split(",")))   # 11-01: optional, render keys only for these products (targeted republish)
    for pid, P in prods.items():
        P.setdefault("fill", P["fields"][0]); tk0 = list(P["ticks"])
        P.update(freeze_color=HS.FREEZE_COLOR, freeze_lw=HS.FREEZE_LW) if "freeze" in P else None
        P["keys"] = {}; kv = P.pop("keyver", "")   # 11-01: a changed scale gets new key file names (production keeps reading the old keys until it switches)
        if KEY_PIDS and pid not in KEY_PIDS: continue
        for vid in vids:
            fn = f"static/key_{m}_{pid}{kv}_{vid}.png"; P["keys"][vid] = fn
            fig, ax, ky = layer_fig(vid); x0, x1, y0, y1 = ax.get_extent(TM.VIEWS[vid]["proj"])
            X, Y = np.meshgrid([x0, x1], [y0, y1]); L = np.asarray(P["levels"]); cm = P["_cm"] if "_cm" in P else CM[pid] if pid in CM else CM[P["cmap_of"]]
            kw = P.get("kw"); tkd = P["ticks"]
            if kw:   # 11-01: per-bin cell widths: draw on display positions (cumulative widths, proportional spacing), ticks mapped onto them
                Ld = np.concatenate([[0.0], np.cumsum(kw)]); tkd = [float(np.interp(t, L, Ld)) for t in P["ticks"]]; L = Ld
            ext = "both" if P["under"] and P["over"] else "max" if P["over"] else "min" if P["under"] else "neither"
            if pid == "vis": ext = "max"
            cs = ax.contourf(X, Y, np.full((2, 2), np.nan), levels=L, cmap=cm, norm=BoundaryNorm(L, cm.N), extend=ext, transform=ax.projection)
            cs.set_visible(False)
            kx1 = {"x1": 0.872} if P.get("core") else {}   # elows: room for the old site's "within 25 km" swatch
            if P.get("tickfmt"):
                cb = HS.hbar(fig, cs, [], P["key"], ky, **kx1, **({"spacing": "proportional"} if kw else {})); cb.set_ticks(tkd)
                cb.ax.set_xticklabels(P.get("ticklabels") or [f"{t:g}" for t in P["ticks"]], fontproperties=HS.font(700, 13))
            else: HS.hbar(fig, cs, tk0, P["key"], ky)
            if P.get("core"):
                hh = 0.27 / fig.get_size_inches()[1]; import matplotlib.patches as mpa   # a patch, not the axes face: savefig(transparent=True) blanks axes faces
                fig.patches.append(mpa.Rectangle((0.888, ky), 0.088, hh, transform=fig.transFigure, facecolor=P["core"]["color"], edgecolor=HS.PANEL_EDGE, lw=1.0))
                fig.text(0.932, ky - 0.008, f"within {P['core']['km']} km", color=HS.INK, fontproperties=HS.font(700, HS.BAR_LABEL_SIZE), ha="center", va="top")
            HS.credit(fig, TM.CREDIT_NOAA if (pid == "t2m" and m in NOAA) else (M.credit(m) if m in M.MODELS else M.credit("gfs") if minfo(m).get("noaa") else TM.CREDIT.format(name=minfo(m)["name"])))
            sizes[f"key_{m}_{pid}_{vid}"] = save(fig, f"{out}/{fn}")
        P["ticks"] = [float(t) for t in tk0]
    for P in prods.values(): P.pop("_cm", None)   # 11-03 q18: colormap objects are for the key pictures only (not JSON)
    prods_x = {k: prods.pop(k) for k in [k for k, v in prods.items() if v.pop("xprod", False)]}   # Severe tab 10-31: manifest products_x
    if x2_only:
        json.dump(prods, open(f"{out}/products_{m}.json", "w"), indent=1)
        json.dump(prods_x, open(f"{out}/products_x_{m}.json", "w"), indent=1)   # for a targeted manifest merge (tools: add_product.py)
        if os.environ.get("WX_X2_CLIM"):   # also build the named climatologies (comma list) for a targeted manifest clim merge
            clim = {var: clim_static(m, out, crop_la, crop_lo, var, None if oro is None else oro[i0:i1, j0:j1] / 3.28084) for var in os.environ["WX_X2_CLIM"].split(",")}
            json.dump(clim, open(f"{out}/clim_{m}.json", "w"), indent=1)
        print(f"{m} x2 layers done (no clim / manifest)", flush=True); return
    clim = {}
    for var in sorted({P["clim"] for P in prods.values() if P.get("clim")}):
        clim[var] = clim_static(m, out, crop_la, crop_lo, var, None if oro is None else oro[i0:i1, j0:j1] / 3.28084)
    def _finite_json(o):
        if isinstance(o, dict): return all(_finite_json(v) for v in o.values())
        if isinstance(o, (list, tuple)): return all(_finite_json(v) for v in o)
        if isinstance(o, (float, np.floating)): return bool(np.isfinite(o))
        return True
    clim = {k: v for k, v in clim.items() if _finite_json(v)}   # drop unusable clim (NaN ranges are invalid JSON)
    mp = f"{out}/manifest.json"; man = json.load(open(mp)) if os.path.exists(mp) else {}
    man.update(dpi=DPI, style=dict(BG=HS.BG, INK=HS.INK, MUTED=HS.MUTED, ACCENT=HS.ACCENT))
    MI = minfo(m)
    if os.environ.get("WX_MERGE_VIEWS") and m in man.get("models", {}):
        old = man["models"][m]
        for vid, V in views.items():
            # pnw/pnwt share global base/town/label files; don't point NBM at a scratch labels_*.json
            if vid in ("pnw", "pnwt") and "labels" in V:
                V = dict(V); V.pop("labels", None)
            vs = old.setdefault("views", {})
            if vid == "wc" and "pnw" in vs:
                out = {}
                for k, v in vs.items():
                    if k == vid: continue
                    out[k] = v
                    if k == "pnw": out[vid] = V
                if vid not in out: out[vid] = V
                old["views"] = out
            else:
                vs[vid] = V
        srcs = {"products": prods, "products_x": prods_x}
        for bag, src in list(old.items()):
            if not (str(bag).startswith("products") and isinstance(src, dict)): continue
            take = srcs.get(bag) or {**prods, **prods_x}
            for pid, P in take.items():
                if pid in src and P.get("keys"):
                    src[pid].setdefault("keys", {}).update(P["keys"])
        print(f"{m} merged views {list(views)} into existing manifest, crop {old.get('crop')}", flush=True)
    else:
        _prev = (man.get("models") or {}).get(m) or {}
        _extra = {k: v for k, v in _prev.items() if k.startswith("products_") and k != "products_x"}   # e.g. ECMWF wave products_v/n/p/t
        man.setdefault("models", {})[m] = dict(name=MI["name"], site=MI["site"], res=MI["res"], grid=MD["grid"],
                                              crop=[i0, i1, j0, j1], views=views, products=prods, clim=clim, **({"products_x": prods_x} if prods_x else {}), **_extra)
        man.setdefault("runs", {}).setdefault(m, [])
    json.dump(man, open(mp, "w"), indent=1, allow_nan=False)
    if MD["grid"] == "ll" and not only:   # skip when WX_VIEWS is a targeted add (do not rebuild wawide/coast)
        # 10-31: Studio-only "Washington (wide, for loops)" view on this crop (static/studio_views.json, not the manifest)
        import studio_views; studio_views.build([m], man, out)
        if "pnwt" in vids: studio_views.pnwt_fix([m], man, out)   # 10-31: Pacific NW tight town layer + slots, versioned (towns_pnwt_v2.png)
    print(f"{m} static done, crop {[i0, i1, j0, j1]}", flush=True)

# ------------------------------------------------------------------------------------------------ steps

def _decode_field_png(rd, s_meta, name):
    """Decode one encoded step field PNG (grayscale or RGB pack, linear or sqrt) back to float64 array."""
    from PIL import Image
    f = s_meta["f"]; rng_ = s_meta["ranges"][name]
    lo, hi = float(rng_[0]), float(rng_[1]); is_sqrt = len(rng_) > 2 and rng_[2] == 2
    pk = (s_meta.get("packs") or {}).get(name)
    if pk:
        arr = np.asarray(Image.open(f"{rd}/single/{pk[0]}_f{f:03d}.png"), float)[..., pk[1]]
    else:
        arr = np.asarray(Image.open(f"{rd}/single/{name}_f{f:03d}.png"), float)
    u = arr / 255.0
    if is_sqrt: u = u * u
    return lo + u * (hi - lo)

def acc_pairs(m):
    """(per-step increment, run total) pairs that _accumulate_run_fields builds for model m."""
    pairs = [("kinc", "kuch"), ("fzinc", "fzra")]
    if m == "gfs": pairs.append(("gsnow_inc", "asnow"))
    return pairs

def _field_file(s_meta, name):
    pk = (s_meta.get("packs") or {}).get(name)
    return f"single/{pk[0] if pk else name}_f{s_meta['f']:03d}.png"

def _acc_qstep(v, rng_):
    """Size of one 8-bit quantization step of a sqrt-encoded total at value v."""
    span = max(float(rng_[1]) - float(rng_[0]), 1e-9)
    return 2.0 * np.sqrt(np.maximum(v - float(rng_[0]), 0.0) * span) / 255.0 + span / 65025.0

def acc_drop(prev, prev_rng, new, new_rng):
    """12-29-26 guard: True when a run total fell beyond 8-bit quantization noise (a reset). Compares decoded grids.
    Missing or mismatched inputs never block."""
    if prev is None or new is None or prev_rng is None or new_rng is None: return False
    prev = np.asarray(prev, float); new = np.asarray(new, float)
    if prev.shape != new.shape: return False
    tol = 1.5 * (_acc_qstep(prev, prev_rng) + _acc_qstep(new, new_rng)) + 1e-6
    bad = (prev - new) > tol
    n = int(bad.sum())
    if n == 0: return False
    return n >= max(3, int(0.0005 * prev.size)) or float(np.sum(np.where(bad, prev - new, 0.0))) > 0.02 * float(prev.sum()) + 0.05

def _acc_pts(rd, f, name, fetch=None):
    rel = f"single/pts_f{f:03d}.json"
    if not os.path.exists(f"{rd}/{rel}") and fetch: fetch(rel)
    try: pv = json.load(open(f"{rd}/{rel}")).get(name)
    except Exception: return None
    return None if pv is None else np.array([0.0 if x is None else float(x) for x in pv], float)

def _acc_grid(rd, s_, name, fetch=None):
    rel = _field_file(s_, name)
    if not os.path.exists(f"{rd}/{rel}") and fetch: fetch(rel)
    try: return np.clip(_decode_field_png(rd, s_, name), 0.0, None)
    except Exception: return None

def _acc_seed(m, rd, prior, inc_n, cum_n, state, P, fetch):
    """Run total at the end of the already published steps 'prior'. Returns (ok, acc, pt_acc, last_f, ref, ref_rng, ref_pt).
    12-29-26: a fresh GitHub runner has no _acc_state.npz, so the total is read back from the published total of the last
    earlier step that carries it (or rebuilt from the stored increments) instead of starting again from zero."""
    anchors = [k for k, s_ in enumerate(prior) if cum_n in s_.get("ranges", {})]
    if not anchors and not any(inc_n in s_.get("ranges", {}) for s_ in prior):
        return True, None, None, None, None, None, None   # nothing was accumulated before: this is the start
    tries = anchors[-1:] + [k for k in anchors[-2::-12][:2]] + [None]
    for k in tries:
        acc = pt_acc = ref = ref_rng = ref_pt = last_f = None
        if k is not None:
            s_ = prior[k]; f = s_["f"]; ref_rng = s_["ranges"][cum_n]
            if f"{cum_n}_arr" in state and f"{cum_n}_f" in state and int(state[f"{cum_n}_f"]) == f:
                acc = np.asarray(state[f"{cum_n}_arr"], float)
                if f"{cum_n}_pt" in state: pt_acc = np.asarray(state[f"{cum_n}_pt"], float)
                ref_pt = pt_acc
            else:
                acc = _acc_grid(rd, s_, cum_n, fetch)
                if acc is None: continue
                if P:
                    pt_acc = _acc_pts(rd, f, cum_n, fetch); ref_pt = pt_acc
                    if pt_acc is None or len(pt_acc) != len(P):
                        pt_acc = np.array([0.0 if x is None else x for x in sample_pts(acc, P)], float); ref_pt = None
            ref = acc; last_f = f
        elif not any(inc_n in s_.get("ranges", {}) for s_ in prior):
            return False, None, None, None, None, None, None
        ok = True
        for s_ in prior[(k + 1) if k is not None else 0:]:
            if inc_n not in s_.get("ranges", {}): continue
            inc = _acc_grid(rd, s_, inc_n, fetch)
            if inc is None or (acc is not None and inc.shape != acc.shape): ok = False; break
            acc = inc if acc is None else acc + inc
            if P:
                iv = _acc_pts(rd, s_["f"], inc_n, fetch)
                if iv is None or len(iv) != len(P): iv = np.array([0.0 if x is None else x for x in sample_pts(inc, P)], float)
                pt_acc = iv if pt_acc is None else pt_acc + iv
            last_f = s_["f"]
        if ok and acc is not None: return True, acc, pt_acc, last_f, ref, ref_rng, ref_pt
    return False, None, None, None, None, None, None

def _accumulate_run_fields(m, rd, ordered, meta, P, fetch=None):
    """Pre-accumulate per-step increments ('kinc'->'kuch', 'fzinc'->'fzra', and for GFS 'gsnow_inc'->'asnow')
    into cumulative run-total SQRT PNGs so the browser fetches 1-2 PNGs instead of 50-120.
    'ordered' may be only the next chunk; earlier published steps are read from 'meta'. fetch(relpath) pulls a published
    file into rd. When a total cannot be carried forward, or would decrease, only that total is left off these steps:
    the other fields still publish and the next chunk tries again from the last good total."""
    from PIL import Image
    pairs = acc_pairs(m)
    state_p = f"{rd}/_acc_state.npz"
    try: state = dict(np.load(state_p)) if os.path.exists(state_p) else {}
    except Exception: state = {}
    changed = False
    for inc_n, cum_n in pairs:
        if not any(inc_n in s_["ranges"] and cum_n not in s_["ranges"] for s_ in ordered):
            continue
        prior = [meta[f_] for f_ in sorted(meta) if f_ < ordered[0]["f"]]
        ok, acc, pt_acc, last_f, ref, ref_rng, ref_pt = _acc_seed(m, rd, prior, inc_n, cum_n, state, P, fetch)
        if not ok:
            print(f"[acc] {m} {cum_n}: earlier total before f{ordered[0]['f']:03d} unavailable; total left off this chunk", flush=True)
            continue
        for s_ in ordered:
            f = s_["f"]
            if cum_n in s_["ranges"]:
                if last_f is None or f > last_f:
                    g_ = _acc_grid(rd, s_, cum_n, fetch)
                    if g_ is None: acc = None; ref = None; ref_rng = None; ref_pt = None; break
                    acc = g_; last_f = f; ref = g_; ref_rng = s_["ranges"][cum_n]
                    if P:
                        pv = _acc_pts(rd, f, cum_n, fetch)
                        if pv is not None: pt_acc = pv; ref_pt = pv
                continue
            if inc_n not in s_["ranges"]:
                break
            if f != ordered[0]["f"] and acc is None:
                break
            inc_arr = np.clip(_decode_field_png(rd, s_, inc_n), 0.0, None)
            if acc is not None and acc.shape != inc_arr.shape:
                print(f"[acc] {m} {cum_n}: grid changed at f{f:03d}; total left off", flush=True); break
            new_acc = inc_arr if acc is None else (acc + inc_arr)
            lo_, hi_ = rng(new_acc)
            a8 = q8(np.sqrt(np.clip((new_acc - lo_) / (hi_ - lo_), 0, 1)), 0, 1)
            dec = lo_ + (a8 / 255.0) ** 2 * (hi_ - lo_); new_rng = [lo_, hi_, 2]
            pts_p = f"{rd}/single/pts_f{f:03d}.json"
            ptd = json.load(open(pts_p)) if P and os.path.exists(pts_p) else None
            ref_pt_next = None
            new_pt = pt_acc; out_pt = None
            if ptd is not None:
                if inc_n in ptd:
                    iv = np.array([0.0 if x is None else float(x) for x in ptd[inc_n]], float)
                    if pt_acc is not None and len(pt_acc) != len(iv):
                        pt_acc = None if acc is None else np.array([0.0 if x is None else x for x in sample_pts(acc, P)], float); ref_pt = None
                    new_pt = iv if pt_acc is None else (pt_acc + iv)
                    out_pt = [round(float(x), 2) for x in new_pt]
                else:
                    out_pt = sample_pts(new_acc, P)
                    if ref_pt is not None and len(ref_pt) == len(out_pt):   # a seed read back from the 8-bit PNG must not dip a point total
                        out_pt = [x if x is None else max(x, round(float(y), 2)) for x, y in zip(out_pt, ref_pt)]
                    ref_pt_next = np.array([0.0 if x is None else x for x in out_pt], float)
            pt_drop = (out_pt is not None and ref_pt is not None and inc_n in ptd and len(ref_pt) == len(out_pt)
                       and bool(np.any(np.asarray(ref_pt, float) - np.asarray(out_pt, float) > 0.011)))
            if pt_drop or acc_drop(ref, ref_rng, dec, new_rng):
                print(f"[acc] BLOCKED {m} {cum_n} f{f:03d}: run total would decrease; total left off", flush=True); break
            acc, pt_acc = new_acc, new_pt
            Image.fromarray(a8, "L").save(f"{rd}/single/{cum_n}_f{f:03d}.png", optimize=True)
            s_["ranges"][cum_n] = [lo_, hi_, 2]
            if f in meta: meta[f]["ranges"][cum_n] = [lo_, hi_, 2]
            if ptd is not None:
                ptd[cum_n] = out_pt
                json.dump(ptd, open(pts_p, "w"), separators=(",", ":"))
                ref_pt = pt_acc if inc_n in ptd else ref_pt_next
            ref, ref_rng = dec, new_rng
            last_f = f; changed = True
        if acc is not None and last_f is not None and (last_f in meta and cum_n in meta[last_f].get("ranges", {})):
            state[f"{cum_n}_arr"] = acc; state[f"{cum_n}_f"] = np.array(last_f, dtype=np.int32)
            if pt_acc is None and ref_pt is not None and inc_n not in PT_FIELDS: pt_acc = ref_pt
            if pt_acc is not None: state[f"{cum_n}_pt"] = pt_acc
            else: state.pop(f"{cum_n}_pt", None)
            changed = True
    if changed and state:
        np.savez_compressed(state_p, **state)

def run_crop(m, crop, run, rd):
    """12-31-26 Asia west extension: a run that already has encoded hours (run.json steps or saved hours past a gap) keeps the
    crop it was encoded on, so a crop change never mixes two frames inside one run. New runs use the manifest crop."""
    if m not in ASIA_WEST_MODELS or not crop:
        return list(crop)
    g = (run or {}).get("grid") or {}
    if not g:
        try:
            parts = [f for f in os.listdir(rd) if f.startswith("part_") and f.endswith(".json")]
        except Exception:
            parts = []
        for part in sorted(parts):
            pg = (json.load(open(os.path.join(rd, part))) or {}).get("grid") or {}
            if (pg.get("nx"), pg.get("ny")) == (864, 361) and list(crop) != OLD_ECMWF_CROP:
                print(m, "split run started before the Asia crop change: keeping old crop", OLD_ECMWF_CROP, flush=True)
                return list(OLD_ECMWF_CROP)
        return list(crop)
    nx, ny = g.get("nx"), g.get("ny")
    if (nx, ny) == (crop[3] - crop[2], crop[1] - crop[0]):
        return list(crop)
    if [ny, nx] == [OLD_ECMWF_CROP[1] - OLD_ECMWF_CROP[0], OLD_ECMWF_CROP[3] - OLD_ECMWF_CROP[2]] and crop[3] == OLD_ECMWF_CROP[3] and crop[0] == OLD_ECMWF_CROP[0]:
        print(m, "run already has hours on the old crop", OLD_ECMWF_CROP, "(manifest crop", list(crop), "); keeping the old crop", flush=True)
        return list(OLD_ECMWF_CROP)
    return list(crop)

def steps(m, cycle, want, out, workers, only_missing=True, deadline=None, fetch=None):
    TM = RD
    man = json.load(open(f"{out}/manifest.json")); crop = man["models"][m]["crop"]; i0, i1, j0, j1 = crop
    c = dt.datetime.strptime(cycle, "%Y%m%d%H").replace(tzinfo=dt.timezone.utc)
    rd = f"{out}/runs/{m}/{cycle}"; os.makedirs(rd + "/single", exist_ok=True)
    rj = f"{rd}/run.json"; run = json.load(open(rj)) if os.path.exists(rj) else None
    man_crop = list(crop)
    crop = run_crop(m, crop, run, rd)
    i0, i1, j0, j1 = crop
    have = {s_["f"] for s_ in (run or {}).get("steps", [])}
    todo = [s for s in want if not (only_missing and s in have)]
    from concurrent.futures import ProcessPoolExecutor
    PT = TM.PT; done = {}; new = []
    with ProcessPoolExecutor(workers) as ex:
        P = town_points(man, m)
        if list(crop) != list(man_crop):   # 12-31-26: run kept on its old crop -> its town / pass slots are relative to that crop
            di, dj = man_crop[0] - crop[0], man_crop[2] - crop[2]
            P = [dict(p_, fi=p_["fi"] + di, fj=p_["fj"] + dj) for p_ in P]
        # 12-04-26: a run that already has encoded steps keeps the point list it started with (pts_fFFF.json values are in run.json "points"
        # order). Adding a point (Harts, Mt. Baker) must only apply to runs that start after the encoder change, never mid-run.
        _pn = [x["n"] for x in ((run or {}).get("points") or [])] if have else []
        if _pn:
            _pm = {x["n"]: x for x in P}
            if all(n_ in _pm for n_ in _pn): P = [_pm[n_] for n_ in _pn]
        for s, sizes, ranges, nb, tt in ex.map(step_job, [(m, cycle, s, crop, rd, P) for s in todo]):
            if sizes is None or key_field(m) not in (ranges or {}): print(f"{m} f{s:03d} not ready ({str(ranges)[:80]})", flush=True); continue
            done[s] = ranges; new.append(s); print(f"{m} f{s:03d} {len(ranges)} fields {sum(sizes.values())/1e3:.0f} KB grib {nb/1e6:.1f} MB {tt:.1f} s", flush=True)
            if deadline and time.time() > deadline: break
    meta = {s_["f"]: s_ for s_ in (run or {}).get("steps", [])}
    for s, ranges in done.items():
        v = c + dt.timedelta(hours=s); vl = v.astimezone(PT)
        pk = ranges.pop("_packs", {})
        meta[s] = dict(f=s, valid=v.isoformat(), valid_line=f"Valid {vl:%a %-m-%-d} \u00b7 {vl:%-I %p} PT", badge=[f"F+{s}", f"{v:%HZ %a}".upper()], ranges=ranges)
        if pk: meta[s]["packs"] = pk
    # progressive: publish only the unbroken run of steps from the first one (no holes in the slider)
    ordered = []; 
    for s in want:
        if s in meta: ordered.append(meta[s])
        else: break
    _accumulate_run_fields(m, rd, ordered, meta, P, fetch)
    fields = sorted({k for s_ in ordered for k in s_["ranges"]})
    MM = minfo(m)
    run = dict(model=m, cycle=cycle, init=c.isoformat(), base=f"runs/{m}/{cycle}", fields=fields, grid=dict(ny=i1 - i0, nx=j1 - j0),
               runline=f"{MM['name']} {MM['res']} {c:%HZ} run {c.astimezone(PT):%-m-%-d-%y (%-I %p PT)}", steps=ordered,
               complete=len(ordered) == len(want), expected=len(want), file="single/{name}_f{f:03d}.png",
               points=[{k: v for k, v in p_.items() if k in ("n", "k", "c")} for p_ in P], pts_file="single/pts_f{f:03d}.json")
    if m in ("gfsw", "ifsw"): run.pop("points"); run.pop("pts_file")   # wave-only model: no town meteogram points
    json.dump(run, open(rj, "w"), indent=1)
    # 12-31-26: keep metadata for hours that encoded successfully but sit past a gap, so fast_cycle can reuse them
    # instead of encoding them again. run.json itself still lists only the unbroken steps.
    try:
        json.dump({str(k): meta[k] for k in meta}, open(f"{rd}/step_meta_all.json", "w"))
    except Exception as e:
        print(f"{m} {cycle} step metadata snapshot failed:", repr(e)[:160], flush=True)
    return run, new

def main():
    ap = argparse.ArgumentParser(); ap.add_argument("cmd", choices=["static", "steps"]); ap.add_argument("--model", required=True)
    ap.add_argument("--cycle"); ap.add_argument("--steps"); ap.add_argument("--out", default=os.path.join(HERE, "data"))
    ap.add_argument("--workers", type=int, default=4); ap.add_argument("--all", action="store_true")
    ap.add_argument("--x2-only", action="store_true", help="static: layers (1x + x2) only, no climatology, manifest untouched (use a scratch --out)")
    a = ap.parse_args()
    if a.cmd == "static": static(a.model, a.out, views_only=a.all or a.x2_only, x2_only=a.x2_only)
    else:
        full = steps_for(a.model, int(a.cycle[8:10]))
        want = full if not a.steps else (lambda x, y: [s for s in full if x <= s <= y])(*map(int, a.steps.split("-")))
        run, new = steps(a.model, a.cycle, want, a.out, a.workers)
        print(f"{a.model} {a.cycle}: +{len(new)} steps, {len(run['steps'])}/{run['expected']} published, complete={run['complete']}", flush=True)
    sys.stdout.flush(); os._exit(0)

if __name__ == "__main__": main()
