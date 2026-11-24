#!/usr/bin/env python3
"""Fast regression: Wind surge hover readout, Details (hovered/now + peak forecast), and ON chip style."""
from __future__ import annotations
import re, sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
TIDE_JS = HERE / "site" / "tide" / "tide.js"
TIDE_HTML = HERE / "site" / "tide" / "index.html"


def fail(msg):
    print("test_tide_wind_surge_display: FAIL", msg, file=sys.stderr)
    return 1


def peak(series, now):
    best = None
    for t, w in series:
        if t < now or w is None:
            continue
        if best is None or w > best[1] + 1e-12 or (abs(w - best[1]) <= 1e-12 and t < best[0]):
            best = (t, w)
    return best


def main():
    if not TIDE_JS.exists() or not TIDE_HTML.exists():
        return fail("missing tide.js or index.html")
    js = TIDE_JS.read_text()
    html = TIDE_HTML.read_text()

    for needle, msg in [
        ("function windAt(t)", "tide.js must define windAt"),
        ("function peakForecastWind(fromT)", "tide.js must define peakForecastWind"),
        ("function readout(t)", "tide.js must define readout"),
        ('lab: "Wind surge"', "readout must add a Wind surge row"),
        ("if (T.wind)", "Wind surge hover row is gated on the chip"),
        ('Wind surge (hovered)', "fillDetails must show hovered wind surge"),
        ('Wind surge (now)', "fillDetails must show current wind surge when not hovering"),
        ('Peak forecast wind surge', "fillDetails must show peak forecast wind surge"),
        ("fillDetails();", "readout/clearHover must refresh Details"),
        ("tide.js?v=20261123wndux2", "index.html must cache-bust the new tide.js"),
    ]:
        # tide.js?v is in html, others in js or html
        if needle not in js and needle not in html:
            return fail(msg)

    # Distinct ON style for the Wind surge chip (not the generic pressed chip).
    if "#windtog[aria-pressed=\"true\"]" not in html:
        return fail("index.html must style #windtog ON distinctly")
    m_on = re.search(r"#windtog\[aria-pressed=\"true\"\]\{([^}]+)\}", html)
    m_off = re.search(r"#windtog\[aria-pressed=\"false\"\]\{([^}]+)\}", html)
    m_gen = re.search(r"#bar button\.chip\[aria-pressed=\"true\"\]\{([^}]+)\}", html)
    if not m_on or not m_off:
        return fail("missing #windtog ON/OFF CSS rules")
    if "ffb02e" not in m_on.group(1) and "#ffb02e" not in m_on.group(1):
        return fail("Wind surge ON chip should use the amber conditional color so it is obvious")
    if m_on.group(1) == m_off.group(1):
        return fail("Wind surge ON and OFF chip styles must differ")
    if m_gen and m_on.group(1) == m_gen.group(1):
        return fail("Wind surge ON style must be more distinct than the generic pressed chip")


    if "interp(D.condOn, t)" not in js or "interp(D.condOff, t)" not in js:
        return fail("windAt must fall back to Conditional-on minus Conditional-off when R2 parts are sparse")

    # peakForecastWind contract: later higher peak wins; ties keep the earlier time.
    now = 100
    series = [(80, 0.2), (120, 0.5), (180, 1.26), (240, 0.9), (300, 1.26)]
    got = peak(series, now)
    if got != (180, 1.26):
        return fail(f"peak helper expected (180, 1.26), got {got}")
    if peak([(80, 2.0), (120, 0.1)], now) != (120, 0.1):
        return fail("peak must ignore times before now")
    if peak([(80, 2.0)], now) is not None:
        return fail("peak must be None when every point is in the past")

    if "function clearHover() { hoverT = null" not in js or "fillDetails()" not in js.split("function clearHover")[1][:200]:
        return fail("clearHover must refresh Details after the hover ends")

    print("test_tide_wind_surge_display: ok")
    return 0


if __name__ == "__main__":
    sys.exit(main())
