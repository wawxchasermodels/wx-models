#!/usr/bin/env python3
"""Fail if the live manifest's remapped _nal4 mkeys are missing from the site tree.

The 11-15 _nal4 pointer cutover renamed keys.na to *_nal4.png. The viewer remaps
MSLP anomaly and 18-inch QPF totals onto site-relative @mkeys/static/... paths.
Those PNGs (1x and 2x) must be in the Pages mkeys folder or Studio NA never draws.

Does not print secrets. Network: reads /d/manifest.json with CF Access headers if set.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.request
from pathlib import Path

DEFAULT_MANIFEST = os.environ.get(
    "NAL4_MKEYS_MANIFEST",
    "https://wx-forecast-maps.pages.dev/d/manifest.json",
)


def headers() -> dict[str, str]:
    h = {"User-Agent": "Mozilla/5.0 (nal4-mkeys-guard)"}
    cid = os.environ.get("CF_ACCESS_CLIENT_ID") or ""
    sec = os.environ.get("CF_ACCESS_CLIENT_SECRET") or ""
    if cid and sec:
        h["CF-Access-Client-Id"] = cid
        h["CF-Access-Client-Secret"] = sec
    return h


def load_manifest(src: str) -> dict:
    p = Path(src)
    if p.is_file():
        return json.loads(p.read_text())
    req = urllib.request.Request(src, headers=headers())
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read().decode("utf-8"))


def remapped_mkeys(model: dict) -> list[tuple[str, str, str]]:
    """Same remap as tools/fast/site/viewer.js allProds()."""
    A: dict = {}
    for g in ("products", "products_x", "products_p", "products_n", "products_t", "products_v"):
        part = model.get(g) or {}
        if isinstance(part, dict):
            A.update(part)
    out: list[tuple[str, str, str]] = []
    mslpa = A.get("mslpa")
    if isinstance(mslpa, dict) and mslpa.get("levels") and mslpa["levels"][0] > -80:
        for view, k in (mslpa.get("keys") or {}).items():
            if isinstance(k, str):
                out.append(("mslpa", view, "@mkeys/" + k.replace("_mslpa_", "_mslpa_a80_")))
    for pid in ("qpf", "eqpf90", "nqpftot"):
        P = A.get(pid)
        if isinstance(P, dict) and P.get("levels") and P["levels"][-1] < 18:
            for view, k in (P.get("keys") or {}).items():
                if isinstance(k, str):
                    out.append((pid, view, "@mkeys/" + k.replace(f"_{pid}_", f"_{pid}_q18_")))
    return out


def site_paths(rel_after_at: str, site: Path) -> list[Path]:
    """1x and x2 site files for a viewer key URL (mkeys/static/....png)."""
    p1 = site / rel_after_at
    if "static/" in rel_after_at:
        p2 = site / rel_after_at.replace("static/", "static/x2/", 1)
        return [p1, p2]
    return [p1]


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--site", default="", help="tools/fast/site directory to check")
    ap.add_argument("--manifest", default=DEFAULT_MANIFEST)
    args = ap.parse_args()
    if args.site:
        site = Path(args.site)
    else:
        here = Path(__file__).resolve()
        # qa_guards/ or tools/fast/
        cand = [here.parents[1] / "tools/fast/site", Path("tools/fast/site")]
        site = next((c for c in cand if c.is_dir()), cand[0])
    if not site.is_dir():
        print(f"test_nal4_mkeys: site dir not found: {site}", file=sys.stderr)
        return 1
    try:
        man = load_manifest(args.manifest)
    except Exception as e:
        print(f"test_nal4_mkeys: could not read live manifest {args.manifest}: {e}", file=sys.stderr)
        return 1

    needed = []
    for mid, M in (man.get("models") or {}).items():
        if not isinstance(M, dict):
            continue
        for pid, view, path in remapped_mkeys(M):
            if "_nal4" not in path:
                continue
            if not path.startswith("@"):
                print(f"test_nal4_mkeys: remapped path is not site-relative: {mid} {pid} {view} {path}")
                return 1
            rel = path[1:]  # strip leading @
            for p in site_paths(rel, site):
                needed.append((mid, pid, view, p))

    if not needed:
        print("test_nal4_mkeys: FAIL no remapped _nal4 mkeys paths found in the live manifest", file=sys.stderr)
        return 1

    missing = [(mid, pid, view, p) for mid, pid, view, p in needed if not p.is_file()]
    uniq = sorted({str(p.relative_to(site)) for *_, p in needed})
    print(f"test_nal4_mkeys: {len(needed)} files ({len(uniq)} unique) for live _nal4 mkeys under {site}")
    for u in uniq:
        print(f"  {u}")
    if missing:
        print("test_nal4_mkeys: FAIL missing from the site:", file=sys.stderr)
        for mid, pid, view, p in missing:
            print(f"  MISSING {mid} {pid} {view} {p}", file=sys.stderr)
        return 1
    print("test_nal4_mkeys: ok")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
