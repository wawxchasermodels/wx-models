// 12-09 Zoomable inside the site's own map page / Studio (Benjamin t3779u "menus laid out across the top like everything else with all the
// same options", t3780u "use all the models", 4:44 AM hour scrubber at the top, snow products). This page has NO menus or hour controls:
// the page around it (index.html / studio.html, viewer.js) owns the top bar and hands over its state; the weather is the SAME decoded field
// the canvas map draws (viewer.js productFields), drawn here on the GPU over a MapLibre basemap. Every model grid is projected per pixel in
// the shader (lat-lon 0.25 / 0.1 deg, Lambert HRRR / RRFS / NBM, rotated lat-lon RRFS NA), so it stays sharp at every zoom.
// 3 km / 2.5 km models fade into RRFS NA 13 km beyond their box (same valid time). Town labels are the pilot's zoom-stable layout.
import * as maplibregl from "./vendor/maplibre-gl.mjs";
const Q = new URLSearchParams(location.search), frame = Q.get("frame"), $ = id => document.getElementById(id);
if (frame === "169" || frame === "916") document.body.classList.add("f" + frame);
let API = null;
function syncAPI() {
  if (API) return API;
  try { const a = parent !== window && parent.__zoomAPI; if (a) API = a; } catch (e) {}
  return API;
}
const apiReadyP = new Promise(ok => {
  const t = () => { const a = syncAPI(); if (a && a.state()) return ok(a); setTimeout(t, 20); };
  t();
});
// 12-10 (Benjamin: roads / towns / model data "refuse to load sometimes in Studio"): every data fetch retries with backoff and a timeout, so one slow or dropped
// request can never leave a frame empty. (A request that hangs used to stall the whole module; the map's load event could also fire before its listener existed.)
const sleep = ms => new Promise(r => setTimeout(r, ms));
const RDV = "?v=20261227r6";   // roads / shields / US towns data version (bump when tools/fast/zoom_us_build output changes)
async function fj(url, o = {}) {
  const tries = o.tries || 7, tmo = o.timeout || 15000; let last;
  for (let i = 0; i < tries; i++) {
    const ac = new AbortController(), t = setTimeout(() => ac.abort(), tmo);
    try { const r = await fetch(url, { signal: ac.signal, cache: i ? "reload" : "default" }); clearTimeout(t); if (r.ok) return await r.json(); last = new Error("HTTP " + r.status); }
    catch (e) { clearTimeout(t); last = e; }
    window.__fetchRetries = (window.__fetchRetries || 0) + 1; (window.__fetchLog = window.__fetchLog || []).push(url.slice(-40) + " try" + (i + 1) + " " + (last && last.message));
    await sleep(Math.min(5000, 250 * 2 ** i));
  }
  throw last;
}
const mc = (lon, lat) => maplibregl.MercatorCoordinate.fromLngLat({ lng: lon, lat });
const D2R = Math.PI / 180;
// ---- grids: lat/lon -> fractional (row, col) of the decoded field (row-major, w columns); JS twin of the shader's proj()
const LCC = { hrrr: [6371229, 38.5, -97.5, 21.138123, -122.719528, 3000], rrfs: [6371229, 38.5, -97.5, 21.138123, -122.719528, 3000], nbm: [6371200, 25, -95, 19.229, -126.276552, 2539.703] };
function gridOf(md, w, h) {
  const cr = md.crop || [0, h, 0, w];
  if (md.grid === "ll") { const rs = md.m === "ifs9" ? 0.1 : 0.25, k = (cr[3] - cr[2]) / w;   // half-res files are already back on the crop grid (k = 1)
    return { type: 0, a: [rs * k, cr[0] / k, cr[2] / k, 0], b: [0, 0, 0, 0], w, h,
      ij: (la, lo) => [(90 - la) / (rs * k) - cr[0] / k, (((lo % 360) + 360) % 360) / (rs * k) - cr[2] / k] }; }
  if (md.grid === "lcc" && LCC[md.m]) { const [RE, lat1, lov, la0, lo0, Dm] = LCC[md.m], p1 = lat1 * D2R, n = Math.sin(p1), F = Math.cos(p1) * Math.pow(Math.tan(Math.PI / 4 + p1 / 2), n) / n;
    const K = RE * F / Dm, rho0 = K / Math.pow(Math.tan(Math.PI / 4 + p1 / 2), n), L0 = lov * D2R;
    const fwd = (la, lo) => { const r = K / Math.pow(Math.tan(Math.PI / 4 + la * D2R / 2), n), t = n * (lo * D2R - L0); return [r * Math.sin(t), rho0 - r * Math.cos(t)]; };
    const [X0, Y0] = fwd(la0, lo0);
    return { type: 1, a: [n, K, rho0, L0], b: [X0 + cr[2], Y0 + cr[0], 0, 0], w, h, ij: (la, lo) => { lo = ((lo + 180) % 360 + 360) % 360 - 180; const [x, y] = fwd(la, lo); return [y - Y0 - cr[0], x - X0 - cr[2]]; } }; }
  if (md.grid === "rotll") { const RL0 = 299.0, RT0 = -36.9303, DR = 0.1083, sp = Math.sin(35 * D2R), cp = Math.cos(35 * D2R);
    return { type: 2, a: [sp, cp, RL0 + cr[2] * DR, RT0 + cr[0] * DR], b: [DR, 247, 0, 0], w, h,
      ij: (la, lo) => { const lam = (lo - 247) * D2R, ph = la * D2R, cph = Math.cos(ph);
        let rl = Math.atan2(cph * Math.sin(lam), sp * cph * Math.cos(lam) + cp * Math.sin(ph)) / D2R; const rt = Math.asin(sp * Math.sin(ph) - cp * cph * Math.cos(lam)) / D2R;
        rl = ((rl % 360) + 360) % 360; if (rl < RL0 - 180) rl += 360; return [(rt - RT0) / DR - cr[0], (rl - RL0) / DR - cr[2]]; } }; }
  return null;
}
function catMode(m, pid) { const sm = API.smooth(pid) && !API.ptraw();   // same rule as viewer.js render() smp0
  return /^(ifs|ifs9|aifs)$/.test(m) || (sm && /^(hrrr|rrfs|gfs)/.test(m)) ? 1 : /^(hrrr|rrfs)/.test(m) && !API.ptraw() ? 2 : 0; }
function sampleCat(G, F, la, lo, mode) {
  const [fi, fj] = G.ij(la, lo); if (!(fi >= -0.5 && fj >= -0.5 && fi <= G.h - 0.5 && fj <= G.w - 0.5)) return NaN;
  const r = Math.max(0, Math.min(G.h - 2, Math.floor(fi))), c = Math.max(0, Math.min(G.w - 2, Math.floor(fj))), ty = Math.min(1, Math.max(0, fi - r)), tx = Math.min(1, Math.max(0, fj - c)), w = G.w;
  const C = [F[r * w + c], F[r * w + c + 1], F[(r + 1) * w + c], F[(r + 1) * w + c + 1]], nv = C[(tx >= 0.5 ? 1 : 0) + (ty >= 0.5 ? 2 : 0)];
  if (!(nv === nv) || !mode) return nv;
  const W = [(1 - tx) * (1 - ty), tx * (1 - ty), (1 - tx) * ty, tx * ty], tw = [0, 0, 0, 0]; let band = 0, hi = 0;
  for (let q = 0; q < 4; q++) { const v = Math.round(C[q]), b = v & 15; if (!(v >= 1) || !b) continue; band += W[q] * b; tw[(v >> 4) & 3] += W[q]; if (b > hi) hi = b; }
  if (mode === 1) { if (band < 0.5) return 0; let t = 0; for (let q = 1; q < 4; q++) if (tw[q] > tw[t]) t = q; return (t << 4) | Math.min(hi, Math.max(1, Math.round(band))); }
  const n0 = Math.round(nv), b0 = n0 & 15; if (!(n0 >= 1) || !b0) return nv; let t = (n0 >> 4) & 3; for (let q = 0; q < 4; q++) if (tw[q] > tw[t] + 1e-6) t = q; return (t << 4) | b0;
}
const NODATA = -1e30, WAVE = /^(waves|wavemax|wavemax24|swper|swellhs|eswp|eswh)$/;   // wave products: land (< 0) towns show no number
function sampleAt(G, F, la, lo, nearest) {   // bilinear (all 4 points with data), else nearest; NaN outside
  const [fi, fj] = G.ij(la, lo); if (!(fi >= 0 && fj >= 0 && fi <= G.h - 1 && fj <= G.w - 1)) return NaN;
  if (nearest) { const v = F[Math.round(fi) * G.w + Math.round(fj)]; return v === v ? v : NaN; }
  const r = Math.min(G.h - 2, Math.floor(fi)), c = Math.min(G.w - 2, Math.floor(fj)), ty = fi - r, tx = fj - c, w = G.w;
  const a = F[r * w + c], b = F[r * w + c + 1], d = F[(r + 1) * w + c], e = F[(r + 1) * w + c + 1];
  if (a === a && b === b && d === d && e === e) return (a * (1 - tx) + b * tx) * (1 - ty) + (d * (1 - tx) + e * tx) * ty;
  const v = F[Math.round(fi) * w + Math.round(fj)]; return v === v ? v : NaN;
}
function seaSampleAt(G, F, la, lo, maxD2 = 2.26) {   // wave products: bilinear when all 4 corners are sea (>= 0), else nearest sea cell within sqrt(maxD2)
  const [fi, fj] = G.ij(la, lo); if (!(fi >= 0 && fj >= 0 && fi <= G.h - 1 && fj <= G.w - 1)) return NaN;
  const w = G.w, h = G.h, ok = (r, c) => r >= 0 && c >= 0 && r < h && c < w && F[r * w + c] >= 0;
  const r = Math.max(0, Math.min(h - 2, Math.floor(fi))), c = Math.max(0, Math.min(w - 2, Math.floor(fj)));
  const ty = Math.max(0, Math.min(1, fi - r)), tx = Math.max(0, Math.min(1, fj - c));
  if (ok(r, c) && ok(r, c + 1) && ok(r + 1, c) && ok(r + 1, c + 1)) {
    const a = F[r * w + c], b = F[r * w + c + 1], d = F[(r + 1) * w + c], e = F[(r + 1) * w + c + 1];
    return (a * (1 - tx) + b * tx) * (1 - ty) + (d * (1 - tx) + e * tx) * ty;
  }
  let bd = maxD2, v = NaN;
  for (let rr = r - 1; rr <= r + 2; rr++) for (let cc = c - 1; cc <= c + 2; cc++) {
    const d = (rr - fi) ** 2 + (cc - fj) ** 2; if (ok(rr, cc) && d < bd) { bd = d; v = F[rr * w + cc]; }
  }
  return v;
}
// ---- basemap (same tuning as the pilot)
// 12-27 instant-load perf: start place JSON fetches in parallel with the basemap style (they do not block first weather paint)
const townsDataP = Promise.all([fj("data/towns.json"), fj("data/places.json"),
  fj("data/places_more.json" + RDV).catch(() => ({ places: [] })), fj("data/places_us.json" + RDV).catch(() => ({ places: [] }))]);
const style = await fj("https://tiles.openfreemap.org/styles/positron");
for (const L of style.layers) {
  if (L.type === "symbol" && /^label_(city|city_capital|town|village|other)$/.test(L.id)) L.layout = Object.assign(L.layout || {}, { visibility: "none" });
  if (L.type === "symbol" && /^label_(state|country)/.test(L.id)) L.paint = Object.assign(L.paint || {}, { "text-color": "#3b3f46", "text-halo-color": "rgba(255,255,255,.85)" });
  if (/^highway_(motorway|major)_(inner|subtle)$/.test(L.id) || /^highway_motorway_bridge_inner$/.test(L.id)) L.paint = Object.assign(L.paint || {}, { "line-color": "#ffffff", "line-opacity": ["interpolate", ["linear"], ["zoom"], 5, 0.45, 8, 0.75, 11, 0.9] });
  if (/_casing$/.test(L.id) && /^highway/.test(L.id)) L.paint = Object.assign(L.paint || {}, { "line-color": "rgba(40,44,52,0.45)" });
  if (L.id === "highway_minor") L.paint = Object.assign(L.paint || {}, { "line-color": "#ffffff", "line-opacity": ["interpolate", ["linear"], ["zoom"], 8, 0.35, 12, 0.7] });
  if (L.type === "symbol" && /shield/.test(L.id)) L.layout = Object.assign(L.layout || {}, { visibility: "none" });   // 12-09 11:16 AM (Benjamin): shields = the WA forecast / alert maps' official shields (below)
  if (/^boundary_/.test(L.id)) L.paint = Object.assign(L.paint || {}, { "line-color": "#2a2e35", "line-opacity": 0.7 });
}
// 12-09 PM (Benjamin): US state and Canadian province lines (OpenFreeMap boundary, admin_level 4) at every zoom: thin, clean, a bit lighter than the country border, with a faint white edge so they read over the weather colours.
{ const i2 = style.layers.findIndex(L => L.id === "boundary_2");
  for (const L of style.layers) if (L.id === "boundary_3" && Array.isArray(L.filter)) L.filter = JSON.parse(JSON.stringify(L.filter).replace('[">=",["get","admin_level"],3]', '[">=",["get","admin_level"],5]'));   // the dashed zoom-8 line keeps counties only
  const SF = ["all", ["==", ["get", "admin_level"], 4], ["!=", ["get", "maritime"], 1], ["!=", ["get", "disputed"], 1], ["!", ["has", "claimed_by"]]];
  const mk = (id, paint) => ({ id, type: "line", source: "openmaptiles", "source-layer": "boundary", minzoom: 0, filter: SF, layout: { "line-cap": "round", "line-join": "round" }, paint });
  // 12-18 (Benjamin "Go heavier"): state / province lines solid black at 2.4x width (1.44 / 2.16 / 3.84 px at zoom 2/6/12) with 70% opacity 1.7x white edge.
  if (i2 >= 0) style.layers.splice(i2, 0, mk("state_edge", { "line-color": "rgba(255,255,255,0.7)", "line-width": ["interpolate", ["linear"], ["zoom"], 2, 2.72, 6, 3.57, 12, 5.44] }),
    mk("state_line", { "line-color": "rgba(0,0,0,0.98)", "line-width": ["interpolate", ["linear"], ["zoom"], 2, 1.44, 6, 2.16, 12, 3.84] })); }
// 12-09 11:16 AM (Benjamin): roads stop at the US border and use the WA forecast / alert maps' road style. The basemap's own road lines (they run on into
// Canada and are not in that style) are not drawn; the highways added below come from the alert maps' road set, clipped to US land (mapgen rule 10-22-26).
for (const L of style.layers) if (L.type === "line" && L["source-layer"] === "transportation" && /^(highway_|tunnel_motorway)/.test(L.id)) L.layout = Object.assign(L.layout || {}, { visibility: "none" });
// 12-09 PM (Benjamin): the land is one steady colour: the basemap's park / national forest / landcover / landuse / building / aeroway fills are not drawn (water, roads, borders and labels stay)
for (const L of style.layers) if ((L.type === "fill" || L.type === "fill-extrusion") && L["source-layer"] !== "water") L.layout = Object.assign(L.layout || {}, { visibility: "none" });
// 12-27: download the basemap and places early, but measure the map only after the parent has set its final layout.
// Otherwise the early iframe fits the map and plans labels for a larger, temporary area (especially on phones).
if (!frame) {
  let gated = false;
  try { gated = parent !== window && !!parent.__zoomLayoutGate; } catch (e) {}
  if (gated) await new Promise(ok => {
    let finished = false, timer = null;
    const done = () => { if (finished) return; finished = true; clearTimeout(timer); clearTimeout(limit); ok(); };
    const limit = setTimeout(done, 15000);
    const check = () => {
      if (finished) return;
      clearTimeout(timer);
      try {
        if (parent.__zoomLayoutReady) {
          const fe = window.frameElement;
          if (!fe || (Math.abs(fe.clientWidth - innerWidth) <= 1 && Math.abs(fe.clientHeight - innerHeight) <= 1)) { done(); return; }
        }
      } catch (e) { done(); return; }
      timer = setTimeout(check, 16);
    };
    window.__zoomLayoutWake = check;
    check();
  });
}
const TXT = frame ? (frame === "916" ? 1.65 : 1.5) : 1;
const PH = !frame && innerWidth < 700 ? 0.62 : 1;   // 12-11 (Benjamin t3966u, smaller again t3967u): phone view outside Studio: town names, numbers and dots smaller, less crowded; Studio frames and desktop unchanged
if (PH < 1) document.body.classList.add("phone");
const scaleSize = (v, k) => typeof v === "number" ? v * k : Array.isArray(v) && (v[0] === "interpolate" || v[0] === "step") && Array.isArray(v[2]) && v[2][0] === "zoom"
  ? v.map((x, i) => (i >= 3 && typeof x === "number" && ((v[0] === "interpolate" && (i - 3) % 2 === 1) || (v[0] === "step" && (i - 3) % 2 === 0))) ? x * k : x)
  : v && v.stops ? Object.assign({}, v, { stops: v.stops.map(([z, x]) => [z, typeof x === "number" ? x * k : x]) }) : v;
if (TXT !== 1) for (const L of style.layers) if (L.type === "symbol" && L.layout && L.layout["text-size"] != null) L.layout["text-size"] = scaleSize(L.layout["text-size"], TXT);
// WBWP-209 (Benjamin 12-19: "Make airports show up a little sooner on zoomable", "Paine field is not seattle Paine field"):
// basemap aerodrome_label ("airport") shows from zoom 10.2 instead of 11, and "Seattle Paine Field International Airport" reads "Paine Field".
for (const L of style.layers) if (L.id === "airport" && L["source-layer"] === "aerodrome_label") {
  L.minzoom = 10.2;
  const tf = (L.layout && L.layout["text-field"]) || ["coalesce", ["get", "name_en"], ["get", "name"]];
  const nm = ["coalesce", ["get", "name_en"], ["get", "name"], ""];
  L.layout = Object.assign(L.layout || {}, { "text-field": ["case", ["any", ["==", ["get", "iata"], "PAE"], ["in", "Paine Field", ["to-string", nm]]], "Paine Field", tf] });
}
const firstAbove = style.layers.find(L => L.type !== "fill" && L.type !== "background").id;
// 12-10 (Benjamin 4:55 AM: at a state-sized view of Washington show the same towns as the other Washington maps; only main towns once the view is regional, half of Oregon + part of BC or wider):
// the switch is by ground AREA on screen (frame size normalised, so the main map and every Studio frame behave the same): towns come in once the view is about 7 x 18 degrees or smaller (16:9 zoom 6.3).
const AREAADJ = -0.5 * Math.log2(Math.max(0.1, (innerWidth * innerHeight / (TXT * TXT)) / (1920 * 1080 / 2.25))), ZTOWN = 6.3 + AREAADJ;   // labels that fit the frame: area in label-size units, 1920x1080 at 1.5x = 0
window.__ztown = ZTOWN;
const NA_BOX = [[-168, 14], [-52, 72]];
const NA_MINZ = (() => { const st = $("stage"), w = st.clientWidth || innerWidth, h = st.clientHeight || innerHeight;
  const a = mc(NA_BOX[0][0], NA_BOX[1][1]), b = mc(NA_BOX[1][0], NA_BOX[0][1]);
  return Math.max(1.5, Math.min(4.6, Math.floor(Math.log2(Math.min((w - 20) / (512 * (b.x - a.x)), (h - 20) / (512 * (b.y - a.y)))) * 10) / 10)); })();
// town block for the continental label rule (big cities near the Pacific NW only, never out on the basemap's state / country names)
const p0 = mc(-136, 56), p1 = mc(-66, 24);   // 12-10: the continental city block now spans the lower 48
const CAMK = "zoom:cam:" + (frame || "web");
// 12-15 (Benjamin t4116u): the camera is kept per tab in sessionStorage (survives a refresh of this tab); localStorage is only the
// starting camera for a new tab, so another tab's pan / zoom never moves this one (e.g. when the Zoomable frame reloads).
let cam = null, camTab = null; try { camTab = sessionStorage.getItem(CAMK); } catch (e) { camTab = null; }
try { cam = JSON.parse((camTab != null ? camTab : localStorage.getItem(CAMK)) || "null"); } catch (e) { cam = null; }
// pin this tab's starting camera (null = the default full view) so a refresh keeps it, not another tab's later pan / zoom
if (camTab == null) try { sessionStorage.setItem(CAMK, JSON.stringify(cam)); } catch (e) { /* private mode */ }
const frameDpr = () => frame ? 1 : (devicePixelRatio || 1);
const map = new maplibregl.Map({ container: "map", style, minZoom: NA_MINZ, maxZoom: 12.5, attributionControl: false, fadeDuration: 180, renderWorldCopies: true, dragRotate: false, pitchWithRotate: false, maxTileCacheSize: frame ? 32 : 80,
  canvasContextAttributes: { preserveDrawingBuffer: true }, // Save image reads the map canvas
  ...(frame ? { pixelRatio: 1 } : (matchMedia("(pointer: coarse)").matches && Math.min(screen.width, screen.height) < 500 && (devicePixelRatio || 1) > 2 ? { pixelRatio: 2 } : {})), // Studio frames render at native 1080x1920/1920x1080 (1x); 3x phones cap at 2x
  ...(cam && isFinite(cam.z) ? { center: cam.c, zoom: cam.z } : { bounds: frame === "916" ? [-124.9, 45.4, -120.6, 49.1] : [-125.4, 45.3, -116.8, 49.3], fitBoundsOptions: { padding: 10 } }) });
const FULLB = frame === "916" ? [-124.9, 45.4, -120.6, 49.1] : [-125.4, 45.3, -116.8, 49.3];
// the zoom at which the whole state fits this frame (the opening view): beyond it (zoomed out) only major cities, no shields / passes / peaks / road lines
const ZFULL = (() => { try { return map.cameraForBounds(FULLB, { padding: 10 }).zoom; } catch (e) { return map.getZoom(); } })();
window.__zfull = ZFULL;
map.touchZoomRotate.disableRotation();
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");
let CAMHOLD = false;   // 12-22: set while the pass planning briefly uses the default camera, so the saved camera is not overwritten
map.on("moveend", () => { if (CAMHOLD) return; try { const c = map.getCenter(), v = JSON.stringify({ c: [c.lng, c.lat], z: map.getZoom() }); sessionStorage.setItem(CAMK, v); localStorage.setItem(CAMK, v); } catch (e) { /* private mode */ } });
window.__map = map;
let mapIsLoaded = false; map.once("load", () => { mapIsLoaded = true; });   // 12-10: the load event used to be missed when it fired before the (late) listener below was attached
window.__zoomReset = () => { try { localStorage.removeItem(CAMK); sessionStorage.removeItem(CAMK); } catch (e) {} map.fitBounds(frame === "916" ? [-124.9, 45.4, -120.6, 49.1] : [-125.4, 45.3, -116.8, 49.3], { padding: 10, duration: 0 }); };

// ---- WebGL2 layer: main grid + optional RRFS NA grid underneath, both projected per pixel; colored with the product's stepped levels
const VS = `#version 300 es
uniform mat4 u_m; uniform vec4 u_box; in vec2 a; out vec2 v_m;
void main(){ v_m = vec2(mix(u_box.x, u_box.z, a.x), mix(u_box.y, u_box.w, a.y)); gl_Position = u_m * vec4(v_m, 0.0, 1.0); }`;
const FS = `#version 300 es
precision highp float; precision highp int;
uniform highp sampler2D u_g0, u_g1, u_lv; uniform sampler2D u_cl;
uniform vec4 u_a0, u_b0, u_a1, u_b1; uniform vec2 u_s0, u_s1; uniform int u_t0, u_t1, u_nl, u_cat, u_has1, u_cm0, u_cm1;
uniform vec4 u_under, u_over; uniform float u_mins, u_op, u_ramp;
in vec2 v_m; out vec4 o;
const float PI = 3.141592653589793, D2R = 0.017453292519943295;
vec2 proj(int t, vec4 A, vec4 B, float la, float lo){
  if (t == 0) return vec2((90.0 - la) / A.x - A.y, mod(lo + 360.0, 360.0) / A.x - A.z);
  lo = mod(lo + 180.0, 360.0) - 180.0;   // 12-11 AM: wrapped world copies (lon +- 360)
  if (t == 1) { float r = A.y / pow(tan(PI / 4.0 + la * D2R / 2.0), A.x), th = A.x * (lo * D2R - A.w); return vec2(A.z - r * cos(th) - B.y, r * sin(th) - B.x); }
  float lam = (lo - B.y) * D2R, ph = la * D2R, cph = cos(ph);
  float rl = atan(cph * sin(lam), A.x * cph * cos(lam) + A.y * sin(ph)) / D2R, rt = asin(clamp(A.x * sin(ph) - A.y * cph * cos(lam), -1.0, 1.0)) / D2R;
  rl = mod(rl, 360.0); if (rl < A.z - 180.0) rl += 360.0; return vec2((rt - A.w) / B.x, (rl - A.z) / B.x);
}
// value at fractional (row, col): bilinear over the points that have data (categorical: nearest); x = NODATA when none
float fetchv(highp sampler2D g, ivec2 p){ return texelFetch(g, p, 0).r; }
// 12-09 precip type like the canvas map: 0 nearest grid point; 1 sampleType (rate band = bilinear mix of the 4 bands, type = most weight
// among wet points; ECMWF always, HRRR / RRFS / GFS with Smoothing on); 2 sampleTypeNN (band + wet/dry from the nearest point, type by weight)
float catv(highp sampler2D g, vec2 rc, vec2 S, int mode, out float ok){
  vec2 q = clamp(rc, vec2(0.0), vec2(S.y - 1.001, S.x - 1.001)); ivec2 b = ivec2(floor(q.y), floor(q.x)); vec2 t = vec2(q.y - float(b.x), q.x - float(b.y));
  float c0 = fetchv(g, b), c1 = fetchv(g, b + ivec2(1, 0)), c2 = fetchv(g, b + ivec2(0, 1)), c3 = fetchv(g, b + ivec2(1, 1));
  float nv = t.x >= 0.5 ? (t.y >= 0.5 ? c3 : c1) : (t.y >= 0.5 ? c2 : c0);
  ok = nv > -1e29 ? 1.0 : 0.0; if (mode == 0 || ok < 0.5) return nv;
  float w[4] = float[4]((1.0 - t.x) * (1.0 - t.y), t.x * (1.0 - t.y), (1.0 - t.x) * t.y, t.x * t.y); float c[4] = float[4](c0, c1, c2, c3);
  float band = 0.0, hi = 0.0; float tw[4] = float[4](0.0, 0.0, 0.0, 0.0);
  for (int k = 0; k < 4; k++) { if (c[k] < -1e29) continue; int v = int(floor(c[k] + 0.5)); int bb = v & 15; if (v < 1 || bb == 0) continue;
    band += w[k] * float(bb); tw[(v >> 4) & 3] += w[k]; hi = max(hi, float(bb)); }
  if (mode == 1) { if (band < 0.5) return 0.0; int tt = 0; for (int k = 1; k < 4; k++) if (tw[k] > tw[tt]) tt = k;
    return float((tt << 4) | int(min(hi, max(1.0, floor(band + 0.5))))); }
  int n0 = int(floor(nv + 0.5)); int b0 = n0 & 15; if (n0 < 1 || b0 == 0) return nv;
  int tt = (n0 >> 4) & 3; for (int k = 0; k < 4; k++) if (tw[k] > tw[tt] + 1e-6) tt = k;
  return float((tt << 4) | b0);
}
float val(highp sampler2D g, vec2 rc, vec2 S, int cm, out float ok){
  ok = 0.0; if (rc.x < -0.5 || rc.y < -0.5 || rc.x > S.y - 0.5 || rc.y > S.x - 0.5) return 0.0;
  if (u_cat == 1) return catv(g, rc, S, cm, ok);
  vec2 q = clamp(rc, vec2(0.0), vec2(S.y - 1.001, S.x - 1.001)); ivec2 b = ivec2(floor(q.y), floor(q.x)); vec2 t = vec2(q.y - float(b.x), q.x - float(b.y));
  float v00 = fetchv(g, b), v10 = fetchv(g, b + ivec2(1, 0)), v01 = fetchv(g, b + ivec2(0, 1)), v11 = fetchv(g, b + ivec2(1, 1));
  float w00 = (1.0 - t.x) * (1.0 - t.y), w10 = t.x * (1.0 - t.y), w01 = (1.0 - t.x) * t.y, w11 = t.x * t.y;
  float s = 0.0, ws = 0.0;
  if (v00 > -1e29) { s += v00 * w00; ws += w00; } if (v10 > -1e29) { s += v10 * w10; ws += w10; } if (v01 > -1e29) { s += v01 * w01; ws += w01; } if (v11 > -1e29) { s += v11 * w11; ws += w11; }
  if (ws < 0.5) return 0.0; ok = 1.0; return s / ws;
}
vec4 colorOf(float v){
  if (v < u_mins) return vec4(0.0);
  float L0 = texelFetch(u_lv, ivec2(0, 0), 0).r, Le = texelFetch(u_lv, ivec2(u_nl - 1, 0), 0).r;
  if (v < L0) return u_under; if (v >= Le) return u_over;
  int lo = 0, hi = u_nl - 1; for (int k = 0; k < 10; k++) { if (hi - lo <= 1) break; int m = (lo + hi) / 2; if (v >= texelFetch(u_lv, ivec2(m, 0), 0).r) lo = m; else hi = m; }
  return vec4(texelFetch(u_cl, ivec2(lo, 0), 0).rgb, 1.0);
}
void main(){
  float lo = v_m.x * 360.0 - 180.0, la = degrees(atan(sinh(PI * (1.0 - 2.0 * v_m.y))));
  vec2 rc0 = proj(u_t0, u_a0, u_b0, la, lo); float ok0; float v0 = val(u_g0, rc0, u_s0, u_cm0, ok0);
  vec4 c0 = ok0 > 0.5 ? colorOf(v0) : vec4(0.0);
  float d0 = min(min(rc0.x, rc0.y), min(u_s0.y - 1.0 - rc0.x, u_s0.x - 1.0 - rc0.y));
  float w0 = u_has1 == 1 ? smoothstep(0.0, u_ramp, d0) : smoothstep(-0.5, 1.5, d0);
  vec4 c = c0; float a = c0.a * w0;
  if (u_has1 == 1 && w0 < 0.999) { vec2 rc1 = proj(u_t1, u_a1, u_b1, la, lo); float ok1; float v1 = val(u_g1, rc1, u_s1, u_cm1, ok1);
    vec4 c1 = ok1 > 0.5 ? colorOf(v1) : vec4(0.0);
    if (c0.a < 0.01 || ok0 < 0.5) { c = c1; a = c1.a * (1.0 - w0) + (ok0 > 0.5 ? 0.0 : c1.a * w0); }
    else if (c1.a < 0.01) { c = c0; a = c0.a * w0; }
    else { c = vec4(mix(c1.rgb, c0.rgb, w0), 1.0); a = 1.0; } }
  a *= u_op; if (a < 0.003) discard;
  o = vec4(c.rgb * a, a);
}`;
const GL = { ready: false, has1: 0 };
const layer = { id: "wx", type: "custom", renderingMode: "2d",
  onAdd(m, gl) { this.gl = gl;
    const sh = (t, s) => { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; };
    const p = this.prog = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    this.buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    const tex = () => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); return t; };
    this.t0 = tex(); this.t1 = tex(); this.tl = tex(); this.tc = tex();
    const B0 = mc(-180, 84), B1 = mc(-1, -5); this.box = [B0.x, B0.y, 1, B1.y]; this.boxW = [B0.x - 1, B0.y, B0.x, B1.y]; this.boxE = [1, B0.y, 2, B1.y];   // 12-11 AM (Benjamin: pan around the globe both ways): the world copies west of -180 and east of 180, each a full turn
    if (this._pending) { this._pending(); this._pending = null; } },
  upF(t, w, h, data) { const gl = this.gl; gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, w, h, 0, gl.RED, gl.FLOAT, data); },
  upC(cols) { const gl = this.gl, px = new Uint8Array(cols.length * 4); cols.forEach((c, k) => px.set([c[0], c[1], c[2], 255], k * 4));
    gl.bindTexture(gl.TEXTURE_2D, this.tc); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, Math.max(1, cols.length), 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, px); },
  render(gl, o) {
    if (!GL.ready) return; const p = this.prog; gl.useProgram(p); const U = n => gl.getUniformLocation(p, n);
    gl.uniformMatrix4fv(U("u_m"), false, (o.defaultProjectionData && o.defaultProjectionData.mainMatrix) || o.modelViewProjectionMatrix);
    gl.uniform4f(U("u_box"), ...this.box);
    const g0 = GL.g0, g1 = GL.g1 || GL.g0;
    gl.uniform4f(U("u_a0"), ...g0.a); gl.uniform4f(U("u_b0"), ...g0.b); gl.uniform2f(U("u_s0"), g0.w, g0.h); gl.uniform1i(U("u_t0"), g0.type);
    gl.uniform4f(U("u_a1"), ...g1.a); gl.uniform4f(U("u_b1"), ...g1.b); gl.uniform2f(U("u_s1"), g1.w, g1.h); gl.uniform1i(U("u_t1"), g1.type);
    gl.uniform1i(U("u_has1"), GL.g1 ? 1 : 0); gl.uniform1i(U("u_nl"), GL.nl); gl.uniform1i(U("u_cat"), GL.cat ? 1 : 0); gl.uniform1i(U("u_cm0"), GL.cm0 || 0); gl.uniform1i(U("u_cm1"), GL.cm1 || 0);
    gl.uniform4f(U("u_under"), ...GL.under); gl.uniform4f(U("u_over"), ...GL.over); gl.uniform1f(U("u_mins"), GL.mins); gl.uniform1f(U("u_op"), GL.op); gl.uniform1f(U("u_ramp"), GL.ramp);
    [[this.t0, "u_g0"], [GL.g1 ? this.t1 : this.t0, "u_g1"], [this.tl, "u_lv"], [this.tc, "u_cl"]].forEach(([t, n], k) => { gl.activeTexture(gl.TEXTURE0 + k); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(U(n), k); });
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf); const al = gl.getAttribLocation(p, "a"); gl.enableVertexAttribArray(al); gl.vertexAttribPointer(al, 2, gl.FLOAT, false, 0, 0);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    // 12-11 AM: draw the same weather on the world copy west of the dateline (the shader turns mercator x < 0 into lon < -180, which the grids read as lon + 360)
    // every world copy the view touches (the view can span more than one turn after panning around the globe several times)
    { const wb = map.getBounds(), k0 = Math.floor((wb.getWest() + 180) / 360), k1 = Math.floor((wb.getEast() + 180 - 1e-9) / 360);
      for (let k = k0; k <= k1; k++) { if (k === 0) continue; gl.uniform4f(U("u_box"), this.box[0] + k, this.box[1], this.box[2] + k, this.box[3]); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); } }
  } };
const hex = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const toTex = F => { const o = new Float32Array(F.length); for (let k = 0; k < F.length; k++) { const v = F[k]; o[k] = v === v && isFinite(v) ? v : NODATA; } return o; };
const SHR = (() => { try { const P_ = window.parent; if (P_ && P_ !== window && P_.__zoomAPI) return P_.__zoomShared || (P_.__zoomShared = { m: new Map(), tex: new WeakMap() }); } catch (e) { /* not same-origin */ } return { m: new Map(), tex: new WeakMap() }; })();
function shared(k, fn) { const M = SHR.m, lim = frame ? 40 : 72; if (M.has(k)) { const v = M.get(k); M.delete(k); M.set(k, v); return v; } const v = fn(); M.set(k, v); while (M.size > lim) M.delete(M.keys().next().value); return v; }
const texCache = SHR.tex;   // decoded field -> its NaN-free copy (fields are cached by the page, so play / scrub reuse them; Studio frames share it)
const texOf = F => texCache.get(F) || (texCache.set(F, toTex(F)), texCache.get(F));

// ---- state from the page: run / product / hour
const CUR = { key: "", z: null, P: null, G: null, F: null, G1: null, F1: null, md: null };
let applySeq = 0, mapLoaded = false, pend = null;
function showMsg(t) { const m = $("msg"); m.textContent = t || ""; m.style.display = t ? "block" : "none"; }
const BUN = new Map();   // hour bundles: key -> Promise. 12-12 (Benjamin: "should be butter smooth"): every hour of the run is kept ready (was the last 20), bounded by memory
// 12-14 (Benjamin t4056u / t4057u, "Page Unresponsive" in Studio): a bundle's size now counts the decoded fields it holds (they used to count only
// the GPU copies, so each frame could pin well over a gigabyte of old hours / products after the page's own caches let them go).
const BSZ = new Map(), BUN_MAX = frame ? 70 : 160, BUN_BYTES = frame ? 280e6 : 240e6;   // 12-31: keep the Studio hours a scrub reaches
function bBytes(o, seen, d) { if (!o || d > 4 || typeof o !== "object") return 0;
  if (ArrayBuffer.isView(o)) { if (seen.has(o.buffer)) return 0; seen.add(o.buffer); return o.buffer.byteLength; }
  if (Array.isArray(o)) { let t = 0; for (let k = 0; k < o.length && k < 64; k++) t += bBytes(o[k], seen, d + 1); return t; }
  const pr = Object.getPrototypeOf(o); if (pr && Object.getPrototypeOf(pr)) return 0;   // plain objects only (the page's objects come from its own realm)
  let t = 0; for (const k in o) t += bBytes(o[k], seen, d + 1); return t; }
