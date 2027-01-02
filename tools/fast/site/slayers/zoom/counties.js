// 01-01-2027 (Benjamin 12-31-2026 1:41 PM PT "Yeah just do zoomable"): county lines and county names on the Zoomable view only
// (the web / phone Zoomable map, never the Studio frames). Loaded lazily by embed.js after the first weather paint.
// Lines: US Census Bureau cartographic boundaries (data/counties.json, built by tools/fast/zoom_us_build/counties_zoom_build.py),
// thin, solid and subtle, drawn on the main map above the weather and below the state lines; the roads / shields overlay and the
// town / pass labels are above them. Names: a light DOM overlay placed under the roads overlay, so road lines, shields and the
// town / pass labels all draw over them; a county name is never drawn where it would touch a town, pass, airport or wave label,
// another county name, the title block or the colour key. Bigger counties get their names first; names thin out when zoomed out.
const map = window.__map;
const PH = !window.__zoomFrame && innerWidth < 700;
const KEY = "zoom:counties";
let on = true;
try { const v = localStorage.getItem(KEY); if (v === "0") on = false; } catch (e) {}
try { if (parent !== window && typeof parent.__zoomCounties === "boolean") on = parent.__zoomCounties; } catch (e) {}

const cc = map.getCanvasContainer();
const names = document.createElement("div"); names.id = "counties";
names.style.cssText = "position:absolute;inset:0;overflow:hidden;pointer-events:none";
const rmEl = document.getElementById("rmap");
if (rmEl) cc.insertBefore(names, rmEl); else cc.appendChild(names);
const st = document.createElement("style");
st.textContent = "#counties .cn{position:absolute;left:0;top:0;white-space:nowrap;font-family:Montserrat,system-ui,sans-serif;font-weight:600;letter-spacing:.6px;" +
  "color:rgba(34,38,46,.86);-webkit-text-stroke:2.4px rgba(255,255,255,.62);paint-order:stroke fill;transform:translate3d(-9999px,0,0);text-transform:uppercase}" +
  "body.phone #counties .cn{-webkit-text-stroke-width:1.8px}";
document.head.appendChild(st);

let DATA = null, loading = null, LABS = [], lineAdded = false;
const FIRST = map.getStyle().layers.find(L => L.id === "state_edge" || L.id === "boundary_2");

function load() {
  if (DATA || loading) return loading;
  loading = fetch("data/counties.json?v=20270101county1").then(r => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); }).then(d => {
    DATA = d;
    LABS = d.labels.map(([n, lon, lat, size]) => ({ n, lon, lat, size, el: null, w: 0, on: false }));
    apply();
  }).catch(() => { loading = null; setTimeout(() => { if (on) load(); }, 8000); });
  return loading;
}

function addLines() {
  if (lineAdded || !DATA) return;
  const fc = { type: "FeatureCollection", features: DATA.lines.map(cs => ({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: cs } })) };
  if (!map.getSource("counties")) map.addSource("counties", { type: "geojson", data: fc, tolerance: 0.5 });
  const before = FIRST && map.getLayer(FIRST.id) ? FIRST.id : undefined;
  map.addLayer({ id: "county-lines", type: "line", source: "counties", layout: { "line-join": "round", "line-cap": "round", visibility: on ? "visible" : "none" },
    paint: { "line-color": "#2b2f36", "line-opacity": ["interpolate", ["linear"], ["zoom"], 4, 0.22, 6, 0.34, 9, 0.42, 12, 0.46],
      "line-width": ["interpolate", ["linear"], ["zoom"], 4, 0.5, 7, 0.7, 10, 0.9, 13, 1.1] } }, before);
  lineAdded = true;
}

function apply() {
  if (!on) { if (lineAdded) map.setLayoutProperty("county-lines", "visibility", "none"); hideAll(); return; }
  if (!DATA) { load(); return; }
  addLines();
  if (lineAdded) map.setLayoutProperty("county-lines", "visibility", "visible");
  // the basemap's own dashed county lines (from zoom 8) would double the solid Census lines: hide them while counties are on
  try { if (map.getLayer("boundary_3")) map.setLayoutProperty("boundary_3", "visibility", "none"); } catch (e) {}
  lastSig = ""; lastCam = ""; schedule();
}
function hideAll() {
  for (const L of LABS) if (L.el && L.on) { L.el.style.transform = "translate3d(-9999px,0,0)"; L.on = false; }
  try { if (map.getLayer("boundary_3")) map.setLayoutProperty("boundary_3", "visibility", "visible"); } catch (e) {}
}

window.__zoomCountiesSet = v => { on = !!v; try { localStorage.setItem(KEY, on ? "1" : "0"); } catch (e) {} apply(); };
window.__zoomCountiesState = () => ({ on, loaded: !!DATA, lines: lineAdded && on, shown: LABS.filter(L => L.on).map(L => L.n) });

// ---- name placement
const mctx = document.createElement("canvas").getContext("2d");
const FS = PH ? 8.6 : 11;
mctx.font = "600 " + FS + "px Montserrat, system-ui, sans-serif";
const widthOf = t => { let w = 0; for (const ch of t.toUpperCase()) w += mctx.measureText(ch).width + 0.6; return w; };
function mk(L) { const el = document.createElement("div"); el.className = "cn"; el.textContent = L.n; el.style.fontSize = FS + "px"; el.style.lineHeight = Math.round(FS * 1.2) + "px"; names.appendChild(el); L.el = el; L.w = widthOf(L.n); L.h = Math.round(FS * 1.2); }

