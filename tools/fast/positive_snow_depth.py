#!/usr/bin/env python3
"""Positive Snow Depth (psnow) for every site model whose data includes snow depth.
Benjamin 01-01-2027 12:10 AM PT: instead of Snow Depth Change, use the positive snow depth formula on all models.

psnow(f) = sum of the positive step-to-step snow-depth increases from the run start through f, in inches.
Later settling and melt are not subtracted. Same definition as ECMWF 9 km psnow (terrain_kuchera_psd.compute_psnow).

Sources
  hrrr, rrfs, rrfsna : SNOD (m) * 39.3701, hourly, analysis f000 included
  gfs                : SNOD (m) * 39.3701, native hourly f000-f120 then 3-hourly, sampled onto the site's 3-hourly steps
  nbm                : SNOD (m) * 39.3701. NBM core has no f000, so the series starts at f001 (f001 itself is 0)
  ifs                : sd (m water equivalent) * 1000 / max(rsn, 50) * 39.3701, 3-hourly then 6-hourly, step 0 included
  eps                : same depth per member, positive increments per member, then the ensemble mean
  ifs9               : already built by terrain_kuchera_psd.py
  aifs, aens         : open data has no sd or rsn
  nam                : not on the site

A missing native hour is skipped: the next available hour is compared with the last available hour, so the gap is
counted once. The series is always recomputed from GRIB, so a later fill cannot double count.

Output: runs/<model>/<cycle>/single/psnow_fFFF.png and run.json["psnow"] (same sidecar layout as ifs9 psnow).
  positive_snow_depth.py [--models hrrr,gfs] [--cycle 2027010100] [--force] [--dry-run] [--out DIR]
"""
import os, sys, json, time, argparse, datetime as dt
from concurrent.futures import ThreadPoolExecutor
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import readers as RD
import fast_encode as FE
import terrain_snow as TS

MODELS_OK = ("hrrr", "rrfs", "rrfsna", "gfs", "ifs", "eps")
IN_TO_M = 39.3701


def positive_sum(depths):
    """depths: list of 2-D arrays in inches, chronological, first is the baseline.
    Returns the running sum of positive increments after each step, including the baseline (0)."""
    if not depths:
        return []
    tot = np.zeros(np.shape(depths[0]), float)
    out = [tot.copy()]
    prev = np.asarray(depths[0], float)
    for d in depths[1:]:
        d = np.asarray(d, float)
        inc = d - prev
        good = np.isfinite(inc)
        tot = tot + np.where(good, np.maximum(inc, 0.0), 0.0)
        prev = np.where(np.isfinite(d), d, prev)
        out.append(tot.copy())
    return out


def native_steps(m, cycle_hour, published):
    """Native output hours from the baseline through the last published hour."""
    last = max(published) if published else 0
    if m == "gfs":
        seq = list(range(0, min(last, 120) + 1))
        if last > 120:
            seq += list(range(123, last + 1, 3))
        return seq
    if m in ("hrrr", "rrfs", "rrfsna"):
        return list(range(0, last + 1))
    if m == "nbm":
        return [s for s in FE.steps_for("nbm", cycle_hour) if s <= last]
    if m in ("ifs", "eps"):
        seq = [0] + [s for s in FE.steps_for(m, cycle_hour) if s <= last]
        return seq
    raise KeyError(m)


def _crop(m, a, crop):
    a = np.asarray(a, float)
    if FE.MODELS[m]["grid"] == "ll":
        a = FE.roll_ll(a)
    i0, i1, j0, j1 = crop
    return a[i0:i1, j0:j1]


def depth_noaa(m, c, s, crop):
    R = RD.Reader(m, c, s)
    v = np.asarray(R._idx("SNOD:surface", R.url)[2], float)
    v = np.where(np.isfinite(v) & (v < 1e10) & (v >= 0), v, np.nan)
    return _crop(m, v, crop) * IN_TO_M


def depth_nbm(c, s, crop):
    R = FE.NbmReader(c, s)
    v = np.asarray(R.get("SNOD:surface", f"{s} hour fcst", ""), float)
    v = np.where(np.isfinite(v) & (v >= 0) & (v < 100.0), v, np.nan)   # NBM uses 9999 for missing; 100 m of snow is not physical
    i0, i1, j0, j1 = crop
    return v[i0:i1, j0:j1] * IN_TO_M


def depth_ifs(c, s, crop):
    st = RD.Step("ifs", c, s)
    sd = np.asarray(st.field("sd")[2], float)
    rsn = np.asarray(st.field("rsn")[2], float)
    D = sd * 1000.0 / np.maximum(rsn, 50.0) * IN_TO_M
    D = np.where(np.isfinite(D) & (sd >= 0), D, np.nan)
    return _crop("ifs", D, crop)


