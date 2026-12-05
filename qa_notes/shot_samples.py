#!/usr/bin/env python3
"""Stage samples without shipping: load live pages, fulfill JS from this stage, take phone/desktop and Studio shots."""
import os, base64, time
from pathlib import Path
from playwright.sync_api import sync_playwright

STAGE = Path("/workspace/wx-models-site/crosshair_stage_20261205/tools/fast/site")
OUT = Path("/workspace/wx-models-site/crosshair_stage_20261205/qa_notes/samples")
OUT.mkdir(parents=True, exist_ok=True)
BASE = "https://wx-forecast-maps.pages.dev"
H = {"CF-Access-Client-Id": os.environ["CF_ACCESS_CLIENT_ID"], "CF-Access-Client-Secret": os.environ["CF_ACCESS_CLIENT_SECRET"]}
JS = {
    "viewer.js": STAGE / "viewer.js",
    "meteograms.js": STAGE / "meteograms.js",
    "studio.js": STAGE / "studio.js",
}

def route_js(ctx):
    def handle(route):
        url = route.request.url
        for name, path in JS.items():
            if f"/{name}" in url:
                route.fulfill(path=str(path), content_type="application/javascript; charset=utf-8")
                return
        route.continue_()
    ctx.route("**/*", handle)

def save_b64(path, data_url):
    open(path, "wb").write(base64.b64decode(data_url.split(",", 1)[1]))

def canvas_png(pg, sel, path):
    d = pg.evaluate("""sel=>new Promise(r=>{const c=document.querySelector(sel); if(!c) return r(null);
      c.toBlob(b=>{if(!b) return r(null); const f=new FileReader(); f.onload=()=>r(f.result); f.readAsDataURL(b)})})""", sel)
    if not d: raise SystemExit(f"no canvas {sel} for {path}")
    save_b64(path, d)

def wait_ready(pg, timeout=90000):
    pg.wait_for_function("()=>window.__ready===true || (typeof S!=='undefined' && S.man)", timeout=timeout)

errs = []
notes = []

