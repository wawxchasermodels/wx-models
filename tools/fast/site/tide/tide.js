// Tides viewer (Conditional, 2026-11-14): official NOAA tide + air-pressure effect (observed for
// past/now, AIFS ENS mean forecast ahead) + SST anomaly vs the 1991-2020 average + a multi-day observed
// leftover held through the forecast and a 12 h fade so the line starts at the latest gauge reading.
// Default does not use STOFS. "Wind surge" (off by default) adds only STOFS wind = (swl minus the
// 5-day station anomaly minus pressure effect on STOFS forcing). Toggle identity: on - off = wind.
// Public data only, no keys. Times in Pacific time. window.TIDE.draw(ctx, W, H, opt) for Studio frames.
(() => {
"use strict";
const API = "https://api.tidesandcurrents.noaa.gov/api/prod/datagetter";
const MD = "https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi/stations/";
const S3 = "https://noaa-gestofs-pds.s3.amazonaws.com/";
const TZ = "America/Los_Angeles";
// Benjamin t3044u: list A to Z by name (default stays Westport 9441102). Birch Bay has no NOAA gauge, prediction station or
// STOFS point of its own (CO-OPS metadata, 11-14); it uses Cherry Point 9449424, the nearest NOAA gauge, about 4 mi south on the same shore.
// West Beach (Whidbey) and Driftwood Shores (Camano) also have no live gauge (t3222u, 11-17). Official prediction is the
// published NOAA subordinate (offset) tide: Sunset Beach 9447951 (3.4 km SSE of West Beach, typ=S of Port Townsend) and
// Kayak Point 9448094 (10.0 km ESE of Driftwood Shores, typ=S of Seattle). Those stations publish hi/lo only, so the 6-min
// official curve is the reference station's official 6-min predictions warped by the published tidepredoffsets (checked
// 11-17 against official hi/lo: heights within 0.002 ft, times within 4 min). The observed line is that official prediction
// plus the Port Townsend 9444900 residual (observed minus predicted) at the same clock time. No official NWS flood levels.
const STATIONS = [
  ["9439040", "Astoria, OR"], ["birchbay", "Birch Bay, WA"], ["9440581", "Cape Disappointment, WA"], ["9449424", "Cherry Point, WA"],
  ["driftwood", "Driftwood Shores (Camano), WA"], ["ebey", "Ebey Slough (Snohomish River)"], ["everett", "Everett, WA"], ["9449880", "Friday Harbor, WA"],
  ["9442396", "La Push, WA"], ["9443090", "Neah Bay, WA"], ["9444090", "Port Angeles, WA"], ["9444900", "Port Townsend, WA"],
  ["9447130", "Seattle, WA"], ["9446484", "Tacoma, WA"], ["9440910", "Toke Point, WA"], ["westbeach", "West Beach (Whidbey), WA"], ["9441102", "Westport, WA"],
];
const ALIAS = {"birchbay": "9449424"};
const sidOf = (k) => ALIAS[k] || k;
// Official NOAA tidepredoffsets.json, 2026-11-17. typ R = height ratio. West Beach coords: Joseph Whidbey State Park /
// West Beach. Driftwood Shores: GNIS 48.19232, -122.47321 (east Camano, Port Susan).
const PROXY = {
  westbeach: { pred: "9447951", predName: "Sunset Beach", ref: "9444900", residual: "9444900",
    off: { typ: "R", htR: 0.87, ltR: 0.95, htMin: -27, ltMin: -16 }, lat: 48.3108, lon: -122.7495 },
  driftwood: { pred: "9448094", predName: "Kayak Point", ref: "9447130", residual: "9444900",
    off: { typ: "R", htR: 0.99, ltR: 0.99, htMin: 0, ltMin: -2 }, lat: 48.19232, lon: -122.47321 },
  // Everett (12-29, Benjamin t4574u): NOAA Everett 9447659 is a harmonic (typ R) prediction station with its own official
  // 6-min predictions but no live gauge (removed 1996). Official curve = Everett's own 6-min predictions (own: true skips
  // the subordinate warp). Observed line = that prediction + Port Townsend 9444900 residual, as for Driftwood / West Beach.
  // Everett (01-01-2027, Benjamin t4668u): observed line, Conditional and verification now use the Seattle 9447130 residual
  // (NOAA's control station for Everett). West Beach and Driftwood Shores keep the Port Townsend residual.
  everett: { pred: "9447659", predName: "Everett", ref: "9447659", residual: "9447130", own: true,
    off: { typ: "R", htR: 1, ltR: 1, htMin: 0, ltMin: 0 }, lat: 47.98, lon: -122.223 },
};
const PROXY_NOTE = "Observed water level comes from the Port Townsend gauge.";
// Per-station observed-source note: Everett borrows the Seattle gauge (01-01-2027); West Beach and Driftwood Shores keep Port Townsend.
const proxyNote = (p) => !p ? null : (p.residual === "9447130" ? "Observed water level comes from the Seattle gauge." : PROXY_NOTE);
const residualName = (p) => (p && p.residual === "9447130") ? "Seattle (9447130)" : "Port Townsend (9444900)";
// Ebey Slough (Snohomish River), 01-01-2027 Benjamin t4668u: Snohomish County gauge "Ebey Slough Above HWY 2" (site 16, NWS EBYW1).
// River gauge in ft NAVD88, no NOAA tide predictions. Chart: observed water level (NWS Northwest River Forecast Center feed of the
// county gauge, gauge datum + 3.67 ft = NAVD88, checked against the county NAVD88 readings) and, as a reference only, the NOAA
// Everett 9447659 predicted tide converted to NAVD88 (ft NAVD88 = ft MLLW - 2.03). No Conditional or verification (a tide-residual
// forecast is not meaningful for a river gauge), and no flood lines (NWS has no flood stages for EBYW1).
// 01-01-2027 (Benjamin "Why isn't conditional tide predictor on ebey?"): Ebey now has a Conditional Prediction and verification,
// built from an Ebey prediction fitted to the county gauge (see EBEY_FIT) plus the Seattle residual Everett uses.
const RIVER = { ebey: { lid: "EBYW1", predSid: "9447659", navd88FromMLLW: -2.03 } };
const EBEY_NOTE = "Observed: Snohomish County Ebey Slough Above HWY 2 gauge (NWS EBYW1), ft NAVD88. Blue dashed: Everett predicted tide converted to NAVD88, for reference only. Conditional Prediction: an estimate fitted to the county gauge from the Everett tide, plus the Seattle water level departure used for Everett.";
const stLabel = (k) => ALIAS[k] ? `Cherry Point ${ALIAS[k]}` : (RIVER[k] ? RIVER[k].lid : (PROXY[k] ? PROXY[k].pred : k));
// 9440581 is NOAA's official "Cape Disappointment" harmonic / PORTS gauge (CPTW1): live water levels and
// official predictions. It has no air-pressure sensor; observed pressure is borrowed from Toke Point,
// then Westport (same fallback as Astoria). SST uses a per-station Coral Reef Watch or MUR pixel (see sst.json). No official
// NWS flood stages (mdapi and the inundation dashboard have only an "action" value, not drawn).
// Official NWS coastal flood levels, ft MLLW, triple-checked 2026-11-14 by tools/fast/tide_archive/flood_verify.py:
// S1 CO-OPS mdapi nws_* (with datums.json), S2 Tides & Currents inundation dashboard file, S3 NWS NWPS gauge where one exists.
// A level is drawn only when the live mdapi value still matches this table within 0.05 ft. NOS derived thresholds are not drawn.
const FLOOD_VERIFIED = "2026-11-14";
const FLOOD = {"9439040": {"minor": 12.01, "moderate": 14.51}, "9440910": {"minor": 11.02, "moderate": 14.52}, "9441102": {"minor": 10.94, "moderate": 11.39, "major": 11.84}, "9442396": {"minor": 11.11}, "9443090": {"minor": 10.58}, "9444090": {"minor": 9.17}, "9444900": {"minor": 11.37, "moderate": 11.82}, "9446484": {"minor": 14.07, "moderate": 14.77, "major": 15.17}, "9447130": {"minor": 13.46, "moderate": 14.36, "major": 14.76}, "9449424": {"minor": 11.0, "moderate": 12.0, "major": 13.0}, "9449880": {"minor": 9.51, "moderate": 10.01, "major": 10.51}};
const FCOL = { minor: "#ff7a45", moderate: "#e6194b", major: "#c74bff" };
const FLV = [["minor", "Minor"], ["moderate", "Moderate"], ["major", "Major"]];
const DAYS = [3, 5, 7, 9, 14, 17, 21, 30];
const LEADS = [0, 12, 24, 48], SDAYS = [3, 7];
// Conditional archive: 6-hourly snapshots per station written by tools/fast/tide_archive/tide_archive.py (GitHub Actions) to the
// orphan branch "tide-archive" of the public repo; raw.githubusercontent.com serves it with CORS *. Not R2.
const ARCH = window.TIDE_ARCH || "https://raw.githubusercontent.com/wawxchasermodels/wx-models/tide-archive/v1/";
// 11-17 (Benjamin t3208u "quick load like the other R2 maps"): every station's default chart (Days 9 from 2 days ago, Verify 24-30 h,
// Stats 7 days) is built on a schedule by tools/fast/tide_archive/tide_r2_build.py, which runs THIS file headless in Chromium (same load(), same
// numbers) and stores one JSON per station in R2 (bucket wx-models-data, read through /d/ like the map data). The page draws that file
// at once. Live NOAA / S3 / archive requests run only as a fallback (file missing, wrong calculation version, another view) or a
// background top-up of the latest observed hours if the file is older than R2_FRESH; full live calculation only if the file is missing or older than R2_STALE. Never before the first paint.
const TIDE_R2 = window.TIDE_R2 || "/d/tide/v1/";
const R2_FRESH = 15 * 60000, R2_STALE = 3 * 3600000, R2_MS = 4000, R2_SCHEMA = 1;
const CALC_VER = "20261116sstfc1";   // bump whenever the Conditional / verification calculation changes (files from another version are ignored)
const HEADLESS = !!window.TIDE_HEADLESS;
let ARCH_UPDATED = null;   // index.json "updated" seen by the last archive() call (written into the R2 file)
const COL = { pred: "#5aa9ff", obs: "#ff5d5d", cond: "#ffb02e", ver: "rgba(255,222,160,0.85)", now: "#f4f2ee", flood: "#ff7a45", floodMod: "#e6194b", floodMaj: "#c74bff", grid: "#2c3039", axis: "#a7abb3", text: "#f4f2ee", bg: "#15171c" };
const H6 = 6 * 60000, HR = 3600000, DAY = 86400000;
const TAU_BIAS = 12 * HR, TAU_RELAX = 24 * HR, SLOW_DAYS = 30;
const Q = new URLSearchParams(location.search), STUDIO = !!Q.get("studio");
const $ = (id) => document.getElementById(id);
const T = { st: Q.get("st") || localStorage.getItem("tide:st") || "9441102", from: Q.get("from") || "", days: +(Q.get("days") || 9),
  vl: +(Q.get("vl") ?? 24), sd: +(Q.get("sd") || 7), flood: true, wind: false };
if (!LEADS.includes(T.vl)) T.vl = 24;
if (!SDAYS.includes(T.sd)) T.sd = 7;
if (!STATIONS.some((s) => s[0] === T.st)) T.st = "9441102";
if (!DAYS.includes(T.days)) T.days = 9;
{ const qf = Q.get("flood");
  if (qf === "0" || qf === "off") T.flood = false;
  else if (qf === "1" || qf === "on") T.flood = true;
  else { try { if (localStorage.getItem("tide:flood") === "0") T.flood = false; } catch (e) { /* private */ } } }
{ const qw = Q.get("wind");
  if (qw === "1" || qw === "on") T.wind = true;
  else if (qw === "0" || qw === "off") T.wind = false;
  else { try { if (localStorage.getItem("tide:wind") === "1") T.wind = true; } catch (e) { /* private */ } } }
let D = null, seq = 0;
window.__tideDrawn = 0;

// Phone-page only view (pinch zoom / pan). Desktop and Studio stay at 1x and are not touched.
const ZMAX = 8;
const zoom = { z: 1, t0: 0, t1: 0, v0: 0, v1: 0, baseT0: 0, baseT1: 0, baseV0: 0, baseV1: 0 };
function zoomReset() { zoom.z = 1; zoom.t0 = zoom.t1 = zoom.v0 = zoom.v1 = 0; }
function zoomActive() { return !STUDIO && zoom.z > 1.001; }
function clampNum(v, a, b) { return Math.max(a, Math.min(b, v)); }
function setZoomAround(z, tA, vA, xFrac, yFrac) {
  const bT0 = zoom.baseT0, bT1 = zoom.baseT1, bV0 = zoom.baseV0, bV1 = zoom.baseV1;
  if (!(bT1 > bT0) || !(bV1 > bV0)) return;
  z = clampNum(z, 1, ZMAX);
  if (z <= 1.001) { zoomReset(); return; }
  xFrac = clampNum(xFrac, 0, 1); yFrac = clampNum(yFrac, 0, 1);
  const tSpan = (bT1 - bT0) / z, vSpan = (bV1 - bV0) / z;
  let t0 = tA - xFrac * tSpan, t1 = t0 + tSpan;
  let v0 = vA - yFrac * vSpan, v1 = v0 + vSpan;
  if (t0 < bT0) { t0 = bT0; t1 = t0 + tSpan; }
  if (t1 > bT1) { t1 = bT1; t0 = t1 - tSpan; }
  if (v0 < bV0) { v0 = bV0; v1 = v0 + vSpan; }
  if (v1 > bV1) { v1 = bV1; v0 = v1 - vSpan; }
  zoom.z = z; zoom.t0 = t0; zoom.t1 = t1; zoom.v0 = v0; zoom.v1 = v1;
}
function panZoomBy(dT, dV) {
  if (!zoomActive()) return;
  zoom.t0 += dT; zoom.t1 += dT; zoom.v0 += dV; zoom.v1 += dV;
  const bT0 = zoom.baseT0, bT1 = zoom.baseT1, bV0 = zoom.baseV0, bV1 = zoom.baseV1;
  const tSpan = zoom.t1 - zoom.t0, vSpan = zoom.v1 - zoom.v0;
  if (zoom.t0 < bT0) { zoom.t0 = bT0; zoom.t1 = bT0 + tSpan; }
  if (zoom.t1 > bT1) { zoom.t1 = bT1; zoom.t0 = bT1 - tSpan; }
  if (zoom.v0 < bV0) { zoom.v0 = bV0; zoom.v1 = bV0 + vSpan; }
  if (zoom.v1 > bV1) { zoom.v1 = bV1; zoom.v0 = bV1 - vSpan; }
}
function fitZoom(baseT0, baseT1, baseV0, baseV1) {
  zoom.baseT0 = baseT0; zoom.baseT1 = baseT1; zoom.baseV0 = baseV0; zoom.baseV1 = baseV1;
  if (zoom.z <= 1.001) { zoomReset(); return; }
  // Keep z and the current window, clamped to the (possibly new) 1x bounds.
  setZoomAround(zoom.z, (zoom.t0 + zoom.t1) / 2, (zoom.v0 + zoom.v1) / 2, 0.5, 0.5);
}
function syncZoomChrome() {
  const cv = $("tc"), btn = $("zoomreset");
  if (cv) cv.style.touchAction = zoomActive() ? "none" : "pan-y";
  if (btn) {
    const phone = !STUDIO && cv && cv.clientHeight > cv.clientWidth * 1.2;
    btn.hidden = !(phone && zoomActive());
  }
}

// ---- time helpers (Pacific) ----
const fmtParts = new Intl.DateTimeFormat("en-US", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
function tzOff(ms) { const p = {}; for (const x of fmtParts.formatToParts(new Date(ms))) p[x.type] = x.value;
  return (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000) / 60000; }
function localMidnight(y, m, d) { let t = Date.UTC(y, m - 1, d, 8); t = Date.UTC(y, m - 1, d) - tzOff(t) * 60000; return Date.UTC(y, m - 1, d) - tzOff(t) * 60000; }
function ymdLocal(ms) { const p = {}; for (const x of fmtParts.formatToParts(new Date(ms))) p[x.type] = x.value; return `${p.year}-${p.month}-${p.day}`; }
const fDay = new Intl.DateTimeFormat("en-US", { timeZone: TZ, weekday: "short", month: "short", day: "numeric" });
const fMd = new Intl.DateTimeFormat("en-US", { timeZone: TZ, month: "short", day: "numeric" });
const fTime = new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" });
const fZone = new Intl.DateTimeFormat("en-US", { timeZone: TZ, timeZoneName: "short" });
const zoneName = (ms) => (fZone.formatToParts(new Date(ms)).find((x) => x.type === "timeZoneName") || {}).value || "PT";
const gmt = (ms) => { const d = new Date(ms), z = (n) => String(n).padStart(2, "0"); return `${d.getUTCFullYear()}${z(d.getUTCMonth() + 1)}${z(d.getUTCDate())} ${z(d.getUTCHours())}:${z(d.getUTCMinutes())}`; };
const parseT = (s) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10), +s.slice(11, 13), +s.slice(14, 16));

function range() {
  const now = Date.now();
  let start;
  if (/^\d{4}-\d{2}-\d{2}$/.test(T.from)) { const [y, m, d] = T.from.split("-").map(Number); start = localMidnight(y, m, d); }
  else { const [y, m, d] = ymdLocal(now - 2 * DAY).split("-").map(Number); start = localMidnight(y, m, d); }
  const [y2, m2, d2] = ymdLocal(start + T.days * DAY + 12 * HR).split("-").map(Number);
  return { start, end: localMidnight(y2, m2, d2), now };
}

// ---- data ----
// 11-16 (Benjamin 7:18 PM): every network request gives up after FETCH_MS, so a hung NOAA/S3/archive request ends in the
// usual "Could not load tides" (required data) or the normal fallback (optional data) instead of an endless spinner.
const FETCH_MS = 18000;
// 11-17 speed (Benjamin t3206u): optional extras that never hold up the chart (STOFS file probes, GFS for Wind surge, the
// verification archive) give up sooner.
const EXTRA_MS = 8000;
function tfetch(u, opt, ms) {
  const ac = typeof AbortController === "function" ? new AbortController() : null;
  const tm = ac ? setTimeout(() => ac.abort(), ms || FETCH_MS) : null;   // left armed until the body is read; abort after completion is a no-op
  return fetch(u, Object.assign({}, opt || {}, ac ? { signal: ac.signal } : {})).catch((e) => { if (tm) clearTimeout(tm); throw (e && e.name === "AbortError") ? new Error("request timed out") : e; });
}
async function getJSON(u, ms) { const r = await tfetch(u, { cache: "no-store" }, ms); if (!r.ok) throw new Error(`HTTP ${r.status}`); try { return await r.json(); } catch (e) { throw (e && e.name === "AbortError") ? new Error("request timed out") : e; } }
async function coops(product, st, b, e, extra) {
  // 11-17 speed: the 30-day chunks are requested at once (they used to wait for each other); same URLs, same merge.
  const urls = [];
  for (let t = b; t < e; t += 30 * DAY) urls.push(`${API}?product=${product}&application=wx_models_tides&station=${st}&begin_date=${encodeURIComponent(gmt(t))}&end_date=${encodeURIComponent(gmt(Math.min(e, t + 30 * DAY)))}&time_zone=gmt&units=english&format=json${extra || ""}`);
  const js = await Promise.all(urls.map((u) => getJSON(u)));
  const out = [];
  for (const j of js) { const a = j.predictions || j.data || [];
    for (const p of a) { const v = parseFloat(p.v); if (isFinite(v)) out.push([parseT(p.t), v]); } }
  out.sort((a, b) => a[0] - b[0]); const o2 = []; for (const p of out) if (!o2.length || p[0] > o2[o2.length - 1][0]) o2.push(p); return o2;
}
async function meta(st) {
  try {
    const [m, dj] = await Promise.all([getJSON(`${MD}${st}.json?expand=floodlevels`), getJSON(`${MD}${st}/datums.json`)]);
    const s = m.stations[0], fl = s.floodlevels || {}, mllw = ((dj.datums || []).find((x) => x.name === "MLLW") || {}).value;
    // t3044u: minor, moderate and major = the official NWS levels, drawn only where the live mdapi value matches the triple-checked table
    const floods = [], floodSkip = [], ok = FLOOD[st] || {};
    if (mllw != null) for (const [k, lab] of FLV) { const nws = fl[`nws_${k}`];
      if (nws == null) { if (ok[k] != null) floodSkip.push({ k, why: "missing in mdapi" }); continue; }
      const v = Math.round((nws - mllw) * 100) / 100;
      if (ok[k] != null && Math.abs(v - ok[k]) <= 0.05) floods.push({ k, lab, v, src: "NWS" }); else floodSkip.push({ k, v, table: ok[k] ?? null, why: ok[k] == null ? "not verified" : "differs from verified table" }); }
    const flood = floods.find((f) => f.k === "minor") || null;
    return { shef: s.shefcode || "", flood, floods, floodSkip };
  } catch (e) { return { shef: "", flood: null, floods: [], floodSkip: [] }; }
}
function stofsKey(t) {
  const d = new Date(t), z = (n) => String(n).padStart(2, "0");
  return `stofs_2d_glo.${d.getUTCFullYear()}${z(d.getUTCMonth() + 1)}${z(d.getUTCDate())}/stofs_2d_glo.t${z(d.getUTCHours())}z.points.swl.shef`;
}
function stofsCyc(t) { return t ? { t, url: S3 + stofsKey(t) } : null; }
const STOFS_HAS = new Map();   // 11-17 speed: cycle -> true (file exists, kept) or miss time (re-checked after 5 min)
async function stofsHas(t) {
  const m = STOFS_HAS.get(t); if (m === true || (m && Date.now() - m < 5 * 60000)) return m === true;
  try { const r = await tfetch(`${S3}?list-type=2&prefix=${encodeURIComponent(stofsKey(t))}`, null, EXTRA_MS); const ok = /<KeyCount>[1-9]/.test(await r.text()); STOFS_HAS.set(t, ok ? true : Date.now()); return ok; }
  catch (e) { return false; }
}
async function stofsCycle(now) {
  const cands = []; for (let k = 0; k < 10; k++) { const t = Math.floor(now / (6 * HR)) * 6 * HR - k * 6 * HR; cands.push(t); }
  const hits = await Promise.all(cands.map(async (t) => (await stofsHas(t)) ? t : 0));
  const t = hits.find((h) => h); return stofsCyc(t);
}
let shefCache = { url: "", txt: "" };
async function stofsSeries(shef, cyc) {
  if (!shef || !cyc) return null;
  if (shefCache.url !== cyc.url) { const r = await tfetch(cyc.url); if (!r.ok) return null; shefCache = { url: cyc.url, txt: await r.text() }; }
  const L = shefCache.txt.split("\n"); let i = L.findIndex((l) => l.startsWith(`.E ${shef} `)); if (i < 0) return null;
  const h = L[i], m = h.match(/(\d{8}) Z DH(\d{2})(\d{2}).*?DIN(\d+)\/(.*)$/); if (!m) return null;
  const t0 = Date.UTC(+m[1].slice(0, 4), +m[1].slice(4, 6) - 1, +m[1].slice(6, 8), +m[2], +m[3]), step = +m[4] * 60000;
  const vals = m[5].split("/").map((s) => s.trim()).filter(Boolean);
  for (i++; i < L.length && /^\.E\d+\s/.test(L[i]); i++) vals.push(...L[i].replace(/^\.E\d+\s+/, "").split("/").map((s) => s.trim()).filter(Boolean));
  const out = []; vals.forEach((v, k) => { const x = parseFloat(v); if (isFinite(x) && x > -90) out.push([t0 + k * step, x]); });
  return out.length ? { t0, step, pts: out } : null;
}
async function pressure(st) {
  try { const j = await getJSON(`${API}?product=air_pressure&application=wx_models_tides&station=${st}&range=3&time_zone=gmt&units=metric&format=json`);
    const a = (j.data || []).filter((p) => isFinite(parseFloat(p.v))); if (!a.length) return null; const p = a[a.length - 1]; return { t: parseT(p.t), hpa: parseFloat(p.v) };
  } catch (e) { return null; }
}

// ---- Conditional v2: IB, SST, wind (must stay algebraically identical to cond_v2.py / test_tide_wind_ib.py) ----
const P0 = 1013.25, FT_PER_M = 3.28084, FT_PER_CM = FT_PER_M / 100;
const ibFt = (hpa) => (hpa == null || !isFinite(hpa) ? null : (P0 - hpa) * FT_PER_CM);
const fadeAt = (dt, tau) => Math.exp(-Math.max(0, dt) / (tau || TAU_BIAS));
const dIB = (ibA, ibG) => (ibA == null || ibG == null ? 0 : ibA - ibG);
const c1Resid = (rsT, rNow, rsNow, dt) => rsT + (rNow - rsNow) * fadeAt(dt);
const windOnly = (rsT, anom, pStofs) => { const ib = ibFt(pStofs); if (rsT == null || anom == null || ib == null || !isFinite(rsT) || !isFinite(anom)) return null; return rsT - anom - ib; };
const windComp = (wT, w0, dt) => (wT == null ? 0 : wT - (w0 || 0) * fadeAt(dt));
function rhoUnesco(T, S) {
  const a0 = 999.842594, a1 = 6.793952e-2, a2 = -9.095290e-3, a3 = 1.001685e-4, a4 = -1.120083e-6, a5 = 6.536332e-9;
  const b0 = 8.24493e-1, b1 = -4.0899e-3, b2 = 7.6438e-5, b3 = -8.2467e-7, b4 = 5.3875e-9;
  const c0 = -5.72466e-3, c1 = 1.0227e-4, c2 = -1.6546e-6, d0 = 4.8314e-4;
  const smow = a0 + T * (a1 + T * (a2 + T * (a3 + T * (a4 + T * a5))));
  return smow + S * (b0 + T * (b1 + T * (b2 + T * (b3 + T * b4)))) + Math.pow(S, 1.5) * (c0 + T * (c1 + T * c2)) + d0 * S * S;
}
function alphaThermal(T, S) { const dT = 0.05, r1 = rhoUnesco(T - dT, S), r2 = rhoUnesco(T + dT, S); return -(r2 - r1) / (2 * dT) / ((r1 + r2) / 2); }
function Wft(dT, T, S, He) { if (dT == null || T == null || !He) return 0; return alphaThermal(T, S) * dT * He * FT_PER_M; }
const COORDS = {"9439040":[46.207306,-123.7683],"9440581":[46.28103,-124.04628],"9440910":[46.7075,-123.96694],"9441102":[46.90431,-124.10508],"9442396":[47.912838,-124.63574],"9443090":[48.370724,-124.601585],"9444090":[48.125,-123.44],"9444900":[48.11122,-122.759674],"9449880":[48.545277,-123.0125],"9449424":[48.862717,-122.75858],"9447130":[47.60264,-122.3393],"9446484":[47.2667,-122.4133],"westbeach":[48.3108,-122.7495],"driftwood":[48.19232,-122.47321],"everett":[47.98,-122.223]};
const SALT = {"9439040":25,"9440581":32.2,"9440910":32.2,"9441102":32.2,"9442396":32.2,"9443090":32.2,"9444090":31,"9444900":31,"9449880":31,"9449424":31,"9447130":30,"9446484":30,"westbeach":31,"driftwood":30,"everett":30};
const SST_MAP = {}; // each station uses its own Coral Reef Watch or MUR pixel in sst.json; Birch Bay uses ALIAS -> Cherry Point
const SST_OWN = {9441102:1,9442396:1,9443090:1,9444090:1,9444900:1,9446484:1};
// Pressure neighbors (nearest first, from COORDS). Any gauge with no NOAA air pressure for the window uses the plain
// hourly average of the first P_NEIGHBORS_N neighbors that do have it (observed/past hours). Forecast hours always use
// the per-station AIFS ENS mean (forecastPressure). Keep identical to P_NEIGHBORS in tools/fast/tide_archive/tide_archive.py.
const P_NEIGHBORS = {"9439040":["9440581","9440910","9441102","9442396"],"9440581":["9439040","9440910","9441102","9442396"],"9440910":["9441102","9440581","9439040","9442396"],"9441102":["9440910","9440581","9439040","9442396"],"9442396":["9443090","9444090","9441102","9440910"],"9443090":["9442396","9444090","9449880","9444900"],"9444090":["9444900","9449880","9443090","9449424"],"9444900":["9444090","9449880","9447130","9449424"],"9449880":["9449424","9444900","9444090","9447130"],"9449424":["9449880","9444900","9444090","9447130"],"9447130":["9446484","9444900","9444090","9449880"],"9446484":["9447130","9444900","9444090","9449880"],"westbeach":["9444900","9449880","9444090","9449424"],"driftwood":["9444900","9449880","9447130","9444090"],"everett":["9447130","9444900","9449880","9444090"]};
const P_NEIGHBORS_N = 2;
function avgPressure(series) {   // plain mean per hour over the series that have that hour
  const m = new Map(); for (const pts of series) for (const [t, v] of pts) { const a = m.get(t) || [0, 0]; a[0] += v; a[1]++; m.set(t, a); }
  return [...m.entries()].sort((x, y) => x[0] - y[0]).map(([t, a]) => [t, a[0] / a[1]]);
}
const H_EFF = {"9439040":0,"9440581":0,"9440910":0,"9441102":0,"9442396":0,"9443090":0,"9444090":0,"9444900":0,"9449880":0,"9449424":0,"9447130":0,"9446484":0,"westbeach":0,"driftwood":0,"everett":0};   // filled from backtest (m); 0 means no SST height until calibrated
let AUX = null, AUX_P = null;
function loadAux() {   // 11-17 speed: one shared request set per page (was downloaded twice per load), files in parallel
  if (AUX) return Promise.resolve(AUX);
  if (!AUX_P) AUX_P = loadAux1().catch((e) => { AUX_P = null; throw e; });
  return AUX_P;
}
async function loadAux1() {
  const pIdx = loadArchIndex(), pLocalA = fetchJsonOk("aifs_ens_msl.json"), pArchA = pIdx.then((idx) => { const u = archSidecarUrl(idx, "aifs_ens_msl.json"); return u ? fetchJsonOk(u) : null; });
  const localAux = await fetchJsonOk("tide_aux.json");
  if (localAux && localAux.H_eff_m) for (const k of Object.keys(localAux.H_eff_m)) H_EFF[k] = localAux.H_eff_m[k];
  const localA = await pLocalA;
  const archA = await pArchA;
  const fromAux = localAux && (localAux.aifs || (localAux.steps && localAux.init ? localAux : null));
  const aifs = pickFresher(pickFresher(localA, fromAux), archA);
  AUX = aifs || localAux || {};
  if (localAux && localAux.H_eff_m) AUX.H_eff_m = localAux.H_eff_m;
  return AUX;
}
let ANOM = null, ANOM_P = null;
function loadAnom() {
  if (ANOM) return Promise.resolve(ANOM);
  if (!ANOM_P) ANOM_P = loadAnom1().catch((e) => { ANOM_P = null; throw e; });
  return ANOM_P;
}
async function loadAnom1() {
  const unwrap = (j) => { const rec = (j && j.anom) ? j.anom : j; return rec && rec.stations ? rec : null; };
  const pArch = loadArchIndex().then((idx) => { const u = archSidecarUrl(idx, "stofs_anom.json"); return u ? fetchJsonOk(u) : null; });
  const local = unwrap(await fetchJsonOk("stofs_anom.json")) || unwrap(await fetchJsonOk("tide_aux.json"));
  const arch = unwrap(await pArch);
  ANOM = pickFresher(local, arch) || { stations: {} };
  return ANOM;
}
function cycleMs(rec) {
  if (!rec) return null;
  if (rec.init) {
    const raw = String(rec.init);
    const s = raw.indexOf("T") >= 0 ? (raw.length === 16 ? raw + ":00" : raw).replace("Z", "") : (raw.slice(0, 4) + "-" + raw.slice(4, 6) + "-" + raw.slice(6, 8) + "T" + raw.slice(8, 10) + ":00");
    const t = parseT(s);
    return isFinite(t) ? t : null;
  }
  if (rec.cycle && String(rec.cycle).length >= 10) {
    const c = String(rec.cycle);
    return Date.UTC(+c.slice(0, 4), +c.slice(4, 6) - 1, +c.slice(6, 8), +c.slice(8, 10));
  }
  return null;
}
const JSON_MEMO = new Map(), JSON_TTL = 5 * 60000;   // 11-17 speed: a station switch reuses a sidecar fetched < 5 min ago (refresh is every 10)
function fetchJsonOk(u) {
  const m = JSON_MEMO.get(u); if (m && Date.now() - m.t < JSON_TTL) return m.p;
  const p = fetchJsonOk1(u); JSON_MEMO.set(u, { t: Date.now(), p }); return p;
}
async function fetchJsonOk1(u) {
  // A missing archive or sidecar file must not throw: keep the copy shipped with the site, or the 0 / persist fallbacks.
  try { const r = await tfetch(u, { cache: "no-store" }); if (r.ok) return await r.json(); } catch (e) { /* 404 / CORS / offline is fine */ }
  return null;
}
function recFreshness(rec) {
  if (!rec) return -1;
  let last = -1;
  const bump = (t) => { if (isFinite(t) && t > last) last = t; };
  const c = cycleMs(rec);
  if (c != null) bump(c);
  if (rec.refreshed_at) bump(Date.parse(rec.refreshed_at));
  if (rec.generated_at) bump(Date.parse(rec.generated_at));
  if (rec.last_day) bump(Date.parse(rec.last_day + "T00:00:00Z"));
  if (rec.stations) {
    for (const row of Object.values(rec.stations)) {
      if (row && row.last_day) bump(Date.parse(row.last_day + "T00:00:00Z"));
    }
  }
  return last;
}
function pickFresher(a, b) {
  if (!a) return b || null;
  if (!b) return a;
  const rank = (rec) => (rec && rec.sst_method === "insitu-primary-1991-2020" ? 2 : 1);
  if (rank(a) !== rank(b)) return rank(a) > rank(b) ? a : b;
  return recFreshness(b) > recFreshness(a) ? b : a;
}
let ARCH_IDX_P = null;
async function loadArchIndex() {
  if (!ARCH_IDX_P) ARCH_IDX_P = (async () => (await fetchJsonOk(ARCH + "index.json")) || { months: {}, sidecars: {} })();
  return ARCH_IDX_P;
}
function archSidecarUrl(idx, name) {
  const s = (idx && idx.sidecars) || {};
  if (s[name] === true || s[name.replace(/\.json$/, "")] === true) return ARCH + name;
  return null;  // do not GET a file the index does not list — a 404 would show in the console
}
function anomAt(st, t, cycT) {
  const rec = ANOM;
  if (!rec || !rec.stations || !rec.stations[st] || cycT == null) return null;
  const init = cycleMs(rec);
  if (init != null && Math.abs(init - cycT) > HR) return null;   // sidecar is for a different STOFS cycle
  const hourly = rec.stations[st].hourly || rec.stations[st];
  if (!hourly) return null;
  const h = (t - (init != null ? init : cycT)) / HR;
  const h0 = Math.floor(h), h1 = h0 + 1;
  const a = hourly[h0] != null ? +hourly[h0] : (hourly[String(h0)] != null ? +hourly[String(h0)] : null);
  const b = hourly[h1] != null ? +hourly[h1] : (hourly[String(h1)] != null ? +hourly[String(h1)] : null);
  if (a == null && b == null) return null;
  if (a == null) return b;
  if (b == null || h1 === h0) return a;
  return a + (b - a) * (h - h0);
}
async function coopsMetricPressure(st, b, e) {
  const out = [];
  try {
    const j = await getJSON(`${API}?product=air_pressure&application=wx_models_tides&station=${st}&begin_date=${encodeURIComponent(gmt(b))}&end_date=${encodeURIComponent(gmt(e))}&time_zone=gmt&units=metric&interval=h&format=json`);
    for (const p of (j.data || [])) { const v = parseFloat(p.v); if (isFinite(v)) out.push([parseT(p.t), v]); }
  } catch (e) { /* none */ }
  return out;
}
// 11-16 speed: a gauge known to have no barometer (remembered 24 h) skips its own request; neighbors are fetched in parallel.
const NOBARO_KEY = "tide:nobaro:";
function noBaro(st) { try { const t = +localStorage.getItem(NOBARO_KEY + st); return t && Date.now() - t < DAY; } catch (e) { return false; } }
function setNoBaro(st, on) { try { if (on) localStorage.setItem(NOBARO_KEY + st, String(Date.now())); else localStorage.removeItem(NOBARO_KEY + st); } catch (e) { /* private mode */ } }
async function obsPressureSeries(st, b, e, opt) {
  const nbs = P_NEIGHBORS[st] || [];
  const nbP = () => Promise.all(nbs.map((fb) => coopsMetricPressure(fb, b, e)));
  const neighbors = (all) => {
    const got = []; for (let k = 0; k < nbs.length && got.length < P_NEIGHBORS_N; k++) if (all[k].length) got.push([nbs[k], all[k]]);
    if (!got.length) return { pts: [], src: null, sid: st, sids: [] };
    const sids = got.map((g) => g[0]);
    return { pts: avgPressure(got.map((g) => g[1])), src: "coops-avg:" + sids.join("+"), sid: sids[0], sids };
  };
  if (opt && opt.neighborsOnly) return neighbors(await nbP());
  if (noBaro(st)) {   // own request runs alongside, only to notice a barometer coming back
    const [own, all] = await Promise.all([coopsMetricPressure(st, b, e), nbP()]);
    if (own.length) { setNoBaro(st, false); return { pts: own, src: "coops:" + st, sid: st, sids: [st] }; }
    return neighbors(all);
  }
  const pts = await coopsMetricPressure(st, b, e);
  if (pts.length) return { pts, src: "coops:" + st, sid: st, sids: [st] };
  setNoBaro(st, true);
  return neighbors(await nbP());
}
async function openMeteoPressure(lat, lon, model, pastDays, ms) {
  const u = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&hourly=pressure_msl&models=${encodeURIComponent(model)}&forecast_days=16&past_days=${pastDays || 1}&timezone=UTC`;
  const j = await getJSON(u, ms);
  const t = (j.hourly && j.hourly.time) || [], p = (j.hourly && j.hourly.pressure_msl) || [];
  const pts = [];
  for (let i = 0; i < t.length; i++) if (p[i] != null && isFinite(p[i])) pts.push([parseT(t[i].length === 16 ? t[i] + ":00" : t[i]), p[i]]);
  return { pts, model, n: pts.length };
}
function hourlyFromSix(initMs, stepHpa) {
  const hs = Object.keys(stepHpa).map(Number).sort((a, b) => a - b);
  if (!hs.length) return [];
  const out = [], last = hs[hs.length - 1];
  for (let h = hs[0]; h <= last; h++) {
    const t = initMs + h * HR;
    if (stepHpa[h] != null) { out.push([t, stepHpa[h]]); continue; }
    let a = hs[0], b = last;
    for (const x of hs) { if (x <= h) a = x; if (x >= h) { b = x; break; } }
    const va = stepHpa[a], vb = stepHpa[b];
    out.push([t, b === a ? va : va + (vb - va) * (h - a) / (b - a)]);
  }
  return out;
}
async function forecastPressure(st) {
  const aux = await loadAux();
  const rec = aux && (aux.aifs || aux);
  if (rec && rec.steps && rec.init) {
    const raw = rec.init;
    const init = (raw.indexOf("T") >= 0)
      ? parseT((raw.length === 16 ? raw + ":00" : raw).replace("Z", ""))
      : parseT(raw.slice(0, 4) + "-" + raw.slice(4, 6) + "-" + raw.slice(6, 8) + "T" + raw.slice(8, 10) + ":00");
    const steps = {};
    const srcs = new Set();
    for (const [h, row] of Object.entries(rec.steps)) {
      const v = (row.msl_hpa && row.msl_hpa[st] != null) ? row.msl_hpa[st] : null;
      if (v != null) steps[+h] = v;
      if (row.source) srcs.add(row.source);
    }
    // Only label the run as a fallback if no step is the 51-member ENS mean.
    let src = rec.source || "aifs-ens-mean";
    if (srcs.size && !srcs.has("aifs-ens-mean")) src = [...srcs][0];
    else src = "aifs-ens-mean";
    const pts = hourlyFromSix(init, steps);
    if (pts.length) return { pts, src, run: rec.cycle || rec.init, note: rec.note || null, latency: rec.meta || null };
  }
  const [lat, lon] = COORDS[st] || [46.9, -124.1];
  for (const model of ["ecmwf_aifs025", "ecmwf_ifs025"]) {
    try {
      const r = await openMeteoPressure(lat, lon, model, 1);
      if (r.n) return { pts: r.pts, src: "open-meteo:" + model, run: null, note: model === "ecmwf_ifs025" ? "AIFS ENS extract unavailable; fell back to IFS via Open-Meteo" : "AIFS single via Open-Meteo (ENS extract unavailable)", latency: null };
    } catch (e) { /* next */ }
  }
  return { pts: [], src: null, run: null, note: "no forecast pressure", latency: null };
}
async function gfsPressure(st) {
  const [lat, lon] = COORDS[st] || [46.9, -124.1];
  try { const r = await openMeteoPressure(lat, lon, "gfs_seamless", 2, EXTRA_MS); if (r.n) return r.pts; } catch (e) { /* none */ }
  try { const r = await openMeteoPressure(lat, lon, "gfs_global", 2, EXTRA_MS); if (r.n) return r.pts; } catch (e) { /* none */ }
  return [];
}
// SST sidecar (sst.json): shipped with the site; a newer copy on the tide-archive branch wins. A 404 there is fine.
const SSTU = window.TIDE_SST || (typeof ARCH !== "undefined" ? ARCH + "sst.json" : "sst.json");
function sstProductLabel(sst) {
  if (!sst) return null;
  if (sst.source_short) return sst.source_short;
  const s = String(sst.src || sst.source || "");
  const g = s.match(/NOAA gauge at [^,)]+/i);
  if (g) return g[0];
  const b = s.match(/NDBC [A-Z0-9]+(?: \([^)]+\))?/i);
  if (b) return b[0];
  if (/coral|crw|reef watch/i.test(s)) return "NOAA Coral Reef Watch";
  if (/mur/i.test(s)) return "NASA MUR";
  if (/geopolar/i.test(s)) return "NOAA Geo-Polar Blended";
  if (/oisst/i.test(s)) return "NOAA OISST";
  return null;
}
function aifsProductLabel(aifs) {
  if (!aifs || (!aifs.src && !aifs.run)) return null;
  if (!aifs.src || aifs.src === "aifs-ens-mean") return "ECMWF AIFS ensemble pressure";
  if (/aifs-single|ecmwf_aifs/i.test(aifs.src)) return "ECMWF AIFS pressure";
  if (/ifs/i.test(aifs.src)) return "ECMWF IFS pressure";
  return "ECMWF AIFS ensemble pressure";
}
function productsLine(wind, sst, aifs, obsP, st) {
  const parts = ["NOAA official tide prediction"];
  const pSid = obsP && obsP.sid, pSids = (obsP && obsP.sids) || (pSid ? [pSid] : []);
  if (pSid && st && pSid !== st) {
    const nm = (id) => ((STATIONS.find((s) => s[0] === id) || [id, id])[1]).replace(/, (WA|OR)$/, "");
    parts.push("NOAA gauge water levels", pSids.length > 1 ? "average " + pSids.map(nm).join(" and ") + " gauge pressure" : nm(pSid) + " gauge pressure");
  } else {
    parts.push("NOAA gauge water levels and pressure");
  }
  const a = aifsProductLabel(aifs);
  if (a) parts.push(a);
  const s = sstProductLabel(sst);
  if (s) parts.push("sea surface temperature (" + s + ")");
  if (s && sst && sst.fc && sst.fc.label) parts.push("sea temperature forecast (" + sst.fc.label + ")");
  if (wind) parts.push("NOAA STOFS wind surge");
  return "Conditional uses: " + parts.join(", ") + ". Experimental, not official.";
}
async function sstTerm(st, now) {
  const sstId = SST_MAP[st] || st;
  const usable = (row) => row && (isFinite(row.W) || isFinite(row.steric_ft) || (isFinite(row.k_ft_per_c) && (isFinite(row.ssta) || isFinite(row.ssta30_c))) || (isFinite(row.adj_ft) && isFinite(row.ssta30_c)));
  const rowOf = (j) => j && (j.stations && j.stations[sstId] || (j.sst && j.sst[sstId]) || (j[sstId] && typeof j[sstId] === "object" ? j[sstId] : null));
  const pAux = loadAux(), pLocal = fetchJsonOk("sst.json");
  const idx = await loadArchIndex();
  const archSst = (SSTU && SSTU !== "sst.json") ? (archSidecarUrl(idx, "sst.json") || null) : null;
  const pArch = archSst ? fetchJsonOk(archSst) : null;
  const localJ = await pLocal;
  const archJ = pArch ? await pArch : null;
  const aux = await pAux;
  const pack = pickFresher(localJ, archJ) || aux;
  const rec = usable(rowOf(pack)) ? rowOf(pack) : (usable(rowOf(aux)) ? rowOf(aux) : null);
  const src = rec ? (pack === archJ ? SSTU : (pack === localJ ? "sst.json" : "tide_aux.json")) : "none";
  if (!rec) return { adj: 0, dT: 0, ssta30: null, ssta: null, k: 0, W: 0, src: "none" };
  const ssta = rec.ssta != null ? +rec.ssta : (rec.ssta30_c != null ? +rec.ssta30_c : 0);
  const k = rec.k_ft_per_c != null ? +rec.k_ft_per_c : 0;
  // Always k x latest daily anomaly vs 1991-2020. Do not trust a sidecar W that may
  // still be k x a multi-day mean (the live archive refresher until it is updated).
  const W = (isFinite(k) && isFinite(ssta)) ? k * ssta : (rec.W != null ? +rec.W : (rec.steric_ft != null ? +rec.steric_ft : 0));
  return {
    adj: rec.adj_ft || 0, dT: rec.d_c, ssta, ssta30: ssta, k, W,
    steric: rec.steric_ft, last_day: rec.last_day, src: rec.source || rec.src || src, url: src,
    blend: rec.blend || null, clim: rec.clim || rec.clim_note || null,
    source_short: rec.source_short || null
  };
}

// Forecast SST sidecar (sst_fc.json, tide-archive job): per station, daily change in the sea temperature
// anomaly vs the latest observed day (model change minus 1991-2020 seasonal change), valid 00 UTC.
// Missing / stale / unknown station -> null -> the SST term stays flat (previous behaviour).
const SSTFC_MAX_AGE = 72 * HR;
async function sstFcTerm(st, now) {
  const sstId = SST_MAP[st] || st;
  const pLocal = fetchJsonOk("sst_fc.json");   // 11-17 speed: requested alongside; still used only when the archive copy is missing
  const idx = await loadArchIndex();
  const u = archSidecarUrl(idx, "sst_fc.json");
  const arch = u ? await fetchJsonOk(u) : null;
  const local = arch ? null : await pLocal;
  const j = arch || local;
  if (!j || !j.stations) return null;
  const gen = Date.parse(j.generated_at || "");
  if (!isFinite(gen) || now - gen > SSTFC_MAX_AGE) return null;
  const row = j.stations[sstId] || (sstId === "birchbay" ? j.stations["9449424"] : null);
  if (!row || !Array.isArray(row.d) || !row.d.length) return null;
  const pts = row.d.map(([day, v]) => [Date.parse(day + "T00:00:00Z"), +v]).filter((p) => isFinite(p[0]) && isFinite(p[1])).sort((a, b) => a[0] - b[0]);
  if (!pts.length) return null;
  return { pts, src: j.source || null, label: j.source_short || null, runs: j.runs || null, end: pts[pts.length - 1][0], url: u || "sst_fc.json" };
}
// Change in the anomaly (deg C) from the newest observation t0 to t: linear in time between daily points, held
// flat before the first and after the last point; 0 at and before t0 (past and observed hours are unchanged).
// Mirrored in tide_archive.py sst_fc_delta().
function sstFcDelta(fc, t0, t) {
  if (!fc || !fc.pts || !fc.pts.length || !(t > t0)) return 0;
  const at = (x) => { const p = fc.pts; if (x <= p[0][0]) return p[0][1]; if (x >= p[p.length - 1][0]) return p[p.length - 1][1];
    for (let i = 1; i < p.length; i++) if (x <= p[i][0]) { const f = (x - p[i - 1][0]) / (p[i][0] - p[i - 1][0]); return p[i - 1][1] + f * (p[i][1] - p[i - 1][1]); } return p[p.length - 1][1]; };
  return at(t) - at(t0);
}

async function archive(st, b, e) {   // snapshots issued in [b, e] (ms); missing months are fine (archive not started yet)
  const months = []; for (let d = new Date(b); d.getTime() <= e + 31 * DAY; d.setUTCMonth(d.getUTCMonth() + 1, 1)) { const m = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`; if (!months.includes(m) && Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) <= e) months.push(m); }
  // No-gauge stations share the archived residual forecasts of their residual gauge (2027-01-01).
  let have = null, calib = null; try { const r = await tfetch(`${ARCH}index.json`, { cache: "no-cache" }, EXTRA_MS); if (r.ok) { const j = await r.json(); if (PROXY[st] && !((j.months || {})[st] || []).length) st = PROXY[st].residual; have = (j.months || {})[st] || []; calib = (j.calib || {})[st] || null; ARCH_UPDATED = j.updated || null; } } catch (err) { have = null; }
  if (!have) return { issues: [], calib: null };
  const got = await Promise.all(months.filter((m) => have.includes(m)).map(async (m) => { try { const r = await tfetch(`${ARCH}${st}/${m}.json`, { cache: "no-cache" }, EXTRA_MS); return r.ok ? (await r.json()).issues || [] : []; } catch (err) { return []; } }));
  return { issues: got.flat().filter((i) => i.t >= b && i.t <= e && Array.isArray(i.r)).sort((x, y) => x.t - y.t), calib };
}
// daily self-calibration (tools/fast/tide_archive/calibrate.py): correction by lead, 0 at lead 0, range values at the range centres
function calAt(leadH, cal) { if (!cal) return 0; const pts = [[0, 0]].concat(cal.centres.map((x, i) => [x, cal.c[i].corr]));
  if (leadH >= pts[pts.length - 1][0]) return pts[pts.length - 1][1]; if (leadH <= 0) return 0;
  for (let i = 1; i < pts.length; i++) if (leadH <= pts[i][0]) return pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * (leadH - pts[i - 1][0]) / (pts[i][0] - pts[i - 1][0]); return 0; }
