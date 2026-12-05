# Landscape phone touch-scroll — 5 Dec 2026 (PT)

**Do not deploy. Do not push GitHub. Do not take DEPLOY_LOCK.** Other workers own `tick_times_ship_20261205` and `prevrun_ship_20261205`; this stage stays separate. Shared `/workspace/wx-models-site/qa_guards/` was not edited.

## Brief (Benjamin 8:49 AM PT Dec 5)

"When I turn my phone sideways on phone view, I need to be able to scroll down on pass forecaster with my finger. Make sure that applies for other similar applications." iPhone / Safari.

## Stage

- Path: `/workspace/wx-models-site/lscr_ship_20261205`
- Branch: `lscr-20261205`
- Base: live_main `4ee708cad9afac130ebda9488e2cd64bf3125f03` (production token 20261205pcp1)
- Token: `20261205lscr1` (index.html, studio.html → viewer.js)
- Commit: `4b028aa56320898333126696e5556dd8a1be4025` (`4b028aa`)
- Isolated clone. Focused CSS + one pinch-handler guard so it rebases cleanly onto tick-labels / previous-run work.

## Cause

Reproduced in Playwright Chromium with iPhone landscape emulation (844×390 and 932×430, hasTouch, isMobile). WebKit is not installed on the box.

1. **Pass Forecaster / map meteogram charts (the main bug).**
   Global `canvas{touch-action:none}` (needed so the map can pinch-zoom) also applied to `#mgc` in the `#mg` overlay. In landscape the chart is ~952 px tall and `#mgbody` is only ~300–340 px, so the lower panels (freezing level, snow, precip, gusts) are off-screen. A finger swipe on the chart did not change `scrollTop` (`delta=0`, `canScrollY=true`, `canvas.touch-action=none`). Portrait has the same `touch-action` (a shorter overflow); desktop fitted the chart (`max-height:100%`, `canY=false`) and is left that way.

2. **Pass Forecaster table.** Already scrollable in Chromium (`#mgbody overflow:auto`). `.mg-scroll` had `overflow-x:auto`, which computes `overflow-y:auto` too — a nested scroller that can trap vertical pans on iOS Safari. Tightened to `overflow-y:hidden` so only `#mgbody` scrolls vertically. Horizontal swipe on the wide table is unchanged.

3. **Meteograms page.** In landscape the chart was squashed into `max-height:84vh` (~328 px) with `.stage{overflow:hidden}`, so you could scroll the page chrome but not see the chart at a readable size. Portrait and desktop already used a larger/uncapped image.

4. **Studio.** `body.phone` is on in landscape (`max-height:500px`), but the stacked, scrollable phone layout only applied at `max-width:820px`. A landscape iPhone is often 844 or 932 px wide, so Studio kept the fixed-height desktop flex layout (`canY=false`) and also turned on the `sinline` left sidebar, which sat on top of the frames.

5. **Tides.** Already `touch-action:pan-y` on the chart; the view fits the short screen. No change.

6. **Map pinch vs the overlay.** `setupTouchPinch` listened on `document` and could `preventDefault` over the Pass Forecaster / Observations overlay (the map is still under `#mg`). Overlay-open touches are now ignored.

## Fix

- `index.html` / `studio.html`: `#mgbody` gets `-webkit-overflow-scrolling:touch` and `overscroll-behavior:contain`; `#mgbody canvas{touch-action:pan-y}` so a vertical swipe scrolls the chart; `.mg-scroll{overflow-y:hidden}`. Did **not** set `max-height:none` on `#mgbody canvas`, so desktop still fits the chart (`max-height:100%`).
- `meteograms.html`: `@media (max-height:500px)` lifts the 84vh cap so the chart is full width and the page scrolls.
- `studio.html`: `@media (hover:none) and (max-height:500px)` — stacked phone layout, `#studio` is the vertical scroller (`overflow:auto; touch-action:pan-y`), and the `sinline` sidebar is reset so the mode switch is a normal top bar. `hover:none` leaves short desktop windows on the desktop layout. Portrait (`max-width:820px`) and desktop are unchanged.
- `viewer.js`: skip map pinch while `#mg` or `#obsov` is open.

## Proof (touch swipe: scrollTop changes)

Playwright CDP `Input.dispatchTouchEvent` vertical swipe. Key results after the fix:

| View | Result |
|---|---|
| land 844 / 932 Pass chart | swipe `delta≈200`, `canvas.touch-action=pan-y` (was `delta=0`, `touch-action=none`) |
| land 844 / 932 Pass table | still scrolls (`delta≈200`) |
| port 390 Pass chart | now also scrolls (`delta=145`) when the chart is taller than the panel |
| desk 1280 Pass chart | unchanged: `canY=false`, `cvH=839`, `max-height:100%` |
| land 844 Meteograms | chart height 328→887, page still scrolls |
| port / desk Meteograms | image size unchanged |
| land 844 Studio | `#studio` `canY=true`, swipe `delta=249` (was page `canY=false`) |
| port 390 / desk Studio | layout unchanged (block / flex+sinline) |
| Map (overlay closed) | `#map` still `touch-action:none` |
| Chart tap readout | short tap on the freezing panel still shows e.g. "Sun 5 AM Freezing 1,500 ft" |

## Screenshot paths

Before (production, no stage swap): `/workspace/wx-models-site/lscr_ship_20261205/build/shots/before/`

After / proof: `/workspace/wx-models-site/lscr_ship_20261205/build/shots/after/` and `.../build/shots/proof/`

Useful pairings:

- Pass chart, landscape, cannot scroll then can: `before/land844_pf_chart.png` vs `proof/land844_pf_chart_afterswipe.png` and `proof/land844_pf_chart_readout.png`
- Studio landscape: `before/land844_studio_pass.png` vs `proof/land844_studio_pass.png` and `proof/land844_studio_afterswipe.png`
- Meteograms landscape: `before/land844_meteograms.png` vs `after/land844_meteograms_afterswipe.png`
- Desktop unchanged: `proof/desk1280_pf_chart.png`, `proof/desk1280_studio_pass.png`
- Portrait Studio unchanged: `proof/port390_studio_pass.png`

Metrics: `build/shots/before/diag.json`, `build/shots/after/diag.json`, `build/shots/proof/proof.json`.

## Guards

- `node tools/fast/pass_style_test.js` — PASS
- Shared qa_guards not run (no deploy, keep load lean). Official ship path is unchanged.

## Log

- 8:53 AM PT: stage cloned from live_main @ 4ee708c.
- 8:54–8:56: before-diag confirmed chart `touch-action:none` blocks landscape swipe; Studio landscape `canY=false`.
- 9:00–9:15: CSS + pinch-handler fix; dropped `#mgbody canvas{max-height:none}` so desktop charts stay fitted; Studio landscape got a real `#studio` scroller and a sinline reset.
- Local `pass_style_test` PASS. Not deployed, not pushed, lock not taken.
