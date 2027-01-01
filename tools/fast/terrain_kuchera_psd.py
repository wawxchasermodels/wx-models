#!/usr/bin/env python3
"""ECMWF 9 km (ifs9) Positive Snow Depth + Terrain-Adjusted Positive Snow Depth & Kuchera (Experimental).
Benjamin 12-29-26 7:56 PM PT.

Produces three optional ifs9 products in one pass after fast_cycle.py publishes a complete ifs9 run:
  psnow  - Positive Snow Depth (full ifs9 crop): pure ECMWF sd & rsn, sum of positive 3 h depth increments in inches.
  tpsnow - Terrain-Adjusted Positive Snow Depth (Experimental, WA fine DEM sub-grid):
           3-hourly physical snowpack budget (psd_budget_hyb) using terrain_temp.py's hybrid lapse rate,
           Wang et al. (2019) wet-bulb snow fraction, Anderson (1976) fresh snow density, degree-day +
           rain-on-snow melt, and exponential settling toward 300 kg/m3.
  tkuch  - Terrain-Adjusted Kuchera (Experimental, WA fine DEM sub-grid):
           elevation-adjusted SWE (same fixed 6.5 C/km wet-bulb split as terrain_snow.py) x official
           Kuchera (2006) SLR from terrain-adjusted column Tmax above true elevation (no ad hoc cap).

Output: runs/ifs9/<cycle>/single/{psnow,tpsnow,tkuch}_fFFF.png and run.json["psnow"|"tpsnow"|"tkuch"].
Respects FAST_PAUSED (comma-separated list; e.g. psnow, tpsnow, tkuch, or ifs9).
  terrain_kuchera_psd.py [--cycle 2026122918] [--fields psnow,tpsnow,tkuch] [--out DIR] [--dry-run] [--force]
"""
import os, sys, json, time, argparse
from concurrent.futures import ThreadPoolExecutor
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import terrain_snow as TS
import terrain_temp as TT

ALL_FIELDS = ("psnow", "tpsnow", "tkuch")
STEPS = TS.STEPS            # 0, 3, 6, ..., 144 (49 steps, 48 intervals)
OUT_STEPS = STEPS[1:]       # 3, 6, ..., 144 (48 output steps)
DT_HR = 3.0
DT_DAY = DT_HR / 24.0


def kuchera_ratio(tmax_k):
    """Official Kuchera (2006) / NOAA VLab SLR from column max T (K), matching fast_encode.py exactly."""
    tmax_k = np.asarray(tmax_k, float)
    d = 271.16 - tmax_k
    return np.clip(np.where(tmax_k > 271.16, 12.0 + 2.0 * d, 12.0 + d), 0.0, 30.0)


def compute_psnow(sd, rsn):
    """ECMWF Positive Snow Depth: sum of the positive 3 h snow-depth increments, in inches.
    sd (m WE), rsn (kg/m3), D = sd * 1000 / rsn.
    12-31-26 (Benjamin 9:25 PM PT: positive snow depth "seems too far off from accumulated snowfall and kuchera"):
    was max(0, D(f) - D(0)). On a deep existing pack the old pack keeps settling before and between snowfalls, so
    end-minus-start cancelled much of the new snow (Snoqualmie Pass, ifs9 18Z 12-31: 3.1 in at F+144 vs 16.8 in 10:1
    snowfall and 18.7 in Kuchera; the pack settled 3.3 in before the snow began). Summing only the increases keeps
    each snowfall's depth gain (8.6 in at that point) and never subtracts later settling or melt."""
    sd = np.asarray(sd, float)
    rsn = np.maximum(np.asarray(rsn, float), 50.0)
    D = (sd * 1000.0 / rsn) * 39.3701
    tot = np.zeros(D.shape[1:], float)
    for k in range(1, len(D)):
        tot = tot + np.maximum(D[k] - D[k - 1], 0.0)
        yield tot


