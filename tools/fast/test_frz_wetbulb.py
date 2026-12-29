#!/usr/bin/env python3
"""12-29-26: denser freezing-level profile and pressure-aware wet bulb for the snow level."""
import os, sys, unittest
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fast_encode as FE

class R:
    def __init__(self, d): self.d = d; self.cache = {}
    def f(self, k):
        if k not in self.d: raise KeyError(k)
        return None, None, self.d[k]

class T(unittest.TestCase):
    def test_wet_bulb_matches_metpy(self):   # MetPy 1.7.1 reference values
        self.assertAlmostEqual(float(FE.wet_bulb_c(2.0, 70.0, 1013.25)), 0.110, delta=0.05)
        self.assertAlmostEqual(float(FE.wet_bulb_c(2.0, 70.0, 850.0)), -0.091, delta=0.05)
        self.assertAlmostEqual(float(FE.wet_bulb_c(1.0, 100.0, 800.0)), 1.0, delta=1e-6)
        self.assertTrue(np.isnan(FE.wet_bulb_c(np.nan, 70.0, 850.0)))

    def test_lazy_profile_equals_full(self):
        g = np.random.default_rng(3); sh = (60, 60); L = FE.FRZP_LEVS_HIRES
        z = g.uniform(0, 2500, sh); sp = 101300 * np.exp(-z / 8400)
        Z = [np.full(sh, 8400 * np.log(1013 / p)) for p in L]
        base = g.uniform(-8, 20, sh)
        Ts = [base - 0.0065 * Z[k] + g.normal(0, 2, sh) for k in range(len(L))]
        RH = [g.uniform(10, 100, sh) for _ in L]
        tws = FE.wet_bulb_c(base - 0.0065 * z, g.uniform(10, 100, sh), sp / 100)
        full = [FE.wet_bulb_c(Ts[k], RH[k], float(p)) for k, p in enumerate(L)]
        lazy = FE._tw_profile(z, sp, L, Z, Ts, RH, 0.5, tws > 0.5)
        np.testing.assert_allclose(FE.profile_crossing_ft(z, tws, sp, L, Z, lazy, 0.5), FE.profile_crossing_ft(z, tws, sp, L, Z, full, 0.5))

    def test_warm_nose_at_800mb_seen_on_noaa(self):
        one = lambda v: np.full((2, 2), float(v))
        d = {"t2m": one(272.15), "td2m": one(271.15), "orog": one(1400), "sp": one(84500)}
        for p in FE.FRZP_LEVS_HIRES:
            d[f"Z:{p}"] = one(8400 * np.log(1013 / p)); d[f"T:{p}"] = one(273.15 + (1.5 if p in (825, 800) else -4.0)); d[f"Q:{p}"] = one(0.003)
        for m in ("hrrr", "rrfs", "gfs"): self.assertGreater(FE._frz(R(d), m)[0, 0], 6500, m)
        self.assertLess(FE._frz(R(d), "ifs")[0, 0], 4600)   # ECMWF keeps its 6 open-data levels
        self.assertEqual(len(FE.KU_LEVS_NOAA), 10)

if __name__ == "__main__": unittest.main()
