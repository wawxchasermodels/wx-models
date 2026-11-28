#!/usr/bin/env python3
"""Peak-gust (and other data-readout) pills must never overlap Studio or map-page
credit lines. Credits stay fully inside the frame and at least 11 px. On Studio
the peak-gust pill sits under the color bar, left-aligned with the bar's left
edge, still clear of credits / the bar / logos. Benjamin t3444u / t3449u
2026-11-28: first the 16:9 "Peak gust: 62 mph" sat on the bottom-right license
credits; then it was tucked under the key at the left end of the bar.

Compared against: studio_alignment_guard (frame position only), town_anchor_guard
(label vs geography), label_sharpness_guard (text backing / Coast font / wawide
camera). None of those check readout-vs-credits overlap.

Usage: readout_credits_guard.py <site url> [shotdir]
Exit 0 = PASS, 1 = FAIL. Failures always_block.

# GUARD: key=readout_credits trigger=NEED_READOUT_CREDIT limit=registry viewports=1920x1080 upstream=none browser=shared
"""
from __future__ import annotations
import asyncio, sys, time
from pathlib import Path

sys.path.insert(0, "/workspace/studio_refresh_qa")
try:
    import guard_report, guard_lock
    ARGV, JSON_OUT = guard_report.pop_json_arg(sys.argv[1:])
except Exception:
    ARGV = [a for a in sys.argv[1:] if a != "--json"]
    JSON_OUT = None
    guard_report = None
    guard_lock = None

ARGS = [a for a in ARGV if not a.startswith("--")]
B = ARGS[0].rstrip("/") if ARGS else ""
SHOT = ARGS[1] if len(ARGS) > 1 else None

sys.path.insert(0, "/workspace/qa_realpreview_20261031")
import qa
from playwright.async_api import async_playwright

# GUARD: key=readout_credits trigger=NEED_READOUT_CREDIT limit=registry viewports=1920x1080 upstream=none browser=shared

fails = []
GAP = 8  # px; page uses 10. A slightly looser check still catches a touch or cover.
ASPECTS = [("h", 1920, 1080, "16:9"), ("v", 1080, 1920, "9:16"),
           ("h", 1080, 1350, "4:5"), ("h", 1080, 1080, "1:1")]


def rec(msg):
    fails.append(msg)
    print("FAIL", msg, flush=True)


def overlap(a, b, gap=GAP):
    if not a or not b:
        return False
    return (a["x"] - gap < b["x"] + b["w"] and a["x"] + a["w"] + gap > b["x"]
            and a["y"] - gap < b["y"] + b["h"] and a["y"] + a["h"] + gap > b["y"])


def inside(box, W, H, pad=2):
    if not box:
        return False
    return (box["x"] >= -pad and box["y"] >= -pad
            and box["x"] + box["w"] <= W + pad and box["y"] + box["h"] <= H + pad)


def check_chrome(tag, ch, need_peak=True, min_credit_fs=11):
    if not ch:
        rec(f"{tag}: no chrome boxes")
        return
    W, H = ch.get("W"), ch.get("H")
    credits = ch.get("credits") or []
    peak = ch.get("peak")
    if not credits:
        rec(f"{tag}: missing credit lines")
        return
    for i, c in enumerate(credits):
        if not inside(c, W, H):
            rec(f"{tag}: credit {i} {c.get('text')!r} is outside the frame ({c} W={W} H={H})")
        fs = c.get("fs")
        if fs is not None and fs < min_credit_fs:
            rec(f"{tag}: credit {i} font {fs}px is below {min_credit_fs}px ({c.get('text')!r})")
        if (c.get("w") or 0) < 8 or (c.get("h") or 0) < 6:
            rec(f"{tag}: credit {i} box is too small to be legible ({c})")
    if need_peak:
        if not peak:
            rec(f"{tag}: peak gust readout is missing")
            return
        if not inside(peak, W, H):
            rec(f"{tag}: peak readout is outside the frame ({peak})")
        for i, c in enumerate(credits):
            if overlap(peak, c):
                rec(f"{tag}: peak {peak} overlaps credit {i} {c.get('text')!r} {c}")
        bar = ch.get("bar")
        if bar and overlap(peak, bar):
            rec(f"{tag}: peak {peak} overlaps the color bar {bar}")
        # 11-28 t3449u: tucked under the key, left-aligned with the bar's left edge.
        # Overlap checks above are unchanged; these only pin the expected slot.
        if bar and bar.get("h"):
            if peak["y"] + 1 < bar["y"] + bar["h"]:
                rec(f"{tag}: peak is not under the color bar (peak {peak} bar {bar})")
            if abs(peak["x"] - bar["x"]) > 8:
                rec(f"{tag}: peak is not left-aligned with the color bar (peak.x={peak['x']} bar.x={bar['x']})")
    elif peak:
        rec(f"{tag}: peak readout shown on a non-gust product ({peak})")


