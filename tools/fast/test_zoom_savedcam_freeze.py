#!/usr/bin/env python3
"""Regression check: Zoomable must not freeze a phone that opens on a saved zoomed-in camera.

12-22-26 (Benjamin 9:44-9:52 PM PT "Zoomable in general is down on phone", "I can't even select a different code in the
website, frozen on broken zoomable"): the mountain-pass label side planning turned the screen obstacles (title, zoom buttons,
frame edges) into map positions through the CURRENT camera. On a phone that opened on a saved camera zoomed in past about 5.75
those landed elsewhere, no placement was free of cost, and the side search ran for tens of millions of nodes (its node limit only
returned from the current call), freezing the whole page for about a minute. Menus live in the same page, so they were dead too.

Checks the shipped source (tools/fast/site):
  1 the pass planning switches to the default whole-state camera first and puts the saved camera back in a finally block
  2 the saved camera is not overwritten while the planning uses the default camera (CAMHOLD on the moveend saver)
  3 the search node budget stops the WHOLE search (capped flag checked in rec and in its loop), and a capped search does not
    start the larger second search
  4 the Zoomable cache tokens (embed.html / embed.js references) all carry the same version, so phones do not keep old files
With --browser URL it also loads the page in phone Chromium with saved zooms 5.82 and 9 and fails if the Zoomable frame is not
ready within 20 s or the saved camera is not kept.
Usage: test_zoom_savedcam_freeze.py [--browser URL]
"""
import os, re, sys
HERE = os.path.dirname(os.path.abspath(__file__))
SITE = os.path.join(HERE, "site")
def rd(p): return open(os.path.join(SITE, p), encoding="utf-8").read()
fails = []
js = rd("slayers/zoom/embed.js")

def block():
    i = js.find("const named = TL.filter(t => t.poi === \"pass\" && POI_NAMED.test(t.n));")
    j = js.find("\n}\n", i)
    return js[i:j] if i >= 0 and j > i else ""
B = block()
if not B: fails.append("pass planning block not found")
if "map.fitBounds(FULLB, { padding: 10, duration: 0 })" not in B or B.find("fitBounds(FULLB") > B.find("const OB = []"):
    fails.append("pass planning does not switch to the default whole-state camera before reading the screen obstacles")
if not re.search(r"\}\s*finally\s*\{\s*if \(camBack\) \{ try \{ map\.jumpTo\(camBack\); \}[^}]*\} CAMHOLD = false; \} \}", B):
    fails.append("saved camera is not restored in a finally block after the pass planning")
if "map.on(\"moveend\", () => { if (CAMHOLD) return;" not in js:
    fails.append("camera saver does not hold while the planning uses the default camera")
if not re.search(r"if \(\+\+nodes > \d+\) \{ capped = true; return; \}\s*if \(capped\) return;", B):
    fails.append("search node budget does not stop the whole search")
if "if (capped || (best && best.cost === 0)) return;" not in B:
    fails.append("search loop keeps trying other sides after the node budget ran out")
if "if (!cappedRun && (!best || best.cost > 0))" not in B:
    fails.append("capped search still starts the larger second search")

toks = set()
for f in ("index.html", "studio.html", "viewer.js", "slayers/zoom/embed.html"):
    for m in re.finditer(r"(?:embed\.(?:html|js)|viewer\.js)\?v=([A-Za-z0-9_]+)", rd(f)):
        toks.add(m.group(1))
if len(toks) != 1: fails.append(f"Zoomable cache tokens disagree: {sorted(toks)}")

if "--browser" in sys.argv and not fails:
    import asyncio, json, time
    from playwright.async_api import async_playwright
    URL = sys.argv[sys.argv.index("--browser") + 1]
    IPH = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1"
    async def authroute(rt):
        host = rt.request.url.split("/")[2]
        if host.endswith("pages.dev") and os.environ.get("CF_ACCESS_CLIENT_ID"):
            h = dict(rt.request.headers); h["cf-access-client-id"] = os.environ["CF_ACCESS_CLIENT_ID"]; h["cf-access-client-secret"] = os.environ["CF_ACCESS_CLIENT_SECRET"]
            return await rt.continue_(headers=h)
        await rt.continue_()
    async def run():
        async with async_playwright() as p:
            b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"])
            for z in (5.82, 9):
                ctx = await b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=3, is_mobile=True, has_touch=True, user_agent=IPH)
                await ctx.route("**/*", authroute)
                cam = json.dumps({"c": [-121.1, 47.34], "z": z})
                await ctx.add_init_script("try { localStorage.setItem('zoom:cam:web', %s); sessionStorage.setItem('zoom:cam:web', %s); } catch(e){}" % (json.dumps(cam), json.dumps(cam)))
                pg = await ctx.new_page(); t0 = time.time(); ready = None
                await pg.goto(URL, wait_until="commit", timeout=60000)
                while time.time() - t0 < 25:
                    fr = [f for f in pg.frames if "/zoom/" in f.url]
                    if fr:
                        try:
                            if await asyncio.wait_for(fr[0].evaluate("() => !!window.__zoomReady"), 3): ready = time.time() - t0; break
                        except Exception: pass
                    await asyncio.sleep(0.5)
                got = None
                if ready:
                    await pg.wait_for_timeout(3000)
                    fr = [f for f in pg.frames if "/zoom/" in f.url]
                    try: got = await asyncio.wait_for(fr[0].evaluate("() => [window.__map.getZoom(), JSON.parse(localStorage.getItem('zoom:cam:web') || 'null')]"), 5)
                    except Exception: got = None
                print(f"browser saved zoom {z}: ready_after={ready and round(ready, 1)} camera={got}")
                if not ready or ready > 20: fails.append(f"phone with saved zoom {z}: Zoomable not ready within 20 s")
                elif not got or abs(got[0] - z) > 0.01 or not got[1] or abs(got[1].get("z", 0) - z) > 0.01:
                    fails.append(f"phone with saved zoom {z}: saved camera not kept ({got})")
                await ctx.close()
            await b.close()
    asyncio.run(run())

if fails:
    print("FAIL zoom saved-camera freeze check:"); [print("  -", f) for f in fails]; sys.exit(1)
print("PASS zoom saved-camera freeze check (tokens %s)" % sorted(toks))
