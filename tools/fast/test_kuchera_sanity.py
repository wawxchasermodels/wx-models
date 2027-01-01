#!/usr/bin/env python3
"""Permanent automated meteorological sanity & regression guard for Kuchera snowfall,
freezing/snow level, FRAM freezing rain, IVT, lapse rate, and pre-accumulation.
Run: python3 test_kuchera_sanity.py [--live]
"""
import json, os, sys, tempfile, unittest, urllib.request
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fast_encode as FE


class _FakeReader:
    def __init__(self, m, tm_k, apcp_mm=10.0, weasd_mm=10.0, asnow_m=0.10, sf_val=0.01,
                 csnow=1.0, crain=0.0, cfrzr=0.0, csnow_ave=None, cfrzr_ave=None,
                 td_k=None, u10=5.0, v10=0.0, sp_pa=101325.0, orog_m=100.0):
        self.m = m; self.c = None; self.s = 3; self.url = "fake"; self.cache = {}
        self._tm = np.array([[tm_k]], float)
        self._td = np.array([[tm_k if td_k is None else td_k]], float)
        self._apcp = np.array([[apcp_mm]], float)
        self._weasd = np.array([[weasd_mm]], float)
        self._asnow = np.array([[asnow_m]], float)
        self._sf = np.array([[sf_val]], float)
        self._csnow = np.array([[csnow]], float)
        self._crain = np.array([[crain]], float)
        self._cfrzr = np.array([[cfrzr]], float)
        self._csnow_ave = None if csnow_ave is None else np.array([[csnow_ave]], float)
        self._cfrzr_ave = None if cfrzr_ave is None else np.array([[cfrzr_ave]], float)
        self._u10 = np.array([[u10]], float)
        self._v10 = np.array([[v10]], float)
        self._sp = np.array([[sp_pa]], float)
        self._orog = np.array([[orog_m]], float)
        class _St:
            def __init__(s2, sf): s2._sf = sf
            def field(s2, what): return None, None, s2._sf
        self.st = _St(self._sf)
    def f(self, name):
        if name == "sp": return None, None, self._sp
        if name == "orog": return None, None, self._orog
        if name == "td2m": return None, None, self._td
        if name == "u10": return None, None, self._u10
        if name == "v10": return None, None, self._v10
        return None, None, self._tm
    def acc0(self, name):
        if name.startswith("APCP"): return None, None, self._apcp
        if name.startswith("WEASD"): return None, None, self._weasd
        if name.startswith("ASNOW"): return None, None, self._asnow
        raise KeyError(name)
    def ave(self, name):
        if name.startswith("CSNOW") and self._csnow_ave is not None: return None, None, self._csnow_ave
        if name.startswith("CFRZR") and self._cfrzr_ave is not None: return None, None, self._cfrzr_ave
        raise KeyError(name)
    def _idx(self, pat, url, mode=None):
        if "CRAIN" in pat: return None, None, self._crain
        if "CFRZR" in pat: return None, None, self._cfrzr
        return None, None, self._csnow