const BVAL = new Map();   // 12-14: finished bundles, measured again at each trim (a bundle's hour can gain its precip rates later)
function studioWideBundles() { try { return !!(frame && parent.innerWidth > 700 && CUR.G && CUR.G.w * CUR.G.h <= 400000); } catch (e) { return false; } }
function bTrim() { let tot = 0; const seen = new Set();
  for (const [k, b] of BVAL) { if (BUN.get(k) === undefined) { BVAL.delete(k); BSZ.delete(k); continue; } const v = bBytes({ t0: b.tex0, t1: b.tex1, D: b.D, D1: b.D1 }, seen, 0) + 2e5; BSZ.set(k, v); tot += v; }
  const limit = frame && !studioWideBundles() ? 120e6 : BUN_BYTES; while (BUN.size > BUN_MAX || (tot > limit && BUN.size > 12)) { const k0 = BUN.keys().next().value; BUN.delete(k0); tot -= BSZ.get(k0) || 0; BSZ.delete(k0); BVAL.delete(k0); } }
window.__zoomBundlesReady = () => { try { const z = API.state(); if (!z) return 0; const pre = `${z.rk}/${z.pid}/`; let n = 0; for (const k of BSZ.keys()) if (k.startsWith(pre)) n++; return n; } catch (e) { return 0; } };
const bkey = z => `${z.rk}/${z.pid}/${z.f}` + (z.smooth ? "/sm" : "") + (z.barbs ? "/b" : "");
let interactAt = 0;
const markInteract = () => { interactAt = performance.now(); };
function pageBusy() { return performance.now() - interactAt < 420; }
function busyInteract() {
  if (pageBusy()) return true;
  try { const st = API && API.state && API.state(); if (st && (st.dragging || st.playing)) return true; } catch (err) {}
  return false;
}
try {
  const P = parent && parent !== window ? parent : window;
  P.addEventListener("scroll", markInteract, { passive: true, capture: true });
  P.addEventListener("wheel", markInteract, { passive: true, capture: true });
  P.addEventListener("touchmove", markInteract, { passive: true, capture: true });
} catch (err) {}
addEventListener("wheel", markInteract, { passive: true });
addEventListener("pointerdown", markInteract, { passive: true });
addEventListener("touchmove", markInteract, { passive: true });
const idle = () => new Promise(r => {
  const go = () => {
    if (pageBusy()) { setTimeout(go, 120); return; }
    if (self.requestIdleCallback) requestIdleCallback(() => { if (pageBusy()) setTimeout(go, 120); else r(); }, { timeout: 160 });
    else setTimeout(() => { if (pageBusy()) setTimeout(go, 120); else r(); }, 0);
  };
  go();
});
// 12-29 (Benjamin: pressure lines load really slow): lines worked out in the page's worker pool (HRRR, RRFS NA) or by the other Studio frame
// are objects of another window. MapLibre's serializer only accepts this window's own objects ("can't serialize object of unregistered
// class Object"), so those lines were silently dropped. Copy them into this window once (same coordinates and labels).
function localIso(o) {
  if (!o || !o.fc || o.fc.constructor === Object) return o;
  const feats = o.feats.map(f => ({ type: "Feature", properties: { v: f.properties.v, lab: f.properties.lab }, geometry: { type: "LineString", coordinates: f.geometry.coordinates } }));
  return Object.assign({}, o, { fc: { type: "FeatureCollection", features: feats }, feats });
}
// 12-29 sync candidate: applies to MSLP + 10 m Wind only; every other product keeps the previous timing.
const SYNC_PIDS = new Set(["aifswind"]);
const syncOn = pid => SYNC_PIDS.has(pid);
const BWAKE = new Map();   // background bundles still waiting for idle time: woken when that hour is asked for on screen
const DRAG_NOMATE = new Set();   // bundles built without RRFS NA mate during a live drag: rebuilt with mate once drag settles
function bundleFor(z, urgent) {
  const k = bkey(z);
  if (!z.dragging && DRAG_NOMATE.has(k)) { DRAG_NOMATE.delete(k); BUN.delete(k); BVAL.delete(k); BSZ.delete(k); }
  let p = BUN.get(k); if (p) { BUN.delete(k); BUN.set(k, p); if (urgent) { const wk = BWAKE.get(k); if (wk) wk(); } return p; }
  p = buildBundle(z, k, urgent); BUN.set(k, p); if (BWAKE.has(k)) { const done = () => BWAKE.delete(k); p.then(done, done); } p.catch(() => { if (BUN.get(k) === p) BUN.delete(k); });   // a failed hour is never kept: the next ask tries again
  p.then(b => { if (BUN.get(k) !== p) return; BVAL.set(k, b); BSZ.set(k, 2e5); bTrim(); }, () => {});
  bTrim(); return p;
}
// 12-26 perf3: prepare large Zoomable hours in the page's worker pool, using the same contour and pressure-centre functions.
let wxZoomRegistered = false;
function wxZoomBundle(d) {
  wxZoomInit();
  const G = gridOf(d.md, d.w, d.h), G1 = d.mate ? gridOf(d.mate.md, d.mate.w, d.mate.h) : null;
  const c = { P: d.P, pid: d.pid, G, G1, md: d.md, D: { iso: d.iso, raw: { mslp: d.mslp ? { v: d.mslp } : null } },
    D1: d.mate ? { iso: d.mate.iso, raw: { mslp: d.mate.mslp ? { v: d.mate.mslp } : null } } : null,
    mate: d.mate ? { run: d.mate.run } : null };
  const out = {};
  if (d.fill) out.tex0 = toTex(d.fill);
  if (d.mate && d.mate.fill) out.tex1 = toTex(d.mate.fill);
  if (d.needIso) {
    const iso = isoFC(c);
    out.iso = iso ? { fc: iso.fc, feats: iso.feats, I: iso.I, ms: iso.ms } : null;
  }
  if (d.needHL) {
    let hl = hlCentres(G, c.D, c.md, d.par);
    if (G1) {
      const primary = hl.length;
      for (const q of hlCentres(G1, c.D1, d.mate.md, d.par)) {
        const [fi, fj] = G.ij(q[1], q[0]);
        if (!(fi >= 2 && fj >= 2 && fi <= G.h - 3 && fj <= G.w - 3)) {
          if (!q[3]) {
            let duplicate = false;
            for (let k = 0; k < primary; k++) {
              const o = hl[k];
              if (!o || o[3] || !(o[4] || q[4])) continue;
              const dl = Math.abs(o[0] - q[0]) % 360;
              if (Math.hypot((o[1] - q[1]) * 111.2, Math.min(dl, 360 - dl) * 111.2 * Math.cos(q[1] * Math.PI / 180)) >= 150) continue;
              if (q[4]) { duplicate = true; break; }
              // Keep the existing mate-grid marker unchanged; remove only a new marker inside the fine grid.
              hl[k] = null;
            }
            if (duplicate) continue;
          }
          hl.push(q);
        }
      }
      if (hl.includes(null)) hl = hl.filter(Boolean);
    }
    out.hl = hl;
  }
  return out;
}
async function wxPrepareZoom(b, sk, urgent) {
  const W = API.work;
  if (!W || !W.enabled()) return false;
  // 12-29: hours prepared ahead for MSLP + 10 m Wind are contoured off the main thread on every model (RRFS, GFS, ECMWF ...)
  if (b.G.w * b.G.h <= 400000 && (urgent || !syncOn(b.pid) || !b.D.iso)) return false;
  if (!wxZoomRegistered) {
    W.constant("D2R", D2R); W.constant("LCC", LCC); W.constant("NODATA", NODATA); W.constant("isoMask", {});
    // isoMask must be a Map in the worker; wxZoomInit replaces this placeholder once.
    for (const [k, f] of Object.entries({ gridOf, gridInv, sampleAt, contourLines, mateSkip, seamBlend, isoFC, blurNaN, hlCentres, wxZoomBundle })) W.register(k, f);
    W.register("toTex", toTex);
    W.register("wxZoomInit", function wxZoomInit() { if (!(self.isoMask instanceof Map)) self.isoMask = new Map(); });
    wxZoomRegistered = true;
  }
  const D = b.D, P = b.P, par = hlSet(map.getZoom());
  const isoK = "iso|" + sk, hlK = "hl|" + par.join(",") + "|" + sk;
  const wantHL = !!((P.hl || (P.isobars && (P.isobars.field || "mslp") === "mslp")) && D.iso && !P.lows);
  const needIso = !!(P.isobars && D.iso && b.pid !== "eswp" && !SHR.m.has(isoK));
  const needHL = wantHL && !SHR.m.has(hlK);
  const d = { md: b.md, w: b.G.w, h: b.G.h, pid: b.pid,
    P: { isobars: P.isobars || null }, fill: texCache.has(D.fill) ? null : D.fill,
    iso: needIso || needHL ? D.iso : null, mslp: needHL && D.raw && D.raw.mslp ? D.raw.mslp.v : null,
    needIso, needHL, par, mate: null };
  if (b.mate) {
    const D1 = b.D1;
    d.mate = { run: b.mate.run, md: API.model(b.mate.run), w: b.G1.w, h: b.G1.h,
      fill: texCache.has(D1.fill) ? null : D1.fill,
      iso: needIso || needHL ? D1.iso : null,
      mslp: needHL && D1.raw && D1.raw.mslp ? D1.raw.mslp.v : null };
  }
  let out;
  const fly = syncOn(b.pid) && frame ? (SHR.fly || (SHR.fly = new Map())) : null, fk = isoK + "|" + hlK;
  try {
    if (fly && fly.has(fk)) { await fly.get(fk).catch(() => null); if ((!needIso || SHR.m.has(isoK)) && (!needHL || SHR.m.has(hlK))) return true; }
    let job = W.run("zoom", d, () => null, { run: b.z.run, f: b.z.f, urgent: !!urgent }, 3);
    if (fly) { const j0 = job; job = j0.then(o => { if (o) { if (needIso) shared(isoK, () => o.iso ? Object.assign(o.iso, { D, G: b.G, G1: b.G1, D1: b.D1 }) : null); if (needHL) shared(hlK, () => o.hl); } return o; }).finally(() => { if (fly.get(fk) === job) fly.delete(fk); }); fly.set(fk, job); }
    out = await job;
  } catch (err) { return false; }
  if (!out) return false;
  if (out.tex0 && !texCache.has(D.fill)) texCache.set(D.fill, out.tex0);
  if (out.tex1 && b.mate && !texCache.has(b.D1.fill)) texCache.set(b.D1.fill, out.tex1);
  if (needIso) shared(isoK, () => out.iso ? Object.assign(out.iso, { D, G: b.G, G1: b.G1, D1: b.D1 }) : null);
  if (needHL) shared(hlK, () => out.hl);
  b.wxPrepared = true;
  return true;
}

async function buildBundle(z, key, urgent) {
  const md = API.model(z.run, z.pid), P = API.prod(z.run, z.pid); if (!P) throw new Error("noprod");
  let dragNow = !!z.dragging; if (!dragNow) try { dragNow = !!(API.state && API.state().dragging); } catch (e) {}
  const fastMate = !!(urgent && dragNow && hasMate(z.run) && API.mateReady);
  // 12-29: the hour on screen fetches its RRFS NA surroundings alongside its own fields instead of after them
  const mateP = !fastMate && urgent && P.isobars && hasMate(z.run) ? Promise.resolve().then(() => API.mate(z.run, z.pid, z.f)).catch(() => null) : null;
  const D = await API.field(z.run, z.pid, z.f);
  const G = gridOf(md, D.w, D.h); if (!G) throw new Error("nogrid");
  let mate = null;
  if (fastMate) {
    try { mate = API.mateReady(z.run, z.pid, z.f); } catch (e) { mate = null; }
    if (!mate) DRAG_NOMATE.add(key); else DRAG_NOMATE.delete(key);
  } else {
    try { mate = await (mateP || API.mate(z.run, z.pid, z.f)); } catch (e) { mate = null; }
    DRAG_NOMATE.delete(key);
  }
  const G1 = mate ? gridOf(API.model(mate.run), mate.D.w, mate.D.h) : null;
  const b = { key, z: Object.assign({}, z), md, P, D, G, mate, G1, D1: mate && mate.D, pid: z.pid };
  let y = urgent ? () => 0 : idle;
  if (!urgent && syncOn(z.pid)) { let wake = null, woken = false; const w = new Promise(r => { wake = () => { woken = true; r(); }; }); BWAKE.set(key, wake); y = () => woken ? 0 : Promise.race([idle(), w]); }
  const sk = key + "|" + (mate ? mate.run + "@" + mate.f : "");   // Studio frames share this work (same page, same fields): each hour is contoured once
  if (await wxPrepareZoom(b, sk, urgent)) y = () => 0;
  await y(); b.tex0 = texOf(D.fill); b.tex1 = mate ? texOf(mate.D.fill) : null;
  const isoK = "iso|" + sk;
  if (dragNow && P.isobars && D.iso && !SHR.m.has(isoK)) {
    b.iso = null; DRAG_NOMATE.add(key);
  } else {
    await y(); b.iso = localIso(shared(isoK, () => isoFC(b)));
  }
  b.frz = null;   // 12-19 (Benjamin pt4224u): no 32 F dashed freezing contour in Zoomable
  b.ovl = await ovlFor(b);
  b.hlSets = new Map();
  if (b.ovl.hl) {
    const par = hlSet(map.getZoom()), hlK = "hl|" + par.join(",") + "|" + sk;
    if (dragNow && !SHR.m.has(hlK)) { DRAG_NOMATE.add(key); }
    else { await y(); b.hlSets.set(par.join(","), shared(hlK, () => hlCompute(b, par))); }
  }
  b.lowSets = new Map();
  if (b.ovl.lows) {
    const par = lowPar(map.getZoom()), lmK = "lm|" + par.join(",") + "|" + sk;
    if (dragNow && !SHR.m.has(lmK)) { DRAG_NOMATE.add(key); }
    else { await y(); b.lowSets.set(par.join(","), shared(lmK, () => hlCentres(b.G, b.D, b.md, par, true))); }
  }
  b.sk = sk;   // H / L for the zoom you are at; other zoom steps are worked out when you cross them
  return b;
}
const SRCKEY = { iso: "", frz: "" }, LINE_WAIT = 40;
let linesBusy = null;   // 12-29: resolves (at most LINE_HOLD ms later) once the lines just sent are on screen; background work lets them go first
const LINE_HOLD = 700;
let linesNow = null;   // { key, p } for the lines most recently sent (sync candidate)
async function setLines(id, o, key, sync) { const k = o ? key : ""; if (SRCKEY[id] === k) return; SRCKEY[id] = k;
  const p = setSrc(id, o ? o.fc : EMPTY_FC, sync);
  linesNow = sync && o ? { key: k, p } : null;
  if (o) { const h = linesBusy = Promise.race([p, sleep(sync ? SYNC_OPEN : LINE_HOLD)]).then(() => { if (linesBusy === h) linesBusy = null; }); }
  await p; }
// 12-29 sync candidate: on first load, a model / product switch and a single hour step, the fill waits (capped) for its lines so both
// appear in the same frame. Dragging, held arrow keys, quick repeated steps, playback and recording keep the old 40 ms, and any new
// input during the wait ends it at once.
const SYNC_OPEN = 1500, SYNC_STEP = 600, SYNC_BURST = 700;
const SY = { key: "", t: 0, burstT: -1e9, until: 0, release: null, scrub0: 0, wired: false };
const pageS = () => { try { return parent.__S || null; } catch (e) { return null; } };
function syncBurst() { SY.burstT = performance.now(); if (SY.release) SY.release(); }
function syncWire() {
  if (SY.wired) return; SY.wired = true;
  const kd = e => { if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && (e.repeat || SY.release)) syncBurst(); else if (e.key === " " && SY.release) syncBurst(); };
  const pd = e => { const t = e.target; if (t && t.closest && t.closest("#step")) { if (SY.release) syncBurst(); } else if (SY.release && t && t.closest && t.closest("#prev,#next,#play")) syncBurst(); };
  const evs = [["keydown", kd], ["pointerdown", pd], ["touchstart", pd]];
  for (const w of [window, parent]) { try { for (const [n, f] of evs) w.addEventListener(n, f, { capture: true, passive: true }); } catch (e) {} }
  addEventListener("pagehide", () => { try { for (const [n, f] of evs) parent.removeEventListener(n, f, true); } catch (e) {} });
}
function syncMoving(z) {
  try {
    if (z.dragging || z.playing || parent.__vjNoJump || document.hidden) return true;
    if (frame && (new URLSearchParams(parent.location.search).get("play") === "1" || (window.frameElement && window.frameElement.style.display === "none"))) return true;
    const s = pageS(); if (s && (s.dragging || s.timer)) return true;
  } catch (e) { return true; }
  return false;
}
function syncNote(z, key) {   // called once per apply, before anything is awaited
  if (!syncOn(z.pid)) { SY.key = ""; SY.until = 0; if (SY.release) SY.release(); return; }
  syncWire();
  if (SY.release) SY.release();
  if (key === SY.key) return;   // the page asks twice for the same hour on a full redraw
  const now = performance.now(), c = CUR.z, same = !!(c && GL.ready && c.rk === z.rk && c.pid === z.pid);
  const quick = same && (now - SY.t < SYNC_BURST || now - SY.burstT < SYNC_BURST);
  SY.key = key; SY.t = now; SY.until = 0; SY.cap = 0;
  const s = pageS(); SY.scrub0 = s ? s.scrubAt || 0 : 0;
  if (syncMoving(z)) { SY.burstT = now; return; }
  if (quick) { SY.burstT = now; return; }
  SY.cap = same ? SYNC_STEP : SYNC_OPEN;
}
function syncGate(ms) { const s = pageS(); if (s) { try { s.isoHoldUntil = ms ? parent.performance.now() + ms : 0; } catch (e) {} } }
function syncWait(z, key, my) {
  const L = linesNow;
  if (!L || L.key !== key || SY.key !== key || !SY.cap || my !== applySeq || syncMoving(z)) return null;
  const now = performance.now(); if (!SY.until) SY.until = now + SY.cap;
  const left = SY.until - now; if (left <= LINE_WAIT) return null;
  return new Promise(res => {
    let t = 0, iv = 0, over = false;
    const fin = why => { if (over) return; over = true; clearTimeout(t); clearInterval(iv); if (SY.release === rel) SY.release = null;
      window.__isoSync = { key, why, ms: Math.round(performance.now() - now), cap: SY.cap };
      if (why !== "next") { SY.cap = 0; if (why !== "cap") syncGate(0); } res(); };
    const rel = () => fin("next");
    const check = () => { try { const n = API.state(), s = pageS();
      if (!n || bkey(n) !== key || syncMoving(n) || (s && (s.scrubAt || 0) !== SY.scrub0)) { SY.burstT = performance.now(); fin("input"); } } catch (e) { fin("input"); } };
    SY.release = rel; syncGate(left);
    t = setTimeout(() => fin("cap"), left); iv = setInterval(check, 25);
    L.p.then(() => fin("lines"), () => fin("lines"));
    check();
  });
}
let pfJob = 0, pfTimer = null, pfKey = "", lastApplyT = 0, lastDir = 1, lastF = null;
// 12-12 (Benjamin: "All of the data needs to load quickly"): as soon as a run / product is on screen every hour is downloaded and decoded (6 at a time,
// nearest first) and then prepared (lines, H / L) one hour at a time while the page is idle, hours ahead in the direction you are moving first.
// It used to prepare only the 8 hours either side, one at a time, and only after you stopped, so a held arrow key or a fast drag
// kept hitting hours that still had to be downloaded (RRFS NA beyond the 3 km box) and contoured: 0.6 - 0.9 s stalls.
// 12-12 PM: the RRFS NA hours are big (13 km, all of North America): only the hours within MATE_WIN of where you are are fetched ahead (all of them at once
// filled a browser tab past 5 GB), and the window follows you as you scrub
const MATE_WIN = 12, hasMate = run => /^(rrfs|nbm)$/.test(String(run).split("/")[0]);   // 12-25: HRRR has no RRFS NA mate
let wq = [], wSeen = new Set(), wBusy = 0;
function warm(z) {
  const k = [z.rk, z.pid, z.smooth, z.barbs].join("|"); if (k !== pfKey) { pfKey = k; wq = []; wSeen = new Set(); }
  if (!hasMate(z.run)) return;
  if (frame && performance.now() < 12000) { setTimeout(() => { try { warm(z); } catch (e) {} }, 1200); return; }
  let fs = []; try { fs = API.steps(z.run) || []; } catch (e) { return; } const i0 = Math.max(0, fs.indexOf(z.f)), q = [];
  for (let d = 0; d <= MATE_WIN; d++) for (const j of [i0 + d * lastDir, i0 - d * lastDir]) if (j >= 0 && j < fs.length && !wSeen.has(fs[j])) { wSeen.add(fs[j]); q.push(fs[j]); }
  wq = q.concat(wq.filter(f => Math.abs(fs.indexOf(f) - i0) <= MATE_WIN));
  const one = async () => { wBusy++; try { while (wq.length && pfKey === k) { while (performance.now() - lastApplyT < 250 && pfKey === k) await sleep(80); if (linesBusy) await linesBusy; if (!wq.length || pfKey !== k) break; const f = wq.shift(); try { await API.mate(z.run, z.pid, f); } catch (e) { /* no mate */ } await idle(); } } finally { wBusy--; } };
  // 12-14 (Benjamin t4056u / t4057u, Chrome "Page Unresponsive"): with nothing left to fetch, one() finished at once (wBusy back to 0), so
  // "while (wBusy < 2) one()" spun forever and froze the tab (HRRR / RRFS / NBM, once every hour near you was already fetched). Start at most 2, only with work queued.
  for (let n = wBusy; n < 2 && wq.length; n++) one();
}
function prefetch(z) {
  warm(z); clearTimeout(pfTimer); const job = ++pfJob; pfTimer = setTimeout(async () => {
    let fs = []; try { fs = API.steps(z.run) || []; } catch (e) { return; } const i0 = fs.indexOf(z.f); if (i0 < 0) return;
    const order = [], seen = new Set([i0]), add = j => { if (j >= 0 && j < fs.length && !seen.has(j)) { seen.add(j); order.push(j); } };
    const bg = !!(API.work && API.work.enabled() && CUR.G && CUR.G.w * CUR.G.h > 400000);
    for (let d = 1; d <= (bg ? 8 : 4); d++) add(i0 + d * lastDir); for (let d = 1; d <= 3; d++) add(i0 - d * lastDir);
    let phoneStudio = false; try { phoneStudio = !!(frame && (parent.innerWidth <= 700 || !CUR.G || CUR.G.w * CUR.G.h > 400000)); } catch (e) {}   // phones and large grids: smaller preload window to limit memory
    const far = frame && !phoneStudio ? 62 : (hasMate(z.run) ? MATE_WIN : (frame ? 18 : fs.length));   // 12-31: desktop Studio frames prepare the hours a scrub reaches; phone Studio keeps the smaller window so page scrolling stays smooth
    if (frame && !phoneStudio) { for (let d = 5; d <= far; d++) add(i0 + d); for (let d = 4; d <= 6; d++) add(i0 - d); }
    else for (let d = 5; d <= far; d++) { add(i0 + d * lastDir); add(i0 - d * lastDir); }
    for (const j of order) { if (job !== pfJob) return;
      // while you are stepping, pause heavy bundle builds so the active frame stays 60fps
      const ahead = (j - i0) * lastDir;
      const workerAhead = bg && ahead > 0 && ahead <= 8;
      while (pageBusy() || (!workerAhead && performance.now() - lastApplyT < (Math.abs(j - i0) > 2 ? 250 : 120))) { await sleep(60); if (job !== pfJob) return; }
      if (!bg && linesBusy) { await linesBusy; if (job !== pfJob) return; }
      const zz = Object.assign({}, z, { f: fs[j] }); if (frame && !phoneStudio) zz.dragging = true; if (BSZ.has(bkey(zz))) continue;
      if (frame && !phoneStudio && ahead > 0) {
        const jobs = [bundleFor(zz, true).catch(() => {})];
        for (let extra = 1; extra < 4; extra++) {
          const jn = order[order.indexOf(j) + extra];
          if (jn === undefined || jn <= i0) break;
          const zn = Object.assign({}, z, { f: fs[jn], dragging: true });
          if (!BSZ.has(bkey(zn))) jobs.push(bundleFor(zn, true).catch(() => {}));
        }
        await Promise.all(jobs);
        const idx = order.indexOf(j);
        order.splice(idx + 1, Math.max(0, jobs.length - 1));
        await sleep(0);
      } else if (bg && ahead > 0 && ahead <= 8) {
        // Two neighboring hours can be prepared together; the shared worker pool limits total concurrency.
        const next = order[order.indexOf(j) + 1];
        const jobs = [bundleFor(zz, false).catch(() => {})];
        if (next !== undefined && (next - i0) * lastDir > 0 && (next - i0) * lastDir <= 8) {
          const zn = Object.assign({}, z, { f: fs[next] });
          if (!BSZ.has(bkey(zn))) jobs.push(bundleFor(zn, false).catch(() => {}));
        }
        await Promise.all(jobs);
        await sleep(0);
      } else {
        try { await bundleFor(zz, !!(frame && !phoneStudio)); } catch (e) { /* hour with no map */ }
        if (bg || (frame && !phoneStudio)) await sleep(0); else await idle();
      } }
  }, API.work && API.work.enabled() && CUR.G && CUR.G.w * CUR.G.h > 400000 ? 0 : 90);
}
let startRoadsOnce = null;
let latestApply = null, lineApplySeq = 0;
// During a continuous drag, show a completed intermediate hour instead of discarding every hour until the pointer stops.
// It must be the same map and move toward the latest requested hour; the latest request still commits the final hour.
function canCommitApply(z, my) {
  if (my === applySeq) return true;
  const n = latestApply, c = CUR.z;
  if (!n || !c || !GL.ready || !mapLoaded || lineApplySeq > my) return false;
  let now = null; try { now = API && API.state(); } catch (e) { return false; }
  if (!now || !(n.dragging || now.dragging)) return false;
  const same = o => o && o.run === z.run && o.rk === z.rk && o.pid === z.pid && !!o.smooth === !!z.smooth && !!o.barbs === !!z.barbs && o.mem === z.mem;
  if (!same(n) || !same(c) || !same(now)) return false;
  return (c.f < z.f && z.f <= n.f && z.f <= now.f) || (c.f > z.f && z.f >= n.f && z.f >= now.f);
}
async function apply(z) {
  if (!z) return; if (!syncAPI()) await apiReadyP; const key = bkey(z); if (key === CUR.key && GL.ready && (z.dragging || !DRAG_NOMATE.has(key))) {
    if (SY.release) syncBurst();
    if (latestApply && bkey(latestApply) !== key && (z.dragging || latestApply.dragging)) {
      ++applySeq; latestApply = z;
      if (SRCKEY.iso !== key && CUR.G) setLines("iso", CUR.iso || null, key);
      prefetch(z);
    }
    header(z); return;
  }
  const my = ++applySeq; latestApply = z; pfJob++;
  syncNote(z, key);   // newest request wins; a prefetch in flight stops (it restarts from the new hour once this one is on screen)
  lastApplyT = performance.now(); if (lastF !== null && z.f !== lastF && CUR.z && CUR.z.pid === z.pid && CUR.z.run === z.run) lastDir = z.f > lastF ? 1 : -1; lastF = z.f;
  const md = API.model(z.run, z.pid), P = API.prod(z.run, z.pid);
  if (!P) { CUR.P = null; CUR.pid = z.pid; drawStudioKey(); showMsg("This product is not available for this model."); return; }
  let b = null, err = null;
  for (let attempt = 0; attempt < 5 && !b; attempt++) {   // a failed load is tried again (backoff), unless a newer hour / product was asked for meanwhile
    try { b = await bundleFor(z, true); } catch (e) { err = e; if (my !== applySeq) return; const em = String(e && e.message); if (em.startsWith("nodata:") || /^(noprod|nogrid)$/.test(em) || /HTTP 404\b/.test(em)) break; await sleep(300 * 2 ** attempt); if (my !== applySeq) return; }
  }
  if (my !== applySeq && !(b && canCommitApply(z, my))) return;   // like the canvas map: no weather drawn for an hour / run that has none (the page shows its own note and jump button)
  if (!b) {
    if (err && err.message === "nogrid") { showMsg(md.name + ": this grid is not supported here yet"); return; }
    const em = String(err && err.message);
    showMsg(em.startsWith("nodata:") ? `No ${z.title} map at F+${z.f}` : "This map could not load");
    GL.ready = false; Object.assign(CUR, { key: "", G: null, F: null, G1: null, F1: null, D: null, D1: null, P, md, pid: z.pid, sk: "" }); drawLegend(P, z.pid); drawStudioKey(); header(z); setTownNumbers(); drawIso(); drawFreeze(); OVL.barbs = null; OVL.hl = null; OVL.lows = null; map.triggerRepaint();
    window.__zoomState = { run: z.run, pid: z.pid, f: z.f, model: md.m, nodata: true, ready: true }; return; }
  if (!mapLoaded) { pend = z; return; }
  // lines first, then everything else in the same task
  // 12-12: the lines' new tiles are waited for only briefly (they used to hold every hour step 65 - 125 ms, so the weather crawled while scrubbing);
  // the lines are set right now and land a frame or two later at most. Newest hour still wins: a stale hour is never committed.
  lineApplySeq = my;
  // 12-29: label size / spacing go in before the lines, so their tiles are built once (they were changed after, which rebuilt every tile).
  // Only when no other product's lines are on screen, so nothing visible changes early.
  if (b.iso && CUR.P !== P && !SRCKEY.iso) { try { isoStyle(P); } catch (e) { /* layers not there yet */ } }
  const sync = !!(b.iso && syncOn(z.pid) && !z.dragging);
  const sent = setLines("iso", b.iso, b.key, sync);
  if (!z.dragging) {
    const held = sync ? syncWait(z, key, my) : null;
    if (held) await held; else await Promise.race([sent, sleep(LINE_WAIT)]);
  }
  if (!canCommitApply(z, my)) return;
  const { G, G1, mate, D } = b;
  showMsg("");
  const L = P.levels || [0, 1], cols = (P.colors || ["#888888"]).map(hex);
  layer.upF(layer.t0, G.w, G.h, b.tex0); if (G1) layer.upF(layer.t1, G1.w, G1.h, b.tex1);
  layer.upF(layer.tl, L.length, 1, new Float32Array(L)); layer.upC(cols);
  Object.assign(GL, { g0: G, g1: G1, nl: L.length, cat: P.fill === "prt", cm0: catMode(md.m, z.pid), cm1: mate ? catMode(mate.run.split("/")[0], z.pid) : 0, under: P.under ? [...hex(P.under).map(x => x / 255), 1] : [0, 0, 0, 0],
    over: P.over ? [...hex(P.over).map(x => x / 255), 1] : (P.colors ? [...cols[cols.length - 1].map(x => x / 255), 1] : [0, 0, 0, 0]),
    mins: P.min_show != null ? P.min_show : -1e29, op: /refc|ptype|prt/.test(z.pid + (P.fill || "")) ? 0.92 : 0.86, ramp: md.m === "nbm" ? 24 : 20, ready: true });
  if (!P.over && !P.colors) GL.over = [0, 0, 0, 0];
  const prodChanged = !CUR.P || CUR.P !== P;
  Object.assign(CUR, { key, z, P, G, F: D.fill, G1, F1: mate && mate.D.fill, D, D1: mate && mate.D, md, pid: z.pid, mate, sk: b.sk }); try { if (API.wantRates) { API.wantRates(D); if (mate) API.wantRates(mate.D); } } catch (e) { /* page busy */ } setTimeout(() => window.__prxRefresh && window.__prxRefresh(), 60);
  OVL.barbs = b.ovl.barbs; OVL.hl = b.ovl.hl; OVL.hlSets = b.hlSets; OVL.lows = b.ovl.lows; OVL.lowSets = b.lowSets || new Map();
  CUR.iso = b.iso || null;
  isoKey = b.iso ? key : ""; frzKey = "";
  if (prodChanged) { try { isoStyle(); } catch (e) { /* layers not there yet */ } }
  if (b.iso) { window.__isoInfo = { n: b.iso.feats.length, ms: b.iso.ms, every: b.iso.I.every }; const I = b.iso.I, feats = b.iso.feats;
    window.__isoCheck = () => { let n = 0, bad = 0, worst = 0;   // test hook: each line point's own value vs its level
      for (const f of feats) for (const [lo, la] of f.geometry.coordinates.filter((_, k) => k % 7 === 0)) { let v = sampleAt(CUR.G, D.iso, la, lo, false);
        if (!(v === v) && CUR.G1) v = sampleAt(CUR.G1, CUR.D1.iso, la, lo, false); if (!(v === v)) continue; n++; const e = Math.abs(v - f.properties.v); worst = Math.max(worst, e); if (e > I.every * 0.25) bad++; }
      return { n, bad, worst: Math.round(worst * 100) / 100 }; }; }
  if (b.frz) { window.__frzInfo = { n: b.frz.n, level: P.freeze }; }
  if (prodChanged) drawLegend(P, z.pid);
  drawStudioKey();
  header(z); setTownNumbers(); map.triggerRepaint();
  window.__zoomState = { run: z.run, pid: z.pid, f: z.f, model: md.m, grid: md.grid, w: G.w, h: G.h, mate: mate ? mate.run + " F+" + mate.f : null, ready: true };
  window.__zoomCommit = { f: z.f, key, t: performance.now() };   // test hook: what the screen shows and when it was switched
  try { requestAnimationFrame(() => { const fp = () => { try { parent.__zoomFirstPaint && parent.__zoomFirstPaint(); } catch (e) {} }; if (linesBusy) linesBusy.then(fp); else fp(); if (startRoadsOnce) { const fn = startRoadsOnce; startRoadsOnce = null; const waitIdle = () => { if (performance.now() - lastApplyT < 350 || linesBusy) setTimeout(waitIdle, 200); else fn(); }; setTimeout(waitIdle, 350); } }); } catch (e) {}   // 12-27 perf: start background preload & roads right after first weather frame paints
  if (my === applySeq) prefetch(z);
}

// ---- 12-09 isobar / height lines: the same smoothed field (D.iso) and spacing (P.isobars.every, 2 mb for MSLP) the regular maps contour,
// drawn as map lines with inline numbers so "MSLP + ..." products show their isobars here too. RRFS NA lines only outside the 3 km box.
function gridInv(G) {   // fractional (row, col) -> [lng, lat]; inverse of G.ij
  const A = G.a, B = G.b, R2D = 180 / Math.PI, wrap = lo => ((((lo + 225) % 360) + 360) % 360) - 225;   // continuous over the dateline (139 E .. 135 W .. 0): a line crossing 180 is never drawn across the whole map
  if (G.type === 0) return (r, c) => [wrap((c + A[2]) * A[0]), 90 - (r + A[1]) * A[0]];
  if (G.type === 1) { const [n, K, rho0, L0] = A; return (r, c) => { const x = c + B[0], y = r + B[1], rr = Math.hypot(x, rho0 - y), t = Math.atan2(x, rho0 - y);
    return [wrap((L0 + t / n) * R2D), (2 * Math.atan(Math.pow(K / rr, 1 / n)) - Math.PI / 2) * R2D]; }; }
  const [sp, cp, RL, RT] = A, DR = B[0];
  return (r, c) => { const rt = (RT + r * DR) * D2R, rl = (RL + c * DR) * D2R, xp = Math.cos(rt) * Math.cos(rl), yp = Math.cos(rt) * Math.sin(rl), zp = Math.sin(rt);
    const vx = sp * xp - cp * zp, vz = cp * xp + sp * zp; return [wrap(Math.atan2(yp, vx) * R2D + B[1]), Math.asin(Math.max(-1, Math.min(1, vz))) * R2D]; };
}
function contourLines(F, w, h, every, L0, skip, step = 1) {   // marching squares, every level in one pass over the cells; segments chained into polylines of (row, col)
  const byL = new Map(), st = skip ? 1 : Math.max(1, step | 0);
  const rh = Math.floor((h - 1) / st), cw = Math.floor((w - 1) / st);
  for (let ri = 0; ri < rh; ri++) for (let ci = 0; ci < cw; ci++) {
    const r = ri * st, c = ci * st, r2 = r + st, c2 = c + st;
    if (skip && skip[r * (w - 1) + c]) continue;
    const a = F[r * w + c], b = F[r * w + c2], d = F[r2 * w + c2], e = F[r2 * w + c];
    if (!(a === a && b === b && d === d && e === e)) continue;
    const mn = Math.min(a, b, d, e), mx = Math.max(a, b, d, e);
    for (let L = every ? Math.max(Math.ceil(mn / every) * every, L0) : (mn <= L0 && L0 <= mx ? L0 : Infinity); L <= mx; L += every || Infinity) {
      const k = (a >= L ? 8 : 0) | (b >= L ? 4 : 0) | (d >= L ? 2 : 0) | (e >= L ? 1 : 0); if (k === 0 || k === 15) continue;
      let segs = byL.get(L); if (!segs) byL.set(L, segs = []);
      const P = q => q === 0 ? [(ri * (cw + 1) + ci) * 2, r, c + st * (L - a) / (b - a)] : q === 1 ? [(ri * (cw + 1) + ci + 1) * 2 + 1, r + st * (L - b) / (d - b), c2]
        : q === 2 ? [((ri + 1) * (cw + 1) + ci) * 2, r2, c + st * (L - e) / (d - e)] : [(ri * (cw + 1) + ci) * 2 + 1, r + st * (L - a) / (e - a), c];   // 0 top 1 right 2 bottom 3 left; [edge id, row, col]
      const add = (p, q) => segs.push([P(p), P(q)]);
      switch (k) { case 1: case 14: add(3, 2); break; case 2: case 13: add(2, 1); break; case 3: case 12: add(3, 1); break; case 4: case 11: add(0, 1); break;
        case 6: case 9: add(0, 2); break; case 7: case 8: add(3, 0); break;
        case 5: case 10: { const m = (a + b + d + e) / 4; if ((k === 5) === (m >= L)) { add(3, 0); add(2, 1); } else { add(0, 1); add(3, 2); } break; } }
    }
  }
  const out = [];
  for (const [L, segs] of byL) {
    const ends = new Map(); for (let i = 0; i < segs.length; i++) for (const p of segs[i]) { const l = ends.get(p[0]); if (l) l.push(i); else ends.set(p[0], [i]); }
    const used = new Uint8Array(segs.length);
    for (let i = 0; i < segs.length; i++) { if (used[i]) continue; used[i] = 1; const line = [segs[i][0], segs[i][1]];
      for (const dir of [1, 0]) { for (;;) { const tip = dir ? line[line.length - 1] : line[0], cand = (ends.get(tip[0]) || []).find(j => !used[j]); if (cand == null) break; used[cand] = 1;
          const s2 = segs[cand], nx = s2[0][0] === tip[0] ? s2[1] : s2[0]; if (dir) line.push(nx); else line.unshift(nx); } }
      out.push([L, line]); } }
  return out;
}
const isoMask = new Map();   // RRFS NA grid cells covered by the 3 km grid (their lines come from the 3 km field); geometry only, so cached per grid pair
function mateSkip(G1, G) { const mk = [G1.type, G1.w, G1.h, ...G1.a, G.type, G.w, G.h, ...G.a, ...G.b].join(","); let s = isoMask.get(mk); if (s) return s;
  const inv = gridInv(G1); s = new Uint8Array((G1.w - 1) * (G1.h - 1));
  for (let r = 0; r < G1.h - 1; r++) for (let c = 0; c < G1.w - 1; c++) { const [lo, la] = inv(r + 0.5, c + 0.5), [fi, fj] = G.ij(la, lo);
    if (fi >= 1 && fj >= 1 && fi <= G.h - 2 && fj <= G.w - 2) s[r * (G1.w - 1) + c] = 1; }
  isoMask.set(mk, s); return s; }
