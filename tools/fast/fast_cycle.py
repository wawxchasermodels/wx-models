#!/usr/bin/env python3
"""One pass of the fast-style publisher (GitHub Actions, every 15 min; also runnable on the box).
For each model: newest cycle whose first step is out -> encode the steps that are out and not yet in R2 -> upload them,
then run.json (only the unbroken steps from the start, so the slider has no holes) -> manifest lists the newest `keep` runs
whose run.json is in R2 -> prune older runs. Never touches the Pages projects or the live site.
  fast_cycle.py [--models hrrr,gfs,ifs,aifs] [--minutes 40] [--workers 4] [--dry-run]
Env: CF_PAGES_KEY (Cloudflare token with R2 edit), CLOUDFLARE_ACCOUNT_ID."""
import os, sys, json, time, argparse, datetime as dt, subprocess
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import fast_encode as FE
from upload_r2 import client, BUCKET, CT

def avail(m, c, s):
    RD = FE.RD
    try:
        if m in FE.NOAA: u = RD.MODELS[m]["url"].format(d=f"{c:%Y%m%d}", h=c.hour, s=s) + ".idx"
        elif m in ("eps", "aens"): u = FE.ENS_SRC[m][0].format(d=f"{c:%Y%m%d}", h=c.hour, s=s) + ".index"
        elif m == "nbm": u = FE.NBM_URL.format(d=f"{c:%Y%m%d}", h=c.hour, s=s) + ".idx"
        elif m == "ifsw": u = FE.ESWL_URL.format(d=f"{c:%Y%m%d}", h=c.hour, st="wave", s=s) + ".index"
        elif m == "gfsw": u = FE.WW3_URL.format(d=f"{c:%Y%m%d}", h=c.hour, s=s) + ".idx"
        else: u = RD.EC_MODELS[m]["url"]["sfc"].format(d=f"{c:%Y%m%d}", h=c.hour, s=s) + ".index"
        RD.get(u, (0, 10)); return True
    except Exception: return False

RNG = None   # (lo, hi) from --steps: this job encodes only these forecast hours (12-13-26: the long 00/12Z EPS runs are split in two parallel jobs)

def mine_for(m, hour):
    """(forecast hours this job encodes of a cycle at 'hour', is_part). is_part: the --steps range leaves out the cycle's first step, so
    the job is a later half: it publishes its step files plus a part_LO-HI.json list and never touches run.json or the manifest."""
    want = FE.steps_for(m, hour)
    if not RNG: return want, False
    mine = [s for s in want if RNG[0] <= s <= RNG[1]]
    return mine, bool(mine) and want[0] not in mine

def part_key(m, cyc): return f"runs/{m}/{cyc}/part_{RNG[0]}-{RNG[1]}.json"

def target_cycle(m):
    now = dt.datetime.now(dt.timezone.utc).replace(minute=0, second=0, microsecond=0)
    for b in range(0, 36):
        c = now - dt.timedelta(hours=b)
        if c.hour in FE.MODELS[m]["cycles"] and mine_for(m, c.hour)[0] and avail(m, c, FE.MODELS[m]["steps"][0]): return c

MORE = set(); WORK = {}
GEO_BLOCKED = []   # 11-28 t3440u: runs the alignment gate kept out of the manifest
LASTMAN = {}
MAN_EVERY = 300   # s between manifest rewrites while a run is coming in (run.json is updated every chunk)
# --watch: minutes after the cycle time when the first step is usually out (measured 10-31 from R2 upload times and the
# NOAA / ECMWF open-data files); watching starts WATCH_EARLY min before that, and stops WATCH_SPAN h after it or when complete
DUE_MIN = {"hrrr": 45, "rrfs": 60, "rrfsna": 70, "nbm": 55, "gfs": 200, "ifs": 330, "ifs9": 510, "ifsw": 345, "aifs": 320, "eps": 380, "aens": 350, "gfsw": 215}
WATCH_EARLY, WATCH_SPAN = 60, 6

def run_due(s3, m):
    """True when model m has a cycle whose data is due now (or flowing) and whose run is not complete in R2."""
    now = dt.datetime.now(dt.timezone.utc)
    for b in range(0, 18):
        c = (now - dt.timedelta(hours=b)).replace(minute=0, second=0, microsecond=0)
        if c.hour not in FE.MODELS[m]["cycles"]: continue
        t0 = c + dt.timedelta(minutes=DUE_MIN.get(m, 60))
        if not (t0 - dt.timedelta(minutes=WATCH_EARLY) <= now <= t0 + dt.timedelta(hours=WATCH_SPAN)): continue
        mine, is_part = mine_for(m, c.hour)
        if not mine: continue
        try: r = json.loads(s3.get_object(Bucket=BUCKET, Key=f"runs/{m}/{c:%Y%m%d%H}/run.json")["Body"].read())
        except Exception: r = None
        if r is not None and r.get("complete"): continue
        if is_part:   # a later half is done when its own part file says so
            try:
                if json.loads(s3.get_object(Bucket=BUCKET, Key=part_key(m, f"{c:%Y%m%d%H}"))["Body"].read()).get("complete"): continue
            except Exception: pass
        return True
    return False

NEWEST = {}   # model -> the newest cycle one() chose this pass (catch-up only looks at cycles older than it)

