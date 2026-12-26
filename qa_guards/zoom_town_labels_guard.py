#!/usr/bin/env python3
"""Zoomable map town / mountain pass labels (blocking ship guard since 12-18-26, Benjamin t4205u "glitch in how many towns are
showing up in zoomable at this range" + "We need this to not break, ever").
The Zoomable map (web page + Studio 16:9) is opened at its opening view, then zoomed out 0.3 and 0.6, each also after a reload on
that saved camera (the reload path is where the 12-18 crowding came from: reference towns were forced on over other labels).
For every case:
  overlap   no two painted town / pass labels overlap (label boxes intersect)
  crowd     the whole-state / PNW view is not crowded: town count at or under the per-view cap
  priority  population priority: a town that is not shown is never a bigger town than a shown town that sits within reach of it
            (the bigger town lost its spot to a smaller neighbour)
  passes    the named WA mountain passes show at the whole-state opening view (landscape phone: the 6 that fit that short frame)
  scrub     frame stepping (next-frame button) still advances the frame and the labels stay settled afterwards
Usage: zoom_town_labels_guard.py <site url> [--json PATH]      OVERRIDE_SITE=<site dir> serves local files instead of the URL's.
# GUARD: key=zoom_town_labels trigger=NEED_ZOOM_TOWNS limit=registry viewports=1920x1080,1600x900,1283x703,390x844,844x390 upstream=none browser=shared fixed-wait-ok: the Zoomable map lays labels out over several seconds after load / reload / zoom (fonts, title block, phone pass solver); the guard waits for the label set to stop changing
"""
import asyncio, sys, json, os, mimetypes, time
sys.path.insert(0, "/workspace/qa_realpreview_20261031"); import qa
sys.path.insert(0, "/workspace/studio_refresh_qa")
try:
    import guard_report
    _ARGV, JSON_OUT = guard_report.pop_json_arg(sys.argv[1:]); sys.argv = sys.argv[:1] + _ARGV
except Exception:
    guard_report = None; JSON_OUT = None
from playwright.async_api import async_playwright
from urllib.parse import urlparse
B = sys.argv[1].rstrip("/"); LOCAL = os.environ.get("OVERRIDE_SITE")
SITE = LOCAL or "/workspace/wx-models-site/live_main/tools/fast/site"
PASSES8 = ['Snoqualmie Pass', 'Stevens Pass', 'White Pass', 'Chinook Pass', 'Blewett Pass', 'Sherman Pass', 'Wash/Rainy Pass', 'Loup Loup Pass']
# page, viewport, mobile, town caps per dz (opening, -0.3, -0.6), passes required at the opening view
CASES = [
  ("studio", {"width": 1920, "height": 1080}, False, {0: 41, -0.3: 39, -0.6: 41}, PASSES8),
  ("web", {"width": 1600, "height": 900}, False, {0: 45, -0.3: 41, -0.6: 20}, PASSES8),
  ("web", {"width": 1283, "height": 703}, False, {0: 18, -0.3: 17, -0.6: 18}, PASSES8),
  ("web", {"width": 390, "height": 844}, True, {0: 11, -0.3: 9, -0.6: 8}, PASSES8),
  ("web", {"width": 844, "height": 390}, True, {0: 8, -0.3: 7, -0.6: 6}, ['Snoqualmie Pass', 'Stevens Pass', 'Blewett Pass', 'Sherman Pass', 'Wash/Rainy Pass', 'Loup Loup Pass']),
]
def load_pts():
    pts = {}; d = os.path.join(SITE, "slayers/zoom/data")
    try:
        for t in json.load(open(os.path.join(d, "towns.json")))["towns"]: pts[t["n"]] = (t["lon"], t["lat"])
    except Exception: pass
    for f in ("places_more.json", "places_us.json"):
        try:
            for t in json.load(open(os.path.join(d, f)))["places"]:
                if "lon" in t: pts.setdefault(t["n"], (t["lon"], t["lat"]))
        except Exception: pass
    return pts
