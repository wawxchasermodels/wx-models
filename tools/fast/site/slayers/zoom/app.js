// Zoomable pilot (WBWP-119): MapLibre vector basemap (roads / towns load with zoom) + HRRR drawn on the GPU.
// The weather texture holds VALUES (8-bit), filtered bilinearly on the GPU and colored per pixel with the site's stepped palette,
// so band edges stay crisp at every zoom (no blurry enlarged picture). Weather sits under roads, borders and every label.
import * as maplibregl from "./vendor/maplibre-gl.mjs";
const Q = new URLSearchParams(location.search);
const DATA = new URL("/d/", location.href).href;   // the site's own data path (/d/ = R2 through the site function, read-only), from any page folder
let meta = await fetch("data/meta.json").then(r => r.json()); const PAL = await fetch("palettes.json").then(r => r.json());
// ---- 12-08 PM LIVE mode: read the live site's CURRENT HRRR run (read-only, same origin /d/ like the site itself; no new data written anywhere).
// The site stores each hour as packed 8-bit RGB PNGs on HRRR's own Lambert grid (crop rows i0.., cols j0.. of the 3 km CONUS grid, row 0 = south),
// with per-hour value ranges in run.json. Here each hour is decoded and resampled (bilinear) once into the same Web-Mercator value texture the
// pilot already draws. ?live=0 = the old 12-08 22Z snapshot in data/.
const LIVE = Q.get("live") === "0" ? null : await (async () => { try {
  const man = await fetch(DATA + "manifest.json", { cache: "no-cache" }).then(r => r.ok ? r.json() : null, () => null);
  if (!man || !man.runs || !man.runs.hrrr || !man.models || !man.models.hrrr) return null;
  let R = null, run = null;
  // newest run that is complete (or has at least 18 hours in); a run still coming in is used only when no other is readable
  let R3 = null, run3 = null;
  for (const r_ of man.runs.hrrr.slice().reverse()) { const x = await fetch(`${DATA}runs/hrrr/${r_}/run.json`, { cache: "no-cache" }).then(r => r.ok ? r.json() : null, () => null);
    if (!x || !x.steps || x.steps.length < 3) continue; if (x.complete || x.steps.length >= 18) { R = x; run = r_; break; } if (!R3) { R3 = x; run3 = r_; } }
  if (!R) { R = R3; run = run3; }
  if (!R) return null;
  // The run itself identifies which of the two HRRR grids it uses, even if a cached manifest is from before the cutover.
  const NX = R.grid.nx, NY = R.grid.ny;
  const crop = NX === 1799 && NY === 1059 ? [0, 1059, 0, 1799] : NX === 649 && NY === 475 ? [584, 1059, 0, 649] : man.models.hrrr.crop;
  const I0 = crop[0], J0 = crop[2];
  const RE = 6371229.0, p1 = 38.5 * Math.PI / 180, nn = Math.sin(p1), FF = Math.cos(p1) * Math.pow(Math.tan(Math.PI / 4 + p1 / 2), nn) / nn, rho0 = RE * FF / Math.pow(Math.tan(Math.PI / 4 + p1 / 2), nn), L0 = -97.5 * Math.PI / 180;
  const fwd = (la, lo) => { const rho = RE * FF / Math.pow(Math.tan(Math.PI / 4 + la * Math.PI / 360), nn), t = nn * (lo * Math.PI / 180 - L0); return [rho * Math.sin(t), rho0 - rho * Math.cos(t)]; };
  const inv = (x, y) => { const rho = Math.sign(nn) * Math.hypot(x, rho0 - y), t = Math.atan2(x, rho0 - y); return [2 * Math.atan(Math.pow(RE * FF / rho, 1 / nn)) * 180 / Math.PI - 90, (t / nn + L0) * 180 / Math.PI]; };
  const [X0, Y0] = fwd(21.138123, -122.719528), D = 3000;   // HRRR grid point (0, 0)
  const ij = (la, lo) => { const [x, y] = fwd(la, lo); return [(y - Y0) / D - I0, (x - X0) / D - J0]; };
  let lo0 = 1e9, lo1 = -1e9, la0 = 1e9, la1 = -1e9;
  const edge = (i, j) => { const [la, lo] = inv(X0 + (j + J0) * D, Y0 + (i + I0) * D); lo0 = Math.min(lo0, lo); lo1 = Math.max(lo1, lo); la0 = Math.min(la0, la); la1 = Math.max(la1, la); };
  for (let k = 0; k <= 64; k++) { const fi = k / 64 * (NY - 1), fj = k / 64 * (NX - 1); edge(fi, 0); edge(fi, NX - 1); edge(0, fj); edge(NY - 1, fj); }
  return { man, R, run, NX, NY, ij, bounds: [lo0, la0, lo1, la1] };
} catch (e) { console.warn("live HRRR unavailable", e); return null; } })();
// 12-08 late: on the site there is no saved snapshot: without a readable live HRRR run say so plainly instead of a broken map
if (!LIVE && !(await fetch("data/t2m_f00.png", { method: "HEAD" }).then(r => r.ok, () => false))) {
  document.body.insertAdjacentHTML("beforeend", '<div style="position:fixed;inset:0;display:grid;place-items:center;background:#16181d;color:#e8eaee;font:600 18px Montserrat,system-ui,sans-serif;z-index:99">The live HRRR run could not be read right now. Please reload in a minute.</div>');
  throw new Error("zoomable: no live HRRR run");
}
if (LIVE) {
  const mY = la => Math.log(Math.tan(Math.PI / 4 + la * Math.PI / 360)), [a0, b0, a1, b1] = LIVE.bounds, W = 1800, H = Math.round(W * (mY(b1) - mY(b0)) / ((a1 - a0) * Math.PI / 180));
  meta = { model: "HRRR 3 km", run: LIVE.R.init, bounds: LIVE.bounds, w: W, h: H, live: LIVE.run,
           fields: { t2m: { lo: -40, hi: 110 }, refc: { lo: -10, hi: 75 }, gust: { lo: 0, hi: 90 } }, hours: LIVE.R.steps.map(s => ({ f: s.f, valid: s.valid })) };
  window.__live = { run: LIVE.run, hours: meta.hours.length, bounds: LIVE.bounds.map(v => +v.toFixed(2)), tex: [W, H] };
}
// ---- 12-08 late: North America beyond the HRRR block = the live site's RRFS NA 13 km run (same three fields, hourly, same valid times),
// read-only from /d/ like HRRR. Drawn UNDER the HRRR layer; the two blend over a ~60 km ramp inside the HRRR block edge so the total
// opacity stays constant (no seam, no doubled colors). RRFS NA is a rotated lat-lon grid (cartopy RotatedPole 67E / 35N), row 0 = south.
const NA = false && LIVE && Q.get("na") !== "hrrr" ? await (async () => { try {   // 12-25 (Benjamin): leave outside HRRR blank; do not fill with RRFS NA
  const runs = (LIVE.man.runs.rrfsna || []).slice().reverse(); if (!runs.length) return null;
  // newest RRFS NA run that has (nearly) every HRRR valid time; else the one that has the most of them
  let R = null, run = null, best = -1; const want = new Set(meta.hours.map(h => Date.parse(h.valid)));
  for (const r_ of runs.slice(0, 3)) { const x = await fetch(`${DATA}runs/rrfsna/${r_}/run.json`, { cache: "no-cache" }).then(r => r.ok ? r.json() : null, () => null);
    if (!x || !x.steps) continue; const cov = x.steps.filter(s => want.has(Date.parse(s.valid))).length / want.size;
    if (cov > best) { best = cov; R = x; run = r_; } if (cov >= 0.9) break; }
  if (!R || best <= 0) return null;
  const NX = R.grid.nx, NY = R.grid.ny, RL0 = 299.0, RT0 = -36.9303, DR = 0.1083, sp = Math.sin(35 * Math.PI / 180), cp = Math.cos(35 * Math.PI / 180), d2r = Math.PI / 180;
  const ij = (la, lo) => { const lam = (lo - 247) * d2r, ph = la * d2r, cph = Math.cos(ph);
    let rl = Math.atan2(cph * Math.sin(lam), sp * cph * Math.cos(lam) + cp * Math.sin(ph)) / d2r; const rt = Math.asin(sp * Math.sin(ph) - cp * cph * Math.cos(lam)) / d2r;
    rl = ((rl % 360) + 360) % 360; if (rl < RL0 - 180) rl += 360; return [(rt - RT0) / DR, (rl - RL0) / DR]; };
  const bounds = [-172, 6, -46, 74], mY = la => Math.log(Math.tan(Math.PI / 4 + la * Math.PI / 360)), w = 1600, h = Math.round(w * (mY(74) - mY(6)) / (126 * d2r));
  const byV = new Map(R.steps.map(s => [Date.parse(s.valid), s.f]));
  return { R, run, NX, NY, ij, bounds, w, h, f: meta.hours.map(x => byV.get(Date.parse(x.valid)) ?? null) };
} catch (e) { console.warn("RRFS NA unavailable", e); return null; } })() : null;
if (NA) NA.mask = fetch(new URL("/slayers/static/mask_rrfsna_domain.png?v=20261115ef1", location.href)).then(r => r.ok ? r.blob() : Promise.reject(r.status))
  .then(b => createImageBitmap(b, { colorSpaceConversion: "none", premultiplyAlpha: "none" })).then(bm => {
    const c = new OffscreenCanvas(bm.width, bm.height), x = c.getContext("2d", { willReadFrequently: true }); x.drawImage(bm, 0, 0);
    const d = x.getImageData(0, 0, bm.width, bm.height).data, o = new Uint8Array(bm.width * bm.height); for (let k = 0; k < o.length; k++) o[k] = d[k * 4] > 127 ? 1 : 0; return o; })
  .catch(e => { console.warn("RRFS NA domain mask unavailable", e); return null; });
