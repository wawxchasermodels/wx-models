import os, sys, io, unittest
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import terrain_snow as TS

class T(unittest.TestCase):
    def test_grid(self):
        dem, G, GI, GJ = TS.load_grid()
        self.assertEqual(dem.shape, GI.shape); self.assertGreater(dem.max(), 3500)

    def test_split_and_total(self):
        GI, GJ = np.meshgrid(np.arange(9) / 4, np.arange(9) / 4, indexing="ij")
        one = np.ones((3, 3)); tp = np.stack([0 * one, 0.00254 * one, 0.00508 * one])
        t2 = np.stack([one * 274.65] * 3); dem = np.zeros((9, 9)); dem[4, 4] = 800; dem[0, 0] = -800
        out = [o.copy() for o in TS.accumulate(tp, t2, t2, one * 95000, 0 * one, dem, GI, GJ)]
        self.assertTrue((out[1] >= out[0]).all())
        np.testing.assert_allclose(out[1], 2 * out[0])
        self.assertGreater(out[1][4, 4], 1.99); self.assertLess(out[1][0, 0], 0.01)
        self.assertAlmostEqual(out[1][2, 2], 2 * float(TS.fsnow(1.5)), places=6)

    def test_encode(self):
        from PIL import Image
        a = np.array([[0, 0.1], [5, 40.0]]); b, (lo, hi, _) = TS.encode(a)
        q = np.asarray(Image.open(io.BytesIO(b))) / 255
        np.testing.assert_allclose(lo + q * q * (hi - lo), a, atol=0.1)

if __name__ == "__main__": unittest.main()
