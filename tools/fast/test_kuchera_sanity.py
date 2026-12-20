#!/usr/bin/env python3
"""Permanent automated meteorological sanity & regression guard for Kuchera snowfall and EPS snow.
Run: python3 test_kuchera_sanity.py [--live]
"""
import sys, os, json, unittest, urllib.request
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fast_encode as FE

class _FakeReader:
    def __init__(self, m, tm_k, apcp_mm=10.0, weasd_mm=10.0, asnow_m=0.10, sf_val=0.01, csnow=1.0):
        self.m = m; self.c = None; self.s = 1; self.url = "fake"; self.cache = {}
        self._tm = np.array([[tm_k]], float)
        self._apcp = np.array([[apcp_mm]], float)
        self._weasd = np.array([[weasd_mm]], float)
        self._asnow = np.array([[asnow_m]], float)
        self._sf = np.array([[sf_val]], float)
        self._csnow = np.array([[csnow]], float)
        class _St:
            def __init__(s2, sf): s2._sf = sf
            def field(s2, what): return None, None, s2._sf
        self.st = _St(self._sf)
    def f(self, name):
        return None, None, self._tm
    def acc0(self, name):
        if name.startswith("APCP"): return None, None, self._apcp
        if name.startswith("WEASD"): return None, None, self._weasd
        if name.startswith("ASNOW"): return None, None, self._asnow
        raise KeyError(name)
    def _idx(self, pat, url):
        return None, None, self._csnow

class TestKucheraSanity(unittest.TestCase):
    def setUp(self):
        self._orig_prev = FE._prev_step
        FE._prev_step = lambda m, c, s: 0
    def tearDown(self):
        FE._prev_step = self._orig_prev

    def test_official_kuchera_warm_and_cold_branches(self):
        # 1 inch of snow water (sf = 0.0254 m for ifs)
        cases = [
            # (Tmax_F, expected_ratio_approx)
            (39.5, 0.0),    # warm cutoff: 277.32 K -> 12 + 2*(271.16 - 277.32) <= 0
            (37.0, 2.5),    # 275.93 K -> 12 + 2*(-4.77) = 2.46:1 (NOT 7.2:1!)
            (35.0, 4.7),    # 274.82 K -> 12 + 2*(-3.66) = 4.68:1 (NOT 8.3:1!)
            (28.0, 12.0),   # 270.93 K -> ~12.2:1
            (20.0, 16.7),   # 266.48 K -> 12 + 4.68 = 16.68:1 (1x slope on cold side, NOT 21.4:1!)
            (-20.0, 30.0),  # capped at 30:1
        ]
        for tf, exp in cases:
            tk = (tf - 32.0) * 5.0 / 9.0 + 273.15
            R = _FakeReader("ifs", tk, sf_val=0.0254)
            out = float(FE._kinc(R, "ifs")[0, 0])
            self.assertAlmostEqual(out, exp, delta=0.4, msg=f"IFS Kuchera ratio wrong at {tf}F: got {out:.2f}, expected ~{exp}")

    def test_rain_mix_zero_snow_rejected_hrrr_and_rrfs(self):
        # APCP = 25.4 mm (1 in) + CSNOW = 1.0, but WEASD=0 (HRRR) / ASNOW=0 (RRFS) -> MUST give 0 Kuchera!
        tk_35 = (35.0 - 32.0) * 5.0 / 9.0 + 273.15
        r_hrrr = _FakeReader("hrrr", tk_35, apcp_mm=25.4, weasd_mm=0.0, csnow=1.0)
        self.assertEqual(float(FE._kinc(r_hrrr, "hrrr")[0, 0]), 0.0)
        r_rrfs = _FakeReader("rrfs", tk_35, apcp_mm=25.4, asnow_m=0.0, csnow=1.0)
        self.assertEqual(float(FE._kinc(r_rrfs, "rrfs")[0, 0]), 0.0)
        r_rrfsna = _FakeReader("rrfsna", tk_35, apcp_mm=25.4, asnow_m=0.0, csnow=1.0)
        self.assertEqual(float(FE._kinc(r_rrfsna, "rrfsna")[0, 0]), 0.0)

    def test_rrfs_wet_lowland_snow_not_capped_at_asnow_over_10(self):
        # 12-20 WBWP-221: RRFS ASNOW is a variable-ratio snowfall depth. Near-freezing lowland snow at ~5:1 (1.0 in liquid -> 5 in
        # ASNOW) must use the full 1.0 in of precip as snow water, NOT ASNOW/10 = 0.5 in. At 28 F the ratio is ~12.2, so ~12.2 in.
        tk_28 = (28.0 - 32.0) * 5.0 / 9.0 + 273.15
        for m in ("rrfs", "rrfsna"):
            R = _FakeReader(m, tk_28, apcp_mm=25.4, asnow_m=5 * 0.0254, csnow=1.0)
            out = float(FE._kinc(R, m)[0, 0])
            self.assertAlmostEqual(out, 12.2, delta=0.4, msg=f"{m} wet-snow Kuchera capped by ASNOW/10: got {out:.2f}, expected ~12.2")
        # ...but hours where the model's ASNOW does not grow stay 0 (rain), even with precip.
        R = _FakeReader("rrfs", tk_28, apcp_mm=25.4, asnow_m=0.0, csnow=0.0)
        self.assertEqual(float(FE._kinc(R, "rrfs")[0, 0]), 0.0)

    def test_aifs_mm_scaling(self):
        # AIFS sf is kg/m2 (mm), 25.4 mm = 1 in SWE; at 28F (~12.2:1) should give ~12.2 in (NOT 12200 in!)
        tk_28 = (28.0 - 32.0) * 5.0 / 9.0 + 273.15
        r_aifs = _FakeReader("aifs", tk_28, sf_val=25.4)
        out = float(FE._kinc(r_aifs, "aifs")[0, 0])
        self.assertAlmostEqual(out, 12.2, delta=0.4)

    def test_underground_pressure_levels_ignored(self):
        # Mountain pass (sp = 840 mb, ~5000 ft): 2m T = 24 F (268.7 K), underground T925 = 37 F (275.9 K).
        # _tmax_col MUST ignore T925 and T850 below surface pressure, giving cold powder ratio ~14.4:1, NOT ~2.5:1!
        class _PassReader(_FakeReader):
            def f(self, name):
                if name == "sp": return None, None, np.array([[84000.0]])
                if name == "t2m": return None, None, np.array([[268.7]])
                if name == "T:925": return None, None, np.array([[275.9]])
                if name == "T:850": return None, None, np.array([[273.5]])
                return None, None, np.array([[260.0]])
        r_pass = _PassReader("hrrr", 268.7, weasd_mm=25.4)
        out = float(FE._kinc(r_pass, "hrrr")[0, 0])
        self.assertGreater(out, 13.0, f"Mountain pass Kuchera contaminated by underground 925/850 mb T: got {out:.2f}")
        self.assertLess(out, 16.0)