if (NA) window.__na = { run: NA.run, hours: NA.f.filter(x => x != null).length, tex: [NA.w, NA.h] };
const TITLES = { t2m: "2 m Temperature", refc: "Simulated Radar", gust: "Wind Gusts" }, UNITS = { t2m: "°F", refc: " dBZ", gust: " mph" };
const S = { prod: Q.get("prod") || "t2m", i: +(Q.get("f") || 0), playing: false, mixT: 1 };
// 12-08 late: with no ?f= the map opens on the hour nearest to now (not the run's first hour, which is many hours old)
if (Q.get("f") == null && meta.hours && meta.hours.length) { const now = Date.now(); let b = 0; meta.hours.forEach((h, k) => { if (Math.abs(Date.parse(h.valid) - now) < Math.abs(Date.parse(meta.hours[b].valid) - now)) b = k; }); S.i = b; }
const frame = Q.get("frame");
if (frame === "169" || frame === "916") { const [w, h] = frame === "169" ? [1920, 1080] : [1080, 1920]; const st = document.getElementById("stage");
  document.body.classList.add("fixed", "f" + frame); st.style.width = w + "px"; st.style.height = h + "px"; }
if (Q.get("clean")) document.body.classList.add("clean");
// 12-08 PM: Studio frames show the hour strip above the frame only when the window has room for it (never inside the frame)
if (frame === "169" || frame === "916") { const fit = () => document.body.classList.toggle("ctlroom", innerHeight - (frame === "169" ? 1080 : 1920) >= 62); fit(); addEventListener("resize", fit); }
const [LON0, LAT0, LON1, LAT1] = meta.bounds;
const mc = (lon, lat) => maplibregl.MercatorCoordinate.fromLngLat({ lng: lon, lat });
const p0 = mc(LON0, LAT1), p1 = mc(LON1, LAT0);

const style = await fetch("https://tiles.openfreemap.org/styles/positron").then(r => r.json());
// Basemap tuning: darker, crisper town names on a white halo; roads light over the weather; no landcover tints under the colors
for (const L of style.layers) {
  // Town / city / village / hamlet names come from OUR numbered labels (towns layer below), so the basemap's own copies are hidden: each town shows once.
  if (L.type === "symbol" && /^label_(city|city_capital|town|village|other)$/.test(L.id)) L.layout = Object.assign(L.layout || {}, { visibility: "none" });
  if (L.type === "symbol" && /^label_(state|country)/.test(L.id)) L.paint = Object.assign(L.paint || {}, { "text-color": "#3b3f46", "text-halo-color": "rgba(255,255,255,.85)" });
  if (/^highway_(motorway|major)_(inner|subtle)$/.test(L.id) || /^highway_motorway_bridge_inner$/.test(L.id)) L.paint = Object.assign(L.paint || {}, { "line-color": "#ffffff", "line-opacity": ["interpolate", ["linear"], ["zoom"], 5, 0.45, 8, 0.75, 11, 0.9] });
  if (/_casing$/.test(L.id) && /^highway/.test(L.id)) L.paint = Object.assign(L.paint || {}, { "line-color": "rgba(40,44,52,0.45)" });
  if (L.id === "highway_minor") L.paint = Object.assign(L.paint || {}, { "line-color": "#ffffff", "line-opacity": ["interpolate", ["linear"], ["zoom"], 8, 0.35, 12, 0.7] });
  if (/^boundary_/.test(L.id)) L.paint = Object.assign(L.paint || {}, { "line-color": "#2a2e35", "line-opacity": 0.7 });
}
// Studio frames (1920x1080 / 1080x1920) are watched on a TV: map text 1.5x (scale each layer's own size curve; zoom stays top-level)
const TXT = frame ? (frame === "916" ? 1.65 : 1.5) : 1;
const scaleSize = (v, k) => typeof v === "number" ? v * k : Array.isArray(v) && (v[0] === "interpolate" || v[0] === "step") && Array.isArray(v[2]) && v[2][0] === "zoom"
  ? v.map((x, i) => (i >= 3 && typeof x === "number" && ((v[0] === "interpolate" && (i - 3) % 2 === 1) || (v[0] === "step" && (i - 3) % 2 === 0))) ? x * k : x)
  : v && v.stops ? Object.assign({}, v, { stops: v.stops.map(([z, x]) => [z, typeof x === "number" ? x * k : x]) }) : v;
