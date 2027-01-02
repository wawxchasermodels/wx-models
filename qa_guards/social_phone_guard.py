#!/usr/bin/env python3
"""Social loop maker phone guard (Benjamin 01-01-2027 3:13-3:19 PM PT: "The social loop maker needs to be more phone user
friendly", "Nothing about this page makes sense", "I want to be able to use my model products, not the stupid ones made for social").

On every deploy, loads /social on an emulated phone (390x844, touch) and checks:
  - no horizontal overflow (page and the Studio frame inside it)
  - one set of model pickers: exactly one visible model/run chooser group, no embedded second map page (#slframe holds Studio only)
  - the default run is the newest run listed for the chosen model, and not stale (run date within 2 days of today, PT)
  - the product tabs and View menu (including Zoomable) are present
  - Make loop is visible in the first phone screen, at least 44 px tall
  - primary controls (buttons, selects, summaries, hour step buttons, dock buttons) are at least 44 px tall; checkboxes count
    their label as the tap target
  - form fields use at least 16 px text (no iPhone focus zoom)
  - the 9:16 and 16:9 previews keep their aspect ratio (within 2 %)
  - none of the map-page buttons (Meteogram, Pass Forecaster, Observations, Tides, Request a change) show on Social
  - Zoomable view: the Zoomable frame iframes match the frame canvases (no overlap of the loop settings)

Usage: social_phone_guard.py <site url> [--json PATH]
# GUARD: key=social_phone trigger=NEED_SOCIAL_PHONE limit=registry viewports=390x844 browser=shared upstream=none
"""
import asyncio, sys, os, json, time, re
from datetime import datetime, timezone, timedelta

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

BASE = (sys.argv[1] if len(sys.argv) > 1 else "https://wx-forecast-maps.pages.dev").rstrip("/")

AUDIT = r"""() => {
  const vis = (e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
  const out = { small: [], fs: [] };
  out.sw = document.documentElement.scrollWidth; out.vw = innerWidth;
  for (const e of document.querySelectorAll('select,button,a,input,summary')) {
    if (!vis(e) || e.closest('footer,.lic')) continue;
    if (e.tagName === 'A' && !e.id) continue;          // plain text links are not controls
    const r = e.getBoundingClientRect();
    let h = r.height, w = r.width;
    if (e.type === 'checkbox') { const l = e.closest('label'); if (l && vis(l)) { const lr = l.getBoundingClientRect(); h = Math.max(h, lr.height); w = Math.max(w, lr.width); } }
    if (e.type === 'range') { if (r.height < 44) out.small.push((e.id || 'range') + ':' + Math.round(r.width) + 'x' + Math.round(r.height)); continue; }
    if (h < 43.5 || (e.tagName === 'BUTTON' && w < 43.5)) out.small.push((e.id || e.textContent.trim().slice(0, 16) || e.tagName) + ':' + Math.round(r.width) + 'x' + Math.round(r.height));
    if ((e.tagName === 'SELECT' || (e.tagName === 'INPUT' && !['checkbox', 'range', 'radio'].includes(e.type))) && parseFloat(getComputedStyle(e).fontSize) < 16) out.fs.push((e.id || e.tagName) + ':' + getComputedStyle(e).fontSize);
  }
  const mk = document.getElementById('slmake');
  if (mk && vis(mk)) { const r = mk.getBoundingClientRect(); out.make = { top: Math.round(r.top), bottom: Math.round(r.bottom), h: Math.round(r.height), inView: r.top >= 0 && r.bottom <= innerHeight }; }
  else out.make = null;
  out.saves = [...document.querySelectorAll('#slsave')].filter(vis).length;
  out.makes = [...document.querySelectorAll('button')].filter(vis).filter(b => /^Make loop$/i.test(b.textContent.trim())).length;
  const sels = [...document.querySelectorAll('select')].filter(vis);
  out.visibleSelects = sels.map(s => s.id);
  out.modelPickers = sels.filter(s => s.id === 'slmodel' || s.id === 'smodel' || s.id === 'model').map(s => s.id);
  out.runPickers = sels.filter(s => s.id === 'run').map(s => s.id);
  const run = document.getElementById('run');
  out.runText = run && run.selectedOptions[0] ? run.selectedOptions[0].textContent.trim() : null;
  out.runValue = run ? run.value : null;
  const model = out.runValue ? out.runValue.split('/')[0] : null;
  out.modelRuns = run ? [...run.options].filter(o => o.value.split('/')[0] === model).map(o => o.value) : [];
  out.tabs = [...document.querySelectorAll('#tabs button')].filter(vis).map(b => b.textContent.trim());
  const view = document.getElementById('view');
  out.views = view ? [...view.options].map(o => o.value) : [];
  const asp = (id) => { const e = document.getElementById(id); if (!e) return null; const r = e.getBoundingClientRect(); return r.height ? +(r.width / r.height).toFixed(3) : 0; };
  out.cv = asp('cv'); out.ch = asp('ch');
  out.mapButtons = ['mgbtn', 'pfbtn', 'obsbtn', 'tidebtn', 'rqb'].filter(id => { const e = document.getElementById(id); return e && vis(e); });
  out.iframes = [...document.querySelectorAll('iframe')].filter(vis).map(i => i.className || i.id);
  out.ready = !!window.__socialLoopReady;
  return out;
}"""

