#!/usr/bin/env python3
"""Shared CO-OPS series store for the tide-chart precompute path.

The 30-day predictions / water_level / air_pressure (and mdapi meta) the Tides
page needs live under a tide/ R2 prefix (production: tide/v1/coops/). Ingest
appends only new observed readings since the last stored timestamp; predictions and metadata
are fetched only when missing for the day. The headless chart builder reads
these files and must not call CO-OPS.

Bucket: wx-models-data. Writes only under tide/. Nothing is ever deleted.
"""
from __future__ import annotations
import datetime as D, json, os, re, time, urllib.error, urllib.parse, urllib.request

HR = 3600000
DAY = 86400000
SLOW_DAYS = 30
KEEP_PAST = 32 * DAY
PRED_LEAD = 8 * DAY
WL_LEAD = 6 * 60000
AIR_LEAD = HR
OVERLAP = 2 * HR
OVERLAP_WL = 36 * HR
API = "https://api.tidesandcurrents.noaa.gov/api/prod/datagetter"
MD = "https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi/stations/"
UA = "wx-models-tides (https://github.com/wawxchasermodels/wx-models; incremental coops store)"
BUCKET = os.environ.get("R2_BUCKET", "wx-models-data")
# Production prefix is authorized (Benjamin t3225u). Preview prefix is left in place.
ALLOWED = ("tide/v1/", "tide/preview/v1/")
PROD = "tide/v1/"
# tide-archive cron is "20 2,8,14,20 * * *"; the job may run up to 120 minutes.
ARCHIVE_HOURS = (2, 8, 14, 20)
BLACKOUT_BEFORE_MIN = 15
BLACKOUT_AFTER_MIN = 2 * 60 + 20
THROTTLE_BUDGET_S = 300  # total 403/429 back-off per process, then give up

# Fallback if tide.js cannot be parsed (current prod gauges, Birch Bay aliases Cherry Point).
STATIONS_FALLBACK = [
    "9439040", "9440581", "9449424", "9449880", "9442396", "9443090", "9444090",
    "9444900", "9447130", "9446484", "9440910", "9441102",
]
P_NEIGHBORS_FALLBACK = {
    "9439040": ["9440581", "9440910", "9441102", "9442396"],
    "9440581": ["9439040", "9440910", "9441102", "9442396"],
    "9440910": ["9441102", "9440581", "9439040", "9442396"],
    "9441102": ["9440910", "9440581", "9439040", "9442396"],
    "9442396": ["9443090", "9444090", "9441102", "9440910"],
    "9443090": ["9442396", "9444090", "9449880", "9444900"],
    "9444090": ["9444900", "9449880", "9443090", "9449424"],
    "9444900": ["9444090", "9449880", "9447130", "9449424"],
    "9449880": ["9449424", "9444900", "9444090", "9447130"],
    "9449424": ["9449880", "9444900", "9444090", "9447130"],
    "9447130": ["9446484", "9444900", "9444090", "9449880"],
    "9446484": ["9447130", "9444900", "9444090", "9449880"],
}

HERE = os.path.dirname(os.path.abspath(__file__))

_last_call = 0.0
_pace = 0.35
_throttle_wait = 0.0
_calls = 0
_http403 = 0
_http429 = 0
_other_errors = 0
_gave_up = False
_transient_fail_stations = 0
_ingest_t0 = time.time()
STATIONS = list(STATIONS_FALLBACK)
ALIAS = {}
P_NEIGHBORS = dict(P_NEIGHBORS_FALLBACK)
CHART_KEYS = []  # page keys including aliases such as birchbay
PROXY_PRED = []  # typ=S hi/lo prediction sources (9447951, 9448094); 4 AM/4 PM path only


class CoopsGiveUp(Exception):
    """403/429 back-off budget exhausted; keep previous chart files."""


def reset_stats() -> None:
    global _throttle_wait, _calls, _http403, _http429, _other_errors, _gave_up
    _throttle_wait = 0.0
    _calls = _http403 = _http429 = _other_errors = 0
    _gave_up = False


