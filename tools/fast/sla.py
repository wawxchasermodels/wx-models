#!/usr/bin/env python3
"""11-26 (Benjamin t3413u): NOAA CoastWatch / NESDIS-STAR multi-mission altimeter sea level anomaly for the fast site (model "sla", Waves tab,
next to the OISST SST anomaly). Public NOAA data, no key: https://coastwatch.noaa.gov/data/pub0015/coastwatch/rads/sla/<year>/
rads_global_nrt_sla_<day>_<day+1>_001.nc (RADS NRT optimal interpolation of Sentinel-3A/B, CryoSat-2, SARAL ... 0.25 deg, global, one file a day,
posted about 11:30 UTC; sla in 1e-4 m against the DTU15 mean sea surface). The 0.25 deg grid (cell centres at .125) is regridded bilinearly
(land-aware, same function as oisst.py) to the GFS 0.25 deg grid so the crop / LUTs / layers fit. One run = the newest N daily maps; step f = hours
after the first day. Values are stored in inches (8-bit PNG, RNG below); the hover also shows cm.
  sla.py --out <data dir> [--days 14] [--end 20261125] [--cache DIR]"""
import os, sys, json, argparse, datetime as dt, urllib.request, numpy as np
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE); sys.path.insert(0, os.path.join(HERE, "..", "forecast"))
import fast_encode as FE
import oisst as O
BASE = "https://coastwatch.noaa.gov/data/pub0015/coastwatch/rads/sla/{d:%Y}/rads_global_nrt_sla_{d:%Y%m%d}_{n:%Y%m%d}_{v:03d}.nc"
IN = 39.3701   # inches per metre
RNG = [-15.1, 15.0]   # inches; land / no data -> q 0 (= -15.1, under the product's min_show -15.0: not drawn)

def url(d, v=1): return BASE.format(d=d, n=d + dt.timedelta(days=1), v=v)

def fetch(d, cache):
    """Daily file for data day d: (path, version) or (None, None). A 404 / short file means it is not out yet."""
    os.makedirs(cache, exist_ok=True)
    for v in (1, 2, 0):
        p = f"{cache}/sla_{d:%Y%m%d}_{v:03d}.nc"
        if os.path.exists(p) and os.path.getsize(p) > 1e6: return p, v
        try: b = urllib.request.urlopen(url(d, v), timeout=90).read()
        except Exception: continue
        if len(b) < 1e6: continue
        tmp = p + ".part"; open(tmp, "wb").write(b); os.replace(tmp, p); return p, v
    return None, None

def newest_day(today=None):
    """Newest data day with a file out at CoastWatch (HEAD), looking back up to 6 days."""
    d = (today or dt.datetime.now(dt.timezone.utc).date()) - dt.timedelta(days=1)
    for _ in range(7):
        for v in (1, 2, 0):
            try:   # CoastWatch answers HEAD 200 for files that are not there (soft 404 page): a GET (not read to the end) tells the truth
                r = urllib.request.urlopen(url(d, v), timeout=30); ok = int(r.headers.get("Content-Length") or 0) > 1e6 and "html" not in (r.headers.get("Content-Type") or ""); r.close()
                if ok: return d
            except Exception: pass
        d -= dt.timedelta(days=1)
    return None

def load(p):
    """Global sea level anomaly in inches on the OISST-style grid: rows lat -89.875.. (720), cols lon 0.125.. (1440), NaN = land / no data. Also the day."""
    import h5py
    f = h5py.File(p, "r")
    s = f["sla"][0].astype(float); s[s == -32767] = np.nan; s = s * 1e-4 * IN
    lon = np.where(f["longitude"][:] < 0, f["longitude"][:] + 360, f["longitude"][:]); i = np.argsort(lon)
    day = dt.date(1950, 1, 1) + dt.timedelta(days=float(f["time"][0]))
    return s[:, i], lon[i], f["latitude"][:], day

def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--out", required=True); ap.add_argument("--days", type=int, default=14); ap.add_argument("--end")
    ap.add_argument("--cache", default="/workspace/ssh_anom_fast/cache"); a = ap.parse_args()
    from PIL import Image
    man = json.load(open(f"{a.out}/manifest.json")); i0, i1, j0, j1 = man["models"]["sla"]["crop"]
    end = dt.datetime.strptime(a.end, "%Y%m%d").date() if a.end else newest_day()
    if not end: print("no SLA file found", flush=True); sys.exit(1)
    got = []; d = end
    while len(got) < a.days and (end - d).days < a.days + 6:
        p, v = fetch(d, a.cache)
        if p: got.append((d, p, v))
        d -= dt.timedelta(days=1)
    if not got: print("no SLA files", flush=True); sys.exit(1)
    got.sort(); first = got[0][0]; c = dt.datetime(first.year, first.month, first.day, tzinfo=dt.timezone.utc)
    rd = f"{a.out}/runs/sla/{c:%Y%m%d%H}"; os.makedirs(f"{rd}/single", exist_ok=True); steps = []
    for d, p, v in got:
        x, lon, lat, day = load(p)
        assert day == d, f"{p}: file day {day} != {d}"
        assert x.shape == (720, 1440) and abs(lon[0] - 0.125) < 1e-3 and abs(lat[0] + 89.875) < 1e-3, f"{p}: unexpected grid"
        g = O.regrid(x)[i0:i1, j0:j1]; g = np.where(np.isfinite(g), np.clip(g, RNG[0] + 0.1, RNG[1]), RNG[0])
        s = int((dt.datetime(d.year, d.month, d.day, tzinfo=dt.timezone.utc) - c).total_seconds() // 3600)
        Image.fromarray(FE.q8(g, *RNG), "L").save(f"{rd}/single/ssha_f{s:03d}.png", optimize=True)
        vt = c + dt.timedelta(hours=s)
        steps.append(dict(f=s, valid=vt.isoformat(), valid_line=f"Altimetry map {d:%a %-m-%-d}", badge=[f"{d:%b %-d}".upper(), "DAILY"], ranges={"ssha": list(RNG)}))
        print(d, f"{os.path.getsize(f'{rd}/single/ssha_f{s:03d}.png')/1e3:.0f} KB", flush=True)
    run = dict(model="sla", cycle=f"{c:%Y%m%d%H}", init=c.isoformat(), base=f"runs/sla/{c:%Y%m%d%H}", fields=["ssha"], grid=dict(ny=i1 - i0, nx=j1 - j0),
               runline=f"NOAA CoastWatch altimetry 0.25\u00b0 daily maps {got[0][0]:%-m-%-d} to {got[-1][0]:%-m-%-d}", steps=steps, complete=True, expected=len(steps),
               file="single/{name}_f{f:03d}.png")
    json.dump(run, open(f"{rd}/run.json", "w"), indent=1); print("run", run["base"], len(steps), "days")
if __name__ == "__main__": main()