ZOOM = r"""() => {
  const cv = document.getElementById('cv'), ch = document.getElementById('ch');
  const rc = (e) => { const r = e.getBoundingClientRect(); return [r.left, r.top + scrollY, r.width, r.height]; };
  const fr = [...document.querySelectorAll('body > iframe.zoomfr')].map(i => ({ host: i.dataset.host, r: rc(i) }));
  const mp = rc(document.getElementById('mp4p'));
  return { cv: rc(cv), ch: rc(ch), fr, mpTop: mp[1], view: document.getElementById('view').value };
}"""

def run_date(value):
    # run values look like "hrrr/2027010118" or contain YYYYMMDD
    m = re.search(r"(20\d\d)(\d\d)(\d\d)", value or "")
    if not m: return None
    return datetime(int(m.group(1)), int(m.group(2)), int(m.group(3)), tzinfo=timezone.utc)

async def wait_ready(fr_page, timeout=60000):
    t0 = time.time()
    while (time.time() - t0) * 1000 < timeout:
        if len(fr_page.frames) > 1:
            try:
                if await fr_page.frames[1].evaluate("() => !!window.__socialLoopReady && !!document.querySelector('#run option')"):
                    return fr_page.frames[1]
            except Exception:
                pass
        await fr_page.wait_for_timeout(400)  # fixed-wait-ok: poll interval inside a readiness loop
    raise RuntimeError("Social loop maker did not become ready")

