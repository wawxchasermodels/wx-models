#!/usr/bin/env python3
"""Zoomable pan & pinch-zoom overlay alignment guard (Benjamin 01-01-2027 3:08 PM PT:
"When I move around the map, elements on the map flicker instead of staying in place and looking smooth").

Measures frame-by-frame alignment during simulated pan and pinch-zoom gestures on desktop (1440x900)
and emulated phone (390x844, touch) with Counties ON:
  - road_offset_px: painted camera delta between main map and any separate #rmap road canvas (must be 0 px; #rmap must not exist)
  - town_offset_px: pixel offset between visible #towns .tw.on transform and map.project([lon, lat])
  - county_offset_px: pixel offset between visible #counties .cn transform and map.project([lon, lat])
  - town_flicker / county_flicker: visibility or slide-offset churn while a gesture is active (must be 0)
  - no blank flashes (towns stay visible mid-gesture)

Usage: zoom_pan_align_guard.py <site url> [--json PATH] [--save-strip DIR]
# GUARD: key=zoom_pan_align trigger=NEED_ZOOM_TOWNS limit=registry viewports=1440x900,390x844 upstream=none browser=shared fixed-wait-ok: simulated drag/pinch gestures step across animation frames
"""
import asyncio, sys, os, json, math, time
from urllib.parse import urlparse

sys.path.insert(0, "/workspace/qa_realpreview_20261031")
import qa
sys.path.insert(0, "/workspace/studio_refresh_qa")
try:
    import guard_report
    _ARGV, JSON_OUT = guard_report.pop_json_arg(sys.argv[1:])
    sys.argv = sys.argv[:1] + _ARGV
except Exception:
    guard_report = None
    JSON_OUT = None

from playwright.async_api import async_playwright

STRIP_DIR = None
args = []
i = 1
while i < len(sys.argv):
    if sys.argv[i] == "--save-strip" and i + 1 < len(sys.argv):
        STRIP_DIR = sys.argv[i + 1]
        i += 2
    else:
        args.append(sys.argv[i])
        i += 1

B = args[0].rstrip("/")
HOST = urlparse(B).hostname
LOCAL = os.environ.get("OVERRIDE_SITE")

CASES = [
    ("desktop", {"width": 1440, "height": 900}, False),
    ("phone", {"width": 390, "height": 844}, True),
]

