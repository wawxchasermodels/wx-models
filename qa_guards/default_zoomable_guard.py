#!/usr/bin/env python3
"""Default Zoomable view (Benjamin 01-02-2027): a new main-map tab without an explicit view opens Zoomable,
even with stale localStorage. Explicit views win; reloading keeps that tab's own view.
Runs on every ship, desktop and iPhone Chrome. Every failure blocks.
Usage: default_zoomable_guard.py <site url> [--json PATH] [--screenshot-dir DIR] [--local-site DIR]
# GUARD: key=default_zoomable trigger=NEED_DEFAULT_ZOOMABLE limit=registry viewports=1440x900,393x852 upstream=none browser=shared
"""
import asyncio, atexit, json, mimetypes, os, subprocess, sys, tarfile, tempfile, time, io
from pathlib import Path
from urllib.parse import urlparse, unquote
from playwright.async_api import async_playwright, TimeoutError as PWTimeout, Error as PWError

sys.path.insert(0, "/workspace/wx-models-site/qa_guards")
sys.path.insert(0, "/workspace/studio_refresh_qa")
import guard_report
import upstream_cache

def arg(name):
    if name in sys.argv:
        i=sys.argv.index(name); v=sys.argv[i+1]; del sys.argv[i:i+2]; return v
    return None

SHOTS=arg("--screenshot-dir")
LOCAL=arg("--local-site")
REPO=arg("--repo")
COMMIT=arg("--commit")
if REPO or COMMIT:
    if not (REPO and COMMIT): raise SystemExit("--repo and --commit must be used together")
    _tmp=tempfile.TemporaryDirectory(prefix="default_zoomable_")
    atexit.register(_tmp.cleanup)
    data=subprocess.check_output(["git","-C",REPO,"archive",COMMIT,"tools/fast/site"])
    with tarfile.open(fileobj=io.BytesIO(data)) as tf:
        for member in tf:
            if not member.isfile(): continue
            rel=Path(member.name).relative_to("tools/fast/site")
            if ".." in rel.parts or rel.is_absolute(): continue
            dest=Path(_tmp.name)/rel
            dest.parent.mkdir(parents=True,exist_ok=True)
            dest.write_bytes(tf.extractfile(member).read())
    LOCAL=_tmp.name
ARGV, JSON_OUT=guard_report.pop_json_arg(sys.argv[1:])
TARGET=(ARGV[0] if ARGV else "").rstrip("/")
PROD="https://wx-forecast-maps.pages.dev"
B=PROD if LOCAL else TARGET
if B and urlparse(B).hostname != "wx-forecast-maps.pages.dev":
    raise SystemExit("default_zoomable: non-production targets require --repo and --commit; Access headers go only to wx-forecast-maps.pages.dev")
HOST=urlparse(B).hostname

DEVICES={
 "desktop":{"viewport":{"width":1440,"height":900}},
 "iphone":{"viewport":{"width":393,"height":852},"screen":{"width":393,"height":852},
   "is_mobile":True,"has_touch":True,"device_scale_factor":1,
   "user_agent":"Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/138.0.7204.156 Mobile/15E148 Safari/604.1"},
}
STALE=[
 {"name":"viewer:last","value":"?view=wa&prod=gust10&model=gfs&f=3"},
 {"name":"studio:last","value":"?studio=1&view=puget&prod=t2m"},
 {"name":"vw:tab","value":"snow"},
 {"name":"vw:tabview","value":"wa"},
 {"name":"zoom:cam:web","value":json.dumps({"c":[-122.2,48.0],"z":8})},
]
STATE="""() => {
 const s=window.__S, v=document.getElementById('view');
 const fs=[...document.querySelectorAll('iframe.zoomfr')].filter(e=>{
   const r=e.getBoundingClientRect(), c=getComputedStyle(e);
   return r.width>50 && r.height>50 && c.display!=='none' && c.visibility!=='hidden';
 });
 return {url:location.href,ready:!!window.__ready,run:s&&s.run,prod:s&&s.prod,
   view:s&&s.view,zoomable:!!(s&&s.zoomable),select:v&&v.value,
   body:!!document.body&&document.body.classList.contains('zoomable'),
   frames:fs.length,tab:sessionStorage.getItem('vw:tabview')};
}"""
FAILS=[]
def fail(key):
    key=guard_report.norm(key)
    FAILS.append(key)
    print("FAIL "+key,flush=True)