def compute_tkuch(tp, t2, d2, sp, Z, T_pl, gh850, dem, I, J):
    """Terrain-Adjusted Kuchera (tkuch_fix65) running total (in) on the fine DEM grid."""
    tp_inc = np.maximum(np.diff(np.asarray(tp, float), axis=0), 0.0) * 1000.0 / 25.4
    T_C = np.asarray(t2, float) - 273.15
    Td_C = np.asarray(d2, float) - 273.15
    RH = np.clip(100.0 * TS.es(Td_C) / TS.es(T_C), 1.0, 100.0)
    dem = np.asarray(dem, float)
    dz = dem - TT.up(Z, I, J)
    P_hpa = TT.up(np.asarray(sp, float) / 100.0, I, J)
    H_pl = TT.heights(T_pl, gh850)
    tot = np.zeros(dem.shape, float)
    for k in range(len(tp_inc)):
        if tp_inc[k].any():
            p = TT.up(tp_inc[k], I, J)
            w = p > 0
            if w.any():
                iw, jw = I[w], J[w]
                t_mid = TT.up(0.5 * (T_C[k + 1] + T_C[k]), iw, jw)
                rh_mid = TT.up(0.5 * (RH[k + 1] + RH[k]), iw, jw)
                t_adj = t_mid - TS.LAPSE * dz[w]
                p_adj = P_hpa[w] * np.exp(-9.81 * dz[w] / (287.05 * (t_mid + 273.15)))
                swe = p[w] * TS.fsnow(TS.wet_bulb_c(t_adj, rh_mid, p_adj))
                tmax_adj = t_adj.copy()
                for lv in range(4):
                    tl = TT.up(0.5 * (T_pl[k + 1, lv] + T_pl[k, lv]), iw, jw)
                    hl = TT.up(0.5 * (H_pl[k + 1, lv] + H_pl[k, lv]), iw, jw)
                    tmax_adj = np.maximum(tmax_adj, np.where(hl > dem[w], tl, -999.0))
                tot[w] += swe * kuchera_ratio(tmax_adj + 273.15)
        yield tot


def compute_tpsnow(tp, t2, d2, sp, Z, LSM, T_pl, gh850, dem, I, J):
    """Terrain-Adjusted Positive Snow Depth (psd_budget_hyb) running depth (in) on the fine DEM grid."""
    tp_inc = np.maximum(np.diff(np.asarray(tp, float), axis=0), 0.0) * 1000.0 / 25.4
    T_C = np.asarray(t2, float) - 273.15
    Td_C = np.asarray(d2, float) - 273.15
    RH = np.clip(100.0 * TS.es(Td_C) / TS.es(T_C), 1.0, 100.0)
    dem = np.asarray(dem, float)
    dz = dem - TT.up(Z, I, J)
    P_hpa = TT.up(np.asarray(sp, float) / 100.0, I, J)
    T_hyb = list(TT.adjust(T_C, T_pl, gh850, Z, LSM, dem, I, J))

    swe = np.zeros(dem.shape, float)
    rho = np.full(dem.shape, 150.0, float)
    for k in range(len(tp_inc)):
        tk = 0.5 * (T_hyb[k + 1] + T_hyb[k])
        dswe = np.zeros(dem.shape, float)
        rain = np.zeros(dem.shape, float)
        if tp_inc[k].any():
            p = TT.up(tp_inc[k], I, J)
            w = p > 0
            if w.any():
                iw, jw = I[w], J[w]
                t_mid = TT.up(0.5 * (T_C[k + 1] + T_C[k]), iw, jw)
                rh_mid = TT.up(0.5 * (RH[k + 1] + RH[k]), iw, jw)
                p_adj = P_hpa[w] * np.exp(-9.81 * dz[w] / (287.05 * (t_mid + 273.15)))
                fs = TS.fsnow(TS.wet_bulb_c(tk[w], rh_mid, p_adj))
                dswe[w] = p[w] * fs
                rain[w] = p[w] * (1.0 - fs)
        rho_new = np.clip(67.9 + 51.3 * np.exp(np.clip(tk / 2.6, -10.0, 3.0)), 50.0, 200.0)
        vol_old = np.where(swe > 1e-6, swe / rho, 0.0)
        vol_new = dswe / rho_new
        swe_new = swe + dswe
        rho = np.where(swe_new > 1e-6, swe_new / np.maximum(vol_old + vol_new, 1e-9), rho_new)
        swe = swe_new
        tau = np.where(tk >= 0.0, 24.0, 48.0)
        rho = np.where(swe > 1e-6, 300.0 - (300.0 - np.minimum(rho, 300.0)) * np.exp(-DT_HR / tau), 150.0)
        melt = (0.1181 * DT_DAY + 0.0125 * rain) * np.maximum(tk, 0.0)
        swe = np.maximum(swe - melt, 0.0)
        yield swe * (1000.0 / np.maximum(rho, 50.0))