def catchup_cycles(s3, m, hours, newest):
    """12-13-26 (Benjamin t4039u/t4040u: the 12Z ECMWF runs were never published because the chain stopped while they were out, and the
    encoder only ever looked at the newest cycle). Older cycles, newest first, inside the last 'hours' h that are missing or incomplete in
    R2, whose first step is still on the source, and that would still be listed once added (inside the newest 'keep' runs), so nothing is
    published only to be pruned again. A complete run is never touched; a cycle that is gone from the source costs one cheap check."""
    now = dt.datetime.now(dt.timezone.utc).replace(minute=0, second=0, microsecond=0)
    keep = FE.MODELS[m]["keep"]
    pre = {o["Prefix"].split("/")[2] for o in s3.list_objects_v2(Bucket=BUCKET, Prefix=f"runs/{m}/", Delimiter="/").get("CommonPrefixes", [])}
    present = {r for r in pre if "Contents" in s3.list_objects_v2(Bucket=BUCKET, Prefix=f"runs/{m}/{r}/run.json", MaxKeys=1)}
    out = []
    for b in range(1, int(hours) + 1):
        c = now - dt.timedelta(hours=b)
        if c.hour not in FE.MODELS[m]["cycles"] or (newest is not None and c >= newest): continue
        cyc = f"{c:%Y%m%d%H}"
        try:
            if json.loads(s3.get_object(Bucket=BUCKET, Key=f"runs/{m}/{cyc}/run.json")["Body"].read()).get("complete"): continue
        except Exception: pass
        pool = sorted(present | {cyc} | ({f"{newest:%Y%m%d%H}"} if newest is not None else set()))
        if cyc not in pool[-keep:]: continue                      # older than the runs the site keeps: it would be pruned right away
        if not avail(m, c, FE.MODELS[m]["steps"][0]): continue    # gone from the source (or not out)
        out.append(c)
    return out

def would_stay(s3, m, cyc):
    """True when run 'cyc' of model m would still be inside the newest 'keep' runs of the manifest once it is in R2 (else it is pruned again)."""
    keep = FE.MODELS[m]["keep"]
    pre = {o["Prefix"].split("/")[2] for o in s3.list_objects_v2(Bucket=BUCKET, Prefix=f"runs/{m}/", Delimiter="/").get("CommonPrefixes", [])}
    present = {r for r in pre if "Contents" in s3.list_objects_v2(Bucket=BUCKET, Prefix=f"runs/{m}/{r}/run.json", MaxKeys=1)}
    return cyc in sorted(present | {cyc})[-keep:]

def update_manifest(s3, fn, tries=8):
    """Read-modify-write manifest.json with an ETag check (If-Match), so parallel model jobs never overwrite each other."""
    import random
    for i in range(tries):
        o = s3.get_object(Bucket=BUCKET, Key="manifest.json"); man = json.loads(o["Body"].read()); fn(man)
        try:
            s3.put_object(Bucket=BUCKET, Key="manifest.json", Body=json.dumps(man).encode(), ContentType="application/json", IfMatch=o["ETag"])
            return man
        except Exception as e:
            if "PreconditionFailed" not in str(e) and "412" not in str(e): raise
            time.sleep(0.5 + random.random() * 2)
    raise SystemExit("manifest.json kept changing; gave up")


CUM_FIELDS = {"kuch", "fzra"}   # run totals added after a step is in the unbroken sequence; ahead hours do not have them yet

def ahead_key(m, cyc, is_part):
    """R2 sidecar of hours built past a gap. Split halves keep separate sidecars so they cannot overwrite each other."""
    if is_part: return f"runs/{m}/{cyc}/built_ahead_{RNG[0]}-{RNG[1]}.json"
    return f"runs/{m}/{cyc}/built_ahead.json"

def _step_files(s_meta):
    """Files that belong to one encoded step, from its ranges and packs, plus the town-point JSON."""
    f = s_meta["f"]; packs = s_meta.get("packs") or {}; names = set()
    for name in s_meta.get("ranges") or {}:
        if name.startswith("_"): continue
        pk = packs.get(name)
        names.add(pk[0] if pk else name)
    out = [f"single/{n}_f{f:03d}.png" for n in sorted(names)]
    out.append(f"single/pts_f{f:03d}.json")
    return out

def _base_fields(s_meta):
    return {k for k in (s_meta.get("ranges") or {}) if k not in CUM_FIELDS and not k.startswith("_")}

def load_ahead(s3, m, cyc, rd, is_part):
    key = ahead_key(m, cyc, is_part)
    local = f"{rd}/" + key.rsplit("/", 1)[1]
    try:
        s3.download_file(BUCKET, key, local)
        data = json.load(open(local))
    except Exception:
        data = {}
    if data.get("cycle") not in (None, cyc) or data.get("model") not in (None, m):
        return {}
    steps = data.get("steps") or {}
    return {int(k): v for k, v in steps.items()}

def save_ahead(s3, m, cyc, rd, is_part, ahead, dry):
    key = ahead_key(m, cyc, is_part)
    local = f"{rd}/" + key.rsplit("/", 1)[1]
    payload = {"model": m, "cycle": cyc, "steps": {str(k): v for k, v in sorted(ahead.items())}}
    json.dump(payload, open(local, "w"))
    if dry: return
    if ahead:
        s3.upload_file(local, BUCKET, key, ExtraArgs={"ContentType": "application/json"})
    else:
        try: s3.delete_object(Bucket=BUCKET, Key=key)
        except Exception: pass