let isoKey = "";
// 12-09 sizes in the canvas map's points: one point = PXPT px. Main map: the regular page's figure scale (1050 pt-ish figure height fills the map
// height: 1.27 px/pt at 1920x1080). Studio frames: the regular Studio frame scale at zoom 100 % (a 9.5 pt town name = 16.6 px in 16:9, 21.8 px in 9:16).
const PXPT_F = { "169": 1.2606 * 100 / 72, "916": 1.6523 * 100 / 72 };
let PXPT = 1.27;
function setPxpt() { PXPT = PXPT_F[frame] || Math.max(0.6, (($("stage").clientHeight || innerHeight) / 1050) * 100 / 72); }
setPxpt(); addEventListener("resize", () => { setPxpt(); try { isoStyle(); } catch (e) { /* map not loaded */ } });
function isoStyle(P = CUR.P) {
  const I = P && P.isobars; if (!I || !map.getLayer("iso-line")) return;
  const col = I.color || "#15171c";   // paintIsobars: white halo pt(I.halo), line pt(I.lw) in I.color, numbers 700 10 pt with a 3.2 pt white halo
  map.setPaintProperty("iso-line", "line-color", col); map.setPaintProperty("iso-line", "line-width", (I.lw || 1) * PXPT);
  map.setPaintProperty("iso-halo", "line-width", (I.halo || 2) * PXPT); map.setPaintProperty("iso-lab", "text-color", col);
  map.setLayoutProperty("iso-lab", "text-size", 10 * PXPT); map.setPaintProperty("iso-lab", "text-halo-width", Math.min(2.5, 1.6) * PXPT);
  map.setLayoutProperty("iso-lab", "symbol-spacing", 600 * 0.72 * PXPT);
}
// 32 F (0 C aloft) dashed line: the canvas map's P.freeze contour, 3 pt white dashed halo + P.freeze_lw pt line, dash 3.7 / 1.6 x the line width
let frzKey = "";
function frzStyle() {
  const P = CUR.P; if (!P || P.freeze === undefined || !map.getLayer("frz-line")) return; const lw = P.freeze_lw || 1.6;
  map.setPaintProperty("frz-line", "line-color", P.freeze_color || "#0b1f4d"); map.setPaintProperty("frz-line", "line-width", lw * PXPT);
  map.setPaintProperty("frz-line", "line-dasharray", [3.7, 1.6]);
  map.setPaintProperty("frz-halo", "line-width", 3 * PXPT); map.setPaintProperty("frz-halo", "line-dasharray", [3.7 * lw / 3, 1.6 * lw / 3]);
}
const EMPTY_FC = { type: "FeatureCollection", features: [] };
// 12-10 scrubbing: every layer of an hour (raster, isobars, 32 F line, barbs, H / L) is built as ONE bundle (cached, prefetched for the neighbouring hours) and switched in together:
// the line sources are loaded first, then the raster, overlays and labels change in the same frame. Before, the raster changed first and the isobars / barbs / H-L followed later.
function frzFC(c) {
  const P = c.P; if (!P || P.freeze === undefined || !c.D) return null; const feats = [];
  const one = (G, F, skip) => { const inv = gridInv(G); for (const [, l] of contourLines(F, G.w, G.h, 0, P.freeze, skip)) if (l.length > 2)
    feats.push({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: l.map(q => inv(q[1], q[2]).map(x => Math.round(x * 1e5) / 1e5)) } }); };
  one(c.G, c.D.fill, null); if (c.G1 && c.D1) one(c.G1, c.D1.fill, mateSkip(c.G1, c.G));
  return { fc: { type: "FeatureCollection", features: feats }, n: feats.length };
}
function seamBlend(G, F, G1, F1) {
  const w = G.w, h = G.h, N = Math.max(6, Math.round(Math.min(w, h) / 14)), o = new Float32Array(F), inv = gridInv(G);
  // distance in cells to the grid's edge or to its nearest missing point (RRFS 3 km has no data outside its own domain)
  const dist = new Float32Array(w * h).fill(N);
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) { const k = r * w + c; if (!(F[k] === F[k])) dist[k] = 0; else dist[k] = Math.min(N, r, c, h - 1 - r, w - 1 - c); }
  for (let r = 0; r < h; r++) for (let c = 1; c < w; c++) { const k = r * w + c; dist[k] = Math.min(dist[k], dist[k - 1] + 1); }
  for (let r = 0; r < h; r++) for (let c = w - 2; c >= 0; c--) { const k = r * w + c; dist[k] = Math.min(dist[k], dist[k + 1] + 1); }
  for (let r = 1; r < h; r++) for (let c = 0; c < w; c++) { const k = r * w + c; dist[k] = Math.min(dist[k], dist[k - w] + 1); }
  for (let r = h - 2; r >= 0; r--) for (let c = 0; c < w; c++) { const k = r * w + c; dist[k] = Math.min(dist[k], dist[k + w] + 1); }
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) { const k = r * w + c, d = dist[k], v = F[k]; if (d >= N || !(v === v)) continue;
    const q = inv(r, c), m = sampleAt(G1, F1, q[1], q[0], false); if (!(m === m)) continue; const t = Math.max(0, d - 1) / (N - 1), sm = t * t * (3 - 2 * t); o[k] = m + (v - m) * sm; }
  return o;
}
function isoFC(c) {
  const P = c.P, I = P && P.isobars, D = c.D; if (!I || !D || !D.iso || c.pid === "eswp") return null;
  const feats = [], sfx = I.suffix || "", t0 = performance.now();
  const one = (G, F, skip) => { const inv = gridInv(G);
    const st = !skip && G.w * G.h > 600000 && (I.sigma || 0) >= 3 ? 4 : !skip && G.w * G.h > 250000 && (I.sigma || 0) >= 1 ? 2 : 1;
    for (const [L, l] of contourLines(F, G.w, G.h, I.every, I.min ?? -Infinity, skip, st)) if (l.length > 3) {
      const co = []; for (let k = 0; k < l.length; k++) { if (k % 2 && k !== l.length - 1 && l.length > 40) continue; const q = inv(l[k][1], l[k][2]); co.push([Math.round(q[0] * 1e5) / 1e5, Math.round(q[1] * 1e5) / 1e5]); }
      feats.push({ type: "Feature", properties: { v: L, lab: String(Math.round(L * 10) / 10) + sfx }, geometry: { type: "LineString", coordinates: co } }); } };
  // 12-12 (Benjamin: isobars "don't line up" where HRRR / RRFS 3 km ends and RRFS NA begins): near the edge of the fine grid its pressure is eased into
  // the RRFS NA pressure (smoothstep over the outer band), so the fine grid's lines arrive at its edge exactly where the NA lines carry on
  one(c.G, c.G1 && c.D1 && c.D1.iso ? seamBlend(c.G, D.iso, c.G1, c.D1.iso) : D.iso, null);
  if (c.G1 && c.D1 && c.D1.iso) one(c.G1, c.D1.iso, mateSkip(c.G1, c.G));
  return { fc: { type: "FeatureCollection", features: feats }, feats, I, ms: Math.round(performance.now() - t0), D, G: c.G, G1: c.G1, D1: c.D1 };
}
function setSrc(id, fc, strict) {   // setData, resolved once the worker has the new lines and their tiles are ready (or 3 s on a very busy page)
  const src = map.getSource(id); if (!src) return Promise.resolve();
  if (strict) return new Promise(res => {   // only after the worker has THIS data, so a late tile of the previous hour cannot end the wait
    let t = 0, iv = 0, over = false, got = false;
    const fin = () => { if (over) return; over = true; map.off("sourcedata", on); clearTimeout(t); clearInterval(iv); res(); };
    const chk = () => { if (got && !over && map.isSourceLoaded(id)) fin(); };
    const on = e => { if (e.sourceId === id) chk(); };
    map.on("sourcedata", on); t = setTimeout(fin, 3000);
    Promise.resolve(src.setData(fc)).then(() => { got = true; if (over) return; iv = setInterval(chk, 50); chk(); }, fin); });
  return new Promise(res => { let t = null; const fin = () => { map.off("sourcedata", on); clearTimeout(t); res(); };
    const on = e => { if (e.sourceId === id && (e.sourceDataType === "content" || e.tile) && map.isSourceLoaded(id)) fin(); };
    map.on("sourcedata", on); t = setTimeout(fin, 3000); src.setData(fc); });
}
function drawFreeze() { frzKey = ""; return Promise.resolve(); }   // 12-19: 32 F dashed line removed in Zoomable
function drawIso() { isoKey = ""; return setLines("iso", null); }   // no hour on screen: no isobars

// ---- 12-09 overlay canvas (above the weather and lines, under the town labels): wind barbs / flow arrows and H / L centres, drawn in screen
// pixels every frame at the canvas map's point sizes, so they keep their size and spacing at every zoom (more barbs when zoomed in, like the
// regular map's zoom step).
const OVL = { barbs: null, hl: null, hlSets: new Map(), lows: null, lowSets: new Map() };
const ov = document.createElement("canvas"); ov.id = "ov"; ov.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none";
$("map").after(ov);
async function ovlFor(b) {   // wind barbs / flow arrows and the H / L flag for one hour (nothing is drawn until the whole bundle is committed)
  const P = b.P, D = b.D, z = b.z, out = { barbs: null, hl: null, lows: null }; if (!P || !D) return out;
  // barbs: P.barbs (wind / upper-air maps, from the product's own u / v), else gust maps with the Barbs box on (the page's gustWind: valid-hour
  // wind, or the wind at each point's max-gust hour for 6 / 12 / 24 h max). Same as the canvas map: nothing for runs without u10 / v10.
  if (P.barbs) { const B = P.barbs, un = B.u || "u10", vn = B.v || "v10";
    if (D.raw && D.raw[un] && D.raw[vn]) out.barbs = { B, gust: false, src: [[b.G, D.raw[un].v, D.raw[vn].v]].concat(b.G1 && b.D1 && b.D1.raw && b.D1.raw[un] && b.D1.raw[vn] ? [[b.G1, b.D1.raw[un].v, b.D1.raw[vn].v]] : []) }; }
  else { const pw = API.gustWind(z.run, z.pid, z.f); if (pw) { const W = await pw;
    if (W && W.u) { const src = [[b.G, W.u, W.v]];
      if (b.mate && b.G1) { const pm = API.gustWind(b.mate.run, z.pid, b.mate.f); const M = pm ? await pm : null; if (M && M.u) src.push([b.G1, M.u, M.v]); }
      out.barbs = { B: { color: "#16181d", length: 5.6, lw: 0.95 }, gust: true, src }; } } }
  // H / L: every MSLP-isobar map except the ensemble-lows map (viewer.js hlOn)
  if ((P.hl || (P.isobars && (P.isobars.field || "mslp") === "mslp")) && D.iso && !P.lows) out.hl = true;
  // 12-14 (Benjamin: "Ensemble low centers isn't really working on zoomable view"): the ensemble low-centre maps (EPS / AIFS ENS "elows") draw their member dots, 5+ member core, mean L and list here too
  if (P.lows && D.ens) out.lows = shared("lows|" + b.key, () => lowsFor(b));
  return out;
}
// H / L centres on the model grid: viewer.js hlGeom (smoothed MSLP, neighbourhood extreme within a radius, prominence vs the ring median,
// min spacing; the number is the raw extreme within ~30 km). Radius / prominence / smoothing by zoom like the regular views (NA, Pacific NW, Washington).
function hlSet(z) { return z < 5.2 ? [800, 3.0, 75] : z < 6.6 ? [400, 2.0, 50] : [250, 1.5, 35]; }
function hlCentres(G, Dd, md, par, lowsOnly) {   // lowsOnly (12-14): the ensemble low-centre maps' mean L, from the ensemble-mean MSLP (Dd.mslpRaw), no H
  const raw = lowsOnly && Dd.mslpRaw ? Dd.mslpRaw : Dd.raw && Dd.raw.mslp ? Dd.raw.mslp.v : Dd.iso; if (!raw) return [];
  const ll = md.grid === "ll", ck = ll ? (md.m === "ifs9" ? 11.1 : 27.8) : parseFloat(md.res) || 3, s = ll ? 1 : Math.max(1, Math.round(9 / ck)), w0 = G.w, h0 = G.h;
  const [rk, prom, smk] = par, cell = ck * s, w = Math.floor((w0 - 1) / s) + 1, h = Math.floor((h0 - 1) / s) + 1, a0 = new Float32Array(w * h);
  for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) a0[i * w + j] = raw[i * s * w0 + j * s];
  let lowCand = null, lowPlaced = null;
  const a = blurNaN(a0, w, h, Math.max(0.6, smk / cell)), inv = gridInv(G);
  const latOf = i => inv(i * s, w0 / 2)[1];
  const ry = Math.max(2, Math.round(rk / cell)), rxOf = i => ll ? Math.max(2, Math.round(rk / (cell * Math.max(0.25, Math.cos(latOf(i) * D2R))))) : ry, out = [];
  for (const sgn of (lowsOnly ? [-1] : [1, -1])) {
    const cand = [];
    for (let i = 1; i < h - 1; i++) for (let j = 1; j < w - 1; j++) { const v = sgn * a[i * w + j]; if (!(v === v)) continue;
      if (v < sgn * a[i * w + j - 1] || v < sgn * a[i * w + j + 1] || v < sgn * a[(i - 1) * w + j] || v < sgn * a[(i + 1) * w + j]) continue; cand.push([v, i, j]); }
    cand.sort((x, y) => y[0] - x[0]); const placed = [];
    if (sgn < 0) { lowCand = cand; lowPlaced = placed; }
    for (const [v, i, j] of cand) {
      if (placed.length >= 60) break; const rx = rxOf(i); let ok = true;
      for (let di = -ry; di <= ry && ok; di++) { const ii = i + di; if (ii < 0 || ii >= h) continue;
        for (let dj = -rx; dj <= rx; dj++) { const jj = j + dj; if (jj < 0 || jj >= w) continue; const q = a[ii * w + jj]; if (!(q === q) || sgn * q > v) { ok = false; break; } } }
      if (!ok) continue;
      const ring = []; let tot = 0;
      for (let t = 0; t < 48; t++) { const th = t / 48 * 2 * Math.PI, ii = Math.round(i + ry * Math.sin(th)), jj = Math.round(j + rx * Math.cos(th));
        tot++; if (ii >= 0 && jj >= 0 && ii < h && jj < w && a[ii * w + jj] === a[ii * w + jj]) ring.push(a[ii * w + jj]); }
      if (ring.length < 0.6 * tot) continue; ring.sort((x, y) => x - y); if (sgn * (sgn * v - ring[ring.length >> 1]) < prom) continue;
      if (placed.some(([pi, pj]) => (i - pi) ** 2 / ry ** 2 + (j - pj) ** 2 / rx ** 2 < 1)) continue;
      placed.push([i, j]);
      const R = Math.max(1, Math.round(30 / ck)); let ex = -Infinity;
      for (let di = -R; di <= R; di++) for (let dj = -R; dj <= R; dj++) { const ii = i * s + di, jj = j * s + dj; if (ii >= 0 && jj >= 0 && ii < h0 && jj < w0 && raw[ii * w0 + jj] === raw[ii * w0 + jj]) ex = Math.max(ex, sgn * raw[ii * w0 + jj]); }
      const [lo, la] = inv(i * s, j * s); out.push([lo, la, sgn * ex, sgn > 0]);
    }
  }
  // 12-28 (Benjamin): also mark distinct, closed secondary lows that are weaker than a nearby low.
  // Reuse this hour's smoothed field. The result is cached with the hour; ensemble-member low maps keep their own labelling.
  if (!lowsOnly && lowCand) {
    const depth = 2.5;
    let seen = null, queue = null, stamp = 0;
    for (const [, i, j] of lowCand) {
      const k0 = i * w + j, v = a[k0];
      if (!Number.isFinite(v) || v >= 1013) continue;
      const dx = ll ? cell * Math.max(0.25, Math.cos(latOf(i) * D2R)) : cell;
      let duplicate = false;
      for (const [pi, pj] of lowPlaced) {
        if ((pi === i && pj === j) || ((i - pi) * cell) ** 2 + ((j - pj) * dx) ** 2 < 100 ** 2) { duplicate = true; break; }
      }
      if (duplicate) continue;
      let local = true, strict = false;
      for (let di = -1; di <= 1 && local; di++) for (let dj = -1; dj <= 1; dj++) {
        if (!di && !dj) continue;
        const q = a[(i + di) * w + j + dj];
        if (!(q === q) || q < v) { local = false; break; }
        if (q > v) strict = true;
      }
      if (!local || !strict) continue;
      if (!seen) { seen = new Int32Array(w * h); queue = new Int32Array(w * h); }
      stamp++;
      let head = 0, tail = 1, closed = true;
      queue[0] = k0; seen[k0] = stamp;
      let minI = i, maxI = i, minJ = j, maxJ = j;
      const level = v + depth;
      // Follow the basin until pressure has risen 2.5 mb in every direction. Reaching a deeper low,
      // missing data or the domain edge means this is not a separate, closed centre.
      while (head < tail && closed) {
        const k = queue[head++], r = (k / w) | 0, c = k - r * w;
        if (r === 0 || c === 0 || r === h - 1 || c === w - 1) { closed = false; break; }
        if (r < minI) minI = r; if (r > maxI) maxI = r;
        if (c < minJ) minJ = c; if (c > maxJ) maxJ = c;
        for (let di = -1; di <= 1 && closed; di++) for (let dj = -1; dj <= 1; dj++) {
          if (!di && !dj) continue;
          const qk = k + di * w + dj, q = a[qk];
          if (!(q === q)) { closed = false; break; }
          if (q >= level || seen[qk] === stamp) continue;
          if (q < v) { closed = false; break; }
          seen[qk] = stamp; queue[tail++] = qk;
        }
        if (tail > 30000) closed = false;
      }
      if (!closed || tail < 4) continue;
      const ns = (maxI - minI + 1) * cell, ew = (maxJ - minJ + 1) * dx;
      if (Math.min(ns, ew) < 50) continue;
      for (const [pi, pj] of lowPlaced) if (seen[pi * w + pj] === stamp) { duplicate = true; break; }
      if (duplicate) continue;
      lowPlaced.push([i, j]);
      // Same central-pressure reading as the existing markers: raw minimum within about 30 km.
      const R = Math.max(1, Math.round(30 / ck)); let ex = Infinity;
      for (let di = -R; di <= R; di++) for (let dj = -R; dj <= R; dj++) {
        const ii = i * s + di, jj = j * s + dj;
        if (ii >= 0 && jj >= 0 && ii < h0 && jj < w0) {
          const q = raw[ii * w0 + jj];
          if (q === q) ex = Math.min(ex, q);
        }
      }
      if (!Number.isFinite(ex)) continue;
      const [lo, la] = inv(i * s, j * s); out.push([lo, la, ex, false, true]);
    }
  }
  return out;
}
function blurNaN(a, w, h, sig) {   // separable gaussian that ignores missing points (RRFS NA outside its domain stays missing)
  const r = Math.max(1, Math.ceil(sig * 2.5)), K = []; for (let k = -r; k <= r; k++) K.push(Math.exp(-k * k / (2 * sig * sig)));
  const t = new Float32Array(a.length), o = new Float32Array(a.length);
  for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) { let s_ = 0, ws = 0; for (let k = -r; k <= r; k++) { const jj = j + k; if (jj < 0 || jj >= w) continue; const v = a[i * w + jj]; if (v === v) { s_ += v * K[k + r]; ws += K[k + r]; } } t[i * w + j] = ws ? s_ / ws : NaN; }
  for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) { if (!(a[i * w + j] === a[i * w + j])) { o[i * w + j] = NaN; continue; } let s_ = 0, ws = 0; for (let k = -r; k <= r; k++) { const ii = i + k; if (ii < 0 || ii >= h) continue; const v = t[ii * w + j]; if (v === v) { s_ += v * K[k + r]; ws += K[k + r]; } } o[i * w + j] = ws ? s_ / ws : NaN; }
  return o;
}
function hlCompute(c, par) {
  let out = hlCentres(c.G, c.D, c.md, par);
  if (c.G1 && c.D1) {
    const md1 = API.model(c.mate.run), G = c.G, primary = out.length;
    for (const q of hlCentres(c.G1, c.D1, md1, par)) {
      const [fi, fj] = G.ij(q[1], q[0]);
      if (!(fi >= 2 && fj >= 2 && fi <= G.h - 3 && fj <= G.w - 3)) {
        if (!q[3]) {
          let duplicate = false;
          for (let k = 0; k < primary; k++) {
            const o = out[k];
            if (!o || o[3] || !(o[4] || q[4])) continue;
            const dl = Math.abs(o[0] - q[0]) % 360;
            if (Math.hypot((o[1] - q[1]) * 111.2, Math.min(dl, 360 - dl) * 111.2 * Math.cos(q[1] * Math.PI / 180)) >= 150) continue;
            if (q[4]) { duplicate = true; break; }
            out[k] = null;
          }
          if (duplicate) continue;
        }
        out.push(q);
      }
    }
    if (out.includes(null)) out = out.filter(Boolean);
  }
  return out;
}
function hlFor(z) {
  const par = hlSet(z), k = par.join(","); let c = OVL.hlSets.get(k); if (c) return c;
  c = CUR.sk ? shared("hl|" + k + "|" + CUR.sk, () => hlCompute(CUR, par)) : hlCompute(CUR, par); OVL.hlSets.set(k, c); return c;
}
function barbGlyph(g, X, Y, wx, wy, sp, L) {   // viewer.js barb(): flags 50 / barbs 10 / half 5 (5 kt rounding), open circle = calm
  const m = 5 * Math.round(sp / 5), nf = Math.floor(m / 50), nb = Math.floor((m % 50) / 10), half = (m % 10) >= 5;
  if (nf + nb === 0 && !half) { g.beginPath(); g.arc(X, Y, 0.15 * L, 0, 2 * Math.PI); g.stroke(); return; }
  const hh = Math.hypot(wx, wy), dX = -wx / hh, dY = -wy / hh, pX = dY, pY = -dX, S_ = (a, p) => [X + (dX * a + pX * p), Y - (dY * a + pY * p)];
  const sp_ = 0.125 * L, ht = 0.4 * L, wd = 0.25 * L; let off = L;
  g.beginPath(); g.moveTo(X, Y); g.lineTo(...S_(L, 0)); g.stroke();
  for (let f = 0; f < nf; f++) { if (off !== L) off += sp_ / 2; g.beginPath(); g.moveTo(...S_(off, 0)); g.lineTo(...S_(off - wd / 2, ht)); g.lineTo(...S_(off - wd, 0)); g.closePath(); g.fill(); g.stroke(); off -= wd + sp_; }
  for (let b = 0; b < nb; b++) { g.beginPath(); g.moveTo(...S_(off, 0)); g.lineTo(...S_(off + sp_, ht)); g.stroke(); off -= sp_; }
  if (half) { if (off === L) off -= 1.5 * sp_; g.beginPath(); g.moveTo(...S_(off, 0)); g.lineTo(...S_(off + sp_ / 2, ht / 2)); g.stroke(); }
}
function arrowGlyph(g, X, Y, dx, dy, L) {   // viewer.js arrow()
  const x1 = X + dx * L / 2, y1 = Y - dy * L / 2, x0 = X - dx * L / 2, y0 = Y + dy * L / 2, h = Math.max(4, 0.3 * L), w = 0.45 * h;
  g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1 - dx * h * 0.6, y1 + dy * h * 0.6); g.stroke();
  g.beginPath(); g.moveTo(x1, y1); g.lineTo(x1 - dx * h - dy * w, y1 + dy * h - dx * w); g.lineTo(x1 - dx * h + dy * w, y1 + dy * h + dx * w); g.closePath(); g.fill();
}
const uvAt = (src, la, lo) => { for (const [G, U, V] of src) { const u = sampleAt(G, U, la, lo, false), v = sampleAt(G, V, la, lo, false); if (isFinite(u) && isFinite(v)) return [u, v]; } return null; };

// ---- 12-14 ensemble low centres (EPS / AIFS ENS "elows"), the Zoomable twin of viewer.js drawEns / lowGeom / paintLowPanel: navy core where 5+ members put a low within 25 km,
// one dot per member low (old 8 pressure colours, deepest on top), red L + mean central pressure at each ensemble-mean low, the strongest member low ringed with
// "956 mb · Mem 13", and the list of mean / 10 strongest / 10 weakest lows in view (desktop), a compact top-10 + dot key (phone), or the Studio cards (Studio frames).
const DOT_BOUNDS = [850, 920, 950, 970, 980, 988, 996, 1004, 1100];   // viewer.js DOT_BOUNDS / DOT_COLS / DOT_LABELS (ens_maps)
const DOT_COLS = ["#0b0010", "#2a2a9e", "#6a1b7a", "#b0186a", "#d7191c", "#ef6c2f", "#f2b134", "#9aa0a6"];
const DOT_LABELS = ["under 920", "920-949", "950-969", "970-979", "980-987", "988-995", "996-1003", "1004+"];
const dotCol = mb => { let k = 0; while (k < DOT_COLS.length - 1 && mb >= DOT_BOUNDS[k + 1]) k++; return DOT_COLS[k]; };
let LOWUI = [];   // [l, t, r, b] of the low-centre cards in iframe px (town labels slide clear of / hide under them)
const lowPar = z => z < 5.2 ? [800, 4.0, 33] : z < 6.6 ? [400, 1.5, 22] : [300, 1.2, 17];   // viewer LOWV: radius km, prominence mb, smoothing km (1.2 / 0.8 / 0.6 grid cells of 27.8 km)
const kmBetween = (a1, o1, a2, o2) => { const p1 = a1 * D2R, p2 = a2 * D2R, dl = (o2 - o1) * D2R;
  return 6371 * Math.acos(Math.min(1, Math.max(-1, Math.sin(p1) * Math.sin(p2) + Math.cos(p1) * Math.cos(p2) * Math.cos(dl)))); };
