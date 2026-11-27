"""WA-only land mask for the WA Maps wind barbs (11-26-26, t3413u).
The kit mask.png covers every neighbor too (OR / ID / BC are colored); barbs belong to Washington only, like the posted-graphic
arrows. This rasterizes the Washington state polygon into each view's exact frame (the same R.frame() that build_kit.py used).
  ecmwf_venv/bin/python build_wa_mask.py <kit dir>      -> <kit dir>/<view>/wa_mask.png  (L, 255 inside WA, 1x, same size as mask.png)
Static asset: no R2, no data."""
import sys, os, pickle
kit = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else None
sys.path.insert(0, "/workspace/wa_extras"); sys.path.insert(0, "/workspace/mapgen")
os.chdir("/workspace/wa_extras")
import numpy as np
from PIL import Image, ImageDraw
import nbm_map as NM
import render_alert_map as R
from shapely.geometry import box as sbox
S = 3   # supersample
wa = [g for p_, g in pickle.load(open(R.BM + "/cb_2023_us_state_500k.pkl", "rb")) if p_.get("STUSPS") == "WA"][0]
polys = list(wa.geoms) if wa.geom_type == "MultiPolygon" else [wa]
for view in sys.argv[2:] or ["full", "west", "east"]:
    NM.SOURCE = "nbm"; NM.VSCALE = view != "full"; NM.NEIGHBOR_TOWNS = True; NM.FILL_NEIGHBORS = True
    if view != "full": NM.configure_region(view, True)
    W, H = NM.W, NM.H; R.W, R.H = W, H
    P = R.frame(sbox(*NM.FRAME_BOX), box_w=NM.FRAME_W, box_h=NM.FRAME_BH, cy=NM.FRAME_CY)
    im = Image.new("L", (W * S, H * S), 0); d = ImageDraw.Draw(im)
    for pg in polys:
        for ring, fill in [(pg.exterior, 255)] + [(r, 0) for r in pg.interiors]:
            xy = [P(lo, la) for lo, la in ring.coords]; d.polygon([(x * S, y * S) for x, y in xy], fill=fill)
    m = im.resize((W, H), Image.LANCZOS)
    out = os.path.join(kit, view, "wa_mask.png"); m.save(out, optimize=True); print(view, (W, H), out, "WA px", int((np.asarray(m) > 127).sum()))
