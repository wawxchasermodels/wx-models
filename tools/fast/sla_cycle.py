#!/usr/bin/env python3
"""11-26 (Benjamin t3413u): fast-models job for the NOAA sea surface height anomaly ("sla", NOAA CoastWatch RADS NRT sea level anomaly, public).
NOT WIRED YET: it writes R2 (runs/sla/, manifest.runs.sla) and needs the one-time static publish first (models.sla in the manifest, static/lut_sla_*,
key_sla_*, base / towns / labels for nepac + npac) and Benjamin's OK for those R2 prefixes. Same shape as oisst_cycle.py: newest daily map out at
CoastWatch -> if R2 has no run for that 14-day window yet: sla.py builds it (14 x ~3 MB downloads) -> upload (images first, run.json last) -> manifest
runs.sla = [that run] (ETag-checked) -> older sla runs deleted. Runs about 12:30 UTC daily (the file is posted about 11:30 UTC).
  sla_cycle.py"""
import os, sys, json, tempfile, subprocess, datetime as dt
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
from upload_r2 import client, BUCKET
from fast_cycle import update_manifest
import sla as S

def main():
    s3 = client(); d = S.newest_day(); print("newest SLA day:", d, flush=True)
    if not d: return
    tmp = tempfile.mkdtemp(); man = json.loads(s3.get_object(Bucket=BUCKET, Key="manifest.json")["Body"].read())
    if "sla" not in man.get("models", {}): print("manifest has no models.sla: static not published yet", flush=True); return
    json.dump(man, open(f"{tmp}/manifest.json", "w"))
    cyc = f"{d - dt.timedelta(days=13):%Y%m%d}00"
    try: s3.head_object(Bucket=BUCKET, Key=f"runs/sla/{cyc}/run.json"); have = True
    except Exception: have = False
    if not have:
        subprocess.run([sys.executable, os.path.join(HERE, "sla.py"), "--out", tmp, "--days", "14", "--end", f"{d:%Y%m%d}", "--cache", f"{tmp}/cache"], check=False)
        rd = f"{tmp}/runs/sla/{cyc}"
        if not os.path.exists(f"{rd}/run.json"): print("no run built for", cyc, flush=True); return
        for f in sorted(os.listdir(f"{rd}/single")): s3.upload_file(f"{rd}/single/{f}", BUCKET, f"runs/sla/{cyc}/single/{f}", ExtraArgs={"ContentType": "image/png"})
        s3.upload_file(f"{rd}/run.json", BUCKET, f"runs/sla/{cyc}/run.json", ExtraArgs={"ContentType": "application/json"})
        print("uploaded sla", cyc, flush=True)
    def fn(mn): mn.setdefault("runs", {})["sla"] = [cyc]
    update_manifest(s3, fn); print("manifest runs.sla", [cyc], flush=True)
    pre = [o["Prefix"].split("/")[2] for o in s3.list_objects_v2(Bucket=BUCKET, Prefix="runs/sla/", Delimiter="/").get("CommonPrefixes", [])]
    for old in [r for r in pre if r != cyc]:
        while True:
            ks = [o["Key"] for o in s3.list_objects_v2(Bucket=BUCKET, Prefix=f"runs/sla/{old}/").get("Contents", [])]
            if not ks: break
            s3.delete_objects(Bucket=BUCKET, Delete={"Objects": [{"Key": k} for k in ks]})
        print("pruned sla", old, flush=True)
if __name__ == "__main__":
    main(); sys.stdout.flush(); os._exit(0)
