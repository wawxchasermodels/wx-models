import unittest
import numpy as np
import positive_snow_depth as P


class PositiveSnowDepthTests(unittest.TestCase):
    def test_sums_only_increases(self):
        d = [np.array([[10.0]]), np.array([[8.0]]), np.array([[11.0]]), np.array([[9.5]]), np.array([[12.0]])]
        got = [float(x[0, 0]) for x in P.positive_sum(d)]
        self.assertEqual(got, [0.0, 0.0, 3.0, 3.0, 5.5])

    def test_missing_value_does_not_create_jump(self):
        d = [np.array([[1.0]]), np.array([[np.nan]]), np.array([[2.5]])]
        got = [float(x[0, 0]) for x in P.positive_sum(d)]
        self.assertAlmostEqual(got[-1], 1.5)

    def test_gfs_native_steps_are_hourly_then_3hourly(self):
        seq = P.native_steps("gfs", 0, list(range(3, 361, 3)))
        self.assertEqual(seq[:4], [0, 1, 2, 3])
        self.assertIn(120, seq)
        self.assertNotIn(121, seq)
        self.assertIn(123, seq)
        self.assertEqual(seq[-1], 360)

    def test_hrrr_includes_analysis(self):
        self.assertEqual(P.native_steps("hrrr", 6, list(range(1, 49)))[0], 0)
        self.assertEqual(P.native_steps("hrrr", 6, list(range(1, 49)))[-1], 48)


if __name__ == "__main__":
    unittest.main()