// What the Conditional line said for each past time t, from the newest snapshot issued at least `lead` hours before t
// (snapshots are 6-hourly, so the lead is lead..lead+6 h; up to lead+12 h if one run was missed).
function verified(pred, issues, lead, t1, tStart, key) {
  const out = []; if (!lead || !issues.length) return out; let k = 0;
  for (const [t, p] of pred) { if (t < tStart || t > t1) continue;
    while (k + 1 < issues.length && issues[k + 1].t <= t - lead * HR) k++;
    const I = issues[k]; if (!I || I.t > t - lead * HR || t - I.t > (lead + 12) * HR) continue;
    const r = (key && I[key]) || I.r, f = (t - I.t) / HR, j = Math.floor(f); if (j + 1 >= r.length) continue;
    out.push([t, p + r[j] + (r[j + 1] - r[j]) * (f - j), I.kind === "archive" ? 1 : 0, I.t, !!(key && I[key])]); }
  return out;
}
function verStats(pred, obs, ver, t0, t1, verRaw) {
  const S = verStats1(pred, obs, ver, t0, t1); if (!S || !verRaw) return S;
  const R = verStats1(pred, obs, verRaw, t0, t1, new Set(ver.map((v) => v[0]))); if (R) { S.raw = R.cond; if (S.peak && R.peak) S.peak.raw = R.peak.cond; } return S; }