def stats() -> dict:
    return {
        "calls": _calls,
        "http403": _http403,
        "http429": _http429,
        "other_errors": _other_errors,
        "throttle_wait_s": round(_throttle_wait, 1),
        "gave_up": _gave_up,
    }


def _js_object(text: str, name: str) -> str | None:
    m = re.search(rf"(?:const|let|var)\s+{name}\s*=\s*(\{{)", text)
    if not m:
        return None
    i = m.start(1)
    depth = 0
    for j, ch in enumerate(text[i:], i):
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return text[i:j + 1]
    return None


def _js_array(text: str, name: str) -> str | None:
    m = re.search(rf"(?:const|let|var)\s+{name}\s*=\s*(\[)", text)
    if not m:
        return None
    i = m.start(1)
    depth = 0
    for j, ch in enumerate(text[i:], i):
        if ch == "[":
            depth += 1
        elif ch == "]":
            depth -= 1
            if depth == 0:
                return text[i:j + 1]
    return None


def load_stations_from_tide_js(path: str | None = None) -> None:
    """Fill STATIONS (unique NOAA 6-min gauges), PROXY_PRED (typ=S hi/lo sources), ALIAS, P_NEIGHBORS, CHART_KEYS from tide.js."""
    global STATIONS, ALIAS, P_NEIGHBORS, CHART_KEYS, PROXY_PRED
    path = path or os.path.join(HERE, "../site/tide/tide.js")
    if not os.path.isfile(path):
        STATIONS, ALIAS, P_NEIGHBORS, CHART_KEYS, PROXY_PRED = list(STATIONS_FALLBACK), {}, dict(P_NEIGHBORS_FALLBACK), list(STATIONS_FALLBACK), []
        return
    text = open(path).read()
    arr = _js_array(text, "STATIONS") or "[]"
    keys, names = [], {}
    for id_, name in re.findall(r'\["([^"]+)",\s*"([^"]+)"\]', arr):
        keys.append(id_)
        names[id_] = name
    alias_src = _js_object(text, "ALIAS") or "{}"
    alias = dict(re.findall(r'"([^"]+)":\s*"([^"]+)"', alias_src))
    neigh_src = _js_object(text, "P_NEIGHBORS") or "{}"
    neigh = {}
    for st, body in re.findall(r'"(\d{7}|[A-Za-z0-9]+)":\s*\[(.*?)\]', neigh_src):
        neigh[st] = re.findall(r'"([^"]+)"', body)
    proxy_src = _js_object(text, "PROXY") or "{}"
    # tide.js uses unquoted keys: pred: "9447951". typ=S pred IDs publish hi/lo
    # only — they are not 6-min gauges and must not go on the frequent observed path.
    # 12-29 Everett: a proxy marked own: true uses its prediction station's own official 6-min predictions
    # (NOAA harmonic station, e.g. Everett 9447659), so that id is a 6-min source, never a typ=S hi/lo source.
    own_pred = []
    for body in re.findall(r'\{[^{}]*\{[^{}]*\}[^{}]*\}|\{[^{}]*\}', proxy_src):
        if re.search(r'(?:^|[,{\s])own:\s*true\b', body):
            own_pred += re.findall(r'(?:^|[,{\s])pred:\s*"(\d{7})"', body)
    proxy_pred = [s for s in re.findall(r'(?:^|[,{\s])pred:\s*"(\d{7})"', proxy_src) if s not in own_pred]
    proxy_obs = re.findall(r'(?:^|[,{\s])(?:ref|residual):\s*"(\d{7})"', proxy_src)
    noaa = []
    for k in keys:
        sid = alias.get(k, k)
        if re.fullmatch(r"\d{7}", sid) and sid not in noaa:
            noaa.append(sid)
    for sid in proxy_obs:
        if sid not in noaa:
            noaa.append(sid)
    for sid in own_pred:
        if sid not in noaa:
            noaa.append(sid)
    # Also ingest any neighbor gauge not already on the page.
    for st, xs in neigh.items():
        sid = alias.get(st, st)
        if re.fullmatch(r"\d{7}", sid) and sid not in noaa:
            noaa.append(sid)
        for x in xs:
            xid = alias.get(x, x)
            if re.fullmatch(r"\d{7}", xid) and xid not in noaa:
                noaa.append(xid)
    STATIONS = noaa or list(STATIONS_FALLBACK)
    ALIAS = alias
    P_NEIGHBORS = neigh or dict(P_NEIGHBORS_FALLBACK)
    CHART_KEYS = keys or list(STATIONS)
    PROXY_PRED = [s for s in dict.fromkeys(proxy_pred) if s not in STATIONS]


