#!/usr/bin/env python3
"""Smooth hour-bar scrubbing guard (blocking ship guard since 12-26-26, Benjamin 9:58-10:01 AM PT:
"Remember, when I press down on my arrow keys, the website needs to scroll through model data smoothly with no problem at all.
Same with clicking and dragging while holding the hour scrubber." + "The smooth scrubbing needs to be assured with every single change we make."
+ "Check every single product to see which ones are bogged down, like precip type products on hrrr and RRFS").

Tests BOTH held ArrowRight key-repeat stepping AND continuous click-and-drag across #step on Desktop (1600x900) first, then Phone (390x844),
covering representative smooth products (IFS t2m) and heavy precip-type / upper-air products (HRRR ptype, HRRR w500, RRFS ptype, HRRR ptype Zoomable).
Also tests held arrow keys and click-and-drag immediately after the first data appears on the default Zoomable map (desktop, then phone).
Usage: scrub_smooth_guard.py <site url> [--json PATH]      OVERRIDE_SITE=<site dir> serves local files instead of the URL's.
# GUARD: key=scrub_smooth trigger=NEED_SCRUB_SMOOTH limit=registry viewports=1600x900,390x844 upstream=none browser=shared fixed-wait-ok: waits for initial frame + neighbor cache settle and paces arrow-key repeats / slider drag steps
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

B = sys.argv[1].rstrip("/")
LOCAL = os.environ.get("OVERRIDE_SITE")

# (label, viewport, mobile, model, prod, view, max_gap_ms, min_key_steps, min_drag_steps)
CASES = [
    ("desk_hrrr_ptype_wa",   {"width": 1600, "height": 900}, False, "hrrr", "ptype", "wa",       550, 5, 8),
    ("desk_hrrr_w500_wa",    {"width": 1600, "height": 900}, False, "hrrr", "w500",  "wa",       550, 5, 8),
    ("desk_rrfs_ptype_wa",   {"width": 1600, "height": 900}, False, "rrfs", "ptype", "wa",       450, 6, 10),
    ("desk_ifs_t2m_wa",      {"width": 1600, "height": 900}, False, "ifs",  "t2m",   "wa",       350, 7, 10),
    ("desk_hrrr_ptype_zoom", {"width": 1600, "height": 900}, False, "hrrr", "ptype", "zoomable", 850, 3, 6),
    ("phone_hrrr_t2m_wa",    {"width": 390,  "height": 844}, True,  "hrrr", "t2m",   "wa",       550, 5, 8),
]

RECS = []
def rec(msg):
    RECS.append(msg)
    print("FAIL:", msg, flush=True)

async def install_local_override(pg):
    async def handler(route):
        p = urlparse(route.request.url).path.lstrip("/")
        if LOCAL and p and not p.startswith("d/") and p.endswith(".js") and os.path.isfile(os.path.join(LOCAL, p)):
            fp = os.path.join(LOCAL, p)
            await route.fulfill(status=200, body=open(fp, "rb").read(), content_type="application/javascript; charset=utf-8", headers={"cache-control": "no-store"})
            return
        await qa.add_hdr(route)
    await pg.route("**/*", handler)

async def run_case(browser, label, vp, mobile, model, prod, view, max_gap_ms, min_key_steps, min_drag_steps):
    ctx = await browser.new_context(
        viewport=vp,
        is_mobile=mobile,
        has_touch=mobile,
    )
    pg = await ctx.new_page()
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)[:160]))
    await install_local_override(pg)
    try:
        url = f"{B}/?view={view}&model={model}&prod={prod}"
        await pg.goto(url, wait_until="domcontentloaded", timeout=25000)
        if view == "zoomable":
            await pg.wait_for_function("() => window.__S && window.__S.run && document.querySelector('iframe[src*=embed]')", timeout=20000)
            await pg.wait_for_timeout(2500)  # fixed-wait-ok: let initial zoomable frame + first neighbor cache settle
        else:
            await pg.wait_for_function("() => window.__S && window.__S.timings && window.__S.timings.length > 0", timeout=20000)
            await pg.wait_for_timeout(1500)  # fixed-wait-ok: let first neighbor hours settle

        # New runs are published before all hours arrive. If the newest run is partial and too short
        # for the full test, select the newest complete run of the same model through the Runs menu.
        # Never lower the thresholds: every case must pass its original arrow-key and drag requirements.
        info = await pg.evaluate("""() => {
            const S = window.__S, R = S.runs[S.run];
            return {run: S.run, n: R.steps.length, complete: R.complete, prod: S.prod};
        }""")
        if info["prod"] != prod or not str(info["run"]).startswith(model + "/"):
            raise RuntimeError(f"opened {info['run']} {info['prod']}, expected {model} {prod}")
        enough = max(18, min_key_steps + 1, min_drag_steps * 2)
        if info["complete"] is False and info["n"] < enough:
            chosen = await pg.evaluate("""async ({model, prod, enough, current}) => {
                const S = window.__S, P = PRODS()[prod];
                const cycles = [...((S.man.runs || {})[model] || [])].reverse();
                for (const c of cycles) {
                    const r = model + "/" + c;
                    if (r === current) continue;
                    try {
                        const R = await loadRun(r);
                        if (R && R.complete !== false && R.steps.length >= enough &&
                            P && P.fields.every(f => (R.fields || []).includes(f))) return r;
                    } catch (e) {}
                }
                return null;
            }""", {"model": model, "prod": prod, "enough": enough, "current": info["run"]})
            if not chosen:
                raise RuntimeError(f"partial run {info['run']} has {info['n']} hours and no complete {model} run is available")
            print(f"  {label}: partial {info['run']} has {info['n']} hours; testing complete {chosen} with full thresholds", flush=True)
            await pg.evaluate("""(r) => {
                const sel = document.getElementById('run');
                sel.value = r;
                sel.dispatchEvent(new Event('change', {bubbles: true}));
            }""", chosen)
            await pg.wait_for_function("(r) => window.__S.run === r && !window.__S.busy", arg=chosen, timeout=20000)
            await pg.evaluate("""async () => {
                const S = window.__S;
                S.i = 0; document.getElementById('step').value = 0;
                await draw();
            }""")
            await pg.wait_for_function("""() => {
                const S = window.__S;
                if (S.busy || S.i !== 0) return false;
                const f = S.runs[S.run].steps[0].f;
                if (S.zoomable) {
                    const fr = document.querySelector('iframe.zoomfr');
                    const z = fr && fr.contentWindow && fr.contentWindow.__zoomState;
                    return !!z && z.run === S.run && z.f === f;
                }
                return String(window.__drawn || '').split('~')[0] === S.prod + '/' + S.view + '/' + f;
            }""", timeout=20000)
            await pg.wait_for_timeout(1500)  # fixed-wait-ok: let first neighbor hours of the complete run settle

        # Start rAF frame-gap recorder
        await pg.evaluate("""() => {
            window.__sgGaps = [];
            window.__sgOn = true;
            let last = performance.now();
            function tick(now) {
                if (!window.__sgOn) return;
                window.__sgGaps.push(now - last);
                last = now;
                requestAnimationFrame(tick);
            }
            requestAnimationFrame(tick);
        }""")

        # 1) Held ArrowRight key-repeat stepping (10 repeats)
        i0 = await pg.evaluate("() => window.__S ? window.__S.i : -1")
        for k in range(10):
            await pg.evaluate("(rep) => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', repeat: rep, bubbles: true }))", k > 0)
            await pg.wait_for_timeout(55)  # fixed-wait-ok: realistic ~18 Hz OS key-repeat cadence
        await pg.wait_for_timeout(200)  # fixed-wait-ok: final frame settle
        i1 = await pg.evaluate("() => window.__S ? window.__S.i : -1")
        kstats = await pg.evaluate("""() => {
            const g = window.__sgGaps.slice().sort((a,b)=>a-b);
            window.__sgGaps = [];
            return { n: g.length, p50: +(g[Math.floor(g.length*0.5)]||0).toFixed(1), p95: +(g[Math.floor(g.length*0.95)]||0).toFixed(1), max: +(g[g.length-1]||0).toFixed(1) };
        }""")

        # 2) Continuous click-and-drag across #step hour scrubber (scales cleanly with partial runs)
        sl = pg.locator("#step")
        mx = int(await sl.get_attribute("max") or 0)
        box = await sl.bounding_box()
        i2 = i1
        d_span = 0
        dstats = {"n": 0, "p50": 0, "p95": 0, "max": 0}
        if not box:
            rec(f"{label}: #step slider not visible")
        else:
            y = box["y"] + box["height"] / 2
            x0 = box["x"] + box["width"] * 0.05
            x1 = box["x"] + box["width"] * 0.85
            await pg.mouse.move(x0, y)
            await pg.mouse.down()
            visited = [await pg.evaluate("() => window.__S ? window.__S.i : -1")]
            for s in range(1, 16):
                await pg.mouse.move(x0 + (x1 - x0) * (s / 15), y)
                await pg.wait_for_timeout(35)  # fixed-wait-ok: realistic pointer drag cadence
                visited.append(await pg.evaluate("() => window.__S ? window.__S.i : -1"))
            await pg.mouse.up()
            await pg.wait_for_timeout(200)  # fixed-wait-ok: final drag frame settle
            i2 = await pg.evaluate("() => window.__S ? window.__S.i : -1")
            visited.append(i2)
            good_v = [v for v in visited if v >= 0]
            d_span = (max(good_v) - min(good_v)) if good_v else 0
            dstats = await pg.evaluate("""() => {
                window.__sgOn = false;
                const g = window.__sgGaps.slice().sort((a,b)=>a-b);
                return { n: g.length, p50: +(g[Math.floor(g.length*0.5)]||0).toFixed(1), p95: +(g[Math.floor(g.length*0.95)]||0).toFixed(1), max: +(g[g.length-1]||0).toFixed(1) };
            }""")

        k_adv = i1 - i0
        need_k = min_key_steps
        need_d = min_drag_steps
        print(f"  {label:22s} | run={await pg.evaluate('() => window.__S.run')} max={mx:2d} | key {i0}->{i1} (+{k_adv}) p50={kstats['p50']:4.1f} p95={kstats['p95']:5.1f} max={kstats['max']:5.1f}ms | drag span={d_span} (->{i2}) p95={dstats['p95']:5.1f} max={dstats['max']:5.1f}ms", flush=True)

        if k_adv < need_k:
            rec(f"{label}: arrow-key hold only advanced {k_adv} steps (need >= {need_k}, max={mx})")
        if kstats["max"] > max_gap_ms:
            rec(f"{label}: arrow-key hold max rAF gap {kstats['max']}ms > {max_gap_ms}ms")
        if d_span < need_d:
            rec(f"{label}: slider drag only spanned {d_span} steps (need >= {need_d}, max={mx})")
        if box:
            forward = i2 - visited[0]
            if forward < need_d:
                rec(f"{label}: slider drag advanced only {forward} steps from press to release (need >= {need_d}, max={mx})")
            if any(b < a for a, b in zip(visited, visited[1:])):
                rec(f"{label}: slider drag moved backwards: {visited}")
            try:
                await pg.wait_for_function("""() => {
                    const S = window.__S, st = S.runs[S.run].steps[S.i];
                    if (!st || S.dragging || +document.getElementById('step').value !== S.i) return false;
                    if (S.zoomable) {
                        const fr = document.querySelector('iframe.zoomfr');
                        const z = fr && fr.contentWindow && fr.contentWindow.__zoomState;
                        return !!z && z.run === S.run && z.f === st.f;
                    }
                    return String(window.__drawn || '').split('~')[0] === S.prod + '/' + S.view + '/' + st.f;
                }""", timeout=3000)
            except Exception:
                rec(f"{label}: map or slider did not match the hour selected by dragging")
        if dstats["max"] > max_gap_ms:
            rec(f"{label}: slider drag max rAF gap {dstats['max']}ms > {max_gap_ms}ms")
        for e in errs:
            rec(f"{label}: pageerror {e}")
    except Exception as e:
        rec(f"{label}: guard error {type(e).__name__}: {str(e)[:160]}")
    finally:
        await pg.unroute_all(behavior="ignoreErrors")
        await ctx.close()


async def run_model_switch_check(browser):
    """Verify clicking/selecting a different model switches promptly even while preloading is active."""
    ctx = await browser.new_context(viewport={"width": 1600, "height": 900}, is_mobile=False, has_touch=False)
    pg = await ctx.new_page()
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)[:160]))
    await install_local_override(pg)
    try:
        await pg.goto(f"{B}/?view=wa&model=hrrr&prod=ptype", wait_until="domcontentloaded", timeout=25000)
        await pg.wait_for_function("() => window.__S && window.__S.timings && window.__S.timings.length > 0", timeout=20000)
        for target_m in ("ifs", "gfs", "rrfs"):
            t0 = time.perf_counter()
            picked = await pg.evaluate("""(m) => {
                const sel = document.getElementById('run');
                const opt = [...sel.options].find(o => o.value.startsWith(m + '/'));
                if (!opt) return null;
                sel.value = opt.value;
                sel.dispatchEvent(new Event('change', { bubbles: true }));
                return opt.value;
            }""", target_m)
            if not picked:
                rec(f"model_switch_{target_m}: no run available in the Runs menu")
                continue
            await pg.wait_for_function("(want) => window.__S && window.__S.run === want && !window.__S.busy", arg=picked, timeout=8000)
            ms = (time.perf_counter() - t0) * 1000
            print(f"  model_switch -> {picked:16s} | {ms:.0f}ms", flush=True)
            if ms > 3000:
                rec(f"model_switch_{target_m}: took {ms:.0f}ms (> 3000ms)")
        for e in errs:
            rec(f"model_switch: pageerror {e}")
    except Exception as e:
        rec(f"model_switch: guard error {type(e).__name__}: {str(e)[:160]}")
    finally:
        await pg.unroute_all(behavior="ignoreErrors")
        await ctx.close()


# Fixed additional coverage: start scrubbing as soon as the first weather frame is visible.
# No neighbor-cache settling wait, no retries, and a constant number of cases on every deploy.
EARLY_CASES = [
    ("desk_immediate_keys",  {"width": 1600, "height": 900}, False, "keys", 1500, 1800),
    ("desk_immediate_drag",  {"width": 1600, "height": 900}, False, "drag", 1500, 1800),
    ("phone_immediate_keys", {"width": 390,  "height": 844}, True,  "keys", 1000, 1500),
    ("phone_immediate_drag", {"width": 390,  "height": 844}, True,  "drag", 1000, 1500),
]

EARLY_INIT = r"""
(() => {
  if (window === window.top) {
    window.__earlyScrub = { first: null, frames: [], start: null, released: null };
  }
  let commit;
  Object.defineProperty(window, '__zoomCommit', {
    configurable: true, enumerable: true,
    get() { return commit; },
    set(v) {
      commit = v;
      try {
        const t = window.top, rec = t.__earlyScrub, z = window.__zoomState;
        if (!rec || !v || !z) return;
        const now = t.performance.now();
        const last = rec.frames[rec.frames.length - 1];
        if (rec.first === null) rec.first = now;
        if (!last || last.run !== z.run || last.pid !== z.pid || last.f !== z.f)
          rec.frames.push({ t: now, run: z.run, pid: z.pid, f: z.f });
      } catch (e) {}
    }
  });
})();
"""

async def run_early_case(browser, label, vp, mobile, action, first_limit, gap_limit):
    ctx = await browser.new_context(viewport=vp, is_mobile=mobile, has_touch=mobile)
    pg = await ctx.new_page()
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)[:160]))
    try:
        await ctx.add_init_script(EARLY_INIT)
        await install_local_override(pg)
        await pg.goto(f"{B}/", wait_until="domcontentloaded", timeout=25000)
        await pg.wait_for_function("() => window.__earlyScrub && window.__earlyScrub.first !== null", timeout=20000, polling="raf")
        info = await pg.evaluate("""() => {
            const S = window.__S, r = window.__earlyScrub;
            return {i: S.i, n: S.runs[S.run].steps.length, zoom: !!S.zoomable, first: r.first};
        }""")
        if not info["zoom"]:
            raise RuntimeError("default page did not open the Zoomable map")
        if info["n"] < 2:
            raise RuntimeError("run has fewer than two forecast hours")
        forward = info["n"] - 1 - info["i"] >= info["i"]
        key = "ArrowRight" if forward else "ArrowLeft"
        sl = pg.locator("#step")
        box = None
        if action == "drag":
            box = await sl.bounding_box()
            if not box:
                raise RuntimeError("#step slider not visible")

        await pg.evaluate("""() => {
            const r = window.__earlyScrub;
            r.start = performance.now();
            r.n0 = r.frames.length;
        }""")
        if action == "keys":
            try:
                await pg.keyboard.down(key)
                for _ in range(9):
                    await pg.wait_for_timeout(70)  # fixed-wait-ok: realistic held-key repeat cadence
                    await pg.keyboard.down(key)
            finally:
                await pg.keyboard.up(key)
        else:
            y = box["y"] + box["height"] / 2
            a, b = (0.05, 0.65) if forward else (0.95, 0.35)
            x0 = box["x"] + box["width"] * a
            x1 = box["x"] + box["width"] * b
            await pg.mouse.move(x0, y)
            await pg.mouse.down()
            try:
                for s in range(1, 13):
                    await pg.mouse.move(x0 + (x1 - x0) * s / 12, y)
                    await pg.wait_for_timeout(50)  # fixed-wait-ok: realistic pointer drag cadence
            finally:
                await pg.mouse.up()

        await pg.evaluate("() => { window.__earlyScrub.released = performance.now(); }")
        matched = True
        try:
            await pg.wait_for_function("""() => {
                const S = window.__S, st = S && S.runs[S.run] && S.runs[S.run].steps[S.i];
                const fr = document.querySelector('iframe.zoomfr');
                const z = fr && fr.contentWindow && fr.contentWindow.__zoomState;
                return !!st && !S.dragging && +document.getElementById('step').value === S.i &&
                       !!z && z.run === S.run && z.pid === S.prod && z.f === st.f;
            }""", timeout=3000)
        except Exception:
            matched = False

        d = await pg.evaluate("""() => {
            const r = window.__earlyScrub, S = window.__S;
            const fs = r.frames.slice(r.n0);
            const during = fs.filter(f => f.t <= r.released);
            let gap = 0, prev = r.start;
            for (const f of fs) { gap = Math.max(gap, f.t - prev); prev = f.t; }
            const initial = r.n0 ? r.frames[r.n0 - 1] : null;
            const seq = (initial ? [initial] : []).concat(fs);
            return {
                end: S.i, displayed: fs.length, during: during.length,
                firstChange: fs.length ? Math.round(fs[0].t - r.start) : null,
                maxGap: Math.round(gap),
                mixed: seq.some(f => f.run !== S.run || f.pid !== S.prod),
                hours: seq.map(f => f.f)
            };
        }""")
        print(f"  {label:22s} | first data {info['first']:.0f}ms | first change {d['firstChange']}ms | "
              f"max change gap {d['maxGap']}ms | displayed {d['displayed']} ({d['during']} during input) | "
              f"hour index {info['i']}->{d['end']}", flush=True)

        advanced = d["end"] - info["i"] if forward else info["i"] - d["end"]
        need = min(3, info["n"] - 1)
        if advanced < need:
            rec(f"{label}: immediate {action} advanced only {advanced} steps (need >= {need})")
        if d["firstChange"] is None:
            rec(f"{label}: immediate {action} did not display another hour")
        elif d["firstChange"] > first_limit:
            rec(f"{label}: immediate {action} first displayed change took {d['firstChange']}ms > {first_limit}ms")
        if d["during"] < min(2, info["n"] - 1):
            rec(f"{label}: immediate {action} displayed only {d['during']} changed hours before release")
        if d["maxGap"] > gap_limit:
            rec(f"{label}: immediate {action} max displayed-hour gap {d['maxGap']}ms > {gap_limit}ms")
        hours = d["hours"]
        if d["mixed"] or any((b < a if forward else b > a) for a, b in zip(hours, hours[1:])):
            rec(f"{label}: immediate {action} displayed hours out of order: {hours}")
        if not matched:
            rec(f"{label}: map or slider did not match the final hour after immediate {action}")
        for e in errs:
            rec(f"{label}: pageerror {e}")
    except Exception as e:
        rec(f"{label}: guard error {type(e).__name__}: {str(e)[:160]}")
    finally:
        await pg.unroute_all(behavior="ignoreErrors")
        await ctx.close()


async def run_phone_load_recovery_check(p):
    """Fixed-time WebKit phone regression check (12-28): multi-product load (incl. ECMWF MSLP Anomaly late hour),
    transient Load-failed retry recovery, and expired Cloudflare Access redirect detection."""
    label = "phone_webkit_load_recovery"
    btype = getattr(p, "webkit", None)
    browser = None
    try:
        browser = await btype.launch(headless=True) if btype else await p.chromium.launch(headless=True)
    except Exception:
        browser = await p.chromium.launch(headless=True)
    ctx = await browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    pg = await ctx.new_page()
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)[:160]))
    aborted_once = {"done": False}
    try:
        bhost = urlparse(B).hostname or ""
        async def route_fn(route):
            u = route.request.url
            pu = urlparse(u)
            if (not aborted_once["done"]) and "/d/runs/ifs/" in u and u.endswith(".png"):
                aborted_once["done"] = True
                await route.abort("failed")
                return
            p0 = pu.path.lstrip("/")
            if LOCAL and p0 and not p0.startswith("d/") and p0.endswith(".js") and os.path.isfile(os.path.join(LOCAL, p0)):
                fp = os.path.join(LOCAL, p0)
                await route.fulfill(status=200, body=open(fp, "rb").read(), content_type="application/javascript; charset=utf-8", headers={"cache-control": "no-store"})
                return
            if pu.hostname == bhost or (pu.hostname or "").endswith(".pages.dev"):
                await qa.add_hdr(route)
            else:
                await route.continue_()
        await pg.route("**/*", route_fn)
        await pg.goto(B, wait_until="domcontentloaded", timeout=30000)
        await pg.wait_for_function("() => { try { return !!document.querySelector('iframe')?.contentWindow?.__zoomState?.ready; } catch(e) { return false; } }", timeout=20000)

        opts = await pg.locator("#run option").all_text_contents()
        ecmwf_opt = next((o for o in opts if "ECMWF 0.25" in o), None)
        if ecmwf_opt:
            await pg.locator("#run").select_option(label=ecmwf_opt)
            await pg.wait_for_timeout(1200)
            other_btn = pg.locator("button", has_text="Other").first
            if await other_btn.count():
                await other_btn.click()
                await pg.wait_for_timeout(400)
            popts = await pg.locator("#prod option").all_text_contents()
            mslp_opt = next((o for o in popts if "MSLP Anomaly" in o), None)
            if mslp_opt:
                await pg.locator("#prod").select_option(label=mslp_opt)
                sl = pg.locator("#step")
                mx = int(await sl.get_attribute("max") or "0")
                if mx > 10:
                    await sl.fill(str(min(55, mx - 2)))
                    await sl.dispatch_event("input")
                    await sl.dispatch_event("change")
                await pg.wait_for_function(
                    "() => { try { const zs = document.querySelector('iframe')?.contentWindow?.__zoomState; return !!(zs && zs.ready && zs.pid === 'mslpa' && !zs.nodata); } catch(e) { return false; } }",
                    timeout=20000,
                )

        st = await pg.evaluate("""() => {
            const f = document.querySelector('iframe');
            let msg = '';
            try { msg = f?.contentDocument?.querySelector('#msg, .msg')?.textContent?.trim() || ''; } catch(e) {}
            return { msg, err: document.getElementById('err')?.textContent?.trim() || '', hasCheck: typeof window.__wxCheckAccess === 'function' };
        }""")
        if st["msg"]:
            rec(f"{label}: map overlay error after recovery: {st['msg']}")
        if st["err"]:
            rec(f"{label}: #err text after recovery: {st['err']}")
        if not st["hasCheck"]:
            rec(f"{label}: missing __wxCheckAccess session-expiry detector")
        # Verify expired-Access opaqueredirect detection without actually reloading the test page
        det = await pg.evaluate("""async () => {
            const orig = window.fetch;
            try {
                sessionStorage.setItem('wx:authReloadAt', String(Date.now()));
                window.fetch = async () => ({ type: 'opaqueredirect', status: 0, ok: false });
                return await window.__wxCheckAccess(new TypeError('Load failed'), '/d/runs/ifs/test.png');
            } finally {
                window.fetch = orig;
            }
        }""")
        if not det:
            rec(f"{label}: __wxCheckAccess failed to detect opaqueredirect session expiry")
        for e in errs:
            rec(f"{label}: pageerror {e}")
        print(f"  {label:22s} | transient_abort_recovered={aborted_once['done']} | access_detect={det} | err={st['err']!r}", flush=True)
    except Exception as e:
        rec(f"{label}: guard error {type(e).__name__}: {str(e)[:160]}")
    finally:
        await pg.unroute_all(behavior="ignoreErrors")
        await ctx.close()
        await browser.close()


async def run_studio_zoom_scrub_check(browser):
    """Permanent guard (12-31): Studio Zoomable RRFS ptype continuous #hscrub drag must stay responsive
    (no hidden-canvas redraw freezes, intermediate hours painted during drag, #shour tracks, both frames settle)."""
    label = "studio_zoom_rrfs_ptype"
    ctx = await browser.new_context(viewport={"width": 1600, "height": 1000}, device_scale_factor=2)
    pg = await ctx.new_page()
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)[:160]))
    await install_local_override(pg)
    try:
        await pg.goto(f"{B}/studio.html?model=rrfs&prod=ptype&view=zoomable&studio=1&zbase=pnwt", wait_until="domcontentloaded", timeout=30000)
        await pg.wait_for_function("""() => {
            const ifs = [...document.querySelectorAll('iframe')].filter(f => f.src && f.src.includes('embed'));
            return ifs.length === 2 && ifs.every(f => f.contentWindow && f.contentWindow.__zoomState && f.contentWindow.__zoomState.ready);
        }""", timeout=30000)
        await pg.wait_for_timeout(1200)
        # Same rule as the other scrub cases: a newly published partial run can have too few hours.
        # Test the newest complete RRFS run instead, keeping every Studio threshold unchanged.
        info = await pg.evaluate("""() => {
            const S = window.__S, R = S.runs[S.run];
            return {run: S.run, n: R.steps.length, complete: R.complete, prod: S.prod};
        }""")
        if info["complete"] is False and info["n"] < 18:
            chosen = await pg.evaluate("""async () => {
                const S = window.__S, P = PRODS()["ptype"];
                for (const c of [...((S.man.runs || {}).rrfs || [])].reverse()) {
                    const r = "rrfs/" + c;
                    if (r === S.run) continue;
                    try {
                        const R = await loadRun(r);
                        if (R && R.complete !== false && R.steps.length >= 18 &&
                            P && P.fields.every(f => (R.fields || []).includes(f))) return r;
                    } catch (e) {}
                }
                return null;
            }""")
            if not chosen:
                raise RuntimeError(f"partial run {info['run']} has {info['n']} hours and no complete rrfs run is available")
            print(f"  {label}: partial {info['run']} has {info['n']} hours; testing complete {chosen} with full thresholds", flush=True)
            await pg.evaluate("""(r) => {
                const sel = document.getElementById('run');
                sel.value = r;
                sel.dispatchEvent(new Event('change', {bubbles: true}));
            }""", chosen)
            await pg.wait_for_function("""(r) => {
                const S = window.__S;
                const ifs = [...document.querySelectorAll('iframe')].filter(f => f.src && f.src.includes('embed'));
                return S.run === r && !S.busy && ifs.length === 2 && ifs.every(f => {
                    const z = f.contentWindow && f.contentWindow.__zoomState;
                    return !!z && z.ready && z.run === r;
                });
            }""", arg=chosen, timeout=30000)
            await pg.wait_for_timeout(1200)  # fixed-wait-ok: let first neighbor hours of the complete run settle

        bar = await pg.evaluate("() => { const el = document.getElementById('hscrub') || document.getElementById('step'); const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }")
        if not bar or bar["w"] < 100:
            rec(f"{label}: #hscrub bar missing or collapsed")
            return
        await pg.evaluate("""() => {
            window.__stProf = { gaps: [], on: true };
            let last = performance.now();
            (function tick(now) { if (!window.__stProf.on) return; window.__stProf.gaps.push(now - last); last = now; requestAnimationFrame(tick); })(last);
        }""")
        y = bar["y"] + bar["h"] / 2
        x0, x1 = bar["x"] + bar["w"] * 0.10, bar["x"] + bar["w"] * 0.68
        await pg.mouse.move(x0, y)
        await pg.mouse.down()
        samples = []
        try:
            for k in range(1, 26):
                await pg.mouse.move(x0 + (x1 - x0) * k / 25, y)
                await pg.wait_for_timeout(40)
                samples.append(await pg.evaluate("""() => {
                    const S = window.__S, st = S && S.runs[S.run] && S.runs[S.run].steps[S.i];
                    const ifs = [...document.querySelectorAll('iframe')].filter(f => f.src && f.src.includes('embed'));
                    return { wantF: st ? st.f : null, shour: (document.getElementById('shour') || {}).textContent || '', shown: ifs.map(f => f.contentWindow && f.contentWindow.__zoomState ? f.contentWindow.__zoomState.f : null) };
                }"""))
        finally:
            await pg.mouse.up()
        settled = True
        try:
            await pg.wait_for_function("""() => {
                const S = window.__S, st = S && S.runs[S.run] && S.runs[S.run].steps[S.i];
                const ifs = [...document.querySelectorAll('iframe')].filter(f => f.src && f.src.includes('embed'));
                return !!st && !S.dragging && ifs.length === 2 && ifs.every(f => f.contentWindow && f.contentWindow.__zoomState && f.contentWindow.__zoomState.f === st.f);
            }""", timeout=4000)
        except Exception:
            settled = False
        gaps = sorted(await pg.evaluate("() => { window.__stProf.on = false; return window.__stProf.gaps; }"))
        max_gap = round(gaps[-1], 1) if gaps else 0.0
        p95_gap = round(gaps[min(len(gaps) - 1, int(len(gaps) * 0.95))], 1) if gaps else 0.0
        lags = [abs(s["wantF"] - s["shown"][1]) for s in samples if s["wantF"] is not None and len(s["shown"]) > 1 and s["shown"][1] is not None]
        max_lag = max(lags) if lags else 999
        uniq = len({s["shown"][1] for s in samples if len(s["shown"]) > 1 and s["shown"][1] is not None})
        uniq_shour = len({s["shour"] for s in samples if s["shour"]})
        print(f"  {label:22s} | uniq={uniq} shour={uniq_shour} max_lag={max_lag}h | drag rAF p95={p95_gap:.1f}ms max={max_gap:.1f}ms | settled={settled}", flush=True)
        if uniq < 5:
            rec(f"{label}: Studio Zoomable drag painted only {uniq} intermediate hours (need >= 5)")
        if uniq_shour < 5:
            rec(f"{label}: Studio #shour readout only updated {uniq_shour} times during drag (need >= 5)")
        if max_lag > 6:
            rec(f"{label}: Studio Zoomable drag lag {max_lag}h > 6h")
        if max_gap > 2000:
            rec(f"{label}: Studio Zoomable drag max rAF freeze {max_gap:.0f}ms > 2000ms")
        if not settled:
            rec(f"{label}: Studio Zoomable frames did not settle on final hour after drag")
        for e in errs:
            rec(f"{label}: pageerror {e}")
    except Exception as e:
        rec(f"{label}: guard error {type(e).__name__}: {str(e)[:160]}")
    finally:
        await pg.unroute_all(behavior="ignoreErrors")
        await ctx.close()


