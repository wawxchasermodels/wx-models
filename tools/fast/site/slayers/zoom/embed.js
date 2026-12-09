// 12-09 Zoomable inside the site's own map page / Studio (Benjamin t3779u "menus laid out across the top like everything else with all the
// same options", t3780u "use all the models", 4:44 AM hour scrubber at the top, snow products). This page has NO menus or hour controls:
// the page around it (index.html / studio.html, viewer.js) owns the top bar and hands over its state; the weather is the SAME decoded field
// the canvas map draws (viewer.js productFields), drawn here on the GPU over a MapLibre basemap. Every model grid is projected per pixel in
// the shader (lat-lon 0.25 / 0.1 deg, Lambert HRRR / RRFS / NBM, rotated lat-lon RRFS NA), so it stays sharp at every zoom.
// 3 km / 2.5 km models fade into RRFS NA 13 km beyond their box (same valid time). Town labels are the pilot's zoom-stable layout.
import * as maplibregl from "./vendor/maplibre-gl.mjs";
const Q = new URLSearchParams(location.search), frame = Q.get("frame"), $ = id => document.getElementById(id);
if (frame === "169" || frame === "916") document.body.classList.add("f" + frame);
const API = await new Promise(ok => { const t = () => { try { const a = parent !== window && parent.__zoomAPI; if (a && a.state()) return ok(a); } catch (e) { /* parent not ready */ } setTimeout(t, 120); }; t(); });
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
    return { type: 1, a: [n, K, rho0, L0], b: [X0 + cr[2], Y0 + cr[0], 0, 0], w, h, ij: (la, lo) => { const [x, y] = fwd(la, lo); return [y - Y0 - cr[0], x - X0 - cr[2]]; } }; }
  if (md.grid === "rotll") { const RL0 = 299.0, RT0 = -36.9303, DR = 0.1083, sp = Math.sin(35 * D2R), cp = Math.cos(35 * D2R);
    return { type: 2, a: [sp, cp, RL0 + cr[2] * DR, RT0 + cr[0] * DR], b: [DR, 247, 0, 0], w, h,
      ij: (la, lo) => { const lam = (lo - 247) * D2R, ph = la * D2R, cph = Math.cos(ph);
        let rl = Math.atan2(cph * Math.sin(lam), sp * cph * Math.cos(lam) + cp * Math.sin(ph)) / D2R; const rt = Math.asin(sp * Math.sin(ph) - cp * cph * Math.cos(lam)) / D2R;
        rl = ((rl % 360) + 360) % 360; if (rl < RL0 - 180) rl += 360; return [(rt - RT0) / DR - cr[0], (rl - RL0) / DR - cr[2]]; } }; }
  return null;
}
function catMode(m, pid) { const sm = API.smooth(pid) && !API.ptraw();   // same rule as viewer.js render() smp0
  return /^(ifs|ifs9)$/.test(m) || (sm && /^(hrrr|rrfs|gfs)/.test(m)) ? 1 : /^(hrrr|rrfs)/.test(m) && !API.ptraw() ? 2 : 0; }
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
// ---- basemap (same tuning as the pilot)
const style = await fetch("https://tiles.openfreemap.org/styles/positron").then(r => r.json());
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
  if (i2 >= 0) style.layers.splice(i2, 0, mk("state_edge", { "line-color": "rgba(255,255,255,0.45)", "line-width": ["interpolate", ["linear"], ["zoom"], 2, 1.6, 6, 2.1, 12, 3.2] }),
    mk("state_line", { "line-color": "rgba(42,46,53,0.72)", "line-width": ["interpolate", ["linear"], ["zoom"], 2, 0.6, 6, 0.9, 12, 1.6] })); }
// 12-09 11:16 AM (Benjamin): roads stop at the US border and use the WA forecast / alert maps' road style. The basemap's own road lines (they run on into
// Canada and are not in that style) are not drawn; the highways added below come from the alert maps' road set, clipped to US land (mapgen rule 10-22-26).
for (const L of style.layers) if (L.type === "line" && L["source-layer"] === "transportation" && /^(highway_|tunnel_motorway)/.test(L.id)) L.layout = Object.assign(L.layout || {}, { visibility: "none" });
// 12-09 PM (Benjamin): the land is one steady colour: the basemap's park / national forest / landcover / landuse / building / aeroway fills are not drawn (water, roads, borders and labels stay)
for (const L of style.layers) if ((L.type === "fill" || L.type === "fill-extrusion") && L["source-layer"] !== "water") L.layout = Object.assign(L.layout || {}, { visibility: "none" });
const TXT = frame ? (frame === "916" ? 1.65 : 1.5) : 1;
const scaleSize = (v, k) => typeof v === "number" ? v * k : Array.isArray(v) && (v[0] === "interpolate" || v[0] === "step") && Array.isArray(v[2]) && v[2][0] === "zoom"
  ? v.map((x, i) => (i >= 3 && typeof x === "number" && ((v[0] === "interpolate" && (i - 3) % 2 === 1) || (v[0] === "step" && (i - 3) % 2 === 0))) ? x * k : x)
  : v && v.stops ? Object.assign({}, v, { stops: v.stops.map(([z, x]) => [z, typeof x === "number" ? x * k : x]) }) : v;
if (TXT !== 1) for (const L of style.layers) if (L.type === "symbol" && L.layout && L.layout["text-size"] != null) L.layout["text-size"] = scaleSize(L.layout["text-size"], TXT);
const firstAbove = style.layers.find(L => L.type !== "fill" && L.type !== "background").id;
const NA_BOX = [[-168, 14], [-52, 72]];
const NA_MINZ = (() => { const st = $("stage"), w = st.clientWidth || innerWidth, h = st.clientHeight || innerHeight;
  const a = mc(NA_BOX[0][0], NA_BOX[1][1]), b = mc(NA_BOX[1][0], NA_BOX[0][1]);
  return Math.max(1.5, Math.min(4.6, Math.floor(Math.log2(Math.min((w - 20) / (512 * (b.x - a.x)), (h - 20) / (512 * (b.y - a.y)))) * 10) / 10)); })();
// town block for the continental label rule (big cities near the Pacific NW only, never out on the basemap's state / country names)
const p0 = mc(-136, 56), p1 = mc(-104, 38);
const CAMK = "zoom:cam:" + (frame || "web");
let cam = null; try { cam = JSON.parse(localStorage.getItem(CAMK) || "null"); } catch (e) { cam = null; }
const map = new maplibregl.Map({ container: "map", style, minZoom: NA_MINZ, maxZoom: 12.5, attributionControl: false, fadeDuration: 180, renderWorldCopies: false, dragRotate: false, pitchWithRotate: false,
  canvasContextAttributes: { preserveDrawingBuffer: true }, // Save image reads the map canvas
  ...(cam && isFinite(cam.z) ? { center: cam.c, zoom: cam.z } : { bounds: frame === "916" ? [-124.9, 45.4, -120.6, 49.1] : [-125.4, 45.3, -116.8, 49.3], fitBoundsOptions: { padding: 10 } }) });
const FULLB = frame === "916" ? [-124.9, 45.4, -120.6, 49.1] : [-125.4, 45.3, -116.8, 49.3];
// the zoom at which the whole state fits this frame (the opening view): beyond it (zoomed out) only major cities, no shields / passes / peaks / road lines
const ZFULL = (() => { try { return map.cameraForBounds(FULLB, { padding: 10 }).zoom; } catch (e) { return map.getZoom(); } })();
window.__zfull = ZFULL;
map.touchZoomRotate.disableRotation();
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");
map.on("moveend", () => { try { const c = map.getCenter(); localStorage.setItem(CAMK, JSON.stringify({ c: [c.lng, c.lat], z: map.getZoom() })); } catch (e) { /* private mode */ } });
window.__map = map;
window.__zoomReset = () => { try { localStorage.removeItem(CAMK); } catch (e) {} map.fitBounds(frame === "916" ? [-124.9, 45.4, -120.6, 49.1] : [-125.4, 45.3, -116.8, 49.3], { padding: 10, duration: 0 }); };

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
    const B0 = mc(-180, 84), B1 = mc(-1, -5); this.box = [B0.x, B0.y, B1.x, B1.y];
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
  } };