INSTALL_PROBE_JS = r"""() => {
  const m = window.__map;
  if (!m) return false;
  if (window.__panProbeInstalled) return true;
  window.__panProbeInstalled = true;

  const parseT3d = tr => {
    if (!tr || tr === "none") return null;
    let m3 = tr.match(/translate3d\(\s*([-\d.]+)px\s*,\s*([-\d.]+)px/);
    if (m3) return [parseFloat(m3[1]), parseFloat(m3[2])];
    let mm = tr.match(/matrix\(([^)]+)\)/);
    if (mm) {
      const p = mm[1].split(",").map(Number);
      if (p.length >= 6) return [p[4], p[5]];
    }
    return null;
  };

  // Load town & county coords from DOM / globals / fetch cache
  const townCoords = new Map();
  const countyCoords = new Map();
  window.__panProbe = {
    active: false,
    samples: [],
    mapPainted: null,
    rmPainted: null,
    townFlickers: 0,
    countyFlickers: 0,
    prevTownOn: null,
    prevCountyOn: null,
    prevTownShift: null,
    setTownCoords(arr) { townCoords.clear(); for (const [n, lon, lat] of arr) { const a = townCoords.get(n) || []; a.push([lon, lat]); townCoords.set(n, a); } },
    setCountyCoords(arr) { countyCoords.clear(); for (const [n, lon, lat] of arr) countyCoords.set(n, [lon, lat]); },
    start() {
      this.active = true;
      this.samples = [];
      this.townFlickers = 0;
      this.countyFlickers = 0;
      this.prevTownOn = null;
      this.prevCountyOn = null;
      this.prevTownShift = null;
    },
    stop() {
      this.active = false;
      return {
        frames: this.samples.length,
        rmapExists: !!document.getElementById("rmap"),
        maxRoadOff: this.samples.reduce((a, s) => Math.max(a, s.roadOff), 0),
        maxTownOff: this.samples.reduce((a, s) => Math.max(a, s.townOff), 0), worstTown: this.worstTown || "",
        maxCountyOff: this.samples.reduce((a, s) => Math.max(a, s.countyOff), 0),
        minTownsShown: this.samples.length ? this.samples.reduce((a, s) => Math.min(a, s.townsShown), 9999) : 0,
        maxCountiesShown: this.samples.reduce((a, s) => Math.max(a, s.countiesShown), 0),
        townFlickers: this.townFlickers,
        countyFlickers: this.countyFlickers,
      };
    }
  };

  // Measure painted lag of any separate #rmap canvas if present
  const projAt = (lon, lat, cam, W, H) => {
    const world = 512 * Math.pow(2, cam.z);
    const toX = lo => ((lo + 180) / 360) * world;
    const toY = la => {
      const s = Math.sin(la * Math.PI / 180);
      return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * world;
    };
    return [W / 2 + (toX(lon) - toX(cam.lng)), H / 2 + (toY(lat) - toY(cam.lat))];
  };

  const snapCam = mp => {
    const c = mp.getCenter();
    return { lng: c.lng, lat: c.lat, z: mp.getZoom() };
  };

  // Track last painted camera of main map
  m.on("render", () => {
    const pr = window.__panProbe;
    pr.mapPainted = snapCam(m);
    if (!pr.active) return;

    const W = m.getContainer().clientWidth, H = m.getContainer().clientHeight;
    let roadOff = 0;
    const rmEl = document.getElementById("rmap");
    if (rmEl) {
      // On old code with separate #rmap, rm.jumpTo() schedules rm repaint for NEXT rAF,
      // so during map's render event, rm's painted frame is still pr.rmPainted (the previous frame's camera).
      if (pr.rmPainted) {
        const c = pr.mapPainted;
        const p1 = projAt(c.lng, c.lat, pr.mapPainted, W, H);
        const p2 = projAt(c.lng, c.lat, pr.rmPainted, W, H);
        // Also check a corner point 150px off center to catch zoom-scale lag!
        const dLon = (150 / (512 * Math.pow(2, c.z))) * 360;
        const q1 = projAt(c.lng + dLon, c.lat, pr.mapPainted, W, H);
        const q2 = projAt(c.lng + dLon, c.lat, pr.rmPainted, W, H);
        roadOff = Math.max(Math.hypot(p1[0] - p2[0], p1[1] - p2[1]), Math.hypot(q1[0] - q2[0], q1[1] - q2[1]));
      }
      // Schedule update of pr.rmPainted on the next frame to match rm's async repaint timing
      const snapNow = snapCam(m);
      requestAnimationFrame(() => { pr.rmPainted = snapNow; });
    }

    // Measure town offsets synchronously right after map.render (microtask so all render listeners have run!)
    queueMicrotask(() => {
      if (!pr.active) return;
      let maxTownOff = 0, townsShown = 0;
      const curTownOn = new Set();
      const curTownShift = new Map();
      for (const el of document.querySelectorAll("#towns .tw.on")) {
        const nmEl = el.querySelector(".lab .nm");
        if (!nmEl) continue;
        const name = nmEl.textContent;
        curTownOn.add(name);
        townsShown++;
        const lab = el.querySelector(".lab");
        if (lab) {
          const dx = lab.style.getPropertyValue("--dx") || "0px";
          const dy = lab.style.getPropertyValue("--dy") || "0px";
          curTownShift.set(name, dx + "," + dy);
        }
        if (el.classList.contains("poi")) continue;
        const coords = townCoords.get(name);
        if (!coords) continue;
        const tr = parseT3d(el.style.transform);
        if (!tr) continue;
        let bestD = Infinity, bestP = null;
        for (const c of coords) {
          const p = m.project(c);
          const d0 = Math.hypot(tr[0] - p.x, tr[1] - p.y);
          if (d0 < bestD) { bestD = d0; bestP = p; }
        }
        if (!bestP || bestP.x < 10 || bestP.x > W - 10 || bestP.y < 10 || bestP.y > H - 10) continue;
        const d = bestD;
        if (d > maxTownOff) { maxTownOff = d; pr.worstTown = name + "@" + d.toFixed(1); }
      }

      if (pr.prevTownOn) {
        for (const n of curTownOn) if (!pr.prevTownOn.has(n)) pr.townFlickers++;
        for (const n of pr.prevTownOn) if (!curTownOn.has(n)) pr.townFlickers++;
        for (const [n, sh] of curTownShift) {
          if (pr.prevTownShift.has(n) && pr.prevTownShift.get(n) !== sh) pr.townFlickers++;
        }
      }
      pr.prevTownOn = curTownOn;
      pr.prevTownShift = curTownShift;

      let maxCountyOff = 0, countiesShown = 0;
      const curCountyOn = new Set();
      for (const el of document.querySelectorAll("#counties .cn")) {
        const tr = parseT3d(el.style.transform);
        if (!tr || tr[0] < -5000) continue;
        const name = el.textContent;
        curCountyOn.add(name);
        countiesShown++;
        const coord = countyCoords.get(name);
        if (!coord) continue;
        const p = m.project(coord);
        if (p.x < 10 || p.x > W - 10 || p.y < 10 || p.y > H - 10) continue;
        const rect = el.getBoundingClientRect();
        const cx = tr[0] + rect.width / 2;
        const cy = tr[1] + rect.height / 2;
        const d = Math.hypot(cx - p.x, cy - p.y);
        if (d > maxCountyOff) maxCountyOff = d;
      }

      if (pr.prevCountyOn) {
        for (const n of curCountyOn) if (!pr.prevCountyOn.has(n)) pr.countyFlickers++;
        for (const n of pr.prevCountyOn) if (!curCountyOn.has(n)) pr.countyFlickers++;
      }
      pr.prevCountyOn = curCountyOn;

      pr.samples.push({
        t: performance.now(),
        roadOff,
        townOff: maxTownOff,
        countyOff: maxCountyOff,
        townsShown,
        countiesShown,
      });
    });
  });

  // Seed rmPainted when idle
  pr_seed: {
    window.__panProbe.rmPainted = snapCam(m);
  }
  return true;
}"""

