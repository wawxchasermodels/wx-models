#!/usr/bin/env python3
"""Lightweight GRIB2 readers for fast_encode.py (numpy + eccodes + urllib only — no matplotlib/cartopy/scipy).
Extracted from tools/forecast/{menu_maps,temp_maps}.py so step_job workers start fast and stay lean."""
import datetime as dt
import hashlib
import json
import os
import threading
import time
import urllib.error
import urllib.request
from zoneinfo import ZoneInfo

import eccodes as ec
import numpy as np

PT = ZoneInfo("America/Los_Angeles")
ROOT = os.environ.get("SITE_BATCH", ".site_batch")
SNOW_SHARE = 0.7
MIX_SHARE = 0.3

E = "https://data.ecmwf.int/forecasts/{d}/{h:02d}z/"
EC_MODELS = {
    "ifs": dict(site="ECMWF 0.25\u00b0", name="ECMWF IFS", res="0.25\u00b0",
                url={"sfc": E + "ifs/0p25/oper/{d}{h:02d}0000-{s}h-oper-fc",
                     "pl":  E + "ifs/0p25/oper/{d}{h:02d}0000-{s}h-oper-fc"}),
    "aifs": dict(site="AIFS", name="ECMWF AIFS", res="0.25\u00b0",
                 url={"sfc": E + "aifs-single/0p25/oper/{d}{h:02d}0000-{s}h-oper-fc",
                      "pl":  E + "aifs-single/0p25/oper/{d}{h:02d}0000-{s}h-oper-fc"}),
    "ifs9": dict(site="ECMWF 9 km", name="ECMWF IFS", res="9 km",
                 url={"sfc": E + "ifs/0p1/oper/{d}{h:02d}0000-{s}h-oper-fc-sfc",
                      "pl":  E + "ifs/0p1/oper/{d}{h:02d}0000-{s}h-oper-fc-pl"}),
}

HRRR = "https://noaa-hrrr-bdp-pds.s3.amazonaws.com/hrrr.{d}/conus/hrrr.t{h:02d}z.wrfsfcf{s:02d}.grib2"
RRFS = "https://noaa-rrfs-ops-pds.s3.amazonaws.com/rrfs.{d}/{h:02d}/rrfs.t{h:02d}z.2dfld.3km.f{s:03d}.conus.grib2"
GFS = "https://noaa-gfs-bdp-pds.s3.amazonaws.com/gfs.{d}/{h:02d}/atmos/gfs.t{h:02d}z.pgrb2.0p25.f{s:03d}"

HIRES = {
    "hrrr": dict(site="HRRR", name="NOAA HRRR", res="3 km", url=HRRR, hours=48, products=("t2m", "t850"), lov=-97.5, latin=38.5),
    "rrfs": dict(site="RRFS", name="NOAA RRFS", res="3 km", url=RRFS, hours=84, products=("t2m",), lov=-97.5, latin=38.5),
}

MODELS = {
    "ifs":    dict(site="ECMWF 0.25\u00b0", name="ECMWF IFS", res="0.25\u00b0", kind="ecmwf"),
    "ifs9":   dict(site="ECMWF 9 km", name="ECMWF IFS", res="9 km", kind="ecmwf"),
    "aifs":   dict(site="AIFS", name="ECMWF AIFS", res="0.25\u00b0", kind="ecmwf"),
    "gfs":    dict(site="GFS", name="NOAA GFS", res="0.25\u00b0", kind="idx", url=GFS),
    "hrrr":   dict(site="HRRR", name="NOAA HRRR", res="3 km", kind="idx", url=HRRR, lambert=True,
                   prs=HRRR.replace("wrfsfcf", "wrfprsf")),
    "rrfs":   dict(site="RRFS", name="NOAA RRFS", res="3 km", kind="idx", url=RRFS, lambert=True,
                   prs=RRFS.replace(".2dfld.", ".prslev.")),
    "rrfsna": dict(site="RRFS NA", name="NOAA RRFS", res="13 km", kind="idx", rotll=True,
                   url="https://noaa-rrfs-ops-pds.s3.amazonaws.com/rrfs.{d}/{h:02d}/rrfs.t{h:02d}z.2dfld.13km.f{s:03d}.na.grib2",
                   prs="https://noaa-rrfs-ops-pds.s3.amazonaws.com/rrfs.{d}/{h:02d}/rrfs.t{h:02d}z.prslev.13km.f{s:03d}.na.grib2"),
}

