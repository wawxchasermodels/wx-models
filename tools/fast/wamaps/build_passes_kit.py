"""WA Maps "Cascade passes" view kit (11-20-26 preview, Benjamin: "add a pass view forecast map to it"). Registers a third portrait
region ("passes", Cascade crest framed on the WA passes: Snoqualmie, Stevens, White, Chinook, Blewett, Washington, Loup Loup) in town_pop
IN THIS PROCESS ONLY (the locked /workspace/wa_extras files are untouched) and runs build_kit.py on it, so base, borders, fade,
scale, logo and town label layout come from the same nbm_map.render() as the West / East views.
  /workspace/wa_extras/ecmwf_venv/bin/python build_passes_kit.py <nbm_low_wa.npz> <outdir>      (outdir = site/wamaps/kit/passes)"""
import sys, os, runpy
sys.path.insert(0, "/workspace/wa_extras"); sys.path.insert(0, "/workspace/mapgen")
import town_pop as TP
BOX = (-122.25, 46.30, -119.75, 48.80)   # lon0, lat0, lon1, lat1: crest from White Pass (46.64 N) to Washington / Loup Loup (48.5 N)
TP.REGION_BOX["passes"] = BOX
TP.REGION_LABEL["passes"] = BOX
TP.REGION_TOWNS["passes"] = []
TP.REGION_DROP["passes"] = {"Gold Bar", "La Conner", "Yacolt", "Amboy", "Kent", "Granite Falls", "Lake Stevens"}
TP.REGION_REQUESTED["passes"] = []
TP.REGION_NAME["passes"] = "Cascade Passes"
import region_maps as RM
RM.NEIGHBOR_TOWNS["passes"] = []   # box is all Washington
npz, out = sys.argv[1:3]
import json
G = dict(proj4="+ellps=sphere +a=6371200.0 +b=6371200.0 +proj=lcc +lon_0=-95.0 +lat_0=25.0 +lat_1=25.0 +lat_2=25.0 +x_0=0.0 +y_0=0.0 +no_defs",
         gx0=-3271151.6058371696, gy0=-263793.73346456443, d=2539.7029999983497)
json.dump(G, open("/tmp/nbm_grid.json", "w"))
sys.argv = ["build_kit.py", npz, os.environ.get("KIT_KIND", "low"), "passes", out]
runpy.run_path(os.path.join(os.path.dirname(os.path.abspath(__file__)), "build_kit.py"), run_name="__main__")
