#!/usr/bin/env python3
"""Terrain-Adjusted Snow (Experimental) for ECMWF 9 km (ifs9). Benjamin 12-29-26 5:19 PM PT.

Validated rain/snow-split-only method (prototype /workspace/terrain_snow_20261229, core.py), unchanged:
  T_adj = T - 0.0065 * (z_fine - z_model); RH held constant; surface pressure scaled hydrostatically;
  psychrometric wet bulb; snow fraction = Wang et al. 2019 sigmoid; fixed 10:1. Precipitation is not adjusted.
  Each 3 h interval uses the mean of its two end temperatures and humidities.

Runs as its own process AFTER fast_cycle.py has published everything, and only for a COMPLETE ifs9 run.
The whole run total is summed in one process from raw GRIB, so a workflow handover can never reset it.
Output: runs/ifs9/<cycle>/single/tsnow_fFFF.png (finer sub-grid over Washington) and run.json["tsnow"].
run.json "fields" and step "ranges" are left alone, so nothing else that reads ifs9 sees this field.
  terrain_snow.py [--cycle 2026122912] [--out DIR] [--dry-run] [--force]
"""
import os, sys, io, json, time, argparse, threading
from concurrent.futures import ThreadPoolExecutor
import numpy as np
from scipy.ndimage import map_coordinates

HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
FIELD = "tsnow"
LAPSE = 0.0065
SLR = 10.0
STEPS = list(range(0, 145, 3))
# Google mirror first: this optional product stays off the server the main 9 km encoder reads.
MIRRORS = ["https://storage.googleapis.com/ecmwf-open-data", "https://data.ecmwf.int/forecasts",
           "https://ecmwf-forecasts.s3.eu-central-1.amazonaws.com"]
_loc = threading.local()

def es(t): return 6.112 * np.exp(17.67 * t / (t + 243.5))

def wet_bulb_c(t_c, rh, p_hpa):
    t_c = np.asarray(t_c, float); rh = np.clip(rh, 1, 100)
    g = np.maximum(p_hpa, 100) * (1004.67 / (0.62198 * 2.501e6))
    d = t_c + 243.5; e0 = es(t_c); e = e0 * rh / 100
    tw = t_c - (e0 - e) / (e0 * (17.67 * 243.5) / (d * d) + g)
    for _ in range(4):
        d = tw + 243.5; w = es(tw); tw = tw - (w - e - g * (t_c - tw)) / (w * (17.67 * 243.5) / (d * d) + g)
    return np.minimum(tw, t_c)

def fsnow(tw): return 1 / (1 + 6.99e-5 * np.exp(np.clip(2.0 * (tw + 3.97), -50, 50)))

def frac(T, RH, P, dz, lapse=LAPSE):
    Ta = T - lapse * dz; Pa = P * np.exp(-9.81 * dz / (287.05 * (T + 273.15)))
    return fsnow(wet_bulb_c(Ta, RH, Pa))

def accumulate(tp, t2, d2, sp, z, dem, GI, GJ):
    """tp (m, cumulative), t2/d2 (K) stacked over steps; sp (Pa), z (m). Yields the running snow total (in) after each interval."""
    up = lambda a: map_coordinates(a, [GI, GJ], order=1, mode="nearest")
    tp = np.maximum(np.diff(np.asarray(tp, float), axis=0), 0) * 1000 / 25.4
    T = np.asarray(t2, float) - 273.15; Td = np.asarray(d2, float) - 273.15
    RH = np.clip(100 * es(Td) / es(T), 1, 100)
    dz = np.asarray(dem, float) - up(np.asarray(z, float)); P = up(np.asarray(sp, float) / 100)
    tot = np.zeros(dz.shape)
    for k in range(len(tp)):
        if tp[k].any():
            p = up(tp[k]); w = p > 0
            if w.any():
                t = up(0.5 * (T[k + 1] + T[k]))[w]; rh = up(0.5 * (RH[k + 1] + RH[k]))[w]
                tot[w] += SLR * p[w] * frac(t, rh, P[w], dz[w])
        yield tot

def encode(a):
    lo, hi = 0.0, max(float(np.ceil(a.max())), 1.0)
    q = np.clip(np.rint(np.sqrt(np.clip(a / hi, 0, 1)) * 255), 0, 255).astype(np.uint8)
    from PIL import Image
    b = io.BytesIO(); Image.fromarray(q, "L").save(b, "PNG", compress_level=9)
    return b.getvalue(), [lo, hi, 2]

def load_grid():
    D = np.load(os.path.join(HERE, "terrain_snow_dem.npz"))
    i0, j0, r0, r1, c0, c1, k = [int(x) for x in D["box"]]
    GI, GJ = np.meshgrid(np.arange((r1 - r0) * k + 1) / k, np.arange((c1 - c0) * k + 1) / k, indexing="ij")
    return D["dem"].astype(float), dict(i0=i0, j0=j0, r0=r0, r1=r1, c0=c0, c1=c1, k=k), GI, GJ

def get(path, rng=None):
    import requests
    if not hasattr(_loc, "s"): _loc.s = requests.Session()
    err = None
    for n in range(6):
        try:
            r = _loc.s.get(MIRRORS[n % 3] + path, headers={"Range": "bytes=%d-%d" % rng} if rng else {}, timeout=(10, 45))
            if r.status_code in (200, 206) and (not rng or r.content[:4] == b"GRIB"): return r.content
            err = r.status_code
        except Exception as e: err = repr(e)[:80]
        time.sleep(1 + n)
    raise RuntimeError(f"{path}: {err}")