EC = {
    "gust": ("10fg", None, "sfc"), "t2m": ("2t", None, "sfc"), "td2m": ("2d", None, "sfc"),
    "u10": ("10u", None, "sfc"), "v10": ("10v", None, "sfc"), "msl": ("msl", None, "sfc"),
    "sp": ("sp", None, "sfc"), "ptype": ("ptype", None, "sfc"), "prate": ("tprate", None, "sfc"),
    "sf": ("sf", None, "sfc"), "tp": ("tp", None, "sfc"), "pwat": ("tcwv", None, "sfc"),
    "tcc": ("tcc", None, "sfc"),
}
NO = {
    "gust": "GUST:surface", "t2m": "TMP:2 m above ground", "td2m": "DPT:2 m above ground",
    "u10": "UGRD:10 m above ground", "v10": "VGRD:10 m above ground", "msl": "PRMSL:mean sea level",
    "sp": "PRES:surface", "prate": "PRATE:surface",
    "pwat": "PWAT:entire atmosphere (considered as a single layer)", "orog": "HGT:surface",
    "crain": "CRAIN:surface", "csnow": "CSNOW:surface", "cfrzr": "CFRZR:surface", "cicep": "CICEP:surface",
}
NO_HIRES_MSL = {"hrrr": "MSLMA:mean sea level", "rrfs": "MSLET:mean sea level", "rrfsna": "MSLET:mean sea level"}
NO_BY = {
    "tcc": {"gfs": "TCDC:entire atmosphere", "hrrr": "TCDC:entire atmosphere",
            "rrfs": "TCDC:entire atmosphere (considered as a single layer)",
            "rrfsna": "TCDC:entire atmosphere (considered as a single layer)"},
    "vis": {"gfs": "VIS:surface", "hrrr": "VIS:surface", "rrfs": "VIS:surface", "rrfsna": "VIS:surface"},
    "ir":  {"hrrr": "SBT124:top of atmosphere", "rrfs": "SBTA1613:top of atmosphere", "rrfsna": "SBTA1613:top of atmosphere"},
}

DL = {"sec": 0.0, "bytes": 0}
GRIB_CACHE = os.environ.get("WX_GRIB_CACHE")
OPEN_DATA_MIRRORS = (
    "https://storage.googleapis.com/ecmwf-open-data",
    "https://ecmwf-forecasts.s3.eu-central-1.amazonaws.com",
    "https://data.ecmwf.int/forecasts",
)


def _mirror_urls(url):
    for m in OPEN_DATA_MIRRORS:
        if url.startswith(m + "/") and "/ifs/0p1/oper/" in url[len(m):]:
            # ECMWF 9 km: prefer ECMWF's own server; the S3 mirror has returned intermittent 503s.
            rest = url[len(m):]
            return [o + rest for o in ("https://data.ecmwf.int/forecasts",
                                       "https://storage.googleapis.com/ecmwf-open-data",
                                       "https://ecmwf-forecasts.s3.eu-central-1.amazonaws.com")]
    for m in OPEN_DATA_MIRRORS:
        if url.startswith(m + "/"):
            rest = url[len(m):]
            return [o + rest for o in OPEN_DATA_MIRRORS]
    return [url]


def _get(url, rng=None):
    h = {"User-Agent": "wx-models (personal, not scheduled)"}
    if rng:
        h["Range"] = "bytes=%d-%d" % rng
    urls = _mirror_urls(url)
    rounds = 4 if len(urls) == 1 else 5
    last = nf = None
    for k in range(rounds):
        missing = False
        for u in urls:
            try:
                with urllib.request.urlopen(urllib.request.Request(u, headers=h), timeout=120) as r:
                    return r.read()
            except urllib.error.HTTPError as e:
                if e.code < 500:
                    if e.code != 404:
                        raise
                    missing = True
                    last = nf = e
                else:
                    last = e
            except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
                last = e
        if missing:
            raise nf
        if k == rounds - 1:
            raise last
        time.sleep(5 * (k + 1))


_PRE = {}   # (url, rng) -> bytes downloaded ahead by Reader.prefetch; each is used once