async def main():
    fails, info = [], {}
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
        for view in ["wa", "zoomable"]:
            ctx = await b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
            host = BASE.split("//", 1)[-1].split("/", 1)[0]
            if host.endswith("wx-forecast-maps.pages.dev"):
                await ctx.route("https://*.wx-forecast-maps.pages.dev/**", qa.add_hdr)
                await ctx.route("https://wx-forecast-maps.pages.dev/**", qa.add_hdr)
            pg = await ctx.new_page()
            await pg.goto(BASE + "/social?view=" + view, wait_until="load", timeout=60000)
            try:
                f = await wait_ready(pg)
            except RuntimeError:
                # Old Social page (no Studio-based loop maker): audit the page itself so the failure is reported, not crashed.
                f = pg.main_frame
                fails.append(f"social phone {view}: the new loop maker (Studio-based, __socialLoopReady) did not load")
            try:
                await f.wait_for_function("() => { const c = document.getElementById('cv'); return c && c.getBoundingClientRect().height > 50; }", timeout=30000)
            except Exception:
                fails.append(f"{view}: 9:16 preview never drew")
            await pg.wait_for_timeout(6000)  # fixed-wait-ok: lets the latest run list and first frame settle before measuring
            try:
                a = await f.evaluate(AUDIT)
            except Exception as e:
                fails.append(f"social phone {view}: page could not be audited ({str(e)[:120]})")
                await ctx.close()
                continue
            o = await pg.evaluate("() => [document.documentElement.scrollWidth, innerWidth]")
            a["outer"] = o
            info[view] = a
            tag = f"social phone {view}"
            if a["sw"] > a["vw"] + 1 or o[0] > o[1] + 1:
                fails.append(f"{tag}: horizontal overflow (frame {a['sw']}/{a['vw']}, page {o[0]}/{o[1]})")
            if a["small"]:
                fails.append(f"{tag}: tap targets under 44 px: " + ", ".join(a["small"][:12]))
            if a["fs"]:
                fails.append(f"{tag}: form text under 16 px (iPhone zoom): " + ", ".join(a["fs"]))
            if not a["make"] or not a["make"]["inView"] or a["make"]["h"] < 44:
                fails.append(f"{tag}: Make loop not visible on the first phone screen ({a['make']})")
            if a["makes"] != 1 or a["saves"] != 1:
                fails.append(f"{tag}: expected one Make loop and one Save, found {a['makes']} / {a['saves']}")
            if len(a["modelPickers"]) != 1 or len(a["runPickers"]) != 1:
                fails.append(f"{tag}: expected a single model picker and run picker, found {a['modelPickers']} / {a['runPickers']}")
            if a["modelRuns"] and a["runValue"] != a["modelRuns"][0]:
                fails.append(f"{tag}: default run {a['runValue']} is not the newest listed run {a['modelRuns'][0]}")
            rd = run_date(a["runValue"])
            now = datetime.now(timezone.utc)
            if rd is None or (now - rd) > timedelta(days=2):
                fails.append(f"{tag}: default run looks stale: {a['runText']} ({a['runValue']})")
            if "zoomable" not in a["views"] or len(a["tabs"]) < 4:
                fails.append(f"{tag}: product tabs / Zoomable view missing (tabs {a['tabs']}, views {a['views']})")
            if not a["cv"] or abs(a["cv"] - 9 / 16) > 0.02 or not a["ch"] or abs(a["ch"] - 16 / 9) > 0.04:
                fails.append(f"{tag}: preview aspect wrong (9:16 {a['cv']}, 16:9 {a['ch']})")
            if a["mapButtons"]:
                fails.append(f"{tag}: map-page buttons showing on Social: {a['mapButtons']}")
            if view == "zoomable":
                try:
                    z = await f.evaluate(ZOOM)
                except Exception as e:
                    z = None
                    fails.append(f"social phone zoomable: Zoomable frames could not be measured ({str(e)[:100]})")
                if z is not None:
                  info["zoom"] = z
                  if z["view"] != "zoomable" or len(z["fr"]) < 2:
                      fails.append("social phone zoomable: Zoomable frames missing")
                  for fr in z["fr"]:
                      c = z["cv"] if fr["host"] == "fv" else z["ch"]
                      if abs(fr["r"][2] - c[2]) > 2 or abs(fr["r"][3] - c[3]) > 2:
                          fails.append(f"social phone zoomable: {fr['host']} Zoomable frame {round(fr['r'][2])}x{round(fr['r'][3])} does not match its preview {round(c[2])}x{round(c[3])}")
                      if fr["r"][1] + fr["r"][3] > z["mpTop"] + 2:
                          fails.append(f"social phone zoomable: {fr['host']} Zoomable frame runs into the loop settings")
            await ctx.close()
        await b.close()
    res = {"ok": not fails, "fails": fails, "info": info}
    if JSON_OUT:
        json.dump(res, open(JSON_OUT, "w"), indent=1)
    for k, a in info.items():
        if k == "zoom": continue
        print(f"  {k}: run {a['runText']}, overflow {a['sw']}/{a['vw']}, small {len(a['small'])}, make {a['make']}, pickers {a['modelPickers']}+{a['runPickers']}, aspect {a['cv']}/{a['ch']}")
    if fails:
        print("social phone guard: FAIL")
        for x in fails: print("  - " + x)
        return 1
    print("social phone guard: OK")
    return 0

if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