class TestKucheraAndPhysicsSanity(unittest.TestCase):
    def setUp(self):
        self._orig_prev = FE._prev_step
        FE._prev_step = lambda m, c, s: 0
    def tearDown(self):
        FE._prev_step = self._orig_prev

    def test_no_heavy_imports_on_load(self):
        for mod in ("matplotlib", "cartopy", "scipy"):
            self.assertNotIn(mod, sys.modules, f"fast_encode must not eagerly import {mod}")

    def test_official_kuchera_warm_and_cold_branches_and_cap(self):
        cases = [
            (39.5, 0.0),
            (37.0, 2.5),
            (35.0, 4.7),
            (28.0, 12.0),
            (20.0, 16.7),
            (-20.0, 30.0),
            (-60.0, 30.0),   # ensemble + deterministic BOTH capped at 30:1
        ]
        for tf, exp in cases:
            tk = (tf - 32.0) * 5.0 / 9.0 + 273.15
            self.assertAlmostEqual(float(FE.kuchera_ratio(tk)), exp, delta=0.4)
            R = _FakeReader("ifs", tk, sf_val=0.0254)
            self.assertAlmostEqual(float(FE._kinc(R, "ifs")[0, 0]), exp, delta=0.4)

    def test_rain_mix_zero_snow_rejected_hrrr_and_rrfs(self):
        tk_35 = (35.0 - 32.0) * 5.0 / 9.0 + 273.15
        self.assertEqual(float(FE._kinc(_FakeReader("hrrr", tk_35, apcp_mm=25.4, weasd_mm=0.0, csnow=1.0), "hrrr")[0, 0]), 0.0)
        self.assertEqual(float(FE._kinc(_FakeReader("rrfs", tk_35, apcp_mm=25.4, asnow_m=0.0, csnow=1.0), "rrfs")[0, 0]), 0.0)
        self.assertEqual(float(FE._kinc(_FakeReader("rrfsna", tk_35, apcp_mm=25.4, asnow_m=0.0, csnow=1.0), "rrfsna")[0, 0]), 0.0)

    def test_rrfs_pure_snow_vs_mixed_rain_gate(self):
        tk_28 = (28.0 - 32.0) * 5.0 / 9.0 + 273.15
        # Pure snow (CRAIN=0, 1 in liquid -> 5 in ASNOW): full 1 in SWE -> ~12.2 in Kuchera
        for m in ("rrfs", "rrfsna"):
            R = _FakeReader(m, tk_28, apcp_mm=25.4, asnow_m=5 * 0.0254, csnow=1.0, crain=0.0)
            self.assertAlmostEqual(float(FE._kinc(R, m)[0, 0]), 12.2, delta=0.4)
        # Mixed rain-dominated hour (CRAIN=1, 0.30 in rain + 0.04 in slush ASNOW): capped at das/4 = 0.01 in SWE
        R_mix = _FakeReader("rrfs", tk_28, apcp_mm=0.30 * 25.4, asnow_m=0.04 * 0.0254, csnow=0.0, crain=1.0)
        out_mix = float(FE._kinc(R_mix, "rrfs")[0, 0])
        self.assertLess(out_mix, 0.20, f"Mixed rain hour contaminated RRFS Kuchera: {out_mix:.2f}")

    def test_gfs_interval_averaged_csnow_and_asnow(self):
        tk_28 = (28.0 - 32.0) * 5.0 / 9.0 + 273.15
        # Instantaneous CSNOW=0 at end of 3h bucket, but 3h ave CSNOW=0.80 -> must get 80% of snow!
        R = _FakeReader("gfs", tk_28, apcp_mm=25.4, csnow=0.0, csnow_ave=0.80)
        self.assertAlmostEqual(float(FE._kinc(R, "gfs")[0, 0]), 0.80 * 12.2, delta=0.4)
        self.assertAlmostEqual(float(FE._gsnow_inc(R, "gfs")[0, 0]), 8.0, delta=0.1)

    def test_aifs_mm_scaling(self):
        tk_28 = (28.0 - 32.0) * 5.0 / 9.0 + 273.15
        self.assertAlmostEqual(float(FE._kinc(_FakeReader("aifs", tk_28, sf_val=25.4), "aifs")[0, 0]), 12.2, delta=0.4)

    def test_underground_pressure_levels_ignored_and_1000_600_included(self):
        class _PassReader(_FakeReader):
            def f(self, name):
                if name == "sp": return None, None, np.array([[84000.0]])
                if name == "t2m": return None, None, np.array([[268.7]])
                if name == "T:925": return None, None, np.array([[275.9]])
                if name == "T:850": return None, None, np.array([[273.5]])
                return None, None, np.array([[260.0]])
        r_pass = _PassReader("hrrr", 268.7, weasd_mm=25.4)
        out = float(FE._kinc(r_pass, "hrrr")[0, 0])
        self.assertGreater(out, 13.0)
        self.assertLess(out, 16.0)

        # Elevated warm nose at 600 mb (above ground) must be detected by _tmax_col
        class _Warm600(_FakeReader):
            def f(self, name):
                if name == "sp": return None, None, np.array([[101000.0]])
                if name == "T:600": return None, None, np.array([[275.16]])   # +2 C -> 4:1
                return None, None, np.array([[268.16]])
        self.assertAlmostEqual(float(FE._tmax_col(_Warm600("ifs", 268.16), "ifs")[0, 0]), 275.16, places=2)

    def test_profile_crossing_terrain_and_warm_nose_inversion(self):
        # Columbia Basin / Cascade cold pool: z_sfc=900 m (sp=900 hPa), t2m=-2 C, underground 1000 mb=-5 C,
        # warm nose at 850 mb (1450 m) = +3 C, 700 mb (3000 m) = -4 C.
        # Highest 0 C crossing MUST be between 850 and 700 mb (~2114 m = 6936 ft), NOT 0 ft!
        levs = (1000, 925, 850, 700, 600, 500)
        Z = [np.array([[100.0]]), np.array([[750.0]]), np.array([[1450.0]]), np.array([[3000.0]]), np.array([[4200.0]]), np.array([[5500.0]])]
        T = [np.array([[-5.0]]),  np.array([[-3.0]]),  np.array([[+3.0]]),   np.array([[-4.0]]),   np.array([[-11.0]]),  np.array([[-20.0]])]
        frz = float(FE.profile_crossing_ft(np.array([[900.0]]), np.array([[-2.0]]), np.array([[90000.0]]), levs, Z, T, thresh=0.0)[0, 0])
        self.assertAlmostEqual(frz, (1450.0 + (3.0 / 7.0) * 1550.0) * 3.28084, delta=20.0)

        # Wet-bulb snow level must be <= freezing level and much lower in dry air
        tw_dry = float(FE.stull_wet_bulb_c(2.0, 50.0))
        tw_wet = float(FE.stull_wet_bulb_c(2.0, 95.0))
        self.assertLess(tw_dry, -1.0)
        self.assertGreater(tw_wet, 1.0)
        self.assertLess(tw_dry, tw_wet)

    def test_fram_freezing_rain_accretion(self):
        # Official Sanders & Barjenbruch (2016) Eqs. 2-7 spot checks:
        # Eq. (5) Tw > -0.35 C: Tw=-0.1 C, P=0.15 in/hr, V=5 kt -> ILR ~ 0.45
        ilr_marg = float(FE.fram_ilr(-0.1, 0.15, 5.0))
        self.assertAlmostEqual(ilr_marg, 0.452, delta=0.01)
        # Eq. (7) Tw <= -0.35 C, V <= 12 kt: Tw=-1.0 C, P=0.10 in/hr, V=10 kt -> ILR ~ 0.562
        ilr_mod = float(FE.fram_ilr(-1.0, 0.10, 10.0))
        self.assertAlmostEqual(ilr_mod, 0.562, delta=0.01)
        # Eq. (6) Tw <= -0.35 C, V > 12 kt: Tw=-2.0 C, P=0.10 in/hr, V=20 kt -> ILR ~ 0.720
        ilr_wind = float(FE.fram_ilr(-2.0, 0.10, 20.0))
        self.assertAlmostEqual(ilr_wind, 0.720, delta=0.01)
        # Cold light freezing drizzle (Tw=-4 C, P=0.01 in/hr, V=20 kt) -> capped at 1.09
        ilr_cold = float(FE.fram_ilr(-4.0, 0.01, 20.0))
        self.assertGreater(ilr_cold, 0.95)
        self.assertLessEqual(ilr_cold, 1.09)
        # Tw < -7 C clamped to -7 C
        self.assertAlmostEqual(float(FE.fram_ilr(-12.0, 0.05, 8.0)), float(FE.fram_ilr(-7.0, 0.05, 8.0)), places=6)
        # Warm (Tw > 1 C) -> 0
        self.assertEqual(float(FE.fram_ilr(1.2, 0.10, 10.0)), 0.0)

    def test_ivt_terrain_boundary_exact_dp(self):
        # sp = 855 hPa -> 925-850 slab has only 5 hPa above ground (not 37.5 hPa!)
        class _IvtReader:
            def __init__(self, sp): self._sp = np.array([[sp]], float); self.cache = {}
            def f(self, name):
                if name == "sp": return None, None, self._sp
                if name.startswith("Q:"): return None, None, np.array([[0.005]])
                if name.startswith("U:"): return None, None, np.array([[10.0]])
                if name.startswith("V:"): return None, None, np.array([[0.0]])
                raise KeyError(name)
        iu, iv = FE._ivt(_IvtReader(85500.0), "gfs")
        # Exact integral of q*u = 0.05 from 855 hPa to 300 hPa = 0.05 * 55500 / 9.80665 = 282.97 kg/m/s
        self.assertAlmostEqual(float(iu[0, 0]), 0.05 * 55500.0 / 9.80665, delta=1.0)
        self.assertAlmostEqual(float(iv[0, 0]), 0.0, delta=1e-6)

    def test_pre_accumulate_kuch_fzra_and_gfs_asnow(self):
        from PIL import Image
        with tempfile.TemporaryDirectory() as td:
            os.makedirs(f"{td}/single", exist_ok=True)
            ordered = []; meta = {}
            for f, kv in ((3, 1.5), (6, 2.5), (9, 1.0)):
                arr = np.full((4, 4), kv, float)
                lo_, hi_ = FE.rng(arr)
                a8 = FE.q8(np.sqrt(np.clip((arr - lo_) / (hi_ - lo_), 0, 1)), 0, 1)
                Image.fromarray(a8, "L").save(f"{td}/single/kinc_f{f:03d}.png")
                Image.fromarray(a8, "L").save(f"{td}/single/gsnow_inc_f{f:03d}.png")
                s_ = dict(f=f, ranges={"kinc": [lo_, hi_, 2], "gsnow_inc": [lo_, hi_, 2]})
                ordered.append(s_); meta[f] = s_
            FE._accumulate_run_fields("gfs", td, ordered, meta, P=None)
            self.assertIn("kuch", ordered[-1]["ranges"])
            self.assertIn("asnow", ordered[-1]["ranges"])
            tot = FE._decode_field_png(td, ordered[-1], "kuch")
            self.assertAlmostEqual(float(tot[0, 0]), 5.0, delta=0.1)


