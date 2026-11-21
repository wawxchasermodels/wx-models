#!/usr/bin/env python3
"""Write the viewer's town-label JSON from the same placement the static generator uses.

fast_encode.static records these beside each towns PNG (static/labels_<view>.json). This
script rebuilds that JSON without a model grid: a synthetic field keeps every in-frame
town's "88" number, so collision matches a grid that covers the view. The live value is
not stored. Raster towns PNGs stay the fallback when a file is missing.

  export_town_labels.py [--site tools/fast/site]
"""
import os, sys, argparse, types
import numpy as np
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
# temp_maps imports eccodes at load; label placement never reads a GRIB. A stub is enough when the library is absent.
try: import eccodes  # noqa: F401
except ModuleNotFoundError: sys.modules["eccodes"] = types.ModuleType("eccodes")
import fast_encode as FE

VIEWS = ("wa", "wwa", "ewa", "puget", "passes", "newa", "bc", "lm", "pnwhr", "pnwt", "pnw", "na")


def synth(TM, vid):
    if "ll" not in TM.VIEWS[vid]: raise KeyError("ll")
    b = TM.VIEWS[vid]["ll"]
    lo = np.arange(b[0] - 2.0, b[1] + 2.01, 0.25)
    la = np.arange(b[3] + 2.0, b[2] - 2.01, -0.25)
    return (la, lo, np.ones((len(la), len(lo)), dtype=float))


def render(TM, vid, scale=1.0, passes=False):
    import matplotlib.pyplot as plt
    import house_style as HS
    saved = HS.font
    if scale != 1:
        def small(weight=500, size=12, _f=saved, _s=scale): return _f(weight, size * _s)
        TM.HS.font = small; HS.font = small
    fig, ax, _ky = TM.frame(vid); fig.patch.set_alpha(0); ax.patch.set_alpha(0)
    field = synth(TM, vid)
    FE.place_view_towns(TM, ax, vid, field)
    if passes:
        import studio_views as SV
        fig.canvas.draw(); r = fig.canvas.get_renderer(); pt = 72.0 / fig.dpi
        axbb = ax.get_window_extent(r)
        arts = [t for t in ax.texts if t.get_visible()]
        SV.add_passes(TM, ax, arts, field)
    items = FE.label_items(fig, ax)
    plt.close(fig)
    TM.HS.font = saved; HS.font = saved
    return items


def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--site", default=os.path.join(HERE, "site")); a = ap.parse_args()
    import matplotlib; matplotlib.use("Agg")
    import cartopy.crs as ccrs
    import house_style as HS, temp_maps as TM
    HS.use_for_plots(); FE.extra_views(TM, ccrs)
    static = os.path.join(a.site, "slayers", "static"); slayers = os.path.join(a.site, "slayers", "static")
    os.makedirs(static, exist_ok=True); os.makedirs(slayers, exist_ok=True)
    pnwt_items = None
    for vid in VIEWS:
        if vid not in TM.VIEWS or "ll" not in TM.VIEWS[vid]: print("skip", vid); continue
        items = render(TM, vid)
        if vid == "pnwt": pnwt_items = items
        path = os.path.join(static, f"labels_{vid}.json")
        wrote = FE.write_town_labels(path, items)
        print(f"{vid}: {sum(1 for i in items if i['k']=='t')} names, {sum(1 for i in items if i['k']=='m')} markers" + ("" if wrote else " (none)"))
    # HRRR / RRFS / NBM wide view: pnwhr towns at Washington typography (t3093u; was scale 0.83)
    items = render(TM, "pnwhr", scale=1.0)
    FE.write_town_labels(os.path.join(slayers, "labels_pnwhr_s2.json"), items)
    print(f"pnwhr_s2: {sum(1 for i in items if i['k']=='t')} names")
    # Global wide view: studio_views wawide placement at Washington typography + passes
    import studio_views as SV
    TM, HS, _ccrs = SV.setup()
    items = render(TM, SV.VID, scale=1.0, passes=True)
    FE.write_town_labels(os.path.join(slayers, "labels_wawide_s2.json"), items)
    print(f"wawide_s2: {sum(1 for i in items if i['k']=='t')} names")
    # v2 is NOT the ordinary pnwt placement: studio_views.town_slots calls TM.towns directly (33 slots),
    # while render() calls place_view_towns (36 slots). Never alias one label set to the other (t3298u).
    # The published model crop determines data coverage and hence which names fit. Export the labels from
    # the SAME figure used for the slots, not a synthetic all-data field. No R2 upload is performed here.
    manifest = os.environ.get("WX_LABEL_MANIFEST")
    if manifest:
        import json
        man = json.load(open(manifest)); M = man["models"]["ifs"]
        # setup() changed requested towns for wawide; restore the normal regional requested list first.
        import importlib
        TM = importlib.reload(TM); HS.use_for_plots(); FE.extra_views(TM, ccrs)
        def layer_fig():
            fig, ax, ky = TM.frame("pnwt"); fig.set_dpi(FE.DPI); fig.patch.set_alpha(0); ax.patch.set_alpha(0)
            return fig, ax, ky
        fig, slots = SV.town_slots(TM, "pnwt", layer_fig, *M["crop"], 0.25)
        FE.write_town_labels(os.path.join(static, "labels_pnwt_v2.json"), fig._wx_labels)
        import matplotlib.pyplot as plt
        plt.close(fig)
    else:
        print("pnwt_v2 NOT overwritten: set WX_LABEL_MANIFEST to the published manifest to export its matching placement")



if __name__ == "__main__":
    main()