def auth(url):
    u=urlparse(url)
    if u.scheme!="https" or u.hostname!="wx-forecast-maps.pages.dev": return {}
    i,s=os.environ.get("CF_ACCESS_CLIENT_ID"),os.environ.get("CF_ACCESS_CLIENT_SECRET")
    return {"CF-Access-Client-Id":i,"CF-Access-Client-Secret":s} if i and s else {}

async def route_request(route):
    req=route.request
    u=urlparse(req.url)
    if LOCAL and u.hostname=="wx-forecast-maps.pages.dev":
        p=unquote(u.path)
        if p in ("","/"): p="/index.html"
        root=Path(LOCAL).resolve()
        f=(root/p.lstrip("/")).resolve()
        if not f.is_file() and not f.suffix:
            f=Path(str(f)+".html")
        if not p.startswith(("/d/", "/req")) and root in f.parents and f.is_file():
            body=f.read_bytes()
            if f.name=="index.html" and b'window.WX_DATA="/d/"' not in body:
                body=body.replace(b'<script src="viewer.js', b'<script>window.WX_DATA="/d/"<' + b'/script><script src="viewer.js', 1)
            mime=mimetypes.guess_type(str(f))[0] or "application/octet-stream"
            if f.suffix in (".js",".mjs"): mime="text/javascript"
            await route.fulfill(status=200,body=body,content_type=mime)
            return
    h=auth(req.url)
    if h:
        await route.continue_(headers={**req.headers,**h})
    else:
        await route.fallback()

async def ready(pg):
    await pg.wait_for_function("() => window.__ready && window.__S && window.__S.run",timeout=45000)
    # Give startup and late restoration two paint cycles plus a short negative-evidence window.
    await pg.evaluate("() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))")
    await pg.wait_for_timeout(500)  # fixed-wait-ok: negative-evidence window for late restoration of another view
    return await pg.evaluate(STATE)

async def load(pg,path):
    for attempt in range(2):
        try:
            if path is None:
                resp=await pg.reload(wait_until="domcontentloaded",timeout=60000)
            else:
                resp=await pg.goto(B+path,wait_until="domcontentloaded",timeout=60000)
            if resp and resp.status>=500:
                raise PWTimeout("HTTP %d"%resp.status)
            return await ready(pg)
        except PWError as e:
            msg=str(e)
            network=isinstance(e,PWTimeout) or any(x in msg for x in ("net::ERR_","HTTP 5"))
            if attempt or not network: raise
            print("RETRY "+type(e).__name__+": "+msg.splitlines()[0][:160],flush=True)

async def check(pg,label,want,st=None,model=None,prod=None):
    st=st or await ready(pg)
    if want=="zoomable":
        ok=st["ready"] and st["zoomable"] and st["select"]=="zoomable" and st["body"] and st["frames"]==1
    else:
        ok=st["ready"] and not st["zoomable"] and st["select"]==want and st["view"]==want and not st["body"] and st["frames"]==0
    if model: ok=ok and str(st["run"] or "").startswith(model+"/")
    if prod: ok=ok and st["prod"]==prod
    if ok:
        print(f"OK   {label}: {want}",flush=True)
    else:
        fail(f"{label}: expected {want}, got select={st['select']} zoomable={st['zoomable']} frames={st['frames']} run={st['run']} prod={st['prod']}")
    return ok

