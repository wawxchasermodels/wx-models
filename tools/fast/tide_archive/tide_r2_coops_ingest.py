#!/usr/bin/env python3
"""Paced incremental CO-OPS ingest for the tide precompute store.

Two ingest modes (never mixed in one run):

  --obs-only   Frequent path (every 6 min): water_level and air_pressure only,
               new readings since the last stored timestamp. No predictions,
               datums, or calibration.

  --preds      Twice-daily path (04:00 and 16:00 America/Los_Angeles), or when
               the stored prediction window runs short: official predictions
               and mdapi datums/flood metadata only. No observed water levels.

Spaces calls >= 0.3 s, backs off 20/45/90 s on 403/429, and gives up after
5 minutes of throttle wait, leaving previous R2 chart files in place.
Logs the CO-OPS call count.

  tide_r2_coops_ingest.py [--out DIR] [--prefix tide/v1/] [--upload] [--download]
                          [--obs-only | --preds] [--st 9441102] [--force] [--full]

This script is what talks to CO-OPS. The chart builder must not call it; it
only reads the store. Default prefix is tide/v1/. tide/preview/v1/ is left alone.
"""
import argparse, json, os, sys, time, datetime as D

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.dirname(HERE))
import tide_r2_coops as C

PRODUCTS = ("predictions", "water_level", "air_pressure")


R2_ATTEMPTS = 3
R2_BACKOFF_S = 1.5


def r2_client():
    if os.environ.get("WX_R2_PREFIX"):
        raise SystemExit("WX_R2_PREFIX is set; unset it so tide keys are not rewritten")
    from upload_r2 import client
    return client()


def r2_retry(fn, *args, **kwargs):
    """Retry a single R2 call a few times. Timeouts come from upload_r2.client()."""
    last = None
    name = getattr(fn, "__name__", "r2")
    for attempt in range(1, R2_ATTEMPTS + 1):
        try:
            return fn(*args, **kwargs)
        except Exception as e:
            last = e
            print(f"r2 {name} attempt {attempt}/{R2_ATTEMPTS} failed: {type(e).__name__}: {str(e)[:200]}", flush=True)
            if attempt < R2_ATTEMPTS:
                time.sleep(R2_BACKOFF_S * attempt)
    raise last


def download_store(s3, prefix, out):
    token = None
    n = 0
    while True:
        kw = dict(Bucket=C.BUCKET, Prefix=prefix)
        if token:
            kw["ContinuationToken"] = token
        resp = r2_retry(s3.list_objects_v2, **kw)
        for obj in resp.get("Contents") or []:
            key = obj["Key"]
            if not key.startswith(prefix):
                raise SystemExit(f"refuse unexpected key {key}")
            rel = key[len(prefix):]
            if not rel or rel.endswith("/"):
                continue
            dest = os.path.join(out, rel)
            os.makedirs(os.path.dirname(dest), exist_ok=True)
            r2_retry(s3.download_file, C.BUCKET, key, dest)
            n += 1
        if not resp.get("IsTruncated"):
            break
        token = resp.get("NextContinuationToken")
    print(f"downloaded {n} objects from {prefix}", flush=True)
    return n


