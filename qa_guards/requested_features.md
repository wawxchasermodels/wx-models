# Requested features (morning look-over)

The daily morning check reads this list and confirms each item is still true on the regular site and in Studio.

## Switching model or product keeps the current view (t3432u, t3457u, 2026-11-29)

When the user picks a different model in the Runs menu, or a different product, the map must stay on the current view if that view exists on the new model or product. Only if the new model or product truly lacks that view may it fall back, and then only to the nearest equivalent covering the same area (Pacific NW high-res ↔ tight ↔ wide, Washington wide ↔ Washington, Coast ↔ Western WA, and so on) — not a far-off default such as Washington or the first item in the list. Same-model run changes also keep the view. Studio refresh must still reopen the same mode, product, and view.

## Top 10 strongest lows (t3458u, 2026-11-29)

On Studio ensemble low-center maps (EPS `elows`, AIFS ENS, and any other member-lows + mean L view) a **Top 10 strongest lows** panel sits on the right, stacked just above the member-dot key. It lists the 10 deepest member lows in the current frame (one row per member, lowest central pressure first) with member number and pressure in mb. It updates with the hour scrubber, model, and run, and must read clearly in both the 9:16 and 16:9 Studio frames. Style matches the existing member-dot key (Montserrat, sharp drop shadow, translucent right-edge card). It must not overlap the color bar, credits, peak-gust pill, or map labels. The regular site ensemble low-centers page already shows mean lows, 10 strongest, and 10 weakest on the right (`paintLowPanel` in `viewer.js`); keep that list. Do not make the known EPS-lows phone issue worse (a member label sitting on the mean L).


## Constant-size observation numbers (t3460u, 2026-11-29)

On the Observations map, station value numbers stay a constant on-screen size at every zoom level, matching their size at the default zoomed-out view. Zooming in must not enlarge the numbers. Station markers (barbs and calm rings) stay on the station's true location with no drift, and the numbers stay crisp on high-DPI screens. Zooming in may reveal more stations when collision culling allows. This applies to the regular site Observations window (already drawn at a fixed CSS-pixel size in `obs.js`) and to Studio Observations mode, where zoom-in must re-render that frame's obs camera rather than upscale the off-screen bitmap. Do not break hover readouts or other layers.

## Smaller, denser wind barbs (t3459u, 2026-11-29)

Wind barbs on gust maps and on wind maps that draw standard barbs (HRRR, RRFS, RRFS NA, GFS, ECMWF, and any other model with u10/v10; regular site and Studio, every view) stay **smaller and denser**: about 66% of the 11-26 length and about 1.8× as many barbs, evenly spaced, same color and feather style, still sharp on a high-DPI Mac. They stay aligned to the data grid (u/v sampled at the barb). Town names, dots, the color bar, credits, and the peak-gust pill paint on top of the barbs, so the barbs do not cover them. NBM and EPS still have no barbs (no u10/v10). IVT and wave-direction arrows are unchanged.


## Other standing checks

- Town names sit in the right places and have not drifted or landed somewhere wrong (regular site and Studio).
- Wind barbs show on gust maps for every model that should have them, including RRFS.
- Wind barbs on gust and wind maps stay smaller and denser (about 66% length, about 1.8× as many), with even spacing and the same color.
- The peak-gust readout sits under the left end of the color key and is not covered by credits.
- Meteograms open on the newest EPS run, including 06Z and 18Z when that run is the latest.
- Observation numbers stay the same on-screen size when you zoom in, on the regular Observations window and in Studio Observations.

- 2027-01-02: A new tab of the main map with no explicit ?view= always opens Zoomable on desktop and phone, including model/product links and hashes. Explicit ?view= wins; reloads keep that tab's session view. Permanent guard: default_zoomable_guard.py, every ship.