function verStats1(pred, obs, ver, t0, t1, only) {   // hourly points in [t0, t1] where observed, official and verified all exist
  const pm = new Map(pred), om = new Map(obs), vm = new Map(ver.filter((v) => !only || only.has(v[0])).map((v) => [v[0], v]));
  let n = 0, nh = 0, aeC = 0, bC = 0, aeO = 0, bO = 0;
  for (let t = Math.ceil(t0 / HR) * HR; t <= t1; t += HR) { const o = om.get(t), p = pm.get(t), v = vm.get(t); if (o == null || p == null || !v) continue;
    n++; if (!v[2]) nh++; aeC += Math.abs(v[1] - o); bC += v[1] - o; aeO += Math.abs(p - o); bO += p - o; }
  if (!n) return null;
  // peak high tide: the highest observed high water in the window (max within +-90 min of each predicted high)
  let pk = null;
  for (const e of extremes(pred, t0, t1)) { if (!e.hi) continue; let oM = null, oT = 0, pM = -1e9, vM = -1e9, vOk = 0, cnt = 0;
    for (const [t, v] of obs) { if (t < e.t - 90 * 60000) continue; if (t > e.t + 90 * 60000) break; cnt++; if (oM == null || v > oM) { oM = v; oT = t; } }
    for (let t = e.t - 90 * 60000; t <= e.t + 90 * 60000; t += H6) { const p = pm.get(t); if (p != null && p > pM) pM = p; const v = vm.get(t); if (v) { vOk++; if (v[1] > vM) vM = v[1]; } }
    if (oM == null || cnt < 20 || vOk < 25) continue;
    if (!pk || oM > pk.obs) pk = { t: oT, obs: oM, cond: vM - oM, off: pM - oM }; }
  return { n, nh, cond: { mae: aeC / n, bias: bC / n }, off: { mae: aeO / n, bias: bO / n }, peak: pk };
}

function interp(pts, t) {   // linear on a sorted [t,v] array, null outside
  if (!pts || !pts.length || t < pts[0][0] || t > pts[pts.length - 1][0]) return null;
  let lo = 0, hi = pts.length - 1; while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (pts[mid][0] <= t) lo = mid; else hi = mid; }
  const a = pts[lo], b = pts[hi]; if (b[0] === a[0]) return a[1]; return a[1] + (b[1] - a[1]) * (t - a[0]) / (b[0] - a[0]);
}
function holdLast(pts, t) {
  // After the last forecast hour, keep that value. Do not snap back to the issue-time
  // observation: that step showed up as a kink in the Conditional line (Westport, 2026-11-17).
  if (!pts || !pts.length) return null;
  const v = interp(pts, t);
  if (v != null) return v;
  if (t > pts[pts.length - 1][0]) return pts[pts.length - 1][1];
  return null;
}

// ---- precomputed chart file (R2) ----
function encS(a) { if (!a) return null; const t = [], v = []; let p = 0; for (const x of a) { t.push(x[0] - p); p = x[0]; v.push(x[1]); } return { t, v }; }
function decS(e) { if (!e) return null; const out = []; let p = 0; for (let i = 0; i < e.t.length; i++) { p += e.t[i]; out.push([p, e.v[i]]); } return out; }
function encVer(a) { const b = encS(a); b.k = a.map((x) => x[2]); b.i = a.map((x) => x[3]); b.c = a.map((x) => (x[4] ? 1 : 0)); return b; }
function decVer(e) { return decS(e).map((x, j) => [x[0], x[1], e.k[j], e.i[j], !!e.c[j]]); }
function snapshot(d) {   // headless build: the finished chart state, functions replaced by the values the page reads from them
  const lastObs = d.obs.length ? d.obs[d.obs.length - 1] : null, tRef = lastObs ? lastObs[0] : d.now, parts = {};
  const put = (t) => { if (d.partsAt && t != null && isFinite(t)) parts[String(t)] = d.partsAt(t); };
  put(tRef); const fc = d.sst && d.sst.fc; if (fc && fc.pts && fc.pts.length) put(Math.min(d.R.end, fc.end));
  const strip = (x) => x && Object.fromEntries(Object.entries(x).filter(([k]) => k !== "pts"));
  const skip = new Set(["pred", "obs", "cond", "condRaw", "condOff", "condOn", "partsAt", "ver", "fcP", "obsP", "windTest", "stage", "final", "method", "windOn", "R", "now"]);
  const rest = {}; for (const [k, v] of Object.entries(d)) if (!skip.has(k)) rest[k] = v;
  return { schema: R2_SCHEMA, calc: CALC_VER, st: d.st, R: { start: d.R.start, end: d.R.end }, gen_now: d.now, generated_at: new Date(d.now).toISOString(),
    vl: d.vl, sd: d.sd, days: T.days, arch_updated: ARCH_UPDATED, windTest: d.windTest, parts,
    d: Object.assign(rest, { pred: encS(d.pred), obs: encS(d.obs), condOff: encS(d.condOff), condOn: encS(d.condOn), ver: encVer(d.ver), fcP: strip(d.fcP), obsP: strip(d.obsP) }) };
}
function fromSnapshot(j, key, R) {   // null unless the file is exactly this station, view and calculation
  if (!j || j.schema !== R2_SCHEMA || j.calc !== CALC_VER || j.st !== key || !j.R || j.R.start !== R.start || j.R.end !== R.end || j.vl !== T.vl || j.sd !== T.sd || j.days !== T.days || !j.d) return null;
  const x = j.d, d = Object.assign({}, x, { R: { start: j.R.start, end: j.R.end, now: R.now }, now: R.now, genNow: j.gen_now,
    pred: decS(x.pred), obs: decS(x.obs), condOff: decS(x.condOff), condOn: decS(x.condOn), ver: decVer(x.ver),
    partsAt: (t) => (j.parts && j.parts[String(t)]) || {}, windTest: j.windTest, final: true, stage: "r2" });
  if (!d.pred || !d.pred.length || !d.condOff || !d.condOn) return null;
  d.cond = T.wind ? d.condOn : d.condOff; d.condRaw = d.cond; d.windOn = !!T.wind; d.method = "stofs-free" + (T.wind ? "+wind" : "");
  return d;
}
// 11-18 (Benjamin "Fix the custom-date Conditional now"): a custom From / Days view (not the default the file was built for) still
// takes the Conditional from the precomputed file for every time the file covers, painted as soon as the file arrives.
// 11-26: only the days the file does not cover are fetched live (later days after the file, or earlier days before it).
// A fresh file that covers the whole custom range follows the default view's NOAA-friendly refresh (obs top-up if > 15 min,
// full live only if the file is older than R2_STALE). Tail days show "Loading conditional…" and never hold up the rest.
async function snapFile(key) {
  const url = `${TIDE_R2}${encodeURIComponent(key)}.json`, pre = window.__tideR2Pre;
  if (pre && pre.url === url && !pre.used) { pre.used = true; const j = await pre.p; if (j) return j; }
  try { const r = await tfetch(url, { cache: "no-cache" }, R2_MS); return r.ok ? await r.json() : null; } catch (e) { return null; }
}
function overlapFromSnap(j, key, R) {   // null unless the file is this station and calculation and its Conditional overlaps R
  if (!j || j.schema !== R2_SCHEMA || j.calc !== CALC_VER || j.st !== key || !j.R || !j.d) return null;
  const x = j.d, condOff = decS(x.condOff), condOn = decS(x.condOn), pred = decS(x.pred);
  if (!condOff || !condOn || !condOff.length || !pred || !pred.length) return null;
  const inR = (a) => a.filter((p) => p[0] >= R.start && p[0] <= R.end), near = (a) => (a || []).filter((p) => p[0] >= R.start - HR && p[0] <= R.end + HR);
  const cOff = inR(condOff), cOn = inR(condOn);
  if (!cOff.length || cOff.length !== cOn.length) return null;
  const sameVer = j.vl === T.vl, sameStats = sameVer && j.sd === T.sd;
  return { gen: j.gen_now, generated: j.generated_at, fresh: Date.now() - j.gen_now <= R2_STALE, fileStart: j.R.start != null ? j.R.start : condOff[0][0], fileEnd: condOff[condOff.length - 1][0],
    condEnd: cOff[cOff.length - 1][0], condStart: cOff[0][0], condOff: cOff, condOn: cOn, pred: near(pred), obs: near(decS(x.obs)),
    ver: sameVer && x.ver ? decVer(x.ver).filter((p) => p[0] >= R.start - HR && p[0] <= R.end + HR) : null, stats: sameStats ? x.stats || null : null,
    partsAt: (t) => (j.parts && j.parts[String(t)]) || {}, x, windTest: j.windTest };
}
function mergePts(a, b) {
  const m = new Map(a || []);
  for (const p of (b || [])) m.set(p[0], p[1]);
  return [...m.entries()].sort((x, y) => x[0] - y[0]);
}
async function coopsWindows(product, st, windows, extra) {
  const w = (windows || []).filter((x) => x && x[1] > x[0]);
  if (!w.length) return [];
  const parts = await Promise.all(w.map(([b, e]) => coops(product, st, b, e, extra)));
  let out = [];
  for (const p of parts) out = mergePts(out, p);
  return out;
}
// Extend the precomputed Conditional past the file using official predictions for later
// days plus the change in forecast pressure and SST from the last precomputed time.
// The leftover held in the file is kept (it was built with the full lookback), so the
// overlap is untouched and the tail starts exactly at the last overlapping value.
function continueCond(ov, tailPred, fcP, sst, sstFc, t0c) {
  const cut = ov.condEnd;
  const pCut = interp(ov.pred, cut) ?? (tailPred && interp(tailPred, cut));
  const off0 = interp(ov.condOff, cut), on0 = interp(ov.condOn, cut);
  if (pCut == null || off0 == null || on0 == null) return { condOff: [], condOn: [] };
  const residOff0 = off0 - pCut, residOn0 = on0 - pCut;
  const pFcPts = (fcP && fcP.pts) || [];
  const ibAt = (t) => holdLast(pFcPts, t);
  const ibCut = ibAt(cut);
  const W = (sst && sst.W != null && isFinite(sst.W)) ? +sst.W : ((sst && sst.k && (sst.ssta != null || sst.ssta30 != null)) ? sst.k * (sst.ssta != null ? sst.ssta : sst.ssta30) : 0);
  const kSst = (sst && isFinite(sst.k)) ? +sst.k : 0;
  const tRef = t0c != null ? t0c : cut;
  const Wat = (t) => W + kSst * sstFcDelta(sstFc, tRef, t);
  const Wcut = Wat(cut);
  const condOff = [], condOn = [];
  for (const [t, v] of (tailPred || [])) {
    if (t <= cut) continue;
    const dib = (ibFt(ibAt(t)) || 0) - (ibFt(ibCut) || 0);
    const dW = Wat(t) - Wcut;
    condOff.push([t, v + residOff0 + dib + dW]);
    condOn.push([t, v + residOn0 + dib + dW]);
  }
  return { condOff, condOn };
}
async function topUpLatestObs(key, my) {
  // Non-blocking: splice the newest observed hours into the already-drawn R2 chart.
  try {
    const now = Date.now();
    const proxy = (D && D.proxy) || PROXY[key] || null;
    const obsSt = proxy ? proxy.residual : sidOf(key);
    const obsRaw = await coops("water_level", obsSt, now - 6 * HR, now + H6, "&datum=MLLW");
    if (my !== seq || !D || !D.obs) return;
    let obs = obsRaw;
    if (proxy) {
      const ptPred = await coops("predictions", proxy.residual, now - 6 * HR, now + H6, "&datum=MLLW&interval=6");
      obs = [];
      for (const [tt, v] of obsRaw) {
        const pPT = interp(ptPred, tt), pLoc = interp(D.pred, tt);
        if (pPT != null && pLoc != null) obs.push([tt, pLoc + (v - pPT)]);
      }
    }
    const m = new Map(D.obs);
    let n = 0;
    for (const [tt, v] of obs) { if (m.get(tt) !== v) { m.set(tt, v); n++; } }
    if (!n) { if (window.__tideR2) window.__tideR2.obsTopUp = 0; return; }
    D.obs = [...m.entries()].sort((a, b) => a[0] - b[0]);
    if (window.__tideR2) window.__tideR2.obsTopUp = n;
    note(); draw();
  } catch (e) { if (window.__tideR2) window.__tideR2.obsTopUpErr = String(e && e.message || e).slice(0, 160); }
}
// Official 6-min curve for a NOAA subordinate (offset) station: warp the reference
// station's official 6-min predictions with the published tidepredoffsets. Subordinate
// stations have no interval=6 product (hi/lo only). Checked 2026-11-17 against official
// hi/lo: heights within 0.002 ft, times within 4 min (6-min grid).
function applyPredOffsets(ref, off) {
  if (!ref || ref.length < 5 || !off) return [];
  const ext = extremes(ref, ref[0][0], ref[ref.length - 1][0]);
  if (ext.length < 2) return [];
  const tOff = (hi) => (hi ? off.htMin : off.ltMin) * 60000;
  const hAdj = (v, hi) => off.typ === "R" ? v * (hi ? off.htR : off.ltR) : v + (hi ? off.htR : off.ltR);
  const wext = ext.map((e) => ({ t: e.t + tOff(e.hi), v: hAdj(e.v, e.hi), hi: e.hi }));
  const step = 6 * 60000, t0 = wext[0].t, t1 = wext[wext.length - 1].t;
  const out = [];
  let t = Math.ceil(t0 / step) * step, j = 0;
  while (t <= t1 && j + 1 < wext.length) {
    while (j + 1 < wext.length && wext[j + 1].t < t) j++;
    if (j + 1 >= wext.length) break;
    const a = wext[j], b = wext[j + 1], ra = ext[j], rb = ext[j + 1];
    if (b.t === a.t) { t += step; continue; }
    const u = (t - a.t) / (b.t - a.t), tRef = ra.t + u * (rb.t - ra.t), vRef = interp(ref, tRef);
    if (vRef != null) out.push([t, (rb.v === ra.v) ? a.v : a.v + (vRef - ra.v) / (rb.v - ra.v) * (b.v - a.v)]);
    t += step;
  }
  return out;
}