def depth_eps(c, s, crop):
    """Member snow depths (inches), sorted by member number. Shape (nmem, ny, nx)."""
    import eccodes as ec
    base = FE.EPS_URL.format(d=f"{c:%Y%m%d}", h=c.hour, s=s)
    idx = [json.loads(l) for l in RD.get(base + ".index").decode().splitlines()]
    mem = [x for x in idx if x.get("type") in ("pf", "cf")]
    num = lambda x: int(x.get("number") or 0)

    def grab(x):
        blob = RD.get(base + ".grib2", (x["_offset"], x["_offset"] + x["_length"] - 1))
        g = ec.codes_new_from_message(blob)
        ni, nj = ec.codes_get(g, "Ni"), ec.codes_get(g, "Nj")
        lo0 = ec.codes_get(g, "longitudeOfFirstGridPointInDegrees")
        d = ec.codes_get(g, "iDirectionIncrementInDegrees")
        v = ec.codes_get_values(g).reshape(nj, ni).astype(np.float64)
        ec.codes_release(g)
        lon = (lo0 + d * np.arange(ni) + 180) % 360 - 180
        return v[:, np.argsort(lon)]

    out = {}
    for par in ("sd", "rsn"):
        xs = sorted([x for x in mem if x["param"] == par], key=num)
        if len(xs) < 40:
            raise RuntimeError(f"eps f{s}: {par} has {len(xs)} members")
        with ThreadPoolExecutor(8) as ex:
            arr = list(ex.map(grab, xs))
        out[par] = (np.stack(arr), [num(x) for x in xs])
    sd, ns = out["sd"]
    rsn, nr = out["rsn"]
    if ns != nr:
        raise RuntimeError(f"eps f{s}: sd/rsn member numbers differ")
    D = sd * 1000.0 / np.maximum(rsn, 50.0) * IN_TO_M
    D = np.where(np.isfinite(D) & (sd >= 0), D, np.nan)
    i0, i1, j0, j1 = crop
    return FE.roll_ll(D)[:, i0:i1, j0:j1], ns


def load_depth(m, c, s, crop):
    if m in ("hrrr", "rrfs", "rrfsna"):
        return depth_noaa(m, c, s, crop)
    if m == "gfs":
        return depth_noaa(m, c, s, crop)
    if m == "nbm":
        return depth_nbm(c, s, crop)
    if m == "ifs":
        return depth_ifs(c, s, crop)
    if m == "eps":
        return depth_eps(c, s, crop)
    raise KeyError(m)



def build_eps_stream(m, c, crop, published, native):
    """Ensemble-mean positive snow depth, one native hour at a time so member stacks are not all held in memory."""
    prev = None
    ids = None
    tot = None
    used = []
    by_step = {}
    for s in native:
        try:
            D, ns = depth_eps(c, s, crop)
        except Exception as e:
            print(f"[psnow] eps {c:%Y%m%d%H} f{s:03d} missing ({repr(e)[:140]})", flush=True)
            continue
        if ids is None:
            ids = list(ns)
            prev = D
            tot = np.zeros(D.shape, float)
            by_step[s] = np.nanmean(tot, axis=0)
            used.append(s)
            continue
        common = [n for n in ids if n in ns]
        if len(common) < 40:
            print(f"[psnow] eps f{s:03d} only {len(common)} common members", flush=True)
            continue
        if common != ids:
            ix_old = [ids.index(n) for n in common]
            prev = prev[ix_old]
            tot = tot[ix_old]
            ids = common
        ix = [ns.index(n) for n in ids]
        cur = D[ix]
        inc = cur - prev
        tot = tot + np.where(np.isfinite(inc), np.maximum(inc, 0.0), 0.0)
        prev = np.where(np.isfinite(cur), cur, prev)
        by_step[s] = np.nanmean(tot, axis=0)
        used.append(s)
    if len(used) < 2:
        raise RuntimeError("eps: fewer than 2 snow-depth hours")
    out = {}
    for f in published:
        prevs = [s for s in used if s <= f]
        if prevs:
            out[f] = by_step[prevs[-1]]
    return out, used


def build_series(m, cyc, crop, published, workers=8):
    c = dt.datetime.strptime(cyc, "%Y%m%d%H").replace(tzinfo=dt.timezone.utc)
    native = native_steps(m, c.hour, published)
    if m == "eps":
        return build_eps_stream(m, c, crop, published, native)
    got = {}
    nums = None

    def one(s):
        try:
            return s, load_depth(m, c, s, crop), None
        except Exception as e:
            return s, None, repr(e)[:160]

    with ThreadPoolExecutor(workers) as ex:
        for s, val, err in ex.map(one, native):
            if val is None:
                print(f"[psnow] {m} {cyc} f{s:03d} missing ({err})", flush=True)
                continue
            got[s] = val
    steps = [s for s in native if s in got]
    if len(steps) < 2:
        raise RuntimeError(f"{m} {cyc}: fewer than 2 snow-depth hours")
    if m == "eps":
        return build_eps_stream(m, c, crop, published, native)
    if False:
        # align members across steps by member number
        common = None
        for s in steps:
            ns = set(got[s][1])
            common = ns if common is None else (common & ns)
        common = sorted(common)
        if len(common) < 40:
            raise RuntimeError(f"{m} {cyc}: only {len(common)} common members")
        stacks = []
        for s in steps:
            D, ns = got[s]
            ix = [ns.index(n) for n in common]
            stacks.append(D[ix])
        per = []
        tot = np.zeros(stacks[0].shape, float)
        prev = stacks[0]
        per.append(tot.copy())
        for cur in stacks[1:]:
            inc = cur - prev
            tot = tot + np.where(np.isfinite(inc), np.maximum(inc, 0.0), 0.0)
            prev = np.where(np.isfinite(cur), cur, prev)
            per.append(tot.copy())
        series = [np.nanmean(p, axis=0) for p in per]
    else:
        series = positive_sum([got[s] for s in steps])
    by_step = dict(zip(steps, series))
    # value at a published hour = running total through the latest native hour <= that hour
    out = {}
    for f in published:
        prevs = [s for s in steps if s <= f]
        if not prevs:
            continue
        out[f] = by_step[prevs[-1]]
    return out, steps