function lowsFor(b) {   // member lows (ens json rows [member, row, col, mb] on the cropped grid) and the 5+ member core cells, once per hour
  const E = b.D.ens, inv = gridInv(b.G), rows = Array.isArray(E && E.lows) ? E.lows : [], L = [];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 4) continue;
    const [mem, fi, fj, mb] = row; if (![mem, fi, fj, mb].every(Number.isFinite) || mb < 800 || mb > 1100) continue;
    const [lo, la] = inv(fi, fj); L.push({ mem: mem + 1, num: E.mnum ? E.mnum[mem] ?? null : null, fi, fj, mb, lo, la }); }
  const C = b.P.core || { km: 25, min: 5 }, core = [], seen = new Set(), step = 0.05;
  for (const a of L) {
    const near = L.filter(o => Math.abs(o.la - a.la) < 0.6 && Math.abs(o.lo - a.lo) < 1.4);
    if (new Set(near.filter(o => kmBetween(a.la, a.lo, o.la, o.lo) <= 2 * C.km).map(o => o.mem)).size < C.min) continue;
    for (let di = -0.4; di <= 0.4 + 1e-6; di += step / 0.25) for (let dj = -0.8; dj <= 0.8 + 1e-6; dj += step / 0.25) {
      const fi = Math.round((a.fi + di) * 20) / 20, fj = Math.round((a.fj + dj) * 20) / 20, k = fi + "," + fj; if (seen.has(k)) continue; seen.add(k);
      const [lo, la] = inv(fi, fj), mems = new Set();
      for (const o of near) if (Math.abs(o.la - la) < 0.3 && kmBetween(la, lo, o.la, o.lo) <= C.km) mems.add(o.mem);
      if (mems.size < C.min) continue;
      const q = inv(fi + 0.2, fj + 0.2); core.push([lo, la, Math.abs(q[0] - lo), Math.abs(q[1] - la)]); } }
  return { mem: L, core, hasNum: !!(E && E.mnum), n: (E && E.n) || 50 };
}
function lowMeansFor(z) {
  const par = lowPar(z), k = par.join(","); let c = OVL.lowSets.get(k); if (c) return c;
  c = CUR.sk ? shared("lm|" + k + "|" + CUR.sk, () => hlCentres(CUR.G, CUR.D, CUR.md, par, true)) : hlCentres(CUR.G, CUR.D, CUR.md, par, true); OVL.lowSets.set(k, c); return c;
}
function drawLowDots(g, W, H, zz) {   // core + member dots; returns the members in view (screen px)
  const Lw = OVL.lows, vis = []; if (!Lw) return vis;
  const ppd = 512 * Math.pow(2, zz) / 360, offs = [0, -360 * ppd, 360 * ppd];
  g.save(); g.fillStyle = (CUR.P && CUR.P.core && CUR.P.core.color) || "#0a1442";
  for (const [lo, la, dlo, dla] of Lw.core) { const p = map.project([lo, la]), w = dlo * ppd + 0.6, h = dla * ppd / Math.max(0.2, Math.cos(la * D2R)) + 0.6;
    for (const o of offs) { const x = p.x + o; if (x < -w || x > W + w || p.y < -h || p.y > H + h) continue; g.fillRect(x - w / 2 - 0.5, p.y - h / 2 - 0.5, w + 1, h + 1); } }
  for (const m of Lw.mem) { const p = map.project([m.lo, m.la]);
    for (const o of offs) { const x = p.x + o; if (x >= 0 && x <= W && p.y >= 0 && p.y <= H) vis.push({ mem: m.mem, num: m.num, mb: m.mb, x, y: p.y }); } }
  const r = Math.max(2.5, 3.5 * PXPT); g.lineWidth = Math.max(0.8, 0.8 * PXPT); g.strokeStyle = "#ffffff";
  for (const m of vis.slice().sort((a, b) => b.mb - a.mb)) { g.beginPath(); g.arc(m.x, m.y, r, 0, 2 * Math.PI); g.fillStyle = dotCol(m.mb); g.fill(); g.stroke(); }
  g.restore(); return vis;
}
function drawLowPanel(g, W, H, vis, means, mboxes) {   // list / key cards + the ringed strongest low
  const Lw = OVL.lows, ph = !frame && W < 700, ui = [];
  const byMem = pick => { const M = new Map(); for (const o of vis) { const q = M.get(o.mem); if (!q || pick(o.mb, q.mb)) M.set(o.mem, o); } return [...M.values()]; };
  const strong = byMem((a, b) => a < b).sort((a, b) => a.mb - b.mb).slice(0, 10), weak = byMem((a, b) => a > b).sort((a, b) => b.mb - a.mb).slice(0, 10);
  const mv = means.map(m => m[2]).sort((a, b) => a - b).slice(0, 4);
  const top = vis.length ? vis.reduce((a, b) => b.mb < a.mb ? b : a) : null;
  g.save(); g.textAlign = "left"; g.textBaseline = "top"; g.lineJoin = "round";
  const T = (x, y, s, wt, sz, col) => { g.font = wt + " " + sz + "px Montserrat"; g.fillStyle = col || "#1b1d22"; g.fillText(s, x, y); };
  const dotAtP = (x, y, r, mb) => { g.beginPath(); g.arc(x, y, r, 0, 2 * Math.PI); g.fillStyle = dotCol(mb); g.fill(); g.lineWidth = 0.7; g.strokeStyle = "#ffffff"; g.stroke(); };
  const keyCard = (x0, y0, w, h, cols) => {   // "Member low (mb)" colour key (cream card, like viewer.js paintLowPanel's)
    g.globalAlpha = 0.93; g.fillStyle = "#ffffff"; g.fillRect(x0, y0, w, h); g.globalAlpha = 1; g.strokeStyle = "#c9c4b8"; g.lineWidth = 1; g.strokeRect(x0 + 0.5, y0 + 0.5, w - 1, h - 1); ui.push([x0, y0, x0 + w, y0 + h]);
    const hs = ph ? 6.6 : 8.4, fs = ph ? 6.2 : 8.2, rh = ph ? 8 : 12, rr = ph ? 2.0 : 2.9, n = DOT_LABELS.length, per = Math.ceil(n / cols);
    T(x0 + 5, y0 + 3, "Member low (mb)", 700, hs);
    DOT_LABELS.forEach((s, k) => { const cx = x0 + 5 + Math.floor(k / per) * ((w - 8) / cols), yy = y0 + 3 + hs * 1.3 + (k % per) * rh + rh / 2;
      dotAtP(cx + rr, yy, rr, [850, 935, 960, 975, 984, 992, 1000, 1010][k]); g.textBaseline = "middle"; T(cx + rr * 2 + 4, yy + 0.5, s, 500, fs); g.textBaseline = "top"; });
  };
  if (frame) {   // Studio frames: the Studio cards (studio.js lowKey / topLowsPanel): dark 50 % card flush right, Top 10 above the colour key
    const k = frame === "916" ? "v" : "h", fsK = k === "v" ? 20 : 21, rh = Math.round(fsK * (k === "v" ? 1.35 : 1.45)), rr = k === "v" ? 7 : 8, pd = k === "v" ? 13 : 15, KI = window.__keyInfo || {};
    const fs = k === "v" ? 18 : 21, rrL = k === "v" ? 6 : 8;
    const head = ["Member low", "pressure (mb)"]; g.font = "700 " + fsK + "px Montserrat";
    const lw = Math.max(...DOT_LABELS.map(t => g.measureText(t).width)), hw = Math.max(...head.map(t => g.measureText(t).width)), keyW = Math.max(hw, rr * 2 + 10 + lw);
    const rows = strong; g.font = "800 " + fs + "px Montserrat"; let listW = g.measureText("Top 10 strongest lows").width;
    g.font = "700 " + fs + "px Montserrat"; for (const o of rows) listW = Math.max(listW, rrL * 2 + 12 + g.measureText((o.num != null ? Math.round(o.mb) + " mb  Mem " + o.num : Math.round(o.mb) + " mb")).width + 8);
    if (!rows.length) { g.font = "600 " + fs + "px Montserrat"; listW = Math.max(listW, g.measureText("none in view").width); }
    const w = Math.max(keyW, listW), x0 = W - w - pd, keyHH = fsK * 2.4 + 6, keyTot = keyHH + DOT_COLS.length * rh;
    const cbY = KI.cbY || (k === "v" ? H - 330 : H - 150 + 72 - 150), cbS = KI.cbS || (k === "v" ? 28 : 24);
    const keyY0 = k === "v" ? cbY - cbS * 1.6 - 22 - keyTot - pd : H - 150 - keyTot - 2 * pd, gap = 10, listY1 = keyY0 - gap, listHH = fs * (k === "v" ? 1.36 : 1.45) + (k === "v" ? 4 : 6);
    let rh2 = Math.round(fs * (k === "v" ? 1.24 : 1.32)), listTot = listHH + Math.max(rows.length, 1) * rh2, yMin = k === "v" ? 120 : 8, listY0 = listY1 - listTot;
    if (listY0 < yMin) { rh2 = Math.max(Math.floor((listY1 - yMin - listHH) / Math.max(rows.length, 1)), Math.round(fs * 0.95)); listTot = listHH + Math.max(rows.length, 1) * rh2; listY0 = listY1 - listTot; }
    const card = (y0, tot, fn) => { g.fillStyle = "rgba(15,17,21,0.5)"; g.beginPath(); g.roundRect ? g.roundRect(x0 - pd, y0 - pd * 0.6, w + 2 * pd, tot + pd * 1.4, [14, 0, 0, 14]) : g.rect(x0 - pd, y0 - pd * 0.6, w + 2 * pd, tot + pd * 1.4); g.fill(); ui.push([x0 - pd, y0 - pd * 0.6, W, y0 + tot + pd * 0.8]); fn(); };
    g.textBaseline = "alphabetic";
    card(listY0, listTot, () => { g.font = "800 " + fs + "px Montserrat"; g.fillStyle = "#e9ecf1"; g.fillText("Top 10 strongest lows", x0, listY0 + fs); g.textBaseline = "middle";
      if (!rows.length) { g.font = "600 " + fs + "px Montserrat"; g.fillStyle = "#c9ced8"; g.fillText("none in view", x0, listY0 + listHH + rh2 / 2); }
      rows.forEach((o, i) => { const yy = listY0 + listHH + i * rh2 + rh2 / 2, cx = x0 + rrL + 1; g.beginPath(); g.arc(cx, yy, rrL, 0, 2 * Math.PI); g.fillStyle = dotCol(o.mb); g.fill(); g.lineWidth = 2; g.strokeStyle = "#fff"; g.stroke();
        g.font = "700 " + fs + "px Montserrat"; g.fillStyle = "#fff"; const p = Math.round(o.mb) + " mb"; g.fillText(p, cx + rrL + 10, yy + 1);
        if (o.num != null) { const pw = g.measureText(p).width; g.font = "600 " + Math.round(fs * 0.92) + "px Montserrat"; g.fillStyle = "#d6dee8"; g.fillText("Mem " + o.num, cx + rrL + 10 + pw + 10, yy + 1); } });
      g.textBaseline = "alphabetic"; });
    card(keyY0, keyTot, () => { g.font = "700 " + fsK + "px Montserrat"; g.fillStyle = "#e9ecf1"; head.forEach((t, i) => g.fillText(t, x0, keyY0 + fsK + i * fsK * 1.2));
      g.font = "600 " + fsK + "px Montserrat"; g.textBaseline = "middle";
      DOT_LABELS.forEach((s, i) => { const yy = keyY0 + keyHH + i * rh + rh / 2, cx = x0 + rr + 1; g.beginPath(); g.arc(cx, yy, rr, 0, 2 * Math.PI); g.fillStyle = DOT_COLS[i]; g.fill(); g.lineWidth = 2; g.strokeStyle = "#fff"; g.stroke(); g.fillStyle = "#fff"; g.fillText(s, cx + rr + 10, yy + 1); });
      g.textBaseline = "alphabetic"; });
    g.textBaseline = "top";
  } else if (ph) {   // phone: one narrow top-right card (mean L + the 10 strongest) and a two-column colour key under it, clear of the zoom buttons
    const PW = 104, x0 = W - PW - 5, y0 = 5, lh = 9.4, rows = strong, nrow = Math.max(rows.length, 1), hh = 21 + (mv.length ? 9 : 0), h = 5 + hh + nrow * lh + 4;
    g.globalAlpha = 0.95; g.fillStyle = "#f6f3ec"; g.strokeStyle = "#c9c4b8"; g.lineWidth = 1; g.fillRect(x0, y0, PW, h); g.strokeRect(x0 + 0.5, y0 + 0.5, PW - 1, h - 1); g.globalAlpha = 1; ui.push([x0, y0, x0 + PW, y0 + h]);
    let y = y0 + 4; T(x0 + 5, y, "Lows in view (mb)", 800, 8.2); y += 10; T(x0 + 5, y, "10 strongest of " + Lw.n + " mem.", 500, 6.4, "#5b5e66"); y += 8;
    if (mv.length) { T(x0 + 5, y, "Mean L", 800, 6.8); mv.slice(0, 3).forEach((v, i) => T(x0 + 33 + i * 22, y - 0.5, String(Math.round(v)), 900, 7.4, "#d7191c")); y += 9; }
    y += 2; if (!rows.length) T(x0 + 5, y, "none in view", 500, 6.8, "#5b5e66");
    rows.forEach(o => { dotAtP(x0 + 8, y + lh / 2 - 0.5, 2.1, o.mb); g.textBaseline = "middle"; T(x0 + 14, y + lh / 2, String(Math.round(o.mb)), 800, 7.2); if (o.num != null) T(x0 + 34, y + lh / 2, "Mem " + o.num, 700, 6.6, "#2b2e35"); g.textBaseline = "top"; y += lh; });
    keyCard(x0, y0 + h + 3, PW, 5 + 8 * 1.3 + 4 * 8 + 4, 2);
  } else {   // desktop / tablet: the viewer's list (Lows, Mean, 10 strongest, 10 weakest) with the dot key under it, right edge
    const PW = 140, x0 = W - PW - 8, y0 = 8, kh = 12 * 9 + 8, mrows = Math.max(1, Math.ceil(mv.length / 2));
    const need = 1.2 + 1.4 + (Lw.hasNum ? 0 : 0.6) + 1.05 + 1.2 * mrows + 0.4 + 2 * (1.05 + 10) + 0.5, lh = Math.max(8.5, Math.min(15, (H - 8 - 8 - 6 - kh - 80) / need)), h = need * lh + 4;
    g.globalAlpha = 0.95; g.fillStyle = "#f6f3ec"; g.strokeStyle = "#c9c4b8"; g.lineWidth = 1; g.fillRect(x0, y0, PW, h); g.strokeRect(x0 + 0.5, y0 + 0.5, PW - 1, h - 1); g.globalAlpha = 1; ui.push([x0, y0, x0 + PW, y0 + h]);
    const xl = x0 + 8, cw = (PW - 16) / 2, f = lh / 15; let y = y0 + 0.3 * lh + 2;
    T(xl, y, "Lows (mb)", 800, 13.6 * f); y += lh * 1.2; T(xl, y, "in view \u00b7 " + Lw.n + " mem.", 500, 10 * f, "#5b5e66"); y += lh * 1.4;
    if (!Lw.hasNum) { T(xl, y - lh * 0.35, "member # n/a (older run)", 500, 7.6 * f, "#8a8d94"); y += lh * 0.6; }
    T(xl, y, "Mean (red L)", 800, 12 * f); y += lh * 1.05;
    if (!mv.length) { T(xl, y, "none", 500, 11 * f, "#5b5e66"); y += lh; }
    mv.forEach((v, i) => { T(xl + (i % 2) * cw, y, String(Math.round(v)), 900, 15 * f, "#d7191c"); if (i % 2 === 1 || i === mv.length - 1) y += lh * 1.2; });
    y += lh * 0.4;
    for (const [hd, rows] of [["10 strongest", strong], ["10 weakest", weak]]) {
      T(xl, y, hd, 800, 12 * f); y += lh * 1.05; if (!rows.length) { T(xl, y, "none", 500, 11 * f, "#5b5e66"); y += lh; }
      for (const o of rows) { dotAtP(xl + 4, y + 0.42 * lh, Math.max(2.4, 3.2 * f), o.mb); g.textBaseline = "middle"; T(xl + 12, y + 0.42 * lh, String(Math.round(o.mb)), 800, 11.7 * f); if (o.num != null) T(xl + 46, y + 0.42 * lh, "Mem " + o.num, 700, 10.6 * f, "#2b2e35"); g.textBaseline = "top"; y += lh; }
      y += lh * 0.5; }
    keyCard(x0 + (PW - 104) / 2, y0 + h + 6, 104, kh, 1);
  }
  // strongest member low in view: ring + "956 mb · Mem 13" (white, dark halo), on the side that is clear of the cards, mean L's and the map edge (viewer.js paintStrongLow)
  if (top && Lw.hasNum && top.num) {
    const rr = Math.max(4.5, 6.2 * PXPT); g.beginPath(); g.arc(top.x, top.y, rr, 0, 2 * Math.PI); g.lineWidth = Math.max(1.2, 1.6 * PXPT); g.strokeStyle = "#ffffff"; g.stroke(); g.lineWidth = Math.max(0.7, 0.9 * PXPT); g.strokeStyle = "#0b0d12"; g.stroke();
    const s = Math.round(top.mb) + " mb \u00b7 Mem " + top.num, fs = Math.max(6.4, 10.5 * PXPT); g.font = "800 " + fs + "px Montserrat"; const tw = g.measureText(s).width, gap = rr + 3, hh = fs * 0.75;
    const obst = ui.concat(mboxes || []), ov2 = (a, b) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1])), cands = [];
    for (const k of [1, 1.9, 2.8]) for (const [sx, dy] of [[1, -1], [-1, -1], [1, 1], [-1, 1], [1, 0], [-1, 0]]) cands.push([sx > 0 ? top.x + gap * k : top.x - gap * k - tw, top.y + dy * fs * 0.9 * k]);
    let best = null;
    for (const [xa, yc] of cands) { const R = [xa - 2, yc - hh - 2, xa + tw + 2, yc + hh + 2], out = R[0] < 3 || R[2] > W - 3 || R[1] < 3 || R[3] > H - 3, cost = (out ? 1e9 : 0) + obst.reduce((a, o) => a + ov2(R, o), 0);
      if (!best || cost < best[2]) best = [xa, yc, cost]; if (cost === 0) break; }
    g.textBaseline = "middle"; g.lineWidth = Math.max(1.8, 2.6 * PXPT); g.strokeStyle = "#0b0d12"; g.strokeText(s, best[0], best[1]); g.fillStyle = "#ffffff"; g.fillText(s, best[0], best[1]);
    window.__memLab = { s, cost: best[2] };
  }
  g.restore(); LOWUI = ui;
}
function drawOverlays() {
  const c = map.getContainer(), W = c.clientWidth, H = c.clientHeight, dpr = frameDpr();
  if (ov.width !== Math.round(W * dpr) || ov.height !== Math.round(H * dpr)) { ov.width = Math.round(W * dpr); ov.height = Math.round(H * dpr); }
  const g = ov.getContext("2d"); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, ov.width, ov.height); g.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (!GL.ready || !CUR.P) { LOWUI = []; window.__ovInfo = { barbs: 0, hl: 0 }; return; }
  let lowVis = null; LOWUI = [];
  let nb = 0, nh = 0; const zz = map.getZoom();
  const B = OVL.barbs;
  if (B) {   // regular grid in world pixels at a half-zoom step: barbs pan with the map, and keep the canvas map's on-screen spacing within 1.4x while zooming
    const arrows = !!B.B.arrows, sz = arrows ? 1 : 0.66, spPt = B.gust ? 1162 / (18 * 1.35) * 0.72 : 1162 / (Math.round(18 * 1.35) - 1) * 0.72;
    const Lp = B.B.length * sz * 3.21 * PXPT, lw = Math.max(0.7, B.B.lw * PXPT), zq = Math.floor(zz * 2) / 2, world = 512 * Math.pow(2, zz), step = spPt * PXPT * Math.pow(2, zz - zq);
    const tl = map.unproject([0, 0]), m0 = mc(tl.lng, tl.lat), x0 = m0.x * world, y0 = m0.y * world;
    const items = [];
    for (let gy = Math.ceil(y0 / step) * step; gy < y0 + H + step; gy += step) for (let gx = Math.ceil(x0 / step) * step; gx < x0 + W + step; gx += step) {
      const X = gx - x0, Y = gy - y0; if (X < 4 || Y < 4 || X > W - 4 || Y > H - 4) continue;
      const ll = map.unproject([X, Y]), q = uvAt(B.src, ll.lat, ((ll.lng + 180) % 360 + 360) % 360 - 180); if (!q) continue; items.push([X, Y, q[0], q[1], Math.hypot(q[0], q[1])]); }
    g.save(); g.lineJoin = "round"; g.lineCap = "round";
    if (B.gust) { const halo = Math.max(1.1, lw * 0.9); g.strokeStyle = g.fillStyle = "rgba(255,255,255,0.85)"; g.lineWidth = lw + halo;
      for (const [X, Y, u, v, sp] of items) barbGlyph(g, X, Y, u, v, sp, Lp); }
    g.strokeStyle = g.fillStyle = B.B.color || "#16181d"; g.lineWidth = B.gust ? lw : B.B.lw * PXPT; g.lineJoin = "miter"; g.lineCap = "butt";
    for (const [X, Y, u, v, sp] of items) { if (arrows) { if (sp >= (B.B.min || 0)) arrowGlyph(g, X, Y, u / sp, v / sp, B.B.fixed ? Lp * 0.9 : Lp * (0.55 + 0.75 * Math.min(1, sp / (B.B.ref || sp)))); } else barbGlyph(g, X, Y, u, v, sp, Lp); }
    g.restore(); nb = items.length;
  }
  if (OVL.lows && CUR.G) lowVis = drawLowDots(g, W, H, zz);
  const meanDrawn = [], meanBoxes = [];
  if ((OVL.hl || OVL.lows) && CUR.G) {   // viewer.js paintHL: H blue / L red, isobar-label font (700 10 pt Montserrat, 3.2 pt white halo), number under the letter; stronger centre wins an overlap
    const pts = OVL.lows ? lowMeansFor(zz) : hlFor(zz), f = 10 * PXPT, boxes = meanBoxes, mg = 16 * PXPT;
    const ord = pts.flatMap(q => { const out = []; for (const dl of [0, -360, 360]) { const p = map.project([q[0] + dl, q[1]]); if (p.x > -W && p.x < 2 * W) out.push([p.x, p.y, q[2], q[3]]); } return out; })   // 12-11 AM: wrapped world copies.filter(q => q[0] > mg && q[1] > mg && q[0] < W - mg && q[1] < H - mg)
      .sort((a, b) => Math.abs(b[2] - 1013) - Math.abs(a[2] - 1013));
    g.save(); g.font = `700 ${f}px Montserrat`; g.lineJoin = "round"; g.textAlign = "center";
    for (const [X, Y, v, hi] of ord) {
      const n = String(Math.round(v)), w = Math.max(g.measureText(n).width, g.measureText("H").width) + 4 * PXPT, bx = [X - w / 2, Y - 7.5 * PXPT, X + w / 2, Y + 18.5 * PXPT];
      if (boxes.some(o => bx[0] < o[2] && bx[2] > o[0] && bx[1] < o[3] && bx[3] > o[1])) continue; boxes.push(bx);
      const col = hi ? "#1747c9" : "#d7191c"; g.strokeStyle = "#ffffff"; g.lineWidth = 3.2 * PXPT; g.fillStyle = col;
      g.textBaseline = "middle"; g.strokeText(hi ? "H" : "L", X, Y); g.fillText(hi ? "H" : "L", X, Y);
      g.textBaseline = "top"; g.strokeText(n, X, Y + 6.5 * PXPT); g.fillText(n, X, Y + 6.5 * PXPT); nh++; if (X >= 0 && X <= W && Y >= 0 && Y <= H) meanDrawn.push([X, Y, v]);   // the list counts only mean lows on screen
    }
    g.restore();
  }
  if (lowVis) drawLowPanel(g, W, H, lowVis, meanDrawn, meanBoxes);
  window.__ovInfo = { barbs: nb, hl: nh, pxpt: +PXPT.toFixed(3), lows: lowVis ? lowVis.length : 0, core: OVL.lows ? OVL.lows.core.length : 0 };
}
map.on("movestart", markInteract); map.on("move", markInteract);
map.on("render", drawOverlays);
let dragSidePending = false;
window.__zoomSet = z => apply(z);
window.__zoomDrag = z => {
  if (!z || !mapLoaded || !GL.ready || !CUR.z || !syncAPI()) return;
  // Keep one intermediate hour moving forward; start another only if the current work is already on screen or ready.
  if (latestApply && bkey(latestApply) === bkey(z)) return;
  if (dragSidePending) return;
  const p = apply(z);
  dragSidePending = true;
  Promise.resolve(p).finally(() => { dragSidePending = false; });
};

function header(z) {
  const md = CUR.md || API.model(z.run), c = z.run.split("/")[1] || "";
  $("mdl").textContent = md.site || md.m.toUpperCase();
  $("runl").textContent = `${c.slice(8, 10)}Z run` + (/member/i.test(md.name + (md.site || "")) || /^(aensm|epsm)$/.test(md.m) ? ` · member ${z.mem}` : "") + (CUR.G1 ? " · RRFS NA beyond" : "");
  $("valid").textContent = `${z.vtitle}  ·  F+${z.f}`;
  const tKey = z.title + "|" + innerWidth;
  if (header._tKey !== tKey) {
    header._tKey = tKey;
    const h = $("title"), room = innerWidth - (frame === "916" ? 60 : frame === "169" ? 120 : 60);
    h.textContent = z.title; h.style.fontSize = ""; h.style.whiteSpace = "nowrap";   // 12-09: one line, like the other Studio frames' titles
    const w = h.scrollWidth, fs = parseFloat(getComputedStyle(h).fontSize); if (w > room && fs) h.style.fontSize = Math.max(fs * 0.55, Math.floor(fs * room / w)) + "px";
    try { readUI(); } catch (e) {}
  }
  const cr = API.credit(z.pid, CUR.P || {}); $("cred").textContent = [...cr, "Map: OpenFreeMap, © OpenMapTiles, © OpenStreetMap contributors"].join("  ");
}
function tickTxt(v) { return Math.abs(v) >= 10 || Number.isInteger(v) ? String(Math.round(v)) : String(+v.toFixed(2)); }
function drawLegend(P, pid) {   // 12-09: same color widths (P.kw) and tick numbers (P.ticks, keyTickText) as the regular map's key (drawViewerKey)
  const c = $("lc").getContext("2d"), C = (P.colors || []), L = P.levels || [], W = 600, n = Math.max(1, L.length - 1); $("lt").textContent = P.key || P.title || pid; c.clearRect(0, 0, W, 24);
  const KW = Array.isArray(P.kw) && P.kw.length === n ? P.kw : null, CW = [0]; for (let i = 0; i < n; i++) CW.push(CW[i] + (KW ? KW[i] : 1));
  const X = v => { let i = 0; while (i < n - 1 && v > L[i + 1]) i++; const fr = Math.min(1, Math.max(0, (v - L[i]) / ((L[i + 1] - L[i]) || 1))); return (CW[i] + fr * (CW[i + 1] - CW[i])) / CW[n]; };
  if (L.length > 1) for (let i = 0; i < C.length && i < n; i++) { c.fillStyle = C[i]; c.fillRect(Math.floor(X(L[i]) * W), 0, Math.ceil((X(L[i + 1]) - X(L[i])) * W) + 1, 24); }
  else C.forEach((col, k) => { c.fillStyle = col; c.fillRect(Math.floor(k / C.length * W), 0, Math.ceil(W / C.length) + 1, 24); });
  document.body.classList.toggle("kprt", P.fill === "prt");   // the 4 precip-type names need a wider key
  const lb = $("lb"); lb.innerHTML = ""; if (L.length < 2) return;
  const has = Array.isArray(P.ticks) && P.ticks.length, T = has ? P.ticks.filter(t => t >= L[0] - 1e-9 && t <= L[n] + 1e-9) : L.filter((_, k) => k % Math.max(1, Math.round(L.length / 8)) === 0);
  const lw = $("lb").clientWidth || 300, fsz = parseFloat(getComputedStyle($("lb")).fontSize) || 11;
  const sp = []; for (const t of T) { const e = document.createElement("span"); e.style.left = (X(t) * 100) + "%"; e.textContent = has ? API.tickText(t, P) : tickTxt(t); lb.appendChild(e); sp.push([X(t) * lw, e]); }
  let lastR = -1e9; for (const [x, e] of sp) { const tw = e.offsetWidth || e.textContent.length * fsz * 0.6;   // real text widths; labels never touch (gap 0.3 em)
    if (x - tw / 2 < lastR + fsz * 0.3) { e.remove(); continue; } lastR = x + tw / 2; }
}
addEventListener("keydown", e => { if (e.key === "Escape") { try { if (parent !== window && parent.__studioExit) parent.dispatchEvent(new parent.KeyboardEvent("keydown", { key: "Escape" })); } catch (err) { /* not in Studio */ } return; }   // 12-10 PM: Esc inside a Zoomable Studio frame goes to the Studio page (cancel a pin / panel, else leave Studio)
  if (e.key === "ArrowRight" || e.key === "ArrowLeft" || e.key === " ") { e.preventDefault(); try { API.key(e.key, e.repeat); } catch (err) { /* page gone */ } } });
addEventListener("keyup", e => { if (e.key === "ArrowRight" || e.key === "ArrowLeft") { try { API.keyUp && API.keyUp(e.key); } catch (err) { /* page gone */ } } });
addEventListener("blur", () => { try { API.keyUp && API.keyUp(); } catch (err) { /* page gone */ } });
// hover readout
window.__prxRefresh = () => { const e = window.__lastMM; if (e && $("tip").style.display === "block") map.fire("mousemove", e); };   // the readout follows an hour change / the late-arriving hourly rates
map.on("mousemove", e => {
  window.__lastMM = e; const tip = $("tip"); if (!CUR.P || !CUR.G) { tip.style.display = "none"; return; }
  const lng = ((e.lngLat.lng + 180) % 360 + 360) % 360 - 180, lat = e.lngLat.lat; let v = GL.cat ? sampleCat(CUR.G, CUR.F, lat, lng, GL.cm0) : sampleAt(CUR.G, CUR.F, lat, lng, false);
  let srcG = CUR.G, srcD = CUR.D;
  if (!(v === v) && CUR.G1) { v = GL.cat ? sampleCat(CUR.G1, CUR.F1, lat, lng, GL.cm1) : sampleAt(CUR.G1, CUR.F1, lat, lng, false); srcG = CUR.G1; srcD = CUR.D1; }
  if (!(v === v) || (WAVE.test(CUR.pid) && v < 0)) { tip.style.display = "none"; return; }
  let s;
  if (GL.cat || CUR.pid === "ptype") {   // 12-09: precip type hover shows type and rate, same wording as the regular maps
    const c = Math.round(v), t = ["Rain", "Snow", "Sleet / mix", "Freezing rain"][c >> 4], b = c & 15;
    s = c < 1 || !t || !b ? "No precip" : `${t} \u00b7 ${["", "< 0.01", "0.01-0.02", "0.02-0.05", "0.05-0.1", "0.1-0.2", "0.2-0.4", "0.4+", "0.4+"][b] || ""} in/h`;
    { const rt = parent.__ptRateText && parent.__ptRateText(srcD, v, arr => sampleAt(srcG, arr, lat, lng, false)); if (rt) s = rt; }   // 12-10 PM: hourly rate of the type under the pointer ("Snow 0.8 in/hr"), model fields (viewer.js ptRates)
  } else {
    s = (CUR.P.min_show != null && v < CUR.P.min_show) ? (CUR.pid === "refc" ? "No echo" : API.fmt(CUR.P, Math.max(0, v)) + API.units(CUR.pid)) : API.fmt(CUR.P, v) + API.units(CUR.pid);
    if (CUR.pid === "eswh" && v < 0.5) s = "no 10 s+ swell";
    else if (CUR.pid === "eswp" && v < 2.5) s = "no distinct swell";
  }
  if (srcD && srcD.iso && CUR.P.isobars && CUR.pid !== "eswp") {
    const m = sampleAt(srcG, srcD.iso, lat, lng, false), mb = !CUR.P.isobars.field || CUR.P.isobars.field === "mslp";
    if (isFinite(m)) s += mb ? ` \u00b7 ${m.toFixed(CUR.pid === "aifswind" ? 1 : 0)} mb` : ` \u00b7 ${Math.round(m)} ${CUR.P.isobars.unit || "dam"}`;
  }
  // 12-10 (Benjamin: the readout sat under the pointer in the vertical Studio frame): same place as the other maps' readout (viewer.js readout): 14 px right of and 30 px above the pointer,
  // measured on the SCREEN. The frame is a scaled-down iframe in Studio, so the offset and the readout's size are divided by that scale; near an edge it flips left / below and stays inside the frame.
  tip.textContent = s;
  const fe = window.frameElement, sc = fe && fe.offsetWidth ? (fe.getBoundingClientRect().width / fe.offsetWidth) || 1 : 1, k = 1 / sc;
  tip.style.display = "block"; tip.style.transformOrigin = "0 0"; tip.style.transform = k > 1.001 || k < 0.999 ? `scale(${k})` : "none";
  let tx = e.point.x + 14 * k, ty = e.point.y - 30 * k; tip.style.left = tx + "px"; tip.style.top = ty + "px";
  { const r = tip.getBoundingClientRect(), o = map.getContainer().getBoundingClientRect();
    if (r.right > o.right - 4) tx = e.point.x - 14 * k - r.width;
    if (r.top < o.top + 4) ty = e.point.y + 18 * k;
    if (r.bottom > o.bottom - 4) ty = e.point.y - 18 * k - r.height;
    tx = Math.max(4, Math.min(tx, o.width - 4 - r.width)); ty = Math.max(4, Math.min(ty, o.height - 4 - r.height));
    tip.style.left = tx + "px"; tip.style.top = ty + "px"; }
});
map.on("mouseout", () => { $("tip").style.display = "none"; });