def ahead_valid(s3, m, cyc, rd, entry, neighbor_fields, need_pts, cum=None):
    """True only when the saved hour's full output is in R2 and matches the recorded sizes."""
    meta = entry.get("meta") or {}
    files = entry.get("files") or {}
    if not meta or not files: return False
    if FE.key_field(m) not in (meta.get("ranges") or {}) and FE.key_field(m) not in (meta.get("packs") or {}):
        # packed key field is stored under the pack name in files, but ranges still has the field
        if FE.key_field(m) not in (meta.get("ranges") or {}): return False
    if neighbor_fields:
        skip = set(cum or CUM_FIELDS)
        missing = set(neighbor_fields) - {k for k in (meta.get("ranges") or {}) if k not in skip and not str(k).startswith("_")}
        if missing: return False
    if need_pts and f"single/pts_f{meta['f']:03d}.json" not in files: return False
    for rel, size in files.items():
        if not size: return False
        try:
            h = s3.head_object(Bucket=BUCKET, Key=f"runs/{m}/{cyc}/{rel}")
        except Exception:
            return False
        got = h.get("ContentLength")
        if got is None or int(got) != int(size) or int(got) <= 0: return False
    return True

def local_step_files(rd, f):
    d = f"{rd}/single"
    if not os.path.isdir(d): return {}
    out = {}
    for name in os.listdir(d):
        if name.endswith(f"_f{f:03d}.png") or name.endswith(f"_f{f:03d}.json"):
            p = f"{d}/{name}"
            if os.path.isfile(p) and os.path.getsize(p) > 0:
                out[f"single/{name}"] = os.path.getsize(p)
    return out

def points_for_run(D, m, lp):
    man = json.load(open(f"{D}/manifest.json"))
    P = FE.town_points(man, m)
    if m in ("ifs", "aifs"):
        try: saved_run = json.load(open(lp))
        except Exception: saved_run = None
        man_crop = list(man["models"][m]["crop"])
        own = FE.run_crop(m, man_crop, saved_run, os.path.dirname(lp))
        if own != man_crop:
            di, dj = man_crop[0] - own[0], man_crop[2] - own[2]
            P = [dict(p_, fi=p_["fi"] + di, fj=p_["fj"] + dj) for p_ in P]
    try: saved = [x["n"] for x in (json.load(open(lp)).get("points") or [])]
    except Exception: saved = []
    if saved:
        pm = {x["n"]: x for x in P}
        if all(n in pm for n in saved): P = [pm[n] for n in saved]
    return P

def fetch_published(s3, m, cyc, rd):
    def fetch(rel, _rd=rd, _pre=f"runs/{m}/{cyc}/"):
        for k_try in range(3):
            try: s3.download_file(BUCKET, _pre + rel, f"{_rd}/{rel}"); return True
            except Exception as e:
                if "404" in str(e) or "NoSuchKey" in str(e) or "Not Found" in str(e): return False
                time.sleep(1 + 2 * k_try)
        return False
    return fetch

