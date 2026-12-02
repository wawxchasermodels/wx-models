#!/usr/bin/env python3
"""12-01 (t3514u): unit tests for the experimental ECMWF swell period / height (fast_encode.swell_calc). Pure numpy, no network."""
import os, sys, numpy as np
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE); sys.path.insert(0, os.path.join(HERE, "..", "forecast"))
import fast_encode as FE

def one(swh, mwd, pp, bands, u=0.0, v=0.0):
    f = lambda x: np.array([[x]], float)
    T, H = FE.swell_calc(f(swh), f(mwd), f(pp), [f(b) for b in bands], f(u), f(v)); return float(T[0, 0]), float(H[0, 0])

Z = [0, 0, 0, 0, 0, 0]
# 1. clean groundswell: the peak (12.5 s) is >= 10 s -> period is the peak; height = sqrt(sum band^2)
T, H = one(3.0, 280, 12.5, [0.5, 2.5, 1.0, 0, 0, 0], 3.0, 0.0); assert T == 12.5 and abs(H - np.sqrt(0.25 + 6.25 + 1.0)) < 1e-9, (T, H)
# 2. wind sea owns the peak (8 s, strong wind from the west) but 10 s+ bands hold >= 15 % of the energy: strongest band centre (13 s)
T, H = one(3.0, 270, 8.0, [0.4, 1.4, 0.3, 0, 0, 0], 15.0, 0.0); assert T == 13.0, T
# 3. peak 9 s, little long energy, wave-age test passes (light wind, aligned): c_p = 14 m/s > 1.2 * 5 -> swell, keep the peak
T, H = one(2.0, 270, 9.0, [0.05, 0, 0, 0, 0, 0], 5.0, 0.0); assert T == 9.0, T   # wind from 270 (u>0 blows toward the east = from the west)
# 4. young wind sea: 7 s peak in a 15 m/s wind, no long swell -> no swell (0 s)
T, H = one(3.0, 270, 7.0, Z, 15.0, 0.0); assert T == 0.0 and H == 0.0, (T, H)
# 5. NaN-safe: land / missing values do not raise or leak NaN into the period
T, H = FE.swell_calc(*(np.full((1, 1), np.nan) for _ in range(3)), [np.full((1, 1), np.nan)] * 6, np.zeros((1, 1)), np.zeros((1, 1))); assert np.isfinite(T).all() and np.isfinite(H).all()
# 6. the 15 % energy threshold: just under -> falls through to the wave-age test (no swell in a 15 m/s wind), just over -> band period
T, H = one(3.0, 270, 8.0, [0.0, 1.1, 0, 0, 0, 0], 15.0, 0.0); assert T == 0.0, T      # 1.21 / 9 = 13.4 %
T, H = one(3.0, 270, 8.0, [0.0, 1.2, 0, 0, 0, 0], 15.0, 0.0); assert T == 13.0, T     # 1.44 / 9 = 16 %
print("swell_calc OK")
