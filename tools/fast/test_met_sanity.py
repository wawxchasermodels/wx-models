#!/usr/bin/env python3
"""Site-wide automated meteorological accuracy & physical-sanity guard across all models.
Run:
  python3 test_met_sanity.py           # unit tests only (offline)
  python3 test_met_sanity.py --live    # unit tests + live R2 wx-models-data audit
"""
import os, sys, json, math, unittest, urllib.request
from concurrent.futures import ThreadPoolExecutor

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fast_encode as FE

BASE = "https://wx-forecast-maps.pages.dev/d/"

def _get_json(path):
    h = {"User-Agent": "Mozilla/5.0"}
    if os.environ.get("CF_ACCESS_CLIENT_ID") and os.environ.get("CF_ACCESS_CLIENT_SECRET"):
        h["CF-Access-Client-Id"] = os.environ["CF_ACCESS_CLIENT_ID"]
        h["CF-Access-Client-Secret"] = os.environ["CF_ACCESS_CLIENT_SECRET"]
    req = urllib.request.Request(BASE + path, headers=h)
    with urllib.request.urlopen(req, timeout=25) as r:
        return json.loads(r.read().decode())

class TestMetUnitsAndFormulas(unittest.TestCase):
    def test_wind_unit_conversions(self):
        # Verify u10/v10 stored in kt (1.94384) and gust in mph (2.23694)
        self.assertEqual(FE.FIELDS["u10"][1], "kt")
        self.assertEqual(FE.FIELDS["v10"][1], "kt")
        self.assertEqual(FE.FIELDS["gust"][1], "mph")
        self.assertEqual(FE.FIELDS["t2m"][1], "F")
        self.assertEqual(FE.FIELDS["d2m"][1], "F")
        self.assertEqual(FE.FIELDS["mslp"][1], "mb")
        self.assertEqual(FE.FIELDS["frz"][1], "ft")
        self.assertEqual(FE.FIELDS["pw"][1], "in")
        self.assertEqual(FE.FIELDS["kinc"][1], "in")
        self.assertEqual(FE.FIELDS["fzinc"][1], "in")

    def test_ens_extra_scales(self):
        # IFS ENS tp (m -> in = 39.3701), sf (m -> 10:1 in = 393.701), 10fg (m/s -> mph = 2.23694), msl (Pa -> mb = 0.01)
        self.assertAlmostEqual(FE.ENS_EXTRA["tp"][3], 39.3701, places=3)
        self.assertAlmostEqual(FE.ENS_EXTRA["sf"][3], 393.701, places=2)
        self.assertAlmostEqual(FE.ENS_EXTRA["10fg"][3], 2.23694, places=4)
        self.assertAlmostEqual(FE.ENS_EXTRA["msl"][3], 0.01, places=4)