// Saved charts contain the default verification lead only. For another lead or stats window,
// recalculate verification from the archived forecasts and the saved NOAA history (no extra NOAA calls).
function startSavedVerification(o, key, proxy, locId, R, now) {
  const lead = T.vl, days = T.sd;
  const obsSt = proxy ? proxy.residual : sidOf(key), predRef = proxy ? proxy.ref : sidOf(key);
  const cache = new Map();
  const read = (station, product) => {
    const url = `${TIDE_R2}coops/${encodeURIComponent(station)}/${product}.json`;
    if (!cache.has(url)) cache.set(url, (async () => {
      try { const r = await tfetch(url, { cache: "no-cache" }, EXTRA_MS); if (!r.ok) return []; const j = await r.json(); return Array.isArray(j.pts) ? j.pts : []; }
      catch (e) { return []; }
    })());
    return cache.get(url);
  };
  const lo = Math.min(R.start, now - (days + 1) * DAY) - 2 * DAY;
  const hi = Math.max(Math.min(R.end, now), now) + 3 * HR;
  const clip = (a) => (a || []).filter((p) => p[0] >= lo && p[0] <= hi);
  const pArch = archive(locId, Math.min(R.start, now - days * DAY) - 61 * HR, Math.min(R.end, now)).catch(() => ({ issues: [], calib: null }));
  const pHistory = (async () => {
    try {
      const [ref0, obs0, res0] = await Promise.all([
        read(predRef, "predictions"), read(obsSt, "water_level"),
        proxy && proxy.residual !== predRef ? read(proxy.residual, "predictions") : Promise.resolve(null)
      ]);
      const ref = clip(ref0), rawObs = clip(obs0);
      if (!proxy) return { pred: ref, obs: rawObs };
      const pred = proxy.own ? ref : applyPredOffsets(ref, proxy.off);
      const resPred = proxy.residual === predRef ? ref : clip(res0);
      const pm = new Map(pred), rm = new Map(resPred), obs = [];
      for (const [t, v] of rawObs) {
        const pRes = rm.has(t) ? rm.get(t) : interp(resPred, t), pLoc = pm.has(t) ? pm.get(t) : interp(pred, t);
        if (pRes != null && pLoc != null) obs.push([t, pLoc + (v - pRes)]);
      }
      return { pred, obs };
    } catch (e) { return { pred: [], obs: [] }; }
  })();
  return async (predNow, obsNow) => {
    const [arch, hist] = await Promise.all([pArch, pHistory]);
    const pred = mergePts(hist.pred, predNow), obs = mergePts(hist.obs, obsNow);
    const issues = arch.issues || [];
    const tObs = obs.length ? obs[obs.length - 1][0] : (o.x.tObs != null ? o.x.tObs : null);
    const tPast = Math.min(R.end, tObs != null ? tObs : now);
    const verAll = verified(pred, issues, lead, tPast, Math.min(R.start, now - days * DAY) - HR);
    // When only the stats window changed, keep the saved verification line for the saved days.
    const result = {
      ver: o.ver != null ? verAll.filter((p) => p[0] >= R.start - HR && p[0] < o.fileStart).concat(o.ver)
        : verAll.filter((p) => p[0] >= R.start - HR && p[0] <= R.end + HR),
      stats: tObs != null ? verStats(pred, obs, verAll, tObs - days * DAY, tObs) : null,
      nIssues: issues.length, nArchive: issues.filter((i) => i.kind === "archive").length
    };
    return result;
  };
}

// Ebey Slough Conditional Prediction (01-01-2027, Benjamin "Why isn't conditional tide predictor on ebey?").
// NOAA publishes no tide prediction for the county river gauge, so the Ebey astronomical prediction is the NOAA Everett
// 9447659 prediction warped to the gauge: each Everett high/low is moved later (highs 36 min; lows 68 min, more for lower
// lows) and its height mapped (highs ~1.02 x + 0.48 ft; lows compressed, quadratic), fitted to the gauge readings
// 12-02 .. 01-01 (NAVD88). The Conditional line adds the same Seattle 9447130 conditional residual Everett's line uses
// (scale 1: a fitted scale lowered the overall error slightly but made high-tide peaks worse on held-out days).
// Verification uses the archived Seattle residual forecasts, the same verified() logic as the other stations.
const EBEY_FIT = { lh: 36, llBase: 68.44327523813081, llSlope: 12.252055447301334, llPivot: 1.25,
  ah: 1.0225668475585494, bh: 0.484894764782132, al: 0.6175229935303621, bl: 1.1842227746988707, cl: 0.04821215637150933, k: 1 };
function ebeyPredict(ref) {   // ref: Everett 6-min predictions, ft MLLW -> Ebey astronomical prediction, ft NAVD88
  if (!ref || ref.length < 10) return [];
  const nav = ref.map(([t, v]) => [t, v - 2.03]);
  const ext = extremes(nav, nav[0][0], nav[nav.length - 1][0]);
  const w = ext.map((e) => { const lag = e.hi ? EBEY_FIT.lh : EBEY_FIT.llBase + EBEY_FIT.llSlope * Math.max(0, EBEY_FIT.llPivot - e.v);
    const h = e.hi ? EBEY_FIT.ah * e.v + EBEY_FIT.bh : EBEY_FIT.al * e.v + EBEY_FIT.bl + EBEY_FIT.cl * e.v * e.v;
    return { t: e.t + lag * 60000, h, te: e.t, pe: e.v }; });
  const step = 6 * 60000, out = [];
  for (let i = 0; i + 1 < w.length; i++) {
    const a = w[i], b = w[i + 1]; if (b.t <= a.t) continue;
    let t = Math.ceil(a.t / step) * step;
    for (; t < b.t || (i === w.length - 2 && t <= b.t); t += step) {
      const u = (t - a.t) / (b.t - a.t), vref = interp(nav, a.te + u * (b.te - a.te));
      if (vref == null) continue;
      out.push([t, b.pe === a.pe ? a.h : a.h + (vref - a.pe) / (b.pe - a.pe) * (b.h - a.h)]);
    }
  }
  return out;
}
function residualOf(pred, cond) {
  const out = []; if (!pred || !cond) return out;
  for (const [t, v] of cond) { const p = interp(pred, t); if (p != null) out.push([t, v - p]); }
  return out;
}
// The Seattle conditional residual as Everett's Conditional line uses it: Everett Conditional minus Everett prediction.
async function everettCondResidual() {
  if (!HEADLESS) {
    try {
      const r = await tfetch(TIDE_R2 + "everett.json", { cache: "no-cache" }, R2_MS);
      if (r.ok) { const j = await r.json();
        if (j && j.schema === R2_SCHEMA && j.calc === CALC_VER && j.d && Date.now() - j.gen_now <= R2_STALE) {
          const res = residualOf(decS(j.d.pred), decS(j.d.condOff)); if (res.length > 10) return res;
        } }
    } catch (e) { /* Everett chart file unavailable */ }
    return [];
  }
  // Headless chart builder: compute Everett's default chart with the same code, then restore this load.
  const saveT = { st: T.st, vl: T.vl, sd: T.sd, days: T.days, from: T.from, wind: T.wind }, saveD = D, saveSeq = seq, saveErr = window.__tideErr;
  try {
    T.st = "everett"; T.vl = 24; T.sd = 7; T.days = 9; T.from = ""; T.wind = false; D = null;
    await load();
    return D ? residualOf(D.pred, D.condOff || D.cond) : [];
  } catch (e) { return []; }
  finally { Object.assign(T, saveT); D = saveD; seq = saveSeq; window.__tideErr = saveErr; }
}
async function loadRiver(key, my, R, now) {
  const rv = RIVER[key];
  const name = (STATIONS.find((s) => s[0] === key) || [key, key])[1];
  const isDefaultView = (T.vl === 24 && T.sd === 7 && T.days === 9 && !T.from);
  if (!HEADLESS && isDefaultView) {
    const url = TIDE_R2 + encodeURIComponent(key) + ".json";
    let snap = null;
    try { const r = await tfetch(url, { cache: "no-cache" }, R2_MS); if (r.ok) snap = await r.json(); } catch (e) { snap = null; }
    if (my !== seq) return;
    const d = fromSnapshot(snap, key, R);
    window.__tideR2 = { url, used: !!d, generated: snap && snap.generated_at, why: d ? null : (snap ? "file is for another view or calculation" : "no file") };
    if (d && Date.now() - snap.gen_now <= R2_STALE) { D = d; setMsg(""); note(); draw(); window.__tidePaint = (window.__tidePaint || 0) + 1; window.__tideDrawn++; return; }
  }
  let obsAll = [];
  try {
    const r = await tfetch(TIDE_R2 + "coops/" + key + "/water_level.json", { cache: "no-cache" }, EXTRA_MS);
    if (r.ok) { const j = await r.json(); obsAll = (j.pts || []).filter((p) => Array.isArray(p) && isFinite(p[1])); }
  } catch (e) { obsAll = []; }
  if (my !== seq) return;
  if (!obsAll.length) throw new Error("no Ebey Slough readings available");
  const b0 = Math.min(R.start, now - (T.sd + 1) * DAY) - 2 * DAY, eP = Math.max(R.end, now) + DAY;
  const ref = await coops("predictions", rv.predSid, b0, eP, "&datum=MLLW&interval=6");
  if (my !== seq) return;
  const inR = (a) => a.filter((p) => p[0] >= R.start - HR && p[0] <= R.end + HR);
  const obs = inR(obsAll), pred = inR(ref.map(([t, v]) => [t, v + rv.navd88FromMLLW]));
  const astroAll = ebeyPredict(ref);
  const tObs = obs.length ? obs[obs.length - 1][0] : null;
  const resid = await everettCondResidual();
  if (my !== seq) return;
  const t0c = tObs != null ? tObs : now;
  const cond = [];
  for (const [t, v] of astroAll) { if (t < t0c || t < R.start - HR || t > R.end + HR) continue; const r = interp(resid, t); if (r != null) cond.push([t, v + EBEY_FIT.k * r]); }
  // Verification: archived Seattle residual forecasts (the residual gauge Everett uses), same lead logic as other stations.
  let ver = [], stats = null, nIssues = 0, nArchive = 0;
  if (T.vl) {
    const arch = await archive("9447130", Math.min(R.start, now - T.sd * DAY) - 61 * HR, Math.min(R.end, now)).catch(() => ({ issues: [], calib: null }));
    if (my !== seq) return;
    const issues = arch.issues || [];
    nIssues = issues.length; nArchive = issues.filter((i) => i.kind === "archive").length;
    const tPast = Math.min(R.end, tObs != null ? tObs : now);
    const verAll = verified(astroAll, issues, T.vl, tPast, Math.min(R.start, now - T.sd * DAY) - HR);
    ver = verAll.filter((p) => p[0] >= R.start - HR && p[0] <= R.end + HR);
    stats = tObs != null ? verStats(astroAll, obsAll, verAll, tObs - T.sd * DAY, tObs) : null;
  }
  D = { st: key, sid: rv.lid, name, R, now, river: true, pred, obs, astro: inR(astroAll), cond, condRaw: cond, condOff: cond, condOn: cond, partsAt: null,
    ver, stats, vl: T.vl, sd: T.sd, nIssues, nArchive, rNow: null, rSlow: null, bias: 0, cyc: null, stofsEnd: null,
    flood: null, floods: [], floodSkip: [], pr: null, tObs,
    method: "river-ebey-fit", windOn: false, windCycle: null, aifs: null, sst: null, fcP: null, obsP: null, calib: null, calibBg: null,
    proxy: null, predSid: rv.predSid, residualSid: "9447130", proxyNote: null, datum: "NAVD88", final: true, stage: "river" };
  setMsg(""); note(); draw(); window.__tidePaint = (window.__tidePaint || 0) + 1; window.__tideDrawn++;
}