def publish_run(s3, bucket, m, cyc, crop, force=False, dry=False, outdir=None):
    pre = f"runs/{m}/{cyc}/"
    run = json.loads(s3.get_object(Bucket=bucket, Key=pre + "run.json")["Body"].read())
    published = [x["f"] for x in run.get("steps") or []]
    if not published:
        print(f"[psnow] {m} {cyc} no steps", flush=True)
        return
    crop = FE.run_crop(m, crop, run, "") if m in ("ifs", "aifs") else crop
    old = run.get("psnow") or {}
    if not force and old.get("ranges") and set(map(str, published)) <= set(old["ranges"]) and old.get("nsteps") == len(published):
        print(f"[psnow] {m} {cyc} already done", flush=True)
        return
    t0 = time.time()
    fields, used = build_series(m, cyc, crop, published)
    pngs, ranges = {}, {}
    for s, a in fields.items():
        a = np.where(np.isfinite(a), a, 0.0)
        if a.min() < -1e-6 or a.max() > 400:
            raise RuntimeError(f"implausible psnow {m} {cyc} f{s}: {a.min()}..{a.max()}")
        pngs[s], ranges[str(s)] = TS.encode(np.clip(a, 0, None))
    ny, nx = crop[1] - crop[0], crop[3] - crop[2]
    meta = dict(v=1, r0=0, c0=0, k=1, ny=ny, nx=nx, ranges=ranges, nsteps=len(published),
                native=used[0] if used else None)
    if outdir:
        os.makedirs(f"{outdir}/{m}/{cyc}/single", exist_ok=True)
        for s, b in pngs.items():
            open(f"{outdir}/{m}/{cyc}/single/psnow_f{s:03d}.png", "wb").write(b)
        json.dump(meta, open(f"{outdir}/{m}/{cyc}/psnow.json", "w"))
    if not dry:
        uploads = [(f"{pre}single/psnow_f{s:03d}.png", b) for s, b in pngs.items()]
        with ThreadPoolExecutor(12) as ex:
            list(ex.map(lambda kv: s3.put_object(Bucket=bucket, Key=kv[0], Body=kv[1], ContentType="image/png"), uploads))
        for n in range(6):
            o = s3.get_object(Bucket=bucket, Key=pre + "run.json")
            cur = json.loads(o["Body"].read())
            cur["psnow"] = meta
            try:
                s3.put_object(Bucket=bucket, Key=pre + "run.json", Body=json.dumps(cur, indent=1).encode(),
                              ContentType="application/json", IfMatch=o["ETag"])
                break
            except Exception as e:
                if n == 5 or ("PreconditionFailed" not in str(e) and "412" not in str(e)):
                    raise
                time.sleep(1)
    mx = max(float(np.nanmax(a)) for a in fields.values()) if fields else 0
    print(f"[psnow] {m} {cyc} {'dry' if dry else 'published'} steps={len(pngs)} native={len(used)} max={mx:.1f}in {time.time()-t0:.0f}s", flush=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--models", default=",".join(MODELS_OK))
    ap.add_argument("--cycle")
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--out")
    ap.add_argument("--all-runs", action="store_true")
    a = ap.parse_args()
    paused = {x.strip() for x in os.environ.get("FAST_PAUSED", "").split(",") if x.strip()}
    from upload_r2 import client, BUCKET
    s3 = client()
    man = json.loads(s3.get_object(Bucket=BUCKET, Key="manifest.json")["Body"].read())
    for m in [x.strip() for x in a.models.split(",") if x.strip()]:
        if m not in MODELS_OK or m in paused:
            print(f"[psnow] skip {m}", flush=True)
            continue
        crop = (man["models"].get(m) or {}).get("crop")
        if not crop:
            print(f"[psnow] {m} no crop", flush=True)
            continue
        runs = [a.cycle] if a.cycle else list(man.get("runs", {}).get(m) or [])
        if not a.cycle and not a.all_runs:
            runs = sorted(runs, reverse=True)[: FE.MODELS[m].get("keep", 4)]
        for cyc in runs:
            try:
                publish_run(s3, BUCKET, m, cyc, crop, force=a.force, dry=a.dry_run, outdir=a.out)
            except Exception as e:
                print(f"[psnow] {m} {cyc} failed: {repr(e)[:220]}", flush=True)


if __name__ == "__main__":
    main()
