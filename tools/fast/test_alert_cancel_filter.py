#!/usr/bin/env python3
"""Fast regression: cancelled or superseded NWS alerts are filtered out
(AllClear / O.CAN. / O.UPG. / O.EXP. / 'has been cancelled' / 'The … has been
replaced'). Active O.EXT. / O.NEW. / O.CON. / O.EXA. alerts are kept. expires
in the past is not a reason to drop.
"""
from __future__ import annotations
import json, re, subprocess, sys, urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
JS = HERE / "site" / "alert" / "alert.js"


def fail(msg):
    print("test_alert_cancel_filter: FAIL", msg, file=sys.stderr)
    return 1


def is_cancelled(alert):
    """Mirror of alert.js isCancelledAlert; the node block below is the source of truth."""
    p = (alert or {}).get("properties") or {}
    if p.get("messageType") == "Cancel":
        return True
    if p.get("response") == "AllClear":
        return True
    params = p.get("parameters") or {}
    raw = []
    for src in (p.get("VTEC"), p.get("vtec"), params.get("VTEC"), params.get("vtec")):
        if src is None:
            continue
        raw.extend(src if isinstance(src, list) else [src])
    vtec = " ".join(str(x or "") for x in raw)
    if re.search(r"\.(CAN|UPG|EXP)\.", vtec):
        return True
    text = f"{p.get('headline') or ''} {p.get('description') or ''}"
    if re.search(r"has been cancelled|\bis cancelled\b|The .+ has been replaced\b", text, re.I):
        return True
    return False


def feat(event, **props):
    p = {"event": event}
    p.update(props)
    return {"properties": p}