load_stations_from_tide_js()


def sid_of(key: str) -> str:
    return ALIAS.get(key, key)


def check_prefix(prefix: str, write: bool = True) -> str:
    if not prefix.endswith("/"):
        prefix += "/"
    if not prefix.startswith("tide/") or ".." in prefix:
        raise SystemExit("prefix must be under tide/")
    if not any(prefix.startswith(a) for a in ALLOWED):
        raise SystemExit(f"prefix {prefix!r} is not an allowed tide prefix ({ALLOWED})")
    return prefix


def coops_prefix(chart_prefix: str, write: bool = True) -> str:
    return check_prefix(chart_prefix, write) + "coops/"


def gmt(ms: int) -> str:
    return D.datetime.fromtimestamp(ms / 1000, D.timezone.utc).strftime("%Y%m%d %H:%M")


def fmt_t(ms: int) -> str:
    return D.datetime.fromtimestamp(ms / 1000, D.timezone.utc).strftime("%Y-%m-%d %H:%M")


def parse_t(s: str) -> int:
    s = urllib.parse.unquote(s)
    s = s.replace("%20", " ").replace("+", " ")
    if "T" in s:
        s = s.replace("T", " ")
    if re.match(r"^\d{8} ", s):
        return int(D.datetime.strptime(s, "%Y%m%d %H:%M").replace(tzinfo=D.timezone.utc).timestamp() * 1000)
    return int(D.datetime.strptime(s[:16], "%Y-%m-%d %H:%M").replace(tzinfo=D.timezone.utc).timestamp() * 1000)


def now_ms() -> int:
    return int(time.time() * 1000)


def archive_blackout(at: D.datetime | None = None) -> tuple[bool, str]:
    at = at or D.datetime.now(D.timezone.utc)
    mins = at.hour * 60 + at.minute
    for h in ARCHIVE_HOURS:
        # Archive fires at HH:20; do not start ingest in [HH:15, HH+2:20).
        start = h * 60 + BLACKOUT_BEFORE_MIN
        end = h * 60 + BLACKOUT_AFTER_MIN
        if start <= mins < end:
            return True, f"tide-archive blackout {h:02d}:15–{(h+2)%24:02d}:20 UTC (now {at:%H:%M} UTC)"
    return False, ""


def set_pace(sec: float) -> None:
    global _pace
    _pace = max(0.0, float(sec))


def _sleep_pace() -> None:
    global _last_call
    wait = _pace - (time.time() - _last_call)
    if wait > 0:
        time.sleep(wait)
    _last_call = time.time()


