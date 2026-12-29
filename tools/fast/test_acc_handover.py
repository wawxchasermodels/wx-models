#!/usr/bin/env python3
"""12-29-26 regression: run totals (kuch, fzra, GFS asnow) must carry forward when a new workflow run on a fresh runner
continues an unfinished model run. Drives the real fast_cycle.main -> fast_encode.steps path with fake R2 and fake steps."""
import os, sys, io, json, shutil, tempfile, unittest, datetime as dt
from unittest import mock
import numpy as np
from PIL import Image
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import fast_encode as FE
import fast_cycle as FC

CYC = dt.datetime(2026, 12, 29, 12, tzinfo=dt.timezone.utc)
PTS = [dict(n="A", k="pass", fi=1.0, fj=1.0), dict(n="B", k="pass", fi=5.0, fj=6.0)]
BASE = np.linspace(0.0, 1.0, 64).reshape(8, 8)

def _inc_val(name, f): return BASE * {"kinc": 0.7, "fzinc": 0.03, "gsnow_inc": 0.5}[name] * (1 + f % 3)

def _enc(a):
    lo, hi = FE.rng(a); return FE.q8(np.sqrt(np.clip((a - lo) / (hi - lo), 0, 1)), 0, 1), [lo, hi, 2]

def fake_step(args):
    m, c, s, crop, out, P = args
    ranges = {FE.key_field(m): [0.0, 1.0]}; ptd = {}
    Image.fromarray(np.zeros((8, 8), np.uint8), "L").save(f"{out}/single/{FE.key_field(m)}_f{s:03d}.png")
    ch = np.zeros((8, 8, 3), np.uint8); packs = {}
    for k, (inc, _) in enumerate(FE.acc_pairs(m)):
        a = _inc_val(inc, s); a8, ranges[inc] = _enc(a)
        if inc == "gsnow_inc": Image.fromarray(a8, "L").save(f"{out}/single/{inc}_f{s:03d}.png")
        else: ch[..., k] = a8; packs[inc] = ["kfz", k]; ptd[inc] = FE.sample_pts(a, P)
    Image.fromarray(ch, "RGB").save(f"{out}/single/kfz_f{s:03d}.png")
    json.dump(ptd, open(f"{out}/single/pts_f{s:03d}.json", "w"))
    ranges["_packs"] = packs
    return s, {}, ranges, 0, 0.0

class _Pool:
    def __init__(self, n): pass
    def __enter__(self): return self
    def __exit__(self, *a): return False
    def map(self, fn, it): return map(fn, it)

class FakeS3:
    def __init__(self): self.o = {}
    def download_file(self, b, k, p):
        if k not in self.o: raise Exception("404 Not Found")
        open(p, "wb").write(self.o[k])
    def upload_file(self, p, b, k, ExtraArgs=None): self.o[k] = open(p, "rb").read()
    def put_object(self, Bucket, Key, Body, **kw): self.o[Key] = Body
    def get_object(self, Bucket, Key):
        if Key not in self.o: raise Exception("NoSuchKey")
        return {"Body": io.BytesIO(self.o[Key])}
    def list_objects_v2(self, **kw): return {}

