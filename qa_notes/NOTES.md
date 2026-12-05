# Crosshair + label cleanup — stage crosshair_stage_20261205

**Do not deploy. Do not take DEPLOY_LOCK.** Samples only (Benjamin t3636u, 2:54–2:57 PM PT 12-5).

- Path: `/workspace/wx-models-site/crosshair_stage_20261205`
- Branch: `crosshair-20261205`
- Base: live_main `6c40b1d` (prevrun ship, token 20261205prev2)
- Token: `20261205xh1` (index.html, meteograms.html, studio.html → viewer.js / meteograms.js / studio.js)
- Samples: `qa_notes/samples/`

## What changed

1. Max/min temperature numbers and 12-hour freezing/snow-level value labels are off the lines (Pass Forecaster popup, Meteograms page, Studio). Legends, axes, running totals, the 32°F line, and pass-summit end labels stay.
2. One shared vertical crosshair across all panels: Pacific time + temp (with ±1 spread when shown), freezing/snow level, snow per 6 h + running total, precip per step + running total, and gusts/wind. Mouse hover on desktop; on a phone, a horizontal drag moves the cursor without blocking vertical page scroll. The tip and line are DOM overlays, so Save image / Download / Studio PNG and MP4 stay clean.
3. Studio fixes for today's already-live features (see below).

## Studio — already worked vs needed a fix

Already worked:
- AIFS / IFS freezing-level **table** column (own `frz`/`frzp`, previous runs too, or "not in this run") — from the prevrun ship, via `studioPassBuild` / `passTable`.
- Compare checkbox in the Studio Meteogram iframe (`#mcmp`), once a meteogram is open.
- Model picker on Pass Forecaster (latest run only, before this stage).

Needed a fix (same stage):
- Studio Pass Forecaster run list only had the **latest** cycle of each model. It now lists Latest / Previous / Older, same wording as the map page.
- Clicking a pass did not pin the selected run (`r=` missing from the meteogram hash), so Studio opened the model's newest run. `pfOpen` now passes `r=`.
- The Studio pass click opened Winter Weather Summary, which had no freezing-level panel. Winter pass charts now include that panel (same order idea as the map popup: temp, freezing, snow, precip).
- Crosshair and label removal were new; they work on the 16:9 and 9:16 frames (mouse hover). Exports / CLEAN / video stay clean (no paint on the frame canvas).

## Guard

`/workspace/wx-models-site/qa_guards/pass_chart_guard.py` was updated (backup `pass_chart_guard.py.pre_xh_20261205`). Existing floor / panel-order / picker checks are unchanged. Added: `tempLabs==0`, `frz.nlab==0`, a live crosshair readout check, and Studio `r=` / Latest+Previous labels on `#pfrun`. New failures always-block.

The official guard was **not** run against production (this stage is unshipped). Samples were taken by fulfilling this stage's JS on the live pages.
