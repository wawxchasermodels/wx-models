# Requested features (morning look-over)

The daily morning check reads this list and confirms each item is still true on the regular site and in Studio.

## Model switch opens the new model's default view (t3457u, 2026-11-29)

When the user picks a different model in the Runs menu, the map must open on that model's default view: Washington if the model has it, otherwise the first standard view the model actually carries. It must not stay on the previous model's view. Same-model run changes, and product changes, still keep the current view when that view exists (or the nearest equivalent). Studio refresh must still reopen the same mode, product, and view.

## Top 10 strongest lows (t3458u, 2026-11-29)

On Studio ensemble low-center maps (EPS `elows`, AIFS ENS, and any other member-lows + mean L view) a **Top 10 strongest lows** panel sits on the right, stacked just above the member-dot key. It lists the 10 deepest member lows in the current frame (one row per member, lowest central pressure first) with member number and pressure in mb. It updates with the hour scrubber, model, and run, and must read clearly in both the 9:16 and 16:9 Studio frames. Style matches the existing member-dot key (Montserrat, sharp drop shadow, translucent right-edge card). It must not overlap the color bar, credits, peak-gust pill, or map labels. The regular site ensemble low-centers page already shows mean lows, 10 strongest, and 10 weakest on the right (`paintLowPanel` in `viewer.js`); keep that list. Do not make the known EPS-lows phone issue worse (a member label sitting on the mean L).

## Other standing checks

- Town names sit in the right places and have not drifted or landed somewhere wrong (regular site and Studio).
- Wind barbs show on gust maps for every model that should have them, including RRFS.
- The peak-gust readout sits under the left end of the color key and is not covered by credits.
- Meteograms open on the newest EPS run, including 06Z and 18Z when that run is the latest.