def get(url, rng=None):
    t0 = time.perf_counter()
    if _PRE and (url, rng) in _PRE:
        b = _PRE.pop((url, rng), None)
        if b is not None: return b
    try:
        if not GRIB_CACHE:
            return _get(url, rng)
        k = os.path.join(GRIB_CACHE, hashlib.sha1(f"{url}|{rng}".encode()).hexdigest())
        if os.path.exists(k):
            return open(k, "rb").read()
        b = _get(url, rng)
        os.makedirs(GRIB_CACHE, exist_ok=True)
        open(k + ".tmp", "wb").write(b)
        os.replace(k + ".tmp", k)
        return b
    finally:
        DL["sec"] += time.perf_counter() - t0


def earth_relative(u, v, lon, m):
    """Grid-relative Lambert winds -> east/north components (NCEP convention, rotation sin(latin) * (lon - lov))."""
    a = np.deg2rad(np.sin(np.deg2rad(HIRES[m]["latin"])) * (lon - HIRES[m]["lov"]))
    return np.cos(a) * u + np.sin(a) * v, -np.sin(a) * u + np.cos(a) * v


def earth_relative_rotll(u, v, lat, lon):
    """Rotated lat-lon grid-relative winds -> earth east/north, from neighboring geographic points."""
    dlo = np.empty_like(lon, dtype=float)
    dla = np.empty_like(lat, dtype=float)
    dlo[:, 1:-1] = lon[:, 2:] - lon[:, :-2]
    dla[:, 1:-1] = lat[:, 2:] - lat[:, :-2]
    dlo[:, 0] = lon[:, 1] - lon[:, 0]
    dla[:, 0] = lat[:, 1] - lat[:, 0]
    dlo[:, -1] = lon[:, -1] - lon[:, -2]
    dla[:, -1] = lat[:, -1] - lat[:, -2]
    dlo = (dlo + 180.0) % 360.0 - 180.0
    east_j = dlo * np.cos(np.deg2rad(lat))
    north_j = dla
    n = np.hypot(east_j, north_j)
    n = np.where(n == 0, 1.0, n)
    ge_e, ge_n = east_j / n, north_j / n
    return u * ge_e + v * (-ge_n), u * ge_n + v * ge_e


class Step:
    """ECMWF open-data GRIB2 reader with HTTP range requests and cached index."""
    def __init__(self, m, c, s):
        self.m, self.c, self.s, self.idx, self.bytes = m, c, s, {}, 0

    def field(self, param, lev=None, kind="sfc"):
        base = EC_MODELS[self.m]["url"][kind].format(d=f"{self.c:%Y%m%d}", h=self.c.hour, s=self.s)
        if base not in self.idx:
            self.idx[base] = [json.loads(l) for l in get(base + ".index").decode().splitlines()]
        r = next(x for x in self.idx[base] if x["param"] == param and (x.get("levtype") == "sfc" if lev is None else x.get("levelist") == str(lev)))
        g = ec.codes_new_from_message(get(base + ".grib2", (r["_offset"], r["_offset"] + r["_length"] - 1)))
        self.bytes += r["_length"]
        ni, nj = ec.codes_get(g, "Ni"), ec.codes_get(g, "Nj")
        la0, lo0 = ec.codes_get(g, "latitudeOfFirstGridPointInDegrees"), ec.codes_get(g, "longitudeOfFirstGridPointInDegrees")
        d = ec.codes_get(g, "iDirectionIncrementInDegrees")
        v = ec.codes_get_values(g).reshape(nj, ni)
        ec.codes_release(g)
        lat = la0 - d * np.arange(nj)
        lon = (lo0 + d * np.arange(ni) + 180) % 360 - 180
        o = np.argsort(lon)
        return lat, lon[o], v[:, o]


_LL_CACHE = {}
_OROG_CACHE = {}   # process-local cache for ECMWF step-0 orography (avoids re-fetching step 0 on every step)


