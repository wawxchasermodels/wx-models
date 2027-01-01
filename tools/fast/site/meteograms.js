// Meteograms page (fast site, 10-30-26). Same page and same charts as the old site's Meteograms tab (Model chips, Town, Product,
// one full-width chart image, Download image), but every chart is drawn here in the browser from small per-step JSON in R2:
//   runs/<model>/<cycle>/single/pts_fFFF.json  deterministic / ensemble-mean values at every town and pass (order = run.json points)
//   runs/<model>/<cycle>/single/mem_fFFF.json  ensemble members at MEM_POINTS places (EPS / AIFS ENS runs encoded after 10-30 evening)
// Chart look = the old matplotlib / PIL charts (tools/forecast/meteo_suite.py, member_grid.py, snow_ens.py): same pixel sizes,
// fonts, colours, titles, legends and axes, drawn on a canvas and shown as an <img> (right-click Save image as works).
// One change asked for by Benjamin (10-30): stacked charts get their own time axis under every panel.
"use strict";
const DATA = window.WX_DATA || "data/";
// Same numbers the map page's pass chart draws (viewer.js MG_FLOORS). The guard compares these two objects.
const MG_FLOORS = window.MG_FLOORS_MG = { passPrecipIn: 0.5, passSnow6In: 12 };   // 12-05: left precip auto-scales to period data; 0.5 in is the minimum (was a fixed 3 in). Snow/6 h floor stays 12 in.
const $ = (id) => document.getElementById(id);
const PTZ = "America/Los_Angeles";
const FMT = {}; const fmt = (o) => FMT[JSON.stringify(o)] || (FMT[JSON.stringify(o)] = new Intl.DateTimeFormat("en-US", Object.assign({ timeZone: PTZ }, o)));
const ptHour = (ms) => +fmt({ hour: "numeric", hourCycle: "h23" }).format(ms) % 24;
const ptDate = (ms) => fmt({ year: "numeric", month: "2-digit", day: "2-digit" }).format(ms);
const dayLab = (ms) => fmt({ weekday: "short", month: "numeric", day: "numeric" }).format(ms).replace(",", "");     // Sat 10/24
const hourLab = (ms) => fmt({ hour: "numeric" }).format(ms);                                                        // 5 PM
const S = { man: null, sec: "", town: "", prod: "", run: "", pinRun: false, cmp: false, tok: 0 };   // cmp (12-05): draw the previous run as faint dashed lines

/* ---------------- products (old site order and ids, so old links map 1:1) ---------------- */
const NA_XSEC = "Needs model levels at each town (vertical profiles). The fast data stores surface and single-level fields only, so this chart is not drawn yet.";
const NA_SMOKE = "Smoke is not in the fast data yet.";
const det = (m) => [
  [`${m}_surface_summary`, "Surface Summary", "summary"],
  [`${m}_smoke_xsec_low`, "Low Level Smoke X-Sec", null, m === "rrfs" ? "Operational RRFS has no smoke on levels (not in free data)." : NA_SMOKE],
  [`${m}_multirun_t2m`, "Multi-run 2m Temperature", "mr_t2m"],
  [`${m}_multirun_qpf6`, "Multi-run 6-Hour QPF", "mr_qpf6"],
  [`${m}_multirun_snow6`, "Multi-run 6-Hour Snow", "mr_snow6"],
  [`${m}_multirun_qpf`, "Multi-run Total QPF", "mr_qpf"],
  [`${m}_multirun_snow`, "Multi-run Total Snow", "mr_snow"],
  [`${m}_smoke_xsec`, "Smoke X-Sec", null, m === "rrfs" ? "Operational RRFS has no smoke on levels (not in free data)." : NA_SMOKE],
  ...(m === "rrfs" ? [[`rrfs_smoke_sfc`, "Near-Surface Smoke", null, NA_SMOKE]] : []),
  [`${m}_winter_summary`, "Winter Weather Summary", "winter"],
  [`${m}_winter_thermal`, "Winter Thermal Environment", null, NA_XSEC],
  [`${m}_temp_xsec`, "Temp X-Sec", null, NA_XSEC],
  [`${m}_temp_xsec_low`, "Low Level Temp X-Sec", null, NA_XSEC],
  [`${m}_rh_xsec`, "Rel. Humidity X-Sec", null, NA_XSEC],
];
const ens = (m) => [
  // 11-14 (t3010u): same stacked Surface / Winter look as HRRR, with ensemble spread styled in
  [`${m}_surface_summary`, "Surface Summary", "summary"],
  [`${m}_winter_summary`, "Winter Weather Summary", "winter"],
  [`${m}_daily_hilo`, "Daily High/Low Temp", "hilo"],
  [`${m}_qpf_plume`, "Total QPF Plume", "plume_tp"],
  [`${m}_snow_plume`, "Total Snow Plume", "plume_sf"],
  [`${m}_spread_maxmin`, "Spread: Max/Min Temp", "spread_mx"],
  [`${m}_tmax_members`, "Member View & Mean: Max Temp", "grid_mx"],
  [`${m}_tmin_members`, "Member View & Mean: Min Temp", "grid_mn"],
  [`${m}_t2m_members`, "Member View & Mean: 2m Temp", "lines_t2m"],
  [`${m}_qpf24_members`, "Member View & Mean: 24-Hour QPF", "grid_tp24"],
  [`${m}_qpf_members`, "Member View & Mean: Total QPF", "grid_tp"],
  [`${m}_snow24_members`, "Member View & Mean: 24-Hour Snow", "lines_sf24"],
  [`${m}_snow_members`, "Member View & Mean: Total Snow", "snowens"],
  // 12-14 (Benjamin t4069u): EPS member snow at the Kuchera ratio (encoder "kr" per member and step), next to the 10:1 chart
  // 12-16 (Benjamin t4166u): AIFS ENS too (encoder 93e487b stores its member "kr" the same way)
  ...(m === "eps" || m === "aens" ? [[`${m}_snowk_members`, "Member View & Mean: Total Snow (Kuchera)", "snowensk"]] : []),
  [`${m}_tcc_members`, "Member View & Mean: Cloud Cover", "lines_tcc"],
  [`${m}_gust_members`, "Member View & Mean: 6-hr Max Gust", "grid_gust"],
  [`${m}_mucape_members`, "Member View & Mean: MUCAPE", "lines_cape"],
  [`${m}_pwat_members`, "Member View & Mean: PWAT", "lines_pwat"],
  [`${m}_mr_t2m`, "Multi-run: 2m Temperature", "mr_t2m"],
  [`${m}_mr_tmax6`, `Multi-run: ${m === "eps" ? "3/6-h" : "6-h"} Max Temperature`, "mr_tmax"],
  [`${m}_mr_tmin6`, `Multi-run: ${m === "eps" ? "3/6-h" : "6-h"} Min Temperature`, "mr_tmin"],
  [`${m}_mr_qpf6`, "Multi-run: 6-Hour QPF", "mr_qpf6"],
  [`${m}_mr_snow6`, "Multi-run: 6-Hour Snow", "mr_snow6"],
  [`${m}_mr_qpf24`, "Multi-run: 24-Hour QPF", "mr_qpf24"],
  [`${m}_mr_snow24`, "Multi-run: 24-Hour Snow", "mr_snow24"],
  [`${m}_mr_qpf`, "Multi-run: Total QPF", "mr_qpf"],
  [`${m}_mr_snow`, "Multi-run: Total Snow", "mr_snow"],
  [`${m}_spread_qpf`, "Spread: Total QPF", "spread_tp"],
  [`${m}_z500_t850`, "500hPa Height and 850hPa Temp", "z500t850"],
];
const glob = (m) => [
  [`${m}_surface_summary`, "Surface Summary", "summary"],
  [`${m}_multirun_t2m`, "Multi-run 2m Temperature", "mr_t2m"],
  [`${m}_multirun_qpf6`, "Multi-run 6-Hour QPF", "mr_qpf6"],
  [`${m}_multirun_qpf24`, "Multi-run 24-Hour QPF", "mr_qpf24"],
  [`${m}_multirun_qpf`, "Multi-run Total QPF", "mr_qpf"],
  [`${m}_multirun_snow`, "Multi-run Total Snow", "mr_snow"],
  [`${m}_winter_summary`, "Winter Weather Summary", "winter"],
];
const ECMWF_CREDIT = `Source: ECMWF open data, CC BY 4.0. Modified. \u00a9 ${new Date().getFullYear()} ECMWF, www.ecmwf.int`;
// tag = old chart title tag / caption tag; rl = old run-line model name
const SECTIONS = [   // the old page's three models first, then the fast site's extra models
  { id: "eps", label: "ECMWF EPS", tag: "EPS", rl: "ECMWF ENS 0.25\u00b0, 50 members", credit: ECMWF_CREDIT, products: ens("eps") },
  { id: "hrrr", label: "HRRR", tag: "HRRR", rl: "HRRR 3 km", credit: "Data: NOAA HRRR (public domain)", products: det("hrrr"), hrs: 48 },
  { id: "rrfs", label: "RRFS", tag: "RRFS", rl: "RRFS 3 km", credit: "Data: NOAA RRFS (public domain)", products: det("rrfs"), hrs: 60 },
  { id: "nbm", label: "NBM", tag: "NBM", rl: "NBM 2.5 km", extra: true, credit: "Data: NOAA National Blend of Models (public domain)", products: glob("nbm").filter((p) => !/qpf24|snow$/.test(p[0]) || p[0].endsWith("_snow")) },
  { id: "gfs", label: "GFS", tag: "GFS", rl: "GFS 0.25\u00b0", extra: true, credit: "Data: NOAA GFS (public domain)", products: glob("gfs") },
  { id: "ifs", label: "ECMWF", tag: "ECMWF", rl: "ECMWF IFS 0.25\u00b0", extra: true, credit: ECMWF_CREDIT, products: glob("ifs") },
  { id: "aifs", label: "AIFS", tag: "AIFS", rl: "ECMWF AIFS 0.25\u00b0", extra: true, credit: ECMWF_CREDIT, products: glob("aifs") },
  { id: "aens", label: "AIFS ENS", tag: "AIFS ENS", rl: "AIFS ENS 0.25\u00b0, 50 members", extra: true, credit: ECMWF_CREDIT, products: ens("aens") },
].map((s) => Object.assign(s, { products: s.products.map(([id, label, kind, note]) => ({ id, label, kind, note })) }));
const secObj = () => SECTIONS.find((s) => s.id === S.sec);
const ENS = (m) => m === "eps" || m === "aens";
const ENS_HOURS = 240, SNOW_HOURS = 360;   // old EPS charts: 0-240 h, snow-total member chart to 360 h

/* ---------------- towns: the old site's 22 towns (old ids and labels), then more places ---------------- */
const OLD_TOWNS = [["seattle", "Seattle (SeaTac)", "Seattle"], ["tacoma", "Tacoma (Narrows)", "Tacoma"], ["everett", "Everett (Paine Field)", "Everett"],
  ["arlington", "Arlington", "Arlington"], ["bellingham", "Bellingham", "Bellingham"], ["olympia", "Olympia", "Olympia"],
  ["vancouver", "Vancouver WA (Pearson)", "Portland"], ["portangeles", "Port Angeles", "Port Angeles"], ["forks", "Forks (Quillayute)", "Forks"],
  ["aberdeen", "Aberdeen (Hoquiam)", "Aberdeen"], ["oceanshores", "Ocean Shores", "Ocean Shores"], ["spokane", "Spokane", "Spokane"],
  ["yakima", "Yakima", "Yakima"], ["wenatchee", "Wenatchee (Pangborn)", "Wenatchee"], ["kennewick", "Tri-Cities (Pasco)", "Tri-Cities"],
  ["wallawalla", "Walla Walla", "Walla Walla"], ["moseslake", "Moses Lake", "Moses Lake"], ["ellensburg", "Ellensburg", "Ellensburg"],
  ["pullman", "Pullman", "Pullman"], ["omak", "Omak", "Omak"], ["snoqualmie", "Snoqualmie Pass", "Snoqualmie"], ["stevens", "Stevens Pass", "Stevens"],
  ["astoria", "Astoria (KAST)", "Astoria"], ["newportor", "Newport, OR (KONP)", "Newport OR"]];
// places with ensemble members (fast_encode.MEM_POINTS); Portland = Vancouver WA
// Newport OR is distinct from Newport, WA (eastern WA town already in run.json points).
const MEM_POINTS = ["Seattle", "Tacoma", "Everett", "Arlington", "Bellingham", "Olympia", "Portland", "Port Angeles", "Forks", "Aberdeen",
  "Ocean Shores", "Spokane", "Yakima", "Wenatchee", "Tri-Cities", "Walla Walla", "Moses Lake", "Ellensburg", "Pullman", "Omak",
  "Bellevue", "Granite Falls", "Mount Vernon", "Leavenworth", "North Bend", "Enumclaw", "Longview", "Centralia", "Port Townsend",
  "Sequim", "Chelan", "Winthrop", "Colville", "Packwood", "Skykomish", "Goldendale", "Shelton", "Monroe",
  "Snoqualmie", "Stevens", "White", "Blewett", "Chinook", "Satus", "Sherman", "Harts", "Wauconda", "Disautel",
  "Astoria", "Newport OR", "Mt. Baker Ski Area"];
// "Mt. Baker Ski Area" is a pass-kind point (Pass Forecaster row + pass winter charts) but is not a pass: no " Pass" suffix
const PLACE_LABEL = { "Newport OR": "Newport, OR (KONP)", "Astoria": "Astoria (KAST)", "Newport": "Newport, WA", "Mt. Baker Ski Area": "Mt. Baker Ski Area" };
const placeLabel = (p) => PLACE_LABEL[p.n] || (p.k === "pass" ? `${p.n} Pass` : p.n);
function townList(sec, pts) {   // [{id, label, pt, old}]
  const byN = new Map(pts.map((p) => [p.n, p])), out = [], used = new Set();
  for (const [id, label, n] of OLD_TOWNS) { const p = byN.get(n); if (p) { out.push({ id, label, pt: p, old: true }); if (n !== "Portland") used.add(n); } }
  out.sort((a, b) => a.label.localeCompare(b.label));
  const more = pts.filter((p) => !used.has(p.n) && (!ENS(sec.id) || MEM_POINTS.includes(p.n))).map((p) => ({ id: p.n, label: placeLabel(p), pt: p, old: false }));
  more.sort((a, b) => a.label.localeCompare(b.label));
  return out.concat(more);
}

/* ---------------- data ---------------- */
const CACHE = new Map();
const getJSON = (u, nc) => fetch(u, nc ? { cache: "no-cache" } : {}).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); });
function memo(k, fn) { if (!CACHE.has(k)) CACHE.set(k, fn().catch((e) => { CACHE.delete(k); throw e; })); return CACHE.get(k); }
// newest first: map runs + older "slim" runs that keep only their town files (manifest.mgruns, up to 4 per model)
const runsOf = (m) => [...new Set([...((S.man && S.man.runs[m]) || []), ...((S.man && S.man.mgruns && S.man.mgruns[m]) || [])])].sort().reverse();
// 10-31 06Z/18Z ensembles, hidden preview before a push: runs the box published under manifest "runs_x" (run file run_x.json, so
// the production page never lists them) join the normal run lists here. After the push the workflow drops runs_x itself.
const XR = new Set();
function mergeRunsX(man) {
  for (const [m, cs] of Object.entries(man.runs_x || {})) {
    const reg = (man.runs || {})[m] || [];
    for (const c of cs) if (!reg.includes(c)) XR.add(`${m}/${c}`);
    (man.runs = man.runs || {})[m] = [...new Set([...reg, ...cs])].sort();
  }
  return man;
}
const runFile = (r) => XR.has(r) ? "run_x.json" : "run.json";
const loadRun = (m, c) => memo(`run/${m}/${c}`, () => getJSON(`${DATA}runs/${m}/${c}/${runFile(`${m}/${c}`)}`, true));
async function perStep(m, c, name, maxF) {   // [{f, valid, d}] for steps whose file exists
  const R = await loadRun(m, c), st = (R.steps || []).filter((s) => maxF == null || s.f <= maxF), out = new Array(st.length); let k = 0;
  const vq = name === "pts" && R.pts_v ? "?v=" + R.pts_v : "";   // 12-29: point files repaired in place skip the browser immutable cache
  if ((R.agg || []).includes(name)) try {   // complete runs: one aggregated file ({name}_all.json) instead of ~50
    const A = await getJSON(`${DATA}runs/${m}/${c}/single/${name}_all.json${vq}`), by = new Map(A.f.map((f, i) => [f, A.d[i]]));
    st.forEach((s, i) => { out[i] = by.get(s.f) || null; });
  } catch (e) { out.fill(null); }
  const one = async () => { while (k < st.length) { const i = k++; if (out[i]) continue; const f = String(st[i].f).padStart(3, "0");
    try { out[i] = await getJSON(`${DATA}runs/${m}/${c}/single/${name}_f${f}.json${vq}`); } catch (e) { out[i] = null; } } };
  await Promise.all(Array.from({ length: 8 }, one));
  return st.map((s, i) => ({ f: s.f, valid: s.valid, d: out[i] })).filter((x) => x.d);
}
const ptsSeries = (m, c) => memo(`pts/${m}/${c}`, async () => { const R = await loadRun(m, c); if (!R.points) return null; const st = await perStep(m, c, "pts"); return st.length ? { R, points: R.points, st } : null; });
const memSeries = (m, c) => memo(`mem/${m}/${c}`, async () => {   // probe the first step: runs encoded before 10-30 evening have no member files
  const R = await loadRun(m, c), s0 = (R.steps || [])[0]; if (!s0) return null;
  const ok = (R.agg || []).includes("mem") || await fetch(`${DATA}runs/${m}/${c}/single/mem_f${String(s0.f).padStart(3, "0")}.json`, { method: "HEAD" }).then((r) => r.ok).catch(() => false);
  if (!ok) return null; let st = await perStep(m, c, "mem"); if (!st.length) return null;
  // 11-02: the ECMWF open-data index lists members in a shuffled order that differs per step. Runs encoded since 11-02 store
  // the real member number of every row (mem json "num"); older runs get a re-ordered copy (memfix_all.json).
  if (st.some((s) => !s.d.num)) try {
    const A = await getJSON(`${DATA}runs/${m}/${c}/single/memfix_all.json`), by = new Map(A.f.map((f, i) => [f, A.d[i]]));
    st = st.map((s) => (s.d.num || !by.get(s.f) ? s : Object.assign({}, s, { d: by.get(s.f) })));
  } catch (e) { /* not re-ordered: rows flagged below */ }
  return { st, bad: memOrder(st) }; });
// row k = ECMWF member k + 1 at every step: sort each field's rows by member number; fields without numbers 1..n are "bad"
function memOrder(st) {
  const bad = new Set();
  for (const s of st) for (const [k, rows] of Object.entries(s.d.v || {})) {
    const num = s.d.num && s.d.num[k];
    if (!num || num.length !== rows.length) { bad.add(k); continue; }
    const o = num.map((n, r) => r).sort((a, b) => num[a] - num[b]);
    if (o.some((r, i) => num[r] !== i + 1)) { bad.add(k); continue; }
    s.d.v[k] = o.map((r) => rows[r]); s.d.num[k] = o.map((r) => num[r]);
  }
  return bad;
}
let MEMWARN = false;   // set by the ensemble builder when a field's member order could not be checked

function townSeries(D, name) {   // per-step values of one place (same derivations as the map viewer's Meteogram)
  const i = D.points.findIndex((p) => p.n === name); if (i < 0) return null;
  const P = D.points[i], col = (k) => D.st.map((o) => (o.d[k] ? o.d[k][i] : null)), has = (k) => D.st.some((o) => o.d[k] && o.d[k][i] != null);
  const T = { P, f: D.st.map((s) => s.f), x: D.st.map((s) => Date.parse(s.valid)) };
  const corr = (a) => a.map((v) => (v == null ? v : v + (P.c || 0)));
  if (has("t2m")) T.t2m = corr(col("t2m"));
  if (has("d2m")) T.d2m = col("d2m").map((v, k) => MeteoMath.correctDewpointF(v, P.c || 0, T.t2m ? T.t2m[k] : null));
  for (const k of ["t2sd", "p32", "gust", "tcc", "mslp", "frz", "frzp", "snwlvl", "t850", "mucape", "pw", "tstm", "dsnod"]) if (has(k)) T[k] = col(k);
  if (has("maxt")) T.maxt = corr(col("maxt")); if (has("mint")) T.mint = corr(col("mint"));
  if (has("u10")) { const u = col("u10"), v = col("v10"); T.wind = u.map((x, k) => (x == null ? null : Math.hypot(x, v[k]) * 2.23694 / 1.94384)); }
  const inc = (a) => a.map((x, k) => (x == null ? null : Math.max(0, k ? x - (a[k - 1] ?? 0) : x)));
  if (has("apcp")) { T.apcpTot = col("apcp"); T.pcp = inc(T.apcpTot); }
  else if (has("nq1") || has("nq6")) {   // NBM: 1 h amounts to 36 h, then 6 h amounts
    const q1 = col("nq1"), q6 = col("nq6"); T.pcp = T.f.map((f, k) => (f <= 36 ? q1[k] : f % 6 === 0 ? q6[k] : 0)); T.apcpTot = cum(T.pcp);
    if (has("ns6")) { const s6 = col("ns6"); T.snow = T.f.map((f, k) => (f % 6 === 0 ? s6[k] || 0 : 0)); T.snowTot = cum(T.snow); }
  }
  if (has("asnow")) { T.snowTot = col("asnow"); T.snow = inc(T.snowTot); }
  else if (!T.snow && T.pcp && T.t2m) { T.snow = T.pcp.map((x, k) => (x == null ? null : T.t2m[k] <= 33 ? x * 10 : 0)); T.snowTot = cum(T.snow); T.snowEst = true; }
  if (has("kinc")) { T.kinc = col("kinc"); T.kuchTot = cum(T.kinc); }
  if (has("fzinc")) T.fzinc = col("fzinc");
  return T;
}
function cum(a) { let s = 0; return a.map((v) => (s += v || 0)); }
// members of one place: {x: [ms], f: [h], m: [[value per step] per member]}
function memTown(M, name, field, f2v, maxF) {
  if (!M) return null; const st = M.st.filter((s) => s.d.v && s.d.v[field] && s.d.v[field].length && (maxF == null || s.f <= maxF)); if (!st.length) return null;
  const j = st[0].d.n.indexOf(name); if (j < 0) return null; const sc = st[0].d.s[field] || 1;
  const nm = Math.max(...st.map((s) => s.d.v[field].length));
  const m = Array.from({ length: nm }, (_, k) => st.map((s) => { const row = s.d.v[field][k]; const v = row ? row[j] : null; return v == null ? null : f2v(v / sc); }));
  if (!m.some((a) => a.some((v) => v != null))) return null;
  return { x: st.map((s) => Date.parse(s.valid)), f: st.map((s) => s.f), m };
}
const fin = (v) => v != null && isFinite(v);
const nanmean = (a) => { const b = a.filter(fin); return b.length ? b.reduce((s, v) => s + v, 0) / b.length : null; };
const pct = (arr, p) => { const a = arr.filter(fin).sort((x, y) => x - y); if (!a.length) return null; const i = (a.length - 1) * p, lo = Math.floor(i); return a[lo] + (a[Math.min(a.length - 1, lo + 1)] - a[lo]) * (i - lo); };
const colStat = (S_, fn) => S_.x.map((_, i) => fn(S_.m.map((a) => a[i])));

