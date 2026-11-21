import asyncio, sys, json, os, mimetypes
sys.path.insert(0, "/workspace/qa_realpreview_20261031"); import qa
from playwright.async_api import async_playwright
from urllib.parse import urlparse
B = sys.argv[1].rstrip("/"); models = sys.argv[2].split(",") if len(sys.argv) > 2 and sys.argv[2] else None
OUT = sys.argv[3] if len(sys.argv) > 3 else "/tmp/town_anchor_guard.json"; LOCAL = os.environ.get("OVERRIDE_SITE")
JS = open(os.path.join(os.path.dirname(__file__), "town_anchor_check.js")).read()
OPTS = {"dy": 3, "gapLo": -10, "gapHi": 22, "dotPx": 18, "dotDy": 18, "skip": ["coast"]}
async def route(r, req=None):
    p = urlparse(r.request.url).path.lstrip("/")
    if LOCAL and p and not p.startswith("d/") and os.path.isfile(os.path.join(LOCAL, p)) and (p.endswith(".js") or p.startswith("slayers/")):
        f = os.path.join(LOCAL, p); await r.fulfill(path=f, content_type=mimetypes.guess_type(f)[0] or "application/octet-stream"); return
    await qa.add_hdr(r)
async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch(args=["--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader"])
        ctx = await br.new_context(viewport={"width":1600,"height":1000})
        await ctx.route("**/*", route)
        pg = await ctx.new_page(); errs = []; pg.on("pageerror", lambda e: errs.append(str(e)[:200]))
        await pg.goto(B+"/", wait_until="load", timeout=90000)
        await pg.wait_for_function("() => typeof S!=='undefined' && S.man && S.man.runs", timeout=90000)
        ms = models or await pg.evaluate("()=>Object.keys(S.man.runs).filter(m=>S.man.runs[m].length)")
        res = {}; nfail = 0
        for m in ms:
            run = await pg.evaluate("(m)=>m+'/'+S.man.runs[m][S.man.runs[m].length-1]", m)
            await pg.goto(f"{B}/?run={run}", wait_until="load", timeout=90000)
            try: await pg.wait_for_function("() => window.__drawn", timeout=120000)
            except Exception: res[m] = "nodraw"; nfail += 1; print(m, "NODRAW"); continue
            await pg.evaluate("() => Promise.all(['600','700','800','italic 600'].map(w => document.fonts.load(w + ' 12px Montserrat')))")
            res[m] = await pg.evaluate(JS, OPTS)
            for r in res[m]:
                pr, rp = r.get("probs", []), r.get("repaired", [])
                if pr or rp or r.get("err"): nfail += 1
                print(f"{m:7s} {r.get('vid'):7s} {r.get('path')} file={(r.get('file') or '').split('/')[-1]} nums={r.get('nNums')} drawn={r.get('drawnNums')} PROBS={len(pr)} REPAIRED={len(rp)} {r.get('err','')}")
                for x in pr[:30]: print("        x", x)
                for x in rp[:30]: print("        repaired:", x)
        json.dump({"res": res, "pageerrors": errs}, open(OUT, "w"), indent=1)
        print("pageerrors", errs[:5]); print("RESULT", "FAIL" if nfail or errs else "PASS", nfail)
        await br.close()
        if nfail or errs: raise SystemExit(1)
asyncio.run(main())
