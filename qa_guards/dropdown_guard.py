#!/usr/bin/env python3
"""Dropdown regression guard: Product, Runs and View stay open and opaque, and mouse/keyboard choices apply.
Usage: dropdown_guard.py <site url> [--json PATH]
# GUARD: key=dropdowns trigger=NEED_DROPDOWNS limit=registry viewports=1440x900 upstream=none browser=shared
"""
import sys, time
from urllib.parse import urlparse
sys.path.insert(0, "/workspace/qa_realpreview_20261031")
sys.path.insert(0, "/workspace/studio_refresh_qa")
import qa
import guard_report
from playwright.sync_api import sync_playwright


def run_embedded_dropdown_checks(browser, base, setup, check):
    """Real mouse clicks on Tides and the other Studio iframe pickers."""
    ctx = browser.new_context(viewport={"width": 1440, "height": 900})
    try:
        setup(ctx)
        page = ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)[:160]))

        def mouse_click(loc):
            loc.scroll_into_view_if_needed(timeout=5000)
            b = loc.bounding_box(timeout=5000)
            if not b:
                raise AssertionError("control has no visible box")
            page.mouse.click(b["x"] + b["width"] / 2, b["y"] + b["height"] / 2)

        def find_menu():
            found = []
            for f in page.frames:
                try:
                    l = f.locator("#wx-dropdown")
                    n = l.count()
                    for i in range(n):
                        found.append((f, l.nth(i)))
                except Exception:
                    pass
            return found

        def choose(sel, target, label, via_label=False):
            opener = sel.locator("xpath=..") if via_label else sel
            if via_label:
                # Click the label text, to the left of the select.
                a = opener.bounding_box(timeout=5000)
                b = sel.bounding_box(timeout=5000)
                page.mouse.click(a["x"] + max(2, (b["x"] - a["x"]) / 2), b["y"] + b["height"] / 2)
            else:
                mouse_click(opener)
            deadline = time.time() + 5
            found = find_menu()
            while not found and time.time() < deadline:
                page.wait_for_timeout(50)
                found = find_menu()
            if len(found) != 1:
                raise AssertionError(label + ": expected one open dropdown, found " + str(len(found)))
            _, menu = found[0]
            options = menu.locator('[role="option"]')
            index = options.evaluate_all("(els,v) => els.findIndex(e => e.dataset.value === v)", target)
            if index < 0:
                raise AssertionError(label + ": option missing: " + str(target))
            opt = options.nth(index)
            opt.scroll_into_view_if_needed(timeout=5000)
            visible = opt.evaluate("""e => {
                const r = e.getBoundingClientRect(), m = e.closest('#wx-dropdown');
                const x = r.left + r.width/2, y = r.top + r.height/2;
                const hit = e.ownerDocument.elementFromPoint(x,y);
                const w = e.ownerDocument.defaultView, cs = w.getComputedStyle(m);
                return {hit: !!hit && (hit === e || e.contains(hit)),
                        opaque: cs.opacity === '1' && new RegExp("^rgb[(]").test(cs.backgroundColor)};
            }""")
            # The menu must stay open on its own, including through polling updates.
            page.wait_for_timeout(350 if label == "Studio Tides station" else 100)
            visible_after = len(find_menu()) == 1
            if visible_after:
                full = opt.evaluate("""e => {
                    const r=e.getBoundingClientRect();
                    let x=r.left+r.width/2, y=r.top+r.height/2, d=e.ownerDocument;
                    while(d.defaultView.frameElement) {
                        const f=d.defaultView.frameElement, b=f.getBoundingClientRect();
                        if(x<0 || y<0 || x>f.clientWidth || y>f.clientHeight) return false;
                        x += b.left+f.clientLeft; y += b.top+f.clientTop;
                        d=f.ownerDocument;
                        if(d.elementFromPoint(x,y)!==f) return false;
                    }
                    const m=e.closest('#wx-dropdown'), mr=m.getBoundingClientRect();
                    let topWindow=d.defaultView;
                    try { while(topWindow.parent!==topWindow && topWindow.parent.document) topWindow=topWindow.parent; } catch(e) {}
                    const content=m.scrollHeight+2;
                    const expected=Math.min(content,180,Math.floor(topWindow.innerHeight/3));
                    if(mr.height+2<expected) return false;
                    return mr.left>=-1 && mr.top>=-1 && mr.right<=d.defaultView.innerWidth+1 &&
                           mr.bottom<=d.defaultView.innerHeight+1;
                }""")
                visible["hit"] = visible["hit"] and full
            if not check(visible["hit"] and visible["opaque"] and visible_after,
                         label + ": option is visible, hit-testable and opaque"):
                raise AssertionError(label + ": dropdown option is clipped or closed")
            mouse_click(opt)
            ok = sel.input_value() == target and not find_menu()
            if not check(ok, label + ": mouse selects " + str(target) + " (got " + sel.input_value() + ")"):
                raise AssertionError(label + ": selection did not apply")

        def tide_state(f, value):
            f.wait_for_function("""v => window.TIDE && window.TIDE.qa &&
                new URLSearchParams(location.search).get('st') === v &&
                document.querySelector('#st').value === v &&
                window.__tideDrawn > 0 && window.TIDE.qa().st === v""", arg=value, timeout=20000)

        def wait_drawn_initial(f):
            f.wait_for_function("() => window.TIDE && window.__tideDrawn > 0 && document.querySelector('#st option')", timeout=20000)

        # Studio opens directly on Tides, with a frame only as tall as its controls.
        page.goto(base + "/studio.html?smode=tide", wait_until="domcontentloaded", timeout=30000)
        page.locator("#tdf").wait_for(state="visible", timeout=20000)
        fr = page.locator("#tdf").element_handle().content_frame()
        wait_drawn_initial(fr)
        initial = fr.locator("#st").input_value()
        first = "9447130" if initial != "9447130" else "9446484"
        choose(fr.locator("#st"), first, "Studio Tides station")
        tide_state(fr, first)
        second = "9446484" if first != "9446484" else "9447130"
        choose(fr.locator("#st"), second, "Studio Tides station label", via_label=True)
        tide_state(fr, second)
        page.wait_for_function("""v => (localStorage.getItem('studio:tideq') || '').includes('st=' + v)""", arg=second, timeout=5000)
        check(True, "Studio Tides chart and saved selection follow the chosen station")

        # Keyboard selection used as the workaround must continue working.
        st = fr.locator("#st")
        st.focus()
        page.keyboard.press("Enter")
        page.keyboard.type("Westport", delay=20) if second != "9441102" else page.keyboard.press("Home")
        page.keyboard.press("Enter")
        tide_state(fr, "9441102" if second != "9441102" else "9439040")
        check(not find_menu(), "Studio Tides keyboard selection still works")

        select_ids = fr.locator("select").evaluate_all("els => els.map(e => e.id)")
        check(all(x in select_ids for x in ["st", "days", "vl", "sd"]), "Studio Tides has Station, Days, Verify and Stats")
        for sid in select_ids:
            if sid == "st":
                continue
            s = fr.locator("#" + sid)
            if not s.is_visible():
                check(False, "Studio Tides " + sid + " is not visible")
                continue
            target = s.evaluate("e => [...e.options].find(o => o.value !== e.value && !o.disabled && !o.hidden).value")
            choose(s, target, "Studio Tides " + sid)
            url_key = {"days": "days", "vl": "vl", "sd": "sd"}.get(sid)
            if url_key:
                check(fr.evaluate("k => new URLSearchParams(location.search).get(k)", url_key) == target,
                      "Studio Tides " + sid + " updates the saved view")

        for bid in ("floodtog", "windtog", "detailsBtn"):
            b = fr.locator("#" + bid)
            if b.is_visible():
                before = b.get_attribute("aria-pressed")
                mouse_click(b)
                check(b.get_attribute("aria-pressed") != before, "Studio Tides " + bid + " toggles")
                mouse_click(b)
                check(b.get_attribute("aria-pressed") == before, "Studio Tides " + bid + " toggles back")
            else:
                check(bid == "detailsBtn", "Studio Tides " + bid + " is hidden")

        date = fr.locator("#from")
        initial_date = date.input_value()
        date.focus()
        fr.evaluate("""() => {
            const e = document.querySelector('#from');
            e.value = new Date(Date.now()-3*86400000).toISOString().slice(0,10);
            e.dispatchEvent(new Event('input', {bubbles:true}));
            e.dispatchEvent(new Event('change', {bubbles:true}));
        }""")
        check(fr.evaluate("() => new URLSearchParams(location.search).get('from') === document.querySelector('#from').value"),
              "Studio Tides From date applies")
        mouse_click(fr.locator("#today"))
        check(fr.locator("#days").input_value() == "9" and
              fr.evaluate("() => !new URLSearchParams(location.search).get('from')"),
              "Studio Tides Now resets the date range");
        refresh = fr.locator("#reload")
        mouse_click(refresh)
        check(refresh.is_enabled(), "Studio Tides Refresh can be clicked")

        # Dismiss outside and with Escape, and toggle the same control.
        mouse_click(st)
        mouse_click(st)
        check(not find_menu(), "Studio Tides dropdown closes when clicked again")
        mouse_click(st)
        page.keyboard.press("Escape")
        check(not find_menu(), "Studio Tides dropdown closes with Escape")
        mouse_click(st)
        mouse_click(page.locator("#smode"))
        found = find_menu()
        check(len(found) == 1 and page.locator("#smode").get_attribute("aria-expanded") == "true",
              "Opening a parent Studio dropdown closes the embedded dropdown")
        page.keyboard.press("Escape")

        saved = st.input_value()
        page.reload(wait_until="domcontentloaded", timeout=30000)
        page.locator("#tdf").wait_for(state="visible", timeout=20000)
        fr = page.locator("#tdf").element_handle().content_frame()
        wait_drawn_initial(fr)
        check(fr.locator("#st").input_value() == saved, "Studio Tides keeps the selected station after reload")

        return check_studio_siblings_and_standalone(page, base, check, choose, wait_drawn_initial, tide_state, errors)
    except Exception as e:
        check(False, "embedded dropdown check error " + type(e).__name__ + ": " + str(e).splitlines()[0][:250])
    finally:
        ctx.close()


