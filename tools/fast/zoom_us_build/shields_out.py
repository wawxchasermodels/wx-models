import json, os, sys, importlib.util
sys.argv = ["x"]; sys.path.insert(0, "/workspace/mapgen"); os.chdir("/workspace/mapgen")
spec = importlib.util.spec_from_file_location("ram", "/workspace/mapgen/render_alert_map.py"); m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
import json as _j
def _cached(level, num):
    t = f"I-{num}.svg" if level == "Interstate" else f"US_{num}.svg"; sv = os.path.join(m.SHIELDS, t); mt = sv + ".license.json"
    if os.path.exists(mt) and _j.load(open(mt)).get("ok") and os.path.exists(sv): return sv
    return None
m.official_shield_svg = _cached
OUT = sys.argv_out = "/workspace/zoomscrub_20261210/build/shields_out"; os.makedirs(OUT, exist_ok=True)
keys = json.load(open("/workspace/zoomscrub_20261210/build/route_keys.json")); idx = {}; missing = []
from PIL import Image
for cls, ref in keys:
    n = ref.split("-")[1]; k = ref if cls == "interstate" else ref   # I-90 / US-12 / S-20
    im = m.shield_img("Interstate", n, 96) if cls == "interstate" else m.shield_img("US", n, 96) if cls == "us" else m.state_shield_img(n, 81)
    if im is None: missing.append(ref); continue
    q = im.quantize(colors=48, method=Image.FASTOCTREE, dither=Image.NONE); q.save(f"{OUT}/{k}.png", optimize=True)
    idx[k] = {"w": im.width, "h": im.height, "cls": cls}
json.dump({"inner": {"interstate": 96, "us": 96, "state": 81}, "files": idx, "missing": missing}, open(f"{OUT}/shields_index.json", "w"), separators=(",", ":"))
print(len(idx), "missing", len(missing), missing[:40]); import subprocess; print(subprocess.run(["du", "-sk", OUT], capture_output=True, text=True).stdout)