if (TXT !== 1) for (const L of style.layers) if (L.type === "symbol" && L.layout && L.layout["text-size"] != null) L.layout["text-size"] = scaleSize(L.layout["text-size"], TXT);
const firstAbove = style.layers.find(L => L.type !== "fill" && L.type !== "background").id;   // weather goes above land / water fills, below everything else

// Zoom-out to North America (Benjamin 6:27 PM): the lowest zoom is the one where a North America box (Alaska + western Canada to the
// Lower 48 and northern Mexico) fits the frame, so every frame (desktop, 16:9, 9:16) can reach a continental view. Beyond the HRRR box the
// background map keeps showing; the weather is only drawn inside its data.
const NA_BOX = [[-168, 14], [-52, 72]];
const NA_MINZ = (() => { const st = document.getElementById("stage"), w = st.clientWidth || innerWidth, h = st.clientHeight || innerHeight;
  const a = mc(NA_BOX[0][0], NA_BOX[1][1]), b = mc(NA_BOX[1][0], NA_BOX[0][1]);
  return Math.max(1.5, Math.min(4.6, Math.floor(Math.log2(Math.min((w - 20) / (512 * (b.x - a.x)), (h - 20) / (512 * (b.y - a.y)))) * 10) / 10)); })();
window.__naMinZoom = NA_MINZ;
const map = new maplibregl.Map({ container: "map", style, bounds: frame === "916" ? [-124.9, 45.4, -120.6, 49.1] : [-125.4, 45.3, -116.8, 49.3], fitBoundsOptions: { padding: 10 }, minZoom: NA_MINZ, maxZoom: 12.5,
  attributionControl: false, fadeDuration: 180, renderWorldCopies: false, dragRotate: false, pitchWithRotate: false });
map.touchZoomRotate.disableRotation();
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");
window.__map = map;

// ---- data: one 8-bit value texture per hour (value = lo + px / 254 * (hi - lo), 255 = outside the model)
const imgCache = new Map();
function loadHour(prod, f) {
  const k = `${prod}_f${String(f).padStart(2, "0")}`; if (imgCache.has(k)) return imgCache.get(k);
  const p = LIVE ? liveHour(prod, f) : fetch(`data/${k}.png`).then(r => r.blob()).then(b => createImageBitmap(b, { colorSpaceConversion: "none", premultiplyAlpha: "none" }));
  imgCache.set(k, p); p.catch(() => imgCache.delete(k)); return p;
}
// LIVE: resample table (built once per source): every texture pixel -> its 4 grid neighbours + weights; -1 = outside that model's grid.
// w = HRRR blend weight at that pixel (0 at the HRRR crop edge -> 1 at RAMP grid points inside), the same field for both layers.
const RAMP = 20;   // HRRR grid points (3 km) = 60 km
const hrrrW = (la, lo) => { const [fi, fj] = LIVE.ij(la, lo), d = Math.min(fi, fj, LIVE.NY - 1 - fi, LIVE.NX - 1 - fj) / RAMP; if (!(d > 0)) return 0; const t = Math.min(1, d); return t * t * (3 - 2 * t); };
function buildLUT(G, W, H, B) {
  const [a0, b0, a1, b1] = B, mY = la => Math.log(Math.tan(Math.PI / 4 + la * Math.PI / 360));
  const m0 = mY(b0), m1 = mY(b1), idx = new Int32Array(W * H), wx = new Float32Array(W * H), wy = new Float32Array(W * H), w = new Uint8Array(W * H), NX = G.NX, NY = G.NY;
  for (let py = 0; py < H; py++) { const la = (2 * Math.atan(Math.exp(m1 - (py + 0.5) / H * (m1 - m0))) - Math.PI / 2) * 180 / Math.PI;
    for (let px = 0; px < W; px++) { const lo = a0 + (px + 0.5) / W * (a1 - a0), [fi, fj] = G.ij(la, lo), i = Math.floor(fi), j = Math.floor(fj), k = py * W + px;
      w[k] = Math.round(255 * hrrrW(la, lo));
      if (i < 0 || j < 0 || i >= NY - 1 || j >= NX - 1) { idx[k] = -1; continue; } idx[k] = i * NX + j; wy[k] = fi - i; wx[k] = fj - j; } }
  return { idx, wx, wy, w };
}
let LUT = null, NLUT = null;
const liveLUT = () => LUT || (LUT = buildLUT(LIVE, meta.w, meta.h, meta.bounds));
const naLUT = () => NLUT || (NLUT = buildLUT(NA, NA.w, NA.h, NA.bounds));
async function fetchGrid(G, prod, f) {   // one hour of one field on the model's own grid, decoded with the run's per-hour range
  const R = G.R, st = R.steps.find(s => s.f === f), pk = (st.packs && st.packs[prod]) || [prod, 0], rg = st.ranges[prod];
  if (!rg) throw new Error("no " + prod + " at f" + f);
  const url = `${DATA}${R.base}/` + R.file.replace("{name}", pk[0]).replace("{f:03d}", String(f).padStart(3, "0"));
  const bm = await fetch(url).then(r => { if (!r.ok) throw new Error(url + " " + r.status); return r.blob(); }).then(b => createImageBitmap(b, { colorSpaceConversion: "none", premultiplyAlpha: "none" }));
  const cv = new OffscreenCanvas(bm.width, bm.height), cx = cv.getContext("2d", { willReadFrequently: true }); cx.drawImage(bm, 0, 0);
  const d = cx.getImageData(0, 0, bm.width, bm.height).data, src = new Float32Array(G.NX * G.NY), [lo, hi] = rg, sq = rg[2] === 2, ch = pk[1];
  for (let k = 0; k < src.length; k++) { const q = d[k * 4 + ch] / 255; src[k] = sq ? lo + q * q * (hi - lo) : lo + q * (hi - lo); }
  if (G.mask) { const M = await G.mask; if (M) for (let k = 0; k < src.length; k++) if (M[k]) src[k] = NaN; }   // RRFS NA: outside its own domain = no data
  return src;
}
function resample(src, NX, L, n, prod) {
  const { idx, wx, wy } = L, F = meta.fields[prod], out = new Uint8Array(n), sc = 254 / (F.hi - F.lo);
  for (let k = 0; k < n; k++) { const b = idx[k]; if (b < 0) { out[k] = 255; continue; } const x = wx[k], y = wy[k];
    const v = (src[b] * (1 - x) + src[b + 1] * x) * (1 - y) + (src[b + NX] * (1 - x) + src[b + NX + 1] * x) * y;
    out[k] = v !== v ? 255 : Math.max(0, Math.min(254, Math.round((v - F.lo) * sc))); }
  return out;
}
const naCache = new Map();
function loadNA(prod, i) {   // RRFS NA texture for HRRR hour index i (same valid time); all 255 (nothing drawn) when RRFS NA lacks that hour
  const f = NA.f[i], k = prod + "/" + f; if (naCache.has(k)) return naCache.get(k);
  const p = (f == null ? Promise.resolve(new Uint8Array(NA.w * NA.h).fill(255)) : fetchGrid(NA, prod, f).then(src => resample(src, NA.NX, naLUT(), NA.w * NA.h, prod)))
    .then(data => ({ width: NA.w, height: NA.h, data }));
  naCache.set(k, p); p.catch(() => naCache.delete(k)); return p;
}
const LIVE_TV = {};   // live town values {prod: {f: [..]}} filled as hours load (nearest grid point to the town's airport pin, like the snapshot tool)
const r2e = v => { const r = Math.round(v); return (Math.abs(v % 1) === 0.5 && r % 2) ? r - 1 : r; };   // half-even, as the site / numpy round
async function liveHour(prod, f) {
  const src = await fetchGrid(LIVE, prod, f), NX = LIVE.NX, NY = LIVE.NY, out = resample(src, NX, liveLUT(), meta.w * meta.h, prod);
  const tv = []; for (const t of TWN_LIVE) { const [fi, fj] = LIVE.ij(t.sa ?? t.lat, t.so ?? t.lon), i = Math.round(fi), j = Math.round(fj);
    if (i < 0 || j < 0 || i >= NY || j >= NX) { tv.push(null); continue; } const v = src[i * NX + j]; tv.push(prod === "refc" && v < 5 ? -999 : r2e(v)); }
  (LIVE_TV[prod] || (LIVE_TV[prod] = {}))[String(f)] = tv;
  return { width: meta.w, height: meta.h, data: out };
}
const TWN_LIVE = LIVE ? (await fetch("data/towns.json").then(r => r.json())).towns : [];
const readCache = new Map();
async function readout(prod, f) {   // CPU copy for the hover value
  const k = `${prod}/${f}`; if (readCache.has(k)) return readCache.get(k);
  const bm = await loadHour(prod, f); if (bm.data) { const r = { w: bm.width, h: bm.height, px: bm.data }; readCache.set(k, r); return r; }
  const c = new OffscreenCanvas(bm.width, bm.height), x = c.getContext("2d", { willReadFrequently: true }); x.drawImage(bm, 0, 0);
  const d = x.getImageData(0, 0, bm.width, bm.height).data, o = new Uint8Array(bm.width * bm.height); for (let i = 0; i < o.length; i++) o[i] = d[i * 4];
  const r = { w: bm.width, h: bm.height, px: o }; readCache.set(k, r); return r;
}