def make_strip(img_paths, out_path):
    from PIL import Image, ImageDraw
    imgs = [Image.open(p) for p in img_paths]
    w, h = imgs[0].size
    strip = Image.new("RGB", (w * len(imgs), h), (17, 19, 22))
    draw = ImageDraw.Draw(strip)
    for idx, im in enumerate(imgs):
        strip.paste(im, (idx * w, 0))
        if idx > 0:
            draw.line([(idx * w, 0), (idx * w, h)], fill=(255, 255, 255), width=2)
    strip.save(out_path, quality=88)
    for im in imgs:
        im.close()
    for p in img_paths:
        try: os.remove(p)
        except Exception: pass

async def run_case(browser, name, vp, mobile):
    ctx = await browser.new_context(
        viewport=vp,
        is_mobile=mobile,
        has_touch=mobile,
        device_scale_factor=2 if mobile else 1,
    )
    # Only send Access headers to the target site host, never to third-party hosts
    if LOCAL:
        import mimetypes
        async def serve_local(route):
            u = urlparse(route.request.url)
            rel = u.path.lstrip("/")
            if rel in ("slayers/zoom/embed", "slayers/zoom/embed.html", "slayers/zoom/embed.js", "slayers/zoom/counties.js", "viewer.js"):
                fp = os.path.join(LOCAL, rel + ".html" if rel == "slayers/zoom/embed" else rel)
                if os.path.isfile(fp):
                    ct = "application/javascript" if fp.endswith((".js", ".mjs")) else (mimetypes.guess_type(fp)[0] or "application/octet-stream")
                    await route.fulfill(status=200, content_type=ct, body=open(fp, "rb").read(), headers={"cache-control": "no-store"})
                    return
            await qa.add_hdr(route)
        await ctx.route(f"https://{HOST}/**", serve_local)
    else:
        await ctx.route(f"https://{HOST}/**", qa.add_hdr)
    pg = await ctx.new_page()
    log = {}
    qa.watch(pg, log)

    url = f"{B}/?view=zoomable"
    await pg.goto(url, wait_until="domcontentloaded", timeout=45000)

    # Wait for Zoomable iframe, map, weather, roads, and counties to load
    await pg.wait_for_function(
        """() => {
          const fr = document.querySelector('iframe');
          if (!fr || !fr.contentWindow) return false;
          const w = fr.contentWindow;
          return !!(w.__zoomReady && w.__zoomState && w.__zoomState.ready && w.__roadsOK && w.__zoomCountiesState && w.__zoomCountiesState().loaded);
        }""",
        timeout=45000,
    )

    fr = pg.frames[1] if len(pg.frames) > 1 else pg.main_frame
    for f_ in pg.frames:
        if "slayers/zoom/embed" in f_.url:
            fr = f_
            break

    # Ensure Counties checkbox is ON and zoom into Puget Sound (~z 8.2) so coastlines, roads, shields, towns, and county names are all visible
    await fr.evaluate("""() => {
      if (window.__zoomCountiesSet) window.__zoomCountiesSet(true);
      window.__map.jumpTo({ center: [-122.8, 47.6], zoom: 8.4 });
    }""")
    await fr.wait_for_function(
        """() => {
          const cs = window.__zoomCountiesState && window.__zoomCountiesState();
          const tw = document.querySelectorAll('#towns .tw.on').length;
          return !!(cs && cs.on && cs.shown.length >= 1 && tw >= 1);
        }""",
        timeout=20000,
    )
    await asyncio.sleep(0.4)  # fixed-wait-ok: allow idle tile/label settle before gesture

    # Install probe & feed exact town + county coordinates from the iframe's fetched data
    await fr.evaluate(INSTALL_PROBE_JS)
    await fr.evaluate("""async () => {
      const [tRes, pmRes, cRes] = await Promise.all([
        fetch("data/towns.json").then(r => r.json()).catch(() => ({ towns: [] })),
        fetch("data/places_more.json?v=20261227r6").then(r => r.json()).catch(() => ({ places: [] })),
        fetch("data/counties.json?v=20270101county1").then(r => r.json()).catch(() => ({ labels: [] })),
      ]);
      const tArr = [];
      for (const t of (tRes.towns || [])) tArr.push([t.n, t.lon, t.lat]);
      for (const t of (pmRes.places || [])) if (t.lon != null) tArr.push([t.n, t.lon, t.lat]);
      window.__panProbe.setTownCoords(tArr);
      const cArr = (cRes.labels || []).map(([n, lon, lat]) => [n, lon, lat]);
      window.__panProbe.setCountyCoords(cArr);
    }""")

    # Locate map iframe box on parent page
    iframe_box = await pg.locator("iframe").first.bounding_box()
    cx = iframe_box["x"] + iframe_box["width"] * 0.5
    cy = iframe_box["y"] + iframe_box["height"] * 0.5

    # ---- Gesture 1: Pan (mouse drag on desktop, drag/pan on phone)
    await fr.evaluate("() => window.__panProbe.start()")
    pan_shots = []
    if mobile:
        # Use CDP touch events for realistic mobile pan
        cdp = await ctx.new_cdp_session(pg)
        await cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": cx + 60, "y": cy}]})
        steps = 16
        for s in range(1, steps + 1):
            nx = cx + 60 - (140 * s / steps)
            ny = cy - (50 * s / steps)
            await cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": nx, "y": ny}]})
            await asyncio.sleep(0.025)  # fixed-wait-ok: step touch gesture across animation frames
            if STRIP_DIR and s in (4, 8, 12, 16):
                p = os.path.join(STRIP_DIR, f"_tmp_{name}_pan_{s}.png")
                await pg.screenshot(path=p, clip=iframe_box)
                pan_shots.append(p)
        await cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    else:
        await pg.mouse.move(cx + 120, cy)
        await pg.mouse.down()
        steps = 16
        for s in range(1, steps + 1):
            nx = cx + 120 - (240 * s / steps)
            ny = cy - (80 * s / steps)
            await pg.mouse.move(nx, ny)
            await asyncio.sleep(0.025)  # fixed-wait-ok: step mouse drag across animation frames
            if STRIP_DIR and s in (4, 8, 12, 16):
                p = os.path.join(STRIP_DIR, f"_tmp_{name}_pan_{s}.png")
                await pg.screenshot(path=p, clip=iframe_box)
                pan_shots.append(p)
        await pg.mouse.up()

    pan_res = await fr.evaluate("() => window.__panProbe.stop()")
    if STRIP_DIR and pan_shots:
        make_strip(pan_shots, os.path.join(STRIP_DIR, f"{name}_pan_strip.jpg"))

    # Reset back to Puget Sound and settle before pinch/zoom gesture
    await fr.evaluate("() => window.__map.jumpTo({ center: [-122.8, 47.6], zoom: 8.4 })")
    await asyncio.sleep(0.55)  # fixed-wait-ok: settle between pan and pinch gestures

    # ---- Gesture 2: Pinch-zoom (two-finger pinch on phone, wheel zoom on desktop)
    await fr.evaluate("() => window.__panProbe.start()")
    pinch_shots = []
    if mobile:
        cdp = await ctx.new_cdp_session(pg)
        d0 = 40
        await cdp.send("Input.dispatchTouchEvent", {
            "type": "touchStart",
            "touchPoints": [{"id": 1, "x": cx - d0, "y": cy}, {"id": 2, "x": cx + d0, "y": cy}],
        })
        steps = 16
        for s in range(1, steps + 1):
            d = d0 + (95 * s / steps)
            await cdp.send("Input.dispatchTouchEvent", {
                "type": "touchMove",
                "touchPoints": [{"id": 1, "x": cx - d, "y": cy}, {"id": 2, "x": cx + d, "y": cy}],
            })
            await asyncio.sleep(0.025)  # fixed-wait-ok: step pinch gesture across animation frames
            if STRIP_DIR and s in (4, 8, 12, 16):
                p = os.path.join(STRIP_DIR, f"_tmp_{name}_pinch_{s}.png")
                await pg.screenshot(path=p, clip=iframe_box)
                pinch_shots.append(p)
        await cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    else:
        await pg.mouse.move(cx, cy)
        steps = 12
        for s in range(1, steps + 1):
            await pg.mouse.wheel(0, -120)
            await asyncio.sleep(0.03)  # fixed-wait-ok: step wheel zoom across animation frames
            if STRIP_DIR and s in (3, 6, 9, 12):
                p = os.path.join(STRIP_DIR, f"_tmp_{name}_pinch_{s}.png")
                await pg.screenshot(path=p, clip=iframe_box)
                pinch_shots.append(p)

    pinch_res = await fr.evaluate("() => window.__panProbe.stop()")
    if STRIP_DIR and pinch_shots:
        make_strip(pinch_shots, os.path.join(STRIP_DIR, f"{name}_pinch_strip.jpg"))

    # Verify idle settle after gesture ends (counties & towns re-declutter cleanly)
    await asyncio.sleep(0.55)  # fixed-wait-ok: allow moveend idle declutter to settle
    idle_state = await fr.evaluate("""() => ({
      roadsOK: !!window.__roadsOK,
      rmapExists: !!document.getElementById("rmap"),
      townsShown: document.querySelectorAll("#towns .tw.on").length,
      countiesShown: (window.__zoomCountiesState && window.__zoomCountiesState().shown.length) || 0,
      hasRdsLayer: !!(window.__map && window.__map.getLayer && window.__map.getLayer("rds-interstate")),
    })""")

    await ctx.close()
    return {"case": name, "pan": pan_res, "pinch": pinch_res, "idle": idle_state, "errors": log["pageerror"]}