async def latest_run(page, model):
    return await page.evaluate("""(m) => {
      const man = (typeof S!=='undefined' && S.man) || null;
      const runs = man && man.runs && man.runs[m];
      return runs && runs.length ? (m + '/' + runs[runs.length - 1]) : null;
    }""", model)


async def wait_drawn(page, timeout=120000):
    await page.wait_for_function("() => window.__studio || (window.__drawn && !String(window.__drawn).endsWith('~'))", timeout=timeout)


async def studio_case(ctx, run, shotdir):
    page = await ctx.new_page()
    log = {}
    qa.watch(page, log)
    url = f"{B}/studio.html?run={run}&prod=gust10&view=pnw&studio=1"
    await page.goto(url, wait_until="load", timeout=90000)
    try:
        await wait_drawn(page)
    except Exception as e:
        rec(f"studio gust/pnw: map did not draw ({e})")
        await page.close()
        return
    chrome = await page.evaluate("() => window.__studioChrome || null")
    if not chrome or not chrome.get("h") or not chrome.get("v"):
        rec("studio gust/pnw: missing __studioChrome hook (readout vs credits layout is not published)")
        if shotdir:
            await page.screenshot(path=str(Path(shotdir) / "studio_gust_pnw_page.png"), full_page=False)
        await page.close()
        return
    check_chrome("studio 16:9 gust/pnw", chrome.get("h"), need_peak=True)
    check_chrome("studio 9:16 gust/pnw", chrome.get("v"), need_peak=True)
    if shotdir:
        Path(shotdir).mkdir(parents=True, exist_ok=True)
        for kid, name in (("ch", "studio_16x9_gust_pnw.png"), ("cv", "studio_9x16_gust_pnw.png")):
            el = page.locator(f"#{kid}")
            if await el.count():
                await el.screenshot(path=str(Path(shotdir) / name))

    # Other aspects, in-page (no reload): 4:5, 1:1, plus the native sizes already checked.
    for k, W, H, label in ASPECTS:
        if (k, W, H) in (("h", 1920, 1080), ("v", 1080, 1920)):
            continue
        try:
            ch = await page.evaluate("""async ({k, W, H}) => {
              if (typeof window.__studioLayoutTest !== 'function') return { err: 'no __studioLayoutTest' };
              return await window.__studioLayoutTest(k, W, H);
            }""", {"k": k, "W": W, "H": H})
        except Exception as e:
            rec(f"studio {label}: layout test threw ({e})")
            continue
        if not ch or ch.get("err"):
            rec(f"studio {label}: layout test failed ({ch})")
            continue
        check_chrome(f"studio {label} gust/pnw", ch, need_peak=True)

    # Long readout string still clear of credits on 16:9 and 9:16.
    try:
        long_ch = await page.evaluate("""async () => {
          if (typeof window.__studioLayoutTest !== 'function') return { err: 'no __studioLayoutTest' };
          window.__studioPeakLabel = 'Peak gust: 188 mph';
          const h = await window.__studioLayoutTest('h');
          const v = await window.__studioLayoutTest('v');
          window.__studioPeakLabel = null;
          await window.__studioLayoutTest('h');
          await window.__studioLayoutTest('v');
          return { h, v };
        }""")
        if (long_ch or {}).get("err"):
            rec(f"studio long readout: layout test failed ({long_ch})")
        else:
            check_chrome("studio 16:9 long readout", (long_ch or {}).get("h"), need_peak=True)
            check_chrome("studio 9:16 long readout", (long_ch or {}).get("v"), need_peak=True)
            if (long_ch or {}).get("h") and "188" not in str(((long_ch or {}).get("h") or {}).get("peak") or {}):
                rec(f"studio 16:9 long readout: label was not applied ({(long_ch or {}).get('h')})")
    except Exception as e:
        rec(f"studio long readout: threw ({e})")

    # Zoomed 16:9 crop: pill stays in the chrome slot (not baked into the map), still clear.
    try:
        zch = await page.evaluate("""async () => {
          if (typeof window.__studioLayoutTest !== 'function') return { err: 'no __studioLayoutTest' };
          return await window.__studioLayoutTest('h', 0, 0, { zoom: 1.8 });
        }""")
        if (zch or {}).get("err"):
            rec(f"studio zoom: layout test failed ({zch})")
        else:
            check_chrome("studio 16:9 zoom 1.8 gust/pnw", zch, need_peak=True)
    except Exception as e:
        rec(f"studio zoom: threw ({e})")

    await page.close()


