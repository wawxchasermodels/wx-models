#!/usr/bin/env python3
"""Verify Studio town-label membership is identical across pans at a given zoom.

Usage:
  python3 label_set_pan_zoom.py URL OUTDIR [tag]
Optional env: VIEWS=wa,pnw,na  SIZES=1280x800,1920x1080  ZOOMS=1,1.5,2  MODEL=ifs PROD=gust6
"""
import asyncio, json, os, sys, time
from pathlib import Path
sys.path.insert(0, "/workspace/qa_realpreview_20261031")
import qa
from playwright.async_api import async_playwright

B = (sys.argv[1] if len(sys.argv) > 1 else "https://wx-forecast-maps.pages.dev").rstrip("/")
OUT = Path(sys.argv[2] if len(sys.argv) > 2 else "/tmp/label_set_pan_zoom")
TAG = sys.argv[3] if len(sys.argv) > 3 else "run"
OUT.mkdir(parents=True, exist_ok=True)

VIEWS_REQ = [v for v in os.environ.get("VIEWS", "wa,pnw,na").split(",") if v]
SIZES = []
for s in os.environ.get("SIZES", "1280x800,1920x1080").split(","):
    w, h = s.lower().split("x")
    SIZES.append((int(w), int(h)))
ZOOMS = [float(z) for z in os.environ.get("ZOOMS", "1,1.5,2").split(",") if z]
MODEL = os.environ.get("MODEL", "ifs")
PROD = os.environ.get("PROD", "gust6")
PANS = [
    ("origin", 0, 0),
    ("east", 280, 0),
    ("south", 0, 220),
    ("nw", -220, -180),
    ("back", 0, 0),
]

JS_VIEWS = """(want) => {
  const S_ = (typeof S !== 'undefined') ? S : {};
  const m = ((S_.run || '') + '').split('/')[0] || (new URLSearchParams(location.search).get('run') || '').split('/')[0];
  const vs = Object.keys((((S_.man || {}).models || {})[m] || {}).views || {});
  const aliases = { pnw: ['pnw','pnwt','pnwhr'], na: ['na','nam','conus','us','natl'] };
  const out = {};
  for (const w of want) {
    if (vs.includes(w)) { out[w] = w; continue; }
    const al = aliases[w] || [];
    out[w] = (al.find(a => vs.includes(a)) || null);
  }
  out._all = vs;
  return out;
}"""

JS_READY = """() => !!(window.__studioTownSrc && window.__studioTownSrc.items && window.__studioTownSrc.items.length
  && window.__studioTownKept && (window.__studioTownKept.h || window.__studioTownKept.v))"""

JS_SNAP = """() => {
  const stab = window.__studioTownStable || {};
  const kept = window.__studioTownKept || {};
  const src = window.__studioTownSrc || {};
  const out = {};
  for (const k of ['h','v']) {
    const st = stab[k] || {};
    const kp = kept[k] || {};
    const fr = (typeof getFr === 'function') ? (getFr(k) || {}) : {};
    out[k] = {
      key: st.key || kp.key || null,
      z: st.z || null,
      zoom: fr.zoom || 1,
      dx: +(fr.dx || 0), dy: +(fr.dy || 0),
      names: st.names || ((kp.names || []).map(n => n.t).sort()),
      painted: st.painted || [],
      nSrc: (src.items || []).filter(i => i.k === 't').length
    };
  }
  const S_ = (typeof S !== 'undefined') ? S : {};
  return { view: S_.view || '', pid: S_.prod || new URLSearchParams(location.search).get('prod') || '', frames: out };
}"""

async def set_zoom(pg, z):
    await pg.evaluate("""(z) => {
      const el = document.getElementById('zh');
      if (!el) return false;
      el.value = String(Math.round(z * 100));
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    }""", z)
    await pg.wait_for_timeout(200)

async def reset_frame(pg):
    btn = pg.locator("#fh button[data-a='reset']")
    if await btn.count():
        await btn.click(timeout=10000)
        await pg.wait_for_timeout(200)

async def pan_drag(pg, dx, dy):
    """dx, dy are in frame pixels on the 16:9 1920-wide canvas."""
    if not dx and not dy:
        return
    loc = pg.locator("#ch")
    box = await loc.bounding_box()
    if not box or box["width"] < 20:
        return
    scale = 1920 / box["width"]
    cx = box["x"] + box["width"] / 2
    cy = box["y"] + box["height"] / 2
    await pg.mouse.move(cx, cy)
    await pg.mouse.down()
    await pg.mouse.move(cx + dx / scale, cy + dy / scale, steps=8)
    await pg.mouse.up()
    await pg.wait_for_timeout(250)

async def shot(pg, path):
    loc = pg.locator("#ch")
    if await loc.count():
        await loc.screenshot(path=str(path), type="jpeg", quality=82)
    else:
        await pg.screenshot(path=str(path), type="jpeg", quality=82, full_page=False)

async def wait_towns(pg, timeout=90000):
    await pg.wait_for_function(JS_READY, timeout=timeout)