REACH = 70   # px: a hidden town and a shown town this close compete for the same spot
JS = """([NAMES, PTS, RECS])=>{ const rp=RECS.map(([lon,lat])=>{const q=window.__map.project([lon,lat]); return [q.x,q.y];}); const proj={}; for(const [n,lon,lat] of PTS){ const q=window.__map.project([lon,lat]); proj[n]=[q.x,q.y]; }const out=[]; for(const e of document.querySelectorAll('#towns .tw')){const l=e.querySelector('.lab'); if(!l) continue; const nm=l.querySelector('.nm'); if(!nm) continue;
 const on=e.classList.contains('on'); const r=l.getBoundingClientRect(); const d=(e.querySelector('.dot,.mk')||l).getBoundingClientRect();
 out.push({n:nm.textContent, on, poi:e.classList.contains('poi'), pass:e.classList.contains('poi-pass'), x0:r.left,y0:r.top,x1:r.right,y1:r.bottom, dx:d.left+d.width/2, dy:d.top+d.height/2});}
 const info={}; if(window.__townInfo) for(const n of NAMES) info[n]=window.__townInfo(n);
 const cv=window.__map.getCanvas().getBoundingClientRect();
 const hde=document.querySelector(".hd"); let hdr=null; if(hde&&hde.offsetParent!==null){const q=hde.getBoundingClientRect(); hdr=[q.left-cv.left,q.top-cv.top,q.right-cv.left,q.bottom-cv.top];}
 return {hdr, rp, cv:[cv.left,cv.top,cv.width,cv.height], info, proj, z:window.__map.getZoom(), b:(()=>{const b=window.__map.getBounds(); return [b.getWest(),b.getSouth(),b.getEast(),b.getNorth()];})(), labels:out};}"""
def load_pop():
    pop = {}
    d = os.path.join(SITE, "slayers/zoom/data")
    try:
        for t in json.load(open(os.path.join(d, "towns.json")))["towns"]: pop[t["n"]] = t.get("pop") or 0
    except Exception: pass
    for f in ("places_more.json", "places_us.json"):
        try:
            for t in json.load(open(os.path.join(d, f)))["places"]:
                if t.get("pop"): pop.setdefault(t["n"], t["pop"])
        except Exception: pass
    return pop
POP = load_pop()
def load_recs():
    """town records in the tiers the Zoomable layout treats as towns (not the small extra tiers, not passes / peaks)"""
    recs = []; d = os.path.join(SITE, "slayers/zoom/data")
    try:
        for t in json.load(open(os.path.join(d, "towns.json")))["towns"]:
            recs.append({"n": t["n"], "lon": t["lon"], "lat": t["lat"], "pop": t.get("pop") or 0, "poi": bool(t.get("poi")), "fz": t.get("fz") or 0})
    except Exception: pass
    for f in ("places_more.json", "places_us.json"):
        try:
            for t in json.load(open(os.path.join(d, f)))["places"]:
                if t.get("kind") == "mj" and "lon" in t:
                    recs.append({"n": t["n"], "lon": t["lon"], "lat": t["lat"], "pop": t.get("pop") or 0, "poi": False, "fz": 0})
        except Exception: pass
    return recs
TOWNRECS = load_recs()
PTS = load_pts(); NAMES = sorted(set(POP) | set(PTS)); ARG = [NAMES, [[n, PTS[n][0], PTS[n][1]] for n in NAMES if n in PTS], [[t["lon"], t["lat"]] for t in TOWNRECS]]
RECS = []
def rec(msg):
    RECS.append(msg); print("        x", msg)
async def route(r):
    p = urlparse(r.request.url).path.lstrip("/")
    if LOCAL and p and not p.startswith("d/") and os.path.isfile(os.path.join(LOCAL, p)) and (p.startswith("slayers/zoom/embed.")):
        f = os.path.join(LOCAL, p); await r.fulfill(path=f, content_type=mimetypes.guess_type(f)[0] or "application/octet-stream", headers={"cache-control": "no-store"}); return
    await qa.add_hdr(r)
async def pick(pg, page):
    fs = [f for f in pg.frames if 'slayers/zoom/embed' in f.url]
    if page != "studio": return fs[0]
    best = None
    for f in fs:
        try: w, h = await f.evaluate("()=>[innerWidth, innerHeight]")
        except Exception: continue
        if w > h and (best is None or w > best[0]): best = (w, f)
    return best[1]