FIXTURES = [
    # Real shape from the 11-23 NWS active feed: cancelled WAZ201 warning.
    (feat("Coastal Flood Warning", messageType="Alert", response="AllClear",
          parameters={"VTEC": ["/O.CAN.KPQR.CF.W.0001.261124T1200Z-261127T1200Z/"]},
          headline="The Coastal Flood Warning has been cancelled.",
          expires="2026-11-23T13:49:07-08:00",
          affectedZones=["https://api.weather.gov/zones/forecast/WAZ201"]), True, "WAZ201 cancelled warning"),
    (feat("Coastal Flood Warning", messageType="Alert", response="AllClear",
          parameters={"VTEC": ["/O.CAN.KPQR.CF.W.0001.261124T1200Z-261127T1200Z/"]},
          headline="The Coastal Flood Warning has been cancelled.",
          affectedZones=["https://api.weather.gov/zones/forecast/ORZ101"]), True, "OR coast cancelled warning"),
    (feat("Coastal Flood Advisory", messageType="Alert", response="AllClear",
          parameters={"VTEC": ["/O.CAN.KPQR.CF.Y.0005.000000T0000Z-261124T1200Z/"]},
          headline="The Coastal Flood Advisory has been cancelled."), True, "cancelled advisory AllClear"),
    (feat("Coastal Flood Warning", messageType="Cancel", response="Avoid",
          parameters={"VTEC": ["/O.CON.KSEW.CF.W.0001.261124T1200Z-261124T2300Z/"]}), True, "messageType Cancel"),
    (feat("Flood Warning", messageType="Alert", response="Avoid",
          parameters={"VTEC": ["/O.NEW.KSEW.FL.W.0001.261124T1200Z-261124T2300Z/"]},
          headline="Flood Warning is cancelled for the river"), True, "headline is cancelled"),
    # Active replacement advisory for WAZ201 must stay (O.EXT.), even if expires is past (update-by).
    (feat("Coastal Flood Advisory", messageType="Alert", response="Monitor",
          parameters={"VTEC": ["/O.EXT.KPQR.CF.Y.0005.000000T0000Z-261127T0600Z/"]},
          headline="Coastal Flood Advisory issued November 23 at 1:33PM PST until November 26 at 10:00PM PST by NWS Portland OR",
          expires="2026-11-23T13:49:07-08:00",
          affectedZones=["https://api.weather.gov/zones/forecast/WAZ201"]), False, "WAZ201 active O.EXT. advisory"),
    (feat("Coastal Flood Warning", messageType="Alert", response="Avoid",
          parameters={"VTEC": ["/O.NEW.KSEW.CF.W.0006.261124T1000Z-261125T0000Z/"]},
          headline="Coastal Flood Warning issued November 23 at 1:42PM PST until November 24 at 4:00PM PST by NWS Seattle WA",
          expires="2026-11-23T13:00:00-08:00"), False, "active O.NEW. warning with past expires"),
    (feat("Coastal Flood Watch", messageType="Update", response="Prepare",
          parameters={"VTEC": ["/O.CON.KSEW.CF.A.0004.261125T1000Z-261126T0100Z/"]},
          headline="Coastal Flood Watch remains in effect"), False, "active O.CON. update"),
    (feat("Winter Weather Advisory", messageType="Alert", response="Execute",
          parameters={"VTEC": []}, headline="Winter Weather Advisory in effect",
          expires="2020-01-01T00:00:00-08:00"), False, "old expires alone must not drop"),
    # 11-25: NWS left the upgraded Whatcom/Skagit Cascades Watch in the active feed.
    (feat("Winter Storm Watch", messageType="Alert", response="Monitor",
          urgency="Past", certainty="Observed",
          parameters={"VTEC": ["/O.UPG.KSEW.WS.A.0005.261126T0800Z-261127T0000Z/"]},
          headline="The Winter Storm Watch has been replaced. Please see the latest information from NWS Seattle WA on this developing situation.",
          expires="2026-11-24T22:14:37-08:00",
          affectedZones=["https://api.weather.gov/zones/forecast/WAZ567"]), True, "WAZ567 upgraded Winter Storm Watch"),
    (feat("Winter Storm Watch", messageType="Alert", response="Monitor",
          parameters={"VTEC": []},
          headline="The Winter Storm Watch has been replaced. Please see the latest information from NWS Seattle WA on this developing situation."),
     True, "replaced headline without VTEC"),
    (feat("Winter Weather Advisory", messageType="Alert", response="AllClear",
          parameters={"VTEC": ["/O.EXP.KSEW.WW.Y.0008.261124T1200Z-261125T0000Z/"]},
          headline="The Winter Weather Advisory has expired."), True, "VTEC O.EXP. expired advisory"),
    # Replacement Warning must stay, even if the discussion mentions the old watch.
    (feat("Winter Storm Warning", messageType="Update", response="Prepare",
          urgency="Expected", certainty="Likely",
          parameters={"VTEC": ["/O.CON.KSEW.WS.W.0005.261126T0300Z-261127T1200Z/"],
                      "NWSheadline": ["WINTER STORM WARNING REMAINS IN EFFECT FROM 7 PM THIS EVENING TO 4 AM PST FRIDAY"]},
          headline="Winter Storm Warning issued November 25 at 5:40AM PST until November 27 at 4:00AM PST by NWS Seattle WA",
          description="* WHAT...Heavy snow expected.\n\nThis warning replaces the Winter Storm Watch.",
          expires="2026-11-25T16:00:00-08:00",
          affectedZones=["https://api.weather.gov/zones/forecast/WAZ567"]), False, "WAZ567 active O.CON. Warning kept"),
    (feat("Winter Storm Watch", messageType="Alert", response="Prepare",
          parameters={"VTEC": ["/O.EXA.KOTX.WS.A.0006.261126T0300Z-261127T1200Z/"]},
          headline="Winter Storm Watch expanded to additional zones"), False, "active O.EXA. watch kept"),
]


def run_node(js_fn: str) -> int:
    fixtures = [{"alert": a, "expect": exp, "name": name} for a, exp, name in FIXTURES]
    script = js_fn + "\n" + f"const fixtures = {json.dumps(fixtures)};\n" + """
let fails = 0;
for (const f of fixtures) {
  const got = isCancelledAlert(f.alert);
  if (got !== f.expect) {
    console.error('node fixture failed: ' + f.name + ' got=' + got + ' expect=' + f.expect);
    fails++;
  }
}
if (fails) process.exit(1);
console.log('node isCancelledAlert: ok (' + fixtures.length + ' fixtures)');
"""
    r = subprocess.run(["node", "-e", script], capture_output=True, text=True, timeout=15)
    if r.stdout:
        print(r.stdout.strip())
    if r.returncode != 0:
        print(r.stderr.strip(), file=sys.stderr)
        return fail("node isCancelledAlert fixtures failed")
    return 0