def fetch_step(args):
    cyc, s, P, C, need_psd, need_ter, src = args
    d, h = cyc[:8], cyc[8:]
    root = f"/{d}/{h}z/ifs/{{res}}/oper/{d}{h}0000-{s}h-oper-fc"
    sb = root.format(res="0p1") + "-sfc"
    si = TT.index(sb)
    out = {}
    if need_psd:
        out["sd"] = TS.decode(TT.grab(sb, si[("sd", "")]), C)
        out["rsn"] = TS.decode(TT.grab(sb, si[("rsn", "")]), C)
    if need_ter:
        for p in ("tp", "2t", "2d"):
            out[p] = TS.decode(TT.grab(sb, si[(p, "")]), P)
        if s == 0:
            out["sp"] = TS.decode(TT.grab(sb, si[("sp", "")]), P)
            out["z"] = TS.decode(TT.grab(sb, si[("z", "")]), P)
            out["lsm"] = TS.decode(TT.grab(sb, si[("lsm", "")]), P)
        pb = root.format(res="0p1") + "-pl" if src == "0p1" else root.format(res="0p25")
        pi = TT.index(pb)
        dec = TS.decode if src == "0p1" else TT.decode025
        F = [dec(TT.grab(pb, pi[w]), P) for w in TT.WANT]
        out["T"] = np.stack(F[:4])
        out["gh"] = F[4]
    return out