async function load() {
  zoomReset(); syncZoomChrome();
  // t3131u: hide a leftover hover strip immediately so flood numbers (and every other row)
  // cannot stay on screen from the previous station after the chart has already redrawn.
  hoverT = null; window.__tideHover = null; const _tip = $("tip"); if (_tip) _tip.hidden = true;
  const my = ++seq; const R = range(); const now = R.now;
  setMsg("Loading tides\u2026");
  const key = T.st, proxy = PROXY[key] || null, locId = proxy ? key : sidOf(key);
  if (RIVER[key]) { try { await loadRiver(key, my, R, now); } catch (e) { if (my === seq) { D = null; window.__tideErr = String(e && e.message || e); setMsg("Could not load tides"); draw(); } } return; }
  const predRef = proxy ? proxy.ref : sidOf(key), resSt = proxy ? proxy.residual : null;
  const st = proxy ? proxy.pred : sidOf(key);
  const b0 = Math.min(R.start, now - SLOW_DAYS * DAY), eP = Math.max(R.end, now) + 3 * HR;
  if (!HEADLESS && T.vl === 24 && T.sd === 7 && T.days === 9 && !T.from) {
    // Precomputed file first (one small JSON). The archive index request runs alongside: if the archive gained a snapshot after the
    // file was built, the live calculation tops the chart up.
    const url = `${TIDE_R2}${encodeURIComponent(key)}.json`;
    const pIdx = tfetch(`${ARCH}index.json`, { cache: "no-cache" }, EXTRA_MS).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const pre = window.__tideR2Pre; let snap = null;
    if (pre && pre.url === url && !pre.used) { pre.used = true; snap = await pre.p; }   // started by index.html before tide.js loaded
    else { try { const r = await tfetch(url, { cache: "no-cache" }, R2_MS); if (r.ok) snap = await r.json(); } catch (e) { snap = null; } }
    if (my !== seq) return;
    const d = fromSnapshot(snap, key, R);
    window.__tideR2 = { url, used: !!d, generated: snap && snap.generated_at, why: d ? null : (snap ? "file is for another view or calculation" : "no file") };
    if (d) {
      D = d; window.__tideWindTest = d.windTest; setMsg(""); note(); draw(); window.__tidePaint = (window.__tidePaint || 0) + 1;
      const idx = await pIdx; if (my !== seq) return;
      const age = Date.now() - snap.gen_now, newerArch = !!(idx && idx.updated && (!snap.arch_updated || idx.updated > snap.arch_updated));
      const stale = age > R2_STALE;
      Object.assign(window.__tideR2, { ageMin: Math.round(age / 6000) / 10, newerArch, stale, topUp: stale });
      window.__tideDrawn++;
      // Background: latest observed hours only (one short NOAA call, 18 s timeout). Never blocks first paint.
      // Full live calculation only if the file is missing or older than R2_STALE (3 h).
      if (!stale) {
        if (age > R2_FRESH) void topUpLatestObs(key, my);
        return;
      }
    }
  }
  const sameView = !!(D && D.final && D.st === key && D.R.start === R.start && D.R.end === R.end && D.vl === T.vl && D.sd === T.sd);
  const name = (STATIONS.find((s) => s[0] === key) || [key, key])[1];
  let ov = null, tailDead = false, tailTimer = null;
  let fetchPlan = "live", savedVerification = null;
  const isDefaultView = (T.vl === 24 && T.sd === 7 && T.days === 9 && !T.from);
  const paintOv = (o, extra) => {
    const x = o.x, needTail = R.end - o.condEnd > HR;
    const condOff = o.condOff, condOn = o.condOn, cond = T.wind ? condOn : condOff;
    const d = Object.assign({}, x, {
      st: key, R, now, pred: o.pred, obs: o.obs, cond, condRaw: cond, condOff, condOn,
      partsAt: o.partsAt, ver: o.ver || [], stats: o.stats || null,
      vl: T.vl, sd: T.sd, windOn: !!T.wind, method: "stofs-free" + (T.wind ? "+wind" : ""),
      flood: x.flood, floods: x.floods || [], floodSkip: x.floodSkip || [],
      cyc: x.cyc || null, stofsEnd: x.stofsEnd || null, windCycle: x.windCycle || null,
      condTail: needTail && !(extra && extra.final) ? "loading" : null,
      condFrom: needTail && !(extra && extra.final) ? o.condEnd : null,
      r2Overlap: { fresh: o.fresh, condEnd: o.condEnd, generated: o.generated },
    }, extra || {});
    D = d; setMsg(""); note(); draw(); window.__tidePaint = (window.__tidePaint || 0) + 1;
  };
  // 11-26: custom views read the precomputed file first, then fetch only uncovered days.
  if (!HEADLESS && !isDefaultView) {
    let snap = null;
    try { snap = await snapFile(key); } catch (e) { snap = null; }
    if (my !== seq) return;
    ov = overlapFromSnap(snap, key, R);
    window.__tideOverlap = ov ? { used: true, fresh: ov.fresh, condEnd: new Date(ov.condEnd).toISOString(), fileEnd: new Date(ov.fileEnd).toISOString(), fileStart: new Date(ov.fileStart).toISOString(), generated: ov.generated, n: ov.condOff.length } : { used: false };
    if (ov && ov.fresh) {
      const needHead = R.start < ov.fileStart - HR;
      const needTail = R.end - ov.condEnd > HR;
      fetchPlan = needHead && needTail ? "head-tail" : needHead ? "head" : needTail ? "tail" : "r2-full";
      if (needTail) tailTimer = setTimeout(() => { tailDead = true; if (my === seq && D && D.condTail === "loading") { D.condTail = "none"; draw(); } }, 30000);
      if (T.vl && (snap.vl !== T.vl || snap.sd !== T.sd)) savedVerification = startSavedVerification(ov, key, proxy, locId, R, now);
      paintOv(ov, fetchPlan === "r2-full" ? { final: !savedVerification, stage: "r2o", condTail: null, condFrom: null } : { final: false, stage: "r2o" });
      if (fetchPlan === "r2-full") {
        window.__tideFetch = { plan: "r2-full", noaaPred: false, noaaObs: false, predWindows: [], obsWindows: [] };
        const age = Date.now() - ov.gen;
        if (age > R2_FRESH) void topUpLatestObs(key, my);
        if (savedVerification) {
          let v = null;
          try { v = await savedVerification(ov.pred, ov.obs); }
          catch (e) { if (my === seq) window.__tideErr = String(e && e.message || e); }
          if (my !== seq) return;
          // Update in place so observations added by the background top-up are kept.
          D = Object.assign({}, D, v || {}, { final: true });
          note(); draw(); window.__tidePaint = (window.__tidePaint || 0) + 1;
        }
        window.__tideDrawn++;
        return;
      }
    }
  }
  // 11-17 speed (Benjamin t3206u): every request still starts at once, but the chart no longer waits for the slowest one.
  // Paint 1: official + observed as soon as NOAA answers. Paint 2: the Conditional (wind surge off) once its inputs are in.
  // Final: the 1.8 MB STOFS file, GFS and the archive; the same calculation as before runs on the complete inputs, so the
  // finished chart is identical. window.__tideDrawn still counts finished loads only (Studio and the guards wait on it);
  // window.__tidePaint counts every paint.
  // 11-26: custom views with a fresh overlap only request the uncovered windows (later days, and earlier days if needed).
  const predWindows = [], obsWindows = [];
  const obsEndFull = Math.min(R.end, now) + H6;
  if (fetchPlan === "tail") predWindows.push([ov.condEnd - HR, eP]);
  else if (fetchPlan === "head") { predWindows.push([b0, ov.fileStart + HR]); obsWindows.push([b0, Math.min(ov.fileStart + HR, now) + H6]); }
  else if (fetchPlan === "head-tail") { predWindows.push([b0, ov.fileStart + HR], [ov.condEnd - HR, eP]); obsWindows.push([b0, Math.min(ov.fileStart + HR, now) + H6]); }
  else { predWindows.push([b0, eP]); obsWindows.push([b0, obsEndFull]); }
  window.__tideFetch = { plan: fetchPlan, noaaPred: predWindows.length > 0, noaaObs: obsWindows.length > 0, predWindows, obsWindows };
  const pPred = coopsWindows("predictions", predRef, predWindows, "&datum=MLLW&interval=6");
  const pObs = obsWindows.length ? coopsWindows("water_level", resSt || sidOf(key), obsWindows, "&datum=MLLW") : Promise.resolve([]);
  const pResPred = (resSt && resSt !== predRef && obsWindows.length) ? coopsWindows("predictions", resSt, obsWindows, "&datum=MLLW&interval=6") : Promise.resolve(null);
  const fromFile = !!(ov && ov.fresh && fetchPlan !== "live");
  const pMd = proxy ? Promise.resolve({ shef: "", flood: null, floods: [], floodSkip: [] })
    : (fromFile ? Promise.resolve({ shef: ov.x.shef || "", flood: ov.x.flood, floods: ov.x.floods || [], floodSkip: ov.x.floodSkip || [] }) : meta(sidOf(key)));
  const pCyc = stofsCycle(now).catch(() => null);
  const pPr = (proxy || fromFile) ? Promise.resolve(fromFile ? (ov.x.pr || null) : null) : pressure(sidOf(key));
  const pArch = (fromFile && fetchPlan === "tail")
    ? Promise.resolve({ issues: [], calib: ov.x.calibBg || ov.x.calib || null })
    : archive(locId, Math.min(R.start, now - T.sd * DAY) - 61 * HR, Math.min(R.end, now)).catch(() => ({ issues: [], calib: null }));
  const pObsP = (fromFile && fetchPlan === "tail")
    ? Promise.resolve({ pts: [], src: null })
    : obsPressureSeries(locId, b0, now + HR, proxy ? { neighborsOnly: true } : null).catch(() => ({ pts: [], src: null }));
  const pFcP = forecastPressure(locId).catch(() => ({ pts: [], src: null }));
  const pGfsP = gfsPressure(locId).catch(() => []);
  const pSst = sstTerm(locId, now).catch(() => ({ dT: 0, W: 0, src: "none" }));
  const pAnom = loadAnom().catch(() => null);
  const pSstFc = sstFcTerm(locId, now).catch(() => null);
  const settled = (p) => { const box = { done: false, v: undefined }; p.then((v) => { box.done = true; box.v = v; }, () => {}); return box; };
  const sMd = settled(pMd), sArch = settled(pArch), sPr = settled(pPr);
  const compute = (pred, obs, md, cyc, pr, arch, obsP, fcP, gfsP, sst, sstFc, sto, cycHasAnom) => {
      if (sst && sst.src !== "none") sst.fc = sstFc; else sstFc = null;
      // Benjamin t3018u: the chart and stats show the RAW Conditional; the daily calibration is archived in the background only.
      const issues = arch.issues, calib = null, calibBg = arch.calib;
      const pmap = new Map(pred);
      // residual = observed - predicted (6-min)
      const res = []; for (const [t, v] of obs) { const p = pmap.has(t) ? pmap.get(t) : interp(pred, t); if (p != null) res.push([t, v - p]); }
      const tObs = obs.length ? obs[obs.length - 1][0] : null;
      const mean = (a) => a.length ? a.reduce((s, x) => s + x[1], 0) / a.length : null;
      const rSlow = mean(res.filter((r) => r[0] >= now - SLOW_DAYS * DAY));
      const rNow = tObs != null && now - tObs < 6 * HR ? mean(res.filter((r) => r[0] >= tObs - HR)) : null;
      // If the anomaly sidecar is for an older STOFS cycle than the newest SWL file,
      // anomAt() would return null (cycle mismatch > 1 h) and Wind surge would add
      // exactly 0 while the chip still looks on. Use the SWL cycle that matches the
      // sidecar instead, until a fresh sidecar is shipped or published to the archive.
      const latestCyc = cyc, anomInit = cycleMs(ANOM);
      if (cyc && anomInit != null && Math.abs(anomInit - cyc.t) > HR && cycHasAnom) cyc = stofsCyc(anomInit);
      const windCycle = { latest: latestCyc && latestCyc.t, used: cyc && cyc.t, sidecar: anomInit, matched: !!(cyc && anomInit != null && Math.abs((anomInit) - cyc.t) <= HR) };
      // STOFS sub-tidal water level (swl = combined - model tide: pressure + wind surge + STOFS sea level anomaly), 3 h running mean.
      // Hindcast 11-09..11-13 (9 cycles x 11 WA/OR stations, 3-72 h leads): swl + fading bias MAE 0.25 ft; cwl - official 0.35; persistence 0.88; official alone 1.40.
      let rs = null;
      if (sto) { const raw = sto.pts;
        const n = Math.max(1, Math.round(1.5 * HR / sto.step)); rs = raw.map((r, i) => { let s = 0, c = 0; for (let j = Math.max(0, i - n); j <= Math.min(raw.length - 1, i + n); j++) { s += raw[j][1]; c++; } return [r[0], s / c]; }); }
      const t0c = tObs != null && rNow != null ? tObs : now;   // the conditional line starts at the newest observation
      const rsNow = rs ? interp(rs, t0c) : null;
      const bias = rNow != null && rsNow != null ? rNow - rsNow : 0;
      const base = rSlow != null ? rSlow : 0;
      const rsEnd = rs && rs.length ? rs[rs.length - 1] : null;
      const pObsPts = (obsP && obsP.pts) || [], pFcPts = (fcP && fcP.pts) || [], pGfsPts = gfsP || [];
      const pIB = (t) => { const po = (t <= now) ? interp(pObsPts, t) : null; return po != null ? po : holdLast(pFcPts, t); };
      // SST term: k x latest daily anomaly vs the 1991-2020 average. Full anomaly, not a
      // recent-change increment — default does not use STOFS, so there is no 5-day model bias to double-count.
      const W = (sst && sst.W != null && isFinite(sst.W)) ? +sst.W : ((sst && sst.k && (sst.ssta != null || sst.ssta30 != null)) ? sst.k * (sst.ssta != null ? sst.ssta : sst.ssta30) : 0);
      const r0v = rNow != null ? rNow : (base || 0);
      const cycT = cyc && cyc.t != null ? cyc.t : null;
      const ibA0 = ibFt(pIB(t0c)) || 0;
      const anom0 = (cycT != null) ? anomAt(st, t0c, cycT) : null;
      const wFull0 = (rsNow != null) ? windOnly(rsNow, anom0, interp(pGfsPts, t0c)) : null;
      // Multi-day observed leftover: mean of (gauge residual minus the pressure and warm-water parts)
      // over the 5 days ending at the newest observation. Held through the forecast. Not a STOFS field.
      let offSum = 0, offN = 0;
      const t5 = t0c - 5 * DAY;
      for (const [tt, rr] of res) {
        if (tt < t5 || tt > t0c) continue;
        const ibh = ibFt(pIB(tt));
        if (ibh == null) continue;
        offSum += rr - ibh - W; offN++;
      }
      const offset5 = offN ? offSum / offN : 0;
      const leftover = r0v - ibA0 - W - offset5;
      const kSst = (sst && isFinite(sst.k)) ? +sst.k : 0;
      const Wat = (t) => W + kSst * sstFcDelta(sstFc, t0c, t);   // = W at and before the newest observation
      const partsAt = (t) => {
        const dt = t - t0c;
        const ibv = ibFt(pIB(t));
        const ib = ibv == null ? ibA0 : ibv;
        const pNow = pIB(t);
        const Wt = Wat(t);
        const off = ib + Wt + offset5 + leftover * fadeAt(dt);
        const inStofs = !!(rs && rsEnd && t <= rsEnd[0]);
        const rsT = inStofs ? interp(rs, t) : null;
        const anom = (inStofs && cycT != null) ? anomAt(st, t, cycT) : null;
        const wT = inStofs ? windOnly(rsT, anom, interp(pGfsPts, t)) : null;
        const wind = windComp(wT, wFull0, dt);
        return { ib, W: Wt, wind, off, on: off + wind, p: pNow, offset5, leftover, anom, dSst: Wt === W ? 0 : (Wt - W) / (kSst || 1) };
      };
      const resid = (t) => T.wind ? partsAt(t).on : partsAt(t).off;
      const cond = [], condRaw = [], condOff = [], condOn = [];
      if (R.end > t0c && (rNow != null || W || sstFc || pFcPts.length || pObsPts.length)) for (const [t, v] of pred) if (t >= t0c && t <= R.end) {
        const pt = partsAt(t);
        condOff.push([t, v + pt.off]); condOn.push([t, v + pt.on]);
        const r = T.wind ? pt.on : pt.off;
        condRaw.push([t, v + r]); cond.push([t, v + r]);
      }
      const windTest = (function () {
        if (!condOff.length || condOff.length !== condOn.length) return { ok: false, n: 0 };
        let n = 0, fail = 0, zmatch = 0;
        for (let i = 0; i < condOff.length; i++) {
          const t = condOff[i][0], pt = partsAt(t);
          n++;
          if (Math.abs((condOn[i][1] - condOff[i][1]) - pt.wind) > 1e-9) fail++;
          if (Math.abs(pt.wind) <= 1e-12 && Math.abs(condOn[i][1] - condOff[i][1]) > 1e-9) fail++;
          if (Math.abs(pt.wind) <= 1e-12) zmatch++;
        }
        return { ok: fail === 0, n, fail, zeroWindHours: zmatch };
      })();
      const name = (STATIONS.find((s) => s[0] === key) || [key, key])[1];
      const tPast = Math.min(R.end, tObs != null ? tObs : now);
      const verAll = verified(pred, issues, T.vl, tPast, Math.min(R.start, now - T.sd * DAY) - HR);   // raw snapshots (r)
      const ver = verAll.filter((p) => p[0] >= R.start - HR && p[0] <= R.end + HR);
      const stats = T.vl && tObs != null ? verStats(pred, obs, verAll, tObs - T.sd * DAY, tObs) : null;
      const prNow = pIB(now) != null ? { t: now, hpa: pIB(now) } : pr;
      return { st: key, sid: st, name, R, now, pred: pred.filter((p) => p[0] >= R.start - HR && p[0] <= R.end + HR), obs: obs.filter((p) => p[0] >= R.start - HR && p[0] <= R.end + HR),
        cond, condRaw, condOff, condOn, partsAt, sst, fcP, obsP, calib, calibBg, ver, stats, vl: T.vl, sd: T.sd, nIssues: issues.length, nArchive: issues.filter((i) => i.kind === "archive").length, rNow, rSlow, bias, cyc: sto ? cyc : null, stofsEnd: rsEnd ? rsEnd[0] : null, flood: md.flood, floods: md.floods || [], floodSkip: md.floodSkip || [], pr: prNow, tObs, method: "stofs-free" + (T.wind ? "+wind" : ""), windOn: !!T.wind, windCycle,
        aifs: fcP && { src: fcP.src, run: fcP.run, note: fcP.note, latency: fcP.latency }, windTest, proxy, predSid: st, residualSid: resSt, proxyNote: proxyNote(proxy) };
  };
  const paint = (d) => { D = d; setMsg(""); note(); draw(); window.__tidePaint = (window.__tidePaint || 0) + 1; };
  // Custom view: precomputed Conditional for the overlap (see overlapFromSnap). Default view and the headless build never get here with a file.
  let live = null;
  const withOv = (d) => {
    if (!ov || !d) return d;
    const cut = ov.condEnd, tl = (a) => (a || []).filter((p) => p[0] > cut), o = Object.assign({}, d);
    if (ov.fresh || !(d.cond && d.cond.length)) {   // older than R2_STALE: only a stand-in until the live line is in
      o.condOff = ov.condOff.concat(tl(d.condOff)); o.condOn = ov.condOn.concat(tl(d.condOn));
      o.cond = (T.wind ? ov.condOn : ov.condOff).concat(tl(d.cond)); o.condRaw = o.cond;
      if (!(o.ver && o.ver.length) && ov.ver) o.ver = ov.ver;
      if (!o.stats && ov.stats) o.stats = ov.stats;
      if (!o.partsAt) o.partsAt = ov.partsAt;
    }
    const needTail = R.end - cut > HR && !tl(d.cond).length;
    o.condTail = needTail ? (tailDead || d.final ? "none" : "loading") : null; o.condFrom = needTail ? cut : null;
    o.r2Overlap = { fresh: ov.fresh, condEnd: cut, generated: ov.generated };
    return o;
  };
  const paintLive = (d) => { live = d; paint(withOv(d)); };
  try {
    const [refPred, obsRaw, resPred] = await Promise.all([pPred, pObs, pResPred]);
    if (my !== seq) return;
    let pred, obs;
    if (ov && ov.fresh && fetchPlan !== "live") {
      if (proxy) {
        const tailPred = (refPred && refPred.length) ? (proxy.own ? refPred.slice() : applyPredOffsets(refPred, proxy.off)) : [];
        pred = mergePts(ov.pred, tailPred);
        obs = ov.obs.slice();
        if (obsRaw && obsRaw.length) {
          const ptPred = (resSt === predRef) ? refPred : (resPred || []);
          if (ptPred && ptPred.length) {
            const more = [];
            for (const [tt, v] of obsRaw) {
              const pPT = interp(ptPred, tt), pLoc = interp(pred, tt);
              if (pPT != null && pLoc != null) more.push([tt, pLoc + (v - pPT)]);
            }
            obs = mergePts(obs, more);
          }
        }
      } else { pred = mergePts(ov.pred, refPred); obs = mergePts(ov.obs, obsRaw); }
    } else if (proxy) {
      pred = (proxy.own ? refPred.slice() : applyPredOffsets(refPred, proxy.off));
      if (!pred.length) throw new Error("no official predictions for this station");
      const ptPred = (resSt === predRef) ? refPred : (resPred || []);
      if (!ptPred.length) throw new Error("no Port Townsend predictions returned");
      if (!obsRaw.length) throw new Error("no Port Townsend observations returned");
      obs = [];
      for (const [tt, v] of obsRaw) {
        const pPT = interp(ptPred, tt), pLoc = interp(pred, tt);
        if (pPT != null && pLoc != null) obs.push([tt, pLoc + (v - pPT)]);
      }
    } else { pred = refPred; obs = obsRaw; }
    if (!pred.length) throw new Error("no predictions returned");
    // Paint 1 (skipped on the 10-min refresh / verification picker of the chart already on screen, so its Conditional line never blinks off)
    if (!sameView) {
      const md = sMd.done ? sMd.v : { flood: null, floods: [], floodSkip: [] };
      const tObs = obs.length ? obs[obs.length - 1][0] : null;
      paintLive({ st: key, sid: st, name, R, now, pred: pred.filter((p) => p[0] >= R.start - HR && p[0] <= R.end + HR), obs: obs.filter((p) => p[0] >= R.start - HR && p[0] <= R.end + HR),
        cond: [], condRaw: [], condOff: null, condOn: null, partsAt: null, sst: null, fcP: null, obsP: null, calib: null, calibBg: null, ver: [], stats: null, vl: T.vl, sd: T.sd, nIssues: 0, nArchive: 0,
        rNow: null, rSlow: null, bias: 0, cyc: null, stofsEnd: null, flood: md.flood, floods: md.floods || [], floodSkip: md.floodSkip || [], pr: sPr.done ? sPr.v : null, tObs,
        method: "stofs-free" + (T.wind ? "+wind" : ""), windOn: !!T.wind, windCycle: null, aifs: null, stage: 1, proxy, predSid: st, residualSid: resSt, proxyNote: proxyNote(proxy) });
    }
    // Fresh custom overlap: official later days from NOAA, Conditional tail continued from the file
    // (same leftover as the precomputed chart). Overlapping values stay the file's.
    if (ov && ov.fresh && fetchPlan !== "live") {
      const [md, pr, obsP, fcP, sst, sstFc] = await Promise.all([pMd, pPr, pObsP, pFcP, pSst, pSstFc]);
      if (my !== seq) return;
      const ext = (fetchPlan === "head") ? { condOff: [], condOn: [] } : continueCond(ov, pred, fcP, sst, sstFc, (ov.x && ov.x.tObs) || now);
      if (sst && sst.src !== "none") sst.fc = sstFc;
      let ver = ov.ver || [];
      if (fetchPlan === "head" || fetchPlan === "head-tail") {
        const arch = await pArch;
        if (arch && arch.issues && arch.issues.length) {
          const tPast = Math.min(R.end, obs.length ? obs[obs.length - 1][0] : now);
          const verAll = verified(pred, arch.issues, T.vl, tPast, Math.min(R.start, now - T.sd * DAY) - HR);
          const head = verAll.filter((p) => p[0] >= R.start - HR && p[0] < ov.fileStart);
          ver = head.concat(ver);
        }
      }
      const d = {
        st: key, sid: st, name, R, now,
        pred: pred.filter((p) => p[0] >= R.start - HR && p[0] <= R.end + HR),
        obs: obs.filter((p) => p[0] >= R.start - HR && p[0] <= R.end + HR),
        cond: T.wind ? ext.condOn : ext.condOff, condRaw: T.wind ? ext.condOn : ext.condOff,
        condOff: ext.condOff, condOn: ext.condOn, partsAt: ov.partsAt, sst, fcP, obsP,
        calib: null, calibBg: (ov.x && ov.x.calibBg) || null, ver, stats: ov.stats || null,
        vl: T.vl, sd: T.sd, nIssues: 0, nArchive: 0,
        rNow: ov.x && ov.x.rNow, rSlow: ov.x && ov.x.rSlow, bias: ov.x && ov.x.bias,
        cyc: (ov.x && ov.x.cyc) || null, stofsEnd: (ov.x && ov.x.stofsEnd) || null,
        flood: md.flood, floods: md.floods || [], floodSkip: md.floodSkip || [], pr,
        tObs: obs.length ? obs[obs.length - 1][0] : (ov.x && ov.x.tObs) || null,
        method: "stofs-free" + (T.wind ? "+wind" : ""), windOn: !!T.wind, windCycle: (ov.x && ov.x.windCycle) || null,
        aifs: fcP && { src: fcP.src, run: fcP.run, note: fcP.note, latency: fcP.latency },
        proxy, predSid: st, residualSid: resSt, proxyNote: proxyNote(proxy),
        final: true, stage: 3
      };
      if (savedVerification) {
        try {
          const v = await savedVerification(pred, obs);
          // If only the stats window changed, preserve the existing saved verification line.
          if (ov.ver != null) v.ver = d.ver;
          Object.assign(d, v);
        } catch (e) { if (my === seq) window.__tideErr = String(e && e.message || e); }
        if (my !== seq) return;
      }
      if (tailTimer) clearTimeout(tailTimer);
      paintLive(d); window.__tideDrawn++;
      return;
    }
    // Paint 2: Conditional (wind surge off needs no STOFS / GFS); the archive is used if it is already in
    const [md, pr, obsP, fcP, sst, sstFc] = await Promise.all([pMd, pPr, pObsP, pFcP, pSst, pSstFc]);
    if (my !== seq) return;
    if (!T.wind && !sameView) {
      const d2 = compute(pred, obs, md, null, pr, sArch.done ? sArch.v : { issues: [], calib: null }, obsP, fcP, [], sst, sstFc, null, false);
      d2.condOn = null; d2.cyc = null; d2.stofsEnd = null; d2.windCycle = null; d2.stage = 2;   // wind parts arrive with the final paint
      paintLive(d2);
    }
    // Final: the same inputs as before, all of them
    const [arch, cyc0, gfsP] = await Promise.all([pArch, pCyc, pGfsP, pAnom]);
    if (my !== seq) return;
    const anomInit = cycleMs(ANOM);
    const cycHasAnom = !!(cyc0 && anomInit != null && Math.abs(anomInit - cyc0.t) > HR && await stofsHas(anomInit));
    const cycUse = cycHasAnom ? stofsCyc(anomInit) : cyc0;
    let sto = null; try { sto = await stofsSeries(md.shef, cycUse); } catch (e) { sto = null; }
    if (my !== seq) return;
    const d3 = compute(pred, obs, md, cyc0, pr, arch, obsP, fcP, gfsP, sst, sstFc, sto, cycHasAnom);
    window.__tideWindTest = d3.windTest; d3.final = true; d3.stage = 3;
    if (tailTimer) clearTimeout(tailTimer);
    paintLive(d3); window.__tideDrawn++;
  } catch (e) {
    if (my !== seq) return;
    if (tailTimer) clearTimeout(tailTimer);
    if (ov && D && D.st === key && D.R.start === R.start && D.R.end === R.end && D.cond && D.cond.length) {   // keep the precomputed overlap on screen
      tailDead = true; if (D.condTail === "loading") D.condTail = "none"; window.__tideErr = String(e.message || e); draw(); window.__tideDrawn++; return; }
    D = null; setMsg(`Could not load tides for this station (${e.message || e}).`); window.__tideErr = String(e.message || e); window.__tideDrawn++;
  }
}

// ---- drawing ----
const sgn = (x, d = 1) => (x >= 0 ? "+" : "\u2212") + Math.abs(x).toFixed(d);
function niceStep(span, n) { const raw = span / n, p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p; return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p; }
function extremes(pts, t0, t1) {   // local highs/lows of the 6-min prediction (one per ~3 h window)
  const out = []; for (let i = 2; i < pts.length - 2; i++) { const [t, v] = pts[i]; if (t < t0 || t > t1) continue;
    const hi = v >= pts[i - 1][1] && v > pts[i + 1][1] && v >= pts[i - 2][1] && v > pts[i + 2][1];
    const lo = v <= pts[i - 1][1] && v < pts[i + 1][1] && v <= pts[i - 2][1] && v < pts[i + 2][1];
    if (hi || lo) { const last = out[out.length - 1]; if (last && t - last.t < 3 * HR && last.hi === hi) { if ((hi && v > last.v) || (lo && v < last.v)) out[out.length - 1] = { t, v, hi }; } else out.push({ t, v, hi }); } }
  return out; }