// ---- palette: the site's stepped levels -> a 1024-px lookup across [lo, hi] (NEAREST, so bands stay crisp)
function palPixels(prod) {
  const P = PAL[prod], F = meta.fields[prod], N = 1024, o = new Uint8Array(N * 4), hex = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  const L = P.levels, C = P.colors.map(hex), under = P.under ? hex(P.under) : null, over = P.over ? hex(P.over) : C[C.length - 1];
  for (let i = 0; i < N; i++) {
    const v = F.lo + (i + 0.5) / N * (F.hi - F.lo); let c = null, a = 255;
    if (P.min_show != null && v < P.min_show) a = 0;
    if (v < L[0]) c = under || C[0]; else if (v >= L[L.length - 1]) c = over; else { let k = 0; while (k < L.length - 2 && v >= L[k + 1]) k++; c = C[k]; }
    o.set([c[0], c[1], c[2], a], i * 4);
  }
  return o;
}

// ---- WebGL2 custom layer
const VS = `#version 300 es
uniform mat4 u_m; uniform vec4 u_box; in vec2 a; out vec2 v_uv;
void main(){ v_uv = a; gl_Position = u_m * vec4(mix(u_box.x, u_box.z, a.x), mix(u_box.y, u_box.w, a.y), 0.0, 1.0); }`;
const FS = `#version 300 es
precision highp float; uniform sampler2D u_a, u_b, u_pal, u_w; uniform float u_t, u_op, u_mode; uniform vec2 u_px; in vec2 v_uv; out vec4 o;
float val(sampler2D s){ return texture(s, v_uv).r; }
float ok(sampler2D s){ // no-data (255) anywhere in the 2x2 footprint -> outside the model
  vec2 e = u_px * 0.5; return step(texture(s, v_uv + vec2(-e.x,-e.y)).r, 0.998) * step(texture(s, v_uv + vec2(e.x,e.y)).r, 0.998); }
void main(){
  vec2 fw = fwidth(v_uv);   // derivatives first (before any discard)
  float va = val(u_a) * 255.0 / 254.0, vb = val(u_b) * 255.0 / 254.0; float v = mix(va, vb, u_t);
  float m = mix(ok(u_a), ok(u_b), u_t); if (m < 0.5) discard;
  vec4 c = texture(u_pal, vec2(clamp(v, 0.0, 1.0), 0.5)); if (c.a < 0.01) discard;
  // 12-08 PM: soft edge where the data block ends (was a hard cut, very visible zoomed out): fade over ~28 screen px (at least 1.2 % of the block)
  vec2 d = min(v_uv, 1.0 - v_uv), fz = max(fw * 28.0, vec2(0.012));
  float edge = smoothstep(0.0, 1.0, min(d.x / fz.x, d.y / fz.y));
  // and the same softening along the model's own no-data edge (HRRR's slanted west boundary): coverage of a wider footprint
  vec2 q = max(fw * 6.0, u_px * 2.0);
  float cov = 0.25 * (step(texture(u_b, v_uv + vec2(-q.x, 0.0)).r, 0.998) + step(texture(u_b, v_uv + vec2(q.x, 0.0)).r, 0.998) + step(texture(u_b, v_uv + vec2(0.0, -q.y)).r, 0.998) + step(texture(u_b, v_uv + vec2(0.0, q.y)).r, 0.998));
  float a = u_op * edge * mix(0.35, 1.0, cov);
  // 12-08 late: u_mode 1 = HRRR over RRFS NA: fade by the data-space HRRR weight w; u_mode 2 = RRFS NA under HRRR: the complement, so
  // HRRR (a = op*w) over NA (a = op*(1-w)/(1-op*w)) always sums to opacity op
  if (u_mode > 0.5 && u_mode < 1.5) a = u_op * texture(u_w, v_uv).r;
  else if (u_mode > 1.5) { float wh = texture(u_w, v_uv).r; a *= (1.0 - wh) / max(0.001, 1.0 - u_op * wh); }
  o = vec4(c.rgb * a, a);   // premultiplied
}`;
const makeLayer = (id, P0, P1, mode) => ({
  id, type: "custom", renderingMode: "2d", P0, P1, mode, mask: null,
  onAdd(m, gl) {
    this.gl = gl; const sh = (t, s) => { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; };
    const p = this.prog = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(p);
    this.buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    const tex = (filter) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, filter], [gl.TEXTURE_MAG_FILTER, filter], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); return t; };
    this.ta = tex(gl.LINEAR); this.tb = tex(gl.LINEAR); this.tp = tex(gl.NEAREST); this.tw = tex(gl.LINEAR); this.ready = false; this.maskUp = false;
  },
  upload(t, bm) { const gl = this.gl; gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); if (bm.data) gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, bm.width, bm.height, 0, gl.RED, gl.UNSIGNED_BYTE, bm.data); else gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, bm); this.W = bm.width; this.H = bm.height; },
  setPal(px) { const gl = this.gl; gl.bindTexture(gl.TEXTURE_2D, this.tp); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1024, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, px); },
  render(gl, o) {
    if (!this.ready) return; const p = this.prog; gl.useProgram(p);
    if (!this.maskUp && this.mask) { gl.bindTexture(gl.TEXTURE_2D, this.tw); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, this.mask.w, this.mask.h, 0, gl.RED, gl.UNSIGNED_BYTE, this.mask.data); this.maskUp = true; }
    gl.uniformMatrix4fv(gl.getUniformLocation(p, "u_m"), false, (o.defaultProjectionData && o.defaultProjectionData.mainMatrix) || o.modelViewProjectionMatrix);
    gl.uniform4f(gl.getUniformLocation(p, "u_box"), this.P0.x, this.P0.y, this.P1.x, this.P1.y); gl.uniform1f(gl.getUniformLocation(p, "u_mode"), this.mask ? this.mode : 0);
    gl.uniform1f(gl.getUniformLocation(p, "u_t"), S.mixT); gl.uniform1f(gl.getUniformLocation(p, "u_op"), S.prod === "refc" ? 0.92 : 0.86);
    gl.uniform2f(gl.getUniformLocation(p, "u_px"), 1 / this.W, 1 / this.H);
    [[this.ta, "u_a"], [this.tb, "u_b"], [this.tp, "u_pal"], [this.tw, "u_w"]].forEach(([t, n], k) => { gl.activeTexture(gl.TEXTURE0 + k); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(gl.getUniformLocation(p, n), k); });
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf); const al = gl.getAttribLocation(p, "a"); gl.enableVertexAttribArray(al); gl.vertexAttribPointer(al, 2, gl.FLOAT, false, 0, 0);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
});
const layer = makeLayer("wx", p0, p1, 1);
if (LIVE && NA) layer.mask = { w: meta.w, h: meta.h, data: liveLUT().w };   // HRRR fades into RRFS NA (no NA: old screen-space soft edge)
const layerNA = NA ? makeLayer("wxna", mc(NA.bounds[0], NA.bounds[3]), mc(NA.bounds[2], NA.bounds[1]), 2) : null;
if (layerNA) layerNA.mask = { w: NA.w, h: NA.h, data: naLUT().w };

