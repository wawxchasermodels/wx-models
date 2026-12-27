#!/usr/bin/env python3
"""Fast integrity check for Zoomable road tiles, including I-5 north of Redding."""
import json, sys, re, math
from pathlib import Path

HERE = Path(__file__).resolve().parent
D = HERE / "site" / "slayers" / "zoom" / "data"

def load(p):
    with open(p, encoding="utf-8") as f:
        return json.load(f)

def distance(p, a, b):
    dx, dy = b[0] - a[0], b[1] - a[1]
    q = dx * dx + dy * dy
    t = 0 if q == 0 else max(0, min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / q))
    return math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy)

def main():
    idx = load(D / "us" / "index.json")
    for k in idx["tiles"]:
        p = D / "us" / f"t_{k}.json"
        assert p.is_file(), f"missing road tile {p.name}"
    detail = [r["p"] for r in load(D / "us" / "t_0_4.json")["r"] if r["c"] == "i" and r["f"] == "I-5"]
    over = [f["geometry"]["coordinates"] for f in load(D / "us" / "roads_over.json")["features"]
            if f["properties"].get("ref") == "I-5"]
    fixture = load(HERE / "zoom_us_build" / "i5_redding_check.json")
    for label, lines, tol in (("detail", detail, .003), ("overview", over, .06)):
        segs = [(a, b) for line in lines for a, b in zip(line, line[1:])]
        for p in fixture:
            assert any(min(a[1], b[1]) - tol <= p[1] <= max(a[1], b[1]) + tol and
                       distance(p, a, b) <= tol for a, b in segs), f"I-5 gap in {label} at {p}"
    for k in ("-4_9", "-6_-1"):
        assert k in idx["tiles"] and load(D / "us" / f"t_{k}.json")["r"], f"missing Alaska/Hawaii roads {k}"
    places = load(D / "places_us.json")["places"]
    assert {"AK", "HI"} <= {p.get("st") for p in places}, "missing Alaska/Hawaii towns"

    def norm(s):
        s = " ".join(s.lower().replace("-", " ").replace(".", "").split())
        return re.sub(r"\b(mt|ft|st)\b", lambda m: {"mt": "mount", "ft": "fort", "st": "saint"}[m.group(0)], s)
    base = load(D / "towns.json")["towns"]
    for fn in ("places_ca.json", "places_or.json"):
        for p in load(D / fn)["places"]:
            for b in base:
                if abs(p["lat"] - b["lat"]) < .1 and abs(p["lon"] - b["lon"]) < .14 and norm(p["n"]) == norm(b["n"]):
                    raise AssertionError(f"duplicate town label: {p['n']} / {b['n']}")
    print("test_zoom_roads: OK")
    return 0

if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as e:
        print("test_zoom_roads: FAIL", e, file=sys.stderr)
        sys.exit(1)