async def run_page_scroll_check(browser):
    """Permanent guard (12-31): page scrolling over Studio Zoomable on a phone must stay smooth.
    Background contour / H-L / low-centre work used to land on the main thread during the scroll
    and freeze frames for 80-150 ms. Desktop Zoomable pages do not scroll, so this checks the
    phone Studio page, which does."""
    label = "phone_studio_page_scroll"
    ctx = await browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=3, is_mobile=True, has_touch=True)
    pg = await ctx.new_page()
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)[:160]))
    await install_local_override(pg)
    try:
        await pg.goto(f"{B}/studio.html?run=rrfs%2F2026123118&prod=ptype&view=zoomable&f=6&studio=1&zbase=pnwt", wait_until="domcontentloaded", timeout=45000)
        await pg.wait_for_function("""() => {
            const ifs = [...document.querySelectorAll('iframe.zoomfr')];
            return ifs.length === 2 && ifs.every(f => { try { return !!f.contentWindow.__roadsOK; } catch (e) { return false; } });
        }""", timeout=45000)
        await pg.wait_for_timeout(10000)  # fixed-wait-ok: background hour prep is still starting right after roads; 10s is the settled-enough window where live still hitches and the fix does not
        can = await pg.evaluate("() => document.scrollingElement.scrollHeight - document.scrollingElement.clientHeight")
        if can < 80:
            rec(f"{label}: Studio page did not scroll (scroll range {can}px)")
            return
        res = await pg.evaluate("""async () => {
            const gaps = []; let last = performance.now(); let on = true;
            const tick = (now) => { if (on) gaps.push(now - last); last = now; requestAnimationFrame(tick); };
            requestAnimationFrame(tick);
            let n = 0;
            const onsc = () => { n++; };
            addEventListener('scroll', onsc, { passive: true });
            const max = document.scrollingElement.scrollHeight - document.scrollingElement.clientHeight;
            const step = Math.max(28, Math.round(max / 14));
            for (const dir of [1, -1, 1, -1, 1, -1]) {
                for (let i = 0; i < 14; i++) {
                    window.scrollBy(0, dir * step);
                    await new Promise(r => requestAnimationFrame(r));
                }
            }
            on = false;
            const ys = gaps.slice().sort((a, b) => a - b);
            const at = (p) => ys.length ? ys[Math.min(ys.length - 1, Math.round(p / 100 * (ys.length - 1)))] : 0;
            return { n, p50: +at(50).toFixed(1), p95: +at(95).toFixed(1), max: +(ys[ys.length - 1] || 0).toFixed(1), over100: gaps.filter(g => g > 100).length };
        }""")
        print(f"  {label:22s} | scroll events={res['n']} p50={res['p50']} p95={res['p95']} max={res['max']} over100={res['over100']}", flush=True)
        if res["n"] < 20:
            rec(f"{label}: page scroll only produced {res['n']} scroll events")
        if res["p95"] > 50:
            rec(f"{label}: page-scroll frame p95 {res['p95']}ms > 50ms")
        if res["max"] > 80:
            rec(f"{label}: page-scroll max frame gap {res['max']}ms > 80ms")
        if res["over100"] > 0:
            rec(f"{label}: page scroll had {res['over100']} frames over 100ms")
        for e in errs:
            if "network error" in e.lower():
                continue
            rec(f"{label}: pageerror {e}")
    except Exception as e:
        rec(f"{label}: guard error {type(e).__name__}: {str(e)[:160]}")
    finally:
        await pg.unroute_all(behavior="ignoreErrors")
        await ctx.close()

async def main():
    t0 = time.time()
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        for early in EARLY_CASES:
            if not early[2]:
                await run_early_case(browser, *early)
        for c in CASES:
            if not c[2]:
                await run_case(browser, *c)
        for early in EARLY_CASES:
            if early[2]:
                await run_early_case(browser, *early)
        for c in CASES:
            if c[2]:
                await run_case(browser, *c)
        await run_model_switch_check(browser)
        await run_studio_zoom_scrub_check(browser)
        await run_page_scroll_check(browser)
        await browser.close()
        await run_phone_load_recovery_check(p)
    rc = 1 if RECS else 0
    print("RESULT", "FAIL" if rc else "PASS", len(RECS), f"({time.time()-t0:.0f}s)")
    if guard_report:
        guard_report.write(JSON_OUT, "scrub_smooth", B, sys.argv[1:], rc, [{"key": guard_report.norm(x), "always_block": True} for x in sorted(set(RECS))])
    if rc:
        raise SystemExit(1)

if __name__ == "__main__":
    asyncio.run(main())