def check_studio_siblings_and_standalone(page, base, check, choose, wait_drawn_initial, tide_state, errors):
    for mode, fid in (("mg", "mgf"), ("wafc", "wff"), ("cmp", "cmpf")):
        page.goto(base + "/studio.html?smode=" + mode, wait_until="domcontentloaded", timeout=30000)
        page.locator("#" + fid).wait_for(state="visible", timeout=20000)
        deadline = time.time() + 20
        target = None
        while not target and time.time() < deadline:
            outer = page.locator("#" + fid).element_handle().content_frame()
            frames = []
            if outer:
                frames = [outer] + outer.child_frames
            for f in frames:
                try:
                    sels = f.locator("select")
                    for i in range(sels.count()):
                        s = sels.nth(i)
                        if s.is_visible() and s.is_enabled() and s.evaluate("e => !e.multiple && e.size <= 1 && e.options.length > 1"):
                            target = s
                            break
                except Exception:
                    pass
                if target:
                    break
            if not target:
                page.wait_for_timeout(150)
        if not target:
            check(False, "Studio " + mode + ": no embedded picker found")
            continue
        page.wait_for_timeout(200)
        value = target.evaluate("e => [...e.options].find(o => o.value !== e.value && !o.disabled && !o.hidden).value")
        name = target.get_attribute("id") or target.get_attribute("aria-label") or "select"
        choose(target, value, "Studio " + mode + " " + name)

    page.goto(base + "/tide/?st=9447130", wait_until="domcontentloaded", timeout=30000)
    f = page.main_frame
    # The initial document may not have loaded the tide application yet.
    page.wait_for_load_state("load", timeout=30000)
    wait_drawn_initial(f)
    tide_state(f, "9447130")
    check(True, "Standalone Tides opens the station from the URL")
    choose(page.locator("#st"), "9441102", "Standalone Tides station")
    tide_state(f, "9441102")
    choose(page.locator("#st"), "9446484", "Standalone Tides station label", via_label=True)
    tide_state(f, "9446484")
    for sid in ("days", "vl", "sd"):
        sel = page.locator("#" + sid)
        value = sel.evaluate("e => [...e.options].find(o => o.value !== e.value && !o.disabled && !o.hidden).value")
        choose(sel, value, "Standalone Tides " + sid)

    page.goto(base + "/tide/", wait_until="domcontentloaded", timeout=30000)
    page.wait_for_load_state("load", timeout=30000)
    wait_drawn_initial(page.main_frame)
    tide_state(page.main_frame, "9446484")
    check(True, "Standalone Tides restores the last selected station")
    # A future panel with a different size and position must use the same behavior.
    page.evaluate("""() => {
        const f = document.createElement('iframe');
        f.id = 'future-dropdown-test';
        f.style = 'position:fixed;left:20px;bottom:10px;width:300px;height:45px;border:0;z-index:100';
        const src = document.querySelector('script[src*="dropdowns.js"]').src;
        f.srcdoc = '<html><body style="margin:0"><select id="future"><option value="a">A</option><option value="b">B</option><option value="c">C</option></select><scr' + 'ipt src="' + src + '"></scr' + 'ipt></body></html>';
        document.body.appendChild(f);
    }""")
    page.wait_for_function("""() => {
        const f=document.querySelector('#future-dropdown-test');
        return f && f.contentDocument && f.contentDocument.getElementById('wx-dropdown-style');
    }""", timeout=5000)
    future = page.frame_locator("#future-dropdown-test").locator("#future")
    choose(future, "c", "Future embedded panel near bottom of screen")
    page.locator("#future-dropdown-test").evaluate("e => e.remove()")
    for e in errors:
        check(False, "embedded dropdown page error: " + e)