// ---- Town labels (pilot layout, unchanged: zoom-stable sides, big cities only at continental zoom)
// 12-27 instant-load perf: attach weather layer & paint first frame immediately on style.load while town layout finishes in parallel
let townsReady = false, TWN = [], TL = [], TLP = [], APTS = [], PK = {}, UPT = PXPT, PASSLOW = new Map(), RT = { done: false }, ANCH = {}, ZPASS = Math.min(ZTOWN, ZFULL);
const POI_NAMED = /^(Snoqualmie|Stevens|White|Chinook|Blewett|Wash\/Rainy|Loup Loup|Sherman) Pass$/;
const ORDER = ["r", "l", "a", "b", "ar", "al", "br", "bl"];
let TFS = 12.5 * TXT * PH, TH = Math.round(TFS * 1.18), tOv = document.getElementById("towns"), PSL = 1, THP = TH, SMK = 0.88;
const mctx = document.createElement("canvas").getContext("2d");
const tw = (txt, wt) => { mctx.font = `${wt} ${TFS}px Montserrat, system-ui, sans-serif`; return mctx.measureText(txt).width; };
const codeOfLow = (o, z) => (o.lowCode && z < 4.6 - 1e-6) ? o.lowCode : o.code;
const passLowCode = (t, z) => { const L = PASSLOW.get(t); if (!L) return null; for (const [z0, c] of L) if (z >= z0 - 1e-6) return c; return null; };
let buildTLP = () => [];
const onMapLoad = async () => { if (onMapLoad.done) return; onMapLoad.done = true;
  map.addLayer(layer, firstAbove);
  map.addLayer({ id: "shore", type: "line", source: "openmaptiles", "source-layer": "water", paint: { "line-color": "#1f2329", "line-width": ["interpolate", ["linear"], ["zoom"], 5, 0.6, 10, 1.4], "line-opacity": 0.85 } }, firstAbove);
  try { map.moveLayer("shore", style.layers.find(L => /^(highway|tunnel|boundary)/.test(L.id)).id); } catch (e) {}
  map.addSource("iso", { type: "geojson", data: { type: "FeatureCollection", features: [] }, tolerance: 0.3 });
  map.addLayer({ id: "iso-halo", type: "line", source: "iso", layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-color": "#ffffff", "line-width": 3 } });
  map.addLayer({ id: "iso-line", type: "line", source: "iso", layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-color": "#15171c", "line-width": 1 } });
  map.addLayer({ id: "iso-lab", type: "symbol", source: "iso", layout: { "symbol-placement": "line", "symbol-spacing": 600 * 0.72 * PXPT, "text-field": ["get", "lab"], "text-font": ["Noto Sans Bold"],
    "text-size": 10 * PXPT, "text-keep-upright": true, "text-max-angle": 30, "text-padding": 6 }, paint: { "text-color": "#15171c", "text-halo-color": "#ffffff", "text-halo-width": 1.6 * TXT } });
  mapLoaded = true;
  const go = () => { const a = syncAPI(), z = pend || (a && a.state()); if (z) { pend = null; CUR.key = ""; apply(z); } else apiReadyP.then(() => { const z2 = pend || API.state(); pend = null; CUR.key = ""; apply(z2); }); };
  if (layer.gl) go(); else layer._pending = go;
  window.__zoomReady = true;
  if (typeof window.__startRoads === "function") startRoadsOnce = window.__startRoads;
};
if (mapIsLoaded || map.isStyleLoaded()) onMapLoad();
else { map.once("style.load", onMapLoad); map.once("load", onMapLoad); const kick = setInterval(() => { if (onMapLoad.done) clearInterval(kick); else if (mapIsLoaded || map.isStyleLoaded()) onMapLoad(); }, 400); }

// 12-29: on every model and on phones, start preparing the opening hour's lines now instead of waiting for the map to load.
apiReadyP.then(a => { try { const z0 = a.state(), P0 = z0 && a.prod(z0.run, z0.pid); if (P0 && P0.isobars && z0.pid !== "eswp" && !mapLoaded) bundleFor(z0, true).catch(() => {}); } catch (e) { /* normal load prepares it */ } });
// Prepare the next hours in workers as soon as the opening hour is ready, while the basemap and labels finish.
if (!frame && !matchMedia("(pointer: coarse)").matches) {
  apiReadyP.then(async a => {
    try {
      const z0 = a.state(), md0 = z0 && a.model(z0.run);
      if (!md0 || !a.work || !a.work.enabled() || !(md0.gnx * md0.gny > 400000)) return;
      await bundleFor(z0, true);
      const now = a.state();
      if (!now || now.run !== z0.run || now.pid !== z0.pid) return;
      const fs0 = a.steps(now.run), i0 = fs0.indexOf(now.f);
      for (let d = 1; d <= 3 && i0 >= 0 && i0 + d < fs0.length; d++) bundleFor(Object.assign({}, now, { f: fs0[i0 + d] }), false).catch(() => {});
    } catch (e) { /* the normal map load will prepare the hours */ }
  });
}
const townsInitP = (async () => {
const [TWNJ, POISJ, MOREJ, USPJ] = await townsDataP;
TWN = TWNJ.towns;
// 12-10 (Benjamin: Vancouver, Kennewick, Richland, Pasco, Bremerton, Centralia must show at the WA view): the Tri-Cities label is replaced by its three towns (each on its own side of the
// dot so they do not overlap), Bremerton and Centralia (Chehalis moves below it) are reference towns, and any town of 100,000+ is a main town (it also shows at the regional view when it has room, biggest first).
for (const t of TWN) {
  if (t.n === "Kennewick") Object.assign(t, { req: true, fz: 0, side: "b" });
  else if (t.n === "Pasco") Object.assign(t, { req: true, fz: 0, side: "r" });
  else if (t.n === "Richland") Object.assign(t, { req: true, fz: 0, side: "l" });
  else if (t.n === "Bremerton") Object.assign(t, { req: true, fz: 0, side: "l" });
  else if (t.n === "Centralia") Object.assign(t, { req: true, fz: 0, side: "a" });
  else if (t.n === "Chehalis") t.side = "b";
  else if (t.pop >= 100000 && t.fz <= 6.6) { t.fz = 0; t.main = true; }   // 12-16: also the 100,000+ towns that were already fz 0 (Tacoma, Everett, Olympia, Surrey, Victoria, Vancouver WA ...), which the old "fz > 0" test skipped
}
TWN.splice(TWN.findIndex(t => t.n === "Tri-Cities"), 1);
// 12-09 11:15 AM (Benjamin): mountain passes (the regular WA maps' 12 italic plum passes) and major peaks (the alert maps' WA_PEAKS), placed AFTER
// the towns in the same zoom-stable layout, so town placement is unchanged and these follow the same no-flicker rules.
const POIS = POISJ.places;
POIS.forEach(q => { if (q.kind === "pass" && !/\bpass$/i.test(q.n)) q.n += " Pass"; });   // 12-09 PM (Benjamin): pass names end in "Pass" (Snoqualmie Pass, Stevens Pass ...), never doubled
POIS.forEach(q => TWN.push(Object.assign({ poi: q.kind }, q)));
// 12-09 2 PM (Benjamin): more place names as you zoom in: smaller towns / suburbs (GeoNames, Washington) and Seattle-area neighbourhoods, in zoom tiers (fz). Laid out AFTER every town / pass / peak,
// so the base towns and their placement are exactly as before; same zoom-stable no-flicker rule. data/places_more.json by tools/fast/build_zoom_places.py (never Stimson Crossing / Shaker Church).
const MORE = (MOREJ && MOREJ.places) || [];
MORE.forEach(q => TWN.push(q.kind === "mj" ? Object.assign({ side: "r" }, q) : Object.assign({ sm: 1 }, q)));
// 12-10 (Benjamin: "city names ... everywhere meaning all of the states"): US towns of 10,000+ outside the Pacific NW set (GeoNames, data/places_us.json, tools/fast/zoom_us_build/places_us_build.py): big cities (150k+) at normal size
// from zoom 4.6 / 5.2, the rest in the smaller extra tier from 5.8 / 6.3 / 6.9 / 7.5; 1M+ cities are continental-view cities. Laid out AFTER everything else, so the Pacific NW placement is unchanged.
const USP = (USPJ && USPJ.places) || [];
USP.forEach(q => { if (q.fz) q.fz += AREAADJ; });
USP.forEach(q => TWN.push(q.kind === "mj" ? Object.assign({ side: "r", us: 1 }, q) : q.fz <= 5.4 ? Object.assign({ us: 1 }, q) : Object.assign({ sm: 1, us: 1 }, q)));   // "mj" = big cities for the continental view (a town like the others)
// 12-09 PM (Benjamin): zoomed out wider than the state, only major cities (and no passes / peaks); the smaller towns come in as he zooms in to the state and beyond
const MAJOR = t => !t.poi && !t.sm && (t.fz === 0 && (/^(Seattle|Portland|Spokane|Boise|Calgary|Salt Lake City|Yakima|Tri-Cities)$/.test(t.n) || t.main || t.n === "Kennewick" || t.n === "Bremerton" || (t.n === "Vancouver" && t.pop > 1e6) || t.kind === "mj"));
// 12-12 (Benjamin, zoomed far out: peak and pass names "pile on top of each other"): peaks and the main passes only from about state zoom (ZTOWN + 0.4),
// the smaller passes from regional zoom (ZTOWN + 1.3), and they are never forced onto the map over other labels (collision decides, like the towns)
const POI_MAJOR = /^(Snoqualmie|Stevens|White|Chinook|Blewett) Pass$/;
// 12-16 (Benjamin): the named passes show from the state view (ZTOWN, where the WA towns come in and Kelowna / Pendleton / Salem are on screen), not ZTOWN + 0.4 / + 1.3
// 12-17 (Benjamin, phone: "On the phone I need to zoom it this far for a pass to show up"): on a phone the whole-state opening view is at a much
// lower zoom number than ZTOWN (portrait about 4.8, landscape about 4.4, vs ZTOWN 7.9 / 7.5), so the named passes start at the whole-state view
// itself: min(ZTOWN, ZFULL). Desktop / Studio unchanged (there ZFULL >= ZTOWN, so ZPASS = ZTOWN).
ZPASS = Math.min(ZTOWN, ZFULL);
for (const t of TWN) if (t.poi === "pass" || t.poi === "peak") t.pz = POI_NAMED.test(t.n) ? ZPASS : t.poi === "peak" || POI_MAJOR.test(t.n) ? ZTOWN + 0.4 : ZTOWN + 1.3;
for (const t of TWN) { if (t.poi === "pass" || t.poi === "peak") t.fz = t.pz; else if (!t.poi && !t.sm && !t.us && !MAJOR(t)) t.fz = Math.max(t.fz || 0, ZTOWN); }
TL = TWN.map((t, id) => Object.assign(t, { id, m: mc(t.lon, t.lat) }));   // every town; one with no value in the current model shows no label
try { await Promise.race([Promise.all([document.fonts.load("600 12px Montserrat"), document.fonts.load("800 12px Montserrat")]), sleep(2500)]); } catch (e) {}   // 12-10: never wait on the font network forever
TFS = 12.5 * TXT * PH; TH = Math.round(TFS * 1.18); tOv = document.getElementById("towns");
// 12-17 (Benjamin, phone): a phone held sideways is wider than 700 px, so it draws desktop-size labels on a map strip only ~195 px tall, and the 8 named
// passes cannot all fit there clear of the towns. There the pass labels only (towns unchanged) use the phone label size, like phone portrait.
PSL = !frame && PH === 1 && matchMedia("(pointer: coarse)").matches && Math.min(screen.width, screen.height) < 500 && screen.width > screen.height ? 0.62 : 1;
THP = PSL < 1 ? Math.round(TH * PSL) : TH;
tOv.style.setProperty("--tfs", TFS + "px"); tOv.style.setProperty("--th", TH + "px");
// 12-09 1:40 PM (Benjamin): passes / peaks = the regular maps' plum triangle (marker 4.6 pt, white edge 0.9 pt, in the same pt scale as the town name 9.5 pt = TFS)
// drawn ON TOP of the name's outline; beaches / state parks = a smaller, names-only style shown from zoom 8.4. All of them go through the town layout (no-flicker).
PK = { pass: { k: 0.842, wt: 600, num: true, tri: true }, peak: { k: 0.842, wt: 700, num: false, tri: true }, beach: { k: 0.78, wt: 600, num: false, tri: false }, park: { k: 0.78, wt: 600, num: false, tri: false } };
UPT = PXPT;   // one regular-map point in px at this frame's scale (9:16 2.295, 16:9 1.751, main = stage height / 1050 * 100 / 72)
tOv.style.setProperty("--upt", UPT + "px");
SMK = 0.88;   // the extra tiers' labels are a bit smaller than a town name
for (const t of TL) { t.o = (t.sm ? 5 : 6) * PH; t.hb = (t.sm ? 3.6 : 4.5) * PH; const pk = t.poi && PK[t.poi]; if (pk) { if (pk.tri) { const tri = 4.6 * UPT; t.o = Math.round((tri / 2 + 0.45 * UPT + 3) * 10) / 10; t.hb = tri / 2 + 0.9; } else { t.o = 6 * PH; t.hb = 3.6 * PH; } } }
ANCH = { r: (w, o = 6) => [o, -TH / 2], l: (w, o = 6) => [-o - w, -TH / 2], a: (w, o = 6) => [-w / 2, -(o - 1) - TH], b: (w, o = 6) => [-w / 2, o - 1], ar: (w, o = 6) => [o - 2, -3 - TH], al: (w, o = 6) => [-(o - 2) - w, -3 - TH], br: (w, o = 6) => [o - 2, 3], bl: (w, o = 6) => [-(o - 2) - w, 3], a2: (w, o = 6) => [-w / 2, -(o - 1) - 2 * TH - 2], b2: (w, o = 6) => [-w / 2, o - 1 + TH + 2], a2r: (w, o = 6) => [o - 2, -3 - 2 * TH - 2], a2l: (w, o = 6) => [-(o - 2) - w, -3 - 2 * TH - 2], b2r: (w, o = 6) => [o - 2, 3 + TH + 2], b2l: (w, o = 6) => [-(o - 2) - w, 3 + TH + 2] };
// ORDER hoisted
function layoutTowns() {
  const nw = tw("888", 800) * 0.85 + 4;
  for (const t of TL) { const pk = t.poi && PK[t.poi]; t.w = pk ? Math.ceil((tw(t.n, pk.wt) * pk.k + 4 + (pk.num ? nw * pk.k : 0)) * (t.poi === "pass" && POI_NAMED.test(t.n) ? PSL : 1)) : t.sm ? Math.ceil((tw(t.n, 600) + 4 + nw) * (t.k || SMK)) : Math.ceil(tw(t.n, 600) + 4 + nw); t.code = null; t.minZ = Infinity; }
  const SC = z => 512 * Math.pow(2, z), PAD = PH < 1 ? 4.5 : 2.5, steps = [0, 0.5, 1];
  const boxAt = (t, code, sc) => { const [dx, dy] = ANCH[code](t.w, t.o); const x = t.m.x * sc, y = t.m.y * sc; return [x + dx - PAD, y + dy - PAD, x + dx + t.w + PAD, y + dy + TH + PAD]; };
  const dotAt = (t, sc) => { const x = t.m.x * sc, y = t.m.y * sc, d = t.hb; return [x - d, y - d, x + d, y + d]; };
  const hit = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
  let placed = [], forced = false; const zForce = map.getZoom();
  const byPop = (a, b) => (b.pop || 0) - (a.pop || 0);   // 12-16 (Benjamin): labels placed biggest population first, so the bigger town wins any collision
  // 12-16 (Benjamin: passes on Zoomable at the state view): the named passes are laid out right after the 100,000+ towns and before the smaller towns,
  // so at the state view a pass is not crowded out by small towns; smaller towns / other passes / peaks follow as before.
  // 12-19: threshold 98,000 keeps Yakima (99,287) and Bellingham (99,662) ahead of pass placement so White/Chinook Pass cannot block Yakima until z=6.4
  const TL1 = TL.filter(t => !t.sm && !t.poi).sort(byPop), TLB = TL1.filter(t => (t.pop || 0) >= 98000), TLS = TL1.filter(t => !((t.pop || 0) >= 98000));
  const TPN = TL.filter(t => t.poi === "pass" && POI_NAMED.test(t.n)), TLP_ = TL.filter(t => t.poi && !TPN.includes(t)), TL2 = TL.filter(t => t.sm).sort(byPop), forcedBy = new Map();   // 3 passes: towns (as before the passes / peaks existed), then passes / peaks / beaches / parks, then the extra tiers
  // Reuse each zoom level's collision index across town groups, adding only towns placed since its last use.
  const layoutIndexes = new Map();
  for (const cur of [TLB, TPN, TLS, TLP_, TL2]) for (let z = 4.6; z <= 12.51; z += 0.1) {   // unchanged from the town-number version: same placement at the Pacific NW views
    // spatial hash of everything placed so far, at this zoom and at two higher ones (a label must stay clear while zooming in)
    let index = layoutIndexes.get(z);
    if (!index) {
      const H0 = steps.map(k => { const sc = SC(z + k), g = new Map(), add = (b, o) => { for (let gx = Math.floor(b[0] / 128); gx <= Math.floor(b[2] / 128); gx++) for (let gy = Math.floor(b[1] / 128); gy <= Math.floor(b[3] / 128); gy++) { const key = gx * 100003 + gy; (g.get(key) || g.set(key, []).get(key)).push(b); } };
      return { sc, g, add }; });
      index = { H: H0, n: 0 }; layoutIndexes.set(z, index);
    }
    const H = index.H;
    for (; index.n < placed.length; index.n++) {
      const t = placed[index.n];
      for (const h of H) { h.add(boxAt(t, t.code, h.sc)); h.add(dotAt(t, h.sc)); }
    }
    const near = (h, b) => { for (let gx = Math.floor(b[0] / 128); gx <= Math.floor(b[2] / 128); gx++) for (let gy = Math.floor(b[1] / 128); gy <= Math.floor(b[3] / 128); gy++) { const l = h.g.get(gx * 100003 + gy); if (l) for (const o of l) if (hit(b, o)) return true; } return false; };
    const zF = cur === TLP_ || cur === TPN ? ZTOWN : zForce, forceNow = cur !== TL2 && !forcedBy.get(cur) && z >= zF - 0.09 - 1e-6; if (forceNow) forcedBy.set(cur, true);
    for (const t of cur) {
      if (t.code || t.fz > z + 1e-6) continue;
      const pref = t.side && ORDER.includes(t.side) ? t.side : "r", order = [pref, ...ORDER.filter(c => c !== pref)];
      for (const c of order) {
        if (H.every(h => !near(h, boxAt(t, c, h.sc)) && !near(h, dotAt(t, h.sc)))) {
          // the new label must also clear itself against the dots of towns placed in this same sweep (they are already in `placed` only next step)
          t.code = c; t.minZ = z; placed.push(t); for (const h of H) { h.add(boxAt(t, c, h.sc)); h.add(dotAt(t, h.sc)); } index.n = placed.length; break;
        }
      }
      // 12-18 (Benjamin t4205u "glitch in how many towns are showing up in zoomable at this range"): a reference town is never forced onto the map
      // over other labels any more. 42 towns carry req, and zForce is the zoom the layout runs at, so a reload / new tab on a saved camera a little
      // zoomed out from the opening view forced all of them on at that zoom (Surrey on Abbotsford, Port Townsend on Stevens Pass, Shelton on
      // Bremerton, Snoqualmie Pass on Seattle / Wenatchee, Tri-Cities pileup). Collision decides for every town; a town with no clear side waits for more zoom.
      if (false && !t.code && forceNow && t.req && t.poi !== "pass" && t.poi !== "peak") {   // disabled 12-18: see above
        let best = null;
        for (const c of order) { const h = H[0], b = boxAt(t, c, h.sc); let n = 0; const seen = new Set(); for (let gx = Math.floor(b[0] / 128); gx <= Math.floor(b[2] / 128); gx++) for (let gy = Math.floor(b[1] / 128); gy <= Math.floor(b[3] / 128); gy++) { const l = h.g.get(gx * 100003 + gy); if (l) for (const o of l) if (!seen.has(o) && hit(b, o)) { seen.add(o); n++; } } if (!best || n < best.n) best = { c, n }; }
        t.code = best.c; t.minZ = Math.min(z, zForce); t.forced = true; placed.push(t); for (const h of H) { h.add(boxAt(t, t.code, h.sc)); h.add(dotAt(t, h.sc)); }
      }
    }
  }
  layoutIndexes.clear();
  window.__townLayout = TL.filter(t => t.code).length;
  // Zoomed out below 4.6 (North America view): a placed town keeps its side if it is clear there; otherwise it may take another side of its dot,
  // so the big towns (tried first) survive the continental view and lesser towns drop out. Sides are decided once, so nothing blinks while zooming.
  // 12-08 PM (North America labels collided: Seattle / Tacoma run together, Portland on its neighbours, Salt Lake City on "United States"):
  // below the Pacific NW zooms only a short list of big cities may show, in this priority order; each needs clear room (a wider gap than at
  // regional zoom, so names never touch) and must sit on or just past the HRRR weather block (its number is the block's value, and outside it the
  // basemap's country / state names live). A city that has no clear side is dropped for that zoom (it is never moved off its dot).
  // Lesser towns wait for zoom 4 or more. Decided once from zoom only, so nothing blinks while panning.
  const ZLO = Math.min(1.5, NA_MINZ), ZMAJ = 4.0, GAP = 7;
  const MAJL = ["Seattle", "Portland", "Vancouver", "Spokane", "Boise", "Calgary", "Salt Lake City", "San Francisco", "Los Angeles", "San Diego", "Sacramento", "Las Vegas", "Phoenix", "Denver", "Albuquerque", "Edmonton", "Winnipeg", "Victoria", "Tacoma", "Eugene", "Kelowna", "Yakima", "Medford", "Bend", "Missoula", "Kamloops", "Bellingham", "Tri-Cities", "Kennewick", "Olympia", "Salem"];
  const MAJ = new Set(MAJL.concat(TWN.filter(t => t.kind === "mj").map(t => t.n))), rk = t => { const i = MAJL.indexOf(t.n); return i < 0 ? 999 : i; };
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
// 12-26 perf3: the exact same town / pass placement runs in its own worker, so the page can keep decoding and drawing weather.
// Text widths are measured here with the loaded fonts; only the resulting placement is copied back.
async function layoutTownsAsync() {
  if (typeof Worker === "undefined" || typeof Blob === "undefined" || !URL.createObjectURL) { layoutTowns(); return; }
  let worker = null, url = null, saveLayout = false;
  try {
    const widths = {};
    const measure = (txt, wt) => { const key = wt + "|" + txt; if (!(key in widths)) widths[key] = tw(txt, wt); };
    measure("888", 800);
    for (const t of TL) { const pk = t.poi && PK[t.poi]; measure(t.n, pk ? pk.wt : 600); }
    const zoom = map.getZoom();
    const cacheLayout = async (d, sourceKey) => {
      const stable = o => JSON.stringify(o, (k, v) => {
        if (v instanceof RegExp) return { __regexp: String(v) };
        if (typeof v === "number" && !Number.isFinite(v)) return { __number: String(v) };
        if (v === undefined) return { __undefined: true };
        return v;
      });
      let input = null;
      try { input = stable([sourceKey, d]); } catch (err) { return { result: null, save() {} }; }
      const db = await new Promise(resolve => {
        try {
          const req = indexedDB.open("wx-town-layout", 1);
          req.onupgradeneeded = () => req.result.createObjectStore("layouts", { keyPath: "slot" });
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null);
          req.onblocked = () => resolve(null);
        } catch (err) { resolve(null); }
      });
      if (!db) return { result: null, save() {} };
      const all = await new Promise(resolve => {
        try {
          const tx = db.transaction("layouts", "readonly"), req = tx.objectStore("layouts").getAll();
          req.onsuccess = () => resolve(req.result || []);
          req.onerror = () => resolve([]);
        } catch (err) { resolve([]); }
      });
      const hit = all.find(x => x.input === input);
      if (hit) { db.close(); return { result: hit.result, save() {} }; }
      return {
        result: null,
        save(result) {
          try {
            const slot = all.length < 3 ? all.length : all.slice().sort((a, b) => a.time - b.time)[0].slot;
            const tx = db.transaction("layouts", "readwrite");
            tx.objectStore("layouts").put({ slot, input, result, time: Date.now() });
            tx.oncomplete = tx.onerror = tx.onabort = () => db.close();
          } catch (err) { db.close(); }
        }
      };
    };
    const compute = "const {TL,TWN,PK,POI_NAMED,PSL,SMK,PH,TH,ORDER,ZTOWN,NA_MINZ,p0,p1}=d;" +
      "const ANCH=" + dAnchor + ";" +
      "const map={getZoom:()=>d.zoom},window={};" +
      "const tw=(txt,wt)=>d.widths[wt+'|'+txt];" +
      layoutTowns.toString() + ";" +
      "layoutTowns();" +
      "return {rows:TL.map(t=>[t.w,t.code,t.minZ,t.lowZ,t.lowCode,t.lowSet,t.swZ]),count:window.__townLayout};";
    const source = "const cacheLayout=" + cacheLayout.toString() + ";" +
      "const compute=d=>{" + compute + "};" +
      "self.onmessage=async ev=>{try{const d=ev.data;" +
      "let cache=null;try{cache=await Promise.race([cacheLayout(d," + JSON.stringify(compute) + "),new Promise(r=>setTimeout(()=>r(null),150))]);}catch(e){}" +
      "if(cache&&cache.result){self.postMessage(Object.assign({},cache.result,{cached:true}));return;}" +
      "const result=compute(d);self.postMessage(result);" +
      "try{if(cache)cache.save(result);}catch(e){}" +
      "}catch(e){self.postMessage({error:String(e&&e.message||e)});}};";
    url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
    worker = new Worker(url);
    const result = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("layout timeout")), 10000);
      const done = (fn, v) => { clearTimeout(timer); fn(v); };
      worker.onmessage = ev => ev.data.error ? done(reject, new Error(ev.data.error)) : done(resolve, ev.data);
      worker.onerror = ev => { ev.preventDefault(); done(reject, new Error("layout worker failed")); };
      worker.onmessageerror = () => done(reject, new Error("layout worker message failed"));
      try { worker.postMessage({ TL, TWN, PK, POI_NAMED, PSL, SMK, PH, TH, ORDER, ZTOWN, NA_MINZ, p0: { x: p0.x, y: p0.y }, p1: { x: p1.x, y: p1.y }, zoom, widths }); }
      catch (e) { done(reject, e); }
    });
    if (!result.rows || result.rows.length !== TL.length) throw new Error("layout result mismatch");
    const keys = ["w", "code", "minZ", "lowZ", "lowCode", "lowSet", "swZ"];
    TL.forEach((t, i) => keys.forEach((k, j) => { const v = result.rows[i][j]; if (v !== undefined) t[k] = v; }));
    window.__townLayout = result.count;
    window.__townLayoutWorker = true;
    window.__townLayoutCached = !!result.cached;
    saveLayout = !result.cached;
  } catch (e) {
    layoutTowns();
  } finally {
    if (worker && saveLayout) {
      const w = worker;
      setTimeout(() => w.terminate(), 1000);   // give the worker time to save this layout for the next visit
    } else if (worker) worker.terminate();
    if (url) URL.revokeObjectURL(url);
  }
}
const dAnchor = "{" + Object.entries(ANCH).map(([k, f]) => JSON.stringify(k) + ":" + f.toString()).join(",") + "}";
await layoutTownsAsync();
// 12-16 (Benjamin: Snoqualmie Pass on Zoomable at the state view): Snoqualmie sits between the Seattle / Bellevue / Kent labels, so collision kept it off until zoom 6.3.
// From the state view (ZTOWN) it shows with the other passes.
for (const t of TL) if (t.poi === "pass" && t.n === "Snoqualmie Pass" && t.minZ > ZTOWN + 1e-6) { t.code = "a"; t.minZ = ZTOWN; t.lowZ = Math.min(t.lowZ ?? ZTOWN, ZTOWN); }
// 12-17 (Benjamin, phone): from the whole-state view (ZPASS) up to the zoom where each named pass already shows, give it a side of its marker that is
// clear of the labels drawn at the state view (towns keep their placement: passes only take free room, towns are never moved or dropped for a pass).
// A pass with no clear side takes the side touching the fewest drawn labels. Only frames whose whole-state view is below ZTOWN (phones) change;
// the side used from the pass's normal zoom on is untouched.
PASSLOW = new Map();
// codeOfLow / passLowCode hoisted
if (ZPASS < ZTOWN - 1e-6) {
  const PADL = PH < 1 ? 4.5 : 2.5, THL = TH;
  const bx = (t, code, sc) => { const [dx, dy] = ANCH[code](t.w, t.o); const x = t.m.x * sc, y = t.m.y * sc; return [x + dx - PADL, y + dy - PADL, x + dx + t.w + PADL, y + dy + THL + PADL]; };
  const dt = (t, sc) => { const x = t.m.x * sc, y = t.m.y * sc, d = t.hb; return [x - d, y - d, x + d, y + d]; };
  const ov = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
  const area = (a, b) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  const named = TL.filter(t => t.poi === "pass" && POI_NAMED.test(t.n));
  // 12-22 (Benjamin 9:52 PM PT: Zoomable blank and frozen on his iPhone): the screen obstacles below (title, zoom buttons, frame edges) are
  // turned into map positions through the CURRENT camera. When the page opened on a saved camera zoomed in past about 5.75 on a phone they
  // landed elsewhere, no placement was free of cost, and the side search below exploded (about a minute of frozen page, menus dead).
  // Plan the passes on the default whole-state opening camera, the view this planning was made for, then put the saved camera back.
  const planningDefault = map.cameraForBounds(FULLB, { padding: 10 });
  const curCenter = map.getCenter();
  const movedBeforePlanning = !!planningDefault && (Math.abs(map.getZoom() - planningDefault.zoom) > 0.01 ||
    Math.abs(curCenter.lng - planningDefault.center.lng) > 0.001 || Math.abs(curCenter.lat - planningDefault.center.lat) > 0.001 ||
    Math.abs(map.getBearing()) > 0.01 || Math.abs(map.getPitch()) > 0.01);
  const camBack = ((cam && isFinite(cam.z)) || movedBeforePlanning) ? { center: map.getCenter(), zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() } : null;
  if (camBack) { CAMHOLD = true; try { map.fitBounds(FULLB, { padding: 10, duration: 0 }); } catch (e) { /* keep current camera */ } }
  try {   // 12-22: the saved camera is put back even if the planning throws
  const OB = [];   // title block, colour key, zoom buttons, low-centre cards (iframe px): a pass label under the title is not drawn, and one under the key is hard to read
  { const o = map.getContainer().getBoundingClientRect();
    const he = document.querySelector(".hd"); if (he && he.offsetParent !== null) { const r = he.getBoundingClientRect(); OB.push([r.left - o.left - 4, r.top - o.top - 4, r.right - o.left + 4, r.bottom - o.top + 4, 6]); }
    for (const q of LOWUI) if (q && q[2] > q[0]) OB.push([q[0], q[1], q[2], q[3], 4]);
    const zb = document.querySelector(".maplibregl-ctrl-group"); if (zb && zb.offsetParent !== null) { const r = zb.getBoundingClientRect(); OB.push([r.left - o.left, r.top - o.top, r.right - o.left, r.bottom - o.top, 3]); }
    const cv = map.getContainer(); OB.push([-1e4, -1e4, 1e4, 2, 3], [-1e4, cv.clientHeight - 2, 1e4, 1e4, 3], [-1e4, -1e4, 2, 1e4, 3], [cv.clientWidth - 2, -1e4, 1e4, 1e4, 3]); }
  const startOf = t => t.code ? (t.lowZ ?? t.minZ) : Infinity;
  const planTo = t => Math.max(startOf(t), ZTOWN);   // below ZTOWN every named pass is planned here (a pass already drawn at the state view, e.g. Sherman in landscape, gets a side too)
  const drawn = (o, z) => o.code && z >= startOf(o) - 1e-6 && !(o.pz && z < o.pz - 1e-6);
  const zEnd = Math.min(12.5, Math.max(ZPASS, ...named.map(t => Math.min(startOf(t), 12.5)).filter(v => isFinite(v))));
  const zs = []; for (let z = Math.floor(zEnd * 10 + 1e-6) / 10; z >= ZPASS - 0.1 + 1e-6; z -= 0.1) zs.push(Math.max(+z.toFixed(2), ZPASS));
  const chosen = new Map();
  const ORDER2 = ORDER.concat(["a2", "b2", "a2r", "a2l", "b2r", "b2l"]);
  // one zoom step: choose sides for all `todo` passes together (small exhaustive search, 8 passes) so they take free room;
  // passes already drawn keep their side. Cost: overlap area with drawn labels / dots, 4x for towns (towns win), pass-pass overlaps count fully.
  const solve = (todo, z, codes) => {
    const sc = 512 * Math.pow(2, z), occ = [];
    const wpt = (x, y) => { const ll = map.unproject([x, y]), m = mc(ll.lng, ll.lat); return [m.x * sc, m.y * sc]; };
    const OBz = OB.map(q => { const a = wpt(q[0], q[1]), c = wpt(q[2], q[3]); return [Math.min(a[0], c[0]), Math.min(a[1], c[1]), Math.max(a[0], c[0]), Math.max(a[1], c[1]), q[4]]; });
    for (const o of TL) if (!todo.includes(o) && drawn(o, z)) { let c = codeOfLow(o, z); if (o.poi === "pass" && PASSLOW.has(o) && z < startOf(o) - 1e-6) c = passLowCode(o, z) || c; if (c) occ.push([bx(o, c, sc), dt(o, sc), o.poi ? 1 : 4]); }
    const cands = todo.map(t => { const pref = t.side && ORDER.includes(t.side) ? t.side : "r"; return [pref, ...ORDER.filter(c => c !== pref)]; });
    let cappedRun = false;
    const run = lists => {
      let best = null, nodes = 0, capped = false; cappedRun = false;   // 12-22: capped = the node budget ran out (see rec)
      const boxes = [];
      const selfCost = (k, c) => { const t = todo[k], b = bx(t, c, sc), d = dt(t, sc); let cc = 0;
        for (const [q, qd, w] of occ) { if (ov(b, q)) cc += w * area(b, q) + 40 * w; if (ov(b, qd)) cc += 60; if (ov(d, q)) cc += 10; }
        for (const q of OBz) if (ov(b, q)) cc += q[4] * area(b, q) + 80 * q[4];
        for (let m = 0; m < boxes.length; m++) { const [q, qd] = boxes[m]; if (ov(b, q)) cc += area(b, q) + 40; if (ov(b, qd)) cc += 60; if (ov(d, q)) cc += 60; }
        // keep the label inside the frame
        return cc; };
      const rec = (k, cost) => {
        if (best && cost >= best.cost) return;
        // 12-22 (Benjamin 9:52 PM PT: Zoomable blank and frozen on his iPhone): this budget only returned from the current
        // call, so the parent calls kept trying every other side and the search ran on for tens of millions of nodes (about a minute
        // of frozen page on a phone). It now stops the whole search. The budget is only reached when the page opens on a saved
        // camera zoomed in past about 5.75 on a phone, where the screen obstacles land elsewhere; the default opening view never reaches it.
        if (++nodes > 400000) { capped = true; return; }
        if (capped) return;
        if (k === todo.length) { best = { cost, pick: boxes.map(x => x[2]) }; return; }
        const t = todo[k];
        const scored = lists[k].map(c => [selfCost(k, c), c]).sort((x, y) => x[0] - y[0]);
        for (const [cc, c] of scored) { boxes.push([bx(t, c, sc), dt(t, sc), c]); rec(k + 1, cost + cc); boxes.pop(); if (capped || (best && best.cost === 0)) return; }
      };
      rec(0, 0);
      if (capped) cappedRun = true;
      return best;
    };
    let best = run(cands);
    // 12-22: when the budget ran out, keep the best placement found (or a greedy one) instead of starting the larger second search
    if (!cappedRun && (!best || best.cost > 0)) { const b2 = run(cands.map(l => l.concat(ORDER2.slice(8)))); if (b2 && (!best || b2.cost < best.cost)) best = b2; }
    if (best) return best.pick;
    // 12-22: budget ran out before any full placement: each pass in turn takes the cheapest side against the passes placed before it
    { const pick = [], gb = [];
      const gcost = (k, c) => { const t = todo[k], b = bx(t, c, sc), d = dt(t, sc); let cc = 0;
        for (const [q, qd, w] of occ) { if (ov(b, q)) cc += w * area(b, q) + 40 * w; if (ov(b, qd)) cc += 60; if (ov(d, q)) cc += 10; }
        for (const q of OBz) if (ov(b, q)) cc += q[4] * area(b, q) + 80 * q[4];
        for (const [q, qd] of gb) { if (ov(b, q)) cc += area(b, q) + 40; if (ov(b, qd)) cc += 60; if (ov(d, q)) cc += 60; }
        return cc; };
      for (let k = 0; k < todo.length; k++) { const t = todo[k]; let bc = cands[k][0], bcost = Infinity;
        for (const c of cands[k]) { const cc = gcost(k, c); if (cc < bcost) { bcost = cc; bc = c; } }
        gb.push([bx(t, bc, sc), dt(t, sc)]); pick.push(bc); }
      return pick; }
  };
  for (const z of zs) {
    const todo = named.filter(t => planTo(t) > z + 1e-6);
    if (!todo.length) continue;
    const picks = solve(todo, z);
    todo.forEach((t, k) => { const L = PASSLOW.get(t) || []; L.push([z, picks[k]]); PASSLOW.set(t, L); });
  }
  for (const t of named) if (PASSLOW.has(t)) { t.passFrom = planTo(t); if (!t.code) { t.code = PASSLOW.get(t)[0][1]; t.minZ = Infinity; } t.lowZ = Math.min(t.lowZ ?? Infinity, ZPASS); }
  } finally { if (camBack) { try { map.jumpTo(camBack); } catch (e) { /* ignore */ } CAMHOLD = false; } }
}
// 12-10 (Benjamin: Pasco at the WA view on main and both Studio frames, Richland and Centralia on Studio vertical): the reference-town forcing is tied to the zoom when the
// layout runs, which can be more zoomed in than the WA view, and the ZTOWN floor can push a reference town's first sweep step past that one forcing step. These three reference towns
// (never the extra-tier duplicates) therefore show from the state-sized switch ZTOWN, the same zoom the other WA towns come in at, so they stay off the regional view.
// 12-19: disabled stale ZTOWN forcing of Pasco/Richland/Centralia so smaller towns never bypass collision/population priority when ZTOWN falls between sweep steps
for (const t of TL) if (false && !t.sm && t.req && (t.n === "Pasco" || t.n === "Richland" || t.n === "Centralia")) { if (!t.code) t.code = t.side || "r"; t.minZ = Math.min(t.minZ, ZTOWN); t.lowZ = Math.min(t.lowZ ?? t.minZ, ZTOWN); }
TLP = buildTLP();
if (typeof buildAPTS === "function") APTS = buildAPTS();
townsReady = true;
setTownNumbers(); placeTowns(); try { phonePassFix(); } catch (e) { RT.done = true; }
map.triggerRepaint();
ensureStatePlaces();
})();

// 12-27 (Benjamin): lazy-load extra Oregon and California towns when zooming into OR or CA (zero bytes on initial WA load)
const EXTRA_STATE_PACKS = [
  { key: "or", url: "data/places_or.json?v=20261227roads1", box: [41.9, -124.8, 46.35, -116.4] },
  { key: "ca", url: "data/places_ca.json?v=20261227roads1", box: [32.4, -124.6, 42.1, -114.0] },
];
const extraStateDone = new Set();
window.__extraPlacesLoaded = {};
function layoutExtraTowns(rows, box) {
  if (!rows || !rows.length) return 0;
  const nw = tw("888", 800) * 0.85 + 4;
  const cands = rows.map((q, idx) => {
    const t = Object.assign({ sm: 1, us: 1, extra: 1 }, q, {
      id: TL.length + idx,
      m: mc(q.lon, q.lat),
      o: 5 * PH,
      hb: 3.6 * PH,
      fz: (q.fz || 8.5) + AREAADJ,
      code: null,
      minZ: Infinity,
      lowZ: Infinity,
      lowCode: null,
    });
    t.w = Math.ceil((tw(t.n, 600) + 4 + nw) * SMK);
    return t;
  }).sort((a, b) => (b.pop || 0) - (a.pop || 0));
  const SC = z => 512 * Math.pow(2, z), PAD = PH < 1 ? 4.5 : 2.5, steps = [0, 0.5, 1];
  const boxAt = (t, code, sc) => { const [dx, dy] = ANCH[code](t.w, t.o); const x = t.m.x * sc, y = t.m.y * sc; return [x + dx - PAD, y + dy - PAD, x + dx + t.w + PAD, y + dy + TH + PAD]; };
  const dotAt = (t, sc) => { const x = t.m.x * sc, y = t.m.y * sc, d = t.hb; return [x - d, y - d, x + d, y + d]; };
  const hit = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
  const [s0, w0, n0, e0] = box;
  const placed = TL.filter(t => t.code && t.lat >= s0 - 0.8 && t.lat <= n0 + 0.8 && t.lon >= w0 - 0.8 && t.lon <= e0 + 0.8);
  const added = [];
  for (let z = 7.2; z <= 12.51; z += 0.2) {
    const H = steps.map(k => {
      const sc = SC(z + k), g = new Map();
      const add = b => { for (let gx = Math.floor(b[0] / 128); gx <= Math.floor(b[2] / 128); gx++) for (let gy = Math.floor(b[1] / 128); gy <= Math.floor(b[3] / 128); gy++) { const key = gx * 100003 + gy; (g.get(key) || g.set(key, []).get(key)).push(b); } };
      for (const t of placed) { add(boxAt(t, t.code, sc)); add(dotAt(t, sc)); }
      return { sc, g, add };
    });
    const near = (h, b) => { for (let gx = Math.floor(b[0] / 128); gx <= Math.floor(b[2] / 128); gx++) for (let gy = Math.floor(b[1] / 128); gy <= Math.floor(b[3] / 128); gy++) { const l = h.g.get(gx * 100003 + gy); if (l) for (const o of l) if (hit(b, o)) return true; } return false; };
    for (const t of cands) {
      if (t.code || t.fz > z + 1e-6) continue;
      for (const c of ORDER) {
        if (H.every(h => !near(h, boxAt(t, c, h.sc)) && !near(h, dotAt(t, h.sc)))) {
          t.code = c; t.minZ = z; t.lowZ = z; t.lowCode = c;
          placed.push(t); added.push(t);
          for (const h of H) { h.add(boxAt(t, c, h.sc)); h.add(dotAt(t, h.sc)); }
          break;
        }
      }
    }
  }
  if (added.length) {
    for (const t of added) { TL.push(t); TLP.push(t); }
    window.__townLayout = TL.filter(t => t.code).length;
    setTownNumbers(); placeTowns(); map.triggerRepaint();
  }
  return added.length;
}
function ensureStatePlaces() {
  if (!townsReady || map.getZoom() < 6.8) return;
  const b = map.getBounds(), s = b.getSouth(), n = b.getNorth(), w = b.getWest(), e = b.getEast();
  for (const pk of EXTRA_STATE_PACKS) {
    if (extraStateDone.has(pk.key)) continue;
    const [s0, w0, n0, e0] = pk.box;
    if (n < s0 || s > n0 || e < w0 || w > e0) continue;
    extraStateDone.add(pk.key);
    fj(pk.url, { tries: 4 }).then(j => {
      const cnt = layoutExtraTowns((j && j.places) || [], pk.box);
      window.__extraPlacesLoaded[pk.key] = cnt;
    }, () => { extraStateDone.delete(pk.key); });
  }
}
map.on("moveend", ensureStatePlaces);
map.on("zoomend", ensureStatePlaces);

// ---- 12-17 (Benjamin t4174u "make sure the keys on products actually have numbers so it is actually useful"): the precip type key
// ("Precip type (light to heavy)") only named the types (Rain / Snow / Sleet / mix / Freezing rain), and Studio labeled the raw codes
// (4.5, 20.5 ...). Each type's 8 color bins are rate bins of the encoded prt byte (fast_encode _prt: bin = digitize(rate, PRT_EDGES) + 1,
// PRT_EDGES = 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.4 in/h), so the key now shows the rate boundaries 0.01, 0.05, 0.2 in/h (0.02 / 0.1 / 0.4
// added where they fit) as small outlined numbers on the bar inside every type's block, the type names stay under the block centers, and the
// title becomes "Precip type (in/h)" (the longer "(in/h, light to heavy)" ran into the bar on the regular maps). Bin b of type t is code t*16 + b and spans level t*16 + b - 0.5 .. t*16 + b + 0.5.
function prtRateLabels(P, X, x, barW, c, ns, gapF) {
  const L = P.levels || [], hi = L[L.length - 1], out = [];
  const sets = [[[2.5, "0.01"], [4.5, "0.05"], [6.5, "0.2"]], [[2.5, "0.01"], [3.5, "0.02"], [4.5, "0.05"], [5.5, "0.1"], [6.5, "0.2"], [7.5, "0.4"]]];
  c.save(); c.font = `800 ${ns}px Montserrat`;
  for (let t = 0; t < 4; t++) {
    if (t * 16 + 8.5 > hi + 1e-9) break;   // AIFS: 3 types
    const x0 = X(t * 16 + 0.5), x1 = X(t * 16 + 8.5);
    let best = [];
    for (const S of sets) {
      const items = S.map(([o, s]) => ({ s, tx: X(t * 16 + o), tw: c.measureText(s).width }));
      let ok = true, lastR = -1e9;
      for (const it of items) { if (it.tx - it.tw / 2 < Math.max(lastR + ns * gapF, x0 + 1) || it.tx + it.tw / 2 > x1 - 1) { ok = false; break; } lastR = it.tx + it.tw / 2; }
      if (ok && items.length > best.length) best = items;
    }
    out.push(...best);
  }
  c.restore();
  return out;
}
// 12-17 (Benjamin pt4181u "Change sleet/mixed on precipitation type keys to just mixed"): the precip type key names the sleet / mix block "Mixed" (manifest ticklabels still say "Sleet / mix").
function prtTypeName(s) { return /^\s*sleet\s*\/\s*mix(ed)?\s*$/i.test(String(s)) ? "Mixed" : s; }
function prtKeyTitle(P) { const k = P.key || ""; return /in\/h/.test(k) ? k : k.replace(/\(light to heavy\)/, "(in/h)"); }
function prtKeyNums(c, P, X, x, y, barW, h, size) {
  const ns = Math.max(6, Math.round(Math.min(h * 0.74, size * 0.85)));
  const items = prtRateLabels(P, X, x, barW, c, ns, 0.35);
  c.save(); const shS = c.shadowColor; c.shadowColor = "rgba(0,0,0,0)"; c.font = `800 ${ns}px Montserrat`; c.textAlign = "center"; c.textBaseline = "middle"; c.lineJoin = "round"; c.miterLimit = 2;
  for (const it of items) { c.lineWidth = Math.max(2, ns * 0.24); c.strokeStyle = "rgba(8,10,14,0.92)"; c.strokeText(it.s, it.tx, y + h / 2); c.fillStyle = "#fff"; c.fillText(it.s, it.tx, y + h / 2); }
  c.shadowColor = shS;   // type names keep the key's dark shadow, like the other keys' tick labels
  // type names under the block centers (P.ticks / P.ticklabels), same size and place as the other keys' tick numbers
  const tsz = P._ts || size; c.font = `600 ${tsz}px Montserrat`; c.fillStyle = "#e9ecf1"; c.textBaseline = "alphabetic";
  const L = P.levels || [], hi = L[L.length - 1];
  (P.ticks || []).forEach((t, i) => { if (t < L[0] || t > hi) return; const nm = P.ticklabels && P.ticklabels[i] != null ? (P.fill === "prt" ? prtTypeName(P.ticklabels[i]) : String(P.ticklabels[i])) : API.tickText(t, P);
    c.fillRect(X(t) - 1, y + h, 2, tsz * 0.35); c.fillText(nm, X(t), y + h + tsz * 1.35); });
  c.restore();
}
// ---- 12-09 11:06 AM (Benjamin): the Zoomable key = the regular Studio frame's on-map key. Verbatim copy of studio.js colorbar().
function studioColorbar(c, P, x, y, w, h, size) {
  const L = P.levels, C = P.colors; if (!L || !C || L.length < 2) return false;
  // t2848u: ensemble low-centers share the website's P.core swatch (navy/black "within 25 km" = 100% core). Same fractions as viewer.js keyBox / drawViewerKey.
  let barW = w, coreX = 0, coreW = 0;
  if (P.core && P.core.color) {
    const full = 0.976 - 0.150, barF = 0.872 - 0.150, gapF = 0.888 - 0.872, swF = 0.088;
    barW = w * barF / full; coreX = x + w * (barF + gapF) / full; coreW = w * swF / full;
  }
  const lo = L[0], hi = L[L.length - 1], n = L.length - 1;   // equal-width bins (like the site's keys), ticks placed inside their bin
  // 11-01 9:16 AM (Benjamin t1996u "the numbers need to be fixed"): optional per-bin cell widths P.kw (max wave: 75-77.5 and 77.5-80 half a cell
  // each, so 75-80 is one cell like the other 5 ft steps and 75 / 80 / 85 stay evenly spaced on their color edges)
  const KW = Array.isArray(P.kw) && P.kw.length === n ? P.kw : null, CW = [0]; for (let i = 0; i < n; i++) CW.push(CW[i] + (KW ? KW[i] : 1));
  const X = (v) => { let i = 0; while (i < n - 1 && v > L[i + 1]) i++; const fr = Math.min(1, Math.max(0, (v - L[i]) / ((L[i + 1] - L[i]) || 1)));
    return x + (CW[i] + fr * (CW[i + 1] - CW[i])) / CW[n] * barW; };
  const sh = [c.shadowColor, c.shadowBlur, c.shadowOffsetX, c.shadowOffsetY];
  if (sh[1] || sh[2] || sh[3]) { c.fillStyle = "#000"; c.fillRect(x, y, barW, h); if (coreW) c.fillRect(coreX, y, coreW, h); c.shadowColor = "rgba(0,0,0,0)"; }
  for (let i = 0; i < C.length && i < L.length - 1; i++) { c.fillStyle = C[i]; c.fillRect(Math.floor(X(L[i])), y, Math.ceil(X(L[i + 1]) - X(L[i])) + 1, h); }
  c.strokeStyle = "rgba(255,255,255,0.55)"; c.lineWidth = 1.5; c.strokeRect(x, y, barW, h);
  if (coreW) { c.fillStyle = P.core.color; c.fillRect(coreX, y, coreW, h); c.strokeRect(coreX, y, coreW, h); }
  c.shadowColor = sh[0];
  // t2913u: gust keys get small, outlined mph numbers at the actual scale breakpoints. "on" sits on the bar
  // (readable on light and dark colors); "above" sits just over the bar. window.__studioGustKey can flip for comparison.
  const gustKey = /gust/i.test(P.key || "") && /mph/i.test(P.key || "");
  const gustPlace = gustKey ? (window.__studioGustKey || "on") : "";
  const gustNums = () => {
    const ns = Math.round(gustPlace === "on" ? Math.min(h * 0.68, size * 0.78) : size * 0.85);
    c.font = `800 ${ns}px Montserrat`;
    const items = (P.ticks || []).filter((t) => t >= lo - 1e-9 && t <= hi + 1e-9).map((t) => {
      const s_ = API.tickText(t, P), tw = c.measureText(s_).width; let tx = X(t);
      if (gustPlace === "on") tx = Math.min(x + barW - tw / 2 - 2, Math.max(x + tw / 2 + 2, tx));
      return { t, s: s_, tw, tx };
    });
    const gap = ns * 0.32, kept = [];
    const fits = (it, prevR) => it.tx - it.tw / 2 >= prevR + gap;
    // Keep as many breakpoints as fit; always try to hold the ends (0 and 120, etc.)
    for (let i = 0; i < items.length; i++) {
      const it = items[i], last = i === items.length - 1;
      if (!kept.length) { kept.push(it); continue; }
      if (last) {
        while (kept.length > 1 && !fits(it, kept[kept.length - 1].tx + kept[kept.length - 1].tw / 2)) kept.pop();
        if (fits(it, kept[kept.length - 1].tx + kept[kept.length - 1].tw / 2)) kept.push(it);
        break;
      }
      if (fits(it, kept[kept.length - 1].tx + kept[kept.length - 1].tw / 2)) kept.push(it);
    }
    const ty = gustPlace === "on" ? y + h / 2 : y - ns * 0.22;
    const base = gustPlace === "on" ? "middle" : "alphabetic";
    const sh2 = [c.shadowColor, c.shadowBlur, c.shadowOffsetX, c.shadowOffsetY];
    c.shadowColor = "rgba(0,0,0,0)"; c.textAlign = "center"; c.textBaseline = base; c.lineJoin = "round"; c.miterLimit = 2;
    for (const it of kept) {
      c.lineWidth = Math.max(3, ns * 0.22); c.strokeStyle = "rgba(8,10,14,0.92)"; c.strokeText(it.s, it.tx, ty);
      c.fillStyle = "#fff"; c.fillText(it.s, it.tx, ty);
    }
    c.shadowColor = sh2[0]; c.shadowBlur = sh2[1]; c.shadowOffsetX = sh2[2]; c.shadowOffsetY = sh2[3];
    c.textBaseline = "alphabetic";
  };
  if (P.fill === "prt") prtKeyNums(c, P, X, x, y, barW, h, size);   // 12-17 t4174u: rate numbers on the bar + type names under it
  else if (gustPlace === "on" || gustPlace === "above") gustNums();
  else {
  const tsz = P._ts || size;   // 12-16: zoomable corner key may use slightly smaller tick numbers (temperature keys)
  c.font = `600 ${tsz}px Montserrat`; c.fillStyle = "#e9ecf1"; c.textAlign = "center";
  // ticks: skip any whose label would touch the previous drawn one (precip keys bunch 0.01-0.5 into a few bins)
  // 11-01 8:55 AM (Benjamin t1992u "add a couple more numbers to the scale, maybe every 5 feet"): the max wave bars (5 ft numbers 40-85, one per bin)
  // allow a 0.3 em gap between numbers instead of 0.6 em, so 45 / 55 / 65 / 75 show; every other bar unchanged
  const tgap = P._kg != null ? P._kg : /^Max wave/.test(P.key || "") ? 0.3 : 0.6;
  let lastR = -1e9; (P.ticks || []).filter((t) => t >= lo && t <= hi).forEach((t) => { const tx = X(t), s_ = API.tickText(t, P), tw = c.measureText(s_).width;
    if (tx - tw / 2 < lastR + tsz * tgap) {
      // 11-01 8:30 AM (Benjamin: "Yes fix the tick label"): the top tick (e.g. 85 on max wave height) sits on the bar's right end and got
      // skipped next to 80; draw it left-aligned from the end (hanging just past the bar) when that clears the previous label
      const lx = tx + tsz * 0.2; if (Math.abs(t - hi) > 1e-9 || lx < lastR + tsz * 0.3) return;
      c.fillRect(tx - 2, y + h, 2, tsz * 0.35); c.textAlign = "left"; c.fillText(s_, lx, y + h + tsz * 1.35); c.textAlign = "center"; lastR = lx + tw; return;
    }
    lastR = tx + tw / 2; c.fillRect(tx - 1, y + h, 2, tsz * 0.35); c.fillText(s_, tx, y + h + tsz * 1.35); });
  }
  if (coreW) {
    const lab = `within ${P.core.km || 25} km`;
    let zs = size; c.font = `700 ${zs}px Montserrat`; c.textAlign = "center"; c.fillStyle = "#e9ecf1";
    while (zs > 10 && c.measureText(lab).width > coreW - 4) { zs -= 0.5; c.font = `700 ${zs}px Montserrat`; }
    c.fillText(lab, coreX + coreW / 2, y + h + size * 1.35);
  }
  c.textAlign = "left"; c.font = `700 ${size}px Montserrat`;
  const keyY = gustPlace === "above" ? y - Math.round(size * 0.85) - size * 0.9 : y - size * 0.55;
  c.fillText(P.fill === "prt" ? prtKeyTitle(P) : (P.key || ""), x, keyY);
  return true;
}