function drawChart(c, W, H, opt) {
  opt = opt || {}; const s = opt.scale || 1, portrait = H > W * 1.2;
  c.save(); c.fillStyle = opt.bg || COL.bg; c.fillRect(0, 0, W, H);
  const F = (w, px) => `${w} ${Math.round(px * s * 10) / 10}px Montserrat, system-ui, sans-serif`;
  if (!D) { c.font = F(700, 18); c.fillStyle = "#c9ced8"; c.textAlign = "center"; c.fillText(window.__tideErr ? "Could not load tides" : "Loading tides\u2026", W / 2, H / 2); c.restore(); return; }
  const { R } = D, pad = 14 * s;
  // header
  c.textBaseline = "alphabetic"; c.textAlign = "left"; c.fillStyle = COL.text;
  c.font = F(800, 22); const y1 = pad + 22 * s; c.fillText(D.river ? D.name : `${D.name}  \u00b7  ${stLabel(D.st)}`, pad, y1);
  c.font = F(600, 13.5); c.fillStyle = COL.axis;
  c.fillText(`Water level, feet above ${D.river ? "NAVD88" : "MLLW"}  \u00b7  ${fMd.format(new Date(R.start))} \u2013 ${fMd.format(new Date(R.end - 1))}, ${new Date(R.end - 1).getUTCFullYear()}  \u00b7  ${zoneName(R.now)}`, pad, y1 + 21 * s);
  // legend
  const items = D.river ? [["Everett predicted tide (reference, NAVD88)", COL.pred, -1], ["Observed", COL.obs, 2.2], ["Conditional Prediction (experimental, fitted estimate)", COL.cond, 3.2]] : [["Official prediction", COL.pred, 2.2], ["Observed", COL.obs, 2.2], [D.calib ? "Conditional Prediction (experimental, calibrated)" : "Conditional Prediction (experimental)", COL.cond, 3.2]];
  if (D.ver.length) items.splice(D.river ? 3 : 2, 0, [`Conditional, verified (${D.ver.some((v) => v[4]) ? "calibrated, " : ""}issued ${D.vl}\u2013${D.vl + 6} h before)`, COL.ver, -2]);
  // t3052u: flood stages are labeled on the lines and in the hover readout, not as legend rows
  window.__tideLegend = items.map((it) => it[0]);
  c.font = F(700, 13.5); let lx, ly; const sw = 26 * s, gap = 18 * s;
  const widths = items.map((it) => sw + 8 * s + c.measureText(it[0]).width);
  const legW = widths.reduce((a, b) => a + b, 0) + gap * (items.length - 1);
  c.font = F(800, 22); const titleW = c.measureText(`${D.name}  \u00b7  ${stLabel(D.st)}`).width; c.font = F(700, 13.5);
  const legTwoRows = portrait || legW > W - 2 * pad - titleW - 40 * s;
  const legend = (x0, y0, list) => { let x = x0; list.forEach((it, i) => { c.strokeStyle = it[1]; c.lineWidth = (it[2] === -1 ? 2 : it[2] === -2 ? 2 : it[2]) * s; c.setLineDash(it[2] === -1 ? [7 * s, 5 * s] : it[2] === -2 ? [5 * s, 4 * s] : []);
    c.beginPath(); c.moveTo(x, y0 - 5 * s); c.lineTo(x + sw, y0 - 5 * s); c.stroke(); c.setLineDash([]); c.fillStyle = COL.text; c.fillText(it[0], x + sw + 8 * s, y0); x += widths[items.indexOf(it)] + gap; }); };
  let top, legendBox;
  if (!legTwoRows) { lx = W - pad - legW; ly = y1; legend(lx, ly, items); top = y1 + 40 * s;
    legendBox = { x: lx, y: ly - 13.5 * s, w: legW, h: 16.5 * s }; }
  else {   // greedy rows that fit the width (phones / 9:16)
    const rows = [[]]; let rw = 0; items.forEach((it, i) => { const w = widths[i]; if (rows[rows.length - 1].length && rw + gap + w > W - 2 * pad) { rows.push([]); rw = 0; } rw += (rows[rows.length - 1].length ? gap : 0) + w; rows[rows.length - 1].push(it); });
    rows.forEach((r, i) => legend(pad, y1 + 50 * s + i * 24 * s, r)); top = y1 + 50 * s + (rows.length - 1) * 24 * s + 18 * s;
    const legBase = y1 + 50 * s;
    legendBox = { x: pad, y: legBase - 13.5 * s, w: W - 2 * pad, h: (rows.length - 1) * 24 * s + 16.5 * s }; }
  // info lines (bottom): one short qualitative line + the credit. Figures go in the Details panel.
  const infoBase = [];
  if (D.proxyNote) infoBase.push(D.proxyNote);
  if (D.river) { infoBase.length = 0; infoBase.push(EBEY_NOTE); }
  if (!D.river) infoBase.push(D.sst && D.sst.fc ? "Conditional accounts for air pressure, sea temperature and its forecast, and recent observed water levels." : "Conditional accounts for air pressure, sea temperature, and recent observed water levels.");
  const info = infoBase.concat(D.river ? ["Data: NWS Northwest River Forecast Center (EBYW1, Snohomish County gauge) and NOAA CO-OPS Everett tide predictions."] : [productsLine(T.wind, D.sst, D.aifs, D.obsP, D.sid)]);
  window.__tideCanvasNotes = info.slice();
  const infoFs = portrait ? 12.5 : 12.5, lh = 18 * s;
  // verification stats box (bottom right in landscape, above the info lines in portrait)
  const SB = D.stats ? { w: Math.min(W - 2 * pad, 400 * s), h: (99 + (D.stats.peak ? 17 : 0) + (D.stats.raw ? 19 : 0) + (D.calib ? 32 : 0)) * s } : null;
  const noteMaxW = (SB && !portrait) ? (W - 2 * pad - SB.w - 16 * s) : (W - 2 * pad);
  c.font = F(600, infoFs);
  const wrapInfo = (lines, maxW) => { const out = []; for (const l of lines) { const words = l.split(" "); let cur = ""; for (const w of words) { const t = cur ? cur + " " + w : w; if (c.measureText(t).width > maxW && cur) { out.push(cur); cur = w; } else cur = t; } if (cur) out.push(cur); } return out; };
  const wrapped = wrapInfo(info, noteMaxW);
  // 11-18 (Benjamin t3236u): Wind surge only changes the Conditional line. Reserve the taller of the
  // wind-off / wind-on credit wraps so the plot box does not shrink when the products line gains a clause.
  const wrapN = Math.max(wrapped.length,
    wrapInfo(infoBase.concat([productsLine(false, D.sst, D.aifs, D.obsP, D.sid)]), noteMaxW).length,
    wrapInfo(infoBase.concat([productsLine(true, D.sst, D.aifs, D.obsP, D.sid)]), noteMaxW).length);
  const bottomInfo = SB ? (portrait ? wrapN * lh + SB.h + 18 * s : Math.max(wrapN * lh, SB.h) + 10 * s) : wrapN * lh + 8 * s;
  const axisH = 40 * s, yL = 46 * s, xR = pad + 8 * s;
  // t3061u: phone page only — a reserved 3-line readout slot between the legend and the plot, always present so hover does not shift the chart. Studio and desktop stay as they are.
  const phoneSlotH = (!STUDIO && portrait) ? 84 : 0;
  // 11-15 (Benjamin 7:19 PM): the phone flood line gets its own row above the readout slot, so it stays visible while a tap readout is open.
  // Reserved whenever the station has official flood levels (also with Flood levels off) so toggling never shifts the chart.
  const phoneBanH = (phoneSlotH && (D.floods || []).length) ? 22 : 0;
  const banBox = phoneBanH ? { x: pad, y: top + 2, w: W - 2 * pad, h: phoneBanH } : null;
  const slotBox = phoneSlotH ? { x: pad, y: top + 2 + phoneBanH, w: W - 2 * pad, h: phoneSlotH } : null;
  // Desktop: when the hover strip wraps (flood rows + pressure/warm-water), it sits below the
  // x-axis labels. Reserve that band always so hover does not cover the axis or shift the chart.
  const deskHoverH = (!STUDIO && !portrait) ? 56 : 0;
  const X0 = pad + yL, X1 = W - xR, Y0 = top + (phoneSlotH ? 6 + phoneSlotH + phoneBanH : 10 * s), Y1 = H - bottomInfo - axisH - deskHoverH;
  // 11-15 (Benjamin site sweep, item 8): no outline for the empty readout slot on the phone page; the slot space stays reserved so a tap readout still does not shift the chart.
  // y range. 11-18 (Benjamin t3236u): union of both Conditional variants so Wind surge does not rescale the axes.
  // Flood lines still use pred / obs / the wind-off Conditional / verified + 3 ft (same rule as the
  // tide guard). A higher wind-on Conditional must not pull in an extra flood line, and turning Wind
  // on must change only the Conditional (not which flood lines are drawn).
  let lo = Infinity, hi = -Infinity; const scan = (a) => { if (!a) return; for (const [, v] of a) { if (v < lo) lo = v; if (v > hi) hi = v; } };
  scan(D.pred); scan(D.obs); scan(D.condOff && D.condOff.length ? D.condOff : D.cond); scan(D.ver);
  const floodHd = hi;
  scan(D.cond); scan(D.condOn);
  if (T.flood) { for (const f of D.floods) if (f.v < floodHd + 3) hi = Math.max(hi, f.v); }   // same rule as minor, per level; skipped when Flood levels is off
  const padY = (hi - lo) * 0.08 + 0.3; lo -= padY; hi += padY;
  const ys0 = niceStep(hi - lo, portrait ? 10 : 7); lo = Math.floor(lo / ys0) * ys0; hi = Math.ceil(hi / ys0) * ys0;
  const phonePage = !STUDIO && portrait, baseLo = lo, baseHi = hi;
  if (phonePage) fitZoom(R.start, R.end, baseLo, baseHi);
  else if (zoom.z !== 1) zoomReset();
  const t0 = (phonePage && zoomActive()) ? zoom.t0 : R.start;
  const t1 = (phonePage && zoomActive()) ? zoom.t1 : R.end;
  if (phonePage && zoomActive()) { lo = zoom.v0; hi = zoom.v1; }
  const ys = (phonePage && zoomActive()) ? niceStep(hi - lo, portrait ? 10 : 7) : ys0;
  const X = (t) => X0 + (t - t0) / (t1 - t0) * (X1 - X0), Y = (v) => Y1 - (v - lo) / (hi - lo) * (Y1 - Y0);
  // grid: days + y
  c.lineWidth = 1 * s; c.strokeStyle = COL.grid; c.font = F(600, 12.5); c.fillStyle = COL.axis;
  c.textAlign = "right"; c.textBaseline = "middle";
  for (let v = lo; v <= hi + 1e-9; v += ys) { const y = Math.round(Y(v)) + 0.5; c.beginPath(); c.moveTo(X0, y); c.lineTo(X1, y); c.stroke(); c.fillText(`${+v.toFixed(2)}`, X0 - 8 * s, y); }
  c.save(); c.translate(pad + 8 * s, (Y0 + Y1) / 2); c.rotate(-Math.PI / 2); c.textAlign = "center"; c.fillText(D.river ? "ft (NAVD88)" : "ft (MLLW)", 0, 0); c.restore();
  // 11-15 (Benjamin): small M/D (11/15) centered under every midnight grid line, replacing the every-Nth "Nov 15" / weekday labels. Font shrinks to fit (phone 390px included).
  const nd = Math.round((t1 - t0) / DAY), dayW = nd > 0 ? (X1 - X0) / nd : (X1 - X0);
  c.textAlign = "center"; c.textBaseline = "top";
  const mdLab = (mm, dd) => `${+mm}/${+dd}`;
  let dFs = 10; const dGap = 3 * s;
  const mdW = (fs) => { c.font = F(600, fs); return c.measureText("12/31").width; };
  while (dFs > 8 && nd > 0 && mdW(dFs) + dGap > dayW) dFs -= 0.5;
  c.font = F(600, dFs);
  // 11-15 (Benjamin t3111s12173): when even the smallest font cannot fit a label per day (30-day phone), label every Nth day
  // and skip any label that would still touch its neighbour. Ranges that fit (desktop, 7/14-day phone) keep every daily label.
  const dStep = (nd > 0 && mdW(dFs) + dGap > dayW) ? Math.ceil((mdW(dFs) + dGap) / dayW) : 1; c.font = F(600, dFs); let dLastR = -Infinity;
  const axisStart = t0, axisEnd = t1;
  for (let k = 0; k <= Math.max(nd, 1); k++) { const [yy, mm, dd] = ymdLocal(axisStart + k * DAY + 12 * HR).split("-").map(Number), t = localMidnight(yy, mm, dd); if (t > axisEnd + HR) break;
    if (t < axisStart - HR) continue;
    const x = Math.round(X(t)) + 0.5; if (x < X0 - 1 || x > X1 + 1) continue;
    c.strokeStyle = COL.grid; c.beginPath(); c.moveTo(x, Y0); c.lineTo(x, Y1); c.stroke();
    const lab = mdLab(mm, dd), tw = c.measureText(lab).width; let lx = x;
    if (lx - tw / 2 < 0) lx = tw / 2; if (lx + tw / 2 > W) lx = W - tw / 2;
    if (k % dStep !== 0 || lx - tw / 2 < dLastR + dGap) continue;
    dLastR = lx + tw / 2; c.fillStyle = COL.axis; c.fillText(lab, lx, Y1 + 7 * s); }
  // When pinched in far enough that midnight labels are sparse, add 12-hour (or 6-hour) ticks.
  // Never label 4 AM or 4 PM (standing 12-hour-label rule). 1x path above is unchanged in result for full-range views.
  if (phonePage && zoomActive() && (t1 - t0) <= 2.5 * DAY) {
    const stepH = (t1 - t0) <= 1.25 * DAY ? 6 : 12;
    c.font = F(600, Math.min(dFs, 10));
    for (let t = Math.ceil(t0 / (stepH * HR)) * (stepH * HR); t <= t1 + 1; t += stepH * HR) {
      const parts = fmtParts.formatToParts(new Date(t)), hh = +(parts.find((p) => p.type === "hour") || {}).value, mm = +(parts.find((p) => p.type === "minute") || {}).value;
      if (mm) continue;
      if (hh === 4 || hh === 16) continue;
      if (hh === 0) continue; // midnight already has the M/D label
      const x = Math.round(X(t)) + 0.5; if (x < X0 + 8 || x > X1 - 8) continue;
      const lab = fTime.format(new Date(t));
      if (/\b4\s*(AM|PM)\b/i.test(lab)) continue;
      const tw = c.measureText(lab).width;
      if (x - tw / 2 < dLastR + dGap && hh !== 12) continue;
      c.strokeStyle = "rgba(44,48,57,0.85)"; c.beginPath(); c.moveTo(x, Y0); c.lineTo(x, Y1); c.stroke();
      c.fillStyle = COL.axis; c.fillText(lab, x, Y1 + 7 * s);
    }
  }
  c.strokeStyle = "#4a4f5a"; c.strokeRect(X0, Y0, X1 - X0, Y1 - Y0);
  // clip plot
  c.save(); c.beginPath(); c.rect(X0, Y0, X1 - X0, Y1 - Y0); c.clip();
  window.__tideFloodDrawn = []; window.__tideFloodLabels = []; window.__tideFloodLabelNote = null; window.__tideFloodBanner = null; const fTag = [];
  const fOn = T.flood ? D.floods.filter((f) => f.v < floodHd + 3 && f.v >= lo && f.v <= hi) : [];
  const phoneFloodBar = phonePage && T.flood && (D.floods || []).length;
  // Phone page: flood names move to the compact line above the plot (they collided with peaks).
  // Dashed stage lines stay. Desktop / Studio keep the on-line names unchanged.
  let fLabs = [];
  if (phonePage) {
    const fLineW = 2 * s;
    const dashSeg = (x0, y, x1, col) => { if (x1 - x0 < 0.5) return; c.strokeStyle = col; c.lineWidth = fLineW; c.setLineDash([9 * s, 6 * s]); c.beginPath(); c.moveTo(x0, y); c.lineTo(x1, y); c.stroke(); c.setLineDash([]); };
    for (const f of fOn) dashSeg(X0, Y(f.v), X1, FCOL[f.k]);
    window.__tideFloodLabels = [];
    window.__tideFloodDrawn = fOn.map((f) => f.k);
  } else {
  // t3052u: every flood line spans the full plot. Names sit at the far left, 9.5 CSS px (Studio: 9.5*s),
  // bottom 2 px above their own line. If another line would run through a word, knock out a short gap
  // in that line only (chart-bg, a few px past the box). Shrink to 9 px if words overlap; only then shift the higher word right.
  const fTarget = (s > 1.35) ? Math.round(9.5 * s * 10) / 10 : 9.5;
  const fMin = (s > 1.35) ? Math.round(9 * s * 10) / 10 : 9;
  const fLineW = 2 * s, fHalo = Math.max(2, 1.2 * s), fPadX = 6 * s, fKo = 3, fShift = 4;
  const fGapY = Math.min(3, Math.max(2, fLineW / 2 + 1));
  const fFont = (fs) => `700 ${fs}px Montserrat, system-ui, sans-serif`;
  const boxAt = (f, fs, x) => {
    c.font = fFont(fs); const tw = c.measureText(f.lab).width, y = Y(f.v);
    const asc = fs * 0.92, desc = fs * 0.08, y1b = y - fGapY, base = y1b - desc - fHalo / 2, y0 = base - asc - fHalo / 2;
    return { k: f.k, lab: f.lab, x0: x, x1: x + tw, y0, y1: y1b, base, ly: y, tw, fontCss: fs, lineW: fLineW, s, plotX0: X0, plotX1: X1, lineX0: X0, lineX1: X1, offset: false, knockouts: [] };
  };
  const yOverlap = (a, b) => a.y0 < b.y1 && b.y0 < a.y1;
  const anyVertOverlap = (a) => { for (let i = 0; i < a.length; i++) for (let j = i + 1; j < a.length; j++) if (yOverlap(a[i], a[j]) && a[i].x0 < a[j].x1 && a[j].x0 < a[i].x1) return true; return false; };
  const placeLeft = (fs) => fOn.map((f) => boxAt(f, fs, X0 + fPadX));
  let fCss = fTarget; fLabs = placeLeft(fCss);
  while (fCss > fMin + 0.01 && anyVertOverlap(fLabs)) { fCss = Math.max(fMin, Math.round((fCss - 0.5) * 10) / 10); fLabs = placeLeft(fCss); }
  const shifted = [];
  if (anyVertOverlap(fLabs)) {
    const laid = [];
    fLabs = fOn.map((f) => {
      let b = boxAt(f, fCss, X0 + fPadX);
      for (const o of laid) if (yOverlap(b, o) && b.x0 < o.x1 && o.x0 < b.x1) { b = boxAt(f, fCss, o.x1 + fShift); b.offset = true; shifted.push(b.k); }
      laid.push(b); return b;
    });
    if (shifted.length) window.__tideFloodLabelNote = `${D.name}: offset ${shifted.join(", ")} at ${fCss}px (min type, lines still too close vertically)`;
  }
  const lineHitsLabel = (ln, lab) => ln.k !== lab.k && lab.y0 < ln.ly + fLineW / 2 + 0.5 && lab.y1 > ln.ly - fLineW / 2 - 0.5;
  for (const ln of fLabs) ln.knockouts = fLabs.filter((lab) => lineHitsLabel(ln, lab)).map((lab) => ({ k: lab.k, x0: lab.x0 - fKo, x1: lab.x1 + fKo }));
  const dashSeg = (x0, y, x1, col) => { if (x1 - x0 < 0.5) return; c.strokeStyle = col; c.lineWidth = fLineW; c.setLineDash([9 * s, 6 * s]); c.beginPath(); c.moveTo(x0, y); c.lineTo(x1, y); c.stroke(); c.setLineDash([]); };
  for (const b of fLabs) {
    const kos = b.knockouts.slice().sort((a, z) => a.x0 - z.x0); let x = X0;
    for (const k of kos) { dashSeg(x, b.ly, Math.min(k.x0, X1), FCOL[b.k]); c.fillStyle = COL.bg; c.fillRect(k.x0, b.ly - fLineW / 2 - 1, Math.max(0, k.x1 - k.x0), fLineW + 2); x = Math.max(x, k.x1); }
    dashSeg(x, b.ly, X1, FCOL[b.k]);
  }
  fTag.push(() => { c.setLineDash([]); c.textAlign = "left"; c.textBaseline = "alphabetic"; c.font = fFont(fCss);
    for (const b of fLabs) { c.lineWidth = fHalo; c.strokeStyle = COL.bg; c.strokeText(b.lab, b.x0, b.base); c.fillStyle = FCOL[b.k]; c.fillText(b.lab, b.x0, b.base); } });
  window.__tideFloodLabels = fLabs.map((b) => ({ k: b.k, x0: b.x0, x1: b.x1, y0: b.y0, y1: b.y1, ly: b.ly, lineX0: b.lineX0, lineX1: b.lineX1, knockouts: b.knockouts, offset: b.offset, plotX0: b.plotX0, plotX1: b.plotX1, fontCss: b.fontCss, lineW: b.lineW, s: b.s }));
  window.__tideFloodDrawn = fOn.map((f) => f.k);
  }
  const line = (pts, col, w, gapMs) => { if (!pts.length) return; c.strokeStyle = col; c.lineWidth = w * s; c.lineJoin = "round"; c.lineCap = "round"; c.beginPath(); let pen = false, lt = 0;
    for (const [t, v] of pts) { const x = X(t), y = Y(v); if (!pen || (gapMs && t - lt > gapMs)) { c.moveTo(x, y); pen = true; } else c.lineTo(x, y); lt = t; } c.stroke(); };
  if (D.river) { c.save(); c.setLineDash([7 * s, 5 * s]); line(D.pred, COL.pred, 2.2); c.restore(); } else line(D.pred, COL.pred, 2.2);
  if (D.ver.length) {   // faint dashed: what the Conditional line had said (issued vl..vl+6 h earlier); a new snapshot every 6 h
    c.save(); c.setLineDash([5 * s, 4 * s]); line(D.ver.map((p) => [p[0], p[1]]), COL.ver, 2, 7 * 60000); c.restore();
    // hindcast span (snapshots reconstructed after the fact, before the live archive began)
    const hs = D.ver.filter((p) => !p[2]); if (hs.length) { const xa = Math.max(X0, X(hs[0][0])), xb = Math.min(X1, X(hs[hs.length - 1][0]));
      c.fillStyle = "rgba(255,200,110,0.07)"; c.fillRect(xa, Y1 - 18 * s, xb - xa, 18 * s); c.strokeStyle = "rgba(255,200,110,0.35)"; c.lineWidth = 1 * s;
      c.beginPath(); c.moveTo(xa, Y1 - 18 * s); c.lineTo(xb, Y1 - 18 * s); c.stroke();
      c.font = F(700, 10.5); c.fillStyle = "rgba(255,214,150,0.9)"; c.textAlign = "left"; c.textBaseline = "middle";
      const lab = xb - xa > 210 * s ? "Verified line: hindcast (before the archive started)" : "hindcast"; if (xb - xa > c.measureText(lab).width + 10 * s) c.fillText(lab, xa + 6 * s, Y1 - 9 * s); } }
  line(D.obs, COL.obs, 2.2, 31 * 60000);
  if (D.cond.length) { c.save(); c.shadowColor = "rgba(0,0,0,0.55)"; c.shadowBlur = 3 * s; line(D.cond, COL.cond, 3.2); c.restore(); }
  window.__tideTailNote = null;
  if (D.condTail && D.condFrom != null && D.condFrom < t1) {   // custom view: days after the precomputed file, still loading or not available
    const xa = Math.max(X0, X(D.condFrom)) + 8 * s, lab = D.condTail === "loading" ? "Loading conditional\u2026" : "Conditional not available for these days";
    c.save(); c.font = F(700, 11.5); c.textAlign = "left"; c.textBaseline = "top";
    const tw = c.measureText(lab).width, ya = Y1 - 22 * s;
    if (xa + tw < X1 - 4 * s) { c.lineJoin = "round"; c.lineWidth = 4 * s; c.strokeStyle = COL.bg; c.strokeText(lab, xa, ya); c.fillStyle = "rgba(255,176,46,0.9)"; c.fillText(lab, xa, ya); window.__tideTailNote = { lab, x: xa, y: ya, w: tw }; }
    c.restore(); }
  for (const t of fTag) { c.save(); t(); c.restore(); }   // flood names (plain, on top of their lines) over the curves
  // now line
  window.__tideNowLabel = null;
  if (D.now >= t0 && D.now <= t1) { const x = Math.round(X(D.now)) + 0.5; c.strokeStyle = COL.now; c.lineWidth = 1.6 * s; c.setLineDash([6 * s, 5 * s]); c.beginPath(); c.moveTo(x, Y0); c.lineTo(x, Y1); c.stroke(); c.setLineDash([]);
    c.font = F(800, 12.5); c.textBaseline = "top"; const lab = `Now ${fTime.format(new Date(D.now))}`, tw = c.measureText(lab).width + 12 * s, th = 20 * s;
    let lx2 = Math.min(Math.max(x - tw / 2, X0 + 2), X1 - tw - 2);
    // Default: just under the top of the plot. If that pill would cover a flood-stage word (typical on a
    // phone, where "Now" sits only a couple of days from the left and Moderate/Major sit high and left),
    // drop the pill just below those words, or slide it to their right. Never snap back onto a word.
    let ny = Y0 + 4 * s;
    const nowHits = (px, py) => (fLabs || []).filter((b) => px < b.x1 && b.x0 < px + tw && py < b.y1 && b.y0 < py + th);
    if (fLabs && fLabs.length) {
      for (let i = 0; i < 8 && nowHits(lx2, ny).length; i++) {
        ny = Math.max(...nowHits(lx2, ny).map((b) => b.y1)) + Math.max(3, 4 * s);
      }
      if (ny + th > Y1 - 2 * s) {
        const clipped = Math.max(Y0 + 4 * s, Y1 - th - 2 * s);
        if (!nowHits(lx2, clipped).length) ny = clipped;
        else if (nowHits(lx2, ny).length) {
          const right = Math.max(...nowHits(lx2, Y0 + 4 * s).concat(nowHits(lx2, ny)).map((b) => b.x1)) + Math.max(3, 4 * s);
          const lxR = Math.min(Math.max(right, X0 + 2), X1 - tw - 2);
          if (!nowHits(lxR, Y0 + 4 * s).length) { lx2 = lxR; ny = Y0 + 4 * s; }
        }
      }
    }
    c.fillStyle = "rgba(21,23,28,0.85)"; c.fillRect(lx2, ny, tw, th); c.fillStyle = COL.now; c.textAlign = "left"; c.fillText(lab, lx2 + 6 * s, ny + 4 * s);
    window.__tideNowLabel = { x: lx2, y: ny, w: tw, h: th, lab }; }
  // t3052u: vertical crosshair at the hover / touch-hold time
  if (opt.hoverT != null && opt.hoverT >= t0 && opt.hoverT <= t1) { const hx = Math.round(X(opt.hoverT)) + 0.5;
    c.strokeStyle = "rgba(244,242,238,0.92)"; c.lineWidth = 1.2 * s; c.setLineDash([]); c.beginPath(); c.moveTo(hx, Y0); c.lineTo(hx, Y1); c.stroke(); }
  // high-tide labels (prediction in blue; conditional in amber when it exists).
  // Phone: off, so the curves stay clear (values remain in the hover readout).
  const pxPerDay = (X1 - X0) / Math.max(nd, 0.25);
  if (!phonePage && pxPerDay >= 70 * s) { c.font = F(700, 11.5); c.textAlign = "center"; c.textBaseline = "bottom";
    for (const e of extremes(D.pred, t0, t1)) { if (!e.hi) continue; const x = X(e.t); let y = Y(e.v) - 6 * s;
      const cv = interp(D.cond, e.t); c.lineJoin = "round"; c.lineWidth = 4 * s; c.strokeStyle = COL.bg;
      if (cv != null) { const yc = Math.min(Y(cv) - 7 * s, y - 15 * s); c.strokeText(cv.toFixed(1), x, yc); c.fillStyle = COL.cond; c.fillText(cv.toFixed(1), x, yc); }
      c.strokeText(e.v.toFixed(1), x, y); c.fillStyle = COL.pred; c.fillText(e.v.toFixed(1), x, y); } }
  c.restore();
  // Phone: compact official flood levels in their own row above the readout slot; always shown while Flood levels is on.
  if (phoneFloodBar && banBox) {
    const parts = D.floods.map((f) => ({ k: f.k, lab: f.lab, v: f.v, text: `${f.lab} ${f.v.toFixed(1)} ft`, col: FCOL[f.k] }));
    const mid = "  \u00b7  ";
    let fs = 12.5;
    const measure = () => {
      c.font = F(700, fs);
      return parts.reduce((w, p, i) => w + c.measureText(p.text).width + (i ? c.measureText(mid).width : 0), 0);
    };
    while (fs > 9 && measure() > banBox.w - 4 * s) fs -= 0.5;
    const total = measure();
    let x = banBox.x + Math.max(0, (banBox.w - total) / 2);
    const y = banBox.y + banBox.h * 0.5;
    c.textAlign = "left"; c.textBaseline = "middle";
    const boxes = [];
    parts.forEach((part, i) => {
      if (i) { c.font = F(600, fs); c.fillStyle = COL.axis; c.fillText(mid, x, y); x += c.measureText(mid).width; }
      c.font = F(700, fs); c.fillStyle = part.col; c.fillText(part.text, x, y);
      const w = c.measureText(part.text).width;
      boxes.push({ k: part.k, text: part.text, v: part.v, x0: x, x1: x + w, y, col: part.col });
      x += w;
    });
    window.__tideFloodBanner = { x: banBox.x, y: banBox.y, w: banBox.w, h: banBox.h, fs, parts: boxes, text: parts.map((p) => p.text).join(" · ") };
  }
  // info
  c.font = F(600, infoFs); c.fillStyle = "rgba(236,239,244,0.92)"; c.textAlign = "left"; c.textBaseline = "alphabetic";
  const infoTop = H - bottomInfo + (SB && portrait ? SB.h + 12 * s : 0);
  wrapped.forEach((l, i) => c.fillText(l, pad, infoTop + (i + 1) * lh - 2 * s));
  if (SB) { const sx = portrait ? pad : W - pad - SB.w, sy = H - bottomInfo + 6 * s; statsBox(c, sx, sy, SB.w, SB.h, s, F); window.__tideStatsBox = { x: sx, y: sy, w: SB.w, h: SB.h, W, H }; }
  else window.__tideStatsBox = null;
  const axisBox = { x: X0, y: Y1, w: X1 - X0, h: axisH };
  const axisYBox = { x: 0, y: Y0, w: X0, h: Y1 - Y0 };
  const notesBox = { x: pad, y: infoTop, w: W - 2 * pad, h: wrapped.length * lh };
  const layout = { X0, X1, Y0, Y1, W, H, slotH: phoneSlotH, t0, t1, lo, hi, z: phonePage ? zoom.z : 1 };
  window.__tideChrome = { slot: slotBox, legend: legendBox, axis: axisBox, axisY: axisYBox, stats: window.__tideStatsBox, notes: notesBox, layout, floodBanner: window.__tideFloodBanner || null };
  c.restore();
  return { X0, X1, Y0, Y1, X, Y, lo, hi, t0, t1, z: phonePage ? zoom.z : 1, slot: slotBox, legend: legendBox, axis: axisBox, axisY: axisYBox, stats: window.__tideStatsBox, notes: notesBox, layout };
}