const hex = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const toTex = F => { const o = new Float32Array(F.length); for (let k = 0; k < F.length; k++) { const v = F[k]; o[k] = v === v && isFinite(v) ? v : NODATA; } return o; };
const texCache = new WeakMap();   // decoded field -> its NaN-free copy (fields are cached by the page, so play / scrub reuse them)
const texOf = F => texCache.get(F) || (texCache.set(F, toTex(F)), texCache.get(F));

// ---- state from the page: run / product / hour
const CUR = { key: "", z: null, P: null, G: null, F: null, G1: null, F1: null, md: null };
let applySeq = 0, mapLoaded = false, pend = null;
function showMsg(t) { const m = $("msg"); m.textContent = t || ""; m.style.display = t ? "block" : "none"; }
async function apply(z) {
  if (!z) return; const key = `${z.rk}/${z.pid}/${z.f}` + (z.smooth ? "/sm" : "") + (z.barbs ? "/b" : ""); if (key === CUR.key && GL.ready) { header(z); return; }
  const my = ++applySeq;
  const md = API.model(z.run), P = API.prod(z.run, z.pid);
  if (!P) { showMsg("This product is not available for this model."); return; }
  let D; try { D = await API.field(z.run, z.pid, z.f); } catch (e) {
    if (my !== applySeq) return;   // like the canvas map: no weather drawn for an hour / run that has none (the page shows its own note and jump button)
    showMsg(String(e && e.message).startsWith("nodata:") ? `No ${z.title} map at F+${z.f}` : "This map could not load");
    GL.ready = false; Object.assign(CUR, { key: "", G: null, F: null, G1: null, F1: null, D: null, D1: null, P, md, pid: z.pid }); header(z); setTownNumbers(); drawIso(); drawFreeze(); OVL.barbs = null; OVL.hl = null; map.triggerRepaint();
    window.__zoomState = { run: z.run, pid: z.pid, f: z.f, model: md.m, nodata: true, ready: true }; return; }
  if (my !== applySeq) return;
  const G = gridOf(md, D.w, D.h); if (!G) { showMsg(md.name + ": this grid is not supported here yet"); return; }
  let mate = null; try { mate = await API.mate(z.run, z.pid, z.f); } catch (e) { mate = null; }
  if (my !== applySeq) return;
  const G1 = mate ? gridOf(API.model(mate.run), mate.D.w, mate.D.h) : null;
  if (!mapLoaded) { pend = z; return; }
  showMsg("");
  const L = P.levels || [0, 1], cols = (P.colors || ["#888888"]).map(hex);
  layer.upF(layer.t0, G.w, G.h, texOf(D.fill)); if (G1) layer.upF(layer.t1, G1.w, G1.h, texOf(mate.D.fill));
  layer.upF(layer.tl, L.length, 1, new Float32Array(L)); layer.upC(cols);
  Object.assign(GL, { g0: G, g1: G1, nl: L.length, cat: P.fill === "prt", cm0: catMode(md.m, z.pid), cm1: mate ? catMode(mate.run.split("/")[0], z.pid) : 0, under: P.under ? [...hex(P.under).map(x => x / 255), 1] : [0, 0, 0, 0],
    over: P.over ? [...hex(P.over).map(x => x / 255), 1] : (P.colors ? [...cols[cols.length - 1].map(x => x / 255), 1] : [0, 0, 0, 0]),
    mins: P.min_show != null ? P.min_show : -1e29, op: /refc|ptype|prt/.test(z.pid + (P.fill || "")) ? 0.92 : 0.86, ramp: md.m === "nbm" ? 24 : 20, ready: true });
  if (!P.over && !P.colors) GL.over = [0, 0, 0, 0];
  const prodChanged = !CUR.P || CUR.P !== P;
  Object.assign(CUR, { key, z, P, G, F: D.fill, G1, F1: mate && mate.D.fill, D, D1: mate && mate.D, md, pid: z.pid, mate });
  if (prodChanged) drawLegend(P, z.pid);
  drawStudioKey();
  header(z); setTownNumbers(); map.triggerRepaint(); setTimeout(() => { if (my === applySeq) { drawIso(); drawFreeze(); prepOverlays(z, my); } }, 0);
  window.__zoomState = { run: z.run, pid: z.pid, f: z.f, model: md.m, grid: md.grid, w: G.w, h: G.h, mate: mate ? mate.run + " F+" + mate.f : null, ready: true };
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
function contourLines(F, w, h, every, L0, skip) {   // marching squares, every level in one pass over the cells; segments chained into polylines of (row, col)
  const byL = new Map();
  for (let r = 0; r < h - 1; r++) for (let c = 0; c < w - 1; c++) {
    if (skip && skip[r * (w - 1) + c]) continue;
    const a = F[r * w + c], b = F[r * w + c + 1], d = F[(r + 1) * w + c + 1], e = F[(r + 1) * w + c];
    if (!(a === a && b === b && d === d && e === e)) continue;
    const mn = Math.min(a, b, d, e), mx = Math.max(a, b, d, e);
    for (let L = every ? Math.max(Math.ceil(mn / every) * every, L0) : (mn <= L0 && L0 <= mx ? L0 : Infinity); L <= mx; L += every || Infinity) {
      const k = (a >= L ? 8 : 0) | (b >= L ? 4 : 0) | (d >= L ? 2 : 0) | (e >= L ? 1 : 0); if (k === 0 || k === 15) continue;
      let segs = byL.get(L); if (!segs) byL.set(L, segs = []);
      const P = q => q === 0 ? [(r * w + c) * 2, r, c + (L - a) / (b - a)] : q === 1 ? [(r * w + c + 1) * 2 + 1, r + (L - b) / (d - b), c + 1]
        : q === 2 ? [((r + 1) * w + c) * 2, r + 1, c + (L - e) / (d - e)] : [(r * w + c) * 2 + 1, r + (L - a) / (e - a), c];   // 0 top 1 right 2 bottom 3 left; [edge id, row, col]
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
setPxpt(); addEventListener("resize", () => { setPxpt(); try { isoStyle(); frzStyle(); } catch (e) { /* map not loaded */ } });
function isoStyle() {
  const I = CUR.P && CUR.P.isobars; if (!I || !map.getLayer("iso-line")) return;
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
function drawFreeze() {
  const src = map.getSource("frz"); if (!src) return; const P = CUR.P;
  if (!P || P.freeze === undefined || !CUR.D || !GL.ready) { if (frzKey) { src.setData({ type: "FeatureCollection", features: [] }); frzKey = ""; } return; }
  if (frzKey === CUR.key) return; frzKey = CUR.key; const feats = [];
  const one = (G, F, skip) => { const inv = gridInv(G); for (const [, l] of contourLines(F, G.w, G.h, 0, P.freeze, skip)) if (l.length > 2)
    feats.push({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: l.map(q => inv(q[1], q[2]).map(x => Math.round(x * 1e5) / 1e5)) } }); };
  one(CUR.G, CUR.F, null); if (CUR.G1 && CUR.F1) one(CUR.G1, CUR.F1, mateSkip(CUR.G1, CUR.G));
  src.setData({ type: "FeatureCollection", features: feats }); frzStyle(); window.__frzInfo = { n: feats.length, level: P.freeze };
}
function drawIso() {
  const src = map.getSource("iso"); if (!src) return;
  const P = CUR.P, I = P && P.isobars, D = CUR.D, key = CUR.key + (I ? I.every : "");
  if (!I || !D || !D.iso || CUR.pid === "eswp" || !GL.ready) { if (isoKey !== "") { src.setData({ type: "FeatureCollection", features: [] }); isoKey = ""; } return; }
  if (key === isoKey) return; isoKey = key;
  const feats = [], sfx = I.suffix || "", t0 = performance.now();
  const one = (G, F, skip) => { const inv = gridInv(G);
    for (const [L, l] of contourLines(F, G.w, G.h, I.every, I.min ?? -Infinity, skip)) if (l.length > 3) {
      const co = []; for (let k = 0; k < l.length; k++) { if (k % 2 && k !== l.length - 1 && l.length > 40) continue; const q = inv(l[k][1], l[k][2]); co.push([Math.round(q[0] * 1e5) / 1e5, Math.round(q[1] * 1e5) / 1e5]); }
      feats.push({ type: "Feature", properties: { v: L, lab: String(Math.round(L * 10) / 10) + sfx }, geometry: { type: "LineString", coordinates: co } }); } };
  one(CUR.G, D.iso, null);
  if (CUR.G1 && CUR.D1 && CUR.D1.iso) one(CUR.G1, CUR.D1.iso, mateSkip(CUR.G1, CUR.G));
  src.setData({ type: "FeatureCollection", features: feats });
  isoStyle();
  window.__isoInfo = { n: feats.length, ms: Math.round(performance.now() - t0), every: I.every };
  window.__isoCheck = () => { let n = 0, bad = 0, worst = 0;   // test hook: each line point's own value vs its level
    for (const f of feats) for (const [lo, la] of f.geometry.coordinates.filter((_, k) => k % 7 === 0)) { let v = sampleAt(CUR.G, D.iso, la, lo, false);
      if (!(v === v) && CUR.G1) v = sampleAt(CUR.G1, CUR.D1.iso, la, lo, false); if (!(v === v)) continue; n++; const e = Math.abs(v - f.properties.v); worst = Math.max(worst, e); if (e > I.every * 0.25) bad++; }
    return { n, bad, worst: Math.round(worst * 100) / 100 }; };
}

// ---- 12-09 overlay canvas (above the weather and lines, under the town labels): wind barbs / flow arrows and H / L centres, drawn in screen
// pixels every frame at the canvas map's point sizes, so they keep their size and spacing at every zoom (more barbs when zoomed in, like the
// regular map's zoom step).
const OVL = { barbs: null, hl: null, hlSets: new Map() };
const ov = document.createElement("canvas"); ov.id = "ov"; ov.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none";
$("map").after(ov);
async function prepOverlays(z, my) {
  const P = CUR.P, D = CUR.D; OVL.barbs = null; OVL.hl = null; OVL.hlSets = new Map();
  if (!P || !D) return;
  // barbs: P.barbs (wind / upper-air maps, from the product's own u / v), else gust maps with the Barbs box on (the page's gustWind: valid-hour
  // wind, or the wind at each point's max-gust hour for 6 / 12 / 24 h max). Same as the canvas map: nothing for runs without u10 / v10.
  if (P.barbs) { const B = P.barbs, un = B.u || "u10", vn = B.v || "v10";
    if (D.raw && D.raw[un] && D.raw[vn]) OVL.barbs = { B, gust: false, src: [[CUR.G, D.raw[un].v, D.raw[vn].v]].concat(CUR.G1 && CUR.D1 && CUR.D1.raw && CUR.D1.raw[un] && CUR.D1.raw[vn] ? [[CUR.G1, CUR.D1.raw[un].v, CUR.D1.raw[vn].v]] : []) }; }
  else { const pw = API.gustWind(z.run, z.pid, z.f); if (pw) { const W = await pw; if (my !== applySeq) return;
    if (W && W.u) { const src = [[CUR.G, W.u, W.v]];
      if (CUR.mate && CUR.G1) { const pm = API.gustWind(CUR.mate.run, z.pid, CUR.mate.f); const M = pm ? await pm : null; if (my !== applySeq) return; if (M && M.u) src.push([CUR.G1, M.u, M.v]); }
      OVL.barbs = { B: { color: "#16181d", length: 5.6, lw: 0.95 }, gust: true, src }; } } }
  // H / L: every MSLP-isobar map except the ensemble-lows map (viewer.js hlOn)
  if ((P.hl || (P.isobars && (P.isobars.field || "mslp") === "mslp")) && D.iso && !P.lows) OVL.hl = true;
  map.triggerRepaint();
}
// H / L centres on the model grid: viewer.js hlGeom (smoothed MSLP, neighbourhood extreme within a radius, prominence vs the ring median,
// min spacing; the number is the raw extreme within ~30 km). Radius / prominence / smoothing by zoom like the regular views (NA, Pacific NW, Washington).
function hlSet(z) { return z < 5.2 ? [800, 3.0, 75] : z < 6.6 ? [400, 2.0, 50] : [250, 1.5, 35]; }
function hlCentres(G, Dd, md, par) {
  const raw = Dd.raw && Dd.raw.mslp ? Dd.raw.mslp.v : Dd.iso; if (!raw) return [];
  const ll = md.grid === "ll", ck = ll ? (md.m === "ifs9" ? 11.1 : 27.8) : parseFloat(md.res) || 3, s = ll ? 1 : Math.max(1, Math.round(9 / ck)), w0 = G.w, h0 = G.h;
  const [rk, prom, smk] = par, cell = ck * s, w = Math.floor((w0 - 1) / s) + 1, h = Math.floor((h0 - 1) / s) + 1, a0 = new Float32Array(w * h);
  for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) a0[i * w + j] = raw[i * s * w0 + j * s];
  const a = blurNaN(a0, w, h, Math.max(0.6, smk / cell)), inv = gridInv(G);
  const latOf = i => inv(i * s, w0 / 2)[1];
  const ry = Math.max(2, Math.round(rk / cell)), rxOf = i => ll ? Math.max(2, Math.round(rk / (cell * Math.max(0.25, Math.cos(latOf(i) * D2R))))) : ry, out = [];
  for (const sgn of [1, -1]) {
    const cand = [];
    for (let i = 1; i < h - 1; i++) for (let j = 1; j < w - 1; j++) { const v = sgn * a[i * w + j]; if (!(v === v)) continue;
      if (v < sgn * a[i * w + j - 1] || v < sgn * a[i * w + j + 1] || v < sgn * a[(i - 1) * w + j] || v < sgn * a[(i + 1) * w + j]) continue; cand.push([v, i, j]); }
    cand.sort((x, y) => y[0] - x[0]); const placed = [];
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
  return out;
}
function blurNaN(a, w, h, sig) {   // separable gaussian that ignores missing points (RRFS NA outside its domain stays missing)
  const r = Math.max(1, Math.ceil(sig * 2.5)), K = []; for (let k = -r; k <= r; k++) K.push(Math.exp(-k * k / (2 * sig * sig)));
  const t = new Float32Array(a.length), o = new Float32Array(a.length);
  for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) { let s_ = 0, ws = 0; for (let k = -r; k <= r; k++) { const jj = j + k; if (jj < 0 || jj >= w) continue; const v = a[i * w + jj]; if (v === v) { s_ += v * K[k + r]; ws += K[k + r]; } } t[i * w + j] = ws ? s_ / ws : NaN; }
  for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) { if (!(a[i * w + j] === a[i * w + j])) { o[i * w + j] = NaN; continue; } let s_ = 0, ws = 0; for (let k = -r; k <= r; k++) { const ii = i + k; if (ii < 0 || ii >= h) continue; const v = t[ii * w + j]; if (v === v) { s_ += v * K[k + r]; ws += K[k + r]; } } o[i * w + j] = ws ? s_ / ws : NaN; }
  return o;
}
function hlFor(z) {
  const par = hlSet(z), k = par.join(","); let c = OVL.hlSets.get(k); if (c) return c;
  c = hlCentres(CUR.G, CUR.D, CUR.md, par);
  if (CUR.G1 && CUR.D1) { const md1 = API.model(CUR.mate.run); for (const q of hlCentres(CUR.G1, CUR.D1, md1, par)) { const [fi, fj] = CUR.G.ij(q[1], q[0]); if (!(fi >= 2 && fj >= 2 && fi <= CUR.G.h - 3 && fj <= CUR.G.w - 3)) c.push(q); } }
  OVL.hlSets.set(k, c); return c;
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
function drawOverlays() {
  const c = map.getContainer(), W = c.clientWidth, H = c.clientHeight, dpr = devicePixelRatio || 1;
  if (ov.width !== Math.round(W * dpr) || ov.height !== Math.round(H * dpr)) { ov.width = Math.round(W * dpr); ov.height = Math.round(H * dpr); }
  const g = ov.getContext("2d"); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, ov.width, ov.height); g.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (!GL.ready || !CUR.P) { window.__ovInfo = { barbs: 0, hl: 0 }; return; }
  let nb = 0, nh = 0; const zz = map.getZoom();
  const B = OVL.barbs;
  if (B) {   // regular grid in world pixels at a half-zoom step: barbs pan with the map, and keep the canvas map's on-screen spacing within 1.4x while zooming
    const arrows = !!B.B.arrows, sz = arrows ? 1 : 0.66, spPt = B.gust ? 1162 / (18 * 1.35) * 0.72 : 1162 / (Math.round(18 * 1.35) - 1) * 0.72;
    const Lp = B.B.length * sz * 3.21 * PXPT, lw = Math.max(0.7, B.B.lw * PXPT), zq = Math.floor(zz * 2) / 2, world = 512 * Math.pow(2, zz), step = spPt * PXPT * Math.pow(2, zz - zq);
    const tl = map.unproject([0, 0]), m0 = mc(tl.lng, tl.lat), x0 = m0.x * world, y0 = m0.y * world;
    const items = [];
    for (let gy = Math.ceil(y0 / step) * step; gy < y0 + H + step; gy += step) for (let gx = Math.ceil(x0 / step) * step; gx < x0 + W + step; gx += step) {
      const X = gx - x0, Y = gy - y0; if (X < 4 || Y < 4 || X > W - 4 || Y > H - 4) continue;
      const ll = map.unproject([X, Y]), q = uvAt(B.src, ll.lat, ll.lng); if (!q) continue; items.push([X, Y, q[0], q[1], Math.hypot(q[0], q[1])]); }
    g.save(); g.lineJoin = "round"; g.lineCap = "round";
    if (B.gust) { const halo = Math.max(1.1, lw * 0.9); g.strokeStyle = g.fillStyle = "rgba(255,255,255,0.85)"; g.lineWidth = lw + halo;
      for (const [X, Y, u, v, sp] of items) barbGlyph(g, X, Y, u, v, sp, Lp); }
    g.strokeStyle = g.fillStyle = B.B.color || "#16181d"; g.lineWidth = B.gust ? lw : B.B.lw * PXPT; g.lineJoin = "miter"; g.lineCap = "butt";
    for (const [X, Y, u, v, sp] of items) { if (arrows) { if (sp >= (B.B.min || 0)) arrowGlyph(g, X, Y, u / sp, v / sp, B.B.fixed ? Lp * 0.9 : Lp * (0.55 + 0.75 * Math.min(1, sp / (B.B.ref || sp)))); } else barbGlyph(g, X, Y, u, v, sp, Lp); }
    g.restore(); nb = items.length;
  }
  if (OVL.hl && CUR.G) {   // viewer.js paintHL: H blue / L red, isobar-label font (700 10 pt Montserrat, 3.2 pt white halo), number under the letter; stronger centre wins an overlap
    const pts = hlFor(zz), f = 10 * PXPT, boxes = [], mg = 16 * PXPT;
    const ord = pts.map(q => { const p = map.project([q[0], q[1]]); return [p.x, p.y, q[2], q[3]]; }).filter(q => q[0] > mg && q[1] > mg && q[0] < W - mg && q[1] < H - mg)
      .sort((a, b) => Math.abs(b[2] - 1013) - Math.abs(a[2] - 1013));
    g.save(); g.font = `700 ${f}px Montserrat`; g.lineJoin = "round"; g.textAlign = "center";
    for (const [X, Y, v, hi] of ord) {
      const n = String(Math.round(v)), w = Math.max(g.measureText(n).width, g.measureText("H").width) + 4 * PXPT, bx = [X - w / 2, Y - 7.5 * PXPT, X + w / 2, Y + 18.5 * PXPT];
      if (boxes.some(o => bx[0] < o[2] && bx[2] > o[0] && bx[1] < o[3] && bx[3] > o[1])) continue; boxes.push(bx);
      const col = hi ? "#1747c9" : "#d7191c"; g.strokeStyle = "#ffffff"; g.lineWidth = 3.2 * PXPT; g.fillStyle = col;
      g.textBaseline = "middle"; g.strokeText(hi ? "H" : "L", X, Y); g.fillText(hi ? "H" : "L", X, Y);
      g.textBaseline = "top"; g.strokeText(n, X, Y + 6.5 * PXPT); g.fillText(n, X, Y + 6.5 * PXPT); nh++;
    }
    g.restore();
  }
  window.__ovInfo = { barbs: nb, hl: nh, pxpt: +PXPT.toFixed(3) };
}
map.on("render", drawOverlays);
window.__zoomSet = z => apply(z);
function header(z) {
  const md = CUR.md || API.model(z.run), c = z.run.split("/")[1] || "";
  $("mdl").textContent = md.site || md.m.toUpperCase();
  $("runl").textContent = `${c.slice(8, 10)}Z run` + (/member/i.test(md.name + (md.site || "")) || /^(aensm|epsm)$/.test(md.m) ? ` · member ${z.mem}` : "") + (CUR.G1 ? " · RRFS NA beyond" : "");
  $("title").textContent = z.title; $("valid").textContent = `${z.vtitle}  ·  F+${z.f}`;
  { const h = $("title"), room = innerWidth - (frame === "916" ? 60 : frame === "169" ? 120 : 140); h.style.fontSize = ""; h.style.whiteSpace = "nowrap";   // 12-09: one line, like the other Studio frames' titles
    const w = h.scrollWidth, fs = parseFloat(getComputedStyle(h).fontSize); if (w > room && fs) h.style.fontSize = Math.max(fs * 0.55, Math.floor(fs * room / w)) + "px"; }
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
addEventListener("keydown", e => { if (e.key === "ArrowRight" || e.key === "ArrowLeft" || e.key === " ") { e.preventDefault(); try { API.key(e.key); } catch (err) { /* page gone */ } } });
// hover readout
map.on("mousemove", e => {
  const tip = $("tip"); if (!CUR.P || !CUR.G) { tip.style.display = "none"; return; }
  const { lng, lat } = e.lngLat; let v = GL.cat ? sampleCat(CUR.G, CUR.F, lat, lng, GL.cm0) : sampleAt(CUR.G, CUR.F, lat, lng, false);
  let srcG = CUR.G, srcD = CUR.D;
  if (!(v === v) && CUR.G1) { v = GL.cat ? sampleCat(CUR.G1, CUR.F1, lat, lng, GL.cm1) : sampleAt(CUR.G1, CUR.F1, lat, lng, false); srcG = CUR.G1; srcD = CUR.D1; }
  if (!(v === v)) { tip.style.display = "none"; return; }
  let s;
  if (GL.cat || CUR.pid === "ptype") {   // 12-09: precip type hover shows type and rate, same wording as the regular maps
    const c = Math.round(v), t = ["Rain", "Snow", "Sleet / mix", "Freezing rain"][c >> 4], b = c & 15;
    s = c < 1 || !t || !b ? "No precip" : `${t} \u00b7 ${["", "< 0.01", "0.01-0.02", "0.02-0.05", "0.05-0.1", "0.1-0.2", "0.2-0.4", "0.4+", "0.4+"][b] || ""} in/h`;
  } else {
    s = (CUR.P.min_show != null && v < CUR.P.min_show) ? (CUR.pid === "refc" ? "No echo" : API.fmt(CUR.P, Math.max(0, v)) + API.units(CUR.pid)) : API.fmt(CUR.P, v) + API.units(CUR.pid);
  }
  if (srcD && srcD.iso && CUR.P.isobars && CUR.pid !== "eswp") {
    const m = sampleAt(srcG, srcD.iso, lat, lng, false), mb = !CUR.P.isobars.field || CUR.P.isobars.field === "mslp";
    if (isFinite(m)) s += mb ? ` \u00b7 ${m.toFixed(CUR.pid === "aifswind" ? 1 : 0)} mb` : ` \u00b7 ${Math.round(m)} ${CUR.P.isobars.unit || "dam"}`;
  }
  tip.textContent = s;
  tip.style.display = "block"; tip.style.left = e.point.x + "px"; tip.style.top = e.point.y + "px"; tip.style.transform = "";
  { const r = tip.getBoundingClientRect(), o = map.getContainer().getBoundingClientRect();   // 12-09: near the right edge the readout sits left of the pointer so it is never cut off
    if (r.right > o.right - 4) tip.style.transform = "translate(calc(-100% - 14px), -50%)"; }
});
map.on("mouseout", () => { $("tip").style.display = "none"; });

// ---- Town labels (pilot layout, unchanged: zoom-stable sides, big cities only at continental zoom)
const TWN = (await fetch("data/towns.json").then(r => r.json())).towns;
// 12-09 11:15 AM (Benjamin): mountain passes (the regular WA maps' 12 italic plum passes) and major peaks (the alert maps' WA_PEAKS), placed AFTER
// the towns in the same zoom-stable layout, so town placement is unchanged and these follow the same no-flicker rules.
const POIS = (await fetch("data/places.json").then(r => r.json())).places;
POIS.forEach(q => { if (q.kind === "pass" && !/\bpass$/i.test(q.n)) q.n += " Pass"; });   // 12-09 PM (Benjamin): pass names end in "Pass" (Snoqualmie Pass, Stevens Pass ...), never doubled
POIS.forEach(q => TWN.push(Object.assign({ poi: q.kind }, q)));
// 12-09 2 PM (Benjamin): more place names as you zoom in: smaller towns / suburbs (GeoNames, Washington) and Seattle-area neighbourhoods, in zoom tiers (fz). Laid out AFTER every town / pass / peak,
// so the base towns and their placement are exactly as before; same zoom-stable no-flicker rule. data/places_more.json by tools/fast/build_zoom_places.py (never Stimson Crossing / Shaker Church).
const MORE = await fetch("data/places_more.json").then(r => r.json()).then(j => j.places, () => []);
MORE.forEach(q => TWN.push(q.kind === "mj" ? Object.assign({ side: "r" }, q) : Object.assign({ sm: 1 }, q)));   // "mj" = big cities for the continental view (a town like the others)
// 12-09 PM (Benjamin): zoomed out wider than the state, only major cities (and no passes / peaks); the smaller towns come in as he zooms in to the state and beyond
const MAJOR = t => !t.poi && !t.sm && (t.fz === 0 && (/^(Seattle|Portland|Spokane|Boise|Calgary|Salt Lake City|Yakima|Tri-Cities)$/.test(t.n) || (t.n === "Vancouver" && t.pop > 1e6) || t.kind === "mj"));
for (const t of TWN) { if (t.poi === "pass" || t.poi === "peak") t.fz = ZFULL - 0.1; else if (!t.poi && !t.sm && !MAJOR(t)) t.fz = Math.max(t.fz || 0, ZFULL - 0.1); }
const TL = TWN.map((t, id) => Object.assign(t, { id, m: mc(t.lon, t.lat) }));   // every town; one with no value in the current model shows no label
try { await document.fonts.load("600 12px Montserrat"); await document.fonts.load("800 12px Montserrat"); } catch (e) {}
const TFS = 12.5 * TXT, TH = Math.round(TFS * 1.18), tOv = document.getElementById("towns");
tOv.style.setProperty("--tfs", TFS + "px"); tOv.style.setProperty("--th", TH + "px");
const mctx = document.createElement("canvas").getContext("2d");
// 12-09 1:40 PM (Benjamin): passes / peaks = the regular maps' plum triangle (marker 4.6 pt, white edge 0.9 pt, in the same pt scale as the town name 9.5 pt = TFS)
// drawn ON TOP of the name's outline; beaches / state parks = a smaller, names-only style shown from zoom 8.4. All of them go through the town layout (no-flicker).
const PK = { pass: { k: 0.842, wt: 600, num: true, tri: true }, peak: { k: 0.842, wt: 700, num: false, tri: true }, beach: { k: 0.78, wt: 600, num: false, tri: false }, park: { k: 0.78, wt: 600, num: false, tri: false } };
const UPT = PXPT;   // one regular-map point in px at this frame's scale (9:16 2.295, 16:9 1.751, main = stage height / 1050 * 100 / 72)
tOv.style.setProperty("--upt", UPT + "px");
const SMK = 0.88;   // the extra tiers' labels are a bit smaller than a town name
for (const t of TL) { t.o = t.sm ? 5 : 6; t.hb = t.sm ? 3.6 : 4.5; const pk = t.poi && PK[t.poi]; if (pk) { if (pk.tri) { const tri = 4.6 * UPT; t.o = Math.round((tri / 2 + 0.45 * UPT + 3) * 10) / 10; t.hb = tri / 2 + 0.9; } else { t.o = 6; t.hb = 3.6; } } }
const tw = (txt, wt) => { mctx.font = `${wt} ${TFS}px Montserrat, system-ui, sans-serif`; return mctx.measureText(txt).width; };
const ANCH = { r: (w, o = 6) => [o, -TH / 2], l: (w, o = 6) => [-o - w, -TH / 2], a: (w, o = 6) => [-w / 2, -(o - 1) - TH], b: (w, o = 6) => [-w / 2, o - 1], ar: (w, o = 6) => [o - 2, -3 - TH], al: (w, o = 6) => [-(o - 2) - w, -3 - TH], br: (w, o = 6) => [o - 2, 3], bl: (w, o = 6) => [-(o - 2) - w, 3] };
const ORDER = ["r", "l", "a", "b", "ar", "al", "br", "bl"];
function layoutTowns() {
  const nw = tw("888", 800) * 0.85 + 4;
  for (const t of TL) { const pk = t.poi && PK[t.poi]; t.w = pk ? Math.ceil(tw(t.n, pk.wt) * pk.k + 4 + (pk.num ? nw * pk.k : 0)) : t.sm ? Math.ceil((tw(t.n, 600) + 4 + nw) * SMK) : Math.ceil(tw(t.n, 600) + 4 + nw); t.code = null; t.minZ = Infinity; }
  const SC = z => 512 * Math.pow(2, z), PAD = 2.5, steps = [0, 0.5, 1];
  const boxAt = (t, code, sc) => { const [dx, dy] = ANCH[code](t.w, t.o); const x = t.m.x * sc, y = t.m.y * sc; return [x + dx - PAD, y + dy - PAD, x + dx + t.w + PAD, y + dy + TH + PAD]; };
  const dotAt = (t, sc) => { const x = t.m.x * sc, y = t.m.y * sc, d = t.hb; return [x - d, y - d, x + d, y + d]; };
  const hit = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
  let placed = [], forced = false; const zForce = map.getZoom();
  const TL1 = TL.filter(t => !t.sm && !t.poi), TLP_ = TL.filter(t => t.poi), TL2 = TL.filter(t => t.sm), forcedBy = new Map();   // 3 passes: towns (as before the passes / peaks existed), then passes / peaks / beaches / parks, then the extra tiers
  for (const cur of [TL1, TLP_, TL2]) for (let z = 4.6; z <= 12.51; z += 0.1) {   // unchanged from the town-number version: same placement at the Pacific NW views
    // spatial hash of everything placed so far, at this zoom and at two higher ones (a label must stay clear while zooming in)
    const H = steps.map(k => { const sc = SC(z + k), g = new Map(), add = (b, o) => { for (let gx = Math.floor(b[0] / 128); gx <= Math.floor(b[2] / 128); gx++) for (let gy = Math.floor(b[1] / 128); gy <= Math.floor(b[3] / 128); gy++) { const key = gx * 100003 + gy; (g.get(key) || g.set(key, []).get(key)).push(b); } };
      for (const t of placed) { add(boxAt(t, t.code, sc)); add(dotAt(t, sc)); } return { sc, g, add }; });
    const near = (h, b) => { for (let gx = Math.floor(b[0] / 128); gx <= Math.floor(b[2] / 128); gx++) for (let gy = Math.floor(b[1] / 128); gy <= Math.floor(b[3] / 128); gy++) { const l = h.g.get(gx * 100003 + gy); if (l) for (const o of l) if (hit(b, o)) return true; } return false; };
    const zF = cur === TLP_ ? ZFULL : zForce, forceNow = cur !== TL2 && !forcedBy.get(cur) && z >= zF - 0.09 - 1e-6; if (forceNow) forcedBy.set(cur, true);
    for (const t of cur) {
      if (t.code || t.fz > z + 1e-6) continue;
      const pref = t.side && ORDER.includes(t.side) ? t.side : "r", order = [pref, ...ORDER.filter(c => c !== pref)];
      for (const c of order) {
        if (H.every(h => !near(h, boxAt(t, c, h.sc)) && !near(h, dotAt(t, h.sc)))) {
          // the new label must also clear itself against the dots of towns placed in this same sweep (they are already in `placed` only next step)
          t.code = c; t.minZ = z; placed.push(t); for (const h of H) { h.add(boxAt(t, c, h.sc)); h.add(dotAt(t, h.sc)); } break;
        }
      }
      if (!t.code && forceNow && (t.req || t.poi === "pass" || t.poi === "peak")) {   // a reference town never waits for more zoom: at the opening view it takes the side that touches the fewest neighbours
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
  const MAJL = ["Seattle", "Portland", "Vancouver", "Spokane", "Boise", "Calgary", "Salt Lake City", "San Francisco", "Los Angeles", "San Diego", "Sacramento", "Las Vegas", "Phoenix", "Denver", "Albuquerque", "Edmonton", "Winnipeg", "Victoria", "Tacoma", "Eugene", "Kelowna", "Yakima", "Medford", "Bend", "Missoula", "Kamloops", "Bellingham", "Tri-Cities", "Kennewick", "Olympia", "Salem"];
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
  if (gustPlace === "on" || gustPlace === "above") gustNums();
  else {
  c.font = `600 ${size}px Montserrat`; c.fillStyle = "#e9ecf1"; c.textAlign = "center";
  // ticks: skip any whose label would touch the previous drawn one (precip keys bunch 0.01-0.5 into a few bins)
  // 11-01 8:55 AM (Benjamin t1992u "add a couple more numbers to the scale, maybe every 5 feet"): the max wave bars (5 ft numbers 40-85, one per bin)
  // allow a 0.3 em gap between numbers instead of 0.6 em, so 45 / 55 / 65 / 75 show; every other bar unchanged
  const tgap = P._kg != null ? P._kg : /^Max wave/.test(P.key || "") ? 0.3 : 0.6;
  let lastR = -1e9; (P.ticks || []).filter((t) => t >= lo && t <= hi).forEach((t) => { const tx = X(t), s_ = API.tickText(t, P), tw = c.measureText(s_).width;
    if (tx - tw / 2 < lastR + size * tgap) {
      // 11-01 8:30 AM (Benjamin: "Yes fix the tick label"): the top tick (e.g. 85 on max wave height) sits on the bar's right end and got
      // skipped next to 80; draw it left-aligned from the end (hanging just past the bar) when that clears the previous label
      const lx = tx + size * 0.2; if (Math.abs(t - hi) > 1e-9 || lx < lastR + size * 0.3) return;
      c.fillRect(tx - 2, y + h, 2, size * 0.35); c.textAlign = "left"; c.fillText(s_, lx, y + h + size * 1.35); c.textAlign = "center"; lastR = lx + tw; return;
    }
    lastR = tx + tw / 2; c.fillRect(tx - 1, y + h, 2, size * 0.35); c.fillText(s_, tx, y + h + size * 1.35); });
  }
  if (coreW) {
    const lab = `within ${P.core.km || 25} km`;
    let zs = size; c.font = `700 ${zs}px Montserrat`; c.textAlign = "center"; c.fillStyle = "#e9ecf1";
    while (zs > 10 && c.measureText(lab).width > coreW - 4) { zs -= 0.5; c.font = `700 ${zs}px Montserrat`; }
    c.fillText(lab, coreX + coreW / 2, y + h + size * 1.35);
  }
  c.textAlign = "left"; c.font = `700 ${size}px Montserrat`;
  const keyY = gustPlace === "above" ? y - Math.round(size * 0.85) - size * 0.9 : y - size * 0.55;
  c.fillText(P.key || "", x, keyY);
  return true;
}

// ---- 12-09 11:06 AM (Benjamin): Zoomable keys = the regular Studio frame's on-map key (same renderer, studio.js colorbar verbatim above;
// same layout numbers as studio.js drawStudioFrame): 9:16 full-width bar near the bottom above the credit + data-credit lines; 16:9 and the
// main map: bar on the left 58 % (max 1100), credit bottom-right. The dark legend box is hidden.
const KEYC = document.createElement("canvas"); KEYC.id = "skey"; KEYC.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none";
tOv.after(KEYC);
const KEYOV = document.createElement("canvas"), KEYHALO = document.createElement("canvas");
const FRK = frame === "916" ? { k: "v", W: 1080, H: 1920, pad: 64, bot: 330 } : frame === "169" ? { k: "h", W: 1920, H: 1080, pad: 56, bot: 150 } : { k: "h", W: 1920, H: 1080, pad: 56, bot: 150 };
let rm = null, KEYEXC = [];   // roads / shields map (created at load) and the key's rectangles (iframe px) it is clipped around
const rmEl = document.createElement("div"); rmEl.id = "rmap"; rmEl.style.cssText = "position:absolute;inset:0;pointer-events:none"; map.getCanvasContainer().appendChild(rmEl);
function setRoadMask() {
  const W = innerWidth, H = innerHeight, rs = KEYEXC.filter(r => r && r[2] > r[0] && r[3] > r[1]);
  if (!rs.length) { rmEl.style.clipPath = ""; return; }
  rmEl.style.clipPath = "polygon(evenodd, 0 0, " + W + "px 0, " + W + "px " + H + "px, 0 " + H + "px, 0 0" + rs.map(r => `, ${r[0]}px ${r[1]}px, ${r[0]}px ${r[3]}px, ${r[2]}px ${r[3]}px, ${r[2]}px ${r[1]}px, ${r[0]}px ${r[1]}px, 0 0`).join("") + ")";
}
let KEYBOX = null;   // [l, t, r, b] of everything the key draws, iframe px (towns slide clear of it)
function keyScale() { const W = KEYC.clientWidth || innerWidth, H = KEYC.clientHeight || innerHeight; return frame ? 1 : Math.max(0.5, Math.min(W / 1920, H / 1000) * 1.0); }
function keyCreditLines() {
  const z = CUR.z || {}; let dl = [];
  try { dl = [].concat(...API.credit(CUR.pid, CUR.P || {}).map(l => l.replace("  Basemap: Natural Earth.", "").split("  "))).filter(Boolean); } catch (e) { dl = []; }
  dl = dl.filter(l => !/public domain/i.test(l) && !/^Places:/i.test(l));   // 12-09 PM (Benjamin): public-domain credits are never shown; the GeoNames credit moves into the small corner line
  const src = `${(z.runline || "").split(" run ")[0]}${z.vlabel ? "  \u00b7  " + z.vlabel : ""}`;
  return { src, dl };
}
function drawStudioKey() {
  const W = innerWidth, H = innerHeight, dpr = devicePixelRatio || 1;
  if (KEYC.width !== Math.round(W * dpr) || KEYC.height !== Math.round(H * dpr)) { KEYC.width = Math.round(W * dpr); KEYC.height = Math.round(H * dpr); }
  for (const o of [KEYOV, KEYHALO]) if (o.width !== KEYC.width || o.height !== KEYC.height) { o.width = KEYC.width; o.height = KEYC.height; }
  const kc = KEYC.getContext("2d"); kc.setTransform(1, 0, 0, 1, 0, 0); kc.clearRect(0, 0, KEYC.width, KEYC.height);
  const P = CUR.P; if (!P) { KEYBOX = null; return; }
  const k = FRK.k, s = keyScale();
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
  const tickBot = cbY + barH + cbS * 1.35 + cbS * 0.3, top = cbY - cbS * 0.55 - cbS * 0.8;
  if (k === "v") KEYBOX = [0, top * s, W, H];
  else KEYBOX = [0, Math.min(top, cbY) * s, (f.pad + cbW + 20) * s, H];
  KEYEXC = k === "v" ? [KEYBOX] : [KEYBOX, [(f.W - f.pad - dMax) * s, (f.H - 54 - Math.max(0, dl.length - 1) * dlh - dfs - 6) * s, W, H]]; setRoadMask();
  window.__keyInfo = { box: KEYBOX && KEYBOX.slice(), k, s: +s.toFixed(3), cbY: +(cbY * s).toFixed(1), cbW: +(cbW * s).toFixed(1), barH: barH * s, cbS: cbS * s, ticks: (P.ticks || []).slice() };
}

const TLP = TL.filter(t => t.code);
function mkTown(t) {
  const e = document.createElement("div"); e.className = "tw";
  const lab = document.createElement("div"); lab.className = "lab"; lab.style.height = TH + "px";
  lab.innerHTML = `<span class="nm"></span><b class="nv"></b>`; lab.firstChild.textContent = t.n;
  let dot = document.createElement("i"); dot.className = "dot"; if (t.sm) e.classList.add("sm");
  if (t.poi) { e.classList.add("poi", "poi-" + t.poi);
    if (PK[t.poi].tri) { const NS = "http://www.w3.org/2000/svg"; dot = document.createElementNS(NS, "svg"); dot.setAttribute("class", "mk tri"); dot.setAttribute("viewBox", "0 0 5.5 5.5");
      dot.innerHTML = '<polygon points="2.75,0.45 5.05,5.05 0.45,5.05" fill="#3b2a5c" stroke="#fff" stroke-width="0.9" stroke-linejoin="miter" stroke-miterlimit="10"/>'; }
    else dot.className = "mk sp"; }
  if (t.poi) e.append(lab, dot); else e.append(dot, lab);   // POI markers come after the name, so the triangle paints over the name's white outline
  tOv.appendChild(e); t.el = e; t.lab = lab; t.nv = lab.lastChild; t.on = false; t.txt = null; return e;
}
// numbers: the product's value at the town's airport pin (sa / so), bilinear like the canvas map; formatted by the page (fmtVal)
function setTownNumbers() {
  const P = CUR.P, mode = (P && P.towns) || "numbers";
  for (const t of TL) { let txt = "", hide = mode === "none";
    if (!hide && CUR.G) { let v = sampleAt(CUR.G, CUR.F, t.sa ?? t.lat, t.so ?? t.lon, GL.cat);
      if (!(v === v) && CUR.G1) v = sampleAt(CUR.G1, CUR.F1, t.sa ?? t.lat, t.so ?? t.lon, GL.cat);
      if (!(v === v) || (WAVE.test(CUR.pid) && v < 0)) hide = true; else if (mode === "numbers" && !GL.cat) txt = CUR.pid === "refc" && v < 5 ? "\u2013" : API.fmt(P, v); }
    if (t.poi) { hide = false; if (t.poi !== "pass") txt = ""; }   // 12-09 PM: passes / peaks / beaches / parks never drop out for lack of a model value (name only without one; peaks, beaches, parks have no number)
    t.hide = hide; t.val = txt; if (t.el && t.txt !== txt) { t.nv.textContent = txt; t.txt = txt; } }
  map.triggerRepaint();
}
let tzW = 0, tzH = 0, UIR = [];
function readUI() { const o = map.getContainer().getBoundingClientRect(); UIR = [".hd", ".maplibregl-ctrl-group"].map(q => document.querySelector(q)).filter(e => e && e.offsetParent !== null).map(e => { const r = e.getBoundingClientRect(); return { l: r.left - o.left, r: r.right - o.left, t: r.top - o.top, b: r.bottom - o.top }; }); }
setInterval(readUI, 1000); addEventListener("resize", readUI); setTimeout(readUI, 0); addEventListener("resize", () => { try { drawStudioKey(); } catch (e) {} });
function codeOf(t, z) { return (t.lowCode && z < 4.6 - 1e-6) ? t.lowCode : t.code; }
function placeTowns() {
  const c = map.getContainer(); tzW = c.clientWidth; tzH = c.clientHeight; const z = map.getZoom(), PADE = 4, V = [], taken = [];
  const UIR0 = UIR; if (KEYBOX) UIR = UIR.concat([{ l: KEYBOX[0], t: KEYBOX[1], r: KEYBOX[2], b: KEYBOX[3] }]);   // the on-map key: labels slide clear of it
  for (const t of TLP) {
    let show = false;
    if (!t.hide && z >= (t.lowZ ?? t.minZ) - 1e-6) {
      const p = map.project([t.lon, t.lat]);
      if (KEYBOX && p.x >= KEYBOX[0] && p.x <= KEYBOX[2] && p.y >= KEYBOX[1] + 4 && p.y <= KEYBOX[3]) { if (t.el && t.on) { t.el.classList.remove("on"); t.on = false; t.el.style.transform = "translate3d(-9999px,0,0)"; } continue; }   // a town under the on-map key is not drawn (the Studio frames stop towns above the key)
      if (p.x >= 0 && p.x <= tzW && p.y >= 0 && p.y <= tzH) {
        if (!t.el) { mkTown(t); t.nv.textContent = t.val || ""; t.txt = t.val; }
        const code = codeOf(t, z); if (t.curCode !== code) { t.curCode = code; const [ax, ay] = ANCH[code](t.w, t.o), lf = code === "l" || code === "al" || code === "bl", ct = code === "a" || code === "b";
          t.lab.style.top = ay + "px"; t.lab.style.left = lf ? "" : (ct ? "0px" : ax + "px"); t.lab.style.right = lf ? (-(ax + t.w)) + "px" : ""; t.lab.style.setProperty("--cx", ct ? "-50%" : "0%"); }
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
  UIR = UIR0;
}
map.on("render", placeTowns);
window.__townsMissing = () => TL.filter(t => t.req && !t.on && map.getBounds().contains([t.lon, t.lat])).map(t => t.n + (t.code ? " (minZ " + t.minZ.toFixed(1) + ")" : " (never placed)"));
window.__townInfo = n => TL.filter(t => t.n === n).map(t => ({ n: t.n, code: t.code, minZ: t.minZ, hide: t.hide, fz: t.fz, el: !!t.el, on: t.on, forced: t.forced }));   // test hook
window.__moreState = () => TL.filter(t => t.sm).map(t => ({ n: t.n, on: !!t.on, minZ: t.code ? +t.minZ.toFixed(2) : null, fz: t.fz, lat: t.lat, lon: t.lon }));   // test hook
window.__poiState = () => TL.filter(t => t.poi).map(t => ({ n: t.n, poi: t.poi, on: !!t.on, minZ: t.code ? +t.minZ.toFixed(2) : null, lat: t.lat, lon: t.lon, hide: !!t.hide }));   // test hook
window.__towns = () => TLP.filter(t => t.on).map(t => ({ n: t.n, text: t.lab.textContent, ap: t.ap, x: t.el.getBoundingClientRect().x, y: t.el.getBoundingClientRect().y }));
map.on("load", async () => {
  map.addLayer(layer, firstAbove);
  map.addLayer({ id: "shore", type: "line", source: "openmaptiles", "source-layer": "water", paint: { "line-color": "#1f2329", "line-width": ["interpolate", ["linear"], ["zoom"], 5, 0.6, 10, 1.4], "line-opacity": 0.85 } }, firstAbove);
  map.moveLayer("shore", style.layers.find(L => /^(highway|tunnel|boundary)/.test(L.id)).id);
  map.addSource("frz", { type: "geojson", data: { type: "FeatureCollection", features: [] }, tolerance: 0.3 });   // 12-09 32 F dashed line
  map.addLayer({ id: "frz-halo", type: "line", source: "frz", layout: { "line-join": "round", "line-cap": "butt" }, paint: { "line-color": "#ffffff", "line-width": 3 } });
  map.addLayer({ id: "frz-line", type: "line", source: "frz", layout: { "line-join": "round", "line-cap": "butt" }, paint: { "line-color": "#0b1f4d", "line-width": 1.6 } });
  map.addSource("iso", { type: "geojson", data: { type: "FeatureCollection", features: [] }, tolerance: 0.3 });   // 12-09 isobars / height lines
  map.addLayer({ id: "iso-halo", type: "line", source: "iso", layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-color": "#ffffff", "line-width": 3 } });
  map.addLayer({ id: "iso-line", type: "line", source: "iso", layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-color": "#15171c", "line-width": 1 } });
  map.addLayer({ id: "iso-lab", type: "symbol", source: "iso", layout: { "symbol-placement": "line", "symbol-spacing": 420 * TXT, "text-field": ["get", "lab"], "text-font": ["Noto Sans Bold"],
    "text-size": 11.5 * TXT, "text-keep-upright": true, "text-max-angle": 30, "text-padding": 6 }, paint: { "text-color": "#15171c", "text-halo-color": "#ffffff", "text-halo-width": 1.6 * TXT } });
  // ---- 12-09 11:16 AM (Benjamin): highways / interstates and their shields in the WA forecast / alert maps' style.
  // Roads: alert/roads_wa.json (Natural Earth 1:10m) clipped to US land (mapgen foreign_land rule 10-22-26), so nothing is drawn in Canada.
  // Style: dark casing rgba(18,20,26,.92) + light core, interstate rgb(196,200,210) 3.4, US 2.45, state 1.85 (alert.js paintFrameRoads).
  // Shields: the official MUTCD PNGs alert/<k>.png, inner height (state 22 : 26) * max(frame)/1600 (alert.js shieldBox), one fixed spot per route.
  {
    const RS = frame === "916" ? 1920 / 1600 : frame === "169" ? 1920 / 1600 : Math.max(0.6, Math.max(innerWidth, innerHeight) / 1600);
    const roads = await fetch("data/roads_us.json").then(r => r.json());
    // 12-09 PM (Benjamin): highways and shields never draw over the key. They live on a second, transparent map synced to the main one, whose element is clipped
    // around the key's rectangles (keyExclude), so nothing of them reaches the key or its credit lines. Styling / layers / shields are unchanged.
    rm = new maplibregl.Map({ container: rmEl, style: { version: 8, sources: {}, layers: [] }, interactive: false, attributionControl: false, fadeDuration: 0, renderWorldCopies: false, minZoom: NA_MINZ, maxZoom: 12.5,
      center: map.getCenter(), zoom: map.getZoom(), canvasContextAttributes: { preserveDrawingBuffer: true } });
    await new Promise(r => rm.loaded() ? r() : rm.once("load", r));
    const syncR = () => rm.jumpTo({ center: map.getCenter(), zoom: map.getZoom() });
    map.on("move", syncR); map.on("resize", () => { rm.resize(); syncR(); }); rm.resize(); syncR(); setRoadMask();
    rm.addSource("rds", { type: "geojson", data: roads, tolerance: 0.2 });
    const RFADE = ["interpolate", ["linear"], ["zoom"], ZFULL - 0.7, 0, ZFULL - 0.25, 1];   // 12-09 PM (Benjamin): nothing drawn when zoomed out wider than the state (about 2x out: no road lines, no shields)
    const SHK = 0.7;   // 12-09 PM (Benjamin): smaller shields
    const clsF = cls => ["==", ["get", "cls"], cls];
    const zf = cls => cls === "interstate" ? null : cls === "us" ? ["any", [">=", ["zoom"], 5.0], ["<=", ["get", "rank"], 6]] : [">=", ["zoom"], 6.2];
    for (const [cls, w] of [["state", 1.85], ["us", 2.45], ["interstate", 3.4]]) {
      const f = zf(cls), flt = f ? ["all", clsF(cls), f] : clsF(cls);
      rm.addLayer({ id: "rds-" + cls + "-casing", type: "line", source: "rds", filter: flt, layout: { "line-join": "round", "line-cap": "round" },
        minzoom: ZFULL - 0.7, paint: { "line-color": "rgba(18,20,26,0.92)", "line-width": (w + 2.4) * RS, "line-opacity": RFADE } });
      rm.addLayer({ id: "rds-" + cls, type: "line", source: "rds", filter: flt, layout: { "line-join": "round", "line-cap": "round" },
        minzoom: ZFULL - 0.7, paint: { "line-color": cls === "interstate" ? "rgb(196,200,210)" : "rgb(168,172,182)", "line-width": w * RS, "line-opacity": RFADE } });
    }
    const SH = (await fetch("data/shields.json").then(r => r.json())).shields;
    const idx = await fetch("../../alert/shields_index.json").then(r => r.json());
    const feats = [];
    await Promise.all(SH.map(s => new Promise(res => {
      const img = new Image();
      img.onload = () => { const inner = (s.cls === "state" ? 22 : 26) * RS * SHK, meta = idx.files[s.k] || { }; const sc = inner / ((idx.inner || {})[s.cls] || 96);
        const id = "sh-" + s.k; try { if (!rm.hasImage(id)) rm.addImage(id, img, { pixelRatio: 1 / sc }); } catch (e) {}
        feats.push({ type: "Feature", properties: { icon: id, cls: s.cls, k: s.k, n: parseInt(s.ref.replace(/\D/g, "")) || 0 }, geometry: { type: "Point", coordinates: [s.lon, s.lat] } }); res(); };
      img.onerror = () => res();
      img.src = "../../alert/" + s.k + ".png?v=20261110sh4";
    })));
    rm.addSource("shd", { type: "geojson", data: { type: "FeatureCollection", features: feats } });
    // fixed positions, one per route; visibility by class from zoom only (never toggles while panning): interstate always, US from 5.0, state from 6.2
    rm.addLayer({ id: "shd", type: "symbol", source: "shd", minzoom: ZFULL - 0.5, paint: { "icon-opacity": RFADE }, layout: { "icon-image": ["get", "icon"], "icon-allow-overlap": true, "icon-ignore-placement": true,
      "icon-padding": 0, "symbol-sort-key": ["match", ["get", "cls"], "interstate", 0, "us", 1, 2] },
      filter: ["any", ["==", ["get", "cls"], "interstate"], ["all", ["==", ["get", "cls"], "us"], [">=", ["zoom"], 5.0]], ["all", ["==", ["get", "cls"], "state"], [">=", ["zoom"], ["case", [">=", ["get", "n"], 100], 9, 7.6]]]] });
    window.__shieldInfo = () => ({ n: feats.length, RS, z: map.getZoom() });
  }
  mapLoaded = true; const go = () => { const z = pend || API.state(); pend = null; CUR.key = ""; apply(z); };
  if (layer.gl) go(); else layer._pending = go;
  window.__zoomReady = true;
});
// Save image (the page's button): basemap + weather canvas, town labels, title and key, as one picture
window.__zoomSnapshot = async () => {
  await new Promise(r => { map.once("render", r); map.triggerRepaint(); });
  const mc_ = map.getCanvas(), dpr = mc_.width / mc_.clientWidth, W = mc_.width, H = mc_.height, out = document.createElement("canvas"); out.width = W; out.height = H;
  const g = out.getContext("2d"); g.drawImage(mc_, 0, 0);
  if (rm) { await new Promise(r => { rm.once("render", r); rm.triggerRepaint(); });   // highways / shields: clipped around the key like on screen
    g.save(); g.beginPath(); g.rect(0, 0, W, H); for (const r of KEYEXC) if (r && r[2] > r[0] && r[3] > r[1]) g.rect(r[0] * dpr, r[1] * dpr, (r[2] - r[0]) * dpr, (r[3] - r[1]) * dpr); g.clip("evenodd"); g.drawImage(rm.getCanvas(), 0, 0, W, H); g.restore(); }
  drawOverlays(); g.drawImage(ov, 0, 0, W, H); g.scale(dpr, dpr);
  const o = $("stage").getBoundingClientRect(), cs = e => getComputedStyle(e).font;
  for (const t of TLP) { if (!t.on || !t.el) continue; const d = t.el.querySelector(".dot, .mk").getBoundingClientRect(), l = t.lab.getBoundingClientRect(), cf = getComputedStyle(t.lab), fpx = parseFloat(cf.fontSize), cx = d.left - o.left + d.width / 2, cy = d.top - o.top + d.height / 2;
    const nm = t.n, nv = t.txt || "", y = l.top - o.top + l.height / 2; let x = l.left - o.left; g.textBaseline = "middle"; g.lineJoin = "round"; g.lineWidth = 3.2; g.strokeStyle = "#fff"; g.fillStyle = cf.color;
    g.font = `${cf.fontStyle} ${cf.fontWeight} ${fpx}px Montserrat`; g.strokeText(nm, x, y); g.fillText(nm, x, y); x += g.measureText(nm).width + 4;
    if (nv) { g.font = `${cf.fontStyle} 800 ${fpx}px Montserrat`; g.strokeText(nv, x, y); g.fillText(nv, x, y); }
    if (t.poi && PK[t.poi].tri) { const u = UPT; g.beginPath(); g.moveTo(cx, cy - 2.3 * u); g.lineTo(cx + 2.3 * u, cy + 2.3 * u); g.lineTo(cx - 2.3 * u, cy + 2.3 * u); g.closePath(); g.lineJoin = "miter"; g.lineWidth = 0.9 * u; g.strokeStyle = "#fff"; g.fillStyle = "#3b2a5c"; g.fill(); g.stroke(); }
    else { const r = t.poi || t.sm ? d.width / 2 : 3; g.beginPath(); g.arc(cx, cy, r, 0, 7); g.fillStyle = t.poi ? getComputedStyle(t.el.querySelector(".mk")).backgroundColor : "#1b1d22"; g.fill(); g.lineWidth = 1.3; g.strokeStyle = "#fff"; g.stroke(); } }
  const txt = (el, color) => { const r = el.getBoundingClientRect(); g.font = cs(el); g.fillStyle = color; g.textBaseline = "top"; g.shadowColor = "rgba(0,0,0,.7)"; g.shadowBlur = 6; g.fillText(el.textContent, r.left - o.left, r.top - o.top); g.shadowBlur = 0; };
  txt($("title"), "#fff"); txt($("valid"), "#f7a325");
  { const b = $("mdl"), r = b.getBoundingClientRect(); g.fillStyle = "#2f7df6"; g.beginPath(); g.roundRect(r.left - o.left, r.top - o.top, r.width, r.height, r.height / 2); g.fill(); g.font = cs(b); g.fillStyle = "#fff"; g.textBaseline = "middle"; g.textAlign = "center"; g.fillText(b.textContent, r.left - o.left + r.width / 2, r.top - o.top + r.height / 2); g.textAlign = "left"; txt($("runl"), "#fff"); }
  g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(KEYC, 0, 0, W, H);   // the Studio-style on-map key + credits
  return out;
};