/* ---------------- chart engine: the old matplotlib look ---------------- */
const K = { BG: "#15171c", PANEL: "#20232a", GRID: "#3a3e46", INK: "#f4f2ee", MUTED: "#a7abb3", WARM: "#ff6a3d", COLD: "#5fa8ff", RAIN: "#3fbf5a",
  SNOW: "#8fd3ff", MEAN: "#ffffff", ICE: "#ff5fa2", PLUM: "#b48cff", ACCENT: "#ffc970" };
const FONT = (w, px) => `${w} ${px}px Montserrat, system-ui, sans-serif`;
const MINUS = "\u2212";
// 11-02 (Benjamin t2104u "at least 1.5x sharper"): charts render at MG_SC x the layout size (same layout, 2x the pixels; drawn client-side, no ingest change)
const MG_SC = 2;
function newFig(W, H, dpi) { const cv = document.createElement("canvas"); cv.width = Math.round(W * MG_SC); cv.height = Math.round(H * MG_SC); const c = cv.getContext("2d"); c.scale(MG_SC, MG_SC); c.fillStyle = K.BG; c.fillRect(0, 0, W, H); return { cv, c, W, H, k: dpi / 72 }; }
function ftext(F, s, x, y, w, pt, color, base) { const c = F.c; c.font = FONT(w, pt * F.k); c.fillStyle = color; c.textAlign = "left"; c.textBaseline = base || "top"; c.fillText(s, x, y); }
const rgba = (hex, a) => { const n = parseInt(hex.slice(1, 7), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a == null ? 1 : a})`; };
function niceTicks(lo, hi, nbins) {   // matplotlib MaxNLocator(steps=[1, 2, 2.5, 5, 10])
  const raw = (hi - lo) / nbins; if (!(raw > 0)) return [lo];
  const sc = Math.pow(10, Math.floor(Math.log10(raw))); let step = 10 * sc;
  for (const s of [1, 2, 2.5, 5, 10]) if (s * sc >= raw * (1 - 1e-9)) { step = s * sc; break; }
  const out = []; for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return out;
}
function tickFmt(ticks) { let d = 0; while (d < 6 && ticks.some((v) => Math.abs(v * Math.pow(10, d) - Math.round(v * Math.pow(10, d))) > 1e-6)) d++;
  return (v) => { const s = v.toFixed(d); return s.startsWith("-") ? MINUS + s.slice(1) : s; }; }
function dashPx(F, it) { const lw = it.lw || 1.5, k = F.k; if (it.dash === "--") return [3.7 * lw * k, 1.6 * lw * k]; if (it.dash === ":") return [1 * lw * k, 1.65 * lw * k]; if (Array.isArray(it.dash)) return it.dash.map((v) => v * lw * k); return []; }
// box: {l, t, r, b} px. o: {items, ylab, ylabPt, tickPt, legPt, legend: "upper right"|"upper left"|null, legNcol, legFace, xmode: "days"|"hours"|"cats",
//   ticks?: [{x, s}], ylim?: (lo, hi) => [lo, hi], xlim?: [a, b], ygrid?: true, xgrid?: true, tickLen?, tickColor?, tickFont?}
function axes(F, box, o) {
  const c = F.c, k = F.k, W = box.r - box.l, H = box.b - box.t;
  // data limits
  let xa = Infinity, xb = -Infinity, ya = Infinity, yb = -Infinity, xsa = null, xsb = null, ysa = null;
  const X = (v) => { if (fin(v)) { xa = Math.min(xa, v); xb = Math.max(xb, v); } }, Y = (v) => { if (fin(v)) { ya = Math.min(ya, v); yb = Math.max(yb, v); } };
  const onR = (it) => it.axis === "right";
  const takeY = (it, fn) => { if (!onR(it)) fn(); };
  for (const it of o.items) {
    if (it.t === "line" || it.t === "scatter") it.x.forEach((x, i) => { if (fin(it.y[i])) { X(x); takeY(it, () => Y(it.y[i])); } });
    else if (it.t === "fill") { it.x.forEach((x, i) => { if (fin(it.lo[i]) && fin(it.hi[i])) { X(x); takeY(it, () => { Y(it.lo[i]); Y(it.hi[i]); }); } }); const xs = it.x.filter((x, i) => fin(it.lo[i])); if (xs.length) { xsa = xsa == null ? xs[0] : Math.min(xsa, xs[0]); xsb = xsb == null ? xs[xs.length - 1] : Math.max(xsb, xs[xs.length - 1]); } }
    else if (it.t === "bars") it.x.forEach((x, i) => { if (!fin(it.y[i])) return; X(x - it.w / 2); X(x + it.w / 2); const b0 = it.base ? it.base[i] || 0 : 0; takeY(it, () => { Y(b0); Y(b0 + it.y[i]); if (b0 === 0) ysa = 0; }); });
    else if (it.t === "vlines") it.x.forEach((x, i) => { if (fin(it.lo[i])) { X(x); takeY(it, () => { Y(it.lo[i]); Y(it.hi[i]); }); } });
    else if (it.t === "hline") takeY(it, () => Y(it.y));
  }
  if (!isFinite(xa)) { xa = 0; xb = 1; } if (!isFinite(ya)) { ya = 0; yb = 1; }
  if (xa === xb) { xa -= 1; xb += 1; } if (ya === yb) { ya -= 0.5; yb += 0.5; }
  let x0 = xa - 0.05 * (xb - xa), x1 = xb + 0.05 * (xb - xa), y0 = ya - 0.05 * (yb - ya), y1 = yb + 0.05 * (yb - ya);
  if (xsa != null && xsa <= xa && x0 < xsa) x0 = xsa; if (xsb != null && xsb >= xb && x1 > xsb) x1 = xsb;   // fill_between: sticky x edges
  if (ysa === 0 && ya >= 0) y0 = 0;                                                                        // bars: sticky at 0
  if (o.xlim) [x0, x1] = o.xlim; if (o.ylim) [y0, y1] = o.ylim(y0, y1, o);
  const px = (v) => box.l + (v - x0) / (x1 - x0) * W, py = (v) => box.b - (v - y0) / (y1 - y0) * H;
  // Optional independent right axis (precip / snow running totals). yright without ylimR still mirrors the left axis (freezing-level panel).
  let y0R = y0, y1R = y1, pyR = null;
  if (o.ylimR || o.items.some(onR)) {
    let yaR = Infinity, ybR = -Infinity, ysaR = null;
    const YR = (v) => { if (fin(v)) { yaR = Math.min(yaR, v); ybR = Math.max(ybR, v); } };
    for (const it of o.items) if (onR(it)) {
      if (it.t === "line" || it.t === "scatter") it.y.forEach(YR);
      else if (it.t === "fill") it.lo.forEach((v, i) => { YR(v); YR(it.hi[i]); });
      else if (it.t === "bars") it.y.forEach((v, i) => { const b0 = it.base ? it.base[i] || 0 : 0; YR(b0); YR(b0 + v); if (b0 === 0) ysaR = 0; });
      else if (it.t === "hline") YR(it.y);
    }
    if (!isFinite(yaR)) { yaR = 0; ybR = 1; } if (yaR === ybR) { yaR -= 0.5; ybR += 0.5; }
    y0R = yaR - 0.05 * (ybR - yaR); y1R = ybR + 0.05 * (ybR - yaR);
    if (ysaR === 0 && yaR >= 0) y0R = 0;
    if (o.ylimR) [y0R, y1R] = o.ylimR(y0R, y1R, o);
    pyR = (v) => box.b - (v - y0R) / (y1R - y0R) * H;
  }
  // ticks
  const tickPt = o.tickPt || 11, tpx = tickPt * k, tl = (o.tickLen == null ? 3.5 : o.tickLen) * k, pad = 3.5 * k, tcol = o.tickColor || K.INK;
  const nb = Math.max(1, Math.min(9, Math.floor(H / k / (tickPt * 2))));
  const yt = (o.yticks ? o.yticks(y0, y1) : niceTicks(y0, y1, nb)).filter((v) => v >= y0 - 1e-9 && v <= y1 + 1e-9), yf = o.yfmt || tickFmt(niceTicks(y0, y1, nb));
  let xt = [];
  if (o.xmode === "cats") xt = o.ticks.filter((t) => t.x >= x0 && t.x <= x1);
  else { for (let t = Math.ceil(x0 / 36e5) * 36e5; t <= x1; t += 36e5) { const h = ptHour(t);
      if (o.xmode === "hours" ? h === 5 || h === 17 : h === 0) xt.push({ x: t, s: o.xmode === "hours" ? `${fmt({ weekday: "short" }).format(t)} ${hourLab(t)}` : dayLab(t) }); } }
  // 12-15 (Benjamin pt4112u "Dates are messed up on pass forecaster again"): every PT day gets its own date label ("Thu 12/17")
  // centred on that day's 12am (midnight) tick. Before, desktop long-range charts (AIFS, GFS: noon-only hour row) put each date at the
  // middle of its day (= noon, right under the 12pm) and kept it only if that day's width beat its own label width + 4, so only the
  // short Fri/Sat labels survived and looked bunched; phones drew every midnight date with no fit check, so they ran together.
  // Now: full dates on one row when they all fit side by side; else full dates staggered over 2 rows; else short dates ("12/17") on one
  // row, then staggered over 2 or 3 rows. A label that would poke past an axis end slides inward instead of being dropped. Hour labels
  // (12am/12pm, or noon only) stay on the top row on desktop when they fit, and rows are a full text line apart.
  // The earlier 12-09 attempt at this (pass-axis-dates-20261209) was never committed or shipped.
  let xtHours = null, dayRows = null, dayRowN = 1, hourRow = false, clockDays = [], clockMids = [];
  if (o.xmode === "days") {
    const clock = []; for (let t = Math.ceil(x0 / 36e5) * 36e5; t <= x1; t += 36e5) clock.push(t);
    clockMids = clock.filter((t) => ptHour(t) === 0).map((t) => px(t));
    c.save(); c.font = o.tickFont || FONT(500, tpx);
    if (!o.narrow) {   // hour row: 12am/12pm when 12 h is wide enough, else noon only when a day is wide enough, else none
      const spanH = (x1 - x0) / 36e5, minGap = 40, pxH = (box.r - box.l) / Math.max(1, spanH);
      let everyT = 0; if (pxH * 12 >= minGap) everyT = 12; else if (pxH * 24 >= minGap) everyT = 24;
      if (everyT) {
        const hrLab = (t) => fmt({ hour: "numeric" }).format(t).replace(" ", "").toLowerCase();
        xtHours = []; let lastX = -1e9;
        for (const t of clock) { const h = ptHour(t), xx = px(t); const want = everyT === 24 ? h === 12 : (h % everyT === 0);
          if (want && xx - lastX > minGap) { xtHours.push({ x: t, s: hrLab(t) }); lastX = xx; } }
        if (!xtHours.length) xtHours = null;
      }
    }
    hourRow = !!xtHours;
    // one candidate per PT day: its midnight tick. A first day whose midnight is before the axis start is labelled at the axis start.
    const mdLab = (ms) => fmt({ month: "numeric", day: "numeric" }).format(ms);
    // days that only fall in the 5% axis margin before the first / after the last data hour are not labelled
    // data hours = line / scatter points and bar centres (a 6 h snow bar is centred 3 h before its step and is 6 h wide, so bar edges reach back before the data)
    let dA = Infinity, dB = -Infinity; const D_ = (v) => { if (fin(v)) { dA = Math.min(dA, v); dB = Math.max(dB, v); } };
    for (const it of o.items) { if (it.t === "line" || it.t === "scatter" || it.t === "bars") (it.x || []).forEach(D_); else if (it.t === "fill" || it.t === "vlines") (it.x || []).forEach(D_); }
    if (!isFinite(dA)) { dA = xa; dB = xb; }
    const inData = clock.filter((t) => t >= dA - 36e5 + 1 && t <= dB + 36e5 - 1);
    const seen = new Set(), cand = [];
    for (const t of (inData.length ? inData : clock)) { const d = ptDate(t); if (seen.has(d)) continue; seen.add(d);
      const mid = clock.find((u) => ptDate(u) === d && ptHour(u) === 0);
      cand.push({ x: mid != null ? mid : t, s: dayLab(t), sh: mdLab(t) }); }
    clockDays = [...new Set((inData.length ? inData : clock).map((t) => dayLab(t)))];
    const gapPx = 6 * k;
    const place = (items, rows, short) => {   // -> placed labels [{x, s, w, row, dx}] (dx = inward slide, px) or null when labels would overlap
      const out = items.map((d, i) => { const s = short ? d.sh : d.s, w = c.measureText(s).width, xx = px(d.x); let dx = 0;
        if (xx - w / 2 < box.l) dx = box.l - (xx - w / 2); else if (xx + w / 2 > box.r) dx = box.r - (xx + w / 2);
        return { x: d.x, s, w, row: i % rows, dx, l: xx + dx - w / 2, r: xx + dx + w / 2 }; });
      for (let j = rows; j < out.length; j++) { const a = out[j - rows], b = out[j]; if (b.l - a.r < gapPx) return null; }
      return out;
    };
    let placed = null;
    for (const [rows, short] of [[1, false], [2, false], [1, true], [2, true], [3, true], [3, false]]) { placed = place(cand, rows, short); if (placed) { dayRowN = rows; break; } }
    if (!placed) { placed = place(cand, 3, true) || cand.map((d, i) => ({ x: d.x, s: d.sh, w: 0, row: i % 3, dx: 0 })); dayRowN = 3; }
    dayRows = placed;
    c.restore();
  }
  // panel, patches (below grid), grid, lines
  c.fillStyle = K.PANEL; c.fillRect(box.l, box.t, W, H);
  c.save(); c.beginPath(); c.rect(box.l, box.t, W, H); c.clip();
  const draw = (it) => drawItem(F, it, px, onR(it) && pyR ? pyR : py);
  for (const it of o.items) if (it.t === "fill" || it.t === "bars") draw(it);
  if (o.yminor) { c.save(); c.strokeStyle = K.GRID; c.globalAlpha = 0.7; c.lineWidth = 0.5 * k; for (const v of o.yminor(y0, y1)) { const yy = py(v); c.beginPath(); c.moveTo(box.l, yy); c.lineTo(box.r, yy); c.stroke(); } c.restore(); }
  c.strokeStyle = K.GRID; c.lineWidth = (o.gridLw || 0.8) * k;
  if (o.ygrid !== false) for (const v of yt) { const yy = py(v); c.beginPath(); c.moveTo(box.l, yy); c.lineTo(box.r, yy); c.stroke(); }
  if (o.xgrid !== false) for (const t of xt) { const xx = px(t.x); c.beginPath(); c.moveTo(xx, box.t); c.lineTo(xx, box.b); c.stroke(); }
  for (const it of o.items) if (it.t !== "fill" && it.t !== "bars" && it.t !== "text" && it.t !== "scatter") draw(it);
  for (const it of o.items) if (it.t === "scatter" || it.t === "text") draw(it);
  c.restore();
  // spines, tick marks, labels
  c.strokeStyle = K.GRID; c.lineWidth = 0.8 * k; c.strokeRect(box.l, box.t, W, H);
  c.strokeStyle = tcol; c.lineWidth = 0.8 * k; c.fillStyle = tcol; c.font = o.tickFont || FONT(500, tpx);
  c.textAlign = "right"; c.textBaseline = "middle"; let yw = 0;
  for (const v of yt) { const yy = py(v); if (tl) { c.beginPath(); c.moveTo(box.l, yy); c.lineTo(box.l - tl, yy); c.stroke(); } const s = yf(v); yw = Math.max(yw, c.measureText(s).width); c.fillText(s, box.l - tl - pad, yy); }
  if (o.yright) {
    const useR = pyR && o.ylimR, ytR = useR ? (o.yticksR ? o.yticksR(y0R, y1R) : niceTicks(y0R, y1R, nb)).filter((v) => v >= y0R - 1e-9 && v <= y1R + 1e-9) : yt;
    const yfR = useR ? (o.yfmtR || tickFmt(niceTicks(y0R, y1R, nb))) : yf, pyTick = useR ? pyR : py, tcolR = o.tickColorR || (useR ? K.INK : tcol);
    c.strokeStyle = tcolR; c.fillStyle = tcolR; c.font = o.tickFont || FONT(500, tpx);
    c.textAlign = "left"; let rw = 0; for (const v of ytR) { const yy = pyTick(v); if (tl) { c.beginPath(); c.moveTo(box.r, yy); c.lineTo(box.r + tl, yy); c.stroke(); } const s = yfR(v); rw = Math.max(rw, c.measureText(s).width); c.fillText(s, box.r + tl + pad, yy); }
    F.rightAxisEnd = Math.max(F.rightAxisEnd || 0, box.r + tl + pad + rw);
    const rlab = o.ylabR || (useR ? null : o.ylab);
    if (rlab) { c.save(); c.font = o.ylabFont || FONT(500, (o.ylabPt || 12) * k); c.fillStyle = tcolR; c.translate(box.r + tl + pad + rw + 4 * k, (box.t + box.b) / 2); c.rotate(Math.PI / 2); c.textAlign = "center"; c.textBaseline = "bottom"; c.fillText(rlab, 0, 0);
      F.rightAxisEnd = Math.max(F.rightAxisEnd || 0, box.r + tl + pad + rw + 4 * k + (o.ylabFont ? parseFontPx(o.ylabFont) : (o.ylabPt || 12) * k));
      c.restore(); }
    c.strokeStyle = tcol; c.fillStyle = tcol; c.font = o.tickFont || FONT(500, tpx); }
  c.textAlign = o.xAlign || "center"; c.textBaseline = "top";
  if (F.footerAxis && F.pendingCredit) {
    F.footerAxis = false;
    const labels = [];
    if (dayRows) {
      const y0 = box.b + tl + pad, lh = Math.ceil(tpx * 1.3) + 2 * k;
      if (hourRow) for (const t of xtHours) labels.push({ s: t.s, y: y0 });
      for (const d of dayRows) labels.push({ s: d.s, y: y0 + (hourRow ? lh : 0) + d.row * lh });
    } else for (const t of xt) labels.push({ s: t.s, y: box.b + tl + pad });
    let bottom = -Infinity;
    for (const l of labels) bottom = Math.max(bottom, l.y + c.measureText(l.s).actualBoundingBoxDescent);
    const credit = F.pendingCredit, axisFont = c.font;
    c.font = FONT(500, 9.5 * F.k); c.textBaseline = "alphabetic";
    const cm = c.measureText(credit.text);
    c.font = axisFont; c.textBaseline = "top";
    // Extend only the bottom of desktop summaries whose date labels reach the source credit.
    // Do this before drawing the labels so their lower edges are not clipped.
    if (labels.length && bottom + 2 > credit.y - cm.actualBoundingBoxAscent) {
      credit.y = Math.ceil(Math.max(labels.reduce((a, l) => Math.max(a, l.y), box.b) + tpx, bottom) + 8 * k + cm.actualBoundingBoxAscent);
      const newH = Math.max(F.H, Math.ceil(credit.y + Math.max(cm.actualBoundingBoxDescent, 0) + 6 * k));
      if (newH > F.H) {
        const old = document.createElement("canvas");
        old.width = F.cv.width; old.height = F.cv.height;
        old.getContext("2d").drawImage(F.cv, 0, 0);
        const keys = ["font", "textAlign", "textBaseline", "fillStyle", "strokeStyle", "lineWidth", "lineCap", "lineJoin", "miterLimit", "lineDashOffset", "globalAlpha", "globalCompositeOperation"];
        const state = keys.map((key) => [key, c[key]]), dash = c.getLineDash();
        F.H = newH;
        F.cv.height = Math.round(F.H * MG_SC);
        c.setTransform(1, 0, 0, 1, 0, 0);
        c.fillStyle = K.BG; c.fillRect(0, 0, F.cv.width, F.cv.height);
        c.drawImage(old, 0, 0);
        c.setTransform(MG_SC, 0, 0, MG_SC, 0, 0);
        for (const [key, value] of state) c[key] = value;
        c.setLineDash(dash);
        old.width = old.height = 0;
        if (F.frz) F.frz.H = F.H;
        for (const axis of window.__mgDateAxis || []) axis.H = F.H;
      }
    }
  }
  if (dayRows) {
    const y0L = box.b + tl + pad, lineH = Math.ceil(tpx * 1.3) + 2 * k, hourAt = new Set((xtHours || []).map((t) => t.x));
    if (hourRow) for (const t of xtHours) { const xx = px(t.x); if (tl) { c.beginPath(); c.moveTo(xx, box.b); c.lineTo(xx, box.b + tl); c.stroke(); } c.fillText(t.s, xx, y0L); }
    for (const t of xt) { if (hourAt.has(t.x)) continue; const xx = px(t.x); if (tl) { c.beginPath(); c.moveTo(xx, box.b); c.lineTo(xx, box.b + tl); c.stroke(); } }
    const yD = y0L + (hourRow ? lineH : 0);
    for (const d of dayRows) c.fillText(d.s, px(d.x) + d.dx, yD + d.row * lineH);
    // read-only hook for the pass date guard: what this axis drew
    (window.__mgDateAxis = window.__mgDateAxis || []).push({ hourRow, rows: dayRowN, hours: (xtHours || []).map((t) => t.s), days: dayRows.map((d) => ({ s: d.s, row: d.row, shifted: !!d.dx })), W: F.W, narrow: !!o.narrow, cvw: F.cv.width,
      drawn: dayRows.map((d) => ({ s: d.s, row: d.row, shifted: !!d.dx, l: px(d.x) + d.dx - d.w / 2, r: px(d.x) + d.dx + d.w / 2, cx: px(d.x) + d.dx, tick: px(d.x), y: yD + d.row * lineH, h: tpx })),
      hoursDrawn: (xtHours || []).map((t) => ({ s: t.s, x: px(t.x), y: y0L })),
      mids: clockMids, dataDays: clockDays, H: F.H, box: { l: box.l, t: box.t, r: box.r, b: box.b } });
  } else {
    for (const t of xt) { const xx = px(t.x); if (tl) { c.beginPath(); c.moveTo(xx, box.b); c.lineTo(xx, box.b + tl); c.stroke(); } c.fillText(t.s, xx, box.b + tl + pad); }
  }
  if (o.ylab) { c.save(); c.font = o.ylabFont || FONT(500, (o.ylabPt || 12) * k); c.fillStyle = K.INK; c.translate(box.l - tl - pad - yw - 4 * k, (box.t + box.b) / 2); c.rotate(-Math.PI / 2); c.textAlign = "center"; c.textBaseline = "bottom"; c.fillText(o.ylab, 0, 0); c.restore(); }
  const leg = null;   // drawn outside the plot by drawPanelAxes / finishLegends
  if (F.snowLegend) F.snowLegend.items = o.legend ? o.items.filter((it) => it.label) : [];
  c.textAlign = "left";
  const g = { px, py, x0, x1, y0, y1, box, leg };
  if (o.after) o.after(F, g);
  return g;
}
function drawItem(F, it, px, py) {
  const c = F.c, k = F.k;
  if (it.t === "line") { c.strokeStyle = it.color; c.globalAlpha = it.alpha == null ? 1 : it.alpha; c.lineWidth = (it.lw || 1.5) * k; c.setLineDash(dashPx(F, it)); c.lineJoin = "round"; c.lineCap = it.dash ? "butt" : "square";
    c.beginPath(); let on = false; it.x.forEach((x, i) => { const v = it.y[i]; if (!fin(v)) { on = false; return; } if (on) c.lineTo(px(x), py(v)); else c.moveTo(px(x), py(v)); on = true; }); c.stroke(); c.setLineDash([]); c.globalAlpha = 1; }
  else if (it.t === "hline") { c.strokeStyle = it.color; c.lineWidth = (it.lw || 1.5) * k; c.setLineDash(dashPx(F, it)); c.lineCap = "butt"; const yy = py(it.y); c.beginPath(); c.moveTo(0, yy); c.lineTo(F.W, yy); c.stroke(); c.setLineDash([]); }
  else if (it.t === "vline") { c.strokeStyle = it.color; c.lineWidth = (it.lw || 1) * k; const xx = px(it.x); c.beginPath(); c.moveTo(xx, 0); c.lineTo(xx, F.H); c.stroke(); }
  else if (it.t === "fill") { c.fillStyle = rgba(it.color, it.alpha); let seg = [];
    const flush = () => { if (seg.length > 1) { c.beginPath(); seg.forEach((i, j) => (j ? c.lineTo(px(it.x[i]), py(it.hi[i])) : c.moveTo(px(it.x[i]), py(it.hi[i])))); for (let j = seg.length - 1; j >= 0; j--) c.lineTo(px(it.x[seg[j]]), py(it.lo[seg[j]])); c.closePath(); c.fill(); } seg = []; };
    it.x.forEach((x, i) => { if (fin(it.lo[i]) && fin(it.hi[i])) seg.push(i); else flush(); }); flush(); }
  else if (it.t === "bars") { c.fillStyle = rgba(it.color, it.alpha); it.x.forEach((x, i) => { const v = it.y[i]; if (!fin(v) || v === 0) return; const b0 = it.base ? it.base[i] || 0 : 0; const xa = px(x - it.w / 2), xb = px(x + it.w / 2), ya = py(b0 + v), yb = py(b0); c.fillRect(xa, Math.min(ya, yb), xb - xa, Math.abs(yb - ya)); }); }
  else if (it.t === "vlines") { c.strokeStyle = it.color; c.lineWidth = (it.lw || 1.5) * k; it.x.forEach((x, i) => { if (!fin(it.lo[i])) return; c.beginPath(); c.moveTo(px(x), py(it.lo[i])); c.lineTo(px(x), py(it.hi[i])); c.stroke(); }); }
  else if (it.t === "scatter") { c.fillStyle = rgba(it.color, it.alpha); const r = Math.sqrt(it.s || 36) / 2 * k; it.x.forEach((x, i) => { if (!fin(it.y[i])) return; c.beginPath(); c.arc(px(x), py(it.y[i]), r, 0, 7); c.fill(); }); }
  else if (it.t === "text") { c.font = FONT(500, (it.pt || 10) * k); c.fillStyle = it.color; c.textAlign = "center"; c.textBaseline = "alphabetic"; it.x.forEach((x, i) => { if (fin(it.y[i])) c.fillText(it.s[i], px(x), py(it.y[i])); }); c.textAlign = "left"; }
}
// 12-31: legends never cover chart data. Widescreen gets one grouped panel to the right;
// narrower screens get a compact, wrapping legend above each panel. Exports use this same canvas.
function legendScreenWide() {
  let w = window.innerWidth;
  try { if (window.self !== window.top) w = window.top.innerWidth; } catch (e) { /* cross-origin frame */ }
  return w > 1100;
}
let legendMeasure = null;
function wrapLegend(c, text, max) {
  const words = String(text).replace(/\s+/g, " ").trim().split(" "), lines = [];
  let line = "";
  const width = (v) => c.measureText(v).width;
  for (let word of words) {
    const next = line ? line + " " + word : word;
    if (width(next) <= max) { line = next; continue; }
    if (line) { lines.push(line); line = ""; }
    while (word.length > 1 && width(word) > max) {
      let n = word.length - 1;
      while (n > 1 && width(word.slice(0, n)) > max) n--;
      lines.push(word.slice(0, n)); word = word.slice(n);
    }
    line = word;
  }
  if (line || !lines.length) lines.push(line);
  return lines;
}
function legendSymbol(F, it, x, y, hl, fs) {
  const c = F.c, k = F.k;
  if (it.t === "fill" || it.t === "bars") { c.fillStyle = rgba(it.color, it.alpha); c.fillRect(x, y - 0.35 * fs, hl, 0.7 * fs); }
  else {
    c.strokeStyle = it.color; c.globalAlpha = it.alpha == null ? 1 : it.alpha;
    c.lineWidth = (it.lw || 1.5) * k; c.setLineDash(dashPx(F, it)); c.lineCap = it.dash ? "butt" : "square";
    c.beginPath(); c.moveTo(x, y); c.lineTo(x + hl, y); c.stroke(); c.setLineDash([]); c.globalAlpha = 1;
  }
}
function aboveLegendLayout(c, items, width, fs) {
  c.font = FONT(500, fs);
  const hl = 1.7 * fs, hp = 0.5 * fs, gap = 1.25 * fs, lh = fs * 1.3;
  const out = []; let x = 0, y = 0, rowH = 0;
  for (const it of items) {
    const textW = c.measureText(String(it.label)).width;
    const natural = Math.min(width, hl + hp + textW);
    if (x > 0 && x + natural > width) { y += rowH + fs * 0.28; x = 0; rowH = 0; }
    const lines = textW <= width - hl - hp + 0.5 ? [String(it.label)] : wrapLegend(c, it.label, Math.max(fs, width - hl - hp));
    const h = lines.length * lh;
    out.push({ it, x, y, lines, h });
    x += natural + gap; rowH = Math.max(rowH, h);
  }
  return { out, fs, hl, hp, lh, pad: Math.ceil(fs * 0.4), h: items.length ? Math.ceil(y + rowH + fs * 1.25) : 0 };
}
function legendGroupTitle(P) {
  if (P.frz || P.kind === "frz") return "Freezing and snow levels";
  const names = { temp: "Temperature", snow: "Snow", snowtot: "Snow", pcp: "Precipitation", wind: "Wind" };
  if (names[P.kind]) return names[P.kind];
  const y = String(P.ylab || "");
  if (y === "\u00b0F") return "Temperature";
  if (y === "mph") return "Wind";
  return y || "Legend";
}
function legendPlan(spec, W, dpi, l, r, legPt, allowSide = true) {
  if (!legendMeasure) legendMeasure = document.createElement("canvas");
  const c = legendMeasure.getContext("2d"), k = dpi / 72;
  const entries = spec.panels.map((P) => {
    const loc = spec.narrow && P.legendN ? P.legendN : P.legend;
    return loc ? P.items.filter((it) => it.label) : [];
  });
  const any = entries.some((a) => a.length);
  const side = any && allowSide && !spec.narrow && legendScreenWide();
  const plan = { mode: side ? "side" : "above", entries, spec, above: [], extra: 0, l, r, r0: r, fs: legPt * k };
  if (side) {
    c.font = FONT(500, plan.fs);
    const pad = Math.round(fsPad(plan.fs));
    const labels = entries.flat().map((it) => c.measureText(String(it.label).replace(/\s+/g, " ").trim()).width);
    const needed = Math.ceil(Math.max(0, ...labels) + plan.fs * 2.2 + 2 * pad + 3);
    const sw = Math.round(Math.min(W * 0.31, Math.max(150 * k, needed)));
    // Add the legend column to the canvas so the plots keep their original width and time labels.
    const hasRight = spec.panels.some((P) => P.yright || P.items.some((it) => it.axis === "right"));
    plan.axisSpace = hasRight ? Math.max(W - r, 0) : Math.max(28, W - r);
    plan.sx = Math.ceil(r + plan.axisSpace);
    plan.sw = sw;
    plan.extraW = Math.max(0, Math.ceil(plan.sx + sw + 16 - W));
    plan.r = r;
  } else {
    plan.above = spec.panels.map((P, i) => aboveLegendLayout(c, entries[i], r - l, (P.legPt || legPt) * k));
    plan.extra = plan.above.reduce((a, b) => a + b.h, 0);
  }
  return plan;
}
function fsPad(fs) { return Math.max(10, fs * 0.95); }
function attachLegends(F, plan) {
  if (plan.extra || plan.extraW) {
    F.H += plan.extra;
    if (plan.extraW) {
      F.W += plan.extraW;
      F.cv.width = Math.round(F.W * MG_SC);
    }
    F.cv.height = Math.round(F.H * MG_SC);
    F.c.setTransform(MG_SC, 0, 0, MG_SC, 0, 0);
    F.c.fillStyle = K.BG; F.c.fillRect(0, 0, F.W, F.H);
  }
  F.lp = plan;
  return plan;
}
function legendOffset(plan, i) {
  let before = 0;
  if (plan.mode !== "side") for (let j = 0; j <= i; j++) before += plan.above[j].h;
  return before;
}
function drawPanelAxes(F, box, P, defaults, i) {
  const plan = F.lp, c = F.c;
  box.r = plan.r;
  let above = null;
  if (plan.mode === "above" && plan.above[i] && plan.above[i].h) {
    const a = plan.above[i], top = box.t - a.h;
    c.save();
    for (const e of a.out) {
      const x = box.l + e.x, y = top + a.pad + e.y;
      legendSymbol(F, e.it, x, y + a.lh / 2, a.hl, a.fs);
      c.font = FONT(500, a.fs); c.fillStyle = K.INK; c.textAlign = "left"; c.textBaseline = "middle";
      e.lines.forEach((line, j) => c.fillText(line, x + a.hl + a.hp, y + (j + 0.5) * a.lh));
    }
    c.restore();
    above = { x: box.l, y: top, w: box.r - box.l, h: a.h };
  }
  const g = axes(F, box, Object.assign({}, defaults, P, defaults.narrow != null ? { narrow: defaults.narrow } : {}, { externalLegend: true }));
  (F.legendBoxes = F.legendBoxes || []).push({ kind: P.kind || (P.frz ? "frz" : ""), box: Object.assign({}, box), legend: above });
  F.cv.__legends = { mode: plan.mode, panels: F.legendBoxes, side: null };
  return g;
}
function parseFontPx(font) { const m = /([0-9.]+)px/.exec(font); return m ? +m[1] : 16; }
function tightenLegendGap(F) {
  const plan = F.lp;
  if (!plan || !plan.extraW || !F.legendBoxes || !F.legendBoxes.length) return;
  const c = F.c, plotR = Math.max(...F.legendBoxes.map((g) => g.box.r));
  // The last time label can extend to the plot edge; keep a small clearance.
  let end = Math.max(plotR + 12, F.rightAxisEnd || 0);
  const newSx = Math.ceil(end + 16);
  const save = Math.floor(plan.sx - newSx);
  if (save <= 2) return;
  const old = document.createElement("canvas");
  old.width = F.cv.width; old.height = F.cv.height;
  old.getContext("2d").drawImage(F.cv, 0, 0);
  F.W -= save; plan.sx -= save;
  if (F.frz) F.frz.W = F.W;
  F.cv.width = Math.round(F.W * MG_SC);
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.fillStyle = K.BG; c.fillRect(0, 0, F.cv.width, F.cv.height);
  c.drawImage(old, 0, 0);
  c.setTransform(MG_SC, 0, 0, MG_SC, 0, 0);
  old.width = old.height = 0;
}
function finishLegends(F) {
  tightenLegendGap(F);
  const plan = F.lp, groups = F.legendBoxes || [];
  if (!plan || plan.mode !== "side" || !groups.length) return;
  const c = F.c, sx = plan.sx, sw = plan.sw;
  const top = groups[0].box.t, bottom = groups[groups.length - 1].box.b;
  const available = bottom - top;
  let fs = plan.fs, content, pad;
  const layout = (size) => {
    const pd = fsPad(size), hl = size * 1.7, hp = size * 0.5, lh = size * 1.28;
    const out = groups.map((g, i) => {
      const items = plan.entries[i] || [];
      if (!items.length) return null;
      c.font = FONT(500, size);
      const rows = items.map((it) => ({ it, lines: wrapLegend(c, it.label, sw - 2 * pd - hl - hp) }));
      const head = size * 1.75;
      const h = head + rows.reduce((a, r) => a + r.lines.length * lh + size * 0.38, 0);
      return { title: legendGroupTitle(plan.spec.panels[i]), rows, head, h };
    });
    return { out, pd, hl, hp, lh };
  };
  // Prefer aligning each group with its chart. Dense comparison charts use a tighter fit.
  let ys = [], aligned = false;
  for (let attempt = 0; attempt < 12; attempt++) {
    content = layout(fs); pad = content.pd;
    ys = []; aligned = true;
    let cursor = top + pad;
    for (let i = 0; i < content.out.length; i++) {
      const g = content.out[i]; if (!g) { ys.push(null); continue; }
      const y = Math.max(groups[i].box.t + pad, cursor);
      ys.push(y); cursor = y + g.h + pad;
      const limit = i + 1 < groups.length ? groups[i + 1].box.t : bottom;
      if (y + g.h > limit - 4) aligned = false;
    }
    if (aligned) break;
    if (fs <= plan.fs * 0.72) break;
    fs *= 0.94;
  }
  if (!aligned) {
    // Fall back to consecutive groups if comparison entries cannot all align with their panels.
    fs = plan.fs;
    for (let attempt = 0; attempt < 30; attempt++) {
      content = layout(fs); pad = content.pd;
      const total = content.out.reduce((a, g) => a + (g ? g.h : 0), 0);
      const count = content.out.filter(Boolean).length;
      if (total + pad * (count + 1) <= available || fs < 6) break;
      fs *= 0.94;
    }
    let cursor = top + pad;
    content.out.forEach((g, i) => {
      if (!g) { ys[i] = null; return; }
      const remaining = content.out.slice(i).reduce((a, q) => a + (q ? q.h + pad : 0), 0);
      ys[i] = Math.max(cursor, Math.min(groups[i].box.t + pad, bottom - remaining));
      cursor = ys[i] + g.h + pad;
    });
  }
  c.save();
  c.beginPath();
  if (c.roundRect) c.roundRect(sx, top, sw, available, 8); else c.rect(sx, top, sw, available);
  c.fillStyle = K.PANEL; c.fill(); c.strokeStyle = K.GRID; c.lineWidth = 1.2; c.stroke();
  let prev = -1;
  content.out.forEach((g, i) => {
    if (!g) return;
    let y = ys[i];
    if (prev >= 0) {
      const previousEnd = ys[prev] + content.out[prev].h;
      const sep = Math.max(previousEnd + 2, y - pad * 0.75);
      c.strokeStyle = K.GRID; c.lineWidth = 1; c.beginPath(); c.moveTo(sx + pad, sep); c.lineTo(sx + sw - pad, sep); c.stroke();
    }
    c.font = FONT(700, fs * 1.05); c.fillStyle = K.ACCENT; c.textAlign = "left"; c.textBaseline = "middle";
    c.fillText(g.title, sx + pad, y + fs * 0.6, sw - 2 * pad);
    y += g.head;
    for (const row of g.rows) {
      legendSymbol(F, row.it, sx + pad, y + content.lh / 2, content.hl, fs);
      c.font = FONT(500, fs); c.fillStyle = K.INK; c.textAlign = "left"; c.textBaseline = "middle";
      row.lines.forEach((line, j) => c.fillText(line, sx + pad + content.hl + content.hp, y + (j + 0.5) * content.lh));
      y += row.lines.length * content.lh + fs * 0.38;
    }
    groups[i].legend = { x: sx, y: ys[i], w: sw, h: g.h };
    prev = i;
  });
  c.restore();
  F.cv.__legends.side = { x: sx, y: top, w: sw, h: available };
}

/* ---------------- figure layouts (meteograms.frame, meteo_suite panels / z500, member_grid, snow_ens) ---------------- */
// single chart, 12 x 6.75 in at 120 dpi = 1440 x 810 (meteograms.frame)
function figFrame(spec) {
  const F = newFig(1440, 810, 120), W = F.W, H = F.H, c = F.c;
  const lp = attachLegends(F, legendPlan(Object.assign({}, spec, { panels: [Object.assign({}, spec.panels[0], { legPt: spec.panels[0].legPt || 9.5 })] }), W, 120, 0.07 * W, 0.98 * W, 9.5));
  c.fillStyle = K.ACCENT; c.fillRect(0.012 * W, (1 - 0.97) * H, 0.0045 * W, 0.105 * H);
  ftext(F, spec.title, 0.024 * W, (1 - 0.965) * H, 800, 20, K.INK);
  ftext(F, spec.sub, 0.024 * W, (1 - 0.905) * H, 600, 12.5, K.ACCENT);
  ftext(F, spec.credit, 0.024 * W, F.H - 0.012 * H, 500, 9.5, K.MUTED, "alphabetic");
  const P = spec.panels[0], off = legendOffset(lp, 0);
  drawPanelAxes(F, { l: 0.07 * W, r: 0.98 * W, t: (1 - 0.83) * H + off, b: (1 - 0.12) * H + off }, P, { tickPt: 11, ylabPt: 12, legPt: 9.5, xmode: spec.hourly ? "hours" : "days" }, 0);
  finishLegends(F);
  return F.cv;
}
// stacked panels (HRRR / RRFS summaries): 12 x h in at 110 dpi; every panel keeps its own time axis (Benjamin 10-30)
// 12-04: phones (chart area < 600 CSS px) get a narrow layout, as in the approved freezing-level phone sample: 640 px wide,
// 470 px wide, ~250 px per panel; the desktop layout is unchanged.
function figPanels(spec) {
  window.__mgDateAxis = [];   // 12-15: per-render record for the pass date guard
  const nr = !!spec.narrow, n = spec.panels.length, hIn = spec.hIn || 13.5;
  // 12-07 (Benjamin t3673u): pass summaries draw widescreen (16:9) on desktop / Studio; phones keep the narrow portrait layout
  const F = nr ? newFig(470, Math.round(152 + n * 255), 110) :   /* 12-15: +22 px for the extra phone date row */ spec.wide ? newFig(1760, 990, 110) : newFig(1320, Math.round(hIn * 110), 110), W = F.W, H = F.H;
  const lp = attachLegends(F, (() => {
    const rr = spec.panels.some((P) => P.yright);
    return legendPlan(spec, W, 110, (nr ? 0.135 : 0.07) * W, (nr ? (rr ? 0.865 : 0.96) : rr ? 0.93 : 0.98) * W, nr ? 7 : 9.5);
  })());
  if (nr) {
    ftext(F, spec.title, 0.03 * W, 10, 800, 10.5, K.INK);
    ftext(F, spec.sub, 0.03 * W, 32, 600, 7.5, K.ACCENT);
    ftext(F, spec.credit, 0.03 * W, F.H - 6, 500, 6.5, K.MUTED, "alphabetic");
  } else {
  ftext(F, spec.title, 0.024 * W, (1 - 0.985) * H, 800, 20, K.INK);
  ftext(F, spec.sub, 0.024 * W, (1 - 0.958) * H, 600, 12, K.ACCENT);
  F.pendingCredit = { text: spec.credit, x: 0.015 * W, y: F.H - 0.006 * H };
  }
  // 12-05: desktop long-range (non-hourly) summaries get a slightly larger gap and bottom margin for the time + day rows; phone/narrow and HRRR hourly are unchanged.
  const timed = !nr && !spec.hourly, gapFrac = nr ? 0.2 : spec.wide ? (timed ? 0.4 : 0.3) : (timed ? 0.20 : 0.12), botFrac = timed ? 0.055 : 0.04;   // 12-07: the 16:9 pass summary keeps the same pixel gap for the two time rows
  const top = nr ? 60 : (1 - 0.94) * H, bot = nr ? H - 66 : (1 - botFrac) * H,   /* 12-15 pt4112u: phones can need a second staggered date row above the credit line */ ah = (bot - top) / (n + gapFrac * (n - 1)), gap = gapFrac * ah;
  const xs = spec.panels.map(() => null); let lo = Infinity, hi = -Infinity;
  for (const P of spec.panels) for (const it of P.items) if (it.x) for (const x of it.x) { lo = Math.min(lo, x - (it.w || 0) / 2); hi = Math.max(hi, x + (it.w || 0) / 2); }
  const xlim = [lo - 0.05 * (hi - lo), hi + 0.05 * (hi - lo)];   // sharex
  const rr = spec.panels.some((P) => P.yright), rEdge = nr ? (rr ? 0.865 : 0.96) : rr ? 0.93 : 0.98;   // 12-04 freezing-level panel: ft labels on both sides
  const lEdge = nr ? 0.135 : 0.07, sz = nr ? { tickPt: 7.5, ylabPt: 7.5, legPt: 7 } : { tickPt: 10, ylabPt: 10, legPt: 9.5 };
  const pans = [];
  spec.panels.forEach((P, i) => {
    const off = legendOffset(lp, i);
    F.footerAxis = !nr && i === n - 1;
    const g = drawPanelAxes(F, { l: lEdge * W, r: rEdge * W, t: top + i * (ah + gap) + off, b: top + i * (ah + gap) + ah + off }, P, Object.assign({}, sz, { xmode: spec.hourly ? "hours" : "days", xlim, narrow: nr }), i);
    pans.push({ kind: P.kind || "", box: g.box, x0: g.x0, x1: g.x1, y0: g.y0, y1: g.y1, hover: P.hover || null, frz: !!P.frz });
  });
  finishLegends(F);
  if (F.pendingCredit) ftext(F, F.pendingCredit.text, F.pendingCredit.x, F.pendingCredit.y, 500, 9.5, K.MUTED, "alphabetic");
  F.cv.__frz = F.frz || null;
  if (pans.length) {
    const times = (spec.panels.find((P) => P.hover && P.hover.x) || {}).hover;
    const x = (times && times.x) || (F.frz && F.frz.x) || [];
    F.cv.__hover = { W, H: F.H, L: pans[0].box.l, R: pans[0].box.r, t: x, f: (times && times.f) || (F.frz && F.frz.x && F.frz.x.map(() => null)), pans,
      t2m: null, t2sd: null, frz: F.frz && F.frz.frz, snow: F.frz && F.frz.snow, elev: F.frz && F.frz.elev, pass: F.frz && F.frz.pass,
      ens: F.frz && F.frz.ens, s6: null, s6x: null, srun: null, pinc: null, prun: null, pstep: null, gust: null, wind: null };
    for (const P of pans) {
      const h = P.hover; if (!h) continue;
      if (h.t2m) { F.cv.__hover.t2m = h.t2m; F.cv.__hover.t2sd = h.t2sd; }
      if (h.s6) { F.cv.__hover.s6 = h.s6; F.cv.__hover.s6x = h.s6x; F.cv.__hover.srun = h.srun; F.cv.__hover.f = h.f || F.cv.__hover.f; }
      if (h.srun && !F.cv.__hover.srun) F.cv.__hover.srun = h.srun;
      if (h.pinc) { F.cv.__hover.pinc = h.pinc; F.cv.__hover.prun = h.prun; F.cv.__hover.pstep = h.pstep; }
      if (h.gust || h.wind) { F.cv.__hover.gust = h.gust; F.cv.__hover.wind = h.wind; }
    }
  }
  return F.cv;
}
// 500 mb height / 850 mb temp: 12 x 9 in at 120 dpi, two panels sharing x
function figZ500(spec) {
  const F = newFig(1440, 1080, 120), W = F.W, H = F.H;
  const lp = attachLegends(F, legendPlan(spec, W, 120, 0.08 * W, 0.98 * W, 9.5));
  ftext(F, spec.title, 0.024 * W, (1 - 0.975) * H, 800, 20, K.INK);
  ftext(F, spec.sub, 0.024 * W, (1 - 0.94) * H, 600, 12, K.ACCENT);
  ftext(F, spec.credit, 0.024 * W, F.H - 0.008 * H, 500, 9.5, K.MUTED, "alphabetic");
  const top = (1 - 0.9) * H, bot = (1 - 0.08) * H, ah = (bot - top) / 2.2;
  let lo = Infinity, hi = -Infinity; for (const P of spec.panels) for (const it of P.items) if (it.x) for (const x of it.x) { lo = Math.min(lo, x); hi = Math.max(hi, x); }
  const xlim = [lo - 0.05 * (hi - lo), hi + 0.05 * (hi - lo)];
  spec.panels.forEach((P, i) => {
    const off = legendOffset(lp, i);
    drawPanelAxes(F, { l: 0.08 * W, r: 0.98 * W, t: top + i * 1.1 * ah + off, b: top + i * 1.1 * ah + ah + off }, P, { tickPt: 10, ylabPt: 10, legPt: 9.5, xmode: "days", xlim }, i);
  });
  finishLegends(F);
  return F.cv;
}
// member grid (member_grid.grid_png): one row per member, CTRL row, MEAN row
const hexRGB = (h) => { const n = parseInt(h.slice(1, 7), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
const RGB = (a) => `rgb(${a[0]},${a[1]},${a[2]})`;
const G_PANEL = [32, 35, 42], G_INK = [244, 242, 238];
const inkFor = (bg) => (0.299 * bg[0] + 0.587 * bg[1] + 0.114 * bg[2] > 150 ? [15, 16, 20] : G_INK);
function shade(v, levels, colors) { if (!fin(v)) return G_PANEL; let i = -1; for (let j = 0; j < levels.length; j++) if (v >= levels[j]) i = j; if (i < 0) return G_PANEL;
  const c = hexRGB(colors[Math.min(i, colors.length - 1)]); return [0, 1, 2].map((q) => Math.trunc(G_PANEL[q] * 0.45 + c[q] * 0.55)); }
function figGrid(g) {   // g: {title, sub, credit, cols: [[a, b]], ctrl: null, M: [[member][col]], fmt, levels, colors, unit, note, legend}
  const tmp = document.createElement("canvas").getContext("2d"), L = (w, s, t) => { tmp.font = FONT(w, s); return tmp.measureText(t).width; };
  const nm = g.M.length, nc = g.cols.length;
  let cw = Math.max(38, 9 + 8 * Math.max(g.fmt(0).length, ...g.M.flat().filter(fin).map((v) => g.fmt(v).length)));
  if (nc <= 14) cw = Math.max(cw, Math.trunc(Math.max(...g.cols.map(([a]) => L(700, 12, a)))) + 12);
  const rh = 19, lw = 74, top = 136, hh = 40;
  const need = Math.max(L(800, 28, g.title), L(700, 14, g.legend), L(500, 14, g.note), L(500, 13, g.credit)) + 56;
  const W = Math.trunc(Math.max(lw + nc * cw + 24, need)), H = top + hh + (nm + 2) * rh + 10 + 8 + 48;
  const F = newFig(W, H, 72), c = F.c;
  const T = (s, x, y, w, px, col, al, bl) => { c.font = FONT(w, px); c.fillStyle = Array.isArray(col) ? RGB(col) : col; c.textAlign = al || "left"; c.textBaseline = bl || "top"; c.fillText(s, x, y); };
  c.fillStyle = K.ACCENT; c.fillRect(14, 16, 6, 101);
  T(g.title, 28, 12, 800, 28, K.INK); T(g.sub, 28, 52, 600, 16, K.ACCENT); T(g.note, 28, 78, 500, 14, K.MUTED); T(g.legend, 28, 100, 700, 14, K.ACCENT);
  const x0 = lw, y0 = top;
  g.cols.forEach(([a, b], j) => { let run = 1; while (j + run < nc && g.cols[j + run][0] === a) run++;
    const first = j === 0 || g.cols[j - 1][0] !== a;
    if (first && (run * cw >= L(700, 12, a) + 6 || !b)) T(a, x0 + j * cw + 3, y0 + 2, 700, 12, K.INK);
    if (b) T(b, x0 + j * cw + cw / 2, y0 + 20, 500, 11, K.MUTED, "center"); });
  T(g.unit, lw - 8, y0 + 20, 700, 12, K.ACCENT, "right");
  let y = y0 + hh;
  const row = (label, vals, y, labFill, bold, outline) => {
    T(label, lw - 8, y + rh / 2, bold ? 800 : 600, 12, labFill, "right", "middle");
    vals.forEach((v, j) => { const x = x0 + j * cw, bg = shade(v, g.levels, g.colors); c.fillStyle = RGB(bg); c.fillRect(x, y, cw, rh);
      if (fin(v)) T(g.fmt(v), x + cw / 2, y + rh / 2 + 0.5, bold ? 800 : 600, 12, inkFor(bg), "center", "middle"); });
    if (outline) { c.strokeStyle = outline; c.lineWidth = 2; c.strokeRect(x0 + 1, y + 1, nc * cw - 2, rh - 2); }
    c.fillStyle = K.GRID; for (let j = 1; j < nc; j++) if (g.cols[j][0] !== g.cols[j - 1][0]) c.fillRect(x0 + j * cw, y, 1, rh);
  };
  const refTag = g.refTag || "IFS";
  if (g.ref) row(refTag, g.ref, y, REF_COLOR, true, REF_COLOR);
  else { const hasRef = g.legend.startsWith(refTag + " ="); T(hasRef ? refTag : "CTRL", lw - 8, y + rh / 2, 800, 12, hasRef ? REF_COLOR : K.ACCENT, "right", "middle");
    c.fillStyle = K.PANEL; c.fillRect(x0, y, nc * cw, rh); c.strokeStyle = K.ACCENT; c.lineWidth = 2; c.strokeRect(x0 + 1, y + 1, nc * cw - 2, rh - 2);
    T(g.ctrlNote, x0 + 10, y + rh / 2, 600, 12, K.MUTED, "left", "middle"); }
  y += rh;
  for (let m = 0; m < nm; m++) { row(String(m + 1), g.M[m], y, K.MUTED); y += rh; if ((m + 1) % 10 === 0 && m + 1 < nm) { c.fillStyle = K.BG; c.fillRect(x0, y - 2, nc * cw, 2); } }
  y += 8; c.fillStyle = K.INK; c.fillRect(x0, y - 6, nc * cw, 2);
  const mean = g.cols.map((_, j) => nanmean(g.M.map((r) => r[j])));
  row("MEAN", mean, y, K.INK, true, K.INK);
  T(g.credit, 28, H - 30, 500, 13, K.MUTED);
  return F.cv;
}
// snow totals by member (snow_ens.snow_ens_png): 12 h columns, CTRL / members / MEAN / chance rows, member-spread chart below
const SN_LEVELS = [0.1, 0.5, 1, 2, 3, 4, 6, 8, 10, 12, 15, 18, 24, 30, 36];
// 11-03 (Benjamin t2189u "a cooler scale that is in line with snow and cold"): cool snow scale, no greens / yellows / reds:
// dim steel blue (trace) -> blues -> light blues -> white near 10 in -> lavender -> purples for the big totals; spread band ice blue
const SN_COLORS = ["#22344a", "#244a6e", "#285f93", "#2f77b6", "#3f91d3", "#62ade6", "#8cc6f1", "#b7dcf7", "#e4f2fd", "#d6cdf3", "#bca9ea", "#a086dd", "#8566cc", "#6a49b5", "#523196"];
const SN_THRESH = [1, 3, 6, 12], SN_BAND = "#7fc4f2";
function figSnowEns(g) {   // g: {title, sub, credit, x: [ms], f: [h], A: [[member values per step]] (members x steps), every: 12}
  const every = 12, ci = g.f.map((f, i) => i).filter((i) => g.f[i] && g.f[i] % every === 0), nc = ci.length, nm = g.A.length;
  const G = g.A.map((a) => ci.map((i) => a[i])), mean = ci.map((_, j) => nanmean(G.map((r) => r[j])));
  const prob = SN_THRESH.map((t) => ci.map((_, j) => { const v = G.map((r) => r[j]).filter(fin); return v.length ? 100 * v.filter((x) => x >= t).length / v.length : 0; }));
  const lt = ci.map((i) => g.x[i]), cw = 40, rh = 18, lw = 86, top = 150, hh = 38, W = lw + nc * cw + 26, chartH = 330;
  const rows = 1 + nm + 1 + SN_THRESH.length, gy0 = top + hh, gy1 = gy0 + rows * rh + 3 * 6, H = gy1 + 24 + chartH + 44;
  const F = newFig(W, H, 72), c = F.c;
  const T = (s, x, y, w, px, col, al, bl) => { c.font = FONT(w, px); c.fillStyle = Array.isArray(col) ? RGB(col) : col; c.textAlign = al || "left"; c.textBaseline = bl || "top"; c.fillText(s, x, y); };
  const fill = (v) => (!fin(v) || v < SN_LEVELS[0] ? G_PANEL : hexRGB(SN_COLORS[Math.min(SN_LEVELS.filter((l) => v >= l).length - 1, SN_COLORS.length - 1)]));
  const sfmt = (v) => (!fin(v) || v < SN_LEVELS[0] ? "" : v < 9.95 ? v.toFixed(1) : v.toFixed(0));
  c.fillStyle = K.ACCENT; c.fillRect(14, 16, 6, 113);
  T(g.title, 28, 12, 800, 28, K.INK); T(g.sub, 28, 52, 600, 16, K.ACCENT);
  T(g.desc || "Run-total snow at 10:1 from each member's snowfall (water equivalent x 10), inches, every 12 h", 28, 78, 500, 14, K.MUTED);
  const refTag = g.refTag || "IFS";
  T(g.refRun ? `${refTag} = ${g.refDesc}  \u00b7  rows 1-${nm} = members  \u00b7  MEAN = mean  \u00b7  \u2265 rows = % of members at or above`
    : `CTRL = control run  \u00b7  rows 1-${nm} = members  \u00b7  MEAN = ensemble mean  \u00b7  \u2265 rows = % of members at or above`, 28, 100, 700, 13, K.ACCENT);
  const kx = W - 22 - SN_LEVELS.length * 30, ky = 124, kw = 30;
  SN_LEVELS.forEach((lv, k) => { c.fillStyle = SN_COLORS[k]; c.fillRect(kx + k * kw, ky, kw - 1, 13); T(lv >= 1 ? String(lv) : lv.toFixed(1).replace(/^0/, ""), kx + k * kw, ky - 3, 600, 11, K.MUTED, "left", "bottom"); });
  T("in", kx - 6, ky + 6, 700, 12, K.ACCENT, "right", "middle");
  const x0 = lw, dOf = (t) => ptDate(t);
  lt.forEach((t, j) => { const run = lt.slice(j).filter((u) => dOf(u) === dOf(t)).length;
    if ((j === 0 || dOf(lt[j - 1]) !== dOf(t)) && run * cw >= (c.font = FONT(700, 12), c.measureText(dayLab(t)).width) + 4) T(dayLab(t), x0 + j * cw + 3, top + 2, 700, 12, K.INK);
    T(hourLab(t).replace(" ", "").toLowerCase(), x0 + j * cw + cw / 2, top + 20, 500, 11, K.MUTED, "center"); });
  T("inches", lw - 8, top + 20, 700, 12, K.ACCENT, "right");
  const newday = lt.map((t, j) => j).filter((j) => j > 0 && dOf(lt[j]) !== dOf(lt[j - 1]));
  const row = (label, vals, y, lab, bold, outline, txt, col) => {
    T(label, lw - 8, y + rh / 2, bold ? 800 : 600, 12, lab, "right", "middle");
    vals.forEach((v, j) => { const x = x0 + j * cw, bg = (col || fill)(v); c.fillStyle = RGB(bg); c.fillRect(x + 1, y + 1, cw - 2, rh - 2);
      const s = (txt || sfmt)(v); if (s) T(s, x + cw / 2, y + rh / 2 + 0.5, bold ? 800 : 600, 11, inkFor(bg), "center", "middle"); });
    if (outline) { c.strokeStyle = outline; c.lineWidth = 2; c.strokeRect(x0 + 1, y + 1, nc * cw - 2, rh - 2); }
    c.fillStyle = bold ? K.INK : K.GRID; for (const j of newday) c.fillRect(x0 + j * cw, y, 1, rh);
  };
  let y = gy0;
  const refC = g.ref ? ci.map((i) => g.ref[i]) : null;
  if (refC && refC.some(fin)) row(refTag, refC, y, REF_COLOR, true, REF_COLOR);
  else { T(g.refRun ? refTag : "CTRL", lw - 8, y + rh / 2, 800, 12, g.refRun ? REF_COLOR : K.ACCENT, "right", "middle");
    c.fillStyle = K.PANEL; c.fillRect(x0, y, nc * cw, rh); c.strokeStyle = K.ACCENT; c.lineWidth = 2; c.strokeRect(x0 + 1, y + 1, nc * cw - 2, rh - 2);
    T(g.ctrlNote, x0 + 10, y + rh / 2, 600, 11, K.MUTED, "left", "middle"); }
  y += rh + 6;
  for (let m = 0; m < nm; m++) { row(String(m + 1), G[m], y, K.MUTED); y += rh; if ((m + 1) % 10 === 0 && m + 1 < nm) { c.fillStyle = K.BG; c.fillRect(x0, y - 1, nc * cw, 3); } }
  y += 6; row("MEAN", mean, y, K.INK, true, K.INK); y += rh + 6;
  const blue = hexRGB("#9fb4ff"), pcol = (p) => (!p ? G_PANEL : [0, 1, 2].map((q) => Math.trunc(G_PANEL[q] + (blue[q] - G_PANEL[q]) * (0.25 + 0.75 * p / 100))));
  SN_THRESH.forEach((t, i) => { row(`\u2265 ${t} in`, prob[i], y, "#b8c6ff", false, null, (v) => (v ? `${v.toFixed(0)}%` : ""), pcol); y += rh; });
  // member spread chart on the same columns (x = column index), 100 dpi
  T("Member spread", 28, gy1 + 4, 800, 15, K.INK);
  const oy = gy1 + 24, xs = g.f.map((f) => (f - every) / every), keep = xs.map((x) => x >= -1);
  const q = [0.1, 0.25, 0.5, 0.75, 0.9].map((p) => g.f.map((_, i) => pct(g.A.map((a) => a[i]), p))), mu = g.f.map((_, i) => nanmean(g.A.map((a) => a[i])));
  const sel = (a) => a.map((v, i) => (keep[i] ? v : null)), last = (a) => a.filter(fin).pop() || 0;
  const sub = { W, H: chartH, k: 100 / 72, c, snowLegend: {} };
  c.save(); c.translate(0, oy);
  const box = { l: x0 - cw / 2, r: x0 - cw / 2 + (nc + 0.5) * cw, t: chartH * (1 - 0.93), b: chartH * (1 - 0.13) };
  const qmax = Math.max(...q[4].filter(fin), 0);
  const ax = axes(sub, box, { tickPt: 9, tickLen: 0, tickColor: K.MUTED, tickFont: FONT(600, 9 * sub.k), ylab: g.ylab || "inches (10:1)", ylabFont: FONT(600, 10 * sub.k), legPt: 9, legend: "upper left", legNcol: 5, legFace: K.BG,
    xmode: "cats", xAlign: "left", xgrid: false, gridLw: 0.7, ticks: [...((newday[0] == null ? nc : newday[0]) >= 2 ? [0] : []), ...newday].map((j) => ({ x: j - 0.5, s: fmt({ weekday: "short", day: "numeric" }).format(lt[j]).replace(/(\d+) (\w+)/, "$2 $1") })),
    xlim: [-1, nc - 0.5], ylim: () => [0, Math.max(1, qmax * 1.12)],
    items: [{ t: "fill", x: xs, lo: sel(q[0]), hi: sel(q[4]), color: SN_BAND, alpha: 0.22, label: "10-90% of members" },
      { t: "fill", x: xs, lo: sel(q[1]), hi: sel(q[3]), color: SN_BAND, alpha: 0.45, label: "25-75%" },
      ...newday.map((j) => ({ t: "vline", x: j - 0.5, color: K.GRID, lw: 0.8 })),
      { t: "line", x: xs, y: sel(q[2]), color: SN_BAND, lw: 2, label: `Median  ${last(q[2]).toFixed(1)} in` },
      { t: "line", x: xs, y: sel(mu), color: K.INK, lw: 2.6, label: `Mean  ${last(mu).toFixed(1)} in` },
      { t: "line", x: xs, y: sel(q[4]), color: SN_BAND, lw: 0.8, alpha: 0.8 }] });
  c.restore();
  T(g.credit, 28, H - 30, 500, 13, K.MUTED);
  const spread = { kind: "snow", ylab: "Member spread", legend: "upper left", items: sub.snowLegend.items || [] };
  const wide = legendScreenWide();
  const fs = 9 * sub.k;
  const above = aboveLegendLayout(c, spread.items, Math.max(80, box.r - box.l), fs);
  const sideW = Math.round(Math.max(190, ...spread.items.map((it) => { c.font = FONT(500, fs); return c.measureText(it.label).width + fs * 2.2 + 30; })));
  const extraW = wide ? sideW + 16 : 0, extraH = wide ? 0 : above.h;
  const old = document.createElement("canvas");
  old.width = F.cv.width; old.height = F.cv.height;
  old.getContext("2d").drawImage(F.cv, 0, 0);
  F.W = W + extraW; F.H = H + extraH;
  F.cv.width = Math.round(F.W * MG_SC); F.cv.height = Math.round(F.H * MG_SC);
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.fillStyle = K.BG; c.fillRect(0, 0, F.cv.width, F.cv.height);
  const cut = Math.round(oy * MG_SC);
  if (wide) c.drawImage(old, 0, 0);
  else {
    c.drawImage(old, 0, 0, old.width, cut, 0, 0, old.width, cut);
    c.drawImage(old, 0, cut, old.width, old.height - cut, 0, cut + extraH * MG_SC, old.width, old.height - cut);
  }
  c.setTransform(MG_SC, 0, 0, MG_SC, 0, 0);
  old.width = old.height = 0;
  const actual = { l: box.l, r: box.r, t: oy + box.t + extraH, b: oy + box.b + extraH };
  F.lp = { mode: wide ? "side" : "above", entries: [spread.items], spec: { panels: [spread] }, fs, sx: W + 4, sw: sideW, above: [above] };
  let legendBox = null;
  if (!wide) {
    c.save();
    for (const e of above.out) {
      const x = box.l + e.x, y = oy + e.y + above.pad;
      legendSymbol(sub, e.it, x, y + above.lh / 2, above.hl, fs);
      c.font = FONT(500, fs); c.fillStyle = K.INK; c.textAlign = "left"; c.textBaseline = "middle";
      e.lines.forEach((line, j) => c.fillText(line, x + above.hl + above.hp, y + (j + 0.5) * above.lh));
    }
    c.restore();
    legendBox = { x: box.l, y: oy, w: box.r - box.l, h: extraH };
  }
  F.legendBoxes = [{ kind: "snow", box: actual, legend: legendBox }];
  F.cv.__legends = { mode: F.lp.mode, panels: F.legendBoxes, side: null };
  // Symbols use the same scale as the lower chart.
  const originalK = F.k; F.k = sub.k; finishLegends(F); F.k = originalK;
  return F.cv;
}

/* ---------------- product builders (titles, colours, legends as in meteo_suite.py) ---------------- */
const runTime = (c) => Date.UTC(+c.slice(0, 4), +c.slice(4, 6) - 1, +c.slice(6, 8), +c.slice(8));
const ampm = (t) => hourLab(t);   // "5 PM"
// old run line: "ECMWF ENS 0.25°, 50 members, 00Z run 10-23-26 (5 PM PT)"
const runLine = (sec, c, every) => { const t = runTime(c); return `${sec.rl}, ${c.slice(8)}Z run ${fmt({ month: "numeric", day: "numeric", year: "2-digit" }).format(t).replace(/\//g, "-")} (${ampm(t)} PT)` + (every ? `, every ${every} h` : ""); };
// old caption: "EPS 00Z run 10-23 (5 PM PT)"
const capRun = (sec, c) => { const t = runTime(c); return `${sec.tag} ${c.slice(8)}Z run ${fmt({ month: "numeric", day: "numeric" }).format(t).replace("/", "-")} (${ampm(t)} PT)`; };   // 11-02: PT date (00Z 11-2 = 4 PM PT 11-1)
const menuRun = (m, c) => { const rk = runsOf(m).indexOf(c), t = runTime(c), md = fmt({ month: "numeric", day: "numeric" }).format(t).replace("/", "-"), short = m === "eps" && ["06", "18"].includes(c.slice(8, 10));
  return (rk === 0 ? "Latest: " : rk === 1 ? "Previous: " : rk > 1 ? "Older: " : "") + `${c.slice(8)}Z ${md} (${ampm(t)} PT)` + (m === "eps" ? (short ? "  \u00b7  to 144 h" : "  \u00b7  to 360 h") : ""); };
const mrLabel = (c) => `${c.slice(8)}Z ${+c.slice(4, 6)}/${+c.slice(6, 8)}`;
const SHADES = ["#b5b7bb", "#8c8f95", "#6c6f75"];
const floor0 = (top) => (lo, hi) => [0, Math.max(hi, top == null ? 0.25 : top)];
const bottom0 = (lo, hi) => [0, hi];
function membersItems(S_, color, lw, alpha, meanLabel) {   // meteo_suite.members(): member lines, mean (white, 3), median (orange dashed)
  return [{ t: "multi", S: S_, color, lw: lw || 0.8, alpha: alpha == null ? 0.55 : alpha },
    { t: "line", x: S_.x, y: colStat(S_, nanmean), color: K.MEAN, lw: 3, label: meanLabel || "Mean" },
    { t: "line", x: S_.x, y: colStat(S_, (a) => pct(a, 0.5)), color: K.WARM, lw: 1.8, dash: "--", label: "Median" }];
}
const expand = (items) => items.flatMap((it) => (it.t === "multi" ? it.S.m.map((y) => ({ t: "line", x: it.S.x, y, color: it.color, lw: it.lw, alpha: it.alpha })) : [it]));
function bandsItems(x, A, color, label) {   // meteo_suite.bands(): A = members x steps
  const q = [0.1, 0.25, 0.5, 0.75, 0.9].map((p) => x.map((_, i) => pct(A.map((a) => a[i]), p)));
  return [{ t: "fill", x, lo: q[0], hi: q[4], color, alpha: 0.18, label: `${label} 10-90%` }, { t: "fill", x, lo: q[1], hi: q[3], color, alpha: 0.38, label: `${label} 25-75%` },
    { t: "line", x, y: q[2], color, lw: 2.6, label: `${label} median` }];
}
// Deterministic reference row / line where the ensemble control used to be (the open ENS / AIFS ENS files have no control member),
// matched by valid time.
// 11-02 (Benjamin 10:32 AM "make the lower res euro the baseline on the meteograms"): EPS uses ECMWF IFS 0.25 deg (HRES, same grid).
// 12-17 (Benjamin t4185u "Use deterministic AIFS in AIFS meteograms like Kuchera"): AIFS ENS uses deterministic ECMWF AIFS 0.25 deg.
const REF_COLOR = "#4fd1ff";
const REF_BY_MODEL = {
  eps:  { model: "ifs",  tag: "IFS",  label: "ECMWF IFS 0.25\u00b0",  kind: "deterministic (HRES)", ensName: "EPS",      openName: "ENS" },
  aens: { model: "aifs", tag: "AIFS", label: "ECMWF AIFS 0.25\u00b0", kind: "deterministic",        ensName: "AIFS ENS", openName: "AIFS ENS" },
};
async function refSeries(m, town, ec) {
  const cfg = REF_BY_MODEL[m];
  if (!cfg || !S.man || !S.man.models || !S.man.models[cfg.model]) return null;
  for (const c of runsOf(cfg.model).filter((r) => r <= ec)) { let D = null; try { D = await ptsSeries(cfg.model, c); } catch (e) { D = null; }
    const T = D && townSeries(D, town.pt.n); if (T) return { T, c, init: runTime(c), same: c === ec, cfg }; }
  return null;
}
// "ECMWF IFS 0.25° deterministic (HRES) 00Z run 11-1 (4 PM PT), 0-360 h, same run time as the EPS"
const refDesc = (R) => `${R.cfg.label} ${R.cfg.kind} ${R.c.slice(8)}Z run ${fmt({ month: "numeric", day: "numeric" }).format(R.init).replace("/", "-")} (${ampm(R.init)} PT), 0-${R.T.f[R.T.f.length - 1]} h, ${R.same ? `same run time as the ${R.cfg.ensName}` : `newest ${R.cfg.tag} run before this ${R.cfg.ensName} run`}`;
function refVal(R, key, x, since) {   // value at valid time x; since (ms): amount accumulated after that time (run totals)
  if (!R || !R.T[key]) return null; const T = R.T, at = (t) => { if (t === R.init) return 0; const i = T.x.indexOf(t); return i < 0 || !fin(T[key][i]) ? null : T[key][i]; };
  const v = at(x); if (v == null) return null; if (since == null) return v; if (since < R.init) return null; const b = at(since); return b == null ? null : Math.max(0, v - b);
}
const refGust6 = (R, x) => { const a = refVal(R, "gust", x), b = refVal(R, "gust", x - 3 * 36e5); return a == null ? null : b == null ? a : Math.max(a, b); };   // IFS gust: max of the last 1 h (to F+90) / 3 h (F+93-144) at each step, like the EPS
const refLine = (R, xs, f) => { const y = xs.map(f); return y.some(fin) ? [{ t: "line", x: xs, y, color: REF_COLOR, lw: 2.4, label: `${R.cfg.label} ${R.c.slice(8)}Z ${fmt({ month: "numeric", day: "numeric" }).format(R.init).replace("/", "-")}` }] : []; };
// 12-14: member Kuchera run totals from member snowfall (sf, inches at 10:1) and member Kuchera ratio (kr) on the same steps.
// A step whose ratio is missing uses the next step's ratio (end of the period); a member with snow but no ratio stops there.
function kuchSeries(S_, KR) {
  const at = new Map(KR.f.map((f, i) => [f, i]));
  const m = S_.m.map((a, r) => { const kr = KR.m[r] || []; let tot = 0, prev = 0, ok = true;
    return S_.f.map((f, i) => { if (!ok) return null; const v = a[i]; if (!fin(v)) return null;
      let q = at.has(f) ? kr[at.get(f)] : null;
      if (!fin(q)) { const nx = KR.f.findIndex((g) => g > f); q = nx >= 0 ? kr[nx] : null; }
      const inc = Math.max(0, v - prev) / 10; prev = v;
      if (!fin(q)) { if (inc > 0) { ok = false; return null; } return tot; }
      tot += inc * q; return tot; }); });
  return { x: S_.x, f: S_.f, m };
}
function withZero(S_, c) { return { x: [runTime(c), ...S_.x], f: [0, ...S_.f], m: S_.m.map((a) => [0, ...a]) }; }   // run totals start at 0
function roll(S_, h) {   // running h-hour total from a run-total series
  return { x: S_.x, f: S_.f, m: S_.m.map((a) => S_.f.map((s, i) => { if (s < h) return null; const j = S_.f.indexOf(s - h); if (j < 0) return null; return fin(a[i]) && fin(a[j]) ? Math.max(0, a[i] - a[j]) : null; })) };
}
function daily(S_, fn) {   // per PT day (only days with >= 4 values), members kept: {days: [ms noon-ish label time], v: members x days}
  const groups = new Map(); S_.x.forEach((x, i) => { if (!S_.f[i]) return; const d = ptDate(x); if (!groups.has(d)) groups.set(d, []); groups.get(d).push(i); });
  const days = [], idx = []; for (const [d, ii] of groups) { const ok = ii.filter((i) => S_.m.some((a) => fin(a[i]))); if (ok.length >= 4) { days.push(d); idx.push(ok); } }
  const noon = days.map((d) => { const [mo, da, yr] = d.split("/").map(Number); const g = Date.UTC(yr, mo - 1, da, 19); return g; });   // ~noon PT
  return { days, noon, v: S_.m.map((a) => idx.map((ii) => { const v = ii.map((i) => a[i]).filter(fin); return v.length ? fn(...v) : null; })) };
}
const memEmpty = (sec, what) => ({ empty: ["Not generated yet", `${what} need the ensemble members at each town. They are stored from the first ${sec.label} run encoded after 10-30 evening, at 47 places (the old site's towns, the mountain passes and a few more). Check back after the next ${sec.label} run.`], sug: "mem" });


function membersAtTimes(S_, x) {   // align member rows to the mean series' valid times (within 2 h)
  if (!S_ || !S_.m || !S_.x || !x || !x.length) return null;
  const idx = x.map((tm) => { let b = 0; for (let i = 1; i < S_.x.length; i++) if (Math.abs(S_.x[i] - tm) < Math.abs(S_.x[b] - tm)) b = i; return Math.abs(S_.x[b] - tm) <= 2 * 36e5 ? b : -1; });
  if (idx.every((i) => i < 0)) return null;
  const A = S_.m.map((row) => idx.map((i) => (i < 0 ? null : row[i])));
  return A.some((row) => row.some(fin)) ? A : null;
}
function withBands(items, S_, x, color, label) {   // 10-90 / 25-75 fills behind the HRRR-style mean line / fill
  const A = membersAtTimes(S_, x); if (!A) return items;
  return [...bandsItems(x, A, color, label).filter((it) => it.t === "fill"), ...items];
}
function relabelItem(items, from, to) { return items.map((it) => (it.label === from ? Object.assign({}, it, { label: to }) : it)); }
function sdFill(x, mean, sd, color) {
  return { t: "fill", x, lo: mean.map((v, i) => (v == null ? null : v - (sd[i] || 0))), hi: mean.map((v, i) => (v == null ? null : v + (sd[i] || 0))), color, alpha: 0.22, label: "\u00b11 spread" };
}
// 12-04 (Benjamin, approved sample + t3615u "Hrrr, RRFS, eps, ecmwf"): freezing-level panel on pass Surface Summaries.
// Blue = model 0°C height, light blue = snow level (approx., freezing - 1,000 ft), bold dashed white = pass summit, labelled
// at both ends; values every 12 h (00/12Z, nearest 100 ft) just above the line; 250 ft grid, numbers every 1,000 ft both sides.
// Drag / hover / press-and-hold readout on the page (bindFrzReadout). Not GFS / AIFS / AIFS ENS.
const FRZ_SECS = new Set(["hrrr", "rrfs", "gfs", "ifs", "aifs"]);   // ifs / aifs: derived "frzp" (12-04 t3615u); never GFS / EPS / AIFS ENS
// Pass summit elevations, ft (same table as viewer.js PASS_ELEV: WSDOT MountainPass feed, DriveBC summits)
const PASS_ELEV = { Snoqualmie: 3022, Stevens: 4061, White: 4500, Chinook: 5430, Blewett: 4102, Sherman: 5575, Satus: 3107, Harts: 6200,
                    "Mt. Baker Ski Area": 4300, Wauconda: 4310, Disautel: 3252, Coquihalla: 4081, Allison: 4403, Duffey: 4199 };
const FRZ_SNOW_OFFSET = 1000, FRZ_EVERY = 12;
const ft100 = (v) => (Math.round(v / 100) * 100).toLocaleString("en-US");
const ftInt = (v) => Math.round(v).toLocaleString("en-US");
function frzRange(arrs, elev) {
  let lo = elev - 3000, hi = elev + 3000;
  for (const a of arrs) for (const v of a || []) if (fin(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  lo = Math.max(0, lo); return [lo, hi + Math.max(200, 0.06 * (hi - lo))];
}
function haloText(F, s, x, y, color, pt, align, base) {
  const c = F.c, k = F.k; c.font = FONT(700, pt * k); c.textAlign = align; c.textBaseline = base;
  c.lineJoin = "round"; c.lineWidth = 3.2 * k; c.strokeStyle = K.PANEL; c.strokeText(s, x, y); c.fillStyle = color; c.fillText(s, x, y);
  const w = c.measureText(s).width, h = pt * k, x0 = align === "left" ? x : align === "right" ? x - w : x - w / 2, y0 = base === "bottom" ? y - h : y;
  return { x: x0, y: y0, w, h };
}
// x: valid ms, frz: ft per step; ens: {p10, p25, p75, p90} (ft) for EPS. Returns a figPanels panel or null.
function frzPanel(x, frz, pname, ens, pv, snwlvl) {
  const elev = PASS_ELEV[pname]; if (!elev || !frz || !frz.some(fin)) return null;
  const hasTrueSnw = !!(snwlvl && snwlvl.some(fin));
  const snow = MeteoMath.snowLevelSeries(frz, snwlvl), passLab = `${pname} ${elev.toLocaleString("en-US")} ft`;
  const items = [];
  if (ens && ens.p10) items.push({ t: "fill", x, lo: ens.p10, hi: ens.p90, color: K.COLD, alpha: 0.16, label: "Freezing 10\u201390%" });
  if (ens && ens.p25) items.push({ t: "fill", x, lo: ens.p25, hi: ens.p75, color: K.COLD, alpha: 0.3, label: "Freezing 25\u201375%" });
  if (pv && !pv.pr) items.push({ t: "line", x, y: x.map(() => null), color: K.COLD, lw: 2, dash: "--", alpha: 0.75, label: `Freezing level, ${pv.tag}: none in that run` });   // older IFS / AIFS runs were encoded before the frzp field
  const pvSnwY = pv && pv.snw ? pv.snw.y : (pv && pv.pr ? pv.pr.y.map((v) => Math.max(0, v - FRZ_SNOW_OFFSET)) : null);
  const pvSnwX = pv && pv.snw ? pv.snw.x : (pv && pv.pr ? pv.pr.x : null);
  if (pv && pv.pr) items.push({ t: "line", x: pvSnwX, y: pvSnwY, color: K.SNOW, lw: 1.5, dash: "--", alpha: 0.6, label: `Snow level, ${pv.tag}` },
    { t: "line", x: pv.pr.x, y: pv.pr.y, color: K.COLD, lw: 2, dash: "--", alpha: 0.6, label: `Freezing level, ${pv.tag}` });
  items.push({ t: "line", x, y: snow, color: K.SNOW, lw: 1.7, label: hasTrueSnw ? "Snow level (wet-bulb)" : "Snow level (approx.)" },
    { t: "line", x, y: frz, color: K.COLD, lw: 2.5, label: ens ? "Freezing level (ens. mean)" : "Freezing level" },
    { t: "hline", y: elev, color: K.INK, lw: 2.8, dash: [7, 4], label: passLab });
  const rng = frzRange([frz, snow, ens && ens.p10, ens && ens.p90, pv && pv.pr && pv.pr.y, pvSnwY], elev);
  const steps = (y0, y1, d) => { const out = []; for (let v = Math.ceil(y0 / d - 1e-9) * d; v <= y1 + 1e-9; v += d) out.push(v); return out; };
  // key in the top corner the lines use least; if both corners are used, the axis grows so the key sits above the lines
  const xs = (t) => (t - x[0]) / Math.max(1, x[x.length - 1] - x[0]);
  const busy = (a, b, top) => x.reduce((n, t, i) => n + (fin(frz[i]) && frz[i] > top && xs(t) >= a && xs(t) <= b ? 1 : 0), 0);
  const fit = (narrow) => { const lw = narrow ? 0.62 : 0.3, lf = narrow ? 0.4 : 0.26, top = rng[1] - lf * (rng[1] - rng[0]);
    const L = busy(0, lw, top), R = busy(1 - lw, 1, top), loc = L > R ? "upper right" : "upper left";
    if (!Math.min(L, R)) return { loc, rng };
    const mx = Math.max(...frz.filter(fin)); return { loc, rng: [rng[0], Math.max(rng[1], rng[0] + (mx + 0.05 * (rng[1] - rng[0]) - rng[0]) / (1 - lf))] }; };
  const fD = fit(false), fN = fit(true);
  return { ylab: "ft", legend: fD.loc, legendN: fN.loc, frz: true, yright: true, ylim: (a, b, o) => (o && o.narrow ? fN : fD).rng, items,
    yticks: (y0, y1) => steps(y0, y1, 1000), yminor: (y0, y1) => steps(y0, y1, 250), yfmt: ftInt,
    after: (F, g) => {
      const { px, py, x0, x1, y0, y1, box } = g, Wb = box.r - box.l, Hb = box.b - box.t, narrow = F.W < 700;
      const taken = g.leg ? [g.leg] : [], hit = (r) => taken.some((q) => r.x < q.x + q.w + 4 && q.x < r.x + r.w + 4 && r.y < q.y + q.h + 2 && q.y < r.y + r.h + 2);
      F.c.save(); F.c.beginPath(); F.c.rect(box.l, box.t, Wb, Hb); F.c.clip();
      // pass line: name + height at both ends (phone width: name left, height right, so the two never meet)
      const pAbove = (elev - y0) / (y1 - y0) < 0.9, pyy = py(elev) + (pAbove ? -1 : 1) * (narrow ? 0.022 : 0.012) * Hb, pb = pAbove ? "bottom" : "top", pt = narrow ? 7.5 : 9.5;
      taken.push(haloText(F, narrow ? pname : passLab, box.l + 0.02 * Wb, pyy, K.INK, pt, "left", pb));
      taken.push(haloText(F, narrow ? `${elev.toLocaleString("en-US")} ft` : passLab, box.r - 0.02 * Wb, pyy, K.INK, pt, "right", pb));
      // 12-05 (Benjamin t3636u): freezing / snow-level numbers off the line; values are in the shared cursor readout
      F.c.restore();
      F.frz = { box: { l: box.l, t: box.t, r: box.r, b: box.b }, x0, x1, y0, y1, W: F.W, H: F.H, x, frz, snow, elev, pass: pname, ens: ens || null, nlab: 0 };
    } };
}
// Shared HRRR / EPS / AIFS ENS stacked summaries (figPanels, same colours, fonts, axes, floors).
// Ensemble: mean from pts, plus member 10-90 / 25-75 bands (else t2sd \u00b11 spread) and the IFS baseline on EPS.
function stackedChart(sec, prod, town, T, name, base, c, maxF, M, R, PV) {
  const k = prod.kind, pn = town.pt.n, corr = town.pt.c || 0;
  const lim = T.f.map((f) => f <= maxF), cut = (a) => a && a.filter((_, i) => lim[i]);
  const x = cut(T.x), f = cut(T.f), every = f.length > 1 ? f[1] - f[0] : 1, hourly = !!sec.hrs;
  const stepH = f.map((v, i) => (i ? v - f[i - 1] : every)), w = stepH.map((h) => h * 36e5 * 0.85);
  const A = T.apcpTot ? cut(T.apcpTot).map((v) => v || 0) : null, Pinc = A ? A.map((v, i) => Math.max(0, i ? v - A[i - 1] : v)) : null;
  // 12-05 previous-run overlay: faint dashed lines on the same valid-time axis; running totals count from this run's start so both begin at 0 together.
  const pvPair = (a) => { if (!PV || !a) return null; const px_ = [], py_ = []; PV.T.x.forEach((t, i) => { if (t >= x[0] && t <= x[x.length - 1] && fin(a[i])) { px_.push(t); py_.push(a[i]); } }); return px_.length > 1 ? { x: px_, y: py_ } : null; };
  const pvRunTot = (tot) => { if (!PV || !tot) return null; let b0 = 0; PV.T.x.forEach((t, i) => { if (t <= x[0] && fin(tot[i])) b0 = tot[i]; }); return pvPair(tot.map((v) => (fin(v) ? Math.max(0, v - b0) : null))); };
  const pvTag = PV ? `${PV.c.slice(8)}Z ${fmt({ month: "numeric", day: "numeric" }).format(runTime(PV.c)).replace("/", "-")}` : "";
  const pvItem = (pr, color, lw, label, extra) => (pr ? [Object.assign({ t: "line", x: pr.x, y: pr.y, color, lw, dash: "--", alpha: 0.75, label }, extra || {})] : []);
  const pvLast = (pr) => (pr ? pr.y[pr.y.length - 1] : 0), pvMax = (pr) => (pr ? Math.max(...pr.y) : 0);
  const pvFrzAll = PV ? pvPair(PV.T.frz || PV.T.frzp) : null, pvSnwAll = PV ? pvPair(MeteoMath.snowLevelSeries(PV.T.frz || PV.T.frzp, PV.T.snwlvl)) : null, pvFrzArg = PV ? { pr: pvFrzAll, snw: pvSnwAll, tag: pvTag } : null;
  const runL = runLine(sec, c, every);   // the dashed lines say which run they are in the panel legends (e.g. "Temp, 00Z 12-4")
  const t2M = M ? memTown(M, pn, "2t", (v) => v + corr, maxF) : null;
  const gstM = M ? memTown(M, pn, "10fg", (v) => v, maxF) : null;
  const tpM = M ? memTown(M, pn, "tp", (v) => v, maxF) : null;
  const sfM = M ? memTown(M, pn, "sf", (v) => v, maxF) : null;
  const tccM = M ? memTown(M, pn, "tcc", (v) => v, maxF) : null;
  const dressTemp = (items, mean, sd) => {
    let out = items;
    if (t2M) out = withBands(relabelItem(out, "Temp", "Temp (ens. mean)"), t2M, x, K.WARM, "Temp");
    else if (sd) out = [sdFill(x, mean, sd, K.WARM), ...relabelItem(out, "Temp", "Temp (ens. mean)")];
    if (R) out = out.concat(refLine(R, x, (tm) => refVal(R, "t2m", tm)));
    out = out.concat(pvItem(pvPair(PV && PV.T.t2m), "#ffb0b2", 1.8, `Temp, ${pvTag}`));
    return out;
  };
  if (k === "summary") {
    const panels = [];
    if (T.t2m) {
      let items = [{ t: "line", x, y: cut(T.t2m), color: K.WARM, lw: 2.5, label: "Temp" }, ...(T.d2m ? [{ t: "line", x, y: cut(T.d2m), color: K.RAIN, lw: 2, label: "Dew point" }] : []), { t: "hline", y: 32, label: "Freezing (32\u00b0F)", color: K.COLD, dash: "--", lw: 1.3 }];
      items = dressTemp(items, cut(T.t2m), T.t2sd ? cut(T.t2sd) : null);
      panels.push({ kind: "temp", ylab: "\u00b0F", legend: "upper right", items, hover: { t2m: cut(T.t2m), t2sd: T.t2sd ? cut(T.t2sd) : null, x } });
    }
    if (FRZ_SECS.has(sec.id) && town.pt.k === "pass" && (T.frz || T.frzp)) { const fp = frzPanel(x, cut(T.frz || T.frzp), pn, null, pvFrzArg, T.snwlvl ? cut(T.snwlvl) : null); if (fp) { fp.kind = "frz"; panels.push(fp); } }
    // 12-07: passes get the same snowfall panel as the Pass Forecaster chart (temperature, freezing level, snowfall, precip, gusts); the Surface Summary had none.
    if (town.pt.k === "pass" && T.snow) {
      const sn = cut(T.snow), SN = T.snowTot ? cut(T.snowTot).map((v) => v || 0) : null, s6x = [], s6 = [];
      f.forEach((F_, i) => { if (F_ % 6 !== 0 || F_ === 0) return; let v = 0; f.forEach((g, j) => { if (g > F_ - 6 && g <= F_) v += sn[j] || 0; }); s6x.push(x[i] - 3 * 36e5); s6.push(v); });
      const mx = Math.max(0, ...s6), tot = s6.reduce((a_, v) => a_ + v, 0);
      // 12-07 (Benjamin t3702u "this is missing the snow total line"): same as the precip panel and the Pass Forecaster snow panel — 6 h bars on the left, running snow total on the right axis.
      let runY = SN; if (!runY) { let q = 0; runY = sn.map((v) => (q += v || 0)); }
      const runTot = runY[runY.length - 1] || tot, pvS = pvRunTot(PV && PV.T.snowTot);
      const sItems = [{ t: "bars", x: s6x, y: s6, w: 6 * 36e5 * 0.85, color: K.SNOW, label: `Snow per 6 h${T.snowEst ? " (est. 10:1 where \u2264 33\u00b0F)" : ""}  \u00b7  max ${mx.toFixed(1)} in, ${tot.toFixed(1)} in in all` },
        { t: "line", x, y: runY, color: K.INK, lw: 2, axis: "right", label: `Running total ${runTot.toFixed(1)} in (right axis)` }];
      sItems.push(...pvItem(pvS, K.INK, 1.8, `Running total, ${pvTag} ${pvLast(pvS).toFixed(1)} in`, { axis: "right" }));
      if (s6.length) panels.push({ kind: "snow", ylab: "in per 6 h", ylabR: "in", legend: PV ? "upper left" : "upper right", yright: true, ylim: () => [0, Math.max(MG_FLOORS.passSnow6In, mx * 1.2)], ylimR: () => [0, Math.max(1, Math.max(runTot, pvMax(pvS)) * 1.15)], items: sItems, hover: { s6, s6x, srun: runY, f, x } });
    }
    if (A) {
      const pHi = Math.max(0, ...Pinc.filter(fin)), pFloor = town.pt.k === "pass" ? MG_FLOORS.passPrecipIn : 0.05, tot = A[A.length - 1] || 0;
      let items = [{ t: "bars", x, y: Pinc, w: w[1] || w[0], color: K.RAIN, label: `${every}-hour precip` }, { t: "line", x, y: A, color: K.INK, lw: 2, axis: "right", label: `Running total ${tot.toFixed(2)} in (right axis)` }];
      if (tpM) items = withBands(relabelItem(items, `Running total ${tot.toFixed(2)} in (right axis)`, `Running total (ens. mean) ${tot.toFixed(2)} in (right axis)`), withZero(tpM, c), x, K.RAIN, "Total").map((it) => it.t === "bars" ? it : Object.assign({}, it, { axis: "right" }));
      if (R) items = items.concat(refLine(R, x, (tm) => refVal(R, "apcpTot", tm, runTime(c))).map((it) => Object.assign({}, it, { axis: "right" })));
      const pvP = pvRunTot(PV && PV.T.apcpTot); items = items.concat(pvItem(pvP, K.INK, 1.8, `Running total, ${pvTag} ${pvLast(pvP).toFixed(2)} in`, { axis: "right" }));
      panels.push({ kind: "pcp", ylab: "in", legend: PV ? "upper left" : "upper right", yright: true, ylim: () => [0, Math.max(pFloor, pHi * 1.15)], ylimR: () => [0, Math.max(1, Math.max(tot, pvMax(pvP)) * 1.15)], items, hover: { pinc: Pinc, prun: A, pstep: every, x } });   // compare adds a legend row: keep it off the rising running total
    }
    if (T.gust || T.wind) {
      let items = [...(T.gust ? [{ t: "line", x, y: cut(T.gust), color: K.WARM, lw: 2, label: "Gust" }] : []), ...(T.wind ? [{ t: "line", x, y: cut(T.wind), color: K.INK, lw: 1.6, label: "Sustained" }] : [])];
      if (gstM && T.gust) items = withBands(relabelItem(items, "Gust", "Gust (ens. mean)"), gstM, x, K.WARM, "Gust");
      if (R && T.gust) items = items.concat(refLine(R, x, (tm) => refGust6(R, tm)));
      panels.push({ kind: "wind", ylab: "mph", legend: "upper right", items, hover: { gust: T.gust ? cut(T.gust) : null, wind: T.wind ? cut(T.wind) : null, x } });
    }
    // 12-05 t3631u: Surface Summary no longer draws a cloud-cover panel (the dedicated Member Cloud Cover product is unchanged).
    if (!panels.length) return { empty: ["Not in this model", "This model has no surface fields at this place."] };
    return Object.assign(base, { fig: "panels", hIn: 13.5 * panels.length / 4, wide: false, hourly, title: `${name} ${sec.tag} Surface Summary`, sub: runL, panels });
  }
  if (k === "winter") {
    if (!T.t2m && !A) return { empty: ["Not enough data", "This model has no temperature or precipitation at this place."] };
    const panels = [];
    if (T.t2m) {
      let items = [{ t: "line", x, y: cut(T.t2m), color: K.WARM, lw: 2.5, label: "Temp" }, ...(T.d2m ? [{ t: "line", x, y: cut(T.d2m), color: K.RAIN, lw: 1.8, label: "Dew point" }] : []), { t: "hline", y: 32, label: "Freezing (32\u00b0F)", color: K.COLD, dash: "--", lw: 1.3 }];
      items = dressTemp(items, cut(T.t2m), T.t2sd ? cut(T.t2sd) : null);
      panels.push({ kind: "temp", ylab: "\u00b0F", legend: "upper left", items, hover: { t2m: cut(T.t2m), t2sd: T.t2sd ? cut(T.t2sd) : null, x } });
    }
    if (FRZ_SECS.has(sec.id) && town.pt.k === "pass" && (T.frz || T.frzp)) { const fp = frzPanel(x, cut(T.frz || T.frzp), pn, null, pvFrzArg, T.snwlvl ? cut(T.snwlvl) : null); if (fp) { fp.kind = "frz"; panels.push(fp); } }
    if (A) {   // precip by type: the fast data has snow (water = snow / 10) and freezing rain amounts, the rest is rain
      const sn = T.snow ? cut(T.snow) : null, fz = T.fzinc ? cut(T.fzinc) : null;
      const sw = Pinc.map((p, i) => Math.min(p, sn ? (sn[i] || 0) / 10 : 0)), fr = Pinc.map((p, i) => Math.min(p - sw[i], fz ? fz[i] || 0 : 0)), rn = Pinc.map((p, i) => Math.max(0, p - sw[i] - fr[i]));
      const b1 = sw, b2 = sw.map((v, i) => v + fr[i]), bw = w[1] || w[0];
      const isPass = town.pt.k === "pass", pHi = Math.max(0, ...b2.map((v, i) => v + rn[i])), pTot = A[A.length - 1] || 0;
      const SN = T.snowTot ? cut(T.snowTot).map((v) => v || 0) : null;
      // Benjamin 10-31 ("snowfall bar graph (snow per 6 h) on the pass meteograms", same as the map page's Pass Forecaster): passes get
      // a Snow per 6 h bar panel (each bar = the 6 h window ending at a 00/06/12/18-hour step, inches) above the running total
      // 12-05 panel order on this chart: temperature, snowfall, precip, then the snow running-total panel.
      if (isPass && sn) {
        const s6x = [], s6 = []; f.forEach((F_, i) => { if (F_ % 6 !== 0 || F_ === 0) return; let v = 0; f.forEach((g, j) => { if (g > F_ - 6 && g <= F_) v += sn[j] || 0; }); s6x.push(x[i] - 3 * 36e5); s6.push(v); });
        const mx = Math.max(0, ...s6), tot = s6.reduce((a_, v) => a_ + v, 0);
        if (s6.length) panels.push({ kind: "snow", ylab: "in per 6 h", legend: "upper left", ylim: () => [0, Math.max(MG_FLOORS.passSnow6In, mx * 1.2)]   /* t2305u: at least 12 in */, items: [{ t: "bars", x: s6x, y: s6, w: 6 * 36e5 * 0.85, color: K.SNOW, label: `Snow per 6 h${T.snowEst ? " (est. 10:1 where \u2264 33\u00b0F)" : ""}  \u00b7  max ${mx.toFixed(1)} in, ${tot.toFixed(1)} in in all` }], hover: { s6, s6x, srun: SN, f, x } });
      }
      // 12-05: left axis auto-scales to period data (0.5 in minimum on passes, was a fixed 3 in); white running total on the right axis.
      const pFloor = isPass ? MG_FLOORS.passPrecipIn : 0.05;
      const pItems = [{ t: "bars", x, y: sw, w: bw, color: K.SNOW, label: "Snow" }, { t: "bars", x, y: fr, base: b1, w: bw, color: K.ICE, label: "Freezing rain" },
        { t: "bars", x, y: x.map(() => 0), w: bw, color: K.PLUM, label: "Sleet" }, { t: "bars", x, y: rn, base: b2, w: bw, color: K.RAIN, label: "Rain" }, { t: "bars", x, y: x.map(() => 0), w: bw, color: K.MUTED, label: "Type not set" },
        { t: "line", x, y: A, color: K.INK, lw: 2, axis: "right", label: `Running total ${pTot.toFixed(2)} in (right axis)` }];
      const pvP = pvRunTot(PV && PV.T.apcpTot); pItems.push(...pvItem(pvP, K.INK, 1.8, `Running total, ${pvTag} ${pvLast(pvP).toFixed(2)} in`, { axis: "right" }));
      panels.push({ kind: "pcp", ylab: `in per ${every} h`, legend: "upper left", yright: true, ylim: () => [0, Math.max(pFloor, pHi * 1.15)], ylimR: () => [0, Math.max(1, Math.max(pTot, pvMax(pvP)) * 1.15)], items: pItems, hover: { pinc: Pinc, prun: A, pstep: every, x } });
      let snowItems = [...(SN ? [{ t: "line", x, y: SN, color: K.SNOW, lw: 2.5, label: `Model snowfall ${SN[SN.length - 1].toFixed(1)} in` }] : []), { t: "line", x, y: A.map((v) => v * 10), color: K.MUTED, lw: 1.4, dash: "--", label: "10:1 of all precip" }];
      if (sfM && SN) snowItems = withBands(relabelItem(snowItems, `Model snowfall ${SN[SN.length - 1].toFixed(1)} in`, `Model snowfall (ens. mean) ${SN[SN.length - 1].toFixed(1)} in`), withZero(sfM, c), x, K.SNOW, "Snowfall");
      if (R && SN) snowItems = snowItems.concat(refLine(R, x, (tm) => refVal(R, "snowTot", tm, runTime(c))));
      { const pvS = pvRunTot(PV && PV.T.snowTot); snowItems = snowItems.concat(pvItem(pvS, K.SNOW, 1.8, `Model snowfall, ${pvTag} ${pvLast(pvS).toFixed(1)} in`)); }
      panels.push({ kind: "snowtot", ylab: "snow (in)", legend: "upper left", ylim: bottom0, items: snowItems, hover: { srun: SN, x } });
    }
    return Object.assign(base, { fig: "panels", hIn: 11 * panels.length / 3, hourly, title: `${name} ${sec.tag} Winter Weather Summary`, sub: runL + "  \u00b7  precip bars colored by the model's precip type at each hour", panels });
  }
  return { empty: ["Not available yet", prod.note || "This chart is not drawn on the fast site yet."] };
}

async function build(sec, prod, town) {
  const m = sec.id, runs = runsOf(m);
  // 11-29 (t3454u): default to the newest EPS run of any hour, including 06Z/18Z (those stop at 144 h).
  // A pinned Run menu choice is tried first; older 00Z/12Z longer-range runs stay selectable there.
  const pick = (S.pinRun && S.run && runs.includes(S.run)) ? [S.run, ...runs.filter((cc) => cc !== S.run)] : runs;
  let D = null, c = null; for (const cc of pick) { try { D = await ptsSeries(m, cc); } catch (e) { D = null; } if (D) { c = cc; break; } }
  if (!D) return { empty: ["Not generated yet", `${sec.label} town data starts with the first run encoded after 10-30 12:53 PM PT. Check back after the next ${sec.label} run.`], sug: "none" };
  const name = town.label, pn = town.pt.n, k = prod.kind, ensM = ENS(m);
  const credit = sec.credit, run = runLine(sec, c);
  const base = { credit, run: c };
  if (k.startsWith("mr_")) return multiRun(sec, prod, town, runs, base);
  if (k === "summary" || k === "winter") {
    const T = townSeries(D, pn); if (!T) return { empty: ["Not in this model", `${name} is outside the ${sec.label} area.`] };
    const maxF = ensM ? ENS_HOURS : (sec.hrs || 1e9);
    let Mem = null, Ref = null;
    if (ensM) {
      try { Mem = await memSeries(m, c); } catch (e) { Mem = null; }
      if (REF_BY_MODEL[m]) Ref = await refSeries(m, town, c);
    }
    let PV = null;   // 12-05 compare: next older cycle that has data at this place
    if (S.cmp) { const older = runs.slice(runs.indexOf(c) + 1).slice(0, 3);
      for (const cp of older) { let Dp = null; try { Dp = await ptsSeries(m, cp); } catch (e) { Dp = null; } const Tp = Dp && townSeries(Dp, pn); if (Tp) { PV = { c: cp, T: Tp }; break; } } }
    return stackedChart(sec, prod, town, T, name, base, c, maxF, Mem, Ref, PV);
  }
  if (!ensM) return { empty: ["Not available yet", prod.note || "This chart is not drawn on the fast site yet."] };
  // ---- ensemble (EPS / AIFS ENS): members at 47 places ----
  let M = null; try { M = await memSeries(m, c); } catch (e) { M = null; }
  if (!M) return memEmpty(sec, "Ensemble charts");
  const R = REF_BY_MODEL[m] ? await refSeries(m, town, c) : null, t0 = runTime(c);
  const corr = town.pt.c || 0, id = (v) => v, H_ = ENS_HOURS;
  const get = (field, f2v, maxF) => { MEMWARN = M.bad.has(field); return memTown(M, pn, field, f2v || id, maxF == null ? H_ : maxF); };
  const nm = (S_) => S_.m.length;
  const fr = (pid, title, ylab, items, legendLoc, ylim, extra) => Object.assign(base, { fig: "frame", title: `${name} ${title}`, sub: run, panels: [Object.assign({ ylab, legend: legendLoc || "upper right", ylim, items: expand(items) }, extra || {})] });
  const noField = (what) => ({ empty: ["Not in this model", `${sec.label} open data has no ${what} for the members.`] });
  if (k === "lines_t2m") { const t2 = get("2t", (v) => v + corr); if (!t2) return memEmpty(sec, "Member lines");
    return fr(k, "2 m Temperature: Members and Mean", "\u00b0F", [...membersItems(t2, K.MUTED), ...(R ? refLine(R, t2.x, (x) => refVal(R, "t2m", x)) : []), { t: "hline", y: 32, label: "Freezing (32\u00b0F)", color: K.COLD, lw: 1.4, dash: "--" }]); }
  if (k === "plume_tp" || k === "plume_sf") {
    const S0 = get(k === "plume_tp" ? "tp" : "sf"); if (!S0) return memEmpty(sec, "Plumes"); const A = withZero(S0, c), col = k === "plume_tp" ? K.RAIN : K.SNOW;
    const mu = colStat(A, nanmean), md = colStat(A, (a) => pct(a, 0.5)), lastM = nanmean(A.m.map((a) => a[a.length - 1])), lastD = pct(A.m.map((a) => a[a.length - 1]), 0.5);
    return fr(k, k === "plume_tp" ? "Total Precipitation Plume" : "Total Snow Plume (10:1)", k === "plume_tp" ? "inches (liquid)" : "inches of snow",
      [{ t: "multi", S: A, color: col, lw: 0.9, alpha: 0.45 }, { t: "line", x: A.x, y: mu, color: K.MEAN, lw: 3, label: `Mean ${(lastM || 0).toFixed(2)} in` }, { t: "line", x: A.x, y: md, color: K.WARM, lw: 2, dash: "--", label: `Median ${(lastD || 0).toFixed(2)} in` }, ...(R ? refLine(R, A.x, (x) => refVal(R, k === "plume_tp" ? "apcpTot" : "snowTot", x, t0)) : [])], "upper left", floor0(0.25));
  }
  if (k === "spread_tp") { const S0 = get("tp"); if (!S0) return memEmpty(sec, "Spread charts"); const A = withZero(S0, c);
    return fr(k, "Spread: Total Precipitation", "inches (liquid)", bandsItems(A.x, A.m, K.RAIN, "Total"), "upper left", bottom0); }
  if (k === "lines_sf24") { const S0 = get("sf"); if (!S0) return memEmpty(sec, "Member lines"); const A = roll(withZero(S0, c), 24);
    return fr(k, "24-Hour Snow (10:1): Members and Mean", "inches in prior 24 h", [...membersItems(A, K.SNOW), ...(R ? refLine(R, A.x, (x) => refVal(R, "snowTot", x, x - 24 * 36e5)) : [])], "upper left", floor0(0.25)); }
  if (k === "lines_tcc") { const S0 = get("tcc"); if (!S0) return M.st.some((s) => s.d.v && s.d.v.tcc) ? memEmpty(sec, "Member lines") : memEmpty(sec, "Member cloud cover lines");
    return fr(k, "Cloud Cover: Members and Mean", "%", membersItems(S0, K.MUTED), "upper right", () => [0, 100]); }
  if (k === "lines_cape") { const S0 = get("mucape"); if (!S0) return noField("most-unstable CAPE");
    return fr(k, "Most-Unstable CAPE: Members and Mean", "J/kg", membersItems(S0, K.PLUM), "upper right", bottom0); }
  if (k === "lines_pwat") { const S0 = get("pwat"); if (!S0) return memEmpty(sec, "Member precipitable water lines");
    return fr(k, "Precipitable Water: Members and Mean", "inches", membersItems(S0, K.RAIN), "upper right", bottom0); }
  if (k === "hilo" || k === "spread_mx" || k === "grid_mx" || k === "grid_mn") {
    const mx = get("mx2t", (v) => v + corr), mn = get("mn2t", (v) => v + corr); if (!mx || !mn) return noField("2 m max / min temperature");
    const HI = daily(mx, Math.max), LO = daily(mn, Math.min); if (!HI.days.length) return memEmpty(sec, "Daily charts");
    if (k === "hilo") {
      const items = [], ticks = HI.days.map((d, i) => ({ x: i, s: dayLab(HI.noon[i]) }));
      for (const [D_, col, lab, off] of [[HI, K.WARM, "High", -0.17], [LO, K.COLD, "Low", 0.17]]) {
        const n = D_.days.length, xs = Array.from({ length: n }, (_, i) => i + off), q = [0.1, 0.25, 0.5, 0.75, 0.9].map((p) => D_.days.map((_, j) => pct(D_.v.map((a) => a[j]), p)));
        items.push({ t: "vlines", x: xs, lo: q[0], hi: q[4], color: col, lw: 1.6 }, { t: "bars", x: xs, y: q[3].map((v, i) => v - q[1][i]), base: q[1], w: 0.3, color: col, alpha: 0.55, label: `${lab}: 25-75% box, 10-90% whisker` },
          { t: "scatter", x: xs, y: q[2], color: K.MEAN, s: 26 }, { t: "text", x: xs, y: q[2].map((v) => v + 1), s: q[2].map((v) => String(Math.round(v))), color: K.INK, pt: 9 });
      }
      items.push({ t: "hline", y: 32, label: "Freezing (32\u00b0F)", color: K.COLD, lw: 1.2, dash: "--" });
      return Object.assign(base, { fig: "frame", title: `${name} Daily High / Low Temperature`, sub: run + `  \u00b7  dots = median of ${nm(mx)} members`, panels: [{ ylab: "\u00b0F", legend: "upper left", xmode: "cats", ticks, items }] });
    }
    if (k === "spread_mx") return fr(k, "Spread: Daily High and Low", "\u00b0F", [...bandsItems(HI.noon, HI.v, K.WARM, "High"), ...bandsItems(LO.noon, LO.v, K.COLD, "Low"), { t: "hline", y: 32, label: "Freezing (32\u00b0F)", color: K.COLD, lw: 1.2, dash: "--" }], "upper left");
    const D_ = k === "grid_mx" ? HI : LO, hi = k === "grid_mx";
    return Object.assign(base, { fig: "grid", g: gridSpec(sec, name, run, `${hi ? "Daily High" : "Daily Low"} Temperature: Each Member + Mean`, "\u00b0F",
      `${hi ? "Highest of the 3 h / 6 h max" : "Lowest of the 3 h / 6 h min"} temps in each PT day`, D_.noon.map((t) => [dayLab(t), ""]), D_.v, (v) => v.toFixed(0), TL, TC, null, R) });
  }
  if (k === "grid_tp" || k === "grid_tp24") { const S0 = get("tp"); if (!S0) return memEmpty(sec, "Member grids"); let A = withZero(S0, c);
    if (k === "grid_tp24") A = roll(A, 24);
    const ii = A.f.map((f, i) => i).filter((i) => A.f[i] && A.f[i] % (k === "grid_tp24" ? 24 : 6) === 0);
    return Object.assign(base, { fig: "grid", g: gridSpec(sec, name, run, k === "grid_tp" ? "Total Precipitation: Each Member + Mean" : "24-Hour Precipitation: Each Member + Mean", "in",
      k === "grid_tp" ? "Run total from the start of the run to each time (liquid)" : "Liquid precipitation in the 24 h ending at each time",
      ii.map((i) => [dayLab(A.x[i]), hourLab(A.x[i])]), A.m.map((a) => ii.map((i) => a[i])), (v) => v.toFixed(2), QL, QC,
      R && ii.map((i) => refVal(R, "apcpTot", A.x[i], k === "grid_tp" ? t0 : A.x[i] - 24 * 36e5)), R) }); }
  if (k === "grid_gust") { const S0 = get("10fg"); if (!S0) return noField("10 m wind gust");
    const ii = S0.f.map((f, i) => i).filter((i) => S0.f[i] % 6 === 0);
    // EPS 3-hourly steps to F+144: gust = max of the last 1 h (to F+90, 10fg) or 3 h (F+93-144, 10fg3); a 6 h column = the larger of its two steps (11-02 note)
    const g6 = (a, i) => { const j = S0.f.indexOf(S0.f[i] - 3); return j >= 0 && fin(a[j]) && fin(a[i]) ? Math.max(a[i], a[j]) : a[i]; };
    return Object.assign(base, { fig: "grid", g: gridSpec(sec, name, run, "Max Wind Gust: Each Member + Mean", "mph", sec.id === "eps" ? "Max 10 m gust in each 6 h cell. To F+90 ECMWF gives each 3 h step only its last hour, so a cell covers 2 of its 6 hours; F+96 on: all 6 h" : `Max 10 m gust in the 6 h ending at each time; ${sec.label} has no hourly output`,
      ii.map((i) => [dayLab(S0.x[i]), hourLab(S0.x[i])]), S0.m.map((a) => ii.map((i) => g6(a, i))), (v) => String(Math.floor(v + 1e-6)), GL, GC, R && ii.map((i) => refGust6(R, S0.x[i])), R) }); }
  if (k === "snowens") { const S0 = get("sf", id, SNOW_HOURS); if (!S0) return memEmpty(sec, "Snow totals by member"); const A = withZero(S0, c);
    return Object.assign(base, { fig: "snowens", g: { title: `${name}  \u00b7  Snow Totals by Member`, sub: `${run}  \u00b7  0-${A.f[A.f.length - 1]} h`, credit, x: A.x, f: A.f, A: A.m,
      ref: R ? A.x.map((x) => refVal(R, "snowTot", x, t0)) : null, refRun: R && R.c, refTag: R && R.cfg.tag, refDesc: R && refDesc(R),
      ctrlNote: R ? `${R.cfg.label}: not at this place / time` : "control run: not stored in the fast data (members only)" } }); }
  if (k === "snowensk") {   // 12-14: Kuchera = each step's member snow water (sf increment) x that member's Kuchera ratio at the end of the step
    const S0 = get("sf", id, SNOW_HOURS), KR = get("kr", id, SNOW_HOURS);
    if (!S0) return memEmpty(sec, "Kuchera snow totals by member");
    if (!KR) return { empty: ["Not generated yet", `Kuchera snow totals need each member's Kuchera ratio at each town. They are stored from the first ${sec.label} run encoded after its Kuchera update (${sec.id === "aens" ? "12-16" : "12-14"}); this run was encoded before it. Check back after the next ${sec.label} run.`] };
    const A = withZero(kuchSeries(S0, KR), c);
    return Object.assign(base, { fig: "snowens", g: { title: `${name}  ·  Snow Totals by Member (Kuchera)`, sub: `${run}  ·  0-${A.f[A.f.length - 1]} h`, credit, x: A.x, f: A.f, A: A.m,
      desc: "Run-total snow at the Kuchera ratio from each member's snowfall and its warmest level (2 m to 500 mb, above ground), inches, every 12 h",
      ylab: "inches (Kuchera)",
      ref: R && R.T.kuchTot ? A.x.map((x) => refVal(R, "kuchTot", x, t0)) : null, refRun: R && R.c, refTag: R && R.cfg.tag, refDesc: R && refDesc(R),
      ctrlNote: R ? `${R.cfg.label}: not at this place / time` : "control run: not stored in the fast data (members only)" } }); }
  if (k === "z500t850") { const z = get("gh", (v) => v / 10), t8 = get("t850"); if (!z || !t8) return noField("500 mb height / 850 mb temperature");
    return Object.assign(base, { fig: "z500", title: `${name} 500 mb Height and 850 mb Temperature`, sub: run + "  \u00b7  850 mb: 0\u00b0C dashed, -5\u00b0C dotted (lowland snow rule of thumb)",
      panels: [{ ylab: "500 mb height (dam)", legend: "upper right", items: expand(membersItems(z, K.MUTED)) },
        { ylab: "850 mb temp (\u00b0C)", legend: "upper right", items: expand([...membersItems(t8, K.COLD), { t: "hline", y: 0, label: "Freezing (0\u00b0C)", color: K.COLD, lw: 1.2, dash: "--" }, { t: "hline", y: -5, color: K.SNOW, lw: 1, dash: ":" }]) }] }); }
  return { empty: ["Not available yet", prod.note || "This chart is not drawn on the fast site yet."] };
}
const TL = [-20, 0, 10, 20, 32, 40, 50, 60, 70, 80, 90, 100];
const TC = ["#7f4fd6", "#5b6ee8", "#4f9be8", "#5fc3e8", "#7fd6c4", "#8fd68f", "#c4de6a", "#f0d45a", "#f0a040", "#e8603c", "#c0304a", "#a01860"];
const QL = [0.01, 0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4];
const QC = ["#2f6f3f", "#3f9f4f", "#5fbf5a", "#9fd65a", "#e0e05a", "#f0b040", "#f07a30", "#e04040", "#c02a70", "#9a2ab0"];
const GL = [10, 20, 30, 40, 45, 50, 58, 70];
const GC = ["#3f6f9f", "#4f9fbf", "#6fbf8f", "#d6d65a", "#f0b040", "#f07a30", "#e04040", "#b02ab0"];
function gridSpec(sec, name, run, title, unit, note, cols, M, f, levels, colors, ref, R) {
  const nm = M.length; if (MEMWARN) note = "Member numbers not checked for this run (older data)  \u00b7  " + note;
  if (R) return { title: `${name} ${title}`, sub: run, credit: sec.credit, cols, M, fmt: f, levels, colors, unit, note, ref: ref && ref.some(fin) ? ref : null, refTag: R.cfg.tag,
    legend: `${R.cfg.tag} = ${refDesc(R)} (no control in the open ${R.cfg.openName} data)  \u00b7  rows 1-${nm} = members  \u00b7  MEAN = average of ${nm}`,
    ctrlNote: ref ? `${R.cfg.label}: no value at these times` : `${R.cfg.label}: not drawn for this chart` };
  return { title: `${name} ${title}`, sub: run, credit: sec.credit, cols, M, fmt: f, levels, colors, unit, note,
    legend: `CTRL = control run (member 0, unperturbed)  \u00b7  rows 1-${nm} = perturbed members  \u00b7  MEAN = average of ${nm} members  \u00b7  control run not stored in the fast data`,
    ctrlNote: "control run (member 0): not stored in the fast data (members only)" };
}

async function multiRun(sec, prod, town, runs, base) {
  const m = sec.id, k = prod.kind, list = [], ensM = ENS(m);
  for (const c of runs.slice(0, 4)) { let D = null; try { D = await ptsSeries(m, c); } catch (e) { D = null; } if (D) { const T = townSeries(D, town.pt.n); if (T) list.push([c, T]); } }
  if (!list.length) return { empty: ["Not generated yet", "No run with town data yet."] };
  const newest = runTime(list[0][0]), endT = newest + (ensM ? ENS_HOURS : sec.hrs || 1e4) * 36e5;
  const win = (T, tot, h) => T.f.map((f, i) => { const j = T.f.indexOf(f - h); const b = j >= 0 ? tot[j] : f - h === 0 ? 0 : null; return b == null || !fin(tot[i]) ? null : Math.max(0, tot[i] - b); });
  const pick = (T) => {
    if (k === "mr_t2m") return T.t2m; if (k === "mr_tmax") return T.maxt; if (k === "mr_tmin") return T.mint;
    const tot = /qpf/.test(k) ? T.apcpTot : T.snowTot; if (!tot) return null;
    if (/mr_(qpf|snow)$/.test(k)) return tot; return win(T, tot, +k.match(/\d+/)[0]);
  };
  const temp = /t2m|tmax|tmin/.test(k), items = [];
  list.forEach(([c, T], i) => { const y = pick(T); if (!y) return; const keep = T.x.map((x) => x <= endT);
    items.push({ t: "line", x: T.x.filter((_, j) => keep[j]), y: y.filter((_, j) => keep[j]), lw: i === 0 ? 3 : 1.5, color: i === 0 ? K.WARM : SHADES[Math.min(i - 1, 2)], label: mrLabel(c) }); });
  if (!items.length) return { empty: ["Not in this model", "This model run has no data for this product."] };
  const n = items.length;
  if (ensM) {
    const wn = m === "eps" ? "3 h window to F+144, then 6 h" : "6 h window", what = { mr_t2m: "2 m Temperature", mr_tmax: `Max Temperature (${wn} ending each step)`, mr_tmin: `Min Temperature (${wn} ending each step)`, mr_qpf6: "6-Hour Precipitation", mr_snow6: "6-Hour Snow (10:1)", mr_qpf24: "24-Hour Precipitation", mr_snow24: "24-Hour Snow (10:1)", mr_qpf: "Total Precipitation", mr_snow: "Total Snow (10:1)" }[k];
    return Object.assign(base, { fig: "frame", title: `${town.label} Multi-run: ${what}`, sub: `Ensemble mean of the last ${n} ${sec.id === "eps" ? "ENS" : sec.label} runs, newest bold`,
      panels: [{ ylab: temp ? "\u00b0F" : "inches", legend: "upper left", ylim: temp ? null : floor0(0.25), items: [...items, ...(temp ? [{ t: "hline", y: 32, label: "Freezing (32\u00b0F)", color: K.COLD, lw: 1.2, dash: "--" }] : [])] }] });
  }
  const what = { mr_t2m: "2 m Temperature", mr_qpf6: "6-Hour Precipitation", mr_snow6: "6-Hour Snow", mr_qpf24: "24-Hour Precipitation", mr_qpf: "Total Precipitation", mr_snow: "Total Snow" }[k];
  return Object.assign(base, { fig: "frame", hourly: !!sec.hrs, title: `${town.label} ${sec.tag} Multi-run: ${what}`, sub: `Last ${n} ${sec.hrs ? "long " : ""}${sec.tag} runs, newest bold`,
    panels: [{ ylab: temp ? "\u00b0F" : "in", legend: "upper left", ylim: temp ? null : bottom0, items: [...items, ...(temp ? [{ t: "hline", y: 32, label: "Freezing (32\u00b0F)", color: K.COLD, lw: 1.3, dash: "--" }] : [])] }] });
}

/* ---------------- page (old forecast.js renderMeteo) ---------------- */
function meteoSpecInfo(spec, sec, prod, town) {
  const panels = (spec.panels || []).map((P) => {
    let ylim = P.ylim; if (typeof ylim === "function") { try { ylim = ylim(0, 50); } catch (e) { ylim = null; } }
    let ylimR = P.ylimR; if (typeof ylimR === "function") { try { ylimR = ylimR(0, 50); } catch (e) { ylimR = null; } }
    return { kind: P.kind || "", ylab: P.ylab, legend: P.legend, ylim, ylimR, yright: !!P.yright, frz: !!P.frz,
      items: (P.items || []).map((it) => ({ t: it.t, color: it.color, label: it.label || "", lw: it.lw, dash: it.dash || "", alpha: it.alpha, axis: it.axis || "" })) };
  });
  return { fig: spec.fig, title: spec.title, hIn: spec.hIn || null, wide: !!spec.wide, hourly: !!spec.hourly, narrow: !!spec.narrow,
    floors: { passPrecipIn: MG_FLOORS.passPrecipIn, passSnow6In: MG_FLOORS.passSnow6In },
    colors: K, font: "Montserrat", sc: MG_SC, panels,
    sec: sec.id, prod: prod.id, kind: prod.kind, town: town.pt && town.pt.n, pass: !!(town.pt && town.pt.k === "pass") };
}
window.__meteoStyle = { K, FONT, MG_SC, MG_FLOORS };
function drawSpec(spec) {
  if (spec.fig === "grid") return figGrid(spec.g);
  if (spec.fig === "snowens") return figSnowEns(spec.g);
  if (spec.fig === "z500") return figZ500(spec);
  if (spec.fig === "panels") return figPanels(spec);
  return figFrame(spec);
}
async function townsFor(sec) {
  for (const c of runsOf(sec.id)) { try { const R = await loadRun(sec.id, c); if (R.points) return R.points; } catch (e) { /* next */ } }
  return [];
}
function readHash() { const q = new URLSearchParams(location.hash.slice(1)); S.sec = q.get("s") || ""; S.town = q.get("w") || ""; S.prod = q.get("p") || ""; S.run = q.get("r") || ""; S.pinRun = !!S.run; S.cmp = q.get("cmp") === "1"; }
function writeHash() { const q = new URLSearchParams({ s: S.sec, w: S.town, p: S.prod }); if (S.pinRun && S.run) q.set("r", S.run); if (S.cmp) q.set("cmp", "1"); history.replaceState(null, "", "#" + q.toString()); }
function btn(label, onClick, attrs = {}) { const b = document.createElement("button"); b.type = "button"; b.textContent = label; b.onclick = onClick; for (const [k, v] of Object.entries(attrs)) if (v != null) b.setAttribute(k, v); return b; }
function emptyState(el, title, body, sug = []) {
  el.replaceChildren(); const h = document.createElement("p"); h.className = "empty-title"; h.textContent = title; const p = document.createElement("p"); p.className = "empty-body"; p.textContent = body; el.append(h, p);
  if (sug.length) { const w = document.createElement("div"); w.className = "empty-try"; const l = document.createElement("span"); l.textContent = "Try:"; w.appendChild(l); for (const [lab, fn] of sug.slice(0, 8)) w.appendChild(btn(lab, fn)); el.appendChild(w); }
  el.hidden = false;
}
let URLS = [];
// Studio loads this page in a hidden iframe and copies the bitmap into its own frames: always the full (desktop) layout there, and no readout (Studio's pointer pans / zooms).
const FRAMED = (() => { try { return window.top !== window; } catch (e) { return true; } })();
const NARROW = () => { const st = $("mstage"); return !FRAMED && !!st && st.clientWidth > 0 && st.clientWidth < 600; };
let NARROW_AT = null, LEGEND_WIDE_AT = null;
const legendResize = () => {
  const nw = NARROW(), lw = legendScreenWide();
  const narrowChanged = NARROW_AT !== null && nw !== NARROW_AT && window.__meteoSpec && window.__meteoSpec.fig === "panels";
  const wideChanged = LEGEND_WIDE_AT !== null && lw !== LEGEND_WIDE_AT && window.__meteoSpec && window.__meteoSpec.fig !== "grid";
  NARROW_AT = nw; LEGEND_WIDE_AT = lw;
  if (narrowChanged || wideChanged) render();
};
addEventListener("resize", legendResize);
try {
  if (FRAMED) {
    window.top.addEventListener("resize", legendResize);
    addEventListener("pagehide", () => window.top.removeEventListener("resize", legendResize));
  }
} catch (e) { /* cross-origin frame */ }
async function render() {
  const tok = ++S.tok, sec = secObj(); window.MG_DONE = false;
  try { await render_(tok, sec); } finally { if (tok === S.tok) window.MG_DONE = true; }
}
async function render_(tok, sec) {
  const sc = $("msections"); sc.replaceChildren(); let sep = false;
  for (const s of SECTIONS) {
    if (s.extra && !sep) { const x = document.createElement("span"); x.className = "chip-sep"; x.textContent = "Fast extras"; sc.appendChild(x); sep = true; }
    sc.appendChild(btn(s.label, () => { S.sec = s.id; if (!s.products.some((p) => p.id === S.prod)) S.prod = sameKind(S.prod, s); render(); }, { "aria-pressed": String(s.id === S.sec), class: s.extra ? "extra" : "" }));
  }
  const pts = await townsFor(sec); if (tok !== S.tok) return;
  const towns = townList(sec, pts);
  const want = S.town, oldHit = OLD_TOWNS.find(([id, , n]) => id === want || (n === want && n !== "Portland"));   // old ids (w=seattle) or place names
  let T = towns.find((t) => t.id === want) || (oldHit && towns.find((t) => t.id === oldHit[0])) || towns.find((t) => t.pt.n === want) || towns.find((t) => t.id === "seattle") || towns[0];
  if (!T) T = { id: "seattle", label: "Seattle (SeaTac)", pt: { n: "Seattle" } };
  S.town = T.id;
  const town = document.createElement("select"); let og = null;
  for (const t of towns) { if (!t.old && !og) { og = document.createElement("optgroup"); og.label = "More places (fast site)"; town.appendChild(og); } (og || town).appendChild(new Option(t.label, t.id)); }
  if (!towns.length) town.appendChild(new Option("(no towns yet)", S.town));
  stableSelectHTML($("town"), town.innerHTML); $("town").value = S.town; $("town").onchange = () => { S.town = $("town").value; render(); };
  const runs = runsOf(sec.id), runSel = $("mrun");
  if (runSel) {
    const nextRuns = document.createElement("select");
    if (!runs.length) nextRuns.appendChild(new Option("(no runs yet)", ""));
    else for (const cc of runs) nextRuns.appendChild(new Option(menuRun(sec.id, cc), cc));
    stableSelectHTML(runSel, nextRuns.innerHTML);
    if (!(S.pinRun && S.run && runs.includes(S.run))) { S.pinRun = false; S.run = ""; }
    runSel.value = (S.run && runs.includes(S.run)) ? S.run : (runs[0] || "");
    runSel.onchange = () => { S.run = runSel.value; S.pinRun = !!S.run; render(); };
    runSel.disabled = runs.length < 2;
  }
  const cmpBox = $("mcmp");   // 12-05: compare to the previous run (next older cycle of this model)
  if (cmpBox) { const shown = (S.pinRun && S.run && runs.includes(S.run)) ? S.run : runs[0], older = runs.indexOf(shown) >= 0 ? runs[runs.indexOf(shown) + 1] : null;
    const pk = (sec.products.find((p) => p.id === S.prod) || {}).kind, ok = !!older && (pk === "summary" || pk === "winter");
    cmpBox.checked = !!(S.cmp && ok); cmpBox.disabled = !ok;
    cmpBox.parentNode.title = !older ? "No older run is kept for this model" : ok ? `Draw the ${menuRun(sec.id, older)} run as faint dashed lines` : "Compare works on Surface Summary and Winter Weather";
    cmpBox.onchange = () => { S.cmp = cmpBox.checked; render(); }; }
  if (!sec.products.some((p) => p.id === S.prod)) S.prod = sec.products[0].id;
  const sel = $("mproduct"), nextProducts = document.createElement("select");
  for (const p of sec.products) nextProducts.add(new Option(p.label + (p.kind ? "" : " (not on the fast site yet)"), p.id));
  stableSelectHTML(sel, nextProducts.innerHTML); sel.value = S.prod; sel.onchange = () => { S.prod = sel.value; render(); };
  writeHash();
  const prod = sec.products.find((p) => p.id === S.prod);
  $("mcap-left").textContent = `${sec.label} \u00b7 ${prod.label} \u00b7 ${T.label}`; $("mcap-right").textContent = "";
  const img = $("meteo-img"), empty = $("meteo-empty"), dl = $("dl-meteo"); img.__frz = null; { const ft = $("frz-tip"), fx = $("frz-x"); if (ft) ft.hidden = true; if (fx) fx.hidden = true; }
  dl.setAttribute("aria-disabled", "true"); dl.removeAttribute("href");
  if (!prod.kind) { img.hidden = true; img.removeAttribute("src"); emptyState(empty, "Not on the fast site yet", prod.note || "", altProducts(sec)); return; }
  const ld = $("meteo-loader"); const lt = setTimeout(() => (ld.hidden = false), 150);
  let spec; try { spec = await build(sec, prod, T); } catch (e) { spec = { empty: ["Could not load", "The data for this chart failed to download. Reload the page to try again."] }; console.error(e); }
  if (tok !== S.tok) { clearTimeout(lt); return; }
  if (spec.empty) { clearTimeout(lt); ld.hidden = true; img.hidden = true; img.removeAttribute("src"); emptyState(empty, spec.empty[0], spec.empty[1], spec.sug === "mem" ? memTowns(towns) : spec.sug === "none" ? [] : altProducts(sec)); return; }
  if (spec.fig === "panels") spec.narrow = NARROW();
  { const st = $("mstage"), mh = spec.narrow ? "none" : ""; st.style.maxHeight = mh; img.style.maxHeight = mh; }   // phone summaries: full width, page scrolls
  LEGEND_WIDE_AT = legendScreenWide();
  let cv; try { cv = drawSpec(spec); window.__meteoSpec = meteoSpecInfo(spec, sec, prod, T); } catch (e) { console.error(e); clearTimeout(lt); ld.hidden = true; img.hidden = true; emptyState(empty, "Could not draw", "This chart could not be drawn. Reload the page to try again."); return; }
  const blob = await new Promise((r) => cv.toBlob(r, "image/png"));
  clearTimeout(lt); ld.hidden = true; if (tok !== S.tok || !blob) return;
  URLS.forEach((u) => URL.revokeObjectURL(u)); const u = URL.createObjectURL(blob); URLS = [u];
  empty.hidden = true; img.alt = `${sec.label} ${prod.label}, ${T.label}`;
  await new Promise((r) => { img.onload = r; img.onerror = r; img.src = u; }); img.hidden = false;
  img.__legends = cv.__legends || null; img.__frz = cv.__frz || null; img.__hover = cv.__hover || null; window.__mgHover = cv.__hover || null;
  window.__chartInfoAtFig = (x, y) => {
    const G = cv.__hover; if (!G || !G.pans || !G.pans.length || !G.t || !G.t.length) return null;
    const y0 = G.pans[0].box.t, y1 = G.pans[G.pans.length - 1].box.b;
    if (x < G.L || x > G.R || y < y0 - 8 || y > y1 + 8) return null;
    const [t0, t1] = hoverSpan(G), tm = t0 + (x - G.L) / Math.max(1, G.R - G.L) * (t1 - t0); let i = 0;
    G.t.forEach((t, j) => { if (Math.abs(t - tm) < Math.abs(G.t[i] - tm)) i = j; });
    const info = chartRows(G, i); if (!info || info.rows.length < 2) return null;
    const figX = G.L + (info.t - t0) / Math.max(1, t1 - t0) * (G.R - G.L);
    return Object.assign({ figX, figY0: y0, figY1: y1, W: G.W, H: G.H, L: G.L, R: G.R }, info);
  };
  if (!FRAMED) bindChartReadout(img);
  window.__chartAtFig = (x, y) => window.__chartInfoAtFig(x, y);
  $("mcap-right").textContent = capRun(sec, spec.run) + (runsOf(sec.id).indexOf(spec.run) > 0 ? (runsOf(sec.id).indexOf(spec.run) === 1 ? "  \u00b7  previous run" : "  \u00b7  older run") : "");
  if (runSel && spec.run) runSel.value = spec.run;
  const name = `${T.label.replace(/[^A-Za-z0-9.+-]+/g, "-").replace(/^-|-$/g, "")}_${sec.tag.replace(/[^A-Za-z0-9.+-]+/g, "-")}_${S.prod}_${spec.run}Z.png`;
  dl.href = u; dl.download = name; dl.removeAttribute("aria-disabled"); DL = { blob, name };
}
// 12-05 (Benjamin t3636u): one shared vertical crosshair across every panel. Mouse = hover; touch = drag
// horizontally without blocking vertical page scroll. The line and tip are DOM overlays, so Download image stays clean.
// 12-16 (Benjamin t4124u): the panels' x axis runs from the drawn limits (x0..x1: data range plus the 5% margins, and half a
// bar past each end), not from the first to the last data time. Map the cursor through those limits so the readout and the
// snapped line land on the step actually under the cursor.
function hoverSpan(G) {
  const p = (G.pans || []).find((q) => Number.isFinite(q.x0) && Number.isFinite(q.x1) && q.x1 > q.x0);
  return p ? [p.x0, p.x1] : [G.t[0], G.t[G.t.length - 1]];
}
function chartRows(G, i) {
  const t = G.t[i], has = (k) => G.pans.some((p) => p.kind === k);
  const last = (a) => { if (!a) return null; for (let j = i; j >= 0; j--) if (fin(a[j])) return a[j]; return null; };
  const rows = [["", `${fmt({ month: "numeric", day: "numeric" }).format(t)} ${hourLab(t)}`]];
  if (has("temp") && G.t2m && fin(G.t2m[i])) {
    const v = G.t2m[i], sd = G.t2sd && G.t2sd[i];
    rows.push(["Temp", sd != null && fin(sd) ? `${Math.round(v)}\u00b0F  \u00b1${Math.round(sd)}` : `${Math.round(v)}\u00b0F`]);
  }
  if (has("frz") && G.frz && fin(G.frz[i])) {
    const v = G.frz[i], sn = G.snow[i], what = G.pass === "Mt. Baker Ski Area" ? "base" : "pass";
    const d = (h) => { const r = Math.round((h - G.elev) / 100) * 100; return r === 0 ? `snow level at ${what}` : `snow ${Math.abs(r).toLocaleString("en-US")} ft ${r > 0 ? "above" : "below"} ${what}`; };
    rows.push(["Freezing", `${ft100(v)} ft`], ["Snow \u2248", `${ft100(sn)} ft`], ["", d(sn)]);
    if (G.ens && G.ens.p25 && fin(G.ens.p25[i])) rows.splice(rows.length - 1, 0, ["25\u201375%", `${ft100(G.ens.p25[i])}\u2013${ft100(G.ens.p75[i])} ft`]);
  }
  if (has("snow") && G.s6) {
    let s6 = null;
    if (G.s6x && G.s6x.length) { let j = 0; G.s6x.forEach((tx, k) => { if (Math.abs(tx - t) < Math.abs(G.s6x[j] - t)) j = k; }); s6 = G.s6[j]; }
    else if (G.f) { const tgt = Math.max(6, Math.ceil(G.f[i] / 6) * 6); G.f.forEach((ff, j) => { if (ff === tgt && fin(G.s6[j])) s6 = G.s6[j]; }); }
    const tot = last(G.srun);
    if (fin(s6)) rows.push(["Snow / 6 h", `${s6.toFixed(s6 < 10 ? 1 : 0)}\u2033`]);
    if (fin(tot)) rows.push(["Snow total", `${tot.toFixed(1)}\u2033`]);
  } else if (has("snowtot") && G.srun) {
    const tot = last(G.srun); if (fin(tot)) rows.push(["Snow total", `${tot.toFixed(1)}\u2033`]);
  }
  if (has("pcp") && (G.pinc || G.prun)) {
    const inc = last(G.pinc), tot = last(G.prun), st = G.pstep || 3;
    if (fin(inc)) rows.push([`Precip / ${st} h`, `${(+inc).toFixed(2)}\u2033`]);
    if (fin(tot)) rows.push(["Precip total", `${(+tot).toFixed(2)}\u2033`]);
  }
  if (has("wind")) {
    if (G.gust && fin(G.gust[i])) rows.push(["Gusts", `${Math.round(G.gust[i])} mph`]);
    if (G.wind && fin(G.wind[i])) rows.push(["Wind", `${Math.round(G.wind[i])} mph`]);
  }
  const frz = has("frz") && G.frz && fin(G.frz[i]) ? Math.round(G.frz[i] / 100) * 100 : null;
  const snow = has("frz") && G.snow && fin(G.snow[i]) ? Math.round(G.snow[i] / 100) * 100 : null;
  return { t, i, rows, frz, snow };
}
const esc = (s) => String(s).replace(/[&<>]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[ch]);
function frzTipEl(host, id) {
  let tip = document.getElementById(id); if (tip) return tip;
  tip = document.createElement("div"); tip.id = id; tip.className = "frz-tip";
  tip.style.cssText = "position:absolute;pointer-events:none;z-index:5;background:#1d2027f2;color:#fff;border:1px solid #7d828c;border-radius:6px;padding:3px 8px;font:600 12.5px Montserrat,system-ui,sans-serif;line-height:1.35;display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 8px;box-sizing:border-box;max-width:calc(100% - 16px)";
  tip.hidden = true;
  if (!document.getElementById("frzTipCSS")) { const st = document.createElement("style"); st.id = "frzTipCSS"; st.textContent = ".frz-tip[hidden],#frz-x[hidden]{display:none!important}.frz-tip span{white-space:nowrap}.frz-tip b{color:#5fa8ff;font-weight:700}.frz-tip i{color:#8fd3ff;font-style:normal}"; document.head.appendChild(st); }
  host.appendChild(tip); return tip;
}
function frzTipHTML(info) { return info.rows.map(([k, v]) => `<span>${k ? `<b${k.startsWith("Snow") ? ' style="color:#8fd3ff"' : k === "Temp" ? ' style="color:#ffb0b2"' : k.startsWith("Precip") ? ' style="color:#6fd38a"' : k === "Gusts" || k === "Wind" ? ' style="color:#ffb347"' : ""}>${esc(k)}</b> ` : ""}${esc(v)}</span>`).join(""); }
function bindChartReadout(img) {
  const host = img.parentNode; if (getComputedStyle(host).position === "static") host.style.position = "relative";
  const tip = frzTipEl(host, "frz-tip");
  let line = document.getElementById("frz-x"); if (!line) { line = document.createElement("div"); line.id = "frz-x"; line.hidden = true; line.style.cssText = "position:absolute;pointer-events:none;z-index:4;width:0;border-left:1px dashed #f4f2eecc"; host.appendChild(line); }
  const hide = () => { tip.hidden = true; line.hidden = true; window.__frzReadout = null; };
  hide();
  if (img._frzBound) return; img._frzBound = true;
  const at = (e) => {
    const G = img.__hover; if (!G || !G.pans || !G.pans.length || img.hidden) { hide(); return false; }
    const e0 = img.getBoundingClientRect(), hr = host.getBoundingClientRect(), nw = img.naturalWidth || G.W, nh = img.naturalHeight || G.H, fit = Math.min(e0.width / nw, e0.height / nh);
    const b = { left: e0.left + (e0.width - nw * fit) / 2, top: e0.top + (e0.height - nh * fit) / 2, width: nw * fit, height: nh * fit }, sx = b.width / G.W, sy = b.height / G.H;
    const x = (e.clientX - b.left) / sx, y = (e.clientY - b.top) / sy;
    const y0 = G.pans[0].box.t, y1 = G.pans[G.pans.length - 1].box.b;
    if (x < G.L || x > G.R || y < y0 - 8 || y > y1 + 8) { hide(); return false; }
    const [t0, t1] = hoverSpan(G), tm = t0 + (x - G.L) / Math.max(1, G.R - G.L) * (t1 - t0); let i = 0;
    G.t.forEach((t, j) => { if (Math.abs(t - tm) < Math.abs(G.t[i] - tm)) i = j; });
    const info = chartRows(G, i); if (!info || info.rows.length < 2) { hide(); return false; }
    const X = (t) => G.L + (t - t0) / Math.max(1, t1 - t0) * (G.R - G.L);
    const plot = { x: b.left - hr.left + G.L * sx, y: b.top - hr.top + y0 * sy, w: (G.R - G.L) * sx, h: (y1 - y0) * sy };
    const lx0 = b.left - hr.left + X(info.t) * sx;
    line.style.left = lx0 + "px"; line.style.top = plot.y + "px"; line.style.height = plot.h + "px"; line.hidden = false;
    tip.innerHTML = frzTipHTML(info); tip.hidden = false; tip.style.fontSize = hr.width < 600 ? "11.5px" : "12.5px"; tip.style.maxWidth = Math.min(hr.width < 600 ? 280 : 420, Math.max(140, plot.w * 0.62)) + "px"; tip.style.left = "0px"; tip.style.top = "0px";
    const tw = tip.offsetWidth, th = tip.offsetHeight, gap = 3;
    let lx = Math.min(Math.max(plot.x, lx0 - tw / 2), plot.x + plot.w - tw), ly = plot.y - th - gap;
    if (ly < 38) { ly = plot.y + plot.h + gap; if (ly + th > hr.height - 4) ly = Math.max(2, plot.y + 8); }
    if (lx + tw > hr.width - 4) lx = Math.max(4, hr.width - tw - 4); if (lx < 4) lx = 4;
    ly = Math.max(2, Math.min(ly, hr.height - th - 4));
    tip.style.left = lx + "px"; tip.style.top = ly + "px";
    window.__frzReadout = { t: info.t, i, frz: info.frz, snow: info.snow, rows: info.rows, x: lx0, plot, tip: { x: lx, y: ly, w: tip.offsetWidth, h: tip.offsetHeight } };
    return true;
  };
  window.__frzAt = (cx, cy) => at({ clientX: cx, clientY: cy });
  window.__chartAt = (cx, cy) => at({ clientX: cx, clientY: cy });
  img.addEventListener("pointermove", (e) => {
    if (e.pointerType === "touch") {
      if (!hold || e.pointerId !== hold.id) return;
      const dx = e.clientX - hold.x, dy = e.clientY - hold.y;
      if (!hold.fired) {
        if (Math.hypot(dx, dy) < 12) return;
        if (Math.abs(dx) <= Math.abs(dy)) { clearTimeout(hold.tid); hold = null; return; }
        hold.fired = true; try { img.setPointerCapture(e.pointerId); } catch (err) { /* already captured */ }
      }
      at(e); return;
    }
    at(e);
  });
  img.addEventListener("pointerleave", (e) => { if (e.pointerType !== "touch") hide(); });
  let hold = null;
  img.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "touch") return;
    hold = { id: e.pointerId, x: e.clientX, y: e.clientY, fired: false, tid: setTimeout(() => { if (hold) hold.fired = at({ clientX: hold.x, clientY: hold.y }); }, 280) };
  });
  img.addEventListener("touchmove", (e) => { if (hold && hold.fired) e.preventDefault(); }, { passive: false });
  img.addEventListener("contextmenu", (e) => { if (hold && hold.fired) e.preventDefault(); });
  const end = (e) => { if (!hold || e.pointerId !== hold.id) return; clearTimeout(hold.tid);
    if (e.type === "pointerup" && !hold.fired && Math.hypot(e.clientX - hold.x, e.clientY - hold.y) < 12) at(e); hold = null; };
  img.addEventListener("pointerup", end); img.addEventListener("pointercancel", (e) => { if (hold && e.pointerId === hold.id) { clearTimeout(hold.tid); hold = null; } });
}
// phones: Download image opens the share sheet with the PNG (iOS "Save Image"); desktop keeps the plain download (Benjamin 10-31 8:49 AM)
let DL = null;
document.addEventListener("click", (e) => {
  const a = e.target.closest && e.target.closest("#dl-meteo"); if (!a || !DL || a.getAttribute("aria-disabled") === "true") return;
  if (!matchMedia("(pointer: coarse)").matches || !navigator.share || !navigator.canShare) return;
  const file = new File([DL.blob], DL.name, { type: "image/png" }); if (!navigator.canShare({ files: [file] })) return;
  e.preventDefault(); navigator.share({ files: [file], title: DL.name }).catch(() => {});
});
function sameKind(pid, s) { const cur = SECTIONS.flatMap((x) => x.products).find((p) => p.id === pid); const m = cur && s.products.find((p) => p.kind && p.kind === cur.kind); return (m || s.products.find((p) => p.kind) || s.products[0]).id; }
function altProducts(sec) { return sec.products.filter((p) => p.kind && p.id !== S.prod).slice(0, 6).map((p) => [p.label, () => { S.prod = p.id; render(); }]); }
function memTowns(towns) { return towns.filter((t) => ["seattle", "spokane", "yakima", "bellingham", "snoqualmie", "stevens"].includes(t.id) && t.id !== S.town).map((t) => [t.label, () => { S.town = t.id; render(); }]); }
addEventListener("hashchange", () => { const a = [S.sec, S.town, S.prod, S.pinRun ? S.run : "", S.cmp].join("|"); readHash(); if ([S.sec, S.town, S.prod, S.pinRun ? S.run : "", S.cmp].join("|") !== a) { if (!secObj()) S.sec = "eps"; render(); } });
(async function init() {
  readHash(); if (!secObj()) S.sec = "eps";
  try { await Promise.race([Promise.all(["800 16px Montserrat", "700 12px Montserrat", "600 12px Montserrat", "500 11px Montserrat"].map((f) => document.fonts.load(f))), new Promise((r) => setTimeout(r, 2500))]); } catch (e) { /* system font */ }
  let lm = null;
  try { const r = await fetch(DATA + "manifest.json", { cache: "no-cache" }); if (!r.ok) throw new Error(r.status); lm = Date.parse(r.headers.get("last-modified") || ""); S.man = mergeRunsX(await r.json()); }
  catch (e) { $("stamp").textContent = "Could not load the map list"; return; }
  const full = fmt({ weekday: "short", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" });
  const newest = Object.keys(S.man.runs).map((m) => runsOf(m)[0]).filter(Boolean).sort().pop();
  $("stamp").textContent = isFinite(lm) ? `Updated ${full.format(lm)} PT` : newest ? `Newest run ${full.format(runTime(newest))} PT` : "";
  render();
})();