def upload_store(s3, prefix, out):
    n = 0
    for root, _, files in os.walk(out):
        for fn in files:
            if not fn.endswith(".json"):
                continue
            path = os.path.join(root, fn)
            rel = os.path.relpath(path, out)
            key = prefix + rel.replace("\\", "/")
            if not key.startswith(prefix) or not key.startswith("tide/") or ".." in key:
                raise SystemExit(f"refuse key {key}")
            r2_retry(s3.upload_file, path, C.BUCKET, key, ExtraArgs={"ContentType": "application/json"})
            n += 1
    print(f"uploaded {n} objects to {prefix}", flush=True)
    return n


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="/tmp/tide_r2_coops")
    ap.add_argument("--prefix", default="tide/v1/")
    ap.add_argument("--upload", action="store_true")
    ap.add_argument("--download", action="store_true", help="refresh --out from R2 before ingesting")
    ap.add_argument("--st", default="")
    ap.add_argument("--force", action="store_true", help="run even inside a tide-archive blackout")
    ap.add_argument("--full", action="store_true", help="re-pull the full 30-day window (seed / repair)")
    ap.add_argument("--pace", type=float, default=0.35)
    mode = ap.add_mutually_exclusive_group()
    mode.add_argument("--obs-only", action="store_true", help="observed water_level + air_pressure only (frequent path)")
    mode.add_argument("--preds", action="store_true", help="predictions + mdapi only (04:00/16:00 PT path)")
    a = ap.parse_args()
    if not a.obs_only and not a.preds and not a.full:
        # Default to obs-only so a bare cycle never pulls predictions.
        a.obs_only = True
    prefix = C.coops_prefix(a.prefix, write=a.upload)
    blocked, why = C.archive_blackout()
    if blocked and not a.force:
        print(f"SKIP {why}")
        print(json.dumps({"calls": 0, "skipped": "blackout", "reason": why}))
        return 0
    os.makedirs(a.out, exist_ok=True)
    C.set_pace(a.pace)
    C.reset_stats()
    s3 = None
    if a.upload or a.download:
        s3 = r2_client()
    if a.download:
        download_store(s3, prefix, a.out)
    now = C.now_ms()
    sts = [s for s in a.st.split(",") if s] or list(C.STATIONS)
    if a.st:
        extra = []
        for st in list(sts):
            extra.extend(C.P_NEIGHBORS.get(st, []))
        sts = list(dict.fromkeys([C.sid_of(s) for s in sts + extra]))
    # typ=S pred IDs are not 6-min gauges; they are handled on the --preds path only.
    sts = [s for s in sts if s not in C.PROXY_PRED]
    t0 = time.time()
    rows = []
    gave_up = False
    try:
        if a.obs_only:
            products = ("water_level", "air_pressure")
        elif a.preds:
            products = ("predictions",)
        else:
            products = PRODUCTS
        for st in sts:
            recs = {}
            for product in products:
                try:
                    rec = C.update_product(
                        a.out, st, product, now,
                        force_full=a.full, obs_only=a.obs_only, scheduled_preds=a.preds,
                    )
                except C.CoopsGiveUp:
                    raise
                except Exception as e:
                    print(f"WARN {st} {product} transient fetch error (keeping cached store): {e}", flush=True)
                    rec = C.load_series(a.out, st, product)
                    rec["calls"] = 0
                recs[product] = rec
            meta_calls = 0
            if a.preds or a.full:
                # Twice-daily slots are 12 hours apart; use an 11-hour age so 16:00 PT
                # still refreshes metadata written at 04:00 PT.
                age = (11 * C.HR) if a.preds else (24 * C.HR)
                meta_calls = C.update_meta(a.out, st, now, max_age_ms=age)
            pred_rec = recs.get("predictions") or C.load_series(a.out, st, "predictions")
            wl_rec = recs.get("water_level") or C.load_series(a.out, st, "water_level")
            air_rec = recs.get("air_pressure") or C.load_series(a.out, st, "air_pressure")
            rows.append({
                "st": st,
                "calls": sum((recs[p].get("calls") or 0) for p in products) + meta_calls,
                "pred_n": pred_rec.get("n"),
                "wl_n": wl_rec.get("n"),
                "air_n": air_rec.get("n"),
                "fetched": {p: recs[p].get("fetched") for p in products},
                "meta_calls": meta_calls,
            })
            print(
                f"{st} calls={rows[-1]['calls']} pred={rows[-1]['pred_n']} wl={rows[-1]['wl_n']} air={rows[-1]['air_n']}"
                + (f" windows={rows[-1]['fetched']}" if any(recs[p].get("calls") for p in products) or meta_calls else " (store current)"),
                flush=True,
            )
        # typ=S prediction sources (Sunset Beach 9447951, Kayak Point 9448094):
        # hi/lo predictions + datums/offsets on the twice-daily path only. No
        # observed water_level — West Beach / Driftwood use the Port Townsend residual.
        if a.preds or a.full:
            pred_sts = [s for s in C.PROXY_PRED if not a.st or s in (a.st or "").split(",")]
            age = (11 * C.HR) if a.preds else (24 * C.HR)
            for st in pred_sts:
                rec = C.update_product(
                    a.out, st, "predictions", now,
                    force_full=a.full, scheduled_preds=a.preds,
                )
                meta_calls = C.update_meta(a.out, st, now, max_age_ms=age)
                rows.append({
                    "st": st,
                    "calls": (rec.get("calls") or 0) + meta_calls,
                    "pred_n": rec.get("n"),
                    "wl_n": None,
                    "air_n": None,
                    "fetched": {"predictions": rec.get("fetched")},
                    "meta_calls": meta_calls,
                    "kind": "proxy-pred-hilo",
                })
                print(
                    f"{st} calls={rows[-1]['calls']} pred={rows[-1]['pred_n']} (typ=S hilo)"
                    + (f" windows={rows[-1]['fetched']}" if rec.get("calls") or meta_calls else " (store current)"),
                    flush=True,
                )
    except C.CoopsGiveUp as e:
        gave_up = True
        print(f"GIVE UP: {e}", flush=True)
    stt = C.stats()
    summary = {
        "updated": D.datetime.now(D.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "stations": sts + ([s for s in C.PROXY_PRED if a.preds or a.full] if not a.obs_only else []),
        "calls": stt["calls"],
        "http403": stt["http403"],
        "http429": stt["http429"],
        "other_errors": stt["other_errors"],
        "throttle_wait_s": stt["throttle_wait_s"],
        "gave_up": gave_up or stt["gave_up"],
        "elapsed_s": round(time.time() - t0, 1),
        "full": a.full,
        "mode": "preds" if a.preds else ("full" if a.full else "obs-only"),
        "prefix": prefix,
        "rows": rows,
    }
    C.write_index(a.out, {k: summary[k] for k in (
        "updated", "stations", "calls", "http403", "http429", "throttle_wait_s",
        "gave_up", "elapsed_s", "full", "mode", "prefix",
    )})
    print("coops-stats " + " ".join(f"{k}={summary[k]}" for k in (
        "calls", "http403", "http429", "other_errors", "throttle_wait_s", "gave_up", "elapsed_s",
    )), flush=True)
    print(json.dumps({k: summary[k] for k in (
        "updated", "calls", "http403", "http429", "throttle_wait_s", "gave_up", "elapsed_s", "full", "mode", "prefix",
    )}), flush=True)
    if a.upload:
        # Always save successful series so the next cycle starts ahead; charts
        # are only published by tide_r2_publish.py when gave_up is false.
        upload_store(s3, prefix, a.out)
    return 2 if summary["gave_up"] else 0


if __name__ == "__main__":
    sys.exit(main())
