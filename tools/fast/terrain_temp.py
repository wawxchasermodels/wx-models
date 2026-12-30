#!/usr/bin/env python3
"""Terrain-Adjusted Temperature (Experimental) for ECMWF 9 km (ifs9). Benjamin 12-29-26 6:16 PM PT.

"hybrid" method of the offline prototype (/workspace/terrain_temp_20261229, core.py and maps_hybrid.py), unchanged:
  T_adj = T_land - G * (z_fine - z_model) / 1000
  G (C/km) is the average of two lapse rates recomputed at every forecast hour:
    sheridan     - local regression of model 2 m temperature on model terrain over land in a 9x9 window, shrunk toward 4.5
    profile_inst - cooling between model 2 m temperature and free-air temperature 1000 m above model ground
  Both are limited to -5..9.8 C/km and lightly smoothed. Water cells are filled from nearby land before interpolation,
  the adjustment fades out toward the coast, and water keeps the plain model value.

Runs as its own process AFTER fast_cycle.py has published everything, and only for a COMPLETE ifs9 run.
Same coverage and sub-grid as terrain_snow.py. Output: runs/ifs9/<cycle>/single/ttemp_fFFF.png and run.json["ttemp"].
run.json "fields" and step "ranges" are left alone, so nothing else that reads ifs9 sees this field.
  terrain_temp.py [--cycle 2026122912] [--out DIR] [--dry-run] [--force]
"""
import os, sys, io, json, time, argparse
from concurrent.futures import ThreadPoolExecutor
import numpy as np
from scipy.ndimage import map_coordinates, gaussian_filter, uniform_filter

HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import terrain_snow as TS

FIELD = "ttemp"
STEPS = TS.STEPS[1:]
LEVELS = ["1000", "925", "850", "700"]
WANT = [("t", l) for l in LEVELS] + [("gh", "850")]
PROFILE = "0p25"   # source of the pressure-level profile; 2 m temperature, terrain and land mask are always 0.1 deg
PAD = 10           # extra 0.1 deg cells around the box so the regression window has real neighbours at the edges

def up(a, I, J): return map_coordinates(np.asarray(a, float), [I, J], order=1, mode="nearest")

def fill(a, W):
    num = gaussian_filter(a * W, 1.0); den = gaussian_filter(W, 1.0)
    f = np.where(den > 0.05, num / np.maximum(den, 1e-6), a)
    return W * a + (1 - W) * f

def heights(T, g850):
    H = np.empty_like(T); H[:, 2] = g850; T = T + 273.15; c = 287.05 / 9.80665
    H[:, 3] = H[:, 2] + c * 0.5 * (T[:, 2] + T[:, 3]) * np.log(850 / 700)
    H[:, 1] = H[:, 2] - c * 0.5 * (T[:, 1] + T[:, 2]) * np.log(925 / 850)
    H[:, 0] = H[:, 1] - c * 0.5 * (T[:, 0] + T[:, 1]) * np.log(1000 / 925)
    return H

def prof(T, H, z):
    out = T[:, 0] + (T[:, 1] - T[:, 0]) * (z - H[:, 0]) / (H[:, 1] - H[:, 0])
    for k in (1, 2):
        v = T[:, k] + (T[:, k + 1] - T[:, k]) * (z - H[:, k]) / (H[:, k + 1] - H[:, k])
        out = np.where(z >= H[:, k], v, out)
    return out

def sm(a, s=1.5): return gaussian_filter(a, (0, s, s), mode="nearest")

def sheridan(t2, Z, LSM):
    w = (LSM > 0.8).astype(float); f = lambda a: uniform_filter(a, 9 if a.ndim == 2 else (1, 9, 9), mode="constant")
    n1 = np.maximum(f(w), 1e-6)
    mz = f(w * Z) / n1; mt = f(w * t2) / n1
    var = np.maximum(f(w * Z * Z) / n1 - mz * mz, 0); cov = f(w * Z * t2) / n1 - mz * mt
    p = 100. ** 2
    return sm(np.clip((-cov * 1000 + 4.5 * p) / (var + p), -5, 9.8), 1.0)