async def main():
    if not B: raise SystemExit(__doc__)
    t0=time.time()
    if SHOTS: Path(SHOTS).mkdir(parents=True,exist_ok=True)
    async with async_playwright() as p:
        browser=await p.chromium.launch(args=["--use-gl=swiftshader","--enable-unsafe-swiftshader"])
        try:
          for device,opts in DEVICES.items():
            ctx=await browser.new_context(**opts,storage_state={"cookies":[],"origins":[{"origin":B,"localStorage":STALE}]},service_workers="block")
            try:
              await upstream_cache.attach(ctx)
              await ctx.route(B+"/**",route_request)

              async def new_tab(path):
                  pg=await ctx.new_page()
                  pg.on("pageerror",lambda e: fail(f"{device} pageerror: {str(e)[:200]}"))
                  st=await load(pg,path)
                  return pg,st

              pg,st=await new_tab("")
              await check(pg,f"{device} new tab stale storage bare", "zoomable",st)
              if SHOTS: await pg.screenshot(path=str(Path(SHOTS)/f"guard_{device}_stale.png"))
              await pg.evaluate("""() => {const v=document.getElementById('view'); v.value='wa'; v.dispatchEvent(new Event('change',{bubbles:true}));}""")
              await pg.wait_for_function("() => window.__S && !window.__S.zoomable && document.getElementById('view').value==='wa'",timeout=15000)
              await check(pg,f"{device} selected fixed view","wa")
              await check(pg,f"{device} reload keeps tab view","wa",await load(pg,None))
              if await pg.evaluate("() => sessionStorage.getItem('vw:tabview')") is not None:
                  await pg.evaluate("""() => {const u=new URL(location); u.searchParams.delete('view'); history.replaceState(history.state,'',u);}""")
                  await check(pg,f"{device} reload restores session view without URL view","wa",await load(pg,None))
              else:
                  fail(f"{device} reload: no session view saved")
              await pg.close()

              for label,path,want,model,prod in [
                ("new tab trailing slash","/","zoomable",None,None),
                ("new tab index model product","/index.html?model=gfs&prod=gust10","zoomable","gfs","gust10"),
                ("new tab explicit view","/?view=puget&model=gfs&prod=t2m","puget","gfs","t2m"),
              ]:
                  pg,st=await new_tab(path)
                  await check(pg,f"{device} {label}",want,st,model,prod)
                  await pg.close()

              # The new default belongs only to top-level tabs. A parent-controlled iframe keeps its previous view.
              pg=await ctx.new_page()
              pg.on("pageerror",lambda e: fail(f"{device} pageerror: {str(e)[:200]}"))
              host=B+"/__default_zoomable_iframe_test"
              await pg.route(host,lambda route: route.fulfill(status=200,content_type="text/html",
                  body='<html><body style="margin:0"><iframe id="child" style="position:fixed;inset:0;width:100%;height:100%;border:0" src="/index.html?model=gfs&prod=gust10"></iframe></body></html>'))
              async with pg.expect_event("framenavigated",predicate=lambda f: f.parent_frame is not None,timeout=60000) as nav:
                  await pg.goto(host,wait_until="domcontentloaded",timeout=60000)
              child=await nav.value
              cst=await ready(child)
              await check(child,f"{device} iframe keeps parent-controlled view","wa",cst,"gfs","gust10")
              if await child.evaluate("() => location.search.includes('view=zoomable')"):
                  fail(f"{device} iframe URL was redirected to Zoomable")
              await pg.close()
            except Exception as e:
              fail(f"{device} default Zoomable guard could not complete: {type(e).__name__}: {str(e).splitlines()[0][:200] if str(e) else ''}")
            finally:
              await ctx.close()
        finally:
            await browser.close()
    rc=1 if FAILS else 0
    print(upstream_cache.summary())
    print(f"default_zoomable: {'FAILS '+str(len(FAILS)) if FAILS else 'PASS'} ({time.time()-t0:.0f}s)",flush=True)
    guard_report.write(JSON_OUT,"default_zoomable",B,ARGV,rc,[{"key":k,"always_block":True} for k in FAILS])
    return rc

if __name__=="__main__":
    try:
        rc=asyncio.run(main())
    except Exception as e:
        fail(f"default Zoomable guard crash: {type(e).__name__}")
        guard_report.write(JSON_OUT,"default_zoomable",B,ARGV,1,[{"key":k,"always_block":True} for k in FAILS])
        rc=1
    sys.exit(rc)