def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--models", default="hrrr,gfs,ifs,aifs"); ap.add_argument("--minutes", type=float, default=40)
    ap.add_argument("--workers", type=int, default=4); ap.add_argument("--out", default=os.path.join(HERE, "data")); ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--watch", action="store_true"); ap.add_argument("--every", type=float, default=60)
    ap.add_argument("--cycle", default="", help="comma list of cycles YYYYMMDDHH: work only on exactly these (catch-up jobs, one cycle per job)")
    ap.add_argument("--catchup-hours", type=float, default=0, help="also fill missing/incomplete OLDER cycles from the last N hours (0 = newest cycle only)")
    ap.add_argument("--steps", default="", help="LO-HI: encode only these forecast hours of each cycle (a later half publishes part_LO-HI.json; the half with the first step owns run.json and absorbs the parts)")
    a = ap.parse_args(); global RNG
    if a.steps: RNG = tuple(int(x) for x in a.steps.split("-"))
    t_start = time.time(); t_end = t_start + a.minutes * 60; D = a.out; os.makedirs(D, exist_ok=True)
    s3 = client(); s3.download_file(BUCKET, "manifest.json", f"{D}/manifest.json")
    models = a.models.split(",")
    # ECMWF 9 km (ifs9) rides the ECMWF job (no workflow change): after "ifs", once its static layers are in the manifest
    if "ifs" in models and "ifs9" not in models: models.insert(models.index("ifs") + 1, "ifs9")
    # 12-01 (Benjamin t3515u "go for it"): experimental ECMWF swell period / height (ifsw) rides the ECMWF job too (no workflow change): after ifs9, once its static layers are in the manifest
    if "ifs" in models and "ifsw" not in models: models.insert(models.index("ifs") + 2, "ifsw")
    # 11-02 (Benjamin 10:32 AM): models listed in env FAST_PAUSED (comma list, set in fast-models.yml) are skipped entirely.
    # ECMWF 9 km is paused: its source kept answering 503 and the ECMWF job hit the 50 min timeout. Re-enable: remove ifs9 there.
    paused = {x.strip() for x in os.environ.get("FAST_PAUSED", "").split(",") if x.strip()}
    if paused & set(models): print("paused (FAST_PAUSED):", sorted(paused & set(models)), flush=True); models = [x for x in models if x not in paused]
    def one(m, c=None):
        if time.time() > t_end - 120: print("time budget used up", flush=True); MORE.add(m); return
        if m not in json.load(open(f"{D}/manifest.json")).get("models", {}): print(m, "no static layers in R2 yet, skipped", flush=True); return
        if c is None:
            c = target_cycle(m); NEWEST[m] = c
        if not c: print(m, "no cycle out", flush=True); return
        cyc = f"{c:%Y%m%d%H}"; rkey = f"runs/{m}/{cyc}/run.json"; rd = f"{D}/runs/{m}/{cyc}"; os.makedirs(rd + "/single", exist_ok=True)
        want = FE.steps_for(m, c.hour)            # every step of the run
        mine, is_part = mine_for(m, c.hour)       # the steps THIS job encodes (all of them unless --steps)
        if not mine: print(m, cyc, f"no steps in {RNG[0]}-{RNG[1]} for this cycle, skipped", flush=True); return
        # 12-13-26 split run (EPS 00/12Z: hours 3-144 and 150-360 in two parallel jobs): the half with the first step owns run.json and the
        # manifest; a later half encodes its steps, uploads the step files and then its part file (runs/m/cyc/part_LO-HI.json, same step
        # entries as run.json). The owner folds the part files into run.json (absorb) and marks the run complete only when every step is in.
        key = part_key(m, cyc) if is_part else rkey
        order = mine if is_part else want         # what the local run.json (or part file) is built over; its "complete" = all of these
        if is_part:
            try:
                if json.loads(s3.get_object(Bucket=BUCKET, Key=rkey)["Body"].read()).get("complete"): print(m, cyc, "complete in R2", flush=True); return
            except Exception: pass
        lp = f"{rd}/run.json"
        try:
            s3.download_file(BUCKET, key, lp); r0 = json.load(open(lp))
            if r0.get("complete"): print(m, cyc, "complete in R2", flush=True); return
        except Exception: r0 = None
        print(m, cyc, "has", len((r0 or {}).get("steps", [])), "steps in R2" + (f" (part {RNG[0]}-{RNG[1]})" if is_part else ""), flush=True)
        ahead = load_ahead(s3, m, cyc, rd, is_part)   # hours encoded past a gap on an earlier pass
        promoted = []
        # 10-31 frame at a time (Benjamin 11:48 AM "roll hour data one frame at a time the moment the data is available"): a chunk is
        # only as many hours as there are workers, all encoded in parallel, so each chunk takes about one hour's encode time; when
        # the job is caught up with the source only the hours that are out are in the chunk (usually one), and each goes live
        # (step files + run.json) as soon as it is encoded. The manifest (run list) is rewritten for a new run, at completion and at
        # most every MAN_EVERY s in between (the viewer follows an open run through its run.json), to keep R2 writes low.
        W = min(a.workers, 2) if m == "ifs9" else a.workers
        chunk = W
        def absorb():
            """Owner of run.json: take in the steps the other half published (part_*.json); only the unbroken run from the first step goes live."""
            nonlocal r0
            if is_part or not os.path.exists(lp): return False
            got = {}
            for o in s3.list_objects_v2(Bucket=BUCKET, Prefix=f"runs/{m}/{cyc}/part_").get("Contents", []):
                try:
                    for x in json.loads(s3.get_object(Bucket=BUCKET, Key=o["Key"])["Body"].read()).get("steps", []): got[x["f"]] = x
                except Exception as e: print(m, cyc, "part file unreadable (ignored):", o["Key"], repr(e)[:100], flush=True)
            full = json.load(open(lp)); old = {x["f"]: x for x in full["steps"]}
            if not any(f not in old for f in got): return False
            old.update(got); ordered = []
            for s_ in want:
                if s_ in old: ordered.append(old[s_])
                else: break
            if len(ordered) <= len(full["steps"]): return False   # what the other half has is not next in line yet
            full.update(steps=ordered, fields=sorted({k for x in ordered for k in x["ranges"]}), complete=len(ordered) == len(want), expected=len(want))
            json.dump(full, open(lp, "w"), indent=1); r0 = full
            print(m, cyc, f"took in the other half: {len(ordered)}/{len(want)} steps", flush=True); return True

        def cum_names():
            names = {"kuch", "fzra"}
            if m == "gfs": names.add("asnow")
            return names

        def neighbor_base():
            steps = (json.load(open(lp)).get("steps") if os.path.exists(lp) else []) or []
            if not steps: return set()
            cum = cum_names()
            return {k for k in (steps[-1].get("ranges") or {}) if k not in cum and not str(k).startswith("_")}

        def need_pts():
            return m not in ("gfsw", "ifsw")

        def valid_ahead(f):
            entry = ahead.get(f)
            if not entry: return False
            return ahead_valid(s3, m, cyc, rd, entry, neighbor_base(), need_pts(), cum_names())

        def promote_ahead():
            """Publish saved hours that are now next in the unbroken sequence, without encoding them again."""
            nonlocal r0, ahead
            if not ahead or not os.path.exists(lp): return []
            full = json.load(open(lp))
            published = [x["f"] for x in full.get("steps", [])]
            pubset = set(published)
            # next expected hour in this job's order
            nxt_f = None
            for s_ in order:
                if s_ not in pubset:
                    nxt_f = s_; break
            if nxt_f is None or nxt_f not in ahead: return []
            take = []
            for s_ in order:
                if s_ in pubset: continue
                if s_ == nxt_f or take:
                    if s_ in ahead and valid_ahead(s_):
                        take.append(s_); nxt_f = s_
                        continue
                break
            if not take: return []
            fetch = fetch_published(s3, m, cyc, rd)
            kept = []
            for s_ in take:
                entry = ahead[s_]
                ok = True
                for rel in (entry.get("files") or {}):
                    if not os.path.exists(f"{rd}/{rel}") and not fetch(rel):
                        ok = False; break
                if not ok:
                    print(m, cyc, f"saved f{s_:03d} files missing, will rebuild", flush=True)
                    ahead.pop(s_, None)
                    break
                kept.append(s_)
            if not kept: return []
            old = {x["f"]: x for x in full.get("steps", [])}
            for s_ in kept:
                meta = dict(ahead[s_]["meta"])
                meta["ranges"] = dict(meta.get("ranges") or {})
                old[s_] = meta
            ordered = []
            for s_ in order:
                if s_ in old: ordered.append(old[s_])
                else: break
            meta_map = {x["f"]: x for x in ordered}
            P = points_for_run(D, m, lp)
            FE._accumulate_run_fields(m, rd, [meta_map[s_] for s_ in kept if s_ in meta_map], meta_map, P, fetch)
            # if a run total that the previous published hour has is still missing, rebuild that hour instead
            prev = full.get("steps") or []
            cum = cum_names()
            want_cum = set()
            if prev:
                want_cum = {k for k in (prev[-1].get("ranges") or {}) if k in cum}
            bad = [s_ for s_ in kept if s_ in meta_map and (want_cum - set(meta_map[s_].get("ranges") or {}))]
            if bad:
                print(m, cyc, "saved hours missing run totals, will rebuild:", ",".join(f"f{s_:03d}" for s_ in bad), flush=True)
                for s_ in bad: ahead.pop(s_, None)
                try: save_ahead(s3, m, cyc, rd, is_part, ahead, a.dry_run)
                except Exception as e: print(m, cyc, "could not update saved hours:", repr(e)[:160], flush=True)
                return []
            full.update(steps=ordered, fields=sorted({k for x in ordered for k in x["ranges"]}), complete=len(ordered) == len(order), expected=len(order))
            json.dump(full, open(lp, "w"), indent=1); r0 = full
            for s_ in kept: ahead.pop(s_, None)
            print(m, cyc, "reused saved hours", ",".join(f"f{s_:03d}" for s_ in kept), f"{len(ordered)}/{len(order)}", flush=True)
            return kept

        def remember_ahead(new, ordered):
            """After upload, remember newly encoded hours that are still past a gap."""
            nonlocal ahead
            live = {x["f"] for x in ordered}
            snap = {}
            sp = f"{rd}/step_meta_all.json"
            if os.path.exists(sp):
                try: snap = {int(k): v for k, v in json.load(open(sp)).items()}
                except Exception: snap = {}
            changed = False
            neigh = neighbor_base()
            for s_ in new:
                if s_ in live or s_ in ahead: continue
                meta = snap.get(s_)
                if not meta: continue
                files = local_step_files(rd, s_)
                if not files: continue
                entry = {"meta": meta, "files": files}
                if neigh and (set(neigh) - {k for k in (meta.get("ranges") or {}) if k not in cum_names() and not str(k).startswith("_")}):
                    print(m, cyc, f"f{s_:03d} past the gap is missing fields, not saved", flush=True)
                    continue
                if need_pts() and f"single/pts_f{s_:03d}.json" not in files:
                    continue
                ahead[s_] = entry; changed = True
                print(m, cyc, f"saved f{s_:03d} past the gap for reuse", flush=True)
            # drop saved hours that are now live
            for s_ in list(ahead):
                if s_ in live:
                    ahead.pop(s_, None); changed = True
            if changed or promoted:
                try: save_ahead(s3, m, cyc, rd, is_part, ahead, a.dry_run)
                except Exception as e: print(m, cyc, "could not save hours past the gap:", repr(e)[:160], flush=True)

        while True:
            if time.time() >= t_end - 60: MORE.add(m); break   # budget ran out with hours left -> ask for a re-dispatch
            absorbed = absorb()
            have = {x["f"] for x in (json.load(open(lp))["steps"] if os.path.exists(lp) else [])}
            promoted = promote_ahead()
            have = {x["f"] for x in (json.load(open(lp))["steps"] if os.path.exists(lp) else [])}
            dropped = False
            for s_ in list(ahead):
                if s_ in have:
                    ahead.pop(s_, None); dropped = True; continue
                if not valid_ahead(s_):
                    print(m, cyc, f"saved f{s_:03d} is incomplete, will rebuild", flush=True)
                    ahead.pop(s_, None); dropped = True
            if dropped:
                try: save_ahead(s3, m, cyc, rd, is_part, ahead, a.dry_run)
                except Exception as e: print(m, cyc, "could not update saved hours:", repr(e)[:160], flush=True)
            nxt = [s for s in mine if s not in have][:chunk]
            nxt_build = [s for s in nxt if s not in ahead]
            new = []; first = False
            if nxt and nxt_build and avail(m, c, nxt[0]):
                nxt = [s for s in nxt_build if avail(m, c, s)] if not avail(m, c, nxt_build[-1]) else nxt_build
                first = not (r0 or {}).get("steps")
                def fetch_prev(rel, _rd=rd, _pre=f"runs/{m}/{cyc}/"):
                    """12-29-26: pull an already published file so run totals carry over to a fresh runner."""
                    for k_try in range(3):
                        try: s3.download_file(BUCKET, _pre + rel, f"{_rd}/{rel}"); return True
                        except Exception as e:
                            if "404" in str(e) or "NoSuchKey" in str(e) or "Not Found" in str(e): return False
                            time.sleep(1 + 2 * k_try)
                    print(m, cyc, "could not fetch", rel, flush=True); return False
                run, new = FE.steps(m, cyc, nxt, D, W, fetch=fetch_prev)   # 9 km: ~3 GB per worker (global 0.1 deg fields)
                # steps() kept only the unbroken run of the chunk; rebuild the full list with the old steps
                full = json.load(open(lp)); old = {x["f"]: x for x in ((r0 or {}).get("steps", []))}
                for x in full["steps"]: old[x["f"]] = x
                ordered = []
                for s in order:
                    if s in old: ordered.append(old[s])
                    else: break
                for k_ in ("points", "pts_file"):
                    if k_ in json.load(open(lp)): full[k_] = json.load(open(lp))[k_]
                full.update(steps=ordered, fields=sorted({k for x in ordered for k in x["ranges"]}), complete=len(ordered) == len(order), expected=len(order))
                json.dump(full, open(lp, "w"), indent=1); r0 = full
                if not new and not absorbed and not promoted: break
            elif absorbed or promoted: full = json.load(open(lp)); ordered = full["steps"]
            elif RNG and not is_part and a.cycle and not nxt and not (r0 or {}).get("complete"):   # once-only catch-up of the first half: wait for the other half
                time.sleep(20); continue
            else: break
            keep_steps = list(new) + list(promoted)
            files = [f"runs/{m}/{cyc}/single/{f}" for f in os.listdir(f"{rd}/single") if any(f.endswith(f"_f{s:03d}.png") or f.endswith(f"_f{s:03d}.json") for s in keep_steps)]
            if not a.dry_run:
                from concurrent.futures import ThreadPoolExecutor
                with ThreadPoolExecutor(16) as ex: list(ex.map(lambda k: s3.upload_file(f"{D}/{k}", BUCKET, k, ExtraArgs={"ContentType": "application/json" if k.endswith(".json") else "image/png"}), files))
                s3.upload_file(lp, BUCKET, key, ExtraArgs={"ContentType": "application/json"})   # step files first, then the list that points at them
                if not is_part and (first or full["complete"] or time.time() - LASTMAN.get(m, 0) >= MAN_EVERY):
                    publish_manifest(s3, D, m, prog=(cyc, ordered[-1]["f"] if ordered else None, want[-1], full["complete"])); LASTMAN[m] = time.time()
            print(f"{m} {cyc}: uploaded {len(files)} files, {len(ordered)}/{len(order)} steps live" + (f" (part {RNG[0]}-{RNG[1]}, the run is published by the other half)" if is_part else ""), flush=True); WORK[m] = WORK.get(m, 0) + len(new)
            remember_ahead(new, ordered)
            for f in files: os.remove(f"{D}/{f}")   # keep the runner disk small
            if full["complete"]:
                if not a.dry_run and not is_part:
                    try: write_agg(s3, m, cyc, full, lp, rkey)
                    except Exception as e: print(m, cyc, "aggregate town files failed (site falls back to per-step files):", e, flush=True)
                break

    if a.cycle:   # 12-13-26: exactly these cycles, no newest-cycle logic (the planner starts one catch-up job per missing cycle)
        for m in models:
            for cyc in [x.strip() for x in a.cycle.split(",") if x.strip()]:
                c = dt.datetime.strptime(cyc, "%Y%m%d%H").replace(tzinfo=dt.timezone.utc)
                if c.hour not in FE.MODELS[m]["cycles"]: print(m, cyc, "not a cycle of this model, skipped", flush=True); continue
                if not would_stay(s3, m, cyc): print(m, cyc, "older than the runs the site keeps, skipped", flush=True); continue
                one(m, c)
    for m in ([] if a.cycle else models):
        one(m)
        if a.catchup_hours > 0 and m not in MORE:
            try: todo = catchup_cycles(s3, m, a.catchup_hours, NEWEST.get(m))
            except Exception as e: print(m, "catch-up check failed (newest cycle already handled):", repr(e)[:200], flush=True); todo = []
            if todo: print(m, "catch-up cycles:", ",".join(f"{c:%Y%m%d%H}" for c in todo), flush=True)
            for c in todo: one(m, c)
    # --watch (10-31): keep polling (every --every s) while a model has a run due or in progress, so a new run starts within
    # about a minute of its first hours being out instead of waiting for the next (throttled, ~40 min apart) cron run
    while a.watch and time.time() < t_end - 180:
        due = [m for m in models if m not in MORE and run_due(s3, m)]
        if not due: print("watch: nothing due, done", flush=True); break
        time.sleep(a.every)
        for m in due: one(m)
    if a.watch:
        for m in models:
            if run_due(s3, m): MORE.add(m)   # still due when the budget ends -> re-dispatch (chains until the run is in)
    # 12-29-26 (Benjamin 5:19 PM PT): experimental terrain-adjusted snow for a finished ifs9 run. Runs last, in its own process with a hard
    # time limit, and can never fail this job. The HRRR job retries a run the ECMWF job had no time for.
    if not a.dry_run and not a.steps and "tsnow" not in paused and "ifs9" not in paused and ("ifs9" in models or ("hrrr" in models and not a.cycle)):
        try: terrain_snow_after(t_end, "ifs9" in models)
        except Exception as e: print("[tsnow] skipped:", repr(e)[:200], flush=True)
    # 12-29-26 (Benjamin 6:16 PM PT): experimental terrain-adjusted temperature, same isolation as the snow step above.
    if not a.dry_run and not a.steps and "ttemp" not in paused and "ifs9" not in paused and ("ifs9" in models or ("hrrr" in models and not a.cycle)):
        try: terrain_temp_after(t_end, "ifs9" in models, t_start)
        except Exception as e: print("[ttemp] skipped:", repr(e)[:200], flush=True)
    if not a.dry_run and not a.steps and "ifs9" not in paused and not ({"psnow", "tpsnow", "tkuch"} <= paused) and ("ifs9" in models or ("hrrr" in models and not a.cycle)):
        try: terrain_kuchera_psd_after(t_end, "ifs9" in models, t_start)
        except Exception as e: print("[tkuch_psd] skipped:", repr(e)[:200], flush=True)
    # 01-01-27 (Benjamin 12:10 AM PT): Positive Snow Depth on every model whose data includes snow depth.
    if not a.dry_run and not a.steps and "psnow" not in paused:
        try:
            left = t_end - time.time()
            if left >= 60:
                subprocess.run([sys.executable, "-u", os.path.join(HERE, "positive_snow_depth.py")], timeout=min(1800, left), check=False)
            else:
                print("[psnow] no time left, a later job will add it", flush=True)
        except subprocess.TimeoutExpired:
            print("[psnow] time limit reached, a later job will retry", flush=True)
        except Exception as e:
            print("[psnow] skipped:", repr(e)[:200], flush=True)