// how big a county must be on screen (px, sqrt of its area) before its name is drawn: zoomed out, only the big counties
function minPx(z) { return z < 5 ? 150 : z < 6 ? 110 : z < 7 ? 80 : z < 8 ? 58 : z < 9.5 ? 40 : 26; }
const GAP = PH ? 26 : 40;   // px between county names, so they never crowd

let lastSig = "", pending = 0, lastCam = "", lastScan = -1e9;
function schedule() { if (pending) return; pending = requestAnimationFrame(() => { pending = 0; if (!on || !DATA) return; if (window.__zoomMoving) { syncMove(); return; } place(); }); }
function syncMove() {
  if (!on || !DATA) return;
  for (const L of LABS) {
    if (!L.el || !L.on) continue;
    const p = map.project([L.lon, L.lat]);
    const x0 = p.x - L.w / 2, y0 = p.y - L.h / 2;
    const tr = "translate3d(" + x0.toFixed(1) + "px," + y0.toFixed(1) + "px,0)";
    if (L.tr !== tr) { L.el.style.transform = tr; L.tr = tr; }
  }
}
function onRender() {
  if (!on || !DATA) return;
  if (window.__zoomMoving) { syncMove(); return; }
  // Hour changes repaint without moving the camera. Do that county check on the next frame,
  // as before, so it does not sit in front of the weather hour swap. Gestures still sync now.
  schedule();
}
function place() {
  if (!on || !DATA) return;
  const c = map.getCenter(), z = map.getZoom(), W = map.getContainer().clientWidth, H = map.getContainer().clientHeight;
  // hour scrubbing repaints without moving the camera: re-check the town labels at most twice a second then, every frame while panning / zooming
  const camSig = [c.lng.toFixed(5), c.lat.toFixed(5), z.toFixed(4), W, H].join("|");
  const now = performance.now();
  if (camSig === lastCam && now - lastScan < 500) return;
  lastCam = camSig; lastScan = now;
  // town / pass labels move only when the camera or the label layout changes; re-place names only then
  const towns = document.getElementById("towns");
  const sig = [c.lng.toFixed(5), c.lat.toFixed(5), z.toFixed(4), W, H].join("|");
  const boxes = [];
  const o = map.getContainer().getBoundingClientRect();
  for (const sel of ["#towns .tw.on", "#airpts .ap", "#wavelabs .tw.on"]) for (const t of document.querySelectorAll(sel)) {
    for (const q of t.querySelectorAll(".lab, .dot, .mk")) { const r = q.getBoundingClientRect(); if (r.width > 0 && r.height > 0) boxes.push([r.left - o.left, r.top - o.top, r.right - o.left, r.bottom - o.top]); }
  }
  const full = sig + "|" + boxes.map(b => b.map(Math.round).join(",")).join(";");
  if (full === lastSig) return;
  lastSig = full;
  const ui = [];
  const addR = el => { if (!el || el.offsetParent === null) return; const r = el.getBoundingClientRect(); if (r.width > 0) ui.push([r.left - o.left, r.top - o.top, r.right - o.left, r.bottom - o.top]); };
  addR(document.querySelector(".hd")); addR(document.getElementById("leg"));
  const hit = (a, b, m) => a[0] < b[2] + m && b[0] < a[2] + m && a[1] < b[3] + m && b[1] < a[3] + m;
  const pxPerDeg = 512 * Math.pow(2, z) / 360;
  const need = minPx(z), kept = [];
  for (const L of LABS) {   // sorted biggest county first by the builder
    let show = false;
    const k = Math.cos(L.lat * Math.PI / 180);
    if (L.size * pxPerDeg * Math.sqrt(k) >= need) {
      const p = map.project([L.lon, L.lat]);
      if (!L.el) mk(L);
      const x0 = p.x - L.w / 2, y0 = p.y - L.h / 2, b = [x0, y0, x0 + L.w, y0 + L.h];
      if (b[0] >= 2 && b[2] <= W - 2 && b[1] >= 2 && b[3] <= H - 2 && !boxes.some(q => hit(b, q, 3)) && !ui.some(q => hit(b, q, 3)) &&
          !kept.some(q => hit(b, q, GAP))) {
        kept.push(b); show = true;
        const tr = "translate3d(" + x0.toFixed(1) + "px," + y0.toFixed(1) + "px,0)";
        if (L.tr !== tr || !L.on) { L.el.style.transform = tr; L.tr = tr; }
      }
    }
    if (L.el && show !== L.on) { if (!show) L.el.style.transform = "translate3d(-9999px,0,0)"; L.on = show; }
  }
}
map.on("render", onRender);
map.on("moveend", () => { if (window.__zoomMoving) return; lastSig = ""; lastCam = ""; lastScan = -1e9; place(); lastCam = ""; });
window.addEventListener("zoomidle", () => { lastSig = ""; lastCam = ""; lastScan = -1e9; place(); });
if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { for (const L of LABS) if (L.el) L.w = widthOf(L.n); lastSig = ""; lastCam = ""; schedule(); });
apply();