// ---- UI
const $ = id => document.getElementById(id);
const fmtValid = iso => { const d = new Date(iso); return d.toLocaleString("en-US", { timeZone: "America/Los_Angeles", weekday: "short", month: "numeric", day: "numeric" }).replace(",", "") + " · " + d.toLocaleString("en-US", { timeZone: "America/Los_Angeles", hour: "numeric" }) + " PT"; };
$("runl").textContent = `${new Date(meta.run).toLocaleString("en-US", { timeZone: "UTC", hour: "2-digit", hour12: false })}Z run${meta.live ? " · live" : ""}`;
if (NA) { const c = document.querySelector(".cred"); if (c) c.textContent = "NOAA HRRR 3 km · beyond it NOAA RRFS 13 km (public domain) · Map: OpenFreeMap, © OpenMapTiles, © OpenStreetMap contributors"; }
const hrs = meta.hours, n = hrs.length;
function drawLegend() {
  const P = PAL[S.prod], c = $("lc").getContext("2d"), L = P.levels, C = P.colors, W = 600;
  $("lt").textContent = P.key || TITLES[S.prod]; c.clearRect(0, 0, W, 24);
  C.forEach((col, k) => { c.fillStyle = col; c.fillRect(Math.floor(k / C.length * W), 0, Math.ceil(W / C.length) + 1, 24); });
  const lb = $("lb"); lb.innerHTML = ""; const step = Math.max(1, Math.round(L.length / 8));
  L.forEach((v, k) => { if (k % step) return; const s = document.createElement("span"); s.style.left = (k / C.length * 100) + "%"; s.textContent = Math.round(v); lb.appendChild(s); });
}
function ticks() {
  const t = $("ticks"), tr = $("track"); t.innerHTML = ""; tr.querySelectorAll(".tick").forEach(e => e.remove());
  hrs.forEach((h, k) => { const x = k / (n - 1) * 100; const tk = document.createElement("div"); tk.className = "tick"; tk.style.left = x + "%"; tr.appendChild(tk);
    const hr = new Date(h.valid).toLocaleString("en-US", { timeZone: "America/Los_Angeles", hour: "numeric" });
    if (k % 3 === 0) { const s = document.createElement("span"); s.style.left = x + "%"; s.textContent = hr.replace(" ", "").toLowerCase(); t.appendChild(s); } });
}
let seq = 0, anim = null;
async function show(i, prod = S.prod, instant = false) {
  const my = ++seq; i = Math.max(0, Math.min(n - 1, i));
  const [bm, bn] = await Promise.all([loadHour(prod, hrs[i].f), layerNA ? loadNA(prod, i).catch(() => null) : null]); if (my !== seq) return;
  const changedProd = prod !== layer.prod;
  if (changedProd) { layer.setPal(palPixels(prod)); layer.prod = prod; if (layerNA) layerNA.setPal(palPixels(prod)); }
  const bnx = bn || (layerNA ? { width: 1, height: 1, data: new Uint8Array([255]) } : null);
  // crossfade: old image stays in A, new one goes to B and fades in over 220 ms (Windy-style), or snaps when scrubbing fast / switching product
  if (!layer.ready || changedProd || instant) { layer.upload(layer.ta, bm); layer.upload(layer.tb, bm);
    if (layerNA) { layerNA.upload(layerNA.ta, bnx); layerNA.upload(layerNA.tb, bnx); layerNA.ready = true; } S.mixT = 1; layer.ready = true; map.triggerRepaint(); }
  else {
    if (anim) cancelAnimationFrame(anim);
    const tmp = layer.ta; layer.ta = layer.tb; layer.tb = tmp; layer.upload(layer.tb, bm);
    if (layerNA) { const t2 = layerNA.ta; layerNA.ta = layerNA.tb; layerNA.tb = t2; layerNA.upload(layerNA.tb, bnx); } S.mixT = 0; const t0 = performance.now();
    const step = () => { S.mixT = Math.min(1, (performance.now() - t0) / 220); map.triggerRepaint(); if (S.mixT < 1) anim = requestAnimationFrame(step); };
    anim = requestAnimationFrame(step);
  }
  S.i = i; S.prod = prod;
  $("title").textContent = TITLES[prod]; $("valid").textContent = fmtValid(hrs[i].valid) + `  ·  F+${hrs[i].f}`;
  const x = i / (n - 1) * 100; $("knob").style.left = x + "%"; $("fill").style.width = x + "%";
  document.querySelectorAll("#seg button").forEach(b => b.classList.toggle("on", b.dataset.p === prod));
  if (changedProd) drawLegend();
  for (const d of [1, 2, -1]) if (hrs[i + d]) { loadHour(prod, hrs[i + d].f).catch(() => {}); if (layerNA) loadNA(prod, i + d).catch(() => {}); }   // prefetch neighbors
  setTownNumbers(prod, hrs[i].f); map.triggerRepaint();
  window.__zoomState = { prod, f: hrs[i].f, ready: true };
}
document.querySelectorAll("#seg button").forEach(b => b.onclick = () => show(S.i, b.dataset.p));
const PLAY = '<svg viewBox="0 0 16 16"><path d="M4 2.5v11l9.5-5.5z" fill="currentColor"/></svg>', PAUSE = '<svg viewBox="0 0 16 16"><path d="M3.5 2.5h3.2v11H3.5zM9.3 2.5h3.2v11H9.3z" fill="currentColor"/></svg>';
$("play").innerHTML = PLAY; let timer = null;
$("play").onclick = () => { S.playing = !S.playing; $("play").innerHTML = S.playing ? PAUSE : PLAY; clearInterval(timer); if (S.playing) timer = setInterval(() => show((S.i + 1) % n), 650); };
{ const tr = $("track"); let drag = false; const at = e => { const r = tr.getBoundingClientRect(); return Math.round(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * (n - 1)); };
  tr.addEventListener("pointerdown", e => { drag = true; tr.setPointerCapture(e.pointerId); show(at(e)); });
  tr.addEventListener("pointermove", e => { if (drag) { const k = at(e); if (k !== S.i) show(k); } });
  tr.addEventListener("pointerup", () => { drag = false; }); }
