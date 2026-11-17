#!/usr/bin/env python3
"""Build every station's default tide chart from the incremental CO-OPS store (zero NOAA
calls) and upload one JSON per station to R2 bucket wx-models-data under --prefix
(only keys under tide/ are ever written; nothing is deleted). Uses upload_r2.client()
(CF_PAGES_KEY; never printed). The page reads them through /d/<key> like the map data.

  tide_r2_publish.py [--prefix tide/v1/] [--dry-run] [--coops DIR]

The builder never calls CO-OPS. If the store is missing or the last ingest gave up,
previous chart files on R2 are left in place.
Do not set WX_R2_PREFIX (that wrapper is for map preview/ keys, not tide/).
"""
import os, sys, json, time, argparse, subprocess, tempfile, glob
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
sys.path.insert(0, HERE)
BUCKET = os.environ.get("R2_BUCKET", "wx-models-data")
import tide_r2_coops as C
import tide_r2_coops_ingest as I

def publish(prefix, dry, s3, coops_dir=""):
    out = tempfile.mkdtemp(prefix="tide_r2_")
    if coops_dir:
        coops = coops_dir
    else:
        coops = tempfile.mkdtemp(prefix="tide_r2_coops_")
        if s3 is None:
            print("no R2 client and --coops unset; refusing to call NOAA from the builder", flush=True)
            return False
        n = I.download_store(s3, C.coops_prefix(prefix, write=False), coops)
        if n == 0:
            print("no CO-OPS store in R2; refusing to call NOAA from the builder", flush=True)
            return False
    idx = os.path.join(coops, "index.json")
    if os.path.isfile(idx):
        try:
            j = json.load(open(idx))
            if j.get("gave_up"):
                print("ingest gave up; keeping previous chart files", flush=True)
                return False
        except Exception:
            pass
    cmd = [sys.executable, os.path.join(HERE, "tide_r2_build.py"), "--out", out, "--coops", coops]
    if os.environ.get("TIDE_R2_ARCH"):
        cmd += ["--arch", os.environ["TIDE_R2_ARCH"]]
    r = subprocess.run(cmd, capture_output=True, text=True, timeout=600)
    print(r.stdout.strip())
    if r.stderr:
        print(r.stderr[-800:], flush=True)
    ok = [f for f in sorted(glob.glob(f"{out}/*.json")) if not f.endswith("/index.json")]
    if r.returncode != 0 or not ok:
        print("build failed; nothing uploaded", flush=True)
        return False
    n = 0
    for f in ok + [f"{out}/index.json"]:
        key = prefix + os.path.basename(f)
        assert key.startswith("tide/") and ".." not in key
        # Never write into the coops/ store from the chart publisher.
        assert "/coops/" not in key
        if not dry:
            s3.upload_file(f, BUCKET, key, ExtraArgs={"ContentType": "application/json"})
        n += 1
    print(f"{'DRY RUN ' if dry else ''}uploaded {n} chart files to {prefix} at {time.strftime('%Y-%m-%d %H:%M:%S %Z')}", flush=True)
    return True

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--prefix", default="tide/v1/")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--coops", default="", help="local CO-OPS store (skip R2 download)")
    a = ap.parse_args()
    prefix = C.check_prefix(a.prefix, write=not a.dry_run)
    if os.environ.get("WX_R2_PREFIX"):
        raise SystemExit("WX_R2_PREFIX is set; unset it so tide keys are not rewritten under a map preview/ prefix")
    s3 = None
    if not a.dry_run or not a.coops:
        from upload_r2 import client
        s3 = client()
    ok = publish(prefix, a.dry_run, s3, a.coops)
    sys.exit(0 if ok else 1)

if __name__ == "__main__":
    main()