def decode(b, G):
    import eccodes as ec
    g = ec.codes_new_from_message(b)
    try:
        ni, nj = ec.codes_get(g, "Ni"), ec.codes_get(g, "Nj")
        la0 = ec.codes_get(g, "latitudeOfFirstGridPointInDegrees"); lo0 = ec.codes_get(g, "longitudeOfFirstGridPointInDegrees")
        if ni != 3600 or abs(la0 - 90) > 0.01: raise RuntimeError(f"unexpected grid {ni}x{nj} {la0}")
        a = ec.codes_get_values(g).reshape(nj, ni)
    finally: ec.codes_release(g)
    i = G["i0"] + G["r0"]; j = (G["j0"] + G["c0"] - int(round((lo0 % 360) / 0.1))) % 3600
    ny, nx = G["r1"] - G["r0"] + 1, G["c1"] - G["c0"] + 1
    out = a[i:i + ny, j:j + nx].astype(np.float32)
    if out.shape != (ny, nx) or not np.isfinite(out).all() or np.abs(out).max() > 1e6: raise RuntimeError("bad field")
    return out

def fetch_step(args):
    cyc, s, G = args
    d, h = cyc[:8], cyc[8:]
    base = f"/{d}/{h}z/ifs/0p1/oper/{d}{h}0000-{s}h-oper-fc-sfc"
    idx = {}
    for l in get(base + ".index").decode().splitlines():
        x = json.loads(l)
        if x.get("levtype", "sfc") == "sfc": idx[x["param"]] = x
    out = {}
    for p in ["tp", "2t", "2d"] + (["sp", "z"] if s == 0 else []):
        x = idx[p]; out[p] = decode(get(base + ".grib2", (x["_offset"], x["_offset"] + x["_length"] - 1)), G)
    return out

def build(cyc, G, dem, GI, GJ, workers=8):
    with ThreadPoolExecutor(workers) as ex: R = list(ex.map(fetch_step, [(cyc, s, G) for s in STEPS]))
    st = lambda p: np.stack([r[p] for r in R])
    pngs, ranges, prev = {}, {}, 0.0
    for s, tot in zip(STEPS[1:], accumulate(st("tp"), st("2t"), st("2d"), R[0]["sp"], R[0]["z"] / 9.80665, dem, GI, GJ)):
        m = float(tot.sum())
        if not np.isfinite(m) or m < prev: raise RuntimeError("run total not monotonic")
        prev = m; pngs[s], ranges[str(s)] = encode(tot)
    return pngs, ranges

def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--cycle"); ap.add_argument("--out"); ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--force", action="store_true"); a = ap.parse_args()
    from upload_r2 import client, BUCKET
    s3 = client()
    man = json.loads(s3.get_object(Bucket=BUCKET, Key="manifest.json")["Body"].read())
    dem, G, GI, GJ = load_grid()
    crop = (man["models"].get("ifs9") or {}).get("crop")
    if not crop or crop[0] != G["i0"] or crop[2] != G["j0"]: print("[tsnow] ifs9 crop changed, skipped", flush=True); return
    runs = [a.cycle] if a.cycle else sorted(man.get("runs", {}).get("ifs9") or [], reverse=True)[:1]
    for cyc in runs:
        pre = f"runs/ifs9/{cyc}/"
        run = json.loads(s3.get_object(Bucket=BUCKET, Key=pre + "run.json")["Body"].read())
        if not run.get("complete"): print(f"[tsnow] {cyc} not complete yet", flush=True); continue
        if run.get(FIELD) and not a.force: print(f"[tsnow] {cyc} already done", flush=True); continue
        if [x["f"] for x in run["steps"]] != STEPS[1:]: print(f"[tsnow] {cyc} unexpected steps, skipped", flush=True); continue
        t0 = time.time()
        pngs, ranges = build(cyc, G, dem, GI, GJ)
        meta = dict(v=1, r0=G["r0"], c0=G["c0"], k=G["k"], ny=dem.shape[0], nx=dem.shape[1], ranges=ranges)
        name = lambda s: f"single/{FIELD}_f{s:03d}.png"
        if a.out:
            os.makedirs(f"{a.out}/single", exist_ok=True)
            for s, b in pngs.items(): open(f"{a.out}/{name(s)}", "wb").write(b)
            json.dump(meta, open(f"{a.out}/tsnow.json", "w"))
        if not a.dry_run:
            with ThreadPoolExecutor(12) as ex:
                list(ex.map(lambda s: s3.put_object(Bucket=BUCKET, Key=pre + name(s), Body=pngs[s], ContentType="image/png"), pngs))
            for n in range(6):
                o = s3.get_object(Bucket=BUCKET, Key=pre + "run.json"); cur = json.loads(o["Body"].read()); cur[FIELD] = meta
                try:
                    s3.put_object(Bucket=BUCKET, Key=pre + "run.json", Body=json.dumps(cur, indent=1).encode(), ContentType="application/json", IfMatch=o["ETag"]); break
                except Exception as e:
                    if n == 5 or ("PreconditionFailed" not in str(e) and "412" not in str(e)): raise
                    time.sleep(1)
        print(f"[tsnow] {cyc} {'dry run' if a.dry_run else 'published'}: {len(pngs)} steps, {sum(map(len, pngs.values())) / 1e6:.1f} MB in {time.time() - t0:.0f} s", flush=True)

if __name__ == "__main__":
    main()