addEventListener("keydown", e => { if (e.key === "ArrowRight") show(S.i + 1); if (e.key === "ArrowLeft") show(S.i - 1); if (e.key === " ") { e.preventDefault(); $("play").click(); } });
// hover readout
map.on("mousemove", async e => {
  const { lng, lat } = e.lngLat, m = mc(lng, lat), u = (m.x - p0.x) / (p1.x - p0.x), v = (m.y - p0.y) / (p1.y - p0.y), tip = $("tip");
  let px = 255;
  if (u >= 0 && v >= 0 && u < 1 && v < 1 && !(LIVE && NA && hrrrW(lat, lng) < 0.5)) { const R = await readout(S.prod, hrs[S.i].f); px = R.px[Math.min(R.h - 1, Math.floor(v * R.h)) * R.w + Math.min(R.w - 1, Math.floor(u * R.w))]; }
  if (px === 255 && layerNA) {   // outside the HRRR block: RRFS NA value
    const a = layerNA.P0, b = layerNA.P1, un = (m.x - a.x) / (b.x - a.x), vn = (m.y - a.y) / (b.y - a.y);
    if (un >= 0 && vn >= 0 && un < 1 && vn < 1) { const N = await loadNA(S.prod, S.i).catch(() => null); if (N) px = N.data[Math.min(N.height - 1, Math.floor(vn * N.height)) * N.width + Math.min(N.width - 1, Math.floor(un * N.width))]; }
  }
  if (px === 255) { tip.style.display = "none"; return; }
  const F = meta.fields[S.prod], val = F.lo + px / 254 * (F.hi - F.lo);
  tip.innerHTML = S.prod === "refc" && val < 5 ? "No echo" : `${Math.round(val)}${UNITS[S.prod]}`;
  tip.style.display = "block"; tip.style.left = e.point.x + "px"; tip.style.top = e.point.y + "px";
});
map.on("mouseout", () => { $("tip").style.display = "none"; });

