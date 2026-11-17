#!/usr/bin/env python3
"""Box refresher: split NOAA CO-OPS schedule + zero-CO-OPS chart publish.

  Observed (water_level, air_pressure): every 6 minutes, new readings since the
  last stored timestamp only, paced >= 0.3 s. Charts are rebuilt after each
  observed update.

  Predictions + mdapi datums: twice daily, at 04:00 and 16:00 America/Los_Angeles
  (a 10-minute window so a slightly late cycle still runs the slot), or sooner
  if the stored prediction window has less than 2 days of lead left. Never mixed
  into the frequent observed calls. typ=S sources Sunset Beach 9447951 and Kayak
  Point 9448094 (West Beach / Driftwood Shores) are ingested on this path only
  (hi/lo predictions + datums/offsets). Their observed line uses the already
  ingested Port Townsend 9444900 residual, so the 6-minute path adds no gauges.

Runs on the box (not GitHub Actions) so calls come from our own IP, not the
shared Actions egress, and so we do not stack on this repo's tide-archive
workflow (cron 20 2,8,14,20 UTC). Ingest is skipped during the archive blackout;
previous chart files are kept if ingest gives up or the builder fails.

  tide_r2_cycle.py [--prefix tide/v1/] [--interval 360] [--once] [--full]
                   [--out /tmp/tide_r2_coops_prod]
"""
import argparse, json, os, subprocess, sys, time, datetime as D
from zoneinfo import ZoneInfo

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.dirname(HERE))
import tide_r2_coops as C

PT = ZoneInfo("America/Los_Angeles")
PRED_HOURS = (4, 16)          # 4:00 AM and 4:00 PM PT
PRED_WINDOW_MIN = 10          # run the slot if we wake in [HH:00, HH:10)
STATE_NAME = "tide_r2_cycle_state.json"


def state_path(out):
    # Keep this next to the store, not inside it, so R2 download/upload cannot clobber it.
    return os.path.join(os.path.dirname(os.path.abspath(out.rstrip("/"))), STATE_NAME)


def run(cmd):
    print("+", " ".join(cmd), flush=True)
    r = subprocess.run(cmd, cwd=os.path.dirname(HERE))
    return r.returncode


def load_state(out):
    fn = state_path(out)
    if os.path.isfile(fn):
        try:
            return json.load(open(fn))
        except Exception:
            return {}
    return {}


def save_state(out, state):
    fn = state_path(out)
    os.makedirs(os.path.dirname(fn), exist_ok=True)
    tmp = fn + ".tmp"
    json.dump(state, open(tmp, "w"), indent=1)
    os.replace(tmp, fn)


def pred_slot_now(at=None):
    """Return 'YYYY-MM-DDTHH' for a 4 AM / 4 PM PT slot if we are inside the window, else None."""
    at = at or D.datetime.now(PT)
    if at.hour in PRED_HOURS and at.minute < PRED_WINDOW_MIN:
        return at.strftime("%Y-%m-%dT%H")
    return None


def should_run_preds(out, now_ms, state):
    slot = pred_slot_now()
    if slot and state.get("last_pred_slot") != slot:
        return True, f"twice-daily slot {slot} PT"
    if C.pred_window_short(out, now_ms):
        # Safety: do not wait until 4 AM/PM if the lead has run down.
        last = state.get("last_pred_short") or ""
        today = D.datetime.now(PT).strftime("%Y-%m-%d")
        if last != today:
            return True, "prediction window short (< 2 days of lead)"
    return False, ""


def ingest(prefix, out, mode, full=False):
    cmd = [
        sys.executable, os.path.join(HERE, "tide_r2_coops_ingest.py"),
        "--out", out, "--prefix", prefix, "--download", "--upload",
        "--obs-only" if mode == "obs-only" else "--preds",
    ]
    if full:
        cmd.append("--full")
    rc = run(cmd)
    idx = os.path.join(out, "index.json")
    summary = {}
    if os.path.isfile(idx):
        try:
            summary = json.load(open(idx))
        except Exception:
            summary = {}
    print("cycle ingest", json.dumps({k: summary.get(k) for k in (
        "updated", "calls", "http403", "http429", "throttle_wait_s", "gave_up",
        "elapsed_s", "mode",
    )}), flush=True)
    return rc, summary


def publish(prefix, out):
    cmd = [
        sys.executable, os.path.join(HERE, "tide_r2_publish.py"),
        "--prefix", prefix, "--coops", out,
    ]
    return run(cmd)


def cycle(prefix, out, full=False, state=None):
    state = state if state is not None else load_state(out)
    now_ms = C.now_ms()
    want_preds, why = should_run_preds(out, now_ms, state)
    # Predictions first when due, then observed, then one chart rebuild.
    if want_preds:
        print(f"preds run ({why})", flush=True)
        rc, summary = ingest(prefix, out, "preds", full=full)
        if rc != 0 or summary.get("gave_up") or summary.get("skipped") == "blackout":
            print("cycle preds did not finish cleanly; continuing to observed", flush=True)
        else:
            slot = pred_slot_now() or D.datetime.now(PT).strftime("%Y-%m-%dT%H")
            state["last_pred_slot"] = slot
            if "short" in why:
                state["last_pred_short"] = D.datetime.now(PT).strftime("%Y-%m-%d")
            save_state(out, state)
    rc, summary = ingest(prefix, out, "obs-only", full=full)
    if rc != 0 or summary.get("gave_up") or summary.get("skipped") == "blackout":
        if summary.get("skipped") == "blackout":
            print("cycle skip publish (archive blackout)", flush=True)
        else:
            print("cycle skip publish (ingest did not finish cleanly; previous charts kept)", flush=True)
        return rc, summary
    prc = publish(prefix, out)
    return prc, summary


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--prefix", default="tide/v1/")
    ap.add_argument("--interval", type=int, default=360, help="seconds between observed cycles (default 6 min)")
    ap.add_argument("--once", action="store_true")
    ap.add_argument("--full", action="store_true", help="full 30-day seed on the first cycle only")
    ap.add_argument("--out", default="/tmp/tide_r2_coops_prod")
    a = ap.parse_args()
    prefix = C.check_prefix(a.prefix, write=True)
    if os.environ.get("WX_R2_PREFIX"):
        raise SystemExit("WX_R2_PREFIX is set; unset it so tide keys are not rewritten")
    first = True
    state = load_state(a.out)
    while True:
        t0 = time.time()
        stamp = D.datetime.now(PT).strftime("%Y-%m-%d %H:%M:%S PT")
        print(f"==== cycle start {stamp} prefix={prefix} ====", flush=True)
        try:
            rc, _ = cycle(prefix, a.out, full=a.full and first, state=state)
            print(f"cycle end rc={rc} in {time.time()-t0:.1f}s", flush=True)
        except Exception as e:
            print("cycle error:", type(e).__name__, str(e)[:240], flush=True)
        first = False
        if a.once:
            return 0
        time.sleep(max(15, a.interval - (time.time() - t0)))


if __name__ == "__main__":
    sys.exit(main() or 0)