def http_get(url: str, tries: int = 5) -> bytes:
    """GET with >=0.3 s pacing and 20/45/90 s back-off on 403/429, capped at 5 min total."""
    global _calls, _http403, _http429, _other_errors, _throttle_wait, _gave_up
    err = None
    for i in range(tries):
        if _gave_up:
            raise CoopsGiveUp("CO-OPS throttle budget already exhausted")
        _sleep_pace()
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=25) as r:
                _calls += 1
                return r.read()
        except Exception as e:  # noqa: BLE001
            err = e
            code = e.code if isinstance(e, urllib.error.HTTPError) else None
            if code == 403:
                _http403 += 1
            elif code == 429:
                _http429 += 1
            else:
                _other_errors += 1
            if code in (403, 429):
                delay = (20, 45, 90)[min(i, 2)]
                if _throttle_wait + delay > THROTTLE_BUDGET_S:
                    _gave_up = True
                    raise CoopsGiveUp(
                        f"CO-OPS {code} back-off would exceed {THROTTLE_BUDGET_S}s budget "
                        f"(already waited {_throttle_wait:.0f}s)"
                    ) from e
                _throttle_wait += delay
                time.sleep(delay)
            else:
                # 5xx / timeout: one retry after a short back-off, then keep this station's cached series.
                # After two stations have already failed, or once this ingest has used 140 s, do not retry,
                # so the cycle still finishes and publishes the stations that did update.
                global _transient_fail_stations
                if i >= 1 or _transient_fail_stations >= 2 or (time.time() - _ingest_t0) > 140:
                    _transient_fail_stations += 1
                    break
                time.sleep(2)
    raise err


def product_file(root: str, st: str, product: str) -> str:
    return os.path.join(root, st, f"{product}.json")


def load_series(root: str, st: str, product: str) -> dict:
    fn = product_file(root, st, product)
    if not os.path.isfile(fn):
        return {"station": st, "product": product, "pts": [], "updated": None, "last_t": None, "calls": 0}
    j = json.load(open(fn))
    j.setdefault("pts", [])
    return j


def save_series(root: str, rec: dict) -> str:
    st, product = rec["station"], rec["product"]
    os.makedirs(os.path.join(root, st), exist_ok=True)
    fn = product_file(root, st, product)
    tmp = fn + ".tmp"
    json.dump(rec, open(tmp, "w"), separators=(",", ":"))
    os.replace(tmp, fn)
    return fn


def merge_pts(old: list, new: list, keep_after: int) -> list:
    m = {t: v for t, v in old if t >= keep_after}
    for t, v in new:
        if t >= keep_after:
            m[t] = v
    return sorted(m.items())


def slice_pts(pts: list, b: int, e: int) -> list:
    return [[t, v] for t, v in pts if b <= t <= e]


def as_noaa(product: str, pts: list) -> dict:
    # Enough digits to round-trip NOAA values (water level is 0.001 ft; 4-decimal
    # formatting was enough to move the Conditional by ~1e-11 ft).
    rows = [{"t": fmt_t(t), "v": (format(v, ".8f") if isinstance(v, float) else str(v))} for t, v in pts]
    if product == "predictions":
        return {"predictions": rows}
    return {"data": rows}


def needed_window(product: str, now: int) -> tuple[int, int]:
    start = now - SLOW_DAYS * DAY - DAY
    if product == "predictions":
        return start, now + PRED_LEAD
    if product == "water_level":
        return start, now + WL_LEAD
    if product == "air_pressure":
        # Observed pressure only exists up to now; asking an hour ahead made every
        # cycle look incomplete and re-fetch. 10 min slop matches gap_to_fetch.
        return start, now + 10 * 60000
    return start, now


def gap_to_fetch(pts: list, want_b: int, want_e: int, product: str = "", obs_only: bool = False) -> tuple[int, int] | None:
    if not pts:
        return want_b, want_e
    first, last = pts[0][0], pts[-1][0]
    # Frequent observed path: only new readings since the last stored timestamp
    # (the last point is included so a same-slot QC edit can merge). One short call.
    if obs_only and product == "water_level":
        if last >= want_e - 5 * 60000:
            return None
        return last, want_e
    overlap = OVERLAP_WL if product == "water_level" else OVERLAP
    if first > want_b + 12 * HR:
        return want_b, max(want_e, last)
    # Hourly pressure: a point from the current or previous hour is current; do not
    # re-fetch for the rest of the hour.
    if product == "air_pressure" and last >= want_e - 80 * 60000:
        return None
    if product != "water_level" and last >= want_e - 10 * 60000:
        return None
    return max(want_b, last - overlap), want_e