class Reader:
    """Unified model-step reader (ECMWF + NOAA). f(name) returns (lat, lon, values) in SI units."""
    def __init__(self, m, c, s):
        self.m, self.c, self.s, self.cache, self.bytes, self.idxs = m, c, s, {}, 0, {}
        self._locks, self._lk = {}, threading.Lock()
        if MODELS[m]["kind"] == "ecmwf":
            self.st = Step(m, c, s)
        else:
            self.url = MODELS[m]["url"].format(d=f"{c:%Y%m%d}", h=c.hour, s=s)
            self.prs = MODELS[m]["prs"].format(d=f"{c:%Y%m%d}", h=c.hour, s=s) if "prs" in MODELS[m] else self.url

    def _locked(self, name, fn, *a):
        if getattr(self, "rec", None) is not None and name not in self.rec:
            self.rec.append(name)
        if name in self.cache:
            return self.cache[name]
        with self._lk:
            lk = self._locks.setdefault(name, threading.Lock())
        with lk:
            if name in self.cache:
                return self.cache[name]
            return fn(*a)

    def f(self, name):
        return self._locked(name, self._f, name)

    def prefetch(self, names):
        """12-29-26: download several pressure-level messages of an idx model in parallel (decoding stays serial). Best effort."""
        if MODELS[self.m]["kind"] != "idx": return
        try:
            from concurrent.futures import ThreadPoolExecutor
            url = self.prs
            if url not in self.idxs: self.idxs[url] = get(url + ".idx").decode().splitlines()
            idx = self.idxs[url]; pmap = {"T": "TMP", "Z": "HGT", "Q": "SPFH"}
            want = {f"{pmap[v]}:{l} mb" for v, l in (n.split(":") for n in names if n not in self.cache)}
            jobs = []
            for k, l in enumerate(idx):
                p = l.split(":")
                if len(p) > 5 and f"{p[3]}:{p[4]}" in want and not any(w in p[5] for w in ("ave", "acc", "max", "min")):
                    want.discard(f"{p[3]}:{p[4]}"); a = int(p[1])
                    jobs.append((a, int(idx[k + 1].split(":")[1]) - 1 if k + 1 < len(idx) else a + 40_000_000))
            def one(rg):
                try: _PRE[(url, rg)] = get(url, rg)
                except Exception: pass
            if len(_PRE) > 200: _PRE.clear()
            with ThreadPoolExecutor(6) as ex: list(ex.map(one, jobs))
        except Exception: pass

    def _f(self, name):
        if name in self.cache:
            return self.cache[name]
        M = MODELS[self.m]
        if M["kind"] == "ecmwf":
            if ":" in name:
                v, lev = name.split(":")
                pmap = {"T": "t", "U": "u", "V": "v", "Z": "gh", "Q": "q", "RH": "r"}
                if v not in pmap:
                    raise KeyError(name)
                try:
                    r = self.st.field(pmap[v], int(lev), "pl")
                except StopIteration:
                    raise KeyError(name)
            else:
                if name == "orog":
                    ck = (self.m, f"{self.c:%Y%m%d%H}")
                    if ck not in _OROG_CACHE:
                        la_, lo_, zz = Step(self.m, self.c, 0).field("z")
                        _OROG_CACHE[ck] = (la_, lo_, zz / 9.80665)
                    r = _OROG_CACHE[ck]
                    self.cache[name] = r
                    return r
                if name not in EC or (self.m == "aifs" and name in ("gust", "ptype", "prate", "sf")):
                    raise KeyError(name)
                par = "tcw" if (self.m == "aifs" and name == "pwat") else EC[name][0]
                try:
                    r = self.st.field(par)
                except StopIteration:
                    raise KeyError(name)
            self.bytes = self.st.bytes
        else:
            if ":" in name:
                v, lev = name.split(":")
                pmap = {"T": "TMP", "U": "UGRD", "V": "VGRD", "Z": "HGT", "Q": "SPFH", "RH": "RH"}
                if v not in pmap:
                    raise KeyError(name)
                key = f"{pmap[v]}:{lev} mb"
            else:
                key = NO_HIRES_MSL[self.m] if (name == "msl" and self.m in NO_HIRES_MSL) else (NO_BY[name].get(self.m) if name in NO_BY else NO.get(name))
                if key is None:
                    raise KeyError(name)
            src = self.prs if " mb" in key else self.url
            r = self._idx(key, src)
            if (M.get("lambert") or M.get("rotll")) and name.split(":")[0] in ("u10", "U"):
                vv = self._idx(key.replace("UGRD", "VGRD"), src)
                if M.get("rotll"):
                    u, w = earth_relative_rotll(r[2], vv[2], r[0], r[1])
                else:
                    u, w = earth_relative(r[2], vv[2], r[1], self.m)
                self.cache[name.replace("u10", "v10").replace("U:", "V:")] = (r[0], r[1], w)
                r = (r[0], r[1], u)
            elif (M.get("lambert") or M.get("rotll")) and name.split(":")[0] in ("v10", "V"):
                self.f(name.replace("v10", "u10").replace("V:", "U:"))
                return self.cache[name]
        self.cache[name] = r
        return r

    def acc0(self, key):
        """NOAA run-total accumulation 'VAR:level' from 0 h to this step."""
        n = f"acc0:{key}"
        def go():
            self.cache[n] = self._idx(key, self.url, ("0-%d hour acc fcst" % self.s, "0-%d day acc fcst" % (self.s // 24)))
            return self.cache[n]
        return self._locked(n, go)

    def ave(self, key):
        """NOAA bucket-average record (e.g. CSNOW / CFRZR over the last output interval)."""
        n = f"ave:{key}"
        def go():
            self.cache[n] = self._idx(key, self.url, "ave")
            return self.cache[n]
        return self._locked(n, go)

    def _idx(self, key, url, mode=None):
        with self._lk:
            lk = self._locks.setdefault("idx:" + url, threading.Lock())
        with lk:
            if url not in self.idxs:
                self.idxs[url] = get(url + ".idx").decode().splitlines()
        idx = self.idxs[url]
        for k, l in enumerate(idx):
            p = l.split(":")
            ok = (not any(w in p[5] for w in ("ave", "acc", "max", "min"))) if (len(p) > 5 and mode is None) else \
                 (len(p) > 5 and ((mode == "ave" and "ave" in p[5]) or (isinstance(mode, tuple) and p[5] in mode)))
            if len(p) > 5 and f"{p[3]}:{p[4]}" == key and ok:
                a = int(p[1])
                b = int(idx[k + 1].split(":")[1]) - 1 if k + 1 < len(idx) else None
                blob = get(url, (a, b if b is not None else a + 40_000_000))
                self.bytes += len(blob)
                g = ec.codes_new_from_message(blob)
                v = ec.codes_get_values(g)
                mv = ec.codes_get(g, "missingValue") if ec.codes_is_defined(g, "missingValue") else None
                if mv is not None:
                    v = np.where(v == mv, np.nan, v)
                if ec.codes_get(g, "gridType") == "regular_ll":
                    ni, nj = ec.codes_get(g, "Ni"), ec.codes_get(g, "Nj")
                    la0, la1 = ec.codes_get(g, "latitudeOfFirstGridPointInDegrees"), ec.codes_get(g, "latitudeOfLastGridPointInDegrees")
                    lo0, d = ec.codes_get(g, "longitudeOfFirstGridPointInDegrees"), ec.codes_get(g, "iDirectionIncrementInDegrees")
                    ec.codes_release(g)
                    v = v.reshape(nj, ni)
                    lat = np.linspace(la0, la1, nj)
                    lon = (lo0 + d * np.arange(ni) + 180) % 360 - 180
                    o = np.argsort(lon)
                    return lat, lon[o], v[:, o]
                ni, nj = ec.codes_get(g, "Nx"), ec.codes_get(g, "Ny")
                # 12-29-26: lat/lon of a projected grid is computed once per process (it cost more than decoding the values)
                gk = (ec.codes_get(g, "md5GridSection"), ni, nj) if ec.codes_is_defined(g, "md5GridSection") else None
                ll = _LL_CACHE.get(gk) if gk else None
                if ll is None:
                    la = ec.codes_get_array(g, "latitudes")
                    lo = ec.codes_get_array(g, "longitudes")
                    lo = np.where(lo > 180, lo - 360, lo)
                    ll = (la.reshape(nj, ni), lo.reshape(nj, ni))
                    if gk:
                        ll[0].flags.writeable = False; ll[1].flags.writeable = False
                        if len(_LL_CACHE) > 8: _LL_CACHE.clear()
                        _LL_CACHE[gk] = ll
                ec.codes_release(g)
                return ll[0], ll[1], v.reshape(nj, ni)
        raise KeyError(key)