def terrain_kuchera_psd_after(t_end, own, t_start):
    """Run terrain_kuchera_psd.py (psnow, tpsnow, tkuch) with a tight time cap, skipping ECMWF's own windows on HRRR jobs."""
    if not own:
        now = dt.datetime.now(dt.timezone.utc)
        for back in range(0, 12):
            c = (now - dt.timedelta(hours=back)).replace(minute=0, second=0, microsecond=0)
            age = (now - c).total_seconds() / 60
            if (c.hour in (0, 12) and 430 <= age <= 625) or (c.hour in (6, 18) and (360 <= age <= 455 or 480 <= age <= 560)): return
    left = t_end - time.time()
    limit = min(240, max(left, 150 if own else 0)) if own else min(240, left, max(0, 900 - (time.time() - t_start)))
    if limit < 90: print("[tkuch_psd] no time left, a later job will add it", flush=True); return
    try: subprocess.run([sys.executable, "-u", os.path.join(HERE, "terrain_kuchera_psd.py")], timeout=limit, check=False)
    except subprocess.TimeoutExpired: print("[tkuch_psd] time limit reached, a later job will retry", flush=True)

def terrain_temp_after(t_end, own, t_start):
    left = t_end - time.time()
    if not own:   # stay clear of the ECMWF job's own windows, as terrain_snow_after does
        now = dt.datetime.now(dt.timezone.utc)
        for back in range(0, 12):
            c = (now - dt.timedelta(hours=back)).replace(minute=0, second=0, microsecond=0)
            age = (now - c).total_seconds() / 60
            if (c.hour in (0, 12) and 430 <= age <= 625) or (c.hour in (6, 18) and (360 <= age <= 455 or 480 <= age <= 560)): return
    limit = min(240, max(left, 120 if own else 0), t_start + 50 * 60 - time.time())   # well inside the 55 min job limit
    if limit < 90: print("[ttemp] no time left, a later job will add it", flush=True); return
    try: subprocess.run([sys.executable, "-u", os.path.join(HERE, "terrain_temp.py")], timeout=limit, check=False)
    except subprocess.TimeoutExpired: print("[ttemp] time limit reached, a later job will retry", flush=True)

