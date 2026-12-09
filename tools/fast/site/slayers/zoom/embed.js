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
  if (/^boundary_/.test(L.id)) L.paint = Object.assign(L.paint || {}, { "line-color": "#2a2e35", "line-opacity": 0.7 });
}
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
uniform vec4 u_a0, u_b0, u_a1, u_b1; uniform vec2 u_s0, u_s1; uniform int u_t0, u_t1, u_nl, u_cat, u_has1;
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
float val(highp sampler2D g, vec2 rc, vec2 S, out float ok){
  ok = 0.0; if (rc.x < -0.5 || rc.y < -0.5 || rc.x > S.y - 0.5 || rc.y > S.x - 0.5) return 0.0;
  if (u_cat == 1) { ivec2 p = ivec2(clamp(floor(rc.y + 0.5), 0.0, S.x - 1.0), clamp(floor(rc.x + 0.5), 0.0, S.y - 1.0)); float v = fetchv(g, p); ok = v > -1e29 ? 1.0 : 0.0; return v; }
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
  vec2 rc0 = proj(u_t0, u_a0, u_b0, la, lo); float ok0; float v0 = val(u_g0, rc0, u_s0, ok0);
  vec4 c0 = ok0 > 0.5 ? colorOf(v0) : vec4(0.0);
  float d0 = min(min(rc0.x, rc0.y), min(u_s0.y - 1.0 - rc0.x, u_s0.x - 1.0 - rc0.y));
  float w0 = u_has1 == 1 ? smoothstep(0.0, u_ramp, d0) : smoothstep(-0.5, 1.5, d0);
  vec4 c = c0; float a = c0.a * w0;
  if (u_has1 == 1 && w0 < 0.999) { vec2 rc1 = proj(u_t1, u_a1, u_b1, la, lo); float ok1; float v1 = val(u_g1, rc1, u_s1, ok1);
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
    gl.uniform1i(U("u_has1"), GL.g1 ? 1 : 0); gl.uniform1i(U("u_nl"), GL.nl); gl.uniform1i(U("u_cat"), GL.cat ? 1 : 0);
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
  if (!z) return; const key = `${z.rk}/${z.pid}/${z.f}`; if (key === CUR.key && GL.ready) { header(z); return; }
  const my = ++applySeq;
  const md = API.model(z.run), P = API.prod(z.run, z.pid);
  if (!P) { showMsg("This product is not available for this model."); return; }
  let D; try { D = await API.field(z.run, z.pid, z.f); } catch (e) {
    if (my !== applySeq) return;   // like the canvas map: no weather drawn for an hour / run that has none (the page shows its own note and jump button)
    showMsg(String(e && e.message).startsWith("nodata:") ? `No ${z.title} map at F+${z.f}` : "This map could not load");
    GL.ready = false; Object.assign(CUR, { key: "", G: null, F: null, G1: null, F1: null, D: null, D1: null, P, md, pid: z.pid }); header(z); setTownNumbers(); drawIso(); map.triggerRepaint();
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
  Object.assign(GL, { g0: G, g1: G1, nl: L.length, cat: P.fill === "prt", under: P.under ? [...hex(P.under).map(x => x / 255), 1] : [0, 0, 0, 0],
    over: P.over ? [...hex(P.over).map(x => x / 255), 1] : (P.colors ? [...cols[cols.length - 1].map(x => x / 255), 1] : [0, 0, 0, 0]),
    mins: P.min_show != null ? P.min_show : -1e29, op: /refc|ptype|prt/.test(z.pid + (P.fill || "")) ? 0.92 : 0.86, ramp: md.m === "nbm" ? 24 : 20, ready: true });
  if (!P.over && !P.colors) GL.over = [0, 0, 0, 0];
  const prodChanged = !CUR.P || CUR.P !== P;
  Object.assign(CUR, { key, z, P, G, F: D.fill, G1, F1: mate && mate.D.fill, D, D1: mate && mate.D, md, pid: z.pid });
  if (prodChanged) drawLegend(P, z.pid);
  header(z); setTownNumbers(); map.triggerRepaint(); setTimeout(() => { if (my === applySeq) drawIso(); }, 0);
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
    for (let L = Math.max(Math.ceil(mn / every) * every, L0); L <= mx; L += every) {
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
  const col = I.color || "#15171c", lw = (I.lw || 1) * 1.33 * TXT, halo = (I.halo || 2) * 1.33 * TXT;
  map.setPaintProperty("iso-line", "line-color", col); map.setPaintProperty("iso-line", "line-width", lw);
  map.setPaintProperty("iso-halo", "line-width", lw + halo); map.setPaintProperty("iso-lab", "text-color", col);
  window.__isoInfo = { n: feats.length, ms: Math.round(performance.now() - t0), every: I.every };
  window.__isoCheck = () => { let n = 0, bad = 0, worst = 0;   // test hook: each line point's own value vs its level
    for (const f of feats) for (const [lo, la] of f.geometry.coordinates.filter((_, k) => k % 7 === 0)) { let v = sampleAt(CUR.G, D.iso, la, lo, false);
      if (!(v === v) && CUR.G1) v = sampleAt(CUR.G1, CUR.D1.iso, la, lo, false); if (!(v === v)) continue; n++; const e = Math.abs(v - f.properties.v); worst = Math.max(worst, e); if (e > I.every * 0.25) bad++; }
    return { n, bad, worst: Math.round(worst * 100) / 100 }; };
}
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
function drawLegend(P, pid) {
  const c = $("lc").getContext("2d"), C = (P.colors || []), L = P.levels || [], W = 600; $("lt").textContent = P.key || P.title || pid; c.clearRect(0, 0, W, 24);
  C.forEach((col, k) => { c.fillStyle = col; c.fillRect(Math.floor(k / C.length * W), 0, Math.ceil(W / C.length) + 1, 24); });
  const lb = $("lb"); lb.innerHTML = "";
  const pos = t => { for (let k = 0; k < L.length - 1; k++) if (t >= L[k] && t <= L[k + 1]) return (k + (t - L[k]) / (L[k + 1] - L[k])) / C.length; return null; };
  let T = Array.isArray(P.ticks) && P.ticks.length ? P.ticks : L.filter((_, k) => k % Math.max(1, Math.round(L.length / 8)) === 0);
  if (P.fill === "prt") T = [];
  const lw = $("lb").clientWidth || 300, fsz = parseFloat(getComputedStyle($("lb")).fontSize) || 11, gap = Math.max(0.06, fsz * 2.9 / lw);   // labels never touch (about 3 digits apart)
  let last = -1; for (const t of T) { const x = pos(t); if (x == null || x - last < gap) continue; last = x; const s = document.createElement("span"); s.style.left = (x * 100) + "%"; s.textContent = tickTxt(t); lb.appendChild(s); }
}
addEventListener("keydown", e => { if (e.key === "ArrowRight" || e.key === "ArrowLeft" || e.key === " ") { e.preventDefault(); try { API.key(e.key); } catch (err) { /* page gone */ } } });
// hover readout
map.on("mousemove", e => {
  const tip = $("tip"); if (!CUR.P || !CUR.G) { tip.style.display = "none"; return; }
  const { lng, lat } = e.lngLat; let v = sampleAt(CUR.G, CUR.F, lat, lng, GL.cat);
  let srcG = CUR.G, srcD = CUR.D;
  if (!(v === v) && CUR.G1) { v = sampleAt(CUR.G1, CUR.F1, lat, lng, GL.cat); srcG = CUR.G1; srcD = CUR.D1; }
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
try { await document.fonts.load("600 12px Montserrat"); await document.fonts.load("800 12px Montserrat"); } catch (e) {}
const TFS = 12.5 * TXT, TH = Math.round(TFS * 1.18), tOv = document.getElementById("towns");
tOv.style.setProperty("--tfs", TFS + "px"); tOv.style.setProperty("--th", TH + "px");
const TL = TWN.map((t, id) => Object.assign(t, { id, m: mc(t.lon, t.lat) }));   // every town; one with no value in the current model shows no label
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
// numbers: the product's value at the town's airport pin (sa / so), bilinear like the canvas map; formatted by the page (fmtVal)
function setTownNumbers() {
  const P = CUR.P, mode = (P && P.towns) || "numbers";
  for (const t of TL) { let txt = "", hide = mode === "none";
    if (!hide && CUR.G) { let v = sampleAt(CUR.G, CUR.F, t.sa ?? t.lat, t.so ?? t.lon, GL.cat);
      if (!(v === v) && CUR.G1) v = sampleAt(CUR.G1, CUR.F1, t.sa ?? t.lat, t.so ?? t.lon, GL.cat);
      if (!(v === v) || (WAVE.test(CUR.pid) && v < 0)) hide = true; else if (mode === "numbers" && !GL.cat) txt = CUR.pid === "refc" && v < 5 ? "\u2013" : API.fmt(P, v); }
    t.hide = hide; t.val = txt; if (t.el && t.txt !== txt) { t.nv.textContent = txt; t.txt = txt; } }
  map.triggerRepaint();
}
let tzW = 0, tzH = 0, UIR = [];
function readUI() { const o = map.getContainer().getBoundingClientRect(); UIR = [".hd", ".legend", ".maplibregl-ctrl-group"].map(q => document.querySelector(q)).filter(e => e && e.offsetParent !== null).map(e => { const r = e.getBoundingClientRect(); return { l: r.left - o.left, r: r.right - o.left, t: r.top - o.top, b: r.bottom - o.top }; }); }
setInterval(readUI, 1000); addEventListener("resize", readUI); setTimeout(readUI, 0);
function codeOf(t, z) { return (t.lowCode && z < 4.6 - 1e-6) ? t.lowCode : t.code; }
function placeTowns() {
  const c = map.getContainer(); tzW = c.clientWidth; tzH = c.clientHeight; const z = map.getZoom(), PADE = 4, V = [], taken = [];
  for (const t of TLP) {
    let show = false;
    if (!t.hide && z >= (t.lowZ ?? t.minZ) - 1e-6) {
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
map.on("load", () => {
  map.addLayer(layer, firstAbove);
  map.addLayer({ id: "shore", type: "line", source: "openmaptiles", "source-layer": "water", paint: { "line-color": "#1f2329", "line-width": ["interpolate", ["linear"], ["zoom"], 5, 0.6, 10, 1.4], "line-opacity": 0.85 } }, firstAbove);
  map.moveLayer("shore", style.layers.find(L => /^(highway|tunnel|boundary)/.test(L.id)).id);
  map.addSource("iso", { type: "geojson", data: { type: "FeatureCollection", features: [] }, tolerance: 0.3 });   // 12-09 isobars / height lines
  map.addLayer({ id: "iso-halo", type: "line", source: "iso", layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-color": "rgba(255,255,255,0.55)", "line-width": 3 } });
  map.addLayer({ id: "iso-line", type: "line", source: "iso", layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-color": "#15171c", "line-width": 1 } });
  map.addLayer({ id: "iso-lab", type: "symbol", source: "iso", layout: { "symbol-placement": "line", "symbol-spacing": 420 * TXT, "text-field": ["get", "lab"], "text-font": ["Noto Sans Bold"],
    "text-size": 11.5 * TXT, "text-keep-upright": true, "text-max-angle": 30, "text-padding": 6 }, paint: { "text-color": "#15171c", "text-halo-color": "#ffffff", "text-halo-width": 1.6 * TXT } });
  mapLoaded = true; const go = () => { const z = pend || API.state(); pend = null; CUR.key = ""; apply(z); };
  if (layer.gl) go(); else layer._pending = go;
  window.__zoomReady = true;
});
// Save image (the page's button): basemap + weather canvas, town labels, title and key, as one picture
window.__zoomSnapshot = async () => {
  await new Promise(r => { map.once("render", r); map.triggerRepaint(); });
  const mc_ = map.getCanvas(), dpr = mc_.width / mc_.clientWidth, W = mc_.width, H = mc_.height, out = document.createElement("canvas"); out.width = W; out.height = H;
  const g = out.getContext("2d"); g.drawImage(mc_, 0, 0); g.scale(dpr, dpr);
  const o = $("stage").getBoundingClientRect(), cs = e => getComputedStyle(e).font;
  for (const t of TLP) { if (!t.on || !t.el) continue; const d = t.el.querySelector(".dot").getBoundingClientRect(), l = t.lab.getBoundingClientRect();
    g.beginPath(); g.arc(d.left - o.left + d.width / 2, d.top - o.top + d.height / 2, 3, 0, 7); g.fillStyle = "#1b1d22"; g.fill(); g.lineWidth = 1.3; g.strokeStyle = "#fff"; g.stroke();
    const nm = t.n, nv = t.txt || "", y = l.top - o.top + l.height / 2; let x = l.left - o.left; g.textBaseline = "middle"; g.lineJoin = "round"; g.lineWidth = 3.2; g.strokeStyle = "#fff"; g.fillStyle = "#14161a";
    g.font = `600 ${TFS}px Montserrat`; g.strokeText(nm, x, y); g.fillText(nm, x, y); x += g.measureText(nm).width + 4;
    if (nv) { g.font = `800 ${TFS}px Montserrat`; g.strokeText(nv, x, y); g.fillText(nv, x, y); } }
  const txt = (el, color) => { const r = el.getBoundingClientRect(); g.font = cs(el); g.fillStyle = color; g.textBaseline = "top"; g.shadowColor = "rgba(0,0,0,.7)"; g.shadowBlur = 6; g.fillText(el.textContent, r.left - o.left, r.top - o.top); g.shadowBlur = 0; };
  txt($("title"), "#fff"); txt($("valid"), "#f7a325");
  { const b = $("mdl"), r = b.getBoundingClientRect(); g.fillStyle = "#2f7df6"; g.beginPath(); g.roundRect(r.left - o.left, r.top - o.top, r.width, r.height, r.height / 2); g.fill(); g.font = cs(b); g.fillStyle = "#fff"; g.textBaseline = "middle"; g.textAlign = "center"; g.fillText(b.textContent, r.left - o.left + r.width / 2, r.top - o.top + r.height / 2); g.textAlign = "left"; txt($("runl"), "#fff"); }
  { const lg = $("leg"), r = lg.getBoundingClientRect(); g.fillStyle = "rgba(17,19,22,.82)"; g.beginPath(); g.roundRect(r.left - o.left, r.top - o.top, r.width, r.height, 12); g.fill();
    txt($("lt"), "#fff"); const c = $("lc"), cr = c.getBoundingClientRect(); g.drawImage(c, cr.left - o.left, cr.top - o.top, cr.width, cr.height);
    for (const s of $("lb").children) { const sr = s.getBoundingClientRect(); g.font = cs(s); g.fillStyle = "#a7abb3"; g.textBaseline = "top"; g.fillText(s.textContent, sr.left - o.left, sr.top - o.top); } }
  { const c = $("cred"), r = c.getBoundingClientRect(); g.font = cs(c); g.fillStyle = "rgba(255,255,255,.75)"; g.textBaseline = "top"; g.textAlign = "right"; g.fillText(c.textContent, r.right - o.left, r.top - o.top); }
  return out;
};
