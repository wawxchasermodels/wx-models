#!/usr/bin/env python3
"""11-15 (Benjamin site sweep items 1-2): every climatology a model's manifest entry lists must exist and match the model's crop
(width = crop nx, height = crop ny), and every anomaly product must have its climatology listed (or the viewer hides it).
  test_clim_shapes.py <site base url>    reads <base>/d/manifest.json and the first + last file of each clim (CF Access headers from env).
Exit 0 = PASS, 1 = FAIL. Read-only; never prints secrets."""
import json, os, struct, sys, urllib.request, urllib.error
B = sys.argv[1].rstrip("/")
H = {"User-Agent": "Mozilla/5.0 (clim-shapes-guard)"}
if os.environ.get("CF_ACCESS_CLIENT_ID"): H.update({"CF-Access-Client-Id": os.environ["CF_ACCESS_CLIENT_ID"], "CF-Access-Client-Secret": os.environ.get("CF_ACCESS_CLIENT_SECRET", "")})
def get(p, rng=None):
    h = dict(H); h.update({"Range": rng} if rng else {})
    try:
        with urllib.request.urlopen(urllib.request.Request(B + p, headers=h), timeout=60) as r: return r.status, r.read()
    except urllib.error.HTTPError as e: return e.code, b""
s, b = get("/d/manifest.json"); man = json.loads(b); sv = man.get("static_v", ""); fails = []; n = 0
for m, md in man["models"].items():
    crop = md.get("crop"); clim = md.get("clim") or {}
    if not crop: continue
    ny, nx = crop[1] - crop[0], crop[3] - crop[2]
    for pid, P in {**md.get("products", {}), **md.get("products_x", {})}.items():
        if P.get("clim") and P["clim"] not in clim: fails.append(f"{m} {pid}: needs clim {P['clim']} (not listed; viewer hides it)")
    for var, C in clim.items():
        if len(C.get("files", [])) != len(C.get("ranges", [])): fails.append(f"{m} {var}: files/ranges length differ")
        for f in {C["files"][0], C["files"][-1]}:
            n += 1; st, hd = get(f"/d/{f}?v={sv}", "bytes=0-31")
            if st not in (200, 206) or hd[:8] != b"\x89PNG\r\n\x1a\n": fails.append(f"{m} {var}: {f} HTTP {st}"); continue
            w, h = struct.unpack(">II", hd[16:24])
            if (w, h) != (nx, ny): fails.append(f"{m} {var}: {f} is {w}x{h}, crop is {nx}x{ny}")
print(f"clim shapes: {n} files checked, {len(fails)} problem(s)"); [print("  FAIL", x) for x in fails]
sys.exit(1 if fails else 0)