function statsBox(c, x, y, w, h, s, F) {
  const S = D.stats, f2 = (v) => v.toFixed(2), sg = (v) => sgn(v, 2);
  c.save(); c.fillStyle = "rgba(29,32,39,0.92)"; c.strokeStyle = "#3a3f4a"; c.lineWidth = 1 * s;
  c.beginPath(); c.roundRect ? c.roundRect(x + 0.5, y + 0.5, w - 1, h - 1, 6 * s) : c.rect(x + 0.5, y + 0.5, w - 1, h - 1); c.fill(); c.stroke();
  const px = x + 10 * s, inner = w - 20 * s; let yy = y + 17 * s; c.textBaseline = "alphabetic"; c.textAlign = "left";
  const fit = (t, wt, px0, max) => { let f = px0; c.font = F(wt, f); while (f > 8 && c.measureText(t).width > max) { f -= 0.5; c.font = F(wt, f); } };
  const head = `Verification \u00b7 last ${D.sd} days \u00b7 issued ${D.vl}\u2013${D.vl + 6} h ahead`;
  fit(head, 800, 12, inner); c.fillStyle = COL.text; c.fillText(head, px, yy);
  const sub = `${S.n} hourly points${S.nh ? (S.nh === S.n ? " \u00b7 all hindcast" : ` \u00b7 ${Math.round(100 * S.nh / S.n)}% hindcast`) : ""} \u00b7 forecast \u2212 observed`;
  yy += 15 * s; fit(sub, 600, 10.5, inner); c.fillStyle = COL.axis; c.fillText(sub, px, yy);
  const cx = [x + w * 0.52, x + w * 0.72, x + w - 10 * s];
  yy += 18 * s; c.font = F(700, 10.5); c.fillStyle = COL.axis; c.textAlign = "right"; ["Mean abs error", "Bias", "Peak high miss"].forEach((t, i) => c.fillText(t, cx[i], yy));
  const row = (lab, col, m, pk) => { yy += 19 * s; c.textAlign = "left"; c.font = F(800, 12); c.fillStyle = col; c.fillText(lab, px, yy);
    c.textAlign = "right"; c.font = F(700, 12); c.fillStyle = COL.text; c.fillText(`${f2(m.mae)} ft`, cx[0], yy); c.fillText(`${sg(m.bias)} ft`, cx[1], yy); c.fillText(pk == null ? "\u2013" : `${sg(pk)} ft`, cx[2], yy); };
  if (S.raw) { row("Calibrated", COL.cond, S.cond, S.peak && S.peak.cond); row("Raw conditional", "rgba(255,200,110,0.75)", S.raw, S.peak && S.peak.raw); }
  else row("Conditional", COL.cond, S.cond, S.peak && S.peak.cond);
  row("Official", COL.pred, S.off, S.peak && S.peak.off);
  if (D.calib) { c.textAlign = "left"; const cc = D.calib.c.map((b) => b.corr), rg = D.calib.ranges, cd = new Date(D.calib.t);
    const ri = Math.max(0, rg.findIndex((r) => D.vl >= r[0] && D.vl < r[1]));
    const l1 = `Calibrated: ${sgn(cc[ri], 2)} ft at ${rg[ri][0]}\u2013${rg[ri][1]} h ahead (last ${D.calib.lookback_d} days, set ${fMd.format(cd)} ${fTime.format(cd)})`;
    const l2 = `All ranges: ${rg.map((r, i) => `${r[0]}\u2013${r[1]} h ${sgn(cc[i], 2)}`).join("  \u00b7  ")} ft`;
    yy += 17 * s; fit(l1, 700, 10.5, inner); c.fillStyle = "rgba(255,214,150,0.95)"; c.fillText(l1, px, yy);
    yy += 15 * s; fit(l2, 600, 10, inner); c.fillStyle = COL.axis; c.fillText(l2, px, yy); }
  if (S.peak) { yy += 17 * s; c.textAlign = "left"; const ft = `Peak high: observed ${S.peak.obs.toFixed(2)} ft, ${fDay.format(new Date(S.peak.t))} ${fTime.format(new Date(S.peak.t))}`; fit(ft, 600, 10.5, inner); c.fillStyle = COL.axis; c.fillText(ft, px, yy); }
  c.restore();
}

let geom = null, hoverT = null, hoverRaf = 0;
function windAt(t) {
  if (!D || t == null) return null;
  if (D.partsAt) {
    const w = D.partsAt(t).wind;
    if (w != null && isFinite(w)) return w;
  }
  // R2 snapshots only store parts at a couple of times (latest obs, SST fc end).
  // The precomputed Conditional-on minus Conditional-off series is the same wind term
  // (windTest identity) and is stored for every forecast hour.
  if (D.condOn && D.condOff) {
    const on = interp(D.condOn, t), off = interp(D.condOff, t);
    if (on != null && off != null && isFinite(on) && isFinite(off)) return on - off;
  }
  return null;
}
function peakForecastWind(fromT) {
  if (!D || !D.partsAt) return null;
  const t0 = fromT != null ? fromT : D.now;
  if (t0 == null) return null;
  const series = (D.condOn && D.condOn.length) ? D.condOn : (D.cond || []);
  let best = null;
  for (const p of series) {
    const t = p[0];
    if (t < t0) continue;
    const w = windAt(t);
    if (w == null) continue;
    if (!best || w > best.w + 1e-12 || (Math.abs(w - best.w) <= 1e-12 && t < best.t)) best = { t, w };
  }
  return best;
}
function whenLabel(t) {
  return `${fDay.format(new Date(t))} ${fTime.format(new Date(t))} ${zoneName(t)}`;
}
function readout(t) {
  if (!D || t == null) return null;
  const p = interp(D.pred, t), o = interp(D.obs, t), cc = interp(D.cond, t);
  const vv = D.ver.length ? interp(D.ver.map((q) => [q[0], q[1]]), t) : null;
  const rows = [];
  if (p != null) rows.push({ k: "pred", lab: D.river ? "Everett predicted tide (reference)" : "Official prediction", col: COL.pred, v: p });
  if (o != null) rows.push({ k: "obs", lab: "Observed", col: COL.obs, v: o });
  if (vv != null) rows.push({ k: "ver", lab: "Conditional, verified", col: COL.ver, v: vv });
  if (cc != null) rows.push({ k: "cond", lab: "Conditional Prediction", col: COL.cond, v: cc });
  // 11-23 (Benjamin t3345u): show the wind-surge contribution at the hovered time when the chip is on.
  if (T.wind) {
    const w = windAt(t);
    if (w != null) rows.push({ k: "wind", lab: "Wind surge", col: COL.cond, v: w });
    else rows.push({ k: "wind", lab: "Wind surge", col: COL.cond, v: null, missing: true });
  }
  if (T.flood) for (const f of D.floods) rows.push({ k: "flood-" + f.k, lab: f.lab + " flood", col: FCOL[f.k], v: f.v, flood: true });
  const time = `${fDay.format(new Date(t))} ${fTime.format(new Date(t))} ${zoneName(t)}`;
  const bits = rows.map((r) => r.v == null
    ? `<span class="tv" style="color:${r.col}">${r.lab} unavailable</span>`
    : `<span class="tv" style="color:${r.col}">${r.lab} ${r.v.toFixed(2)} ft</span>`);
  // Term figures stay in the Details panel, not in the hover/tap readout (except Wind surge, which is the chip's effect).
  const html = `<span class="tt">${time}</span>` + bits.join("");
  fillDetails();
  return { t, rows, html };
}
function overlaps(a, b, eps) { eps = eps || 0.5; return a.x + a.w > b.x + eps && b.x + b.w > a.x + eps && a.y + a.h > b.y + eps && b.y + b.h > a.y + eps; }
// Place the compact readout as a strip outside the plot (above it if it fits, otherwise below). Never covers the curves.
function placeStrip(tip, box, plot, maxW, axisH) {
  const gap = 3;
  tip.style.maxWidth = Math.max(80, maxW) + "px";
  tip.style.left = "0px"; tip.style.top = "0px";
  const tw = tip.offsetWidth, th = tip.offsetHeight;
  let left = plot.x, top = plot.y - th - gap;
  // One-line strips sit just above the plot (under the title/legend). Taller wrapped strips go
  // below the x-axis labels (not into the axis band) so they don't cover the legend or the ticks.
  const aboveOk = th <= 32 && top >= box.y + 2 && !overlaps({ x: left, y: top, w: tw, h: th }, plot);
  if (!aboveOk) {
    const skip = axisH || 0;
    top = plot.y + plot.h + skip + gap;
    if (top + th > box.y + box.h - 2) top = Math.max(plot.y + plot.h + skip + 1, box.y + box.h - th - 2);
  }
  if (left + tw > box.x + box.w - 4) left = Math.max(box.x + 4, box.x + box.w - tw - 4);
  if (left < box.x + 4) left = box.x + 4;
  tip.style.left = left + "px"; tip.style.top = top + "px";
  return { x: left, y: top, w: tip.offsetWidth, h: tip.offsetHeight };
}
function placeTip(cssX, cssY) {
  const tip = $("tip"), cv = $("tc"), wrap = $("wrap"); if (!tip || !cv || !wrap || STUDIO) return;
  const info = readout(hoverT);
  if (!info) { tip.hidden = true; window.__tideHover = null; return; }
  tip.innerHTML = info.html; tip.hidden = false;
  const ox = cv.offsetLeft, oy = cv.offsetTop;
  let tipBox;
  if (geom && geom.slot) {
    const sl = geom.slot;
    tip.style.maxWidth = Math.max(80, sl.w) + "px";
    tip.style.left = "0px"; tip.style.top = "0px";
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    let left = ox + sl.x, top = oy + sl.y + Math.max(0, (sl.h - th) / 2);
    if (top < oy + sl.y) top = oy + sl.y;
    if (top + th > oy + sl.y + sl.h) top = oy + sl.y + Math.max(0, sl.h - th);
    if (left + tw > ox + sl.x + sl.w) left = ox + sl.x + Math.max(0, sl.w - tw);
    if (left < ox + sl.x) left = ox + sl.x;
    tip.style.left = left + "px"; tip.style.top = top + "px";
    tipBox = { x: left, y: top, w: tip.offsetWidth, h: tip.offsetHeight };
  } else {
    const plot = geom ? { x: ox + geom.X0, y: oy + geom.Y0, w: geom.X1 - geom.X0, h: geom.Y1 - geom.Y0 } : { x: ox + 8, y: oy + 80, w: cv.clientWidth - 16, h: 200 };
    const box = { x: 0, y: 0, w: wrap.clientWidth, h: wrap.clientHeight };
    tipBox = placeStrip(tip, box, plot, plot.w, geom && geom.axis ? geom.axis.h : 0);
  }
  // Guard uses canvas CSS pixels (origin at the canvas, not the wrap).
  const tipCv = { x: tipBox.x - ox, y: tipBox.y - oy, w: tipBox.w, h: tipBox.h };
  const plotCv = geom ? { x: geom.X0, y: geom.Y0, w: geom.X1 - geom.X0, h: geom.Y1 - geom.Y0 } : null;
  const x = geom ? geom.X(hoverT) : cssX;
  window.__tideHover = { t: hoverT, x, y0: geom ? geom.Y0 : 0, y1: geom ? geom.Y1 : 0, rows: info.rows, tip: tipCv, plot: plotCv, layout: geom && geom.layout, regions: geom ? { plot: plotCv, legend: geom.legend, axis: geom.axis, axisY: geom.axisY, stats: geom.stats, notes: geom.notes, slot: geom.slot } : null };
}
function clearHover() { hoverT = null; window.__tideHover = null; const tip = $("tip"); if (tip) tip.hidden = true; fillDetails(); if (!STUDIO) draw(); }
function applyHover(clientX, clientY, fromTouch) {
  if (!D || !geom) return;
  const cv = $("tc"), b = cv.getBoundingClientRect(), x = clientX - b.left, y = clientY - b.top;
  if (x < geom.X0 || x > geom.X1 || y < geom.Y0 || y > geom.Y1) { if (!fromTouch) clearHover(); else { const tip = $("tip"); if (tip) tip.hidden = true; hoverT = null; window.__tideHover = null; draw(); } return; }
  const tA = (geom.t0 != null) ? geom.t0 : D.R.start, tB = (geom.t1 != null) ? geom.t1 : D.R.end;
  const t = tA + (x - geom.X0) / (geom.X1 - geom.X0) * (tB - tA), tt = Math.round(t / H6) * H6;
  hoverT = tt;
  const go = () => { hoverRaf = 0; draw(); placeTip(x, y); };
  if (fromTouch) go(); else if (!hoverRaf) hoverRaf = requestAnimationFrame(go);
}
function draw() {
  if (STUDIO) return; const cv = $("tc"), w = cv.clientWidth, h = cv.clientHeight; if (!w || !h) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 3); const bw = Math.round(w * dpr), bh = Math.round(h * dpr);
  if (cv.width !== bw || cv.height !== bh) { cv.width = bw; cv.height = bh; }
  const c = cv.getContext("2d"); c.setTransform(dpr, 0, 0, dpr, 0, 0);
  const s = Math.max(0.78, Math.min(1.25, Math.min(w / 1100, h / 640) * 1.05));
  geom = drawChart(c, w, h, { scale: s, hoverT }); window.__tideSharp = { dpr, cssW: w, backingW: cv.width, scale: s, zoom: zoom.z };
  syncZoomChrome();
}
function setMsg(t) { const m = $("msg"); if (m) m.textContent = STUDIO ? "" : t; }
function detailsOpen() { const el = $("details"); return !!(el && el.classList.contains("open")); }
function setDetailsOpen(on) {
  const el = $("details"), b = $("detailsBtn");
  if (el) { el.classList.toggle("open", !!on); el.hidden = !on; }
  if (b) { b.setAttribute("aria-pressed", on ? "true" : "false"); b.setAttribute("aria-expanded", on ? "true" : "false"); }
}
function fillDetails() {
  const el = $("details"); if (!el || !D) return;
  const lastObs = D.obs.length ? D.obs[D.obs.length - 1] : null;
  const tRef = lastObs ? lastObs[0] : D.now;
  const tHover = (hoverT != null) ? hoverT : null;
  const tCur = tHover != null ? tHover : (D.now != null ? D.now : tRef);
  const pt = D.partsAt ? D.partsAt(tHover != null ? tHover : tRef) : {};
  const row = (k, v) => `<dt>${k}</dt><dd>${v}</dd>`;
  const bits = [];
  if (D.river) bits.push(row("Observed source", "Snohomish County gauge Ebey Slough Above HWY 2 (site 16, NWS EBYW1), water level in feet NAVD88, from the NWS Northwest River Forecast Center. The dashed blue line is the NOAA Everett (9447659) predicted tide converted to NAVD88 (ft NAVD88 = ft MLLW - 2.03), shown for reference only. The Conditional Prediction is an estimate fitted to the county gauge: the Everett predicted tide shifted and scaled to match the gauge (highs and lows treated separately), plus the Seattle (9447130) water level departure that the Everett Conditional uses. Verification shows what that Conditional line said 24-30 h earlier (or the chosen Verify lead), from the archived Seattle forecasts. NWS has no flood stages for this gauge, so no flood lines are drawn."));
  if (D.proxy) bits.push(row("Observed source", D.proxy.own ? `No live NOAA gauge at this location. Official prediction is NOAA ${D.proxy.predName} (${D.proxy.pred}) harmonic tide predictions. The observed line is that prediction plus the ${residualName(D.proxy)} residual (observed minus predicted).` : `No NOAA gauge at this location. Official prediction is the ${D.proxy.predName} (${D.proxy.pred}) subordinate tide (from ${D.proxy.ref}). The observed line is that prediction plus the ${residualName(D.proxy)} residual (observed minus predicted).`));
  if (lastObs) bits.push(row("Latest observed", `${lastObs[1].toFixed(2)} ft at ${fTime.format(new Date(lastObs[0]))} ${zoneName(lastObs[0])}`));
  if (D.rNow != null) bits.push(row("Residual", `${sgn(D.rNow, 2)} ft (observed \u2212 official prediction)`));
  if (pt.p != null) bits.push(row("Air pressure", `${pt.p.toFixed(1)} hPa, about ${sgn(pt.ib, 2)} ft on the water`));
  else if (D.pr) bits.push(row("Air pressure", `${D.pr.hpa.toFixed(1)} hPa, about ${sgn(ibFt(D.pr.hpa) || 0, 2)} ft on the water`));
  if (D.sst && D.sst.src && D.sst.src !== "none") {
    const a = D.sst.ssta, Wft = (pt.W != null ? pt.W : D.sst.W);
    let s = (Wft != null ? `${sgn(Wft, 2)} ft` : "unavailable");
    if (a != null) s += ` from ${sgn(a, 2)} \u00b0C (${sgn(a * 1.8, 1)} \u00b0F) vs the 1991-2020 average`;
    if (D.sst.source_short || D.sst.src) s += ` (${D.sst.source_short || D.sst.src})`;
    bits.push(row("Sea temperature", s));
    const fc = D.sst.fc;
    if (fc && fc.pts && fc.pts.length && a != null && D.partsAt) {
      const tEnd = Math.min(D.R.end, fc.end), pe = D.partsAt(tEnd), dEnd = (pe && pe.dSst) || 0;
      bits.push(row("Sea temperature forecast", `${sgn(a + dEnd, 2)} \u00b0C by ${fMd.format(new Date(tEnd))} (${sgn(dEnd, 2)} \u00b0C change, ${sgn((pe.W != null ? pe.W : 0), 2)} ft); held after ${fMd.format(new Date(fc.end))} (${fc.label || fc.src || "forecast"}${fc.runs ? ", " + Object.values(fc.runs).join(", ") : ""})`));
    }
  } else bits.push(row("Sea temperature", "unavailable; warm-water term set to 0 ft"));
  if (pt.offset5 != null) bits.push(row("Held leftover", `${sgn(pt.offset5, 2)} ft (5-day mean after pressure and sea temperature)`));
  if (pt.leftover != null) bits.push(row("Fade to latest observation", `${sgn(pt.leftover, 2)} ft at the newest reading, fading over 12 hours`));
  if (T.wind) {
    const wCur = windAt(tCur);
    const lab = tHover != null ? "Wind surge (hovered)" : "Wind surge (now)";
    bits.push(row(lab, wCur != null ? `${sgn(wCur, 2)} ft at ${whenLabel(tCur)}` : "unavailable"));
    const pk = peakForecastWind(D.now);
    bits.push(row("Peak forecast wind surge", pk ? `${sgn(pk.w, 2)} ft at ${whenLabel(pk.t)}` : "unavailable"));
  }
  if (D.aifs && D.aifs.run) bits.push(row("Pressure forecast", `AIFS ENS ${String(D.aifs.run)}` + (D.aifs.src && D.aifs.src !== "aifs-ens-mean" ? ` (${D.aifs.src})` : "")));
  else if (D.aifs && D.aifs.src) bits.push(row("Pressure forecast", D.aifs.src));
  if (T.wind && D.cyc) bits.push(row("Surge model", new Date(D.cyc.t).toISOString().replace("T", " ").replace(".000Z", " UTC")));
  el.innerHTML = `<h3>Conditional details</h3><dl>${bits.join("")}</dl>`;
}
function note() {
  const n = $("tnote");
  if (n) n.textContent = "";   // figures and cycle names live in Details, not the bar
  fillDetails();
}

