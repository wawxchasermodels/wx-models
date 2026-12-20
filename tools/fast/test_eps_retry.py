#!/usr/bin/env python3
"""EPS / AIFS ENS member fetch retry guard: a transient failure must not silently drop a field."""
import os, sys, unittest
import http.client

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fast_encode as FE

class _TM:
    def __init__(self, seq):
        self.seq = list(seq)
        self.calls = 0
    def get(self, url, rng=None):
        self.calls += 1
        item = self.seq.pop(0)
        if isinstance(item, Exception):
            raise item
        return item

class TestEpsRetry(unittest.TestCase):
    def test_transient_then_success(self):
        tm = _TM([TimeoutError("timed out"), b"GRIB" + b"\x00" * 20])
        blob = FE._ens_member_blob(tm, "https://data.ecmwf.int/forecasts/x.grib2", (0, 10), tries=4)
        self.assertTrue(blob.startswith(b"GRIB"))
        self.assertEqual(tm.calls, 2)

    def test_incomplete_read_then_success(self):
        tm = _TM([http.client.IncompleteRead(b"GR"), b"GRIB" + b"\x00" * 20])
        blob = FE._ens_member_blob(tm, "https://data.ecmwf.int/forecasts/x.grib2", (0, 10), tries=4)
        self.assertTrue(blob.startswith(b"GRIB"))
        self.assertEqual(tm.calls, 2)

    def test_gives_up_after_retries(self):
        tm = _TM([TimeoutError("timed out")] * 4)
        with self.assertRaises(TimeoutError):
            FE._ens_member_blob(tm, "https://data.ecmwf.int/forecasts/x.grib2", (0, 10), tries=4)
        self.assertEqual(tm.calls, 4)

    def test_encoder_no_longer_silently_continues_on_member_stack_failure(self):
        src = open(os.path.join(os.path.dirname(__file__), "fast_encode.py")).read()
        self.assertIn("member fetch failed after retries", src)
        self.assertNotIn('except Exception as e: print(f"{kind} f{s:03d} {name}: {str(e)[:100]}", flush=True); continue', src)
        self.assertIn("_ens_member_blob", src)

if __name__ == "__main__":
    unittest.main()