def verify_live():
    man = _get_json("manifest.json")
    newest = {m: rs[-1] for m, rs in man.get("runs", {}).items() if rs}
    failures = []
    warnings = []

    # 1. Manifest wspd unit multiplier audit
    for m, md in man.get("models", {}).items():
        for pid, P in md.get("products", {}).items():
            if P.get("fill") == "wspd":
                if pid in ("w250", "w300", "w500", "w850", "ivt") and P.get("spd_mult") != 1.0:
                    failures.append(f"manifest {m}/{pid}: expected spd_mult=1.0, got {P.get('spd_mult')}")

    # 2. Per-model live data checks on newest run
    BOUNDS = {
        "t2m": (-110, 140), "d2m": (-120, 100), "mslp": (870, 1085), "gust": (0, 260),
        "t850": (-55, 45), "t700": (-75, 35), "t500": (-80, 15), "t300": (-95, 0),
        "pw": (0, 5), "tcc": (0, 101), "vis": (0, 15), "frz": (0, 25000),
        "mucape": (0, 10000), "sbcape": (0, 10000), "p32": (0, 101), "pcape": (0, 101),
        "lowp": (0, 101), "tstm": (0, 101), "dsnod": (-65, 65), "swh": (-1, 100),
    }

    for m, cyc in newest.items():
        rj = _get_json(f"runs/{m}/{cyc}/run.json")
        steps = rj.get("steps", [])
        if not steps:
            failures.append(f"{m} {cyc}: 0 steps in run.json")
            continue

        # Range bounds + NaN check
        fc = {}
        for st in steps:
            for fn, rg in st.get("ranges", {}).items():
                fc[fn] = fc.get(fn, 0) + 1
                if rg[0] is None or rg[1] is None or math.isnan(rg[0]) or math.isnan(rg[1]):
                    failures.append(f"{m} {cyc} f{st['f']} {fn}: NaN/None range {rg}")
                if fn in BOUNDS:
                    lo_b, hi_b = BOUNDS[fn]
                    if rg[0] < lo_b or rg[1] > hi_b:
                        failures.append(f"{m} {cyc} f{st['f']} {fn}: out of bounds {rg} vs [{lo_b}, {hi_b}]")
            # Ensemble p90 >= mean check
            rg = st.get("ranges", {})
            for base, p90 in (("asnow", "asnow90"), ("apcp", "apcp90"), ("gust", "gust90")):
                if base in rg and p90 in rg and rg[p90][1] < rg[base][1] - 0.5:
                    failures.append(f"{m} {cyc} f{st['f']}: {p90} max {rg[p90][1]} < {base} max {rg[base][1]}")

        # Ensemble completeness check (flag dropped fields on EPS/AENS)
        if m in ("eps", "aens"):
            for req in ("asnow", "asnow90", "apcp", "apcp90"):
                if req in fc and fc[req] < len(steps):
                    warnings.append(f"{m} {cyc}: {req} missing on {len(steps) - fc[req]}/{len(steps)} steps")

        # Point-level physical sanity on steps <= 48h
        pts = rj.get("points", [])
        if not rj.get("pts_file") or not pts:
            continue
        pidx = {p["n"]: i for i, p in enumerate(pts)}
        fs = [st["f"] for st in steps if st["f"] <= 48]
        if not fs:
            continue
        with ThreadPoolExecutor(8) as ex:
            pts_d = dict(ex.map(lambda f: (f, _get_json(f"runs/{m}/{cyc}/" + rj["pts_file"].format(f=f))), fs))

        prev_apcp = None
        k_sum = {n: 0.0 for n in ("Seattle", "Olympia", "Snoqualmie", "Stevens", "White", "Mt. Baker Ski Area") if n in pidx}
        for f in fs:
            d = pts_d[f]
            t2m, d2m = d.get("t2m"), d.get("d2m")
            tol_td = 3.0 if m == "aifs" else 1.5
            if t2m and d2m:
                for i in range(len(pts)):
                    if t2m[i] is not None and d2m[i] is not None and d2m[i] > t2m[i] + tol_td:
                        failures.append(f"{m} {cyc} f{f} {pts[i]['n']}: d2m={d2m[i]} > t2m={t2m[i]}")
            gust, u10, v10 = d.get("gust"), d.get("u10"), d.get("v10")
            if gust and u10 and v10:
                for i in range(len(pts)):
                    if gust[i] is not None and u10[i] is not None and v10[i] is not None:
                        w_mph = math.hypot(u10[i], v10[i]) * 1.15078
                        if w_mph > gust[i] + 4.0:
                            failures.append(f"{m} {cyc} f{f} {pts[i]['n']}: sustained {w_mph:.1f} mph > gust {gust[i]} mph")
            apcp, fzinc = d.get("apcp"), d.get("fzinc")
            if apcp and fzinc and prev_apcp is not None:
                for i in range(len(pts)):
                    if apcp[i] is not None and prev_apcp[i] is not None and fzinc[i] is not None:
                        da = max(0.0, apcp[i] - prev_apcp[i])
                        if fzinc[i] > da + 0.05:
                            failures.append(f"{m} {cyc} f{f} {pts[i]['n']}: fzinc={fzinc[i]} > dapcp={da:.3f}")
            if apcp: prev_apcp = apcp
            kinc = d.get("kinc")
            if kinc:
                for n in k_sum:
                    v = kinc[pidx[n]]
                    if v is not None: k_sum[n] += v

        # Check mountain pass Kuchera vs ASNOW (catches underground 925/850mb Tmax bug!)
        dl = pts_d[fs[-1]]
        if "kinc" in dl and "asnow" in dl and dl["asnow"]:
            for n in ("Snoqualmie", "Stevens", "White", "Mt. Baker Ski Area"):
                if n not in k_sum: continue
                i = pidx[n]
                as_ = dl["asnow"][i]
                t2 = dl.get("t2m", [None]*len(pts))[i]
                if as_ and as_ >= 5.0 and t2 is not None and t2 <= 28.0 and k_sum[n] < 0.75 * as_:
                    warnings.append(f"{m} {cyc} {n}: cold-pass kuch={k_sum[n]:.1f}\" < 0.75*asnow={as_:.1f}\" (t2m={t2:.1f}F -> underground Tmax bug)")

    print("=== LIVE METEOROLOGICAL SANITY REPORT ===")
    print(f"Checked {len(newest)} models: {list(newest.keys())}")
    if warnings:
        print(f"WARNINGS ({len(warnings)}):")
        for w in warnings: print("  [WARN]", w)
    if failures:
        print(f"FAILURES ({len(failures)}):")
        for f in failures: print("  [FAIL]", f)
        sys.exit(1)
    print("NO HARD FAILURES! (Warnings above require follow-up/re-encode.)")

if __name__ == "__main__":
    if "--live" in sys.argv:
        sys.argv.remove("--live")
        res = unittest.main(exit=False)
        if not res.result.wasSuccessful():
            sys.exit(1)
        verify_live()
    else:
        unittest.main()