def live_check() -> int:
    url = "https://api.weather.gov/alerts/active?area=WA,OR,ID"
    req = urllib.request.Request(url, headers={
        "User-Agent": "WAWXChasersMaps (wx-forecast-maps; cancel-filter-test)",
        "Accept": "application/geo+json",
    })
    try:
        with urllib.request.urlopen(req, timeout=25) as r:
            data = json.load(r)
    except Exception as e:
        print(f"test_alert_cancel_filter: live NWS check skipped ({e})")
        return 0
    feats = data.get("features") or []
    def zones(a):
        az = ((a.get("properties") or {}).get("affectedZones")) or []
        return [z.split("/")[-1] for z in az]
    dropped_w, kept_adv, kept_cancel = 0, 0, 0
    for a in feats:
        p = a.get("properties") or {}
        zs = zones(a)
        ev = p.get("event") or ""
        dropped = is_cancelled(a)
        if "WAZ201" in zs and ev == "Coastal Flood Warning" and dropped:
            dropped_w += 1
        if "WAZ201" in zs and ev == "Coastal Flood Advisory" and not dropped:
            kept_adv += 1
        params_s = json.dumps(p.get("parameters") or {})
        hl = p.get("headline") or ""
        ended = (p.get("response") == "AllClear" or any(tag in params_s for tag in (".CAN.", ".UPG.", ".EXP."))
                 or re.search(r"The .+ has been replaced\b", hl, re.I))
        if dropped is False and ended:
            kept_cancel += 1
            print("would KEEP a cancelled/superseded record:", ev, p.get("response"), p.get("parameters"), hl, file=sys.stderr)
    if kept_cancel:
        return fail(f"live feed: filter would keep {kept_cancel} AllClear/O.CAN./O.UPG./O.EXP. record(s)")
    print(f"test_alert_cancel_filter: live NWS ok (dropped WAZ201 warning={dropped_w}, kept WAZ201 advisory={kept_adv}, features={len(feats)})")
    return 0


def main():
    if not JS.exists():
        return fail(f"missing {JS}")
    js = JS.read_text()
    if "function isCancelledAlert(a)" not in js:
        return fail("alert.js must define isCancelledAlert")
    if ".filter((a) => !isCancelledAlert(a))" not in js:
        return fail("loadAlerts must filter with isCancelledAlert")
    if "messageType === \"Cancel\"" not in js or "response === \"AllClear\"" not in js:
        return fail("isCancelledAlert must check messageType Cancel and response AllClear")
    if "/\\.(CAN|UPG|EXP)\\./.test(vtec)" not in js and "/\\.CAN\\./.test(vtec)" not in js:
        return fail("isCancelledAlert must match VTEC .CAN. / .UPG. / .EXP.")
    if "UPG" not in js or "EXP" not in js:
        return fail("isCancelledAlert must match VTEC .UPG. and .EXP.")
    if "has been cancelled" not in js or "is cancelled" not in js:
        return fail("isCancelledAlert must match cancelled headline/description text")
    if "has been replaced" not in js:
        return fail("isCancelledAlert must match replaced headline text")
    # Never drop solely on expires.
    if re.search(r"isCancelledAlert[\s\S]*?\bexpires\b", js) and "never" not in js.lower():
        # The comment may mention expires; the function body must not test p.expires.
        fn = re.search(r"function isCancelledAlert\(a\) \{.*?\n  \}", js, re.S)
        if not fn:
            return fail("could not extract isCancelledAlert")
        body = fn.group(0)
        if re.search(r"\bexpires\b", body) and "never drop" not in body:
            return fail("isCancelledAlert must not drop alerts because expires is past")
    for alert, exp, name in FIXTURES:
        got = is_cancelled(alert)
        if got is not exp:
            return fail(f"python fixture {name}: got {got} expect {exp}")
    m = re.search(r"function isCancelledAlert\(a\) \{.*?\n  \}", js, re.S)
    if not m:
        return fail("could not extract isCancelledAlert for node")
    rc = run_node(m.group(0))
    if rc:
        return rc
    rc = live_check()
    if rc:
        return rc
    print(f"test_alert_cancel_filter: ok ({len(FIXTURES)} fixtures)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