args, json_out = guard_report.pop_json_arg(sys.argv[1:])
base = args[0].rstrip("/")
failures = []

def check(ok, message):
    print(("OK   " if ok else "FAIL ") + message, flush=True)
    if not ok:
        failures.append(message)
    return ok

def main():
    start = time.time()
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        try:
            ctx = browser.new_context(viewport={"width": 1440, "height": 900})
            def route(r):
                host = urlparse(r.request.url).hostname or ""
                if host == "wx-forecast-maps.pages.dev" or host.endswith(".wx-forecast-maps.pages.dev"):
                    r.continue_(headers={**r.request.headers, **qa.headers()})
                else:
                    r.continue_()
            ctx.route("**/*", route)
            page = ctx.new_page()
            errors = []
            page.on("pageerror", lambda e: errors.append(str(e)[:160]))
            try:
                page.goto(base + "/?model=rrfs&prod=t2m&view=zoomable", wait_until="domcontentloaded", timeout=30000)
                page.wait_for_function("() => window.__ready === true", timeout=30000)
                menu = page.locator("#wx-dropdown")

                def open_menu(sid):
                    page.locator("#" + sid).click(timeout=5000)
                    menu.wait_for(state="visible", timeout=5000)

                def choose(value):
                    rows = page.locator("#wx-dropdown [role=option]")
                    index = rows.evaluate_all("(els, v) => els.findIndex(e => e.dataset.value === v)", value)
                    if index < 0:
                        raise AssertionError("option missing: " + str(value))
                    rows.nth(index).click(timeout=5000)
                    menu.wait_for(state="detached", timeout=5000)

                for sid in ("prod", "run", "view"):
                    open_menu(sid)
                    result = page.evaluate("""async () => {
                        const menu = document.querySelector('#wx-dropdown');
                        const before = [...document.querySelectorAll('#run option, #prod option, #view option')];
                        setLists(); loadNote(); setLists();
                        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                        const after = [...document.querySelectorAll('#run option, #prod option, #view option')];
                        const cs = getComputedStyle(menu), r = menu.getBoundingClientRect();
                        const bg = cs.backgroundColor;
                        return {
                            stable: menu.isConnected && before.length === after.length && before.every((e, i) => e === after[i]),
                            opaque: cs.opacity === '1' && /^rgb\\(/.test(bg),
                            inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1
                        };
                    }""")
                    check(result["stable"], sid + " menu and options remain stable during list refresh")
                    check(result["opaque"] and result["inside"], sid + " menu is opaque and inside the viewport")
                    page.keyboard.press("Escape")
                    check(menu.count() == 0, sid + " menu closes with Escape")

                open_menu("prod")
                target = page.locator("#prod").evaluate("e => [...e.options].find(o => o.value !== e.value && !o.disabled).value")
                choose(target)
                check(page.evaluate("v => S.prod === v && document.querySelector('#prod').value === v", target), "mouse selects a different product")

                page.locator("#prod").focus()
                page.keyboard.press("Enter")
                menu.wait_for(state="visible", timeout=5000)
                page.keyboard.press("End")
                target = page.locator("#prod").evaluate("e => [...e.options].reverse().find(o => !o.disabled && !o.hidden).value")
                page.keyboard.press("Enter")
                check(page.evaluate("v => S.prod === v && document.querySelector('#prod').value === v", target), "keyboard selects a different product")

                open_menu("run")
                target = page.locator("#run").evaluate("""e => {
                    const a = [...e.options].filter(o => !o.disabled);
                    return (a.find(o => o.value.startsWith('hrrr/') && o.value !== e.value) || a.find(o => o.value !== e.value)).value;
                }""")
                choose(target)
                page.wait_for_function("v => S.run === v && S.runs[v] && !S.busy", arg=target, timeout=30000)
                check(page.locator("#run").input_value() == target, "mouse selects a different run")

                open_menu("view")
                target = page.locator("#view").evaluate("e => [...e.options].find(o => o.value !== 'zoomable' && !o.disabled).value")
                choose(target)
                check(page.locator("#view").input_value() == target, "mouse selects a different view")
                open_menu("view")
                choose("zoomable")
                check(page.evaluate("() => !!S.zoomable"), "mouse returns to Zoomable")
                def setup(c):
                    c.route("**/*", route)
                run_embedded_dropdown_checks(browser, base, setup, check)
            except Exception as e:
                check(False, "dropdown guard error " + type(e).__name__ + ": " + str(e).splitlines()[0][:200])
            for e in errors:
                check(False, "dropdown page error: " + e)
            await_close = ctx
            await_close.close()
        finally:
            browser.close()
    rc = 1 if failures else 0
    print("RESULT", "FAIL" if rc else "PASS", len(failures), f"({time.time() - start:.1f}s)")
    guard_report.write(json_out, "dropdowns", base, args, rc,
                       [{"key": guard_report.norm(x), "always_block": True} for x in sorted(set(failures))])
    return rc

if __name__ == "__main__":
    sys.exit(main())
