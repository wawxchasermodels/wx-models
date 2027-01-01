import os, sys, unittest
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import terrain_kuchera_psd as TK

class TestTerrainKucheraPsd(unittest.TestCase):
    def test_kuchera_ratio_official(self):
        # Warm side: 2x slope, hits 0 at 277.16 K
        self.assertAlmostEqual(float(TK.kuchera_ratio(271.16)), 12.0, places=5)
        self.assertAlmostEqual(float(TK.kuchera_ratio(273.16)), 8.0, places=5)
        self.assertAlmostEqual(float(TK.kuchera_ratio(277.16)), 0.0, places=5)
        # Cold side: 1x slope, capped at 30
        self.assertAlmostEqual(float(TK.kuchera_ratio(261.16)), 22.0, places=5)
        self.assertAlmostEqual(float(TK.kuchera_ratio(240.0)), 30.0, places=5)

    def test_psnow(self):
        sd = np.array([[[0.01]], [[0.03]], [[0.005]]])    # m WE
        rsn = np.array([[[200.0]], [[100.0]], [[200.0]]]) # kg/m3 -> D = 1.9685, 11.811, 0.984 in
        out = list(TK.compute_psnow(sd, rsn))
        rise = (0.03 * 1000 / 100 - 0.01 * 1000 / 200) * 39.3701
        self.assertAlmostEqual(float(out[0][0, 0]), rise, places=3)
        self.assertAlmostEqual(float(out[1][0, 0]), rise, places=3)  # later settling/melt is not subtracted

    def test_psnow_settling_before_snow_is_not_subtracted(self):
        # Deep old pack settles (density rises, SWE unchanged), then new snow arrives but depth stays below the start.
        sd = np.array([[[0.40]], [[0.40]], [[0.42]]])
        rsn = np.array([[[260.0]], [[280.0]], [[275.0]]])
        D = (sd[:, 0, 0] * 1000 / rsn[:, 0, 0]) * 39.3701
        out = list(TK.compute_psnow(sd, rsn))
        self.assertEqual(float(out[0][0, 0]), 0.0)
        self.assertAlmostEqual(float(out[1][0, 0]), D[2] - D[1], places=3)
        self.assertGreater(float(out[1][0, 0]), 0.0)
        self.assertLess(D[2], D[0])  # end-minus-start would have shown 0 here

    def test_tkuch_and_tpsnow_elevation(self):
        Z = np.full((15, 15), 500.0)
        LSM = np.ones((15, 15))
        sp = np.full((15, 15), 95000.0)
        t2 = np.full((3, 15, 15), 275.15)  # +2 C at 500 m
        d2 = np.full((3, 15, 15), 274.15)
        tp = np.stack([np.zeros((15, 15)), np.full((15, 15), 0.010), np.full((15, 15), 0.020)])
        gh850 = np.full((3, 15, 15), 1450.0)
        T_pl = np.stack([np.full((3, 15, 15), v) for v in (5.0, 1.0, -3.0, -12.0)], axis=1)
        I, J = np.array([7.0, 7.0]), np.array([7.0, 7.0])
        dem = np.array([200.0, 1800.0])  # valley vs mountain
        k_out = list(TK.compute_tkuch(tp, t2, d2, sp, Z, T_pl, gh850, dem, I, J))
        p_out = list(TK.compute_tpsnow(tp, t2, d2, sp, Z, LSM, T_pl, gh850, dem, I, J))
        self.assertEqual(len(k_out), 2)
        self.assertEqual(len(p_out), 2)
        self.assertGreater(k_out[-1][1], k_out[-1][0] + 2.0)  # mountain gets much more snow than warm valley
        self.assertGreaterEqual(k_out[1][1], k_out[0][1])     # monotonic
        self.assertGreater(p_out[-1][1], p_out[-1][0] + 1.0)  # mountain positive snow depth > valley

if __name__ == "__main__":
    unittest.main()