async def settled(pg, fr):
    """wait until the painted label set stops changing (max ~16 s)"""
    prev = None; same = 0; t0 = time.time()
    while time.time() - t0 < 16:
        await pg.wait_for_timeout(700)  # fixed-wait-ok: label layout / frame paint settle time on the Zoomable map
        d = await fr.evaluate(JS, ARG)
        sig = tuple(sorted((l["n"], round(l["x0"]), round(l["y0"])) for l in d["labels"] if l["on"]))
        if sig and sig == prev:
            same += 1
            if same >= 3 and time.time() - t0 > 5: return d
        else: same = 0
        prev = sig
    return await fr.evaluate(JS, ARG)
def check(name, d, cap, passes_req):
    L = [l for l in d["labels"] if l["on"]]
    towns = [l for l in L if not l["poi"]]
    probs = []
    for i in range(len(L)):
        for j in range(i + 1, len(L)):
            a, b = L[i], L[j]
            ox = min(a["x1"], b["x1"]) - max(a["x0"], b["x0"]); oy = min(a["y1"], b["y1"]) - max(a["y0"], b["y0"])
            if ox > 0.5 and oy > 0.5: probs.append(f"overlap {a['n']} / {b['n']}")
    if len(towns) > cap: probs.append(f"crowd {len(towns)} towns shown (cap {cap})")
    shown = {l["n"] for l in towns}
    # population priority (Benjamin 12-16 / 12-18): a town inside the visible map that is not shown must not have lost its spot to a
    # smaller shown town within reach of it. Towns that are off-screen, or hidden with no smaller town competing for the spot (e.g. a
    # phone view where only the biggest cities fit beside the passes), are not priority failures.
    cv = d.get("cv") or [0, 0, 0, 0]
    shownL = [l for l in L if not l["poi"]]
    rp = d.get("rp") or []
    recs = [(t, rp[i][0], rp[i][1]) for i, t in enumerate(TOWNRECS) if i < len(rp) and not t["poi"]]
    def label_pop(l, cv, recs):
        lx, ly = l["dx"] - cv[0], l["dy"] - cv[1]; best = None
        for t, px, py in recs:
            if t["n"] != l["n"]: continue
            dd = (px - lx) ** 2 + (py - ly) ** 2
            if best is None or dd < best[0]: best = (dd, t["pop"])
        if best and best[0] <= 40 ** 2: return best[1]
        return POP.get(l["n"])
    def shown_match(t, px, py):
        for l in shownL:
            if l["n"] == t["n"] and ((l["dx"] - cv[0]) - px) ** 2 + ((l["dy"] - cv[1]) - py) ** 2 <= 40 ** 2: return True
        return False
    Z = d.get("z") or 0
    for t, px, py in recs:
        if t["n"] == "Tri-Cities": continue   # replaced on the map by Kennewick / Pasco / Richland
        if (t.get("fz") or 0) > Z + 1e-6: continue   # not eligible for a label at this zoom yet
        if not (0 <= px <= cv[2] and 0 <= py <= cv[3]): continue   # off the visible map
        hd = d.get("hdr")
        if hd and hd[0] - 4 <= px <= hd[2] + 4 and hd[1] - 4 <= py <= hd[3] + 4: continue   # under the title block: not drawn there by design
        if Z < 4.6 - 1e-6: continue   # zoomed out past the layout floor (4.6): the zoom-out drop rules decide, not placement order
        if shown_match(t, px, py): continue
        def boxdist(l):
            bx = max(l["x0"] - cv[0] - px, 0, px - (l["x1"] - cv[0])); by = max(l["y0"] - cv[1] - py, 0, py - (l["y1"] - cv[1]))
            return (bx * bx + by * by) ** 0.5
        # a pass / peak label sitting on the town's spot takes it ahead of the smaller towns: not a population-priority loss
        if any(l["poi"] and boxdist(l) <= 12 for l in L): continue
        near = []
        for l in shownL:
            # reach = distance from the hidden town's point to the shown label's box (a label sitting on the spot), not dot to dot
            bx = max(l["x0"] - cv[0] - px, 0, px - (l["x1"] - cv[0])); by = max(l["y0"] - cv[1] - py, 0, py - (l["y1"] - cv[1]))
            if bx * bx + by * by > REACH ** 2: continue
            lp = label_pop(l, cv, recs)
            if lp is not None: near.append((lp, l["n"]))
        # lost its spot to a smaller town: a smaller town is shown within reach and no town at least as big is
        if near and not any(lp >= t["pop"] for lp, _ in near):
            lp, ln = max(near)
            probs.append(f"priority {t['n']} (pop {t['pop']}) not shown while smaller {ln} (pop {lp}) within reach is shown")
    if passes_req:
        have = {l["n"] for l in L if l["pass"]}
        miss = [p for p in passes_req if p not in have]
        if miss: probs.append(f"passes missing at the whole-state view: {miss}")
    for p in probs: rec(f"{name}: {p}")
    ps = sorted(l["n"] for l in L if l["pass"])
    print(f"{'FAIL' if probs else 'OK  '} {name}: z={d['z']:.2f} towns={len(towns)} passes={len(ps)} problems={len(probs)}")
    return len(probs)