def build(cyc, G, P, C, dem, I, J, fields, workers=8, src=TT.PROFILE):
    need_psd = "psnow" in fields
    need_ter = ("tpsnow" in fields) or ("tkuch" in fields)
    with ThreadPoolExecutor(workers) as ex:
        R = list(ex.map(fetch_step, [(cyc, s, P, C, need_psd, need_ter, src) for s in STEPS]))
    st = lambda p: np.stack([r[p] for r in R])
    out = {}
    if need_psd:
        pngs, ranges = {}, {}
        for s, a in zip(OUT_STEPS, compute_psnow(st("sd"), st("rsn"))):
            if not np.isfinite(a).all() or a.min() < 0 or a.max() > 300:
                raise RuntimeError(f"implausible psnow at F+{s}: {a.min()}..{a.max()}")
            pngs[s], ranges[str(s)] = TS.encode(a)
        ny, nx = C["r1"] - C["r0"] + 1, C["c1"] - C["c0"] + 1
        out["psnow"] = (pngs, dict(v=1, r0=0, c0=0, k=1, ny=ny, nx=nx, ranges=ranges))
    if need_ter:
        tp, t2, d2 = st("tp"), st("2t"), st("2d")
        sp, Z, LSM = R[0]["sp"], R[0]["z"] / 9.80665, R[0]["lsm"]
        T_pl, gh850 = st("T").astype(float) - 273.15, st("gh").astype(float)
        if "tkuch" in fields:
            pngs, ranges, prev = {}, {}, 0.0
            for s, tot in zip(OUT_STEPS, compute_tkuch(tp, t2, d2, sp, Z, T_pl, gh850, dem, I, J)):
                m = float(tot.sum())
                if not np.isfinite(m) or m < prev or tot.max() > 400:
                    raise RuntimeError(f"implausible tkuch at F+{s}: sum={m} max={tot.max()}")
                prev = m
                pngs[s], ranges[str(s)] = TS.encode(tot)
            out["tkuch"] = (pngs, dict(v=1, r0=G["r0"], c0=G["c0"], k=G["k"], ny=dem.shape[0], nx=dem.shape[1], ranges=ranges))
        if "tpsnow" in fields:
            pngs, ranges = {}, {}
            for s, dep in zip(OUT_STEPS, compute_tpsnow(tp, t2, d2, sp, Z, LSM, T_pl, gh850, dem, I, J)):
                if not np.isfinite(dep).all() or dep.min() < 0 or dep.max() > 300:
                    raise RuntimeError(f"implausible tpsnow at F+{s}: {dep.min()}..{dep.max()}")
                pngs[s], ranges[str(s)] = TS.encode(dep)
            out["tpsnow"] = (pngs, dict(v=1, r0=G["r0"], c0=G["c0"], k=G["k"], ny=dem.shape[0], nx=dem.shape[1], ranges=ranges))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cycle")
    ap.add_argument("--fields", default=",".join(ALL_FIELDS))
    ap.add_argument("--out")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--force", action="store_true")
    a = ap.parse_args()

    paused = {x.strip() for x in os.environ.get("FAST_PAUSED", "").split(",") if x.strip()}
    if "ifs9" in paused:
        print("[tkuch_psd] paused via FAST_PAUSED=ifs9", flush=True)
        return
    want = [f.strip() for f in a.fields.split(",") if f.strip() in ALL_FIELDS and f.strip() not in paused]
    if not want:
        print("[tkuch_psd] all fields paused via FAST_PAUSED", flush=True)
        return

    from upload_r2 import client, BUCKET
    s3 = client()
    man = json.loads(s3.get_object(Bucket=BUCKET, Key="manifest.json")["Body"].read())
    dem, G, P, I, J = TT.load_grid()
    crop = (man["models"].get("ifs9") or {}).get("crop")
    if not crop or crop[0] != G["i0"] or crop[2] != G["j0"]:
        print("[tkuch_psd] ifs9 crop changed, skipped", flush=True)
        return
    C = dict(i0=crop[0], j0=crop[2], r0=0, r1=crop[1] - crop[0] - 1, c0=0, c1=crop[3] - crop[2] - 1)
    runs = [a.cycle] if a.cycle else sorted(man.get("runs", {}).get("ifs9") or [], reverse=True)[:1]

    for cyc in runs:
        pre = f"runs/ifs9/{cyc}/"
        run = json.loads(s3.get_object(Bucket=BUCKET, Key=pre + "run.json")["Body"].read())
        if not run.get("complete"):
            print(f"[tkuch_psd] {cyc} not complete yet", flush=True)
            continue
        if [x["f"] for x in run["steps"]] != OUT_STEPS:
            print(f"[tkuch_psd] {cyc} unexpected steps, skipped", flush=True)
            continue
        todo = [f for f in want if a.force or not run.get(f)]
        if not todo:
            print(f"[tkuch_psd] {cyc} already done ({','.join(want)})", flush=True)
            continue
        t0 = time.time()
        built = build(cyc, G, P, C, dem, I, J, todo)
        if a.out:
            os.makedirs(f"{a.out}/single", exist_ok=True)
            for f, (pngs, meta) in built.items():
                for s, b in pngs.items():
                    open(f"{a.out}/single/{f}_f{s:03d}.png", "wb").write(b)
                json.dump(meta, open(f"{a.out}/{f}.json", "w"))
        if not a.dry_run:
            uploads = [(f"{pre}single/{f}_f{s:03d}.png", b) for f, (pngs, _) in built.items() for s, b in pngs.items()]
            with ThreadPoolExecutor(12) as ex:
                list(ex.map(lambda kv: s3.put_object(Bucket=BUCKET, Key=kv[0], Body=kv[1], ContentType="image/png"), uploads))
            for n in range(6):
                o = s3.get_object(Bucket=BUCKET, Key=pre + "run.json")
                cur = json.loads(o["Body"].read())
                for f, (_, meta) in built.items():
                    cur[f] = meta
                try:
                    s3.put_object(Bucket=BUCKET, Key=pre + "run.json", Body=json.dumps(cur, indent=1).encode(),
                                  ContentType="application/json", IfMatch=o["ETag"])
                    break
                except Exception as e:
                    if n == 5 or ("PreconditionFailed" not in str(e) and "412" not in str(e)):
                        raise
                    time.sleep(1)
        tot_mb = sum(len(b) for pngs, _ in built.values() for b in pngs.values()) / 1e6
        summary = ", ".join(f"{f} max={max(m['ranges'][str(s)][1] for s in OUT_STEPS):.0f}in" for f, (_, m) in built.items())
        print(f"[tkuch_psd] {cyc} {'dry run' if a.dry_run else 'published'} ({summary}): {tot_mb:.1f} MB in {time.time() - t0:.0f} s", flush=True)


if __name__ == "__main__":
    main()