def terrain_snow_after(t_end, own):
    left = t_end - time.time()
    if not own:   # stay clear of the ECMWF job's own windows (00/12Z to +610 min, 06/18Z to +545 min after the cycle)
        now = dt.datetime.now(dt.timezone.utc)
        for back in range(0, 12):
            c = (now - dt.timedelta(hours=back)).replace(minute=0, second=0, microsecond=0)
            age = (now - c).total_seconds() / 60
            if (c.hour in (0, 12) and 430 <= age <= 625) or (c.hour in (6, 18) and (360 <= age <= 455 or 480 <= age <= 560)): return
    limit = min(240, max(left, 150 if own else 0))
    if limit < 90: print("[tsnow] no time left, a later job will add it", flush=True); return
    try: subprocess.run([sys.executable, "-u", os.path.join(HERE, "terrain_snow.py")], timeout=limit, check=False)
    except subprocess.TimeoutExpired: print("[tsnow] time limit reached, a later job will retry", flush=True)

MG_KEEP = 4   # runs per model with town data for the meteograms page
def write_agg(s3, m, cyc, full, local, key):
    """Complete run -> one single/{pts,mem}_all.json ({"f": [...], "d": [...]}) so a meteogram / the Pass Forecaster
    fetches 1 file instead of ~50. run.json "agg" lists the names; the site falls back to per-step files without it."""
    from concurrent.futures import ThreadPoolExecutor
    agg = []
    for name in ("pts", "mem"):
        fs = [x["f"] for x in full["steps"]]
        def get(f):
            try: return json.loads(s3.get_object(Bucket=BUCKET, Key=f"runs/{m}/{cyc}/single/{name}_f{f:03d}.json")["Body"].read())
            except Exception: return None
        with ThreadPoolExecutor(16) as ex: d = list(ex.map(get, fs))
        if not all(x is not None for x in d): continue
        s3.put_object(Bucket=BUCKET, Key=f"runs/{m}/{cyc}/single/{name}_all.json", Body=json.dumps({"f": fs, "d": d}, separators=(",", ":")).encode(),
                      ContentType="application/json")
        agg.append(name)
    if agg:
        full["agg"] = agg; json.dump(full, open(local, "w"), indent=1)
        s3.upload_file(local, BUCKET, key, ExtraArgs={"ContentType": "application/json"})
        print(m, cyc, "aggregate town files:", agg, flush=True)