def lapse(t2, T, g850, Z, LSM):
    H = heights(T, g850)
    gi = sm(np.clip(t2 - prof(T, H, Z + 1000), -5, 9.8))
    return 0.5 * (sheridan(t2, Z, LSM) + gi)

def adjust(t2, T, g850, Z, LSM, dem, I, J):
    """t2 (n,y,x) C; T (n,4,y,x) C at 1000/925/850/700; g850 (n,y,x) m; Z m; LSM 0-1. Yields adjusted C per step."""
    t2, T, g850, Z, dem = [np.asarray(x, float) for x in (t2, T, g850, Z, dem)]
    LSM = np.clip(np.asarray(LSM, float), 0, 1); W = np.clip((LSM - 0.3) / 0.4, 0, 1)
    G = lapse(t2, T, g850, Z, LSM)
    tp = np.clip(up(LSM, I, J) / 0.5, 0, 1); water = dem <= 0.5
    dz = (dem - up(fill(Z, W), I, J)) * tp * (~water)
    for k in range(len(t2)):
        b = up(t2[k], I, J); a = up(fill(t2[k], W), I, J) - up(G[k], I, J) * dz / 1000
        yield np.where(water, b, tp * a + (1 - tp) * b)

def encode(a):
    lo = float(np.floor(a.min())); hi = max(float(np.ceil(a.max())), lo + 1)
    q = np.clip(np.rint((a - lo) / (hi - lo) * 255), 0, 255).astype(np.uint8)
    from PIL import Image
    b = io.BytesIO(); Image.fromarray(q, "L").save(b, "PNG", compress_level=9)
    return b.getvalue(), [lo, hi]

def load_grid():
    dem, G, GI, GJ = TS.load_grid()
    P = dict(G, r0=G["r0"] - PAD, r1=G["r1"] + PAD, c0=G["c0"] - PAD, c1=G["c1"] + PAD)
    return dem, G, P, GI + PAD, GJ + PAD

def index(base):
    return {(x["param"], x.get("levelist", "")): x for x in map(json.loads, TS.get(base + ".index").decode().splitlines())}

def grab(base, x): return TS.get(base + ".grib2", (x["_offset"], x["_offset"] + x["_length"] - 1))

def decode025(b, P):
    import eccodes as ec
    g = ec.codes_new_from_message(b)
    try:
        ni, nj = ec.codes_get(g, "Ni"), ec.codes_get(g, "Nj")
        la0 = ec.codes_get(g, "latitudeOfFirstGridPointInDegrees"); lo0 = ec.codes_get(g, "longitudeOfFirstGridPointInDegrees")
        if ni != 1440 or abs(la0 - 90) > 0.01: raise RuntimeError(f"unexpected grid {ni}x{nj} {la0}")
        a = ec.codes_get_values(g).reshape(nj, ni)
    finally: ec.codes_release(g)
    i = (P["i0"] + P["r0"] + np.arange(P["r1"] - P["r0"] + 1)) * 0.4
    j = ((P["j0"] + P["c0"]) * 0.1 - lo0) % 360 / 0.25 + np.arange(P["c1"] - P["c0"] + 1) * 0.4
    I, J = np.meshgrid(i, j, indexing="ij")
    out = up(a, I, J).astype(np.float32)
    if not np.isfinite(out).all() or np.abs(out).max() > 1e6: raise RuntimeError("bad field")
    return out