def verify_live():
    cf_id = os.environ["CF_ACCESS_CLIENT_ID"]
    cf_sec = os.environ["CF_ACCESS_CLIENT_SECRET"]
    h = {"User-Agent": "Mozilla/5.0", "CF-Access-Client-Id": cf_id, "CF-Access-Client-Secret": cf_sec}
    def get_json(path):
        return json.loads(urllib.request.urlopen(urllib.request.Request("https://wx-forecast-maps.pages.dev" + path, headers=h), timeout=20).read().decode())

    checks = [
        ("ifs", "2026121912", 48),
        ("ifs9", "2026121912", 48),
        ("aifs", "2026121912", 48),
        ("aifs", "2026121918", 48),
        ("gfs", "2026121912", 48),
        ("gfs", "2026121918", 48),
        ("rrfs", "2026121918", 48),
        ("rrfsna", "2026121918", 48),
        ("hrrr", "2026121918", 48),
    ]
    print("=== LIVE SITE VERIFICATION (F+48) ===")
    failures = []
    for m, cyc, tf in checks:
        rj = get_json(f"/d/runs/{m}/{cyc}/run.json")
        # fetch pts_f directly using run["pts_file"] (with cache buster!)
        idx = {p["n"]: i for i, p in enumerate(rj["points"])}
        # Also verify cache-buster is present
        cb = "?v=" in str(rj.get("file", ""))
        # Sum kinc across pts_f with cache buster at Seattle & Olympia
        sea_i = idx["Seattle"]; oly_i = idx["Olympia"]
        k_sea = k_oly = 0.0
        as_sea = as_oly = None
        for st in rj["steps"]:
            if st["f"] > tf: break
            pf = rj["pts_file"].format(f=st["f"])
            d = get_json(f"/d/runs/{m}/{cyc}/{pf}")
            if "kinc" in d and d["kinc"]:
                k_sea += float(d["kinc"][sea_i] or 0)
                k_oly += float(d["kinc"][oly_i] or 0)
            if "asnow" in d and d["asnow"]:
                as_sea = d["asnow"][sea_i]
                as_oly = d["asnow"][oly_i]
        print(f"  {m:7s} {cyc} (cb={cb}): Seattle kuch={k_sea:5.2f}\" (asnow={as_sea}) | Olympia kuch={k_oly:5.2f}\" (asnow={as_oly})")
        if not cb:
            failures.append(f"{m} {cyc}: missing cache-buster in run.json")
        if as_sea and as_sea > 0.5 and k_sea > as_sea * 1.5:
            failures.append(f"{m} {cyc}: Seattle kuch {k_sea:.2f} > 1.5x asnow {as_sea}")
        if as_oly and as_oly > 0.5 and k_oly > as_oly * 1.5:
            failures.append(f"{m} {cyc}: Olympia kuch {k_oly:.2f} > 1.5x asnow {as_oly}")

    # Check EPS 2026121912 & 2026121906 have ZERO missing asnow steps
    for cyc in ("2026121912", "2026121906"):
        rj = get_json(f"/d/runs/eps/{cyc}/run.json")
        miss = [s["f"] for s in rj["steps"] if "asnow" not in s.get("ranges", {}) or "asnow90" not in s.get("ranges", {})]
        print(f"  eps     {cyc}: {len(rj['steps'])} steps, missing_asnow={miss}")
        if miss:
            failures.append(f"eps {cyc}: missing asnow at {miss}")

    if failures:
        print("LIVE FAILURES:", failures)
        sys.exit(1)
    print("ALL LIVE METEOROLOGICAL CHECKS PASSED!")

if __name__ == "__main__":
    if "--live" in sys.argv:
        sys.argv.remove("--live")
        res = unittest.main(exit=False)
        if not res.result.wasSuccessful():
            sys.exit(1)
        verify_live()
    else:
        unittest.main()