def publish_manifest(s3, D, m, prog=None):
    keep = FE.MODELS[m]["keep"]
    pre = {o["Prefix"].split("/")[2] for o in s3.list_objects_v2(Bucket=BUCKET, Prefix=f"runs/{m}/", Delimiter="/").get("CommonPrefixes", [])}
    present = sorted(r for r in pre if "Contents" in s3.list_objects_v2(Bucket=BUCKET, Prefix=f"runs/{m}/{r}/run.json", MaxKeys=1))
    # 11-28-26 (Benjamin t3439u/t3440u "Make sure that NEVER happens"): a run is listed only if it is on the manifest's frame
    # (grid = crop) and the manifest's town slots sit on their real lat/lon (geo_gate.py). A run that fails is left out of the map and
    # meteogram lists (the site keeps the previous runs), is never pruned or slimmed here (nothing deleted), and is reported loudly.
    # A crash in the gate itself never blocks publishing (logged).
    if prog:
        try:
            import geo_gate
            rjp = f"{D}/runs/{m}/{prog[0]}/run.json"
            gp = geo_gate.check(json.load(open(f"{D}/manifest.json")), m, json.load(open(rjp))) if os.path.exists(rjp) else []
            for x in gp: print("GEO GATE BLOCKED:", x, flush=True)
            if gp and f"{m}/{prog[0]}" not in GEO_BLOCKED: GEO_BLOCKED.append(f"{m}/{prog[0]}")
        except Exception as e:
            print("geo gate error (not blocking):", repr(e)[:200], flush=True)
    held = {b.split("/", 1)[1] for b in GEO_BLOCKED if b.split("/", 1)[0] == m}
    present_all = list(present); present = [r for r in present if r not in held]
    # 10-31 (keep 2 -> 4): a run already slimmed (map images deleted, marker .../slim) must never come back into the map list
    def is_slim(r):
        try: s3.head_object(Bucket=BUCKET, Key=f"runs/{m}/{r}/slim"); return True
        except Exception: return False
    full = [r for r in present if not is_slim(r)]
    kept = full[-keep:]
    if FE.MODELS[m].get("keep_long"):   # also keep the newest full-length (00/12Z) run so 360 h stays on the site
        longs = [r for r in full if int(r[8:10]) not in FE.MODELS[m].get("short_cycles", ())]
        if longs and longs[-1] not in kept: kept = sorted(kept + [longs[-1]])
    # 10-30 meteograms page multi-run (old site showed 4 runs): the newest MG_KEEP runs keep their small town files
    # (run.json + pts_/mem_ JSON); map images of runs that left the map list are deleted ("slim" runs, marker key .../slim).
    mg = present[-MG_KEEP:]
    # 10-31: runs the box published for the hidden preview before this code was pushed (manifest "runs_x", file run_x.json, so
    # the old workflow never listed them). Once this code runs they are dropped from the manifest and deleted below.
    xr = []
    def both(mn):
        mn.setdefault("runs", {})[m] = kept; mn.setdefault("mgruns", {})[m] = sorted(set(mg) | set(kept))
        # 10-31: runs still coming in -> manifest "progress" {model: {cycle: [last hour live, last hour expected]}} so the site can
        # say "loading" (the production page ignores the key); dropped once complete or out of the list
        pg = mn.setdefault("progress", {}).setdefault(m, {})
        if prog:
            if prog[3]: pg.pop(prog[0], None)
            else: pg[prog[0]] = [prog[1], prog[2]]
        for k in [k for k in pg if k not in kept]: pg.pop(k)
        if not pg: mn["progress"].pop(m)
        xr[:] = (mn.get("runs_x") or {}).pop(m, None) or []
        if "runs_x" in mn and not mn["runs_x"]: del mn["runs_x"]
    man = update_manifest(s3, both)
    for old in [r for r in xr if r not in present_all]:
        ks = [o["Key"] for pg in s3.get_paginator("list_objects_v2").paginate(Bucket=BUCKET, Prefix=f"runs/{m}/{old}/") for o in pg.get("Contents", [])]
        for i in range(0, len(ks), 1000): s3.delete_objects(Bucket=BUCKET, Delete={"Objects": [{"Key": k} for k in ks[i:i + 1000]]})
        print("pruned preview run", m, old, len(ks), "objects", flush=True)
    json.dump(man, open(f"{D}/manifest.json", "w"))
    for old in [r for r in present if r not in kept]:
        slim = old in mg
        if slim:
            try: s3.head_object(Bucket=BUCKET, Key=f"runs/{m}/{old}/slim"); continue   # already slimmed
            except Exception: pass
        ks = [o["Key"] for pg in s3.get_paginator("list_objects_v2").paginate(Bucket=BUCKET, Prefix=f"runs/{m}/{old}/") for o in pg.get("Contents", [])]
        if slim: ks = [k for k in ks if not (k.endswith("/run.json") or k.split("/")[-1].startswith(("pts_", "mem_")))]
        for i in range(0, len(ks), 1000): s3.delete_objects(Bucket=BUCKET, Delete={"Objects": [{"Key": k} for k in ks[i:i + 1000]]})
        if slim: s3.put_object(Bucket=BUCKET, Key=f"runs/{m}/{old}/slim", Body=b"1")
        print("slimmed" if slim else "pruned", m, old, len(ks), "objects", flush=True)

if __name__ == "__main__":
    main()
    print("more work left:", sorted(MORE) or "none", flush=True)
    if GEO_BLOCKED: print("::error::GEO GATE kept these runs off the site (misaligned frame or label slots):", ", ".join(GEO_BLOCKED), flush=True)
    if os.environ.get("GITHUB_OUTPUT"):
        with open(os.environ["GITHUB_OUTPUT"], "a") as f: f.write(f"more={'true' if MORE else 'false'}\n")
    sys.stdout.flush(); os._exit(0)