// ---- 12-09 11:06 AM (Benjamin): Zoomable keys = the regular Studio frame's on-map key (same renderer, studio.js colorbar verbatim above;
// same layout numbers as studio.js drawStudioFrame): 9:16 full-width bar near the bottom above the credit + data-credit lines; 16:9 and the
// main map: bar on the left 58 % (max 1100), credit bottom-right. The dark legend box is hidden.
const KEYC = document.createElement("canvas"); KEYC.id = "skey"; KEYC.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none";
tOv.after(KEYC);
const KEYOV = document.createElement("canvas"), KEYHALO = document.createElement("canvas");
const FRK = frame === "916" ? { k: "v", W: 1080, H: 1920, pad: 64, bot: 330 } : frame === "169" ? { k: "h", W: 1920, H: 1080, pad: 56, bot: 150 } : { k: "h", W: 1920, H: 1080, pad: 56, bot: 150 };
let KEYEXC = [];   // 01-01-2027: roads & shields now render natively on the main map (no separate #rmap WebGL canvas) so they stay 0px locked during pan/pinch
function setRoadMask() { KEYEXC = []; }
let KEYTOWN = [];   // 12-12: tight boxes round the key's colour bar and text lines only (towns elsewhere in the bottom of the map stay)
let KEYBOX = null;   // [l, t, r, b] of everything the key draws, iframe px (towns slide clear of it)
function keyScale() { const W = KEYC.clientWidth || innerWidth, H = KEYC.clientHeight || innerHeight; return frame ? 1 : Math.max(0.5, Math.min(W / 1920, H / 1000) * 1.0); }
function keyCreditLines() {
  const z = CUR.z || {}; let dl = [];
  try { dl = [].concat(...API.credit(CUR.pid, CUR.P || {}).map(l => l.replace("  Basemap: Natural Earth.", "").split("  "))).filter(Boolean); } catch (e) { dl = []; }
  dl = dl.filter(l => !/public domain/i.test(l) && !/^Places:/i.test(l));   // 12-09 PM (Benjamin): public-domain credits are never shown; the GeoNames credit moves into the small corner line
  // 12-13 (Benjamin): the Zoomable source line is only the model and run; the leftover base-sector label (z.vlabel, e.g. "NE WA mountains") is no longer added
  const src = `${(z.runline || "").split(" run ")[0]}`;
  return { src, dl };
}
// ---- 12-16 (Benjamin t4122u "add more numbers to all keys on zoomable"): tick numbers for the wider corner key outside Studio.
// Candidates = the product's own ticks + "nice" steps (1-2-2.5-5 x 10^k) across the scale, placed with the bar's own bin positions (P.kw).
// The kept set is the one with the most labels that all fit with a small gap (0.35 em; gust numbers on the bar 0.45 em), so labels never overlap.
// Precip-type keys (names) keep their labels. Studio frames are not changed.
let denseTickCache = new WeakMap();
try { document.fonts && document.fonts.addEventListener("loadingdone", () => { denseTickCache = new WeakMap(); }); } catch (e) { /* no font events */ }
function zoomDenseTicks(P, c, cbW, cbS, barH) {
  const sig = JSON.stringify([cbW, cbS, barH, P.key, P.levels, P.ticks, P.ticklabels, P.kw, P.core && P.core.color, P.fill]);
  const hit = denseTickCache.get(P);
  if (hit && hit.sig === sig) {
    if (hit.font !== null) c.font = hit.font;
    return hit.result;
  }
  const before = c.font;
  const result = computeZoomDenseTicks(P, c, cbW, cbS, barH);
  denseTickCache.set(P, { sig, result, font: c.font !== before ? c.font : null });
  return result;
}
function computeZoomDenseTicks(P, c, cbW, cbS, barH) {
  const L = P.levels || [], tk = (P.ticks || []).slice();
  if (L.length < 2 || P.fill === "prt" || !tk.length) return P;
  if (P.ticklabels && P.ticklabels.some(t => /[A-Za-z]/.test(String(t).replace(/^[\d.+-]+\+?$/, "")))) return P;
  const lo = L[0], hi = L[L.length - 1], n = L.length - 1;
  const KW = Array.isArray(P.kw) && P.kw.length === n ? P.kw : null, CW = [0]; for (let i = 0; i < n; i++) CW.push(CW[i] + (KW ? KW[i] : 1));
  let barW = cbW; if (P.core && P.core.color) barW = cbW * (0.872 - 0.150) / (0.976 - 0.150);
  const xCache = new Map(), widthCache = new Map();
  const X = v => { let hit = xCache.get(v); if (hit !== undefined) return hit; let i = 0; while (i < n - 1 && v > L[i + 1]) i++; const fr = Math.min(1, Math.max(0, (v - L[i]) / ((L[i + 1] - L[i]) || 1))); const x = (CW[i] + fr * (CW[i + 1] - CW[i])) / CW[n] * barW; xCache.set(v, x); return x; };
  const gust = /gust/i.test(P.key || "") && /mph/i.test(P.key || "");
  const fs0 = gust ? Math.round(Math.min(barH * 0.68, cbS * 0.78)) : cbS;
  const temp = /°[CF]/.test(P.key || "");
  // label text: the product's own tick label when it has one (snow "84+"), else keyTickText on a copy with the candidate ticks
  const lab = new Map(); if (P.ticklabels) tk.forEach((t, i) => { if (P.ticklabels[i] != null) lab.set(+t, String(P.ticklabels[i])); });
  const txt = (t, Q) => lab.has(+t) ? lab.get(+t) : API.tickText(t, Q);
  const fits = (T, Q, fs) => { const gap = fs * (gust ? 0.45 : 0.3);
    let lastR = -1e9; const font = c.font; for (const t of T) { const tx = X(t), label = String(txt(t, Q)), wk = font + "|" + label;
      let tw = widthCache.get(wk); if (tw === undefined) { tw = c.measureText(label).width; widthCache.set(wk, tw); }
      if (tx - tw / 2 < lastR + gap) {
        if (gust) return false;
        const lx = tx + fs * 0.2; if (Math.abs(t - hi) > 1e-9 || lx < lastR + fs * 0.3) return false;   // top tick may hang past the right end
        lastR = lx + tw; continue; }
      lastR = tx + tw / 2; } return true; };
  const base = tk.filter(t => t >= lo - 1e-9 && t <= hi + 1e-9);
  const mk = (T, fs) => { const Q = Object.assign({}, P, { ticks: T, _kg: 0.3 }); if (fs < fs0) Q._ts = fs; if (P.ticklabels) Q.ticklabels = T.map(t => lab.has(+t) ? lab.get(+t) : null); return Q; };
  const nice = []; for (let e = -3; e <= 4; e++) for (const m of [1, 2, 2.5, 5]) nice.push(+(m * Math.pow(10, e)).toPrecision(6));
  nice.sort((a, b) => a - b);
  // linear scale? (equal value span per equal-width bin). Nonlinear keys (precip, snow, waves ...) keep the product's own tick spacing pattern.
  const d0 = [], d1 = []; for (let i = 0; i < n; i++) { if (KW && KW[i] !== KW[0]) { d1.push(1); break; } d0.push(L[i + 1] - L[i]); }
  const linear = !d1.length && Math.max(...d0) - Math.min(...d0) < 1e-6 * Math.max(1, Math.abs(hi - lo));
  const cands = [base];
  if (linear) {
    for (const st of nice) {
      // Dense ticks cannot fit even at the smallest font. Avoid allocating millions of candidates (for example freezing level).
      // The first three generated ticks include two consecutive non-endpoint transitions, so the top-tick exception cannot save them.
      const minFs = temp && !gust ? Math.min(fs0, Math.max(7, +(fs0 * 0.75).toFixed(2))) : fs0;
      const minGap = minFs * (gust ? 0.45 : 0.3);
      const spacing = st / (hi - lo) * barW;
      if (hi > lo && barW > 0 && (hi - lo) / st >= 4 && spacing < minGap - 1e-6) continue;
      const gen = []; for (let k = Math.ceil(lo / st - 1e-9); k * st <= hi + 1e-9; k++) gen.push(+(k * st).toPrecision(10));
      if (gen.length < 2) continue;
      cands.push(gen);
      const pre = base.filter(t => t < gen[0] - 1e-9);
      for (let k = pre.length; k >= 1; k--) cands.push([...pre.slice(pre.length - k), ...gen]);
    }
  } else {
    // nonlinear (precip, snow, waves ...): start from the product's own ticks and add level edges in the gaps, widest gap first, while every label still fits
    let T = base.slice();
    const edges = L.filter(v => v >= lo - 1e-9 && v <= hi + 1e-9).map(v => +(+v).toPrecision(10));
    for (let guard = 0; guard < 80; guard++) {
      let bestT = null, bestGap = -1;
      for (const v of edges) {
        if (T.some(t => Math.abs(t - v) < 1e-9)) continue;
        const C = [...T, v].sort((x, y) => x - y), k = C.indexOf(v);
        const gl = k > 0 ? X(v) - X(C[k - 1]) : 1e9, gr = k < C.length - 1 ? X(C[k + 1]) - X(v) : 1e9, g = Math.min(gl, gr);
        if (g > bestGap && fits(C, mk(C, fs0), fs0)) { bestGap = g; bestT = C; }
      }
      if (!bestT) break;
      T = bestT;
    }
    cands.push(T);
  }
  // full size first; temperature keys may use slightly smaller numbers (down to 0.75x, >= 7 px) when that allows every 2 degrees (or every 5 F)
  const sizes = [fs0]; if (temp && !gust) for (const f of [0.9, 0.8, 0.75]) { const v = Math.max(7, +(fs0 * f).toFixed(2)); if (v < sizes[sizes.length - 1]) sizes.push(v); }
  let best = base, bestFs = fs0;
  for (const fs of sizes) {
    c.font = (gust ? "800 " : "600 ") + fs + "px Montserrat";
    let b = best, bfs = bestFs; for (const T of cands) { if (T.length <= b.length) continue; if (fits(T, mk(T, fs), fs)) { b = T; bfs = fs; } }
    if (fs === fs0) { best = b; bestFs = bfs; continue; }
    if (b.length > best.length) { best = b; bestFs = bfs; break; }   // smaller numbers only when they add labels
  }
  return mk(best, bestFs);
}
// ---- 12-11 (Benjamin t3964u): outside Studio the key is a small corner key in CSS px (phone + desktop): title + thin bar + small ticks, then the credit
// lines stacked underneath it at the bottom-left, so nothing can overlap the numbers. Studio frames keep the Studio-size key (drawStudioKey below).
function drawCompactKey(kc, W, H, dpr) {
  const P = CUR.P, ph = W < 700, pad = ph ? 8 : 14, cbS = ph ? 8.5 : 10;
  // 12-16 (Benjamin t4122u/t4123u "Stretch out the key to about where the cursor is and add more numbers to all keys on zoomable"):
  // the corner key is about twice as wide: desktop 260 -> 520, phone 168 -> up to 320; never past the zoom buttons (bottom-right, ~46 px + margin)
  const room = W - pad - 58, cbW = Math.max(ph ? Math.min(168, W * 0.46) : 200, Math.min(ph ? 320 : 520, room));
  const gust = /gust/i.test(P.key || "") && /mph/i.test(P.key || ""), prt = P.fill === "prt", barH = gust ? (ph ? 11 : 13) : prt ? (ph ? 11 : 13) : (ph ? 6 : 8);   // 12-17 t4174u: precip type bar taller for the rate numbers on it
  const { src, dl } = keyCreditLines();
  const c = KEYOV.getContext("2d"); c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, KEYOV.width, KEYOV.height); c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.shadowColor = "rgba(0,0,0,0.92)"; c.shadowBlur = 1; c.shadowOffsetX = 0.8; c.shadowOffsetY = 0.8; c.textBaseline = "alphabetic"; c.textAlign = "left";
  const maxW = W - 2 * pad - 46;   // keep clear of the zoom buttons at the bottom-right
  const lines = [];   // bottom line first: [text, font px, weight, fill]
  const attr = ph ? "Places: GeoNames CC BY 4.0 \u00b7 \u00a9 OpenFreeMap \u00a9 OpenMapTiles \u00b7 OpenStreetMap" : "Places: GeoNames (geonames.org), CC BY 4.0  \u00b7  \u00a9 OpenFreeMap  \u00a9 OpenMapTiles  Data from OpenStreetMap";
  // 12-13 (Benjamin): phone view - both credit lines much smaller (about half), brighter so they stay legible at that size
  lines.push([attr, ph ? 4.5 : 7.5, 500, ph ? "rgba(240,243,248,0.85)" : "rgba(236,239,244,0.55)"]);
  for (let i = dl.length - 1; i >= 0; i--) lines.push([dl[i], ph ? 4.5 : 8, 600, "rgba(236,239,244,0.9)"]);
  lines.push([src, ph ? 5 : 9, 600, "rgba(236,239,244,0.95)"]);
  let y = ph ? H - 3 : H - 5, topY = H, widest = 0;
  const drawn = [];
  for (const [t0, fs0, wt, fill] of lines) {
    let fs = fs0, t = t0; c.font = wt + " " + fs + "px Montserrat";
    while (fs > 6 && c.measureText(t).width > maxW) { fs -= 0.5; c.font = wt + " " + fs + "px Montserrat"; }
    while (t.length > 4 && c.measureText(t).width > maxW) { t = t.slice(0, -2); }
    if (t !== t0) t = t.replace(/\s+$/, "") + "\u2026";
    drawn.push([t, y, fill, c.font]); widest = Math.max(widest, c.measureText(t).width); topY = y - fs; y -= fs + (ph ? 1.5 : 3);
  }
  for (const [t, yy, fill, font] of drawn) { c.font = font; c.fillStyle = fill; c.fillText(t, pad, yy); }
  // 12-13 (Benjamin): phone view - the key sits just above the credit lines (gust numbers are on the bar, other keys have tick numbers under it)
  const cbY = ph ? Math.round(topY - 4 - barH - (gust ? 0 : cbS * 1.35 + 2)) : Math.round(topY - 6 - barH - cbS * 1.35 - 3);
  const ZT = [-40, -20, -10, 0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 120], tk = P.ticks || [];
  const PK_ = zoomDenseTicks(P, c, cbW, cbS, barH);   // 12-16: denser numbers on the wider corner key (was: the ZT every-10 F filter)
  studioColorbar(c, PK_, pad, cbY, cbW, barH, cbS);
  const hc = KEYHALO.getContext("2d"); hc.setTransform(1, 0, 0, 1, 0, 0); hc.globalCompositeOperation = "source-over"; hc.clearRect(0, 0, KEYHALO.width, KEYHALO.height);
  hc.shadowColor = "rgba(0,0,0,0.5)"; hc.shadowBlur = 2 * dpr; hc.shadowOffsetY = 0.3 * dpr; hc.drawImage(KEYOV, 0, 0); hc.shadowColor = "rgba(0,0,0,0)"; hc.shadowBlur = 0; hc.shadowOffsetY = 0;
  kc.drawImage(KEYHALO, 0, 0); kc.drawImage(KEYOV, 0, 0);
  KEYOV.width = KEYOV.height = 0; KEYHALO.width = KEYHALO.height = 0;
  const top = cbY - cbS * 1.6;
  KEYBOX = [0, top, pad + Math.max(cbW + 12, widest) + 8, H];
  KEYTOWN = [[0, top, pad + Math.max(cbW + 12, widest) + 8, H]]; KEYEXC = []; setRoadMask();
  window.__keyInfo = { box: KEYBOX.slice(), k: "c", s: 1, cbY, cbW, barH, cbS, ticks: (P.ticks || []).slice(), compact: true };
}

let keySig = "";   // 12-12: the key / credits are drawn again only when something on them changes (it was redrawn, with its blurred halo over the whole frame, on every hour step)
try { document.fonts && document.fonts.ready.then(() => { keySig = ""; try { drawStudioKey(); } catch (e) { /* not ready */ } }); } catch (e) { /* no font api */ }
function drawStudioKey() {
  const W = innerWidth, H = innerHeight, dpr = frameDpr();
  { let sig = ""; try { sig = JSON.stringify([CUR.P && CUR.pid, CUR.md && CUR.md.m, W, H, dpr, frame, FRK.k, keyCreditLines()]); } catch (e) { sig = ""; }
    if (sig && sig === keySig && KEYC.width === Math.round(W * dpr)) return; keySig = sig; }
  if (KEYC.width !== Math.round(W * dpr) || KEYC.height !== Math.round(H * dpr)) { KEYC.width = Math.round(W * dpr); KEYC.height = Math.round(H * dpr); }
  for (const o of [KEYOV, KEYHALO]) if (o.width !== KEYC.width || o.height !== KEYC.height) { o.width = KEYC.width; o.height = KEYC.height; }
  const kc = KEYC.getContext("2d"); kc.setTransform(1, 0, 0, 1, 0, 0); kc.clearRect(0, 0, KEYC.width, KEYC.height);
  const P = CUR.P; if (!P) { KEYBOX = null; KEYTOWN = []; return; }
  const k = FRK.k, CMP = !frame, s = CMP ? 1 : keyScale();   // CMP: outside Studio the key is a small fixed-size corner key (12-11)
  if (CMP) { drawCompactKey(kc, W, H, dpr); return; }
  const f = { W: W / s, H: H / s, pad: FRK.pad, bot: FRK.bot };   // frame units: Studio frame px (main map: scaled to its size)
  const c = KEYOV.getContext("2d"); c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, KEYOV.width, KEYOV.height);
  c.setTransform(dpr * s, 0, 0, dpr * s, 0, 0);
  const { src, dl } = keyCreditLines();
  const nDl = dl.length;
  const crY = f.H - 70 - Math.max(0, nDl - 2) * ((k === "v" ? 15 : 14) + 7);
  const cbW = k === "v" ? f.W - 2 * f.pad : Math.min(1100, f.W * 0.58), cbS = k === "v" ? 28 : 24, barH = k === "v" ? 34 : 26;
  const cbY = k === "v" ? Math.round(crY - 22 - 14 - 34 - cbS * 1.35) : f.H - f.bot + 72;
  // sharp core shadow, as studio.js sharpShadow
  c.shadowColor = "rgba(0,0,0,0.92)"; c.shadowBlur = 1.5; c.shadowOffsetX = k === "v" ? 3 : 2.5; c.shadowOffsetY = k === "v" ? 3 : 2.5;
  c.textBaseline = "alphabetic";
  // 12-09 PM (Benjamin's reference key): temperature-style scales show -40, -20, -10, 0, 10 ... 100, 120 in every Zoomable frame (no -30 / 110; the 0.3 em gap keeps -20 -10 side by side)
  const ZT = [-40, -20, -10, 0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 120], tk = P.ticks || [];
  const PK_ = tk.includes(-40) && tk.includes(120) && tk.includes(0) ? Object.assign({}, P, { ticks: tk.filter(t => ZT.includes(t)), _kg: 0.3 }) : P;
  studioColorbar(c, PK_, f.pad, cbY, cbW, barH, cbS);
  c.font = `600 ${k === "v" ? 22 : 19}px Montserrat`; c.fillStyle = "rgba(236,239,244,0.95)"; c.textAlign = "left";
  let fsMod = k === "v" ? 22 : 19;
  if (k === "h") { const room = f.W - 2 * f.pad - cbW - 40; while (fsMod > 14 && c.measureText(src).width > room) { fsMod -= 1; c.font = `600 ${fsMod}px Montserrat`; } }
  if (k === "v") c.fillText(src, f.pad, crY);
  else { c.textAlign = "right"; c.fillText(src, f.W - f.pad, f.H - 24); c.textAlign = "left"; }
  let dfs = k === "v" ? 15 : 14; c.font = `600 ${dfs}px Montserrat`;
  const dMax = k === "v" ? f.W - 2 * f.pad : f.W - 2 * f.pad - cbW - 40;
  while (dfs > 11 && Math.max(0, ...dl.map(l => c.measureText(l).width)) > dMax) { dfs -= 1; c.font = `600 ${dfs}px Montserrat`; }
  const dlh = dfs + 7;
  if (k === "v") dl.forEach((l, i) => { const y = f.H - 70 + dlh * (i + 1) - Math.max(0, dl.length - 2) * dlh; c.fillText(l, f.pad, y); });
  else { c.textAlign = "right"; dl.forEach((l, i) => { const y = f.H - 24 - 30 - (dl.length - 1 - i) * dlh; c.fillText(l, f.W - f.pad, y); }); c.textAlign = "left"; }
  // the basemap's licence credit: small and faint in the bottom-right corner of the frame (not in the key's credit lines)
  { const af = k === "v" ? 12 : 11; c.font = `500 ${af}px Montserrat`; c.fillStyle = "rgba(236,239,244,0.5)"; c.textAlign = "right"; c.shadowColor = "rgba(0,0,0,0.7)"; c.shadowBlur = 1.5; c.shadowOffsetX = 0.5; c.shadowOffsetY = 0.5;
    const at = "Places: GeoNames (geonames.org), CC BY 4.0  \u00b7  \u00a9 OpenFreeMap  \u00a9 OpenMapTiles  Data from OpenStreetMap"; c.fillText(at, f.W - 14, f.H - 7); c.textAlign = "left"; }
  // soft halo under the sharp layer, as studio.js ovPut
  const hc = KEYHALO.getContext("2d"); hc.setTransform(1, 0, 0, 1, 0, 0); hc.globalCompositeOperation = "source-over"; hc.clearRect(0, 0, KEYHALO.width, KEYHALO.height);
  hc.shadowColor = "rgba(0,0,0,0.55)"; hc.shadowBlur = (k === "v" ? 4 : 3) * dpr * s; hc.shadowOffsetY = (k === "v" ? 0.5 : 0.4) * dpr * s;
  hc.drawImage(KEYOV, 0, 0); hc.shadowColor = "rgba(0,0,0,0)"; hc.shadowBlur = 0; hc.shadowOffsetY = 0;
  kc.drawImage(KEYHALO, 0, 0); kc.drawImage(KEYOV, 0, 0);
  KEYOV.width = KEYOV.height = 0; KEYHALO.width = KEYHALO.height = 0;
  const tickBot = cbY + barH + cbS * 1.35 + cbS * 0.3, top = cbY - cbS * 0.55 - cbS * 0.8;
  if (k === "v") KEYBOX = [0, top * s, W, H];
  else KEYBOX = [0, Math.min(top, cbY) * s, (f.pad + cbW + 20) * s, H];
  { c.font = `600 ${fsMod}px Montserrat`; const srcW = c.measureText(src).width; c.font = `600 ${dfs}px Montserrat`; const dlW = Math.max(0, ...dl.map(l => c.measureText(l).width));
    const bar = [Math.max(0, f.pad - 6) * s, top * s, (f.pad + cbW + 10) * s, (tickBot + 4) * s];
    if (k === "v") { const t0 = crY - fsMod - 4, b0 = f.H - 70 + dlh * dl.length - Math.max(0, dl.length - 2) * dlh + 6; KEYTOWN = [bar, [Math.max(0, f.pad - 6) * s, t0 * s, (f.pad + Math.max(srcW, dlW) + 10) * s, b0 * s]]; }
    else { const t0 = f.H - 24 - 30 - (dl.length - 1) * dlh - dfs - 4; KEYTOWN = [bar, [(f.W - f.pad - Math.max(srcW, dlW) - 10) * s, t0 * s, W, (f.H - 18) * s]]; } }
  KEYEXC = k === "v" ? [KEYBOX] : [KEYBOX, [(f.W - f.pad - dMax) * s, (f.H - 54 - Math.max(0, dl.length - 1) * dlh - dfs - 6) * s, W, H]]; setRoadMask();
  window.__keyInfo = { box: KEYBOX && KEYBOX.slice(), k, s: +s.toFixed(3), cbY: +(cbY * s).toFixed(1), cbW: +(cbW * s).toFixed(1), barH: barH * s, cbS: cbS * s, ticks: (P.ticks || []).slice() };
}