async def main():
    log = {"tag": TAG, "url": B, "cases": [], "fail": [], "pageerror": []}
    t0 = time.time()
    async with async_playwright() as p:
        br = await p.chromium.launch(args=["--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader"])
        for (W, H) in SIZES:
            ctx = await br.new_context(viewport={"width": W, "height": H})
            await ctx.route("**/*", qa.add_hdr)
            pg = await ctx.new_page()
            pg.on("pageerror", lambda e: log["pageerror"].append(str(e)[:300]))
            await pg.goto(B + "/", wait_until="load", timeout=90000)
            await pg.wait_for_function("() => typeof S!=='undefined' && S.man && S.man.runs", timeout=90000)
            run = await pg.evaluate("(m)=> (S.man.runs[m] && S.man.runs[m].length) ? (m+'/'+S.man.runs[m][S.man.runs[m].length-1]) : null", MODEL)
            if not run:
                log["fail"].append(f"no run for {MODEL}")
                await ctx.close(); continue
            # discover view ids once
            await pg.goto(f"{B}/studio.html?run={run}&prod={PROD}&view=wa", wait_until="load", timeout=90000)
            try:
                await pg.wait_for_function("() => window.__studio || window.__studioTownSrc || (typeof last!=='undefined' && last)", timeout=90000)
                await wait_towns(pg)
            except Exception as e:
                log["fail"].append(f"studio load failed {W}x{H}: {e}")
                await ctx.close(); continue
            vmap = await pg.evaluate(JS_VIEWS, VIEWS_REQ)
            log.setdefault("view_map", vmap)
            for want in VIEWS_REQ:
                vid = vmap.get(want) or want
                if not vid:
                    log["fail"].append(f"view {want} not in model ({vmap.get('_all')})")
                    continue
                url = f"{B}/studio.html?run={run}&prod={PROD}&view={vid}"
                print(f"LOAD {TAG} {want}({vid}) {W}x{H} {url}", flush=True)
                await pg.goto(url, wait_until="load", timeout=90000)
                try:
                    await wait_towns(pg)
                    await pg.evaluate("() => Promise.all(['600','700','800','italic 600'].map(w => document.fonts.load(w + ' 12px Montserrat')))")
                    await pg.wait_for_timeout(400)
                    if hasattr(pg, "evaluate"):
                        # force a paint after fonts
                        await pg.evaluate("() => { if (typeof render==='function') { render('h'); render('v'); } }")
                        await pg.wait_for_timeout(400)
                        await wait_towns(pg)
                except Exception as e:
                    log["fail"].append(f"{want}/{vid} {W}x{H} nodraw: {e}")
                    continue
                for z in ZOOMS:
                    sets = {}
                    painted = {}
                    snaps = []
                    await reset_frame(pg)
                    await set_zoom(pg, z)
                    for name, dx, dy in PANS:
                        if name == "origin":
                            await reset_frame(pg)
                            await set_zoom(pg, z)
                        elif name == "back":
                            await reset_frame(pg)
                            await set_zoom(pg, z)
                        else:
                            await pan_drag(pg, dx, dy)
                        try:
                            snap = await pg.evaluate(JS_SNAP)
                        except Exception as e:
                            log["fail"].append(f"{want} {W}x{H} z{z} {name} snap: {e}")
                            continue
                        snaps.append({"pan": name, "dx": dx, "dy": dy, "snap": snap})
                        fr = (snap.get("frames") or {}).get("h") or {}
                        key = tuple(fr.get("names") or [])
                        sets[name] = list(fr.get("names") or [])
                        painted[name] = list(fr.get("painted") or [])
                        if name in ("origin", "east", "back") and z in (1.0, 1.5, 2.0) and (W, H) == SIZES[0]:
                            fn = OUT / f"{TAG}_{want}_z{z}_{name}_{W}x{H}.jpg"
                            await shot(pg, fn)
                    # compare membership
                    origin = sets.get("origin") or sets.get(PANS[0][0]) or []
                    mism = []
                    for name, ns in sets.items():
                        if ns != origin:
                            only_a = sorted(set(origin) - set(ns))
                            only_b = sorted(set(ns) - set(origin))
                            mism.append({"pan": name, "n": len(ns), "n0": len(origin), "dropped": only_a, "added": only_b})
                    # painted names must be a subset of the membership set
                    subset_bad = []
                    for name, ps in painted.items():
                        extra = sorted(set(ps) - set(sets.get(name) or origin))
                        if extra: subset_bad.append({"pan": name, "extra": extra})
                    case = {
                        "view": want, "vid": vid, "size": f"{W}x{H}", "zoom": z,
                        "n_set": len(origin), "set": origin,
                        "painted_counts": {k: len(v) for k, v in painted.items()},
                        "mismatches": mism, "subset_bad": subset_bad,
                    }
                    log["cases"].append(case)
                    status = "PASS" if not mism and not subset_bad else "FAIL"
                    if status == "FAIL":
                        log["fail"].append(f"{want} {W}x{H} z{z}: set changed across pans or painted not in set")
                    print(f"{status} {TAG} {want}({vid}) {W}x{H} z{z} set={len(origin)} painted0={len(painted.get('origin') or [])} mism={len(mism)}", flush=True)
                    if mism:
                        for m in mism[:3]:
                            print("   ", m["pan"], "dropped", m["dropped"][:12], "added", m["added"][:12], flush=True)
                    # reset camera
                    await reset_frame(pg)
            await ctx.close()
        await br.close()
    log["seconds"] = round(time.time() - t0, 1)
    log["result"] = "FAIL" if log["fail"] or log["pageerror"] else "PASS"
    (OUT / f"{TAG}_log.json").write_text(json.dumps(log, indent=2))
    print("RESULT", log["result"], "fails", len(log["fail"]), "pageerrors", len(log["pageerror"]), "sec", log["seconds"], flush=True)
    if log["result"] != "PASS":
        raise SystemExit(1)

asyncio.run(main())