class Handover(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(); self.n = 0
    def tearDown(self): shutil.rmtree(self.tmp, ignore_errors=True)

    def runner(self, s3, m, upto):
        """One workflow run on a brand-new disk."""
        self.n += 1; d = f"{self.tmp}/r{self.n}"
        argv = ["fast_cycle.py", "--models", m, "--out", d, "--workers", "2"]
        with mock.patch.object(FC, "client", lambda: s3), mock.patch.object(FC, "target_cycle", lambda m_: CYC), \
             mock.patch.object(FC, "avail", lambda m_, c, s: s <= upto), mock.patch.object(FC, "publish_manifest", lambda *a, **k: None), \
             mock.patch.object(FE, "step_job", fake_step), mock.patch.object(FE, "town_points", lambda man, m_: list(PTS)), \
             mock.patch("concurrent.futures.ProcessPoolExecutor", _Pool), mock.patch.object(sys, "argv", argv), \
             mock.patch("sys.stdout", io.StringIO()):
            FC.main()
        return json.loads(s3.o[f"runs/{m}/{CYC:%Y%m%d%H}/run.json"])

    def s3_for(self, m):
        s3 = FakeS3(); s3.o["manifest.json"] = json.dumps({"models": {m: {"crop": [0, 8, 0, 8]}}}).encode(); return s3

    def grid(self, s3, m, st, name):
        d = f"{self.tmp}/chk"; os.makedirs(d + "/single", exist_ok=True); rel = FE._field_file(st, name)
        open(f"{d}/{rel}", "wb").write(s3.o[f"runs/{m}/{CYC:%Y%m%d%H}/{rel}"]); return FE._decode_field_png(d, st, name)

    def test_fresh_runner_handover_every_model(self):
        for m in ("hrrr", "rrfs", "rrfsna", "gfs", "ifs", "ifs9", "aifs"):
            st = FE.steps_for(m, 12); s3 = self.s3_for(m)
            self.runner(s3, m, st[2]); self.runner(s3, m, st[5]); run = self.runner(s3, m, st[8])
            self.assertEqual(len(run["steps"]), 9, m)
            for inc, cum in FE.acc_pairs(m):
                want = np.zeros((8, 8)); wpt = np.zeros(2)
                for s_ in run["steps"]:
                    a = _inc_val(inc, s_["f"]); want = want + a; wpt = wpt + np.array(FE.sample_pts(a, PTS))
                    got = self.grid(s3, m, s_, cum)
                    self.assertLess(np.abs(got - want).max(), 0.03 * max(1.0, want.max()), (m, cum, s_["f"]))
                    pt = json.loads(s3.o[f"runs/{m}/{CYC:%Y%m%d%H}/single/pts_f{s_['f']:03d}.json"])[cum]
                    if inc != "gsnow_inc": np.testing.assert_allclose(pt, wpt, atol=0.011)

    def test_missing_total_rebuilt_from_increments(self):
        st = FE.steps_for("gfs", 12); s3 = self.s3_for("gfs"); self.runner(s3, "gfs", st[2])
        del s3.o[f"runs/gfs/{CYC:%Y%m%d%H}/single/kuch_f{st[2]:03d}.png"]
        run = self.runner(s3, "gfs", st[3])
        want = sum(_inc_val("kinc", f) for f in st[:4])
        self.assertLess(np.abs(self.grid(s3, "gfs", run["steps"][-1], "kuch") - want).max(), 0.1)

    def test_no_prior_data_does_not_stall_and_recovers(self):
        st = FE.steps_for("hrrr", 12); s3 = self.s3_for("hrrr"); self.runner(s3, "hrrr", st[1])
        saved = {k: v for k, v in s3.o.items() if "kuch_" in k or "kfz_" in k}
        for k in saved: del s3.o[k]
        run = self.runner(s3, "hrrr", st[2])
        self.assertEqual(len(run["steps"]), 3)                      # publishing went on
        self.assertNotIn("kuch", run["steps"][-1]["ranges"])        # but no reset total
        s3.o.update(saved)
        run = self.runner(s3, "hrrr", st[3])
        want = sum(_inc_val("kinc", f) for f in st[:4])
        self.assertLess(np.abs(self.grid(s3, "hrrr", run["steps"][-1], "kuch") - want).max(), 0.1)

    def test_guard_blocks_reset_but_not_quantization(self):
        st = FE.steps_for("ifs", 12); s3 = self.s3_for("ifs"); self.runner(s3, "ifs", st[3])
        real = FE._acc_seed
        def broken(*a):
            ok, acc, pt, lf, ref, rr, rp = real(*a); return ok, acc * 0, pt * 0, lf, ref, rr, rp
        with mock.patch.object(FE, "_acc_seed", broken): run = self.runner(s3, "ifs", st[4])
        self.assertEqual(len(run["steps"]), 5); self.assertNotIn("kuch", run["steps"][-1]["ranges"])
        rs = np.random.default_rng(0)
        for top in (0.01, 0.4, 0.99, 3.99, 20.99, 99.99, 250.99):
            a = rs.random((100, 100)) ** 3 * top
            for b in (a, a + 0.02, a + rs.random(a.shape) * 0.001):
                (qa, ra), (qb, rb) = _enc(a), _enc(b)
                da, db = ra[0] + (qa / 255.) ** 2 * (ra[1] - ra[0]), rb[0] + (qb / 255.) ** 2 * (rb[1] - rb[0])
                self.assertFalse(FE.acc_drop(da, ra, db, rb))
                self.assertFalse(FE.acc_drop(a, ra, db, rb))
        (qa, ra), (qb, rb) = _enc(a), _enc(a * 0.1)
        self.assertTrue(FE.acc_drop(a, ra, a * 0.1, rb))
        self.assertFalse(FE.acc_drop(None, None, a, ra))

if __name__ == "__main__": unittest.main(warnings="ignore")