async def main():
    t0 = time.time()
    if STRIP_DIR:
        os.makedirs(STRIP_DIR, exist_ok=True)
    fails = []
    results = []
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True, args=["--use-gl=angle", "--use-angle=swiftshader", "--enable-webgl"])
        for name, vp, mobile in CASES:
            r = await run_case(browser, name, vp, mobile)
            results.append(r)
            for gname in ("pan", "pinch"):
                g = r[gname]
                ok = True
                reasons = []
                if g["rmapExists"]:
                    ok = False; reasons.append("separate #rmap exists")
                if g["maxRoadOff"] > 1.0:
                    ok = False; reasons.append(f"roadOff={g['maxRoadOff']:.1f}px>1.0")
                if g["maxTownOff"] > 1.5:
                    ok = False; reasons.append(f"townOff={g['maxTownOff']:.1f}px>1.5")
                if g["maxCountyOff"] > 1.5:
                    ok = False; reasons.append(f"countyOff={g['maxCountyOff']:.1f}px>1.5")
                if g["townFlickers"] > 0:
                    ok = False; reasons.append(f"townFlickers={g['townFlickers']}")
                if g["countyFlickers"] > 0:
                    ok = False; reasons.append(f"countyFlickers={g['countyFlickers']}")
                if g["frames"] < 3:
                    ok = False; reasons.append(f"frames={g['frames']}<3")
                if g["minTownsShown"] < 1:
                    ok = False; reasons.append("blank flash (towns=0)")
                tag = "OK  " if ok else "FAIL"
                print(f"{tag} {name} {gname}: frames={g['frames']} rmap={g['rmapExists']} roadOff={g['maxRoadOff']:.2f}px townOff={g['maxTownOff']:.2f}px countyOff={g['maxCountyOff']:.2f}px townFlicker={g['townFlickers']} countyFlicker={g['countyFlickers']} minTowns={g['minTownsShown']}" + (f" ({'; '.join(reasons)})" if reasons else ""))
                if not ok:
                    fails.append(f"{name}/{gname}: {'; '.join(reasons)}")
            if not r["idle"]["roadsOK"] or not r["idle"]["hasRdsLayer"]:
                fails.append(f"{name}/idle: roadsOK={r['idle']['roadsOK']} hasRdsLayer={r['idle']['hasRdsLayer']}")
            if r["errors"]:
                fails.append(f"{name}/pageerror: {r['errors'][0]}")
        await browser.close()

    dt = time.time() - t0
    if JSON_OUT:
        with open(JSON_OUT, "w") as fp:
            json.dump({"ok": not fails, "elapsed_s": round(dt, 2), "results": results, "fails": fails}, fp, indent=2)
    print(f"zoom_pan_align_guard: {'PASS' if not fails else 'FAIL'} in {dt:.1f}s ({len(fails)} fail(s))")
    sys.exit(0 if not fails else 1)

if __name__ == "__main__":
    asyncio.run(main())