async def main():
    t0 = time.time()
    # source invariants (Benjamin 12-16 / 12-18): towns are placed biggest population first, and no reference town is forced
    # onto the map over other labels (the 12-18 crowding came from that forcing on a reload / new tab)
    try:
        if LOCAL: src = open(os.path.join(LOCAL, "slayers/zoom/embed.js")).read()
        else:
            import urllib.request
            hd = {"User-Agent": "Mozilla/5.0"}   # 12-18: the default Python-urllib UA is answered 403
            i_, s_ = os.environ.get("CF_ACCESS_CLIENT_ID"), os.environ.get("CF_ACCESS_CLIENT_SECRET")
            if i_ and s_: hd.update({"CF-Access-Client-Id": i_, "CF-Access-Client-Secret": s_})
            src = urllib.request.urlopen(urllib.request.Request(B + "/slayers/zoom/embed.js?guard=" + str(int(time.time())), headers=hd), timeout=60).read().decode("utf-8", "replace")
        if "const byPop = (a, b) => (b.pop || 0) - (a.pop || 0)" not in src or ".sort(byPop)" not in src:
            rec("priority source: embed.js no longer places town labels biggest population first (byPop)")
        import re as _re
        for m in _re.finditer(r"if \(([^)]*?)!t\.code && forceNow && t\.req", src):
            if "false &&" not in m.group(1): rec("priority source: embed.js forces reference towns on over other labels again (forceNow town forcing re-enabled)")
        print("OK   source: population order present, reference-town forcing off")
    except Exception as e:
        rec(f"source check error {e}")
    async with async_playwright() as p:
        b = await p.chromium.launch(args=["--use-gl=swiftshader", "--enable-unsafe-swiftshader"])
        st = "studio.html?run=eps/2026121812&prod=esnow&view=zoomable&studio=1&f=84"
        web = "/?run=eps/2026121812&prod=esnow&view=zoomable&f=84"
        only = os.environ.get("ZOOM_TOWN_ONLY")
        for page, vp, mob, caps, preq in CASES:
            if only and only not in f"{page}_{vp['width']}x{vp['height']}": continue
            for dz in (0, -0.3, -0.6):
                for reload in ((False, True) if dz else (False,)):
                    ctx = await b.new_context(viewport=vp, is_mobile=mob, has_touch=mob); await ctx.route("**/*", route)
                    pg = await ctx.new_page(); errs = []
                    pg.on("pageerror", lambda e: errs.append(str(e)[:150]))
                    name = f"{page}_{vp['width']}x{vp['height']}_dz{dz}{'_reload' if reload else ''}"
                    try:
                        await pg.goto(B + "/" + (st if page == "studio" else web), wait_until="load", timeout=90000)
                        sel = 'slayers/zoom/embed'
                        await pg.wait_for_timeout(3000)  # fixed-wait-ok: label layout / frame paint settle time on the Zoomable map
                        fr = await pick(pg, page)
                        if dz:
                            await settled(pg, fr)
                            await fr.evaluate(f"()=>window.__map.setZoom(window.__map.getZoom()+{dz})")
                            if reload:
                                await pg.wait_for_timeout(1500)  # fixed-wait-ok: label layout / frame paint settle time on the Zoomable map
                                await pg.reload(wait_until="load"); await pg.wait_for_timeout(3000)  # fixed-wait-ok: label layout / frame paint settle time on the Zoomable map
                                fr = await pick(pg, page)
                        d = await settled(pg, fr)
                        check(name, d, caps[dz], preq if dz == 0 else None)
                        if dz == 0 and page == "web" and vp["width"] == 1600:
                            switched = await prepare_scrub_run(pg, fr, name)
                            if switched:
                                fr = await pick(pg, page)
                                d = await settled(pg, fr)
                                check(name + "_complete_run", d, caps[dz], preq)
                            await scrub(pg, fr, name)
                    except Exception as e:
                        rec(f"{name}: guard error {type(e).__name__}: {str(e)[:160]}")
                    for e in errs: rec(f"{name}: pageerror {e}")
                    await ctx.close()
        await b.close()
    rc = 1 if RECS else 0
    print("RESULT", "FAIL" if rc else "PASS", len(RECS), f"({time.time()-t0:.0f}s)")
    if guard_report: guard_report.write(JSON_OUT, "zoom_town_labels", B, sys.argv[1:], rc, [{"key": guard_report.norm(x), "always_block": True} for x in sorted(set(RECS))])
    if rc: raise SystemExit(1)