def verify_live():
    h = {"User-Agent": "Mozilla/5.0"}
    if os.environ.get("CF_ACCESS_CLIENT_ID") and os.environ.get("CF_ACCESS_CLIENT_SECRET"):
        h["CF-Access-Client-Id"] = os.environ["CF_ACCESS_CLIENT_ID"]
        h["CF-Access-Client-Secret"] = os.environ["CF_ACCESS_CLIENT_SECRET"]
    def get_json(path):
        return json.loads(urllib.request.urlopen(urllib.request.Request("https://wx-forecast-maps.pages.dev/d/" + path, headers=h), timeout=20).read().decode())

    man = get_json("manifest.json")
    print("=== LIVE MANIFEST VERIFICATION ===")
    failures = []
    for m in ("hrrr", "rrfs", "gfs", "ifs", "aifs"):
        rs = man.get("runs", {}).get(m, [])
        if not rs: continue
        cyc = rs[-1]
        rj = get_json(f"runs/{m}/{cyc}/run.json")
        steps = rj.get("steps", [])
        if not steps:
            failures.append(f"{m} {cyc}: 0 steps"); continue
        # Check Kuchera bounds and freezing-level sanity on latest run
        for st in steps[:16]:
            rg = st.get("ranges", {})
            if "kinc" in rg and rg["kinc"][1] > 40:
                failures.append(f"{m} {cyc} f{st['f']}: kinc max {rg['kinc'][1]} > 40 in")
            if "frz" in rg and (rg["frz"][0] < 0 or rg["frz"][1] > 25000):
                failures.append(f"{m} {cyc} f{st['f']}: frz out of bounds {rg['frz']}")
            if "snwlvl" in rg and (rg["snwlvl"][0] < 0 or rg["snwlvl"][1] > 25000):
                failures.append(f"{m} {cyc} f{st['f']}: snwlvl out of bounds {rg['snwlvl']}")
        print(f"  {m:7s} {cyc}: {len(steps)} steps OK")
    # Check latest EPS run has no missing asnow steps
    eps_rs = man.get("runs", {}).get("eps", [])
    if eps_rs:
        cyc = eps_rs[-1]
        rj = get_json(f"runs/eps/{cyc}/run.json")
        miss = [s["f"] for s in rj["steps"] if "asnow" not in s.get("ranges", {})]
        print(f"  eps     {cyc}: {len(rj['steps'])} steps, missing_asnow={miss}")
        if miss: failures.append(f"eps {cyc}: missing asnow at {miss}")
    if failures:
        print("LIVE FAILURES:", failures); sys.exit(1)
    print("ALL LIVE METEOROLOGICAL CHECKS PASSED!")


if __name__ == "__main__":
    if "--live" in sys.argv:
        sys.argv.remove("--live")
        res = unittest.main(exit=False)
        if not res.result.wasSuccessful(): sys.exit(1)
        verify_live()
    else:
        unittest.main()