buildTLP = () => TL.filter(t => t.code);
function mkTown(t) {
  const e = document.createElement("div"); e.className = "tw";
  const lab = document.createElement("div"); lab.className = "lab"; lab.style.height = TH + "px";
  if (PSL < 1 && t.poi === "pass" && POI_NAMED.test(t.n)) { lab.style.height = THP + "px"; lab.style.fontSize = (TFS * 0.842 * PSL).toFixed(2) + "px"; lab.style.lineHeight = THP + "px"; }
  lab.innerHTML = `<span class="nm"></span><b class="nv"></b>`; lab.firstChild.textContent = t.n;
  let dot = document.createElement("i"); dot.className = "dot"; if (t.sm) { e.classList.add("sm"); if (t.k) e.style.setProperty("--sk", t.k); }
  if (t.poi) { e.classList.add("poi", "poi-" + t.poi);
    if (PK[t.poi].tri) { const NS = "http://www.w3.org/2000/svg"; dot = document.createElementNS(NS, "svg"); dot.setAttribute("class", "mk tri"); dot.setAttribute("viewBox", "0 0 5.5 5.5");
      dot.innerHTML = '<polygon points="2.75,0.45 5.05,5.05 0.45,5.05" fill="#3b2a5c" stroke="#fff" stroke-width="0.9" stroke-linejoin="miter" stroke-miterlimit="10"/>'; }
    else dot.className = "mk sp"; }
  if (t.poi) e.append(lab, dot); else e.append(dot, lab);   // POI markers come after the name, so the triangle paints over the name's white outline
  tOv.appendChild(e); t.el = e; t.lab = lab; t.nv = lab.lastChild; t.on = false; t.txt = null; return e;
}
// numbers: the product's value at the town's airport pin (sa / so), bilinear like the canvas map; formatted by the page (fmtVal)
// 12-19 (Benjamin t4233u): town numbers on Zoomable read at the town itself (downtown lat / lon), not at its airport pin (sa / so);
// the airports get their own data points (drawAirportPts). Wave products keep the airport pin sampling.
const ZDOWNTOWN = new URLSearchParams(location.search).get("downtown") !== "0" && !(window.parent !== window && new URLSearchParams(parent.location.search).get("downtown") === "0");
const townPt = t => (ZDOWNTOWN && !WAVE.test(CUR.pid || "")) ? [t.lat, t.lon] : [t.sa ?? t.lat, t.so ?? t.lon];
function setTownNumbers() { if (!townsReady || !syncAPI()) return;
  const P = CUR.P, mode = (P && P.towns) || "numbers", isWave = WAVE.test(CUR.pid || "");
  for (const t of TL) { let txt = "", hide = isWave || mode === "none";
    if (!hide && CUR.G) { const [qa_, qo_] = townPt(t); let v = sampleAt(CUR.G, CUR.F, qa_, qo_, GL.cat);
      if (!(v === v) && CUR.G1) v = sampleAt(CUR.G1, CUR.F1, qa_, qo_, GL.cat);
      if (!(v === v)) hide = true; else if (mode === "numbers" && !GL.cat) txt = CUR.pid === "refc" && v < 5 ? "\u2013" : API.fmt(P, v); }
    if (!isWave && t.poi) { hide = false; if (t.poi !== "pass") txt = ""; }   // 12-09 PM: passes / peaks / beaches / parks never drop out for lack of a model value (name only without one; peaks, beaches, parks have no number)
    t.hide = hide; t.val = txt; if (t.el && t.txt !== txt) { t.nv.textContent = txt; t.txt = txt; } }
  if (typeof setWaveNumbers === "function" && window.__waveReady) setWaveNumbers();
  map.triggerRepaint();
}
let tzW = 0, tzH = 0, UIR = [], HDR = null;   // HDR: the title block (outside Studio) - no town dot is drawn under it
function readUI() { const o = map.getContainer().getBoundingClientRect(); { const he = document.querySelector(".hd"); if (!frame && he && he.offsetParent !== null) { const r = he.getBoundingClientRect(); const nh = { l: r.left - o.left - 4, r: r.right - o.left + 4, t: r.top - o.top - 4, b: r.bottom - o.top + 4 }; if (!HDR || Math.abs(HDR.r - nh.r) > 1 || Math.abs(HDR.b - nh.b) > 1) { HDR = nh; try { map.triggerRepaint(); } catch (e) {} } } else HDR = null; } UIR = [".hd", ".maplibregl-ctrl-group"].map(q => document.querySelector(q)).filter(e => e && e.offsetParent !== null).map(e => { const r = e.getBoundingClientRect(); return { l: r.left - o.left, r: r.right - o.left, t: r.top - o.top, b: r.bottom - o.top }; }); }
setInterval(readUI, 1000); addEventListener("resize", readUI); setTimeout(readUI, 0); addEventListener("resize", () => { try { drawStudioKey(); } catch (e) {} });
function codeOf(t, z) { const rc = rtCode(t, z); if (rc) return rc; if (t.passFrom != null && z < t.passFrom - 1e-6) { const pc = passLowCode(t, z); if (pc) return pc; } return (t.lowCode && z < 4.6 - 1e-6) ? t.lowCode : t.code; }
let gestureActive = false, moveEndTimer = 0;
window.__zoomMoving = false;
const heldGesturePointers = new Set();
let wheelGesture = false, lastWheelAt = 0;
const startGesture = () => {
  clearTimeout(moveEndTimer); moveEndTimer = 0;
  gestureActive = true; window.__zoomMoving = true;
};
const gestureDelay = () => {
  if (heldGesturePointers.size || map.isMoving()) return 300;
  if (wheelGesture) return Math.max(0, 1800 - (performance.now() - lastWheelAt), 0);
  return 0;
};
const finishGesture = () => {
  moveEndTimer = 0;
  if (!gestureActive) return;
  // A held drag/pinch is still one gesture, even when rendering stalls between events.
  const delay = gestureDelay();
  if (delay > 0) {
    moveEndTimer = setTimeout(finishGesture, delay);
    return;
  }
  gestureActive = false; window.__zoomMoving = false;
  wheelGesture = false;
  placeTowns();
  try { phonePassFix(); } catch (e) { RT.done = true; }
  try { if (typeof drawAirportPts === "function") drawAirportPts(); } catch (e) {}
  try { if (typeof drawWaveLabels === "function") drawWaveLabels(); } catch (e) {}
  window.dispatchEvent(new Event("zoomidle"));
};
const scheduleGestureEnd = () => {
  if (!gestureActive) return;
  clearTimeout(moveEndTimer);
  moveEndTimer = setTimeout(finishGesture, wheelGesture ? 1800 : 300);
};
map.on("movestart", e => { if (e && e.originalEvent) startGesture(); });
map.on("zoomstart", e => { if (e && e.originalEvent) startGesture(); });
const gestureContainer = map.getCanvasContainer();
gestureContainer.addEventListener("wheel", () => {
  wheelGesture = true; lastWheelAt = performance.now();
  startGesture();
  scheduleGestureEnd();
}, { passive: true, capture: true });
gestureContainer.addEventListener("touchstart", e => {
  wheelGesture = false;
  startGesture();
}, { passive: true, capture: true });
gestureContainer.addEventListener("pointerdown", e => {
  if (e.pointerType === "mouse" && e.button !== 0) return;
  heldGesturePointers.add(e.pointerId);
  wheelGesture = false;
}, { passive: true, capture: true });
const releaseGesturePointer = e => {
  if (!heldGesturePointers.delete(e.pointerId)) return;
  if (!heldGesturePointers.size && gestureActive) scheduleGestureEnd();
};
window.addEventListener("pointerup", releaseGesturePointer, true);
window.addEventListener("pointercancel", releaseGesturePointer, true);
const clearGesturePointers = () => {
  if (!heldGesturePointers.size) return;
  heldGesturePointers.clear();
  if (gestureActive) scheduleGestureEnd();
};
window.addEventListener("blur", clearGesturePointers);
window.addEventListener("touchend", e => { if (!e.touches.length) clearGesturePointers(); }, { passive: true, capture: true });
window.addEventListener("touchcancel", e => { if (!e.touches.length) clearGesturePointers(); }, { passive: true, capture: true });
map.on("move", () => {
  if (gestureActive && moveEndTimer) { clearTimeout(moveEndTimer); moveEndTimer = 0; }
});
map.on("moveend", scheduleGestureEnd);
function placeTowns() { if (!townsReady) return;
  if (gestureActive) {
    // 01-01-2027: freeze the visible town label set & slide offsets during active pan/pinch so labels stay 0px locked with zero flicker; full declutter runs on moveend
    for (const t of TLP) {
      if (!t.el || !t.on) continue;
      const p = map.project([t.lon, t.lat]);
      t.el.style.transform = `translate3d(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px,0)`;
    }
    return;
  }
  const c = map.getContainer(); tzW = c.clientWidth; tzH = c.clientHeight; const z = map.getZoom(), PADE = 4, V = [], taken = [];
  const UIR0 = UIR; if (KEYTOWN.length || LOWUI.length) UIR = UIR.concat(KEYTOWN.concat(LOWUI).map(r => ({ l: r[0], t: r[1], r: r[2], b: r[3] })));   // the on-map key: labels slide clear of it
  for (const t of TLP) {
    let show = false;
    if (!t.hide && z >= (t.lowZ ?? t.minZ) - 1e-6 && !(t.pz && z < t.pz - 1e-6)) {
      const p = map.project([t.lon, t.lat]);
      if (KEYTOWN.some(r => p.x >= r[0] && p.x <= r[2] && p.y >= r[1] + 4 && p.y <= r[3]) || LOWUI.some(r => p.x >= r[0] - 3 && p.x <= r[2] && p.y >= r[1] - 3 && p.y <= r[3] + 3)) { if (t.el && t.on) { t.el.classList.remove("on"); t.on = false; t.el.style.transform = "translate3d(-9999px,0,0)"; } continue; }   // a town under the on-map key is not drawn (the Studio frames stop towns above the key)
      if (HDR && p.x >= HDR.l && p.x <= HDR.r && p.y >= HDR.t && p.y <= HDR.b) { if (t.el && t.on) { t.el.classList.remove("on"); t.on = false; t.el.style.transform = "translate3d(-9999px,0,0)"; } continue; }   // a town under the title block is not drawn (outside Studio)
      if (p.x >= 0 && p.x <= tzW && p.y >= 0 && p.y <= tzH) {
        if (!t.el) { mkTown(t); t.nv.textContent = t.val || ""; t.txt = t.val; }
        const code = codeOf(t, z); if (t.curCode !== code) { t.curCode = code; const [ax, ay] = ANCH[code](t.w, t.o), lf = code === "l" || code === "al" || code === "bl" || code === "a2l" || code === "b2l", ct = code === "a" || code === "b" || code === "a2" || code === "b2";
          t.lab.style.top = (ay + adjY(code, hOf(t))) + "px"; t.lab.style.left = lf ? "" : (ct ? "0px" : ax + "px"); t.lab.style.right = lf ? (-(ax + t.w)) + "px" : ""; t.lab.style.setProperty("--cx", ct ? "-50%" : "0%"); }
        const [dx, dy] = ANCH[code](t.w, t.o); let sx = 0, sy = 0;   // keep the whole label inside the frame: shift it (name and number together) instead of clipping it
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
        if (HDR && inR(x0 + sx, y0 + sy, t.w, TH, HDR, 0)) { show = false; } else { V.push({ t, p, x0: x0 + sx, y0: y0 + sy, sx, sy }); show = true; }   // outside Studio a label that still touches the title block after sliding is not drawn
      }
    }
    if (t.el && show !== t.on) { t.el.classList.toggle("on", show); t.on = show; if (!show) t.el.style.transform = "translate3d(-9999px,0,0)"; }
  }
  // Labels shifted at a frame edge can land on a neighbour: nudge them up / down by a line (still attached to their dot) before they would overlap.
  const hitR = (a, b) => a.x0 < b.x0 + b.t.w + 2 && b.x0 < a.x0 + a.t.w + 2 && a.y0 < b.y0 + TH + 1 && b.y0 < a.y0 + TH + 1;
  for (const v of V) {
    if (taken.some(o => hitR(v, o)) && !(RT.sides && RT.sides.has(v.t) && map.getZoom() < ZPASS + 0.3)) {   // 12-17 phone: a pass placed by phonePassFix already has a checked side; do not nudge it onto a neighbour
      const y00 = v.y0, base = v.sy;
      for (const k of [1, -1, 2, -2, 3, -3]) { const ny = y00 + k * (TH + 2); if (ny < PADE || ny + TH > tzH - PADE || UIR.some(R => v.x0 < R.r + 2 && v.x0 + v.t.w > R.l - 2 && ny < R.b + 2 && ny + TH > R.t - 2)) continue; v.y0 = ny; if (!taken.some(o => hitR(v, o))) { v.sy = base + k * (TH + 2); break; } v.y0 = y00; }
    }
    taken.push(v);
    const t = v.t; t.el.style.transform = `translate3d(${v.p.x.toFixed(1)}px,${v.p.y.toFixed(1)}px,0)`;
    if (RT.off && RT.sides && RT.sides.has(v.t) && map.getZoom() < ZPASS + 0.3) { const f = RT.off.get(v.t); if (f) { v.sx += f[0]; v.sy += f[1]; } }   // 12-17 landscape phone: small slide chosen by phonePassFix
    if (v.sx !== t.sx || v.sy !== t.sy) { t.lab.style.setProperty("--dx", v.sx + "px"); t.lab.style.setProperty("--dy", v.sy + "px"); t.sx = v.sx; t.sy = v.sy; }
  }
  UIR = UIR0;
}
// 12-17 (Benjamin, phone): final pass-label placement at the whole-state view, done on screen (CSS px) once the title block and colour key are laid out,
// because the title block has no size yet when the label layout runs. Picks a side for each of the 8 named passes together: free of the drawn town labels,
// each other, the title block, the colour key and the zoom buttons; towns are never moved. Uses the farther stacked positions only if needed.
// vertical placement of a label of height h instead of TH: side labels stay centred on the marker, labels above keep their bottom edge, labels below their top edge
const hOf = t => PSL < 1 && t.poi === "pass" && POI_NAMED.test(t.n) ? THP : TH;
const adjY = (code, h) => h === TH ? 0 : /^(r|l)$/.test(code) ? (TH - h) / 2 : /^(a|ar|al|a2|a2r|a2l)$/.test(code) ? TH - h : 0;
RT = { done: false, sides: null, tries: 0, redos: 0, sig: null };
const ORDER_RT = ORDER.concat(["a2", "b2", "a2r", "a2l", "b2r", "b2l"]);
function phonePassFix() { if (!townsReady) return;
  if ((RT.done && !RT.sides) || !(ZPASS < ZTOWN - 1e-6)) return;
  const z = map.getZoom();
  if (Math.abs(z - ZPASS) > 0.05 || !HDR || ++RT.tries > 600) { if (RT.tries > 600) RT.done = true; return; }
  const named = TL.filter(t => t.poi === "pass" && POI_NAMED.test(t.n));
  if (RT.sides && Math.abs(z - ZPASS) <= 0.05) {
    // the title block / key can still grow after the first placement (web font, product title): redo it when they change
    const sig = [HDR.l, HDR.t, HDR.r, HDR.b].concat(KEYTOWN.flat()).map(v => Math.round(v)).join(",");
    if (sig === RT.sig) return;
    // 12-18 phone perf: an hour step only changes the title text, so the title block width moves by a few px (144 -> 147).
    // That is not a layout change: keep the placement (after a pan a redo could not find a clean layout and searched 300,000
    // combinations twice, freezing the map for seconds). A real change (font swap, rotation, product with a different key) still redoes it.
    const hv = [HDR.l, HDR.t, HDR.r, HDR.b].concat(KEYTOWN.flat()), pv = RT.hv || [];
    const small = pv.length === hv.length && hv.every((v, i) => Math.abs(v - pv[i]) <= 6);
    if (small) { RT.sig = sig; return; }
    if (++RT.redos < 6) { RT.done = false; RT.sides = null; } else return;
  } else if (RT.done) return;
  if (!named.every(t => t.el || t.code)) return;
  for (const t of named) if (!t.el && t.code) mkTown(t);
  const o = map.getContainer().getBoundingClientRect(), W = map.getContainer().clientWidth, H = map.getContainer().clientHeight;
  const labBox = e => { const r = e.querySelector(".lab").getBoundingClientRect(); return [r.left - o.left, r.top - o.top, r.right - o.left, r.bottom - o.top]; };
  const towns = [];
  for (const t of TL) if (!named.includes(t) && t.el && t.on) towns.push(labBox(t.el));
  const ui = [[HDR.l, HDR.t, HDR.r, HDR.b]];
  for (const q of KEYTOWN.concat(LOWUI)) if (q && q[2] > q[0]) ui.push([q[0], q[1], q[2], q[3]]);
  const zb = document.querySelector(".maplibregl-ctrl-group"); if (zb && zb.offsetParent !== null) { const r = zb.getBoundingClientRect(); ui.push([r.left - o.left, r.top - o.top, r.right - o.left, r.bottom - o.top]); }
  const inFrame = named.filter(t => { const p = map.project([t.lon, t.lat]); return p.x >= 0 && p.x <= W && p.y >= 0 && p.y <= H; });
  const PADB = 1.5;
  const box = (t, q) => { const c = q.c !== undefined ? q.c : q; const ox = q.ox || 0, oy = q.oy || 0; const p = map.project([t.lon, t.lat]); const [dx, dy] = ANCH[c](t.w, t.o); const h = hOf(t), y0 = p.y + dy + adjY(c, h) + oy; return [p.x + dx + ox - PADB, y0 - PADB, p.x + dx + ox + t.w + PADB, y0 + h + PADB]; };
  // landscape phone: a pass label may also slide a little away from its side position to find free room
  const SH = PSL < 1 ? [[0, 0]] : [[0, 0]];
  if (PSL < 1) for (const ox of [-24, -18, -12, -6, 0, 6, 12, 18, 24]) for (const oy of [-15, -10, -5, 0, 5, 10, 15]) if (ox || oy) SH.push([ox, oy]);
  const ov = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
  const area = (a, b) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  const markers = inFrame.map(t => { const p = map.project([t.lon, t.lat]); return [p.x - 3, p.y - 3, p.x + 3, p.y + 3]; });
  const townDots = [];
  for (const t of TL) if (!named.includes(t) && t.el && t.on) { const p = map.project([t.lon, t.lat]); townDots.push([p.x - 4, p.y - 4, p.x + 4, p.y + 4]); }
  const solve = list => {
    let best = null, nodes = 0; const placed = [];
    const self = (t, c, k) => { const b = box(t, c); let cc = PSL < 1 && c.ox !== undefined ? 0.02 * (Math.abs(c.ox) + Math.abs(c.oy)) : 0;
      for (const q of towns) if (ov(b, q)) cc += 6 * area(b, q) + 400;
      for (const q of townDots) if (ov(b, q)) cc += 200;
      for (const q of ui) if (ov(b, q)) cc += 5 * area(b, q) + 500;
      if (b[0] < 2 || b[1] < 2 || b[2] > W - 2 || b[3] > H - 2) cc += 800;
      for (const q of placed) if (ov(b, q)) cc += area(b, q) + 150;
      markers.forEach((m, j) => { if (j !== k && ov(b, m)) cc += 80; });
      return cc; };
    const tS = performance.now(); let over = false;   // 12-18 phone perf: strict budget so the search can never lock the main thread
    const rec = (k, cost) => {
      if (best && cost >= best.cost) return;
      if (over) return;
      if (++nodes > 300000) return;
      if (nodes > 1500 && (nodes & 63) === 0 && performance.now() - tS > 30) { over = true; RT.cut = (RT.cut || 0) + 1; return; }
      if (k === inFrame.length) { best = { cost, pick: placed.slice() .map(x => x.c) }; return; }
      const t = inFrame[k];
      const scored = list.map(c => [self(t, c, k), c]).sort((a, b) => a[0] - b[0]);
      for (const [cc, c] of scored) { placed.push(Object.assign(box(t, c), { c })); rec(k + 1, cost + cc); placed.pop(); if (best && best.cost < 0.5) return; }
    };
    rec(0, 0);
    if (!best) {   // budget ran out before any full layout: greedy, most constrained pass first (same cost rules)
      const left = new Set(inFrame.map((_, k) => k)), pick = [];
      while (left.size) { let bk = -1, bc = null, bs = Infinity;
        for (const k of left) { let lk = Infinity, lq = null; for (const c of list) { placed.length = 0; for (const x of pick) placed.push(x); const cc = self(inFrame[k], c, k); if (cc < lk) { lk = cc; lq = c; } }
          if (lk < bs) { bs = lk; bc = lq; bk = k; } }
        placed.length = 0; for (const x of pick) placed.push(x); pick.push(Object.assign(box(inFrame[bk], bc), { c: bc })); left.delete(bk); }
      placed.length = 0;
      best = { cost: Infinity, pick: pick.map(x => x.c) };
    }
    return best;
  };
  const withSh = list => { const out = []; for (const [ox, oy] of SH) for (const c of list) out.push({ c, ox, oy }); return out; };
  let best;
  if (PSL < 1) {
    // landscape phone: 8 passes x ~900 candidate positions (sides + small slides). Greedy seed (most constrained pass first), then depth-first
    // repair that only branches on the passes involved in a clash; bounded so it never stalls the map.
    const all = withSh(ORDER_RT), N = inFrame.length;
    const boxes = inFrame.map(t => all.map(q => Object.assign(box(t, q), { c: q })));
    const statCost = (k, b) => { let cc = 0.02 * (Math.abs(b.c.ox) + Math.abs(b.c.oy));
      for (const q of towns) if (ov(b, q)) cc += 6 * area(b, q) + 400;
      for (const q of townDots) if (ov(b, q)) cc += 200;
      for (const q of ui) if (ov(b, q)) cc += 5 * area(b, q) + 500;
      if (b[0] < 2 || b[1] < 2 || b[2] > W - 2 || b[3] > H - 2) cc += 800;
      markers.forEach((m, j) => { if (j !== k && ov(b, m)) cc += 80; });
      return cc; };
    const SC = boxes.map((bs, k) => bs.map(b => statCost(k, b)));
    const pick = new Array(N).fill(0);
    const pairCost = (k, i, j, m) => ov(boxes[k][i], boxes[j][m]) ? area(boxes[k][i], boxes[j][m]) + 150 : 0;
    const total = () => { let cc = 0; for (let k = 0; k < N; k++) { cc += SC[k][pick[k]]; for (let j = 0; j < k; j++) cc += pairCost(k, pick[k], j, pick[j]); } return cc; };
    const clash = k => { if (SC[k][pick[k]] >= 0.5) return true; for (let j = 0; j < N; j++) if (j !== k && pairCost(k, pick[k], j, pick[j])) return true; return false; };
    // greedy seed
    const left = new Set(inFrame.map((_, k) => k));
    while (left.size) { let bk = -1, bi = 0, bc = Infinity, bn = Infinity;
      for (const k of left) { let lk = Infinity, li = 0, cnt = 0;
        for (let i = 0; i < all.length; i++) { let cc = SC[k][i]; for (let j = 0; j < N; j++) if (!left.has(j) && j !== k) cc += pairCost(k, i, j, pick[j]); if (cc < 0.5) cnt++; if (cc < lk) { lk = cc; li = i; } }
        if (cnt < bn || (cnt === bn && lk < bc)) { bn = cnt; bc = lk; bk = k; bi = li; } }
      pick[bk] = bi; left.delete(bk); }
    let bestPick = pick.slice(), bestCost = total(), steps = 0; const tL = performance.now();
    const dfs = (depth = 0) => {
      if (depth > 7) return;
      if (bestCost < 0.5 || ++steps > 60000) return;
      if (steps > 400 && (steps & 63) === 0 && performance.now() - tL > 30) return;   // 12-18 phone perf: time budget
      let k = -1; for (let q = 0; q < N; q++) if (clash(q)) { k = q; break; }
      if (k < 0) { const c = total(); if (c < bestCost) { bestCost = c; bestPick = pick.slice(); } return; }
      const old = pick[k], opts = [];
      for (let i = 0; i < all.length; i++) { let cc = SC[k][i]; for (let j = 0; j < N; j++) if (j !== k) cc += pairCost(k, i, j, pick[j]); opts.push([cc, i]); }
      opts.sort((x, y) => x[0] - y[0]);
      const c0 = total();
      for (const [cc, i] of opts.slice(0, 40)) { if (i === old) continue; pick[k] = i; const c = total(); if (c < bestCost) { bestCost = c; bestPick = pick.slice(); } if (c < c0 + 0.5) dfs(depth + 1); if (bestCost < 0.5 || steps > 60000) break; }
      pick[k] = old;
    };
    if (bestCost >= 0.5) dfs();
    best = { cost: bestCost, pick: bestPick.map(i => all[i]) };
  } else {
    best = solve(withSh(ORDER));
    if (!best || best.cost >= 0.5) { const b2 = solve(withSh(ORDER_RT)); if (b2 && (!best || b2.cost < best.cost)) best = b2; }
  }
  RT.done = true;
  RT.sig = [HDR.l, HDR.t, HDR.r, HDR.b].concat(KEYTOWN.flat()).map(v => Math.round(v)).join(",");
  RT.hv = [HDR.l, HDR.t, HDR.r, HDR.b].concat(KEYTOWN.flat());
  if (!best) return;
  // 12-25: portrait phone whole-state view. The side search adds a flat penalty for any touch, so a corner clip
  // (Tacoma / Snoqualmie Pass, about 2.5 x 0.8 px) can win over another existing side whose boxes only graze
  // by <= 0.5 px, which the label guard allows. If the chosen pass label overlaps a drawn label by more than
  // 0.5 px on both axes, switch that pass to another existing side that does not. The marker stays on the pass.
  if (PSL >= 1 && best.pick.length === inFrame.length) {
    const raw = (t, q) => { const c = q.c !== undefined ? q.c : q; const ox = q.ox || 0, oy = q.oy || 0; const p = map.project([t.lon, t.lat]); const [dx, dy] = ANCH[c](t.w, t.o); const h = hOf(t), y0 = p.y + dy + adjY(c, h) + oy; return [p.x + dx + ox, y0, p.x + dx + ox + t.w, y0 + h]; };
    const hit = (a, b) => (Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > 0.5) && (Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > 0.5);
    const picks = best.pick.slice();
    for (let k = 0; k < inFrame.length; k++) {
      const t = inFrame[k];
      const others = towns.concat(inFrame.map((o, j) => j === k ? null : raw(o, picks[j])).filter(Boolean));
      if (!others.some(q => hit(raw(t, picks[k]), q))) continue;
      let repl = null;
      for (const c of ORDER_RT) {
        const q = { c, ox: 0, oy: 0 };
        const b = raw(t, q);
        if (b[0] < 2 || b[1] < 2 || b[2] > W - 2 || b[3] > H - 2) continue;
        if (ui.some(u => hit(b, u))) continue;
        if (others.some(o => hit(b, o))) continue;
        repl = q; break;
      }
      if (repl) picks[k] = repl;
    }
    best = { cost: best.cost, pick: picks };
  }
  RT.sides = new Map(inFrame.map((t, k) => [t, best.pick[k].c]));
  RT.off = new Map(inFrame.map((t, k) => [t, [best.pick[k].ox || 0, best.pick[k].oy || 0]]));
  RT.cost = best.cost;
  for (const t of inFrame) { t.curCode = null; if (t.passFrom == null) t.passFrom = ZTOWN; if (!t.code) t.code = best.pick[inFrame.indexOf(t)]; t.lowZ = Math.min(t.lowZ ?? Infinity, ZPASS); }
  map.triggerRepaint();
}
const rtCode = (t, z) => RT.sides && z < ZPASS + 0.3 ? RT.sides.get(t) : null;
map.on("render", () => { placeTowns(); if (!gestureActive) { try { phonePassFix(); } catch (e) { RT.done = true; } } });
window.__townsMissing = () => TL.filter(t => t.req && !t.on && map.getBounds().contains([t.lon, t.lat])).map(t => t.n + (t.code ? " (minZ " + t.minZ.toFixed(1) + ")" : " (never placed)"));
window.__townInfo = n => TL.filter(t => t.n === n).map(t => ({ n: t.n, code: t.code, minZ: t.minZ, hide: t.hide, fz: t.fz, el: !!t.el, on: t.on, forced: t.forced }));   // test hook
window.__moreState = () => TL.filter(t => t.sm).map(t => ({ n: t.n, on: !!t.on, minZ: t.code ? +t.minZ.toFixed(2) : null, fz: t.fz, lat: t.lat, lon: t.lon }));   // test hook
window.__poiState = () => TL.filter(t => t.poi).map(t => ({ n: t.n, poi: t.poi, on: !!t.on, minZ: t.code ? +t.minZ.toFixed(2) : null, lat: t.lat, lon: t.lon, hide: !!t.hide }));   // test hook
window.__towns = () => TLP.filter(t => t.on).map(t => ({ n: t.n, text: t.lab.textContent, ap: t.ap, x: t.el.getBoundingClientRect().x, y: t.el.getBoundingClientRect().y }));
// 12-27 instant-load perf: roads/shields start right after first weather paint (with a 1.5s fallback) so they never delay the first frame
const launchRoads = () => {
  if (launchRoads.done) return;
  // 01-01-2027: roads and shields now draw on the main map. Starting them during the first seconds
  // makes early hour swaps wait behind road tile parsing and symbol placement. Hold them until the
  // first weather frame is at least 5 s old and hour changes have been quiet, but never past 9 s.
  const firstT = window.__zoomCommit && window.__zoomCommit.t;
  const now = performance.now();
  if (firstT) {
    const sinceFirst = now - firstT;
    const quiet = now - lastApplyT;
    if (sinceFirst < 9000 && (sinceFirst < 5000 || quiet < 450)) {
      if (!launchRoads.timer) launchRoads.timer = setTimeout(() => { launchRoads.timer = 0; launchRoads(); }, 200);
      return;
    }
  } else if (now < 9000) {
    if (!launchRoads.timer) launchRoads.timer = setTimeout(() => { launchRoads.timer = 0; launchRoads(); }, 200);
    return;
  }
  launchRoads.done = true;
  // ---- 12-10 (Benjamin: roads / city names missing across the country, vertical Studio frame without roads, thinner road lines):
  // roads + shields come from nationwide tiles (data/us/t_<x>_<y>.json, 6 x 4 degrees, Census TIGER 2024 primary roads: Interstates, US routes, state highways + shields placed along
  // them) loaded as the map moves, with retry; Interstates alone from data/us/roads_over.json when zoomed far out. Visibility depends on the ground span per frame width
  // (ZADJ), so a 1080-wide vertical frame and a 1920-wide 16:9 frame show the same roads at the same span; nothing is hidden for being zoomed out "wider than the state" any more.
  const initRoads = async () => {
    // 12-11 AM (Benjamin: pan around the globe both ways): on a wrapped world copy the bounds come back shifted by +-360; bring them back to -180..180
    const nwb = b => { const w = b.getWest(), k = Math.floor((w + 180) / 360) * 360; return k ? { getWest: () => w - k, getEast: () => b.getEast() - k, getSouth: () => b.getSouth(), getNorth: () => b.getNorth() } : b; };
    const RS = frame === "916" ? 1920 / 1600 : frame === "169" ? 1920 / 1600 : Math.max(0.6, Math.max(innerWidth, innerHeight) / 1600);
    const ZADJ = Math.log2(1920 / Math.max(360, innerWidth)), zv = z => z - ZADJ;   // frame-normalised zoom thresholds
    window.__roadZ = { ZADJ, I: zv(3.6), T: zv(5.0), US: zv(6.0), ST: zv(6.7) };
    const rCache = SHR.roads || (SHR.roads = new Map());
    const fjShared = (u, o) => { if (rCache.has(u)) { const p = rCache.get(u); rCache.delete(u); rCache.set(u, p); return p; } const p = fj(u, o); p.catch(() => { if (rCache.get(u) === p) rCache.delete(u); }); rCache.set(u, p); while (rCache.size > 60) rCache.delete(rCache.keys().next().value); return p; };
    const [over, TI, SI] = await Promise.all([fjShared("data/us/roads_over.json" + RDV), fjShared("data/us/index.json" + RDV), fjShared("shields/shields_index.json" + RDV)]);
    if (!mapLoaded && !map.isStyleLoaded()) await new Promise(r => map.once("style.load", r));
    map.on("resize", () => { if (window.__roadEnsure) window.__roadEnsure(); if (window.__roadEnsureWA) window.__roadEnsureWA(); });
    if (!map.getSource("rds-over")) map.addSource("rds-over", { type: "geojson", data: over, tolerance: 0.4 });
    if (!map.getSource("rds")) map.addSource("rds", { type: "geojson", data: { type: "FeatureCollection", features: [] }, tolerance: 0.2 });
    // thinner lines (12-10): Interstates 2.3, US routes 1.5, state routes 1.15 (core) with a 1.6 casing; a little finer still when zoomed far out
    const W = (w, zlo) => zlo >= zv(7.5) ? w * RS : ["interpolate", ["linear"], ["zoom"], zlo, 0.55 * w * RS, zv(7.5), w * RS];
    const clsF = cls => ["==", ["get", "cls"], cls];
    const minorF = [">=", ["coalesce", ["get", "rank"], 0], 9];
    // 12-27: other Census secondary roads (county and named roads) appear from zoom 8, as in Washington; numbered highways keep their existing zooms.
    const spec = [["secondary", 1.15, zv(8.0), ["all", clsF("state"), minorF]], ["state", 1.15, zv(6.7), ["all", clsF("state"), ["!", minorF]]], ["us", 1.5, zv(6.0), ["all", clsF("us"), [">", ["get", "rank"], 1]]], ["usmain", 1.5, zv(5.0), ["all", clsF("us"), ["<=", ["get", "rank"], 1]]], ["interstate", 2.3, zv(5.0), ["all", clsF("interstate")]]];
    for (const [id, w, zlo, flt] of spec) {
      if (!map.getLayer("rds-" + id + "-casing")) map.addLayer({ id: "rds-" + id + "-casing", type: "line", source: "rds", filter: flt, layout: { "line-join": "round", "line-cap": "round" }, minzoom: zlo, paint: { "line-color": "rgba(18,20,26,0.92)", "line-width": W(w + 1.6, zlo) } });
      if (!map.getLayer("rds-" + id)) map.addLayer({ id: "rds-" + id, type: "line", source: "rds", filter: flt, layout: { "line-join": "round", "line-cap": "round" }, minzoom: zlo, paint: { "line-color": id === "interstate" ? "rgb(196,200,210)" : "rgb(168,172,182)", "line-width": W(w, zlo) } });
    }
    if (!map.getLayer("rds-ov-casing")) map.addLayer({ id: "rds-ov-casing", type: "line", source: "rds-over", layout: { "line-join": "round", "line-cap": "round" }, minzoom: zv(3.6), maxzoom: zv(5.0), paint: { "line-color": "rgba(18,20,26,0.92)", "line-width": W(3.9, zv(3.6)) } });
    if (!map.getLayer("rds-ov")) map.addLayer({ id: "rds-ov", type: "line", source: "rds-over", layout: { "line-join": "round", "line-cap": "round" }, minzoom: zv(3.6), maxzoom: zv(5.0), paint: { "line-color": "rgb(196,200,210)", "line-width": W(2.3, zv(3.6)) } });
    // shields: fixed points along each route; MapLibre's own collision keeps them from piling up (fewer when zoomed out, more as you zoom in), images load on demand
    const SHK = 0.7;
    if (!map.getSource("shd")) map.addSource("shd", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    if (!map.getLayer("shd")) map.addLayer({ id: "shd", type: "symbol", source: "shd", minzoom: zv(5.4), layout: { "icon-image": ["get", "icon"], "icon-allow-overlap": false, "icon-ignore-placement": false, "icon-padding": 14, "icon-optional": true,
      "symbol-sort-key": ["get", "o"] },
      paint: { "icon-opacity": 0.5 },   // 12-11 AM (Benjamin: road signs "make it 50% transparent")
      filter: ["any", ["==", ["get", "cls"], "interstate"], ["all", ["==", ["get", "cls"], "us"], [">=", ["zoom"], zv(6.2)]], ["all", ["==", ["get", "cls"], "state"], [">=", ["zoom"], zv(7.4)]]] });
    const imgBusy = new Set();
    map.on("styleimagemissing", e => { const id = e.id; if (!id.startsWith("sh-") || imgBusy.has(id)) return; imgBusy.add(id); const k = id.slice(3), meta = (SI.files || {})[k]; if (!meta) return;
      const img = new Image(); let n = 0;
      const tryLoad = () => { img.onload = () => { const inner = (meta.cls === "state" ? 22 : 26) * RS * SHK, sc = inner / ((SI.inner || {})[meta.cls] || 96);
          try { if (!map.hasImage(id)) map.addImage(id, img, { pixelRatio: 1 / sc }); } catch (err) { /* map gone */ } };
        img.onerror = () => { if (++n < 5) setTimeout(tryLoad, 400 * 2 ** n); };
        img.src = "shields/" + k + ".png?v=20261210sh2"; };
      tryLoad(); });
    // tiles: the ones around the view (+ one ring), kept in memory (at most 30), rebuilt into the sources when one arrives
    const T = new Map(), want = new Set(), busy = new Set(); let dirty = false, seq = 0;
    const CLS = { i: "interstate", u: "us", s: "state" }, ORD = { interstate: 0, us: 1, state: 2 };
    let SHALL = []; const SHSEP = 1.3;
    let minorOn = false;
    const rebuild = () => { dirty = false; const rf = [], sf = []; minorOn = map.getZoom() >= zv(7.8);
      for (const [, t] of T) { for (const r of t.r) { if (r.c === "s" && r.k >= 9 && !minorOn) continue; rf.push({ type: "Feature", properties: { cls: CLS[r.c], ref: r.f, rank: r.k }, geometry: { type: "LineString", coordinates: r.p } }); }
        for (const q of t.s) { const k = q[1], m = (SI.files || {})[k]; if (m) sf.push({ type: "Feature", properties: { icon: "sh-" + k, cls: CLS[q[0]], o: ORD[CLS[q[0]]], rt: q[0] + ":" + k }, geometry: { type: "Point", coordinates: [q[2], q[3]] } }); } }
      SHALL = sf; placeShields();
      try { map.getSource("rds").setData({ type: "FeatureCollection", features: rf }); } catch (e) { /* map gone */ }
      window.__roadInfo = { tiles: T.size, lines: rf.length, shields: sf.length, placed: window.__shieldPlaced }; };
    // 12-11 AM (Benjamin: "the road signs don't need to be repeated so often, just one highway label within a view is fine"): per route, keep the shield points at least
    // SHSEP screen px apart (about 1.3 frame widths, so a route shows about once per view), preferring points inside the view and nearest its centre; recomputed when the map settles.
    const placeShields = () => { if (!map.getSource("shd")) return; const W = map.getContainer().clientWidth || innerWidth, H = map.getContainer().clientHeight || innerHeight, sep = SHSEP * Math.hypot(W, H);
      const by = new Map(); for (const f of SHALL) { const a = by.get(f.properties.rt) || []; a.push(f); by.set(f.properties.rt, a); }
      const out = [];
      for (const [, arr] of by) { const cand = arr.map(f => { const p = map.project(f.geometry.coordinates), inb = p.x >= -20 && p.x <= W + 20 && p.y >= -20 && p.y <= H + 20;
          return { f, p, inb, d: Math.hypot(p.x - W / 2, p.y - H / 2) }; }).sort((a, b) => (b.inb - a.inb) || (a.d - b.d));
        const kept = []; for (const c of cand) { if (kept.every(k => Math.hypot(k.p.x - c.p.x, k.p.y - c.p.y) >= sep)) kept.push(c); }
        for (const c of kept) out.push(c.f); }
      try { map.getSource("shd").setData({ type: "FeatureCollection", features: out }); } catch (e) { /* map gone */ } window.__shieldPlaced = out.length; };
    let rt = 0; const schedRebuild = () => { dirty = true; clearTimeout(rt); rt = setTimeout(() => { rt = 0; if (dirty) rebuild(); }, busy.size ? 180 : 30); };
    const loadTile = async key => { if (T.has(key) || busy.has(key)) return; busy.add(key);
      try { const t = await fjShared(`data/us/t_${key}.json` + RDV, { tries: 8 }); T.set(key, t); t.at = ++seq; }
      catch (e) { setTimeout(ensure, 4000); } finally { busy.delete(key); if (T.has(key)) schedRebuild(); } };
    const syncMinor = () => { if ((map.getZoom() >= zv(7.8)) !== minorOn) { dirty = true; rebuild(); } };
    map.on("zoomend", syncMinor);
    const ensure = () => { const z = map.getZoom(); syncMinor(); if (z < zv(4.8)) return; const b = nwb(map.getBounds()), dx = (b.getEast() - b.getWest()) * 0.25, dy = (b.getNorth() - b.getSouth()) * 0.25;
      const x0 = Math.floor((b.getWest() - dx - TI.lon0) / TI.tw), x1 = Math.floor((b.getEast() + dx - TI.lon0) / TI.tw), y0 = Math.floor((b.getSouth() - dy - TI.lat0) / TI.th), y1 = Math.floor((b.getNorth() + dy - TI.lat0) / TI.th);
      want.clear(); for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) { const k = x + "_" + y; if (TI.tiles[k]) want.add(k); }
      for (const k of want) { if (T.has(k)) T.get(k).at = ++seq; else loadTile(k); }
      if (T.size > 30) { const old = [...T].filter(([k]) => !want.has(k)).sort((a, b) => a[1].at - b[1].at).slice(0, T.size - 30); for (const [k] of old) T.delete(k); dirty = true; setTimeout(() => dirty && rebuild(), 30); } };
    window.__roadEnsure = ensure; map.on("moveend", ensure); map.on("zoomend", ensure); ensure();
    let sht = 0; map.on("moveend", () => { clearTimeout(sht); sht = setTimeout(placeShields, 60); });
    // ---- 12-10 PM (Benjamin: "a lot of roads aren't loading when I zoom in"): the numbered layer above only has Interstates / US / state routes, so county roads, the Mountain Loop Highway,
    // forest roads and streets had nothing to draw at any zoom. Washington now also has secondary roads (S1200, 1 degree tiles, from zoom 8) and local / rural roads + 4WD trails (S1400 / S1500,
    // 0.125 degree tiles, from zoom 10.5): data/us/wa (tools/fast/zoom_us_build/wa_roads_build.py, Census TIGER 2024). Same frame-normalised zoom thresholds as the numbered roads.
    (async () => { try { const WI = await fj("data/us/wa/index.json" + RDV, { tries: 6 }), Q = WI.q || 1e5, MT = new Map(), mwant = new Set(), mbusy = new Set(); let mseq = 0, mdirty = false;
      if (!map.getSource("rdm")) map.addSource("rdm", { type: "geojson", data: { type: "FeatureCollection", features: [] }, tolerance: 0.3 });
      const MW = (w, z0, z1, w1) => ["interpolate", ["linear"], ["zoom"], z0, w * RS, z1, w1 * RS], first = "rds-state-casing";
      const L2 = [["loc", "l", zv(12.0), 0.5, 1.15, 138, 0.5], ["sec", "s", zv(8.0), 0.8, 1.5, 152, 1.0]];   // 12-11 AM (Benjamin: smallest roads "don't all appear unless I am super zoomed in"): local / residential from 12.0 (map max zoom 12.5), was 10.4
      for (const [id, c, zlo, w0, w1, g, cw] of L2) {
        if (!map.getLayer("rdm-" + id + "-casing")) map.addLayer({ id: "rdm-" + id + "-casing", type: "line", source: "rdm", filter: ["==", ["get", "c"], c], layout: { "line-join": "round", "line-cap": "round" }, minzoom: zlo, paint: { "line-color": "rgba(18,20,26,0.6)", "line-width": MW(w0 + cw, zlo, zv(12.5), w1 + cw) } }, first);
        if (!map.getLayer("rdm-" + id)) map.addLayer({ id: "rdm-" + id, type: "line", source: "rdm", filter: ["==", ["get", "c"], c], layout: { "line-join": "round", "line-cap": "round" }, minzoom: zlo, paint: { "line-color": `rgb(${g},${g + 4},${g + 14})`, "line-width": MW(w0, zlo, zv(12.5), w1) } }, first); }
      const mrebuild = () => { mdirty = false; const fs = [];
        for (const [, t] of MT) { const [ox, oy] = t.o; for (const d of t.d) { const co = []; let x = d[0], y = d[1]; co.push([ox + x / Q, oy + y / Q]); for (let i = 2; i < d.length; i += 2) { x += d[i]; y += d[i + 1]; co.push([ox + x / Q, oy + y / Q]); }
            fs.push({ type: "Feature", properties: { c: t.c }, geometry: { type: "LineString", coordinates: co } }); } }
        try { map.getSource("rdm").setData({ type: "FeatureCollection", features: fs }); } catch (e) { /* map gone */ } window.__roadInfoWA = { tiles: MT.size, lines: fs.length }; };
      const mload = async (c, k) => { const key = c + "_" + k; if (MT.has(key) || mbusy.has(key)) return; mbusy.add(key);
        try { const d = await fjShared(`data/us/wa/${key}.json` + RDV, { tries: 8 }), n = WI[c].n, [ix, iy] = k.split("_").map(Number); MT.set(key, { c, d, o: [ix / n - 180, iy / n], at: ++mseq }); mdirty = true; }
        catch (e) { setTimeout(mensure, 4000); } finally { mbusy.delete(key); if (mdirty) { clearTimeout(mload._t); mload._t = setTimeout(() => { mload._t = 0; if (mdirty) mrebuild(); }, mbusy.size ? 180 : 40); } } };
      const mensure = () => { const z = map.getZoom(), b = nwb(map.getBounds()), dx = (b.getEast() - b.getWest()) * 0.2, dy = (b.getNorth() - b.getSouth()) * 0.2; mwant.clear();
        for (const [c, zlo] of [["s", zv(7.9)], ["l", zv(11.9)]]) { if (z < zlo) continue; const n = WI[c].n, T_ = WI[c].tiles;
          const x0 = Math.floor((b.getWest() - dx + 180) * n), x1 = Math.floor((b.getEast() + dx + 180) * n), y0 = Math.floor((b.getSouth() - dy) * n), y1 = Math.floor((b.getNorth() + dy) * n);
          if ((x1 - x0 + 1) * (y1 - y0 + 1) > 400) continue;
          for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) { const k = x + "_" + y; if (T_[k]) { mwant.add(c + "_" + k); if (MT.has(c + "_" + k)) MT.get(c + "_" + k).at = ++mseq; else mload(c, k); } } }
        const cap = [...MT].filter(([k]) => !mwant.has(k)); if (MT.size > 60 && cap.length) { cap.sort((a, b2) => a[1].at - b2[1].at); for (const [k] of cap.slice(0, Math.min(cap.length, MT.size - 60))) MT.delete(k); mdirty = true; setTimeout(() => mdirty && mrebuild(), 40); } };
      window.__roadEnsureWA = mensure; map.on("moveend", mensure); map.on("zoomend", mensure); mensure();
    } catch (e) { window.__loadErr = "wa roads: " + (e && e.message); } })();
    window.__shieldInfo = () => ({ n: (window.__roadInfo || {}).shields || 0, RS, z: map.getZoom() });
    window.__roadsOK = true;
  };
  (async () => { for (let i = 0; i < 6; i++) { try { await initRoads(); return; } catch (e) { window.__loadErr = "roads: " + (e && e.message); await sleep(1500 * (i + 1)); } } })();
};
window.__startRoads = launchRoads;
if (window.__zoomCommit) setTimeout(launchRoads, 30);
else { startRoadsOnce = launchRoads; setTimeout(function later(n = 0) {
  let wait = false; try { const z0 = API && API.state(); wait = !!(z0 && syncOn(z0.pid) && n < 12 && (!window.__zoomCommit || linesBusy)); } catch (e) {}
  if (wait) setTimeout(() => later(n + 1), 250); else launchRoads(); }, 1500); }