with sync_playwright() as p:
    b = p.chromium.launch()

    # ---- map popup: AIFS Stevens, desktop + phone, clean + crosshair ----
    for phone in (False, True):
        tag = "phone" if phone else "desktop"
        kw = dict(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True) if phone else dict(viewport={"width": 1280, "height": 900})
        ctx = b.new_context(**kw, extra_http_headers=H)
        route_js(ctx)
        pg = ctx.new_page()
        pg.on("pageerror", lambda e: errs.append(f"{tag} {e}") or print("PAGEERROR", e))
        pg.goto(f"{BASE}/?model=aifs", wait_until="domcontentloaded", timeout=90000)
        wait_ready(pg)
        # force our token is not required; JS is routed
        pg.evaluate("mgOpen('pass')")
        pg.wait_for_selector("#mgbody tr[data-n='Stevens']", timeout=90000)
        # pick AIFS if not already
        opts = pg.evaluate("[...document.getElementById('mgrun').options].map(o=>o.value)")
        aifs = next(v for v in opts if v.startswith("aifs/"))
        pg.select_option("#mgrun", aifs)
        pg.wait_for_selector("#mgbody tr[data-n='Stevens']", timeout=90000)
        pg.wait_for_timeout(600)
        cyc = pg.evaluate("[...document.getElementById('mgcyc').options].map(o=>[o.value,o.textContent])")
        notes.append(f"{tag} aifs cycles {cyc}")
        pg.click("#mgbody tr[data-n='Stevens']")
        pg.wait_for_selector("#mgc", timeout=60000)
        pg.wait_for_function("()=> (window.__mgAxisInfo||{}).mgc && (window.__mgAxisInfo.mgc.panels||[]).length", timeout=60000)
        pg.wait_for_timeout(1500)
        info = pg.evaluate("()=>JSON.parse(JSON.stringify((window.__mgAxisInfo||{}).mgc))")
        notes.append(f"{tag} chart axis {info}")
        # clean chart (canvas only, no overlay)
        canvas_png(pg, "#mgc", OUT / f"aifs_stevens_{tag}_clean_chart.png")
        pg.screenshot(path=str(OUT / f"aifs_stevens_{tag}_clean_popup.png"))
        # activate crosshair at mid-plot
        ok = pg.evaluate("""()=>{const cv=document.getElementById('mgc'), G=cv.__hover, b=cv.getBoundingClientRect();
          const mid=(G.L+G.R)/2, y=G.pans[0].y0+Math.min(28,(G.pans[0].y1-G.pans[0].y0)/3);
          return __mgChartAt(b.left+mid*(b.width/G.W), b.top+y*(b.height/G.H));}""")
        notes.append(f"{tag} crosshair {ok and ok.get('rows')}")
        pg.screenshot(path=str(OUT / f"aifs_stevens_{tag}_crosshair_popup.png"))
        ctx.close()

    # ---- Studio: AIFS pass table + meteogram + compare + crosshair ----
    ctx = b.new_context(viewport={"width": 1600, "height": 1100}, extra_http_headers=H)
    route_js(ctx)
    pg = ctx.new_page()
    pg.on("pageerror", lambda e: errs.append(f"studio {e}") or print("PAGEERROR", e))
    pg.goto(f"{BASE}/studio.html?smode=pass", wait_until="domcontentloaded", timeout=90000)
    wait_ready(pg)
    pg.wait_for_selector("#pfrun", timeout=60000)
    # wait for options to include aifs
    pg.wait_for_function("""()=>[...document.querySelectorAll('#pfrun option')].some(o=>o.value.startsWith('aifs/'))""", timeout=60000)
    opts = pg.evaluate("[...document.querySelectorAll('#pfrun option')].map(o=>[o.value,o.textContent])")
    notes.append(f"studio pfrun {opts}")
    aifs_all = [o for o in opts if o[0].startswith("aifs/")]
    latest, prev = aifs_all[0][0], (aifs_all[1][0] if len(aifs_all) > 1 else None)
    pg.select_option("#pfrun", latest)
    pg.wait_for_function("()=>window.__studioQA && __studioQA().pfL && __studioQA().pfL.names && __studioQA().pfL.names.includes('Stevens')", timeout=90000)
    pg.wait_for_timeout(1500)
    def frame_shots(prefix):
        canvas_png(pg, "#ch", OUT / f"{prefix}_16x9.png")
        canvas_png(pg, "#cv", OUT / f"{prefix}_9x16.png")
        pg.locator("#fh").screenshot(path=str(OUT / f"{prefix}_16x9_frame.png"))
        pg.locator("#fv").screenshot(path=str(OUT / f"{prefix}_9x16_frame.png"))
    frame_shots("studio_aifs_table_latest")
    if prev:
        pg.select_option("#pfrun", prev)
        pg.wait_for_function(f"()=>window.__studioQA && __studioQA().pass==={prev!r} && __studioQA().pfL && __studioQA().pfL.names", timeout=90000)
        pg.wait_for_timeout(1500)
        frame_shots("studio_aifs_table_previous")
        pg.select_option("#pfrun", latest)
        pg.wait_for_function(f"()=>window.__studioQA && __studioQA().pass==={latest!r} && __studioQA().pfL", timeout=90000)
        pg.wait_for_timeout(1200)
    # open Stevens meteogram (pins run)
    pg.evaluate("()=>window.__pfOpen('Stevens')")
    pg.wait_for_function("()=>window.__studioQA && __studioQA().mode==='mg'", timeout=60000)
    # wait for iframe chart image to be grabbed
    pg.wait_for_function("""()=>{const f=document.getElementById('mgf'); try{const w=f&&f.contentWindow; return !!(w&&w.__mgHover&&w.__chartInfoAtFig&&document.querySelector('#ch')&&window.__studioQA().mg)}catch(e){return false}}""", timeout=120000)
    pg.wait_for_timeout(2000)
    opened = pg.evaluate("()=>window.__pfOpened")
    notes.append(f"pfOpened {opened}")
    hover = pg.evaluate("()=>{try{const w=document.getElementById('mgf').contentWindow; return {pans:(w.__mgHover&&w.__mgHover.pans||[]).map(p=>p.kind), hasFrz:!!(w.__mgHover&&w.__mgHover.frz)}}catch(e){return String(e)}}")
    notes.append(f"mg hover {hover}")
    frame_shots("studio_aifs_stevens_meteo")
    # Compare
    fr = pg.frame_locator("#mgf")
    try:
        fr.locator("#mcmp").check()
        pg.wait_for_timeout(4000)
        frame_shots("studio_aifs_stevens_compare")
        notes.append("compare checked")
    except Exception as e:
        notes.append(f"compare check failed: {e}")
    # Crosshair on 16:9 frame (mouse hover)
    ok = pg.evaluate("""()=>{
      const cv=document.getElementById('ch'), b=cv.getBoundingClientRect();
      const ev=(t,x,y)=>cv.dispatchEvent(new PointerEvent(t,{bubbles:true,clientX:x,clientY:y,pointerType:'mouse',pointerId:1}));
      ev('pointermove', b.left+b.width*0.45, b.top+b.height*0.38);
      return window.__studioMgHover;
    }""")
    notes.append(f"studio crosshair {ok}")
    pg.wait_for_timeout(300)
    pg.locator("#fh").screenshot(path=str(OUT / "studio_aifs_stevens_crosshair_16x9_frame.png"))
    pg.locator("#fv").screenshot(path=str(OUT / "studio_aifs_stevens_crosshair_9x16_frame.png"))
    # also fire 9:16
    pg.evaluate("""()=>{
      const cv=document.getElementById('cv'), b=cv.getBoundingClientRect();
      cv.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,clientX:b.left+b.width*0.5,clientY:b.top+b.height*0.4,pointerType:'mouse',pointerId:2}));
    }""")
    pg.wait_for_timeout(300)
    pg.locator("#fv").screenshot(path=str(OUT / "studio_aifs_stevens_crosshair_9x16_frame_b.png"))
    ctx.close()
    b.close()

print("NOTES:")
for n in notes: print(" -", n)
print("ERRS:", errs)
print("files:")
for f in sorted(OUT.iterdir()):
    print(f" {f.name} {f.stat().st_size}")