async def prepare_scrub_run(pg, fr, name):
    """New runs are published before all hours arrive. If the newest run has not yet published the 20 steps needed
    for six slider moves (+3 each) and two next-frame clicks, use the newest complete run of the same model.
    The scrub test itself, its number of frame changes and its time limits stay exactly the same."""
    info = await pg.evaluate("""() => {
        const S = window.__S, R = S.runs[S.run], sl = document.getElementById('step');
        return {run: S.run, prod: S.prod, i: S.i, n: R.steps.length, complete: R.complete,
                max: +sl.max, value: +sl.value, f: R.steps[S.i] && R.steps[S.i].f};
    }""")
    if info["max"] != info["n"] - 1:
        rec(f"{name}: scrub slider max {info['max']} does not match {info['n']} available hours")
    if info["value"] != info["i"]:
        rec(f"{name}: scrub slider value {info['value']} does not match selected hour {info['i']}")
    missing_start = info["f"] != 84
    if info["complete"] is not False or (not missing_start and info["i"] + 20 < info["n"]):
        return False
    chosen = await pg.evaluate("""async () => {
        const S = window.__S, current = S.run, model = current.split('/')[0], P = PRODS()[S.prod];
        for (const c of [...((S.man.runs || {})[model] || [])].reverse()) {
            const r = model + '/' + c;
            if (r === current) continue;
            try {
                const R = await loadRun(r), i = R && R.steps ? R.steps.findIndex(x => x.f === 84) : -1;
                if (R && R.complete !== false && i >= 0 && i + 20 < R.steps.length &&
                    P && P.fields.every(f => (R.fields || []).includes(f))) return {run: r, i: i};
            } catch (e) {}
        }
        return null;
    }""")
    if not chosen:
        raise RuntimeError(f"partial run {info['run']} has {info['n']} hours and no complete run has enough hours for the full scrub test")
    print(f"  {name}: partial {info['run']} has {info['n']} hours; testing complete {chosen['run']} with the full scrub test", flush=True)
    await pg.evaluate("""(r) => {
        const sel = document.getElementById('run');
        sel.value = r;
        sel.dispatchEvent(new Event('change', {bubbles: true}));
    }""", chosen["run"])
    await pg.wait_for_function("(r) => window.__S.run === r && !window.__S.busy", arg=chosen["run"], timeout=20000)
    await pg.evaluate("""async (i) => {
        const S = window.__S;
        S.i = i; document.getElementById('step').value = i;
        await draw();
    }""", chosen["i"])
    await pg.wait_for_function("""({run, i}) => {
        const S = window.__S, fr = document.querySelector('iframe.zoomfr');
        const z = fr && fr.contentWindow && fr.contentWindow.__zoomState;
        return S.run === run && !S.busy && S.i === i && +document.getElementById('step').value === i &&
               +document.getElementById('step').max === S.runs[run].steps.length - 1 &&
               !!z && z.run === run && z.f === 84;
    }""", arg=chosen, timeout=20000)
    return True