// ---- UI ----
function syncURL() { const u = new URL(location.href); u.searchParams.set("st", T.st); u.searchParams.set("vl", String(T.vl)); u.searchParams.set("sd", String(T.sd)); if (T.from) u.searchParams.set("from", T.from); else u.searchParams.delete("from"); u.searchParams.set("days", String(T.days)); history.replaceState(null, "", u); try { localStorage.setItem("tide:st", T.st); } catch (e) { /* private */ } }
function ui() {
  const st = $("st"); stableSelectHTML(st, STATIONS.map(([id, n]) => `<option value="${id}">${n} (${stLabel(id)})</option>`).join("")); st.value = T.st;
  const ds = $("days"); stableSelectHTML(ds, DAYS.map((d) => `<option value="${d}">${d}</option>`).join("")); ds.value = String(T.days);
  const fr = $("from"); fr.value = ymdLocal(range().start);
  const vl = $("vl"), sd = $("sd");
  if (vl) { stableSelectHTML(vl, LEADS.map((l) => `<option value="${l}">${l ? `${l}\u2013${l + 6} h` : "Off"}</option>`).join("")); vl.value = String(T.vl); vl.onchange = () => { T.vl = +vl.value; syncURL(); load(); }; }
  if (sd) { stableSelectHTML(sd, SDAYS.map((d) => `<option value="${d}">${d} days</option>`).join("")); sd.value = String(T.sd); sd.onchange = () => { T.sd = +sd.value; syncURL(); load(); }; }
  const floodChip = () => { const b = $("floodtog"); if (!b) return; b.setAttribute("aria-pressed", T.flood ? "true" : "false"); b.title = T.flood ? "Hide the NWS flood stage lines" : "Show the NWS flood stage lines"; };
  const windChip = () => { const b = $("windtog"); if (!b) return; b.setAttribute("aria-pressed", T.wind ? "true" : "false"); b.title = T.wind ? "Hide the wind-driven setup from the NOAA surge model (on now)" : "Add the wind-driven setup from the NOAA surge model. Off by default."; };
  floodChip(); windChip();
  const ft = $("floodtog");
  if (ft) ft.onclick = () => { T.flood = !T.flood; try { localStorage.setItem("tide:flood", T.flood ? "1" : "0"); } catch (e) { /* private */ } floodChip(); draw(); window.__tideDrawn++; if (hoverT != null) { const cv = $("tc"), b = cv.getBoundingClientRect(); placeTip((geom.X0 + geom.X1) / 2, (geom.Y0 + geom.Y1) / 2); } };
  const wt = $("windtog");
  if (wt) wt.onclick = () => { T.wind = !T.wind; try { localStorage.setItem("tide:wind", T.wind ? "1" : "0"); } catch (e) { /* private */ } windChip(); if (D && D.condOff && D.condOn) { D.cond = T.wind ? D.condOn : D.condOff; D.condRaw = D.cond; D.windOn = !!T.wind; D.method = "stofs-free" + (T.wind ? "+wind" : ""); } note(); draw(); window.__tideDrawn++; if (hoverT != null) { const cv = $("tc"), b = cv.getBoundingClientRect(); placeTip((geom.X0 + geom.X1) / 2, (geom.Y0 + geom.Y1) / 2); } };
  const db = $("detailsBtn");
  if (db && !db._bound) {
    db._bound = true;
    db.onclick = () => setDetailsOpen(!detailsOpen());
  }
  st.onchange = () => { T.st = st.value; syncURL(); load(); };
  ds.onchange = () => { T.days = +ds.value; syncURL(); load(); };
  fr.onchange = () => { if (/^\d{4}-\d{2}-\d{2}$/.test(fr.value)) { T.from = fr.value; syncURL(); load(); } };
  $("today").onclick = () => { T.from = ""; T.days = 9; ds.value = "9"; fr.value = ymdLocal(range().start); syncURL(); load(); };
  $("reload").onclick = () => { shefCache = { url: "", txt: "" }; load(); };
  const zr = $("zoomreset");
  if (zr) zr.onclick = () => { zoomReset(); syncZoomChrome(); clearHover(); draw(); };
  if (!STUDIO) {
    addEventListener("resize", () => requestAnimationFrame(draw));
    const cv = $("tc"), tip = $("tip");
    // t3052u: desktop hover shows a vertical crosshair + readout; phone uses tap or touch-and-hold.
    // Phone pinch / one-finger pan (when zoomed) / double-tap reset are handled on touch events.
    // At 1x, one-finger moves are not prevented so the page can still scroll (touch-action: pan-y).
    const tPtrs = new Set(); let tHold = null;
    let pinch = null, pan = null, lastTap = 0, lastTapX = 0, lastTapY = 0, gesturing = false;
    const cancelHold = () => { if (tHold) { clearTimeout(tHold.tid); tHold = null; } };
    const timeAt = (cssX) => {
      if (!geom || !D) return null;
      const a = (geom.t0 != null) ? geom.t0 : D.R.start, b = (geom.t1 != null) ? geom.t1 : D.R.end;
      return a + (cssX - geom.X0) / (geom.X1 - geom.X0) * (b - a);
    };
    const valAt = (cssY) => {
      if (!geom) return null;
      return geom.lo + (geom.Y1 - cssY) / (geom.Y1 - geom.Y0) * (geom.hi - geom.lo);
    };
    const canvasXY = (t, rect) => ({ x: t.clientX - rect.left, y: t.clientY - rect.top });
    const midOf = (a, b, rect) => {
      const p = canvasXY(a, rect), q = canvasXY(b, rect);
      return { mx: (p.x + q.x) / 2, my: (p.y + q.y) / 2, d: Math.hypot(p.x - q.x, p.y - q.y) };
    };
    const phoneOk = () => !!(geom && D && cv.clientHeight > cv.clientWidth * 1.2);

    cv.addEventListener("pointermove", (e) => {
      if (e.pointerType === "touch") {
        if (tHold && e.pointerId === tHold.id && !tHold.fired && Math.hypot(e.clientX - tHold.x0, e.clientY - tHold.y0) > 12) cancelHold();
        return;
      }
      applyHover(e.clientX, e.clientY, false);
    });
    cv.addEventListener("pointerleave", (e) => { if (e.pointerType !== "touch") clearHover(); });
    cv.addEventListener("pointerdown", (e) => {
      if (e.pointerType !== "touch" || !D || !geom) return;
      tPtrs.add(e.pointerId);
      if (tPtrs.size >= 2) { cancelHold(); return; }
      tHold = { id: e.pointerId, x0: e.clientX, y0: e.clientY, fired: false, tid: setTimeout(() => { if (!tHold || gesturing) return; tHold.fired = true; applyHover(tHold.x0, tHold.y0, true); }, 400) };
    });
    const tEnd = (e) => {
      if (e.pointerType !== "touch") return; tPtrs.delete(e.pointerId);
      if (!tHold || e.pointerId !== tHold.id) return;
      clearTimeout(tHold.tid);
      const moved = Math.hypot(e.clientX - tHold.x0, e.clientY - tHold.y0) > 12;
      if (e.type === "pointerup" && !tHold.fired && !moved && tPtrs.size === 0 && !gesturing && !pinch && !(pan && pan.active)) {
        const now = performance.now();
        if (now - lastTap < 320 && Math.hypot(e.clientX - lastTapX, e.clientY - lastTapY) < 28 && phoneOk()) {
          zoomReset(); syncZoomChrome(); clearHover(); draw(); lastTap = 0;
        } else {
          lastTap = now; lastTapX = e.clientX; lastTapY = e.clientY;
          applyHover(e.clientX, e.clientY, true);
        }
      }
      tHold = null;
    };
    cv.addEventListener("pointerup", tEnd); cv.addEventListener("pointercancel", tEnd);

    cv.addEventListener("touchstart", (e) => {
      if (!phoneOk()) return;
      if (e.touches.length >= 2) {
        e.preventDefault();
        cancelHold(); gesturing = true; pan = null;
        const r = cv.getBoundingClientRect(), m = midOf(e.touches[0], e.touches[1], r);
        pinch = { d0: Math.max(16, m.d), z0: zoom.z, tA: timeAt(m.mx), vA: valAt(m.my), xf: (m.mx - geom.X0) / (geom.X1 - geom.X0), yf: (geom.Y1 - m.my) / (geom.Y1 - geom.Y0) };
        return;
      }
      if (zoomActive() && e.touches.length === 1) {
        const r = cv.getBoundingClientRect(), p = canvasXY(e.touches[0], r);
        pan = { x0: p.x, y0: p.y, t0: zoom.t0, t1: zoom.t1, v0: zoom.v0, v1: zoom.v1, active: false };
      }
    }, { passive: false });

    cv.addEventListener("touchmove", (e) => {
      if (!phoneOk()) return;
      if (pinch && e.touches.length >= 2) {
        e.preventDefault(); gesturing = true;
        const r = cv.getBoundingClientRect(), m = midOf(e.touches[0], e.touches[1], r);
        const z = pinch.z0 * (m.d / pinch.d0);
        setZoomAround(z, pinch.tA, pinch.vA, pinch.xf, pinch.yf);
        syncZoomChrome(); draw();
        return;
      }
      if (zoomActive() && pan && e.touches.length === 1) {
        const r = cv.getBoundingClientRect(), p = canvasXY(e.touches[0], r);
        const dx = p.x - pan.x0, dy = p.y - pan.y0;
        if (!pan.active && Math.hypot(dx, dy) > 12) { pan.active = true; cancelHold(); gesturing = true; }
        if (pan.active) {
          e.preventDefault();
          const plotW = geom.X1 - geom.X0, plotH = geom.Y1 - geom.Y0;
          const tSpan = pan.t1 - pan.t0, vSpan = pan.v1 - pan.v0;
          zoom.z = Math.max(zoom.z, 1.002);
          zoom.t0 = pan.t0 - (dx / plotW) * tSpan;
          zoom.t1 = zoom.t0 + tSpan;
          zoom.v0 = pan.v0 + (dy / plotH) * vSpan;
          zoom.v1 = zoom.v0 + vSpan;
          panZoomBy(0, 0); // clamp to 1x data edges
          syncZoomChrome(); draw();
        }
      }
    }, { passive: false });

    const touchEnd = (e) => {
      if (e.touches.length < 2) pinch = null;
      if (e.touches.length === 0) { pinch = null; pan = null; gesturing = false; }
      else if (e.touches.length === 1 && zoomActive()) {
        const r = cv.getBoundingClientRect(), p = canvasXY(e.touches[0], r);
        pan = { x0: p.x, y0: p.y, t0: zoom.t0, t1: zoom.t1, v0: zoom.v0, v1: zoom.v1, active: false };
      }
    };
    cv.addEventListener("touchend", touchEnd);
    cv.addEventListener("touchcancel", touchEnd);
  }
}
window.TIDE = {
  draw: (c, W, H, opt) => drawChart(c, W, H, opt),
  state: () => D, stations: STATIONS, readout, geom: () => geom,
  zoomReset: () => { zoomReset(); syncZoomChrome(); if (!STUDIO) draw(); },
  setZoom: (z, tA, vA, xf, yf) => { setZoomAround(z, tA, vA, xf, yf); syncZoomChrome(); if (!STUDIO) draw(); },
  qa: () => D ? { st: D.st, name: D.name, pred: D.pred.length, obs: D.obs.length, cond: D.cond.length, method: D.method, cycle: D.cyc ? new Date(D.cyc.t).toISOString() : null,
    rNow: D.rNow, rSlow: D.rSlow, bias: D.bias, flood: D.flood, floods: D.floods, floodSkip: D.floodSkip, floodOn: !!T.flood, floodDrawn: window.__tideFloodDrawn || [], floodLabels: window.__tideFloodLabels || [], floodLabelNote: window.__tideFloodLabelNote || null, legend: window.__tideLegend || [], hover: window.__tideHover || null, sid: D.sid, start: D.R.start, end: D.R.end, now: D.now,
    statsBox: window.__tideStatsBox || null, chrome: window.__tideChrome || null, arch: ARCH, calib: D.calib ? D.calib.c.map((b) => b.corr) : null, calibBg: D.calibBg ? { t: D.calibBg.t, c: D.calibBg.c.map((b) => b.corr) } : null, ver: D.ver.length, verHindcast: D.ver.filter((p) => !p[2]).length, issues: D.nIssues, archived: D.nArchive, vl: D.vl, sd: D.sd, stats: D.stats,
    condAboveFrac: D.cond.length ? D.cond.filter(([t, v]) => v >= (interp(D.pred, t) || 0)).length / D.cond.length : null, sharp: window.__tideSharp || null, windOn: !!T.wind, windCycle: D.windCycle || null, sst: D.sst || null, aifs: D.aifs || null, windTest: window.__tideWindTest || null, nowLabel: window.__tideNowLabel || null, products: productsLine(!!T.wind, D.sst, D.aifs, D.obsP, D.sid), zoom: { z: zoom.z, t0: zoom.t0, t1: zoom.t1, v0: zoom.v0, v1: zoom.v1, active: zoomActive() }, floodBanner: window.__tideFloodBanner || null, detailsOpen: detailsOpen(), canvasNotes: window.__tideCanvasNotes || null, predSid: D.predSid || D.sid, residualSid: D.residualSid || null, proxyNote: D.proxyNote || null, stage: D.stage, condStart: D.cond.length ? D.cond[0][0] : null, condEnd: D.cond.length ? D.cond[D.cond.length - 1][0] : null, predEnd: D.pred.length ? D.pred[D.pred.length - 1][0] : null, condTail: D.condTail || null, r2Overlap: D.r2Overlap || null, overlap: window.__tideOverlap || null, tailNote: window.__tideTailNote || null } : { err: window.__tideErr || null },
  setDetailsOpen, detailsOpen, fillDetails, windAt, peakForecastWind, whenLabel
};
if (HEADLESS) {   // tools/fast/tide_archive/tide_r2_build.py: build one station's default chart and return the file contents
  window.TIDE.build = async (key) => { T.st = key; T.vl = 24; T.sd = 7; T.days = 9; T.from = ""; T.wind = false; D = null; window.__tideErr = null;
    await load(); if (!D || !D.final) throw new Error(window.__tideErr || "no chart"); return snapshot(D); };
} else {
  ui(); syncURL(); load();
  setInterval(() => { if (document.visibilityState === "visible") load(); }, 10 * 60000);   // re-reads the precomputed file (rebuilt about every 20 min); latest-obs top-up if > 15 min old, full live only if > 3 h
}
})();