async def map_case(ctx, run, shotdir):
    page = await ctx.new_page()
    log = {}
    qa.watch(page, log)
    url = f"{B}/?run={run}&prod=gust10&view=pnw"
    await page.goto(url, wait_until="load", timeout=90000)
    try:
        await page.wait_for_function("() => window.__drawn && !String(window.__drawn).endsWith('~')", timeout=120000)
    except Exception as e:
        rec(f"map gust/pnw: map did not draw ({e})")
        if shotdir:
            await page.screenshot(path=str(Path(shotdir) / "map_gust_pnw_page.png"), full_page=False)
        await page.close()
        return
    ch = await page.evaluate("() => window.__viewerChrome || null")
    if not ch:
        rec("map gust/pnw: missing __viewerChrome hook (readout vs credits layout is not published)")
        if shotdir:
            await page.screenshot(path=str(Path(shotdir) / "map_gust_pnw_page.png"), full_page=False)
        await page.close()
        return
    peak, credits = ch.get("peak"), ch.get("credits") or []
    LW, LH = ch.get("LW"), ch.get("LH")
    if not credits:
        rec("map gust/pnw: missing credit lines")
    if not peak:
        rec("map gust/pnw: peak gust readout is missing")
    else:
        for i, c in enumerate(credits):
            if overlap(peak, c):
                rec(f"map gust/pnw: peak {peak} overlaps credit {i} {c.get('text')!r} {c}")
        if LW and LH and not inside(peak, LW, LH, pad=4):
            rec(f"map gust/pnw: peak is outside the figure ({peak} {LW}x{LH})")
        for i, c in enumerate(credits):
            if LW and LH and not inside(c, LW, LH, pad=4):
                rec(f"map gust/pnw: credit {i} is outside the figure ({c})")
    if shotdir:
        Path(shotdir).mkdir(parents=True, exist_ok=True)
        el = page.locator("#map")
        if await el.count():
            await el.screenshot(path=str(Path(shotdir) / "map_gust_pnw.png"))
    await page.close()


async def main():
    if not B:
        rec("no site url")
        return
    async with async_playwright() as p:
        br = await p.chromium.launch(args=["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
        ctx = await br.new_context(viewport={"width": 1920, "height": 1080}, device_scale_factor=2)
        await ctx.route(B + "/**", qa.add_hdr)
        # Discover the newest IFS run from a blank page, then a fresh context per case.
        boot = await ctx.new_page()
        await boot.goto(B + "/", wait_until="load", timeout=90000)
        try:
            await boot.wait_for_function("() => typeof S!=='undefined' && S.man && S.man.runs", timeout=90000)
        except Exception as e:
            rec(f"site did not load a manifest: {e}")
            await br.close()
            return
        run = await latest_run(boot, "ifs")
        await boot.close()
        if not run:
            rec("no IFS run listed")
            await br.close()
            return
        print(f"readout_credits_guard: run={run}", flush=True)
        # Fresh context per case (lint R3/R4).
        await ctx.close()
        ctx1 = await br.new_context(viewport={"width": 1920, "height": 1080}, device_scale_factor=2)
        await ctx1.route(B + "/**", qa.add_hdr)
        await studio_case(ctx1, run, SHOT)
        await ctx1.close()
        ctx2 = await br.new_context(viewport={"width": 1920, "height": 1080}, device_scale_factor=2)
        await ctx2.route(B + "/**", qa.add_hdr)
        await map_case(ctx2, run, SHOT)
        await ctx2.close()
        await br.close()


if guard_lock:
    guard_lock.acquire("readout_credits_guard")
try:
    t0 = time.time()
    asyncio.run(main())
    print(f"readout_credits_guard: elapsed {time.time()-t0:.1f}s", flush=True)
except SystemExit:
    raise
except Exception as e:
    rec(f"guard crashed: {type(e).__name__}: {str(e)[:300]}")

print(("\n".join("FAIL " + f for f in fails) + "\n") if fails else "", f"readout_credits_guard: {'FAILS ' + str(len(fails)) if fails else 'PASS'}")
if guard_report:
    guard_report.write(JSON_OUT, "readout_credits", B, ARGV, 1 if fails else 0,
                       [{"key": guard_report.norm(f), "always_block": True} for f in fails])
sys.exit(1 if fails else 0)