def fetch_step(args):
    cyc, s, P, src = args
    d, h = cyc[:8], cyc[8:]
    root = f"/{d}/{h}z/ifs/{{res}}/oper/{d}{h}0000-{s}h-oper-fc"
    sb = root.format(res="0p1") + "-sfc"; si = index(sb)
    out = {"2t": TS.decode(grab(sb, si[("2t", "")]), P)}
    pb = root.format(res="0p1") + "-pl" if src == "0p1" else root.format(res="0p25")
    pi = index(pb); dec = TS.decode if src == "0p1" else decode025
    F = [dec(grab(pb, pi[w]), P) for w in WANT]
    out["T"] = np.stack(F[:4]); out["gh"] = F[4]
    return out

def fetch_static(cyc, P):
    d, h = cyc[:8], cyc[8:]
    sb = f"/{d}/{h}z/ifs/0p1/oper/{d}{h}0000-0h-oper-fc-sfc"; si = index(sb)
    return TS.decode(grab(sb, si[("z", "")]), P) / 9.80665, TS.decode(grab(sb, si[("lsm", "")]), P)

def fetch_all(cyc, P, src=PROFILE, steps=STEPS, workers=8):
    Z, LSM = fetch_static(cyc, P)
    with ThreadPoolExecutor(workers) as ex: R = list(ex.map(fetch_step, [(cyc, s, P, src) for s in steps]))
    st = lambda p: np.stack([r[p] for r in R]).astype(float)
    return st("2t") - 273.15, st("T") - 273.15, st("gh"), Z, LSM

def build(cyc, P, dem, I, J):
    t2, T, gh, Z, LSM = fetch_all(cyc, P)
    pngs, ranges = {}, {}
    for s, c in zip(STEPS, adjust(t2, T, gh, Z, LSM, dem, I, J)):
        f = c * 1.8 + 32
        if not np.isfinite(f).all() or f.min() < -90 or f.max() > 140: raise RuntimeError(f"implausible temperature at F+{s}")
        pngs[s], ranges[str(s)] = encode(f)
    return pngs, ranges

def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--cycle"); ap.add_argument("--out"); ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--force", action="store_true"); a = ap.parse_args()
    from upload_r2 import client, BUCKET
    s3 = client()
    man = json.loads(s3.get_object(Bucket=BUCKET, Key="manifest.json")["Body"].read())
    dem, G, P, I, J = load_grid()
    crop = (man["models"].get("ifs9") or {}).get("crop")
    if not crop or crop[0] != G["i0"] or crop[2] != G["j0"]: print("[ttemp] ifs9 crop changed, skipped", flush=True); return
    runs = [a.cycle] if a.cycle else sorted(man.get("runs", {}).get("ifs9") or [], reverse=True)[:1]
    for cyc in runs:
        pre = f"runs/ifs9/{cyc}/"
        run = json.loads(s3.get_object(Bucket=BUCKET, Key=pre + "run.json")["Body"].read())
        if not run.get("complete"): print(f"[ttemp] {cyc} not complete yet", flush=True); continue
        if run.get(FIELD) and not a.force: print(f"[ttemp] {cyc} already done", flush=True); continue
        if [x["f"] for x in run["steps"]] != STEPS: print(f"[ttemp] {cyc} unexpected steps, skipped", flush=True); continue
        t0 = time.time()
        pngs, ranges = build(cyc, P, dem, I, J)
        meta = dict(v=1, r0=G["r0"], c0=G["c0"], k=G["k"], ny=dem.shape[0], nx=dem.shape[1], ranges=ranges)
        name = lambda s: f"single/{FIELD}_f{s:03d}.png"
        if a.out:
            os.makedirs(f"{a.out}/single", exist_ok=True)
            for s, b in pngs.items(): open(f"{a.out}/{name(s)}", "wb").write(b)
            json.dump(meta, open(f"{a.out}/{FIELD}.json", "w"))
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
        print(f"[ttemp] {cyc} {'dry run' if a.dry_run else 'published'}: {len(pngs)} steps, {sum(map(len, pngs.values())) / 1e6:.1f} MB in {time.time() - t0:.0f} s", flush=True)

if __name__ == "__main__":
    main()