async def check_scrub_frame(pg, fr, name, expected):
    d = await pg.evaluate("""(i) => {
        const S = window.__S, st = S.runs[S.run].steps[i];
        return {run: S.run, i: S.i, value: +document.getElementById('step').value, f: st ? st.f : null};
    }""", expected)
    z = await fr.evaluate("() => window.__zoomState || null")
    if d["i"] != expected or d["value"] != expected or not z or z["run"] != d["run"] or z["f"] != d["f"]:
        rec(f"{name}: scrub did not show the requested hour {expected} (selected {d['i']}, slider {d['value']}, shown {z and z.get('f')})")

FRAME_JS = """()=>{const e=document.querySelector('#valid'); return e ? e.textContent.trim() : '';}"""
async def scrub(pg, fr, name):
    """smooth scrubbing check: drag the hour slider across several hours and step with the next button; each change must land quickly,
    and the labels must be settled with no overlaps afterwards. Test only: nothing here changes the page's scrubbing code."""
    before = await fr.evaluate(FRAME_JS)
    if not before: rec(f"{name}: scrub could not read the frame time (#valid)")
    times = []
    sl = pg.locator("#step")
    box = await sl.bounding_box()
    mx = int(await sl.get_attribute("max") or 0)
    v0 = int(await sl.input_value())
    for k in range(1, 7):
        v = min(mx, v0 + 3 * k)
        x = box["x"] + box["width"] * (v + 0.5) / (mx + 1); y = box["y"] + box["height"] / 2
        t1 = time.time()
        if k == 1: await pg.mouse.move(x, y); await pg.mouse.down()
        await pg.mouse.move(x, y, steps=4)
        await sl.evaluate("(e,v)=>{e.value=v; e.dispatchEvent(new Event('input',{bubbles:true}));}", v)
        now = before
        for _ in range(60):
            await pg.wait_for_timeout(100)  # fixed-wait-ok: label layout / frame paint settle time on the Zoomable map
            now = await fr.evaluate(FRAME_JS)
            if now != before: break
        times.append(time.time() - t1)
        if now == before: rec(f"{name}: scrub slider to hour {v} did not change the frame ({before})")
        await check_scrub_frame(pg, fr, name, v)
        before = now
    await pg.mouse.up()
    for k in range(2):
        t1 = time.time()
        await pg.locator("#next").click(timeout=5000)
        now = before
        for _ in range(60):
            await pg.wait_for_timeout(100)  # fixed-wait-ok: label layout / frame paint settle time on the Zoomable map
            now = await fr.evaluate(FRAME_JS)
            if now != before: break
        times.append(time.time() - t1)
        if now == before: rec(f"{name}: scrub next-frame did not change the frame ({before})")
        await check_scrub_frame(pg, fr, name, min(mx, v0 + 18 + k + 1))
        before = now
    slow = [t for t in times if t > 2.5]
    if slow: rec(f"{name}: scrub slow frame changes {[round(t,2) for t in times]} s")
    d = await settled(pg, fr)
    L = [l for l in d["labels"] if l["on"]]
    bad = 0
    for i in range(len(L)):
        for j in range(i + 1, len(L)):
            a, c = L[i], L[j]
            if min(a["x1"], c["x1"]) - max(a["x0"], c["x0"]) > 0.5 and min(a["y1"], c["y1"]) - max(a["y0"], c["y0"]) > 0.5: bad += 1
    if bad: rec(f"{name}: scrub {bad} label overlaps after scrubbing")
    print(f"{'FAIL' if bad or slow else 'OK  '} {name}: scrub slider + next, frame change after {[round(t,2) for t in times]} s, overlaps after={bad}, frame now '{before}'")
asyncio.run(main())
