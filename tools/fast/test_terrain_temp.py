import os, sys, io, unittest
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import terrain_temp as TT

class T(unittest.TestCase):
    def test_grid(self):
        dem, G, P, I, J = TT.load_grid()
        self.assertEqual(dem.shape, I.shape)
        self.assertEqual(I.max(), P["r1"] - P["r0"] - TT.PAD); self.assertEqual(J.max(), P["c1"] - P["c0"] - TT.PAD)

    def test_adjust(self):
        Z = 200 + 100. * (np.indices((15, 15)).sum(0) % 7); LSM = np.ones_like(Z)
        t2 = (10 - 0.006 * Z)[None]
        g = np.full_like(t2, 1500.)
        T = np.stack([t2 * 0 + 10 - 0.006 * h for h in (100, 750, 1500, 3000)], 1)
        I, J = np.array([7., 7., 7., 7.]), np.array([7., 7., 7., 7.])
        dem = np.array([Z[7, 7], Z[7, 7] + 500, Z[7, 7] - 150, 0.])
        o = list(TT.adjust(t2, T, g, Z, LSM, dem, I, J))[0]
        self.assertAlmostEqual(o[0], t2[0, 7, 7], places=6); self.assertAlmostEqual(o[3], t2[0, 7, 7], places=6)
        self.assertLess(o[1], o[0] - 2); self.assertGreater(o[1], o[0] - 4); self.assertGreater(o[2], o[0])

    def test_encode(self):
        from PIL import Image
        a = np.linspace(-12.3, 61.7, 400).reshape(20, 20); b, (lo, hi) = TT.encode(a)
        q = np.asarray(Image.open(io.BytesIO(b))).astype(float)
        self.assertLess(np.abs(lo + q / 255 * (hi - lo) - a).max(), 0.2)

if __name__ == "__main__": unittest.main()