def pred_window_short(root: str, now: int, min_lead_ms: int = 2 * DAY) -> bool:
    """True if any station's stored predictions end sooner than now+min_lead."""
    for st in list(STATIONS) + list(PROXY_PRED):
        rec = load_series(root, st, "predictions")
        pts = rec.get("pts") or []
        if not pts or pts[-1][0] < now + min_lead_ms:
            return True
    return False


def fetched_today(rec: dict) -> bool:
    updated = rec.get("updated") or ""
    if len(updated) < 10:
        return False
    today = D.datetime.now(D.timezone.utc).strftime("%Y-%m-%d")
    return updated[:10] == today


def window_covered(rec: dict, want_b: int, want_e: int) -> bool:
    pts = rec.get("pts") or []
    if not pts:
        return False
    return pts[0][0] <= want_b + 12 * HR and pts[-1][0] >= want_e - 10 * 60000


def fetch_datagetter(product: str, st: str, b: int, e: int, extra: str = "") -> tuple[list, int]:
    out, n = [], 0
    t = b
    while t < e:
        chunk_e = min(e, t + 30 * DAY)
        q = (
            f"{API}?product={product}&application=wx_models_tides&station={st}"
            f"&begin_date={urllib.parse.quote(gmt(t))}&end_date={urllib.parse.quote(gmt(chunk_e))}"
            f"&time_zone=gmt&format=json{extra}"
        )
        j = json.loads(http_get(q))
        n += 1
        for p in (j.get("predictions") or j.get("data") or []):
            try:
                out.append((parse_t(p["t"]), float(p["v"])))
            except (ValueError, TypeError, KeyError):
                pass
        t = chunk_e
        if t <= b:
            break
    out.sort()
    dedup = []
    for p in out:
        if not dedup or p[0] > dedup[-1][0]:
            dedup.append(p)
        else:
            dedup[-1] = p
    return dedup, n