// Save image (the page's button): basemap + weather canvas, town labels, title and key, as one picture
window.__zoomSnapshot = async () => {
  await new Promise(r => { map.once("render", r); map.triggerRepaint(); });
  const mc_ = map.getCanvas(), dpr = mc_.width / mc_.clientWidth, W = mc_.width, H = mc_.height, out = document.createElement("canvas"); out.width = W; out.height = H;
  const g = out.getContext("2d"); g.drawImage(mc_, 0, 0);
  // roads & shields are rendered natively on map.getCanvas() above
  drawOverlays(); g.drawImage(ov, 0, 0, W, H); g.scale(dpr, dpr);
  const o = $("stage").getBoundingClientRect(), cs = e => getComputedStyle(e).font;
  for (const t of TLP) { if (!t.on || !t.el) continue; const d = t.el.querySelector(".dot, .mk").getBoundingClientRect(), l = t.lab.getBoundingClientRect(), cf = getComputedStyle(t.lab), fpx = parseFloat(cf.fontSize), cx = d.left - o.left + d.width / 2, cy = d.top - o.top + d.height / 2;
    const nm = t.n, nv = t.txt || "", y = l.top - o.top + l.height / 2; let x = l.left - o.left; g.textBaseline = "middle"; g.lineJoin = "round"; g.lineWidth = 3.2 * PH; g.strokeStyle = "#fff"; g.fillStyle = cf.color;
    g.font = `${cf.fontStyle} ${cf.fontWeight} ${fpx}px Montserrat`; g.strokeText(nm, x, y); g.fillText(nm, x, y); x += g.measureText(nm).width + 4;
    if (nv) { g.font = `${cf.fontStyle} 800 ${fpx}px Montserrat`; g.strokeText(nv, x, y); g.fillText(nv, x, y); }
    if (t.poi && PK[t.poi].tri) { const u = UPT; g.beginPath(); g.moveTo(cx, cy - 2.3 * u); g.lineTo(cx + 2.3 * u, cy + 2.3 * u); g.lineTo(cx - 2.3 * u, cy + 2.3 * u); g.closePath(); g.lineJoin = "miter"; g.lineWidth = 0.9 * u; g.strokeStyle = "#fff"; g.fillStyle = "#3b2a5c"; g.fill(); g.stroke(); }
    else { const r = t.poi || t.sm ? d.width / 2 : 3 * PH; g.beginPath(); g.arc(cx, cy, r, 0, 7); g.fillStyle = t.poi ? getComputedStyle(t.el.querySelector(".mk")).backgroundColor : "#1b1d22"; g.fill(); g.lineWidth = 1.3 * PH; g.strokeStyle = "#fff"; g.stroke(); } }
  if (typeof WAVE_ITEMS !== "undefined" && WAVE.test(CUR.pid || "")) {
    for (const it of WAVE_ITEMS) { if (!it.on || !it.el) continue; const d = it.el.querySelector(".dot").getBoundingClientRect(), l = it.lab.getBoundingClientRect(), cf = getComputedStyle(it.lab), fpx = parseFloat(cf.fontSize), cx = d.left - o.left + d.width / 2, cy = d.top - o.top + d.height / 2;
      const nm = it.label, nv = it.txt || "", y = l.top - o.top + l.height / 2; let x = l.left - o.left; g.textBaseline = "middle"; g.lineJoin = "round"; g.lineWidth = 3.2 * PH; g.strokeStyle = "#fff"; g.fillStyle = cf.color;
      g.font = `600 ${fpx}px Montserrat`; g.strokeText(nm, x, y); g.fillText(nm, x, y); x += g.measureText(nm).width + 4;
      if (nv) { g.font = `800 ${fpx}px Montserrat`; g.strokeText(nv, x, y); g.fillText(nv, x, y); }
      const r = 3 * PH; g.beginPath(); g.arc(cx, cy, r, 0, 7); g.fillStyle = "#1b1d22"; g.fill(); g.lineWidth = 1.3 * PH; g.strokeStyle = "#fff"; g.stroke(); }
  }
    const txt = (el, color) => { const r = el.getBoundingClientRect(); g.font = cs(el); g.fillStyle = color; g.textBaseline = "top"; g.shadowColor = "rgba(0,0,0,.7)"; g.shadowBlur = 6; g.fillText(el.textContent, r.left - o.left, r.top - o.top); g.shadowBlur = 0; };
  txt($("title"), "#fff"); txt($("valid"), "#f7a325");
  { const b = $("mdl"), r = b.getBoundingClientRect(); g.fillStyle = "#2f7df6"; g.beginPath(); g.roundRect(r.left - o.left, r.top - o.top, r.width, r.height, r.height / 2); g.fill(); g.font = cs(b); g.fillStyle = "#fff"; g.textBaseline = "middle"; g.textAlign = "center"; g.fillText(b.textContent, r.left - o.left + r.width / 2, r.top - o.top + r.height / 2); g.textAlign = "left"; txt($("runl"), "#fff"); }
  g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(KEYC, 0, 0, W, H);   // the Studio-style on-map key + credits
  return out;
};

// 12-19 (Benjamin t4233u): "have a new data point show up just for airports". Zoomable: each town's airport pin (sa / so) gets its own
// square marker + airport name + value, drawn in a separate overlay AFTER the town layout, only where it fits without touching any
// drawn town / pass / peak label or dot. Town placement itself is unchanged.
const AP_MIN_Z = 8.7;
const APNAME = {};
fetch("../static/town_airports.json", { cache: "no-cache" }).then(r => r.ok ? r.json() : null, () => null).then(j => {
  if (j && j.towns) for (const arr of Object.values(j.towns)) for (const a of arr) if (a.icao && a.name) APNAME[a.icao] = a.name;
  try { drawAirportPts(); } catch (e) {}
});
const APSHORT = { KSEA: "SeaTac", KPAE: "Paine Field", KTIW: "Tacoma Narrows", KCLM: "Port Angeles Airport", KHQM: "Hoquiam Airport", KBLI: "Bellingham Airport",
  KOLM: "Olympia Airport", KGEG: "Spokane Airport", KPDX: "Portland Airport", CYVR: "Vancouver Airport", CYYJ: "Victoria Airport", KNUW: "Whidbey Island NAS", KOKH: "Whidbey Island NAS",
  KRNT: "Renton Airport", KBVS: "Skagit Airport", KPWT: "Bremerton Airport", KPLU: "Thun Field", KEAT: "Pangborn Field", KELN: "Bowers Field", KYKM: "Yakima Airport", KPSC: "Pasco Airport",
  KMWH: "Moses Lake Airport", KVUO: "Pearson Field", KPDT: "Pendleton Airport" };
function apLabel(code, town) {
  if (APSHORT[code]) return APSHORT[code];
  let n = String(APNAME[code] || "").replace(/\s*\([^)]*\)\s*$/, "").replace(/^Seattle\s+(?=Paine)/i, "").replace(/\s+(Intl|Rgnl|Muni|Municipal|Regional)$/i, "").trim();
  if (!n) n = town + " Airport";
  if (/^[A-Z0-9 \/.-]+$/.test(n) && /[A-Z]{3}/.test(n)) n = n.toLowerCase().replace(/(^|[\s\/-])([a-z])/g, (m, a, b) => a + b.toUpperCase());
  if (!/airport|field|NAS|naval/i.test(n)) n += " Airport";
  return n;
}
const buildAPTS = () => { const seen = new Set(), out = [];
  for (const t of TWN) { if (!t.ap || t.sa == null || t.poi) continue; if (seen.has(t.ap)) continue; seen.add(t.ap);
    const km = Math.hypot((t.sa - t.lat) * 111.32, (t.so - t.lon) * 111.32 * Math.cos(t.lat * Math.PI / 180));
    out.push({ code: t.ap, town: t.n, lat: t.sa, lon: t.so, km, pop: t.pop || 0, name: null, el: null }); }
  return out.sort((a, b) => b.pop - a.pop); };
if (TWN.length) APTS = buildAPTS();
const apOv = document.createElement("div"); apOv.id = "airpts"; document.getElementById("towns").after(apOv);
const apMeas = document.createElement("canvas").getContext("2d");
function drawAirportPts() {
  if (gestureActive) {
    for (const a of APTS) {
      if (!a.el || a.el.style.display === "none") continue;
      const p = map.project([a.lon, a.lat]);
      a.el.style.transform = `translate3d(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px,0)`;
    }
    return;
  }
  const P = CUR.P, mode = (P && P.towns) || "numbers";
  // 12-19 10:15 AM PT (Benjamin, looking at the z8 Puget Sound view): airport data points only "when I'm zoomed in a little further than that".
  // Hidden below zoom 8.7 (statewide default ~6.7 and z8 views); downtown town numbers show at every zoom.
  const on = ZDOWNTOWN && CUR.G && mode === "numbers" && !GL.cat && !WAVE.test(CUR.pid || "") && map.getZoom() >= AP_MIN_Z - 1e-6;
  const shown = [];
  if (!on) { for (const a of APTS) if (a.el) a.el.style.display = "none"; window.__airportPts = shown; return; }
  const o = map.getContainer().getBoundingClientRect(), W = map.getContainer().clientWidth, H = map.getContainer().clientHeight;
  const boxes = [];
  for (const t of TL) if (t.el && t.on) { for (const q of [t.lab, t.el.querySelector(".dot, .mk")]) { if (!q) continue; const r = q.getBoundingClientRect(); if (r.width) boxes.push([r.left - o.left, r.top - o.top, r.right - o.left, r.bottom - o.top]); } }
  for (const R of (typeof KEYTOWN !== "undefined" ? KEYTOWN : []).concat(typeof LOWUI !== "undefined" ? LOWUI : [])) if (R && R[2] > R[0]) boxes.push(R);
  if (HDR) boxes.push([HDR.l, HDR.t, HDR.r, HDR.b]);
  const hit = b => boxes.some(q => b[0] < q[2] + 1 && q[0] < b[2] + 1 && b[1] < q[3] + 1 && q[1] < b[3] + 1);
  const fs = TFS * 0.9, th = TH;
  for (const a of APTS) {
    let ok = false, pick = null, txt = "";
    const p = map.project([a.lon, a.lat]);
    if (a.km >= 1.5 && p.x >= 0 && p.x <= W && p.y >= 0 && p.y <= H) {
      let v = sampleAt(CUR.G, CUR.F, a.lat, a.lon, GL.cat);
      if (!(v === v) && CUR.G1) v = sampleAt(CUR.G1, CUR.F1, a.lat, a.lon, GL.cat);
      if (v === v) {
        txt = API.fmt(P, v); const name = a.name || (a.name = apLabel(a.code, a.town));
        apMeas.font = `700 ${fs}px Montserrat`; const nw = apMeas.measureText(name).width;
        apMeas.font = `800 ${fs}px Montserrat`; const vw = apMeas.measureText(txt).width;
        const w1 = nw + 4 + vw, sq = 4, e = sq + 4, vy = th / 2 + sq + 2;
        const mb = [p.x - sq - 1, p.y - sq - 1, p.x + sq + 1, p.y + sq + 1];
        const opts = [[e, 0], [-e - w1, 0], [-w1 / 2, -vy], [-w1 / 2, vy], [-w1, -vy], [0, -vy], [-w1, vy], [0, vy], [e, -vy * 0.8], [e, vy * 0.8], [-e - w1, -vy * 0.8], [-e - w1, vy * 0.8]];
        if (!hit(mb)) for (const [dx, dy] of opts) {
          const b = [p.x + dx, p.y + dy - th / 2, p.x + dx + w1, p.y + dy + th / 2];
          if (b[0] < 3 || b[2] > W - 3 || b[1] < 3 || b[3] > H - 3) continue;
          if (!hit(b)) { pick = { dx, dy, b, name, nw }; ok = true; break; }
        }
        if (ok) boxes.push(mb, pick.b);
      }
    }
    if (!a.el) { if (!ok) continue; const el = document.createElement("div"); el.className = "ap";
      el.innerHTML = '<i class="sq"></i><span class="lab"><span class="nm"></span><b class="nv"></b></span>'; apOv.appendChild(el); a.el = el; }
    if (!ok) { a.el.style.display = "none"; continue; }
    a.el.style.display = "";
    a.el.style.transform = `translate3d(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px,0)`;
    const lab = a.el.lastChild; lab.style.left = pick.dx + "px"; lab.style.top = (pick.dy - th / 2) + "px";
    if (lab.firstChild.textContent !== pick.name) lab.firstChild.textContent = pick.name;
    if (lab.lastChild.textContent !== txt) lab.lastChild.textContent = txt;
    shown.push({ airport: pick.name, code: a.code, value: txt });
  }
  window.__airportPts = shown;
}
map.on("render", () => { try { drawAirportPts(); } catch (e) { window.__airportErr = String(e); } });


// ---- 12-25 (Benjamin t4466u): Zoomable wave products (waves, wavemax, wavemax24, swellhs, swper, eswp, eswh)
// show NDBC offshore/Salish Sea buoys and coastal towns matching the fixed Coast / WA / PNW / WC wave views
// (viewer.js BUOYS, COAST_TOWNS, OFFSHORE, OFF_BRG), with offshore sea-cell sampling and zero-overlap placement.
const WAVE_BUOYS = [["46041","Cape Elizabeth",47.351,-124.741,"wa"],["46029","Columbia River Bar",46.148,-124.508,"wa"],["46087","Neah Bay",48.493,-124.727,"wa"],["46005","West Washington",46.147,-131.077,"wa wide"],["46089","Tillamook",45.928,-125.815,"wa"],["46050","Stonewall Bank",44.679,-124.535,"wa"],["46002","West Oregon",42.56,-130.523,"wa wide"],["46211","Grays Harbor",46.857,-124.243,"wa"],["46088","New Dungeness",48.332,-123.179,"inner any"],["46267","Angeles Point",48.171,-123.6,"inner"],["46303","Southern Georgia Strait",49.02,-123.43,"inner"],["46120","Point Wells",47.761,-122.397,"inner"],["46118","Bellingham Bay",48.724,-122.576,"inner"],["46146","Halibut Bank",49.34,-123.73,"sog"],["46054","West Santa Barbara",34.265,-120.477,""],["46229","Umpqua Offshore",43.772,-124.549,""],["46015","Port Orford",42.754,-124.839,""],["46027","St Georges",41.84,-124.382,""],["46022","Eel River",40.716,-124.54,""],["46014","Point Arena",39.225,-123.98,""],["46013","Bodega Bay",38.235,-123.317,""],["46214","Point Reyes",37.944,-123.466,""],["46026","San Francisco",37.75,-122.838,""],["46042","Monterey",36.787,-122.408,""],["46028","Cape San Martin",35.763,-121.9,""],["46011","Santa Maria",34.937,-120.999,""],["46025","Santa Monica Basin",33.765,-119.077,""],["46047","Tanner Bank",32.418,-119.535,""],["46086","San Clemente Basin",32.504,-118.029,""],["46206","La Perouse Bank",48.84,-126.0,""],["46059","West California",38.067,-129.895,"wide"],["46006","Southeast Papa",40.73,-137.42,"wide"],["46036","South Nomad",48.36,-133.94,"wide"],["46004","Middle Nomad",50.93,-136.1,""],["46147","South Moresby",51.83,-131.22,""],["46208","West Moresby",52.52,-132.69,""],["46205","West Dixon Entrance",54.18,-134.32,""],["46184","North Nomad",53.92,-138.85,"wide"],["46246","Station Papa",49.903,-145.246,""],["46084","Cape Edgecumbe",56.614,-136.04,""],["46083","Fairweather Ground",58.276,-138.024,""],["46085","Central Gulf of Alaska",55.84,-142.895,"wide"],["46001","Western Gulf of Alaska",56.296,-148.027,"wide"],["46060","West Orca Bay",60.571,-146.795,""],["46078","Albatross Bank",55.561,-152.599,""],["46066","South Kodiak",52.776,-154.992,"wide"],["51001","NW Hawaii",24.475,-162.03,"wide"],["51000","Northern Hawaii",23.534,-153.752,""],["51003","Western Hawaii",19.151,-160.617,""],["51002","SW Hawaii",17.07,-157.755,""],["51004","SE Hawaii",17.504,-152.197,"wide"],["44025","Long Island",40.258,-73.175,""],["44008","Nantucket",40.5,-69.254,""],["44011","Georges Bank",41.088,-66.546,"wide"],["41001","East Hatteras",34.738,-72.503,"wide"],["41002","South Hatteras",31.743,-74.955,""],["41048","West Bermuda",31.878,-69.722,"wide"],["41010","Canaveral East",28.86,-78.478,"wide"],["41047","NE Bahamas",27.557,-71.48,""],["42002","West Gulf",25.95,-93.78,"wide"],["42001","Mid Gulf",25.922,-89.638,"wide"],["42003","East Gulf",25.925,-85.616,""]];
const WAVE_OFFSHORE = { "Tatoosh Island": [48.392, -124.75], "La Push": [47.908, -124.648], "Ocean Shores": [46.974, -124.19], "Westport": [46.89, -124.142],
  "Long Beach": [46.35, -124.077], "Cannon Beach": [45.89, -123.975], "Port Angeles": [48.13, -123.43],
  "Elliott Bay": [47.60, -122.40], "Birch Bay": [48.91, -122.79], "Smith Island": [48.328, -122.831], "Admiralty Inlet": [48.135, -122.72], "Shore Acres": [43.326, -124.395],
  "Coos Bay": [43.35, -124.36], "Eureka": [40.80, -124.20], "San Francisco": [37.76, -122.52], "San Diego": [32.745, -117.265],
  "Monterey": [36.61, -121.88], "Santa Barbara": [34.395, -119.69], "Los Angeles": [33.98, -118.50], "Crescent City": [41.74, -124.21] };
const WAVE_OFF_BRG = { "Anacortes": 0, "Coupeville": 0, "Friday Harbor": 90, "Bremerton": 180, "Poulsbo": 180, "Mukilteo": 315, "Edmonds": 270, "Kingston": 90,
  "Gig Harbor": 90, "Port Orchard": 0, "Bainbridge Is.": 90, "Port Ludlow": 90, "Vancouver": 270, "Richmond": 270, "North Vancouver": 180,
  "Delta (Ladner)": 270, "Tsawwassen": 270, "White Rock": 180, "Point Roberts": 270, "Nanaimo": 90, "Squamish": 180, "Port Alberni": 180,
  "Courtenay": 90, "Campbell River": 90, "Powell River": 270, "Sechelt": 180, "Parksville": 0, "Sooke": 180, "Bodega Bay": 200, "Santa Cruz": 180,
  "Malibu": 180 };
function waveOffshorePt(name, la, lo) {
  if (WAVE_OFFSHORE[name]) return WAVE_OFFSHORE[name];
  const b = (WAVE_OFF_BRG[name] ?? 270) * Math.PI / 180, km = 0.8;
  return [la + km * Math.cos(b) / 111.2, lo + km * Math.sin(b) / (111.2 * Math.cos(la * Math.PI / 180))];
}
// [name, lat, lon, preferredSide, tier (1 = primary coast/Salish Sea, 2 = closer zoom), plainOnly]
const WAVE_TOWNS_DEF = [
  // Tier 1: WA outer coast & key Salish Sea (matching fixed Coast / WA wave views)
  ["Tatoosh Island", 48.392, -124.736, "l", 1, false],
  ["La Push", 47.908, -124.636, "r", 1, false],
  ["Ocean Shores", 46.974, -124.156, "a", 1, false],
  ["Westport", 46.89, -124.104, "r", 1, false],
  ["Long Beach", 46.35, -124.05, "l", 1, false],
  ["Cannon Beach", 45.89, -123.96, "r", 1, false],
  ["Port Angeles", 48.12, -123.43, "b", 1, false],
  ["Admiralty Inlet", 48.135, -122.72, "r", 1, false],
  ["Smith Island", 48.321, -122.831, "r", 1, false],
  ["Birch Bay", 48.918, -122.765, "r", 1, false],
  ["Elliott Bay", 47.605, -122.36, "r", 1, false],
  // Tier 1: OR / CA / BC major coast towns
  ["Newport", 44.637, -124.053, "r", 1, false],
  ["Coos Bay", 43.366, -124.217, "r", 1, false],
  ["Shore Acres", 43.326, -124.383, "r", 1, false],
  ["Crescent City", 41.756, -124.201, "r", 1, false],
  ["Eureka", 40.802, -124.164, "r", 1, false],
  ["San Francisco", 37.76, -122.51, "r", 1, false],
  ["Monterey", 36.6, -121.894, "r", 1, false],
  ["Santa Barbara", 34.42, -119.698, "r", 1, false],
  ["Los Angeles", 33.99, -118.48, "r", 1, false],
  ["San Diego", 32.715, -117.17, "r", 1, false],
  ["Tofino", 49.153, -125.906, "r", 1, false],
  ["Vancouver", 49.283, -123.12, "r", 1, false],
  // Tier 2: Salish Sea & coast additions matching fixed Coast / WA wave views (z >= 6.0)
  ["Anacortes", 48.513, -122.613, "l", 2, false],
  ["Poulsbo", 47.736, -122.646, "l", 2, false],
  ["Possession Sound", 47.985, -122.255, "r", 2, true],
  ["Commencement Bay", 47.295, -122.475, "r", 2, true],
  ["Astoria", 46.188, -123.831, "r", 2, false],
  ["Ucluelet", 48.942, -125.546, "r", 2, false],
  ["Port Renfrew", 48.556, -124.421, "r", 2, false],
  ["Nanaimo", 49.166, -123.94, "l", 2, false],
  ["Campbell River", 50.024, -125.248, "l", 2, false],
  ["Cape Mendocino", 40.44, -124.409, "r", 2, false],
  ["Fort Bragg", 39.446, -123.805, "r", 2, false],
  ["Bodega Bay", 38.333, -123.048, "r", 2, false],
  ["Half Moon Bay", 37.463, -122.428, "r", 2, false],
  ["Santa Cruz", 36.974, -122.03, "r", 2, false],
  ["Morro Bay", 35.366, -120.85, "r", 2, false],
  ["Malibu", 34.026, -118.78, "r", 2, false],
  // Tier 3: Closer-zoom saltwater towns (z >= 7.5 so Puget Sound / Strait stays clean at WA & Coast views)
  ["Neah Bay", 48.37, -124.62, "r", 3, false],
  ["Friday Harbor", 48.534, -123.017, "l", 3, false],
  ["Coupeville", 48.219, -122.686, "r", 3, false],
  ["Mukilteo", 47.944, -122.305, "r", 3, false],
  ["Edmonds", 47.811, -122.377, "r", 3, false],
  ["Kingston", 47.797, -122.499, "l", 3, false],
  ["Bainbridge Is.", 47.626, -122.521, "l", 3, false],
  ["Gig Harbor", 47.329, -122.58, "l", 3, false],
  ["Port Orchard", 47.54, -122.636, "b", 3, false],
  ["Port Ludlow", 47.924, -122.685, "l", 3, false],
  ["Victoria", 48.43, -123.36, "a", 3, false],
  ["Sooke", 48.375, -123.727, "a", 3, false],
  ["White Rock", 49.025, -122.803, "r", 3, false],
  ["Tsawwassen", 49.009, -123.081, "r", 3, false],
  ["Point Roberts", 48.988, -123.057, "l", 3, false]
];
const waveOv = document.createElement("div"); waveOv.id = "wavelabs";
waveOv.style.setProperty("--tfs", TFS + "px"); waveOv.style.setProperty("--th", TH + "px");
tOv.after(waveOv);
const waveMeasCtx = document.createElement("canvas").getContext("2d");
const WAVE_ITEMS = [
  ...WAVE_TOWNS_DEF.map(([n, lat, lon, side, tier, plain]) => ({ kind: "town", id: n, label: n, lat, lon, side, tier, plain, val: "", valid: false, el: null, lab: null, nv: null, on: false, txt: null, _w: 0, _wk: "" })),
  ...WAVE_BUOYS.map(([id, name, lat, lon, tag]) => ({ kind: "buoy", id, label: "Buoy " + id, name, lat, lon, tag: tag || "", side: "r", tier: 0, plain: false, val: "", valid: false, el: null, lab: null, nv: null, on: false, txt: null, _w: 0, _wk: "" }))
];
function mkWaveEl(it) {
  const e = document.createElement("div"); e.className = "tw";
  const dot = document.createElement("i"); dot.className = "dot";
  const lab = document.createElement("div"); lab.className = "lab"; lab.style.height = TH + "px";
  lab.innerHTML = '<span class="nm"></span><b class="nv"></b>'; lab.firstChild.textContent = it.label;
  e.append(dot, lab); waveOv.appendChild(e);
  it.el = e; it.lab = lab; it.nv = lab.lastChild; it.on = false; it.txt = null;
}
function waveWidth(it) {
  const k = it.txt || "";
  if (it._wk === k && it._w > 0) return it._w;
  waveMeasCtx.font = `600 ${TFS}px Montserrat,system-ui,sans-serif`;
  let w = waveMeasCtx.measureText(it.label).width;
  if (k) { waveMeasCtx.font = `800 ${TFS}px Montserrat,system-ui,sans-serif`; w += 4 + waveMeasCtx.measureText(k).width; }
  it._w = Math.ceil(w) + 3; it._wk = k; return it._w;
}
function setWaveNumbers() {
  const isWave = WAVE.test(CUR.pid || ""), P = CUR.P, mode = (P && P.towns) || "numbers";
  if (!isWave || !CUR.G || mode === "none") {
    for (const it of WAVE_ITEMS) { it.valid = false; it.val = ""; }
    return;
  }
  for (const it of WAVE_ITEMS) {
    let v = NaN;
    if (it.kind === "buoy") {
      v = seaSampleAt(CUR.G, CUR.F, it.lat, it.lon, 2.26);
      if (!(v === v) && CUR.G1) v = seaSampleAt(CUR.G1, CUR.F1, it.lat, it.lon, 2.26);
      it.valid = isFinite(v) && v >= 0;
      it.val = it.valid && mode === "numbers" ? API.fmt(P, v) : "";
    } else {
      const [ola, olo] = waveOffshorePt(it.id, it.lat, it.lon);
      v = seaSampleAt(CUR.G, CUR.F, ola, olo, 2.26);
      if (!(v === v)) v = seaSampleAt(CUR.G, CUR.F, it.lat, it.lon, 2.26);
      if (!(v === v) && CUR.G1) { v = seaSampleAt(CUR.G1, CUR.F1, ola, olo, 2.26); if (!(v === v)) v = seaSampleAt(CUR.G1, CUR.F1, it.lat, it.lon, 2.26); }
      it.valid = it.plain || (isFinite(v) && v >= 0);
      it.val = (!it.plain && isFinite(v) && v >= 0 && mode === "numbers") ? API.fmt(P, v) : "";
    }
    if (it.el && it.txt !== it.val) { it.nv.textContent = it.val; it.txt = it.val; }
  }
}
const WAVE_SIDES = ["r", "l", "a", "b", "ar", "al", "br", "bl"];
function drawWaveLabels() {
  if (gestureActive) {
    for (const it of WAVE_ITEMS) {
      if (!it.el || !it.on) continue;
      const p = map.project([it.lon, it.lat]);
      it.el.style.transform = `translate3d(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px,0)`;
    }
    return;
  }
  const isWave = WAVE.test(CUR.pid || ""), P = CUR.P, mode = (P && P.towns) || "numbers";
  if (!isWave || !CUR.G || mode === "none") {
    if (waveOv.style.display !== "none") {
      waveOv.style.display = "none";
      for (const it of WAVE_ITEMS) if (it.on && it.el) { it.el.classList.remove("on"); it.on = false; it.el.style.transform = "translate3d(-9999px,0,0)"; }
    }
    window.__waveLabels = [];
    return;
  }
  if (waveOv.style.display !== "") waveOv.style.display = "";
  const c = map.getContainer(), W = c.clientWidth, H = c.clientHeight, z = map.getZoom(), PADE = 4, PAD = 3 * PH;
  const UI_ALL = UIR.concat(KEYTOWN.concat(LOWUI).map(r => ({ l: r[0], t: r[1], r: r[2], b: r[3] })));
  if (HDR) UI_ALL.push(HDR);
  const taken = [], resv = [], buoyDots = [], townDots = [], shown = [];
  const ov = (a, b, g = PAD) => a[0] < b[2] + g && a[2] > b[0] - g && a[1] < b[3] + g && a[3] > b[1] - g;
  const inUI = (b, g = 2) => UI_ALL.some(R => b[0] < R.r + g && b[2] > R.l - g && b[1] < R.b + g && b[3] > R.t - g);
  const outFrame = b => b[0] < PADE || b[1] < PADE || b[2] > W - PADE || b[3] > H - PADE;
  const ptBlocked = (x, y) => x < PADE + 3 || y < PADE + 3 || x > W - PADE - 3 || y > H - PADE - 3 ||
    KEYTOWN.some(r => x >= r[0] && x <= r[2] && y >= r[1] + 4 && y <= r[3]) ||
    LOWUI.some(r => x >= r[0] - 3 && x <= r[2] && y >= r[1] - 3 && y <= r[3] + 3) ||
    (HDR && x >= HDR.l && x <= HDR.r && y >= HDR.t && y <= HDR.b);
  const off = Math.max(5, Math.round(6 * PH)), dotR = Math.max(2.5, 3 * PH);
  const candPos = (side, w) => {
    switch (side) {
      case "r": return [off, -TH / 2];
      case "l": return [-off - w, -TH / 2];
      case "a": return [-w / 2, -dotR - 2 - TH];
      case "b": return [-w / 2, dotR + 2];
      case "ar": return [off, -dotR - TH];
      case "al": return [-off - w, -dotR - TH];
      case "br": return [off, dotR];
      case "bl": return [-off - w, dotR];
      default: return [off, -TH / 2];
    }
  };
  // Reserve dots for high-priority WA offshore buoys so coastal town labels never cover buoy dots
  const waMinD = (z < 5.6 ? 38 : 30) * PH;
  const waKept = [];
  for (const it of WAVE_ITEMS) {
    if (it.kind !== "buoy" || !it.valid) continue;
    if (!/\bwa\b/.test(it.tag)) continue;
    if (z < 4.5 && !/wide/.test(it.tag)) continue;
    const p = map.project([it.lon, it.lat]);
    if (ptBlocked(p.x, p.y)) continue;
    if (waKept.some(([a, b]) => (a - p.x) ** 2 + (b - p.y) ** 2 < waMinD * waMinD)) continue;
    waKept.push([p.x, p.y]);
    resv.push([p.x - dotR - 1, p.y - dotR - 1, p.x + dotR + 1, p.y + dotR + 1]);
  }
  const hideIt = it => { if (it.on && it.el) { it.el.classList.remove("on"); it.on = false; it.el.style.transform = "translate3d(-9999px,0,0)"; } };
  const tryPlace = (it, useResv, minDotD, dotList) => {
    const p = map.project([it.lon, it.lat]);
    if (ptBlocked(p.x, p.y)) { hideIt(it); return false; }
    if (minDotD > 0 && dotList.some(([a, b]) => (a - p.x) ** 2 + (b - p.y) ** 2 < minDotD * minDotD)) { hideIt(it); return false; }
    const dotBox = [p.x - dotR, p.y - dotR, p.x + dotR, p.y + dotR];
    if (taken.some(a => ov(dotBox, a, 1)) || (useResv && resv.some(a => ov(dotBox, a, 1)))) { hideIt(it); return false; }
    if (!it.el) { mkWaveEl(it); it.nv.textContent = it.val || ""; it.txt = it.val; }
    else if (it.txt !== it.val) { it.nv.textContent = it.val; it.txt = it.val; }
    const w = waveWidth(it);
    const order = [it.side, ...WAVE_SIDES.filter(s => s !== it.side)];
    let pick = null;
    for (const s of order) {
      const [dx, dy] = candPos(s, w);
      const b = [p.x + dx, p.y + dy, p.x + dx + w, p.y + dy + TH];
      if (outFrame(b) || inUI(b)) continue;
      if (taken.some(a => ov(b, a)) || (useResv && resv.some(a => ov(b, a, 1)))) continue;
      pick = { dx, dy, b }; break;
    }
    if (!pick) { hideIt(it); return false; }
    taken.push(dotBox, pick.b);
    dotList.push([p.x, p.y]);
    it.el.style.transform = `translate3d(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px,0)`;
    it.lab.style.left = pick.dx.toFixed(1) + "px";
    it.lab.style.top = pick.dy.toFixed(1) + "px";
    if (!it.on) { it.el.classList.add("on"); it.on = true; }
    shown.push({ kind: it.kind, id: it.id, name: it.label, val: it.val, x0: +pick.b[0].toFixed(1), y0: +pick.b[1].toFixed(1), x1: +pick.b[2].toFixed(1), y1: +pick.b[3].toFixed(1), px: +p.x.toFixed(1), py: +p.y.toFixed(1) });
    return true;
  };
  // Pass 1: Tier-1 coastal towns (matching Coast / WA / WC fixed views)
  const townGap = Math.max(8, 10 * PH);
  for (const it of WAVE_ITEMS) {
    if (it.kind !== "town" || it.tier !== 1) continue;
    if (!it.valid || z < 4.2) { hideIt(it); continue; }
    tryPlace(it, true, townGap, townDots);
  }
  // Pass 2: Offshore & Salish Sea NDBC buoys
  for (const it of WAVE_ITEMS) {
    if (it.kind !== "buoy") continue;
    if (!it.valid) { hideIt(it); continue; }
    const isWide = /wide/.test(it.tag), isWa = /\bwa\b/.test(it.tag), isInner = /inner/.test(it.tag), isInnerAny = /any/.test(it.tag), isSog = it.tag === "sog";
    if (z < 4.5 && !isWide) { hideIt(it); continue; }
    if (z < 5.6 && ((isInner && !isInnerAny) || isSog)) { hideIt(it); continue; }
    const minD = (z < 4.5 ? 64 : isWa || isInner ? 30 : 44) * PH;
    tryPlace(it, false, minD, buoyDots);
  }
  // Pass 3: Tier-2 coastal & Salish Sea towns (z >= 6.0) and Tier-3 zoomed-in saltwater towns (z >= 7.5)
  for (const it of WAVE_ITEMS) {
    if (it.kind !== "town" || it.tier < 2) continue;
    const minZ = it.tier === 2 ? 6.0 : 7.5;
    if (!it.valid || z < minZ) { hideIt(it); continue; }
    tryPlace(it, false, townGap, townDots);
  }
  window.__waveLabels = shown;
}
window.__waveReady = true;
// 01-01-2027 (Benjamin 12-31-2026 1:41 PM PT "Yeah just do zoomable"): county lines + county names on the web / phone Zoomable map only.
// Loaded lazily after the map is ready so it never delays the first weather paint; Studio frames (frame=169 / 916) are unchanged.
if (!frame) { const countyStart = () => import("./counties.js?v=20270101pan4").catch(e => { window.__countyErr = String(e); });
  // 01-01-2027: county setup during the first seconds competes with early hour changes. Load it after the early scrub window, same as roads.
  const countyWhenIdle = () => {
    const firstT = window.__zoomCommit && window.__zoomCommit.t;
    const now = performance.now();
    if (firstT) {
      const sinceFirst = now - firstT;
      const quiet = now - lastApplyT;
      if (sinceFirst < 9000 && (sinceFirst < 5000 || quiet < 450)) { setTimeout(countyWhenIdle, 200); return; }
    } else if (now < 9000) { setTimeout(countyWhenIdle, 200); return; }
    countyStart();
  };
  if (window.__zoomReady) setTimeout(countyWhenIdle, 300); else { const ct = setInterval(() => { if (window.__zoomReady) { clearInterval(ct); setTimeout(countyWhenIdle, 300); } }, 200); } }
 map.on("render", () => { try { drawWaveLabels(); } catch (e) { window.__waveErr = String(e); } });