// ---- Town labels with the product's number ("Seattle 47"), our own HTML overlay on top of the map (WBWP-119 follow-up, Benjamin t3770u).
// Name + number are ONE element, so the number can never drift off its town. Layout is a pure function of zoom (never of pan): towns are placed
// greedily by priority; a town's minimum zoom and label side are fixed at start-up, so labels only appear while zooming IN, never blink while panning,
// and crowded labels move to another side of their dot before a lesser town waits for more zoom. Numbers are exact HRRR values at the town's airport pin
// (data/town_values.json, built by tools/prep_town_values.py), rounded to nearest.
const TWN = (await fetch("data/towns.json").then(r => r.json())).towns, TVAL = LIVE ? LIVE_TV : (await fetch("data/town_values.json").then(r => r.json())).vals;
try { await document.fonts.load("600 12px Montserrat"); await document.fonts.load("800 12px Montserrat"); } catch (e) {}
const TFS = 12.5 * TXT, TH = Math.round(TFS * 1.18), tOv = document.getElementById("towns");
tOv.style.setProperty("--tfs", TFS + "px"); tOv.style.setProperty("--th", TH + "px");
const TL = TWN.map((t, id) => Object.assign(t, { id, m: mc(t.lon, t.lat) })).filter(t => LIVE ? (([fi, fj]) => fi >= 0 && fj >= 0 && fi <= LIVE.NY - 1 && fj <= LIVE.NX - 1)(LIVE.ij(t.sa ?? t.lat, t.so ?? t.lon)) : TVAL.t2m["0"][t.id] != null);   // towns outside the model have no number: not labelled
const mctx = document.createElement("canvas").getContext("2d");
const tw = (txt, wt) => { mctx.font = `${wt} ${TFS}px Montserrat, system-ui, sans-serif`; return mctx.measureText(txt).width; };
const ANCH = { r: w => [6, -TH / 2], l: w => [-6 - w, -TH / 2], a: w => [-w / 2, -5 - TH], b: w => [-w / 2, 5], ar: w => [4, -3 - TH], al: w => [-4 - w, -3 - TH], br: w => [4, 3], bl: w => [-4 - w, 3] };
const ORDER = ["r", "l", "a", "b", "ar", "al", "br", "bl"];
function layoutTowns() {
  const nw = tw("888", 800) * 0.85 + 4;
  for (const t of TL) { t.w = Math.ceil(tw(t.n, 600) + 4 + nw); t.code = null; t.minZ = Infinity; }
  const SC = z => 512 * Math.pow(2, z), PAD = 2.5, steps = [0, 0.5, 1];
  const boxAt = (t, code, sc) => { const [dx, dy] = ANCH[code](t.w); const x = t.m.x * sc, y = t.m.y * sc; return [x + dx - PAD, y + dy - PAD, x + dx + t.w + PAD, y + dy + TH + PAD]; };
  const dotAt = (t, sc) => { const x = t.m.x * sc, y = t.m.y * sc; return [x - 4.5, y - 4.5, x + 4.5, y + 4.5]; };
  const hit = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
  let placed = [], forced = false; const zForce = map.getZoom();
  for (let z = 4.6; z <= 12.51; z += 0.1) {   // unchanged from the town-number version: same placement at the Pacific NW views
    // spatial hash of everything placed so far, at this zoom and at two higher ones (a label must stay clear while zooming in)
    const H = steps.map(k => { const sc = SC(z + k), g = new Map(), add = (b, o) => { for (let gx = Math.floor(b[0] / 128); gx <= Math.floor(b[2] / 128); gx++) for (let gy = Math.floor(b[1] / 128); gy <= Math.floor(b[3] / 128); gy++) { const key = gx * 100003 + gy; (g.get(key) || g.set(key, []).get(key)).push(b); } };
      for (const t of placed) { add(boxAt(t, t.code, sc)); add(dotAt(t, sc)); } return { sc, g, add }; });
    const near = (h, b) => { for (let gx = Math.floor(b[0] / 128); gx <= Math.floor(b[2] / 128); gx++) for (let gy = Math.floor(b[1] / 128); gy <= Math.floor(b[3] / 128); gy++) { const l = h.g.get(gx * 100003 + gy); if (l) for (const o of l) if (hit(b, o)) return true; } return false; };
    const forceNow = !forced && z >= zForce - 0.09; if (forceNow) forced = true;
    for (const t of TL) {
      if (t.code || t.fz > z + 1e-6) continue;
      const pref = t.side && ORDER.includes(t.side) ? t.side : "r", order = [pref, ...ORDER.filter(c => c !== pref)];
      for (const c of order) {
        if (H.every(h => !near(h, boxAt(t, c, h.sc)) && !near(h, dotAt(t, h.sc)))) {
          // the new label must also clear itself against the dots of towns placed in this same sweep (they are already in `placed` only next step)
          t.code = c; t.minZ = z; placed.push(t); for (const h of H) { h.add(boxAt(t, c, h.sc)); h.add(dotAt(t, h.sc)); } break;
        }
      }
      if (!t.code && forceNow && t.req) {   // a reference town never waits for more zoom: at the opening view it takes the side that touches the fewest neighbours
        let best = null;
        for (const c of order) { const h = H[0], b = boxAt(t, c, h.sc); let n = 0; const seen = new Set(); for (let gx = Math.floor(b[0] / 128); gx <= Math.floor(b[2] / 128); gx++) for (let gy = Math.floor(b[1] / 128); gy <= Math.floor(b[3] / 128); gy++) { const l = h.g.get(gx * 100003 + gy); if (l) for (const o of l) if (!seen.has(o) && hit(b, o)) { seen.add(o); n++; } } if (!best || n < best.n) best = { c, n }; }
        t.code = best.c; t.minZ = Math.min(z, zForce); t.forced = true; placed.push(t); for (const h of H) { h.add(boxAt(t, t.code, h.sc)); h.add(dotAt(t, h.sc)); }
      }
    }
  }
  window.__townLayout = TL.filter(t => t.code).length;
  // Zoomed out below 4.6 (North America view): a placed town keeps its side if it is clear there; otherwise it may take another side of its dot,
  // so the big towns (tried first) survive the continental view and lesser towns drop out. Sides are decided once, so nothing blinks while zooming.
  // 12-08 PM (North America labels collided: Seattle / Tacoma run together, Portland on its neighbours, Salt Lake City on "United States"):
  // below the Pacific NW zooms only a short list of big cities may show, in this priority order; each needs clear room (a wider gap than at
  // regional zoom, so names never touch) and must sit on or just past the HRRR weather block (its number is the block's value, and outside it the
  // basemap's country / state names live). A city that has no clear side is dropped for that zoom (it is never moved off its dot).
  // Lesser towns wait for zoom 4 or more. Decided once from zoom only, so nothing blinks while panning.
  const ZLO = Math.min(1.5, NA_MINZ), ZMAJ = 4.0, GAP = 7;
  const MAJL = ["Seattle", "Portland", "Vancouver", "Spokane", "Boise", "Calgary", "Salt Lake City", "Victoria", "Tacoma", "Eugene", "Kelowna", "Yakima", "Medford", "Bend", "Missoula", "Kamloops", "Bellingham", "Tri-Cities", "Kennewick", "Olympia", "Salem"];
  const MAJ = new Set(MAJL), rk = t => { const i = MAJL.indexOf(t.n); return i < 0 ? 999 : i; };
  const order_ = placed.slice().sort((x, y) => rk(x) - rk(y));   // stable: listed cities first in list order, then the usual priority
  const grow = (b, g) => [b[0] - g, b[1] - g, b[2] + g, b[3] + g];
  const BM = 36, inBlock = (b, sc) => b[0] >= p0.x * sc - BM && b[2] <= p1.x * sc + BM && b[1] >= p0.y * sc - BM && b[3] <= p1.y * sc + BM;   // may reach a little past the block (its fade), not out to the basemap's country / state names
  for (const t of placed) { t.lowZ = t.minZ; t.lowCode = t.code; t.lowSet = false; }
  for (let z = 4.5; z >= ZLO - 1e-6; z -= 0.1) {
    const sc = SC(z), vis = [], g = z < ZMAJ + 0.6 ? GAP : 0;
    for (const t of order_) {
      if (t.lowZ > z + 0.1 + 1e-6) continue;   // not visible at the zoom just above
      if (z < ZMAJ - 1e-6 && !MAJ.has(t.n)) continue;   // continental zoom: lesser towns drop out
      const pref = t.lowCode, sides = MAJ.has(t.n) && !t.lowSet ? [pref, ...ORDER.filter(c => c !== pref)] : [pref];   // a side is chosen once (first continental zoom it shows at), so it never flips while zooming
      for (const c of sides) {
        const b = boxAt(t, c, sc), bg = grow(b, g);
        if (g && !inBlock(b, sc)) continue;
        if (vis.every(o => !hit(bg, o))) { if (c !== t.lowCode) { t.lowCode = c; t.swZ = z; } t.lowSet = true; t.lowZ = Math.min(t.lowZ, z); vis.push(b, dotAt(t, sc)); break; }
      }
    }
  }
}
layoutTowns();
const TLP = TL.filter(t => t.code);
function mkTown(t) {
  const e = document.createElement("div"); e.className = "tw";
  const lab = document.createElement("div"); lab.className = "lab"; lab.style.height = TH + "px";
  lab.innerHTML = `<span class="nm"></span><b class="nv"></b>`; lab.firstChild.textContent = t.n;
  const dot = document.createElement("i"); dot.className = "dot"; e.append(dot, lab); tOv.appendChild(e); t.el = e; t.lab = lab; t.nv = lab.lastChild; t.on = false; t.txt = null; return e;
}
const fmtTown = v => v === -999 ? "–" : v == null ? "" : String(v);   // –  = radar "no echo" (below 5 dBZ); numbers are already rounded to nearest
function setTownNumbers(prod, f) {
  const a = TVAL[prod] && TVAL[prod][String(f)]; if (!a) return; S.townKey = prod + "/" + f;
  for (const t of TL) { t.val = fmtTown(a[t.id]); if (t.el && t.txt !== t.val) { t.nv.textContent = t.val; t.txt = t.val; } }
}
let tzW = 0, tzH = 0, UIR = [];
function readUI() { const o = map.getContainer().getBoundingClientRect(); UIR = [".hd", ".seg", ".legend", ".maplibregl-ctrl-group"].map(q => document.querySelector(q)).filter(Boolean).map(e => { const r = e.getBoundingClientRect(); return { l: r.left - o.left, r: r.right - o.left, t: r.top - o.top, b: r.bottom - o.top }; }); }
setInterval(readUI, 1000); addEventListener("resize", readUI); setTimeout(readUI, 0);
function codeOf(t, z) { return (t.lowCode && z < 4.6 - 1e-6) ? t.lowCode : t.code; }
function placeTowns() {
  const c = map.getContainer(); tzW = c.clientWidth; tzH = c.clientHeight; const z = map.getZoom(), PADE = 4, V = [], taken = [];
  for (const t of TLP) {
    let show = false;
    if (z >= (t.lowZ ?? t.minZ) - 1e-6) {
      const p = map.project([t.lon, t.lat]);
      if (p.x >= 0 && p.x <= tzW && p.y >= 0 && p.y <= tzH) {
        if (!t.el) { mkTown(t); t.nv.textContent = t.val || ""; t.txt = t.val; }
        const code = codeOf(t, z); if (t.curCode !== code) { t.curCode = code; const [ax, ay] = ANCH[code](t.w), lf = code === "l" || code === "al" || code === "bl", ct = code === "a" || code === "b";
          t.lab.style.top = ay + "px"; t.lab.style.left = lf ? "" : (ct ? "0px" : ax + "px"); t.lab.style.right = lf ? (-(ax + t.w)) + "px" : ""; t.lab.style.setProperty("--cx", ct ? "-50%" : "0%"); }
        const [dx, dy] = ANCH[code](t.w); let sx = 0, sy = 0;   // keep the whole label inside the frame: shift it (name and number together) instead of clipping it
        const x0 = p.x + dx, x1 = x0 + t.w, y0 = p.y + dy, y1 = y0 + TH;
        if (x0 < PADE) sx = PADE - x0; else if (x1 > tzW - PADE) sx = tzW - PADE - x1;
        if (y0 < PADE) sy = PADE - y0; else if (y1 > tzH - PADE) sy = tzH - PADE - y1;
        // Panels (title, product buttons, legend, zoom buttons) sit on top of the map. Slide the whole "name number" label clear of one it would be hidden by:
        // up / down first, then left / right; the label stays one piece next to its dot, and a label whose own dot is under a panel is left alone.
        const inR = (x, y, w, h, R, m = 2) => x < R.r + m && x + w > R.l - m && y < R.b + m && y + h > R.t - m;
        for (let pass = 0; pass < 3; pass++) {
          let moved = false;
          for (const R of UIR) {
            if (p.x > R.l - 3 && p.x < R.r + 3 && p.y > R.t - 3 && p.y < R.b + 3) continue;
            const lx = x0 + sx, ly = y0 + sy; if (!inR(lx, ly, t.w, TH, R)) continue;
            const cands = [[0, R.t - 3 - (ly + TH)], [0, R.b + 3 - ly], [R.l - 3 - (lx + t.w), 0], [R.r + 3 - lx, 0]].sort((a, c) => Math.abs(a[0]) + Math.abs(a[1]) - Math.abs(c[0]) - Math.abs(c[1]));
            for (const [cx, cy] of cands) {
              if (Math.abs(cx) + Math.abs(cy) > 70) continue;
              const nx = lx + cx, ny = ly + cy;
              if (nx < PADE || nx + t.w > tzW - PADE || ny < PADE || ny + TH > tzH - PADE) continue;
              if (UIR.some(Q => inR(nx, ny, t.w, TH, Q))) continue;
              sx += cx; sy += cy; moved = true; break;
            }
          }
          if (!moved) break;
        }
        V.push({ t, p, x0: x0 + sx, y0: y0 + sy, sx, sy }); show = true;
      }
    }
    if (t.el && show !== t.on) { t.el.classList.toggle("on", show); t.on = show; if (!show) t.el.style.transform = "translate3d(-9999px,0,0)"; }
  }
  // Labels shifted at a frame edge can land on a neighbour: nudge them up / down by a line (still attached to their dot) before they would overlap.
  const hitR = (a, b) => a.x0 < b.x0 + b.t.w + 2 && b.x0 < a.x0 + a.t.w + 2 && a.y0 < b.y0 + TH + 1 && b.y0 < a.y0 + TH + 1;
  for (const v of V) {
    if (taken.some(o => hitR(v, o))) {
      const y00 = v.y0, base = v.sy;
      for (const k of [1, -1, 2, -2, 3, -3]) { const ny = y00 + k * (TH + 2); if (ny < PADE || ny + TH > tzH - PADE || UIR.some(R => v.x0 < R.r + 2 && v.x0 + v.t.w > R.l - 2 && ny < R.b + 2 && ny + TH > R.t - 2)) continue; v.y0 = ny; if (!taken.some(o => hitR(v, o))) { v.sy = base + k * (TH + 2); break; } v.y0 = y00; }
    }
    taken.push(v);
    const t = v.t; t.el.style.transform = `translate3d(${v.p.x.toFixed(1)}px,${v.p.y.toFixed(1)}px,0)`;
    if (v.sx !== t.sx || v.sy !== t.sy) { t.lab.style.setProperty("--dx", v.sx + "px"); t.lab.style.setProperty("--dy", v.sy + "px"); t.sx = v.sx; t.sy = v.sy; }
  }
}
map.on("render", placeTowns);
window.__townsMissing = () => TL.filter(t => t.req && !t.on && map.getBounds().contains([t.lon, t.lat])).map(t => t.n + (t.code ? " (minZ " + t.minZ.toFixed(1) + ")" : " (never placed)"));
window.__towns = () => TLP.filter(t => t.on).map(t => ({ n: t.n, text: t.lab.textContent, ap: t.ap, x: t.el.getBoundingClientRect().x, y: t.el.getBoundingClientRect().y }));
map.on("load", async () => {
  if (layerNA) map.addLayer(layerNA, firstAbove);
  map.addLayer(layer, firstAbove);
  // coastline + lake shores over the weather, so the land / water edge stays readable under any color
  map.addLayer({ id: "shore", type: "line", source: "openmaptiles", "source-layer": "water", paint: { "line-color": "#1f2329", "line-width": ["interpolate", ["linear"], ["zoom"], 5, 0.6, 10, 1.4], "line-opacity": 0.85 } }, firstAbove);
  map.moveLayer("shore", style.layers.find(L => /^(highway|tunnel|boundary)/.test(L.id)).id);
  ticks(); await show(S.i, S.prod, true);
  if (Q.get("lng")) map.jumpTo({ center: [+Q.get("lng"), +Q.get("lat")], zoom: +(Q.get("z") || 8) });
  window.__zoomReady = true;
});