def update_product(root: str, st: str, product: str, now: int, force_full: bool = False, obs_only: bool = False, scheduled_preds: bool = False) -> dict:
    rec = load_series(root, st, product)
    want_b, want_e = needed_window(product, now)
    extra = ""
    if product == "predictions":
        # typ=S subordinates publish hi/lo only; interval=6 returns no data.
        if st in PROXY_PRED:
            extra = "&datum=MLLW&interval=hilo&units=english"
        else:
            extra = "&datum=MLLW&interval=6&units=english"
    elif product == "water_level":
        extra = "&datum=MLLW&units=english"
    elif product == "air_pressure":
        extra = "&units=metric&interval=h"
    if (not force_full and not (rec.get("pts") or []) and rec.get("empty")
            and (rec.get("empty_until") or 0) > now):
        rec["calls"] = 0
        rec["fetched"] = None
        return rec
    # Predictions are only pulled on the twice-daily scheduled path (or --full).
    # The same-day skip is a safety net if predictions are requested off-schedule
    # while the 8-day lead is already covered; a scheduled 04:00/16:00 PT run
    # always refreshes the current needed window so NOAA revisions merge.
    if product == "predictions" and not force_full and not scheduled_preds and fetched_today(rec):
        pts = rec.get("pts") or []
        if pts and pts[0][0] <= want_b + 12 * HR and pts[-1][0] >= want_e - DAY:
            rec["calls"] = 0
            rec["fetched"] = None
            return rec
    window = None if force_full else gap_to_fetch(rec.get("pts") or [], want_b, want_e, product, obs_only=obs_only)
    if force_full or (scheduled_preds and product == "predictions"):
        window = (want_b, want_e)
    calls = 0
    if window:
        pts, calls = fetch_datagetter(product, st, window[0], window[1], extra)
        rec["pts"] = merge_pts(rec.get("pts") or [], pts, now - KEEP_PAST)
        if not rec["pts"]:
            rec["empty"] = True
            rec["empty_until"] = now + DAY
        elif rec.get("empty"):
            rec["empty"] = False
            rec.pop("empty_until", None)
        rec["updated"] = D.datetime.now(D.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    rec["station"] = st
    rec["product"] = product
    rec["last_t"] = rec["pts"][-1][0] if rec["pts"] else None
    rec["first_t"] = rec["pts"][0][0] if rec["pts"] else None
    rec["n"] = len(rec["pts"])
    rec["calls"] = calls
    rec["fetched"] = [window[0], window[1]] if window else None
    save_series(root, rec)
    return rec


def load_meta(root: str, st: str, which: str) -> dict | None:
    fn = os.path.join(root, st, f"meta_{which}.json")
    if not os.path.isfile(fn):
        return None
    return json.load(open(fn))


def update_meta(root: str, st: str, now: int, max_age_ms: int = 24 * HR) -> int:
    """Refresh mdapi floodlevels + datums (and tidepredoffsets for typ=S sources) if older than max_age_ms."""
    calls = 0
    os.makedirs(os.path.join(root, st), exist_ok=True)
    items = [("floodlevels", f"{MD}{st}.json?expand=floodlevels"), ("datums", f"{MD}{st}/datums.json")]
    if st in PROXY_PRED:
        items.append(("tidepredoffsets", f"{MD}{st}/tidepredoffsets.json"))
    for which, path in items:
        fn = os.path.join(root, st, f"meta_{which}.json")
        age_ok = False
        if os.path.isfile(fn):
            try:
                j = json.load(open(fn))
                fetched = j.get("_fetched_ms") or 0
                age_ok = now - fetched < max_age_ms
            except Exception:
                age_ok = False
        if age_ok:
            continue
        body = json.loads(http_get(path))
        body["_fetched_ms"] = now
        tmp = fn + ".tmp"
        json.dump(body, open(tmp, "w"), separators=(",", ":"))
        os.replace(tmp, fn)
        calls += 1
    return calls


def write_index(root: str, stats_d: dict) -> None:
    os.makedirs(root, exist_ok=True)
    fn = os.path.join(root, "index.json")
    json.dump(stats_d, open(fn, "w"), indent=1)


def fulfill_datagetter(root: str, url: str, now: int | None = None) -> tuple[int, str, bytes] | None:
    if "tidesandcurrents.noaa.gov/api/prod/datagetter" not in url:
        return None
    q = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
    def one(k, default=None):
        v = q.get(k) or ([default] if default is not None else [])
        return v[0] if v else default
    product, st = one("product"), one("station")
    if not product or not st:
        return 400, "application/json", b'{"error":{"message":"missing product/station"}}'
    rec = load_series(root, st, product)
    pts = rec.get("pts") or []
    if one("range"):
        rng = int(float(one("range")))
        t1 = now or now_ms()
        t0 = t1 - rng * DAY
        body = as_noaa(product, slice_pts(pts, t0, t1))
        return 200, "application/json", json.dumps(body).encode()
    b, e = one("begin_date"), one("end_date")
    if not b or not e:
        return 400, "application/json", b'{"error":{"message":"missing begin/end"}}'
    body = as_noaa(product, slice_pts(pts, parse_t(b), parse_t(e)))
    return 200, "application/json", json.dumps(body).encode()


def fulfill_mdapi(root: str, url: str) -> tuple[int, str, bytes] | None:
    if "tidesandcurrents.noaa.gov/mdapi/" not in url:
        return None
    m = re.search(r"/stations/(\d{7})(?:/(datums))?\.json", url)
    if not m:
        return 404, "application/json", b"{}"
    st, datums = m.group(1), m.group(2)
    which = "datums" if datums else "floodlevels"
    j = load_meta(root, st, which)
    if not j:
        return 404, "application/json", b"{}"
    j = dict(j)
    j.pop("_fetched_ms", None)
    return 200, "application/json", json.dumps(j).encode()


def fulfill(root: str, url: str, now: int | None = None) -> tuple[int, str, bytes] | None:
    return fulfill_datagetter(root, url, now) or fulfill_mdapi(root, url)
