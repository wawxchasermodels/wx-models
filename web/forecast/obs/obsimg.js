/* Radar + GOES-West satellite layers for the Observations map (fast site only, 11-03-26, Benjamin: toggleable, both OFF by default,
   same zoom / pan as the map, loop of recent frames). Loaded after obs.js; plugs in through Obs.hook().
   Data is fetched straight from the browser (all three servers send CORS "*", so saved images and videos stay exportable). No keys,
   no server, nothing stored by us.
     Radar      NOAA/NWS NCEP MRMS quality-controlled base reflectivity mosaic, 1 km, new frame every ~2 min
                WMS https://opengeo.ncep.noaa.gov/geoserver/conus/conus_bref_qcd/ows  (US government work, public domain)
     Satellite  NOAA GOES-West (GOES-18) ABI via NASA GIBS (WMS epsg4326 "best"), 10-min frames, ~35-60 min behind real time
                GOES-West_ABI_Band13_Clean_Infrared (10.3 um "Clean IR") and GOES-West_ABI_GeoColor (CIRA/NOAA GeoColor)
                NASA: "We acknowledge the use of imagery provided by services from NASA's Global Imagery Browse Services (GIBS),
                part of NASA's Earth Science Data and Information System (ESDIS)." (shown in the page credits, downloads and Studio)
                GeoColor: imagery provided by NOAA/NESDIS/STAR; "Please credit CIRA/NOAA".
   Each frame is one lat/lon (plate carree) image of a fixed box; a WebGL pass reprojects it per pixel into the obs map's own
   Lambert projection and the current zoom / pan, then the result is drawn under the coastlines, borders, isobars and stations.
   Two boxes per source: "detail" (Pacific NW, used when zoomed in) and "wide" (West + western Canada view).
   11-03 (t2224u, t2238u) Mid-level water vapor (GOES-West ABI band 9, 6.9 um) straight from NOAA: NOAA/NESDIS/STAR CDN
     https://cdn.star.nesdis.noaa.gov/GOES18/ABI/SECTOR/{pnw,wus}/09/ (CORS "*"; STAR: "Users are free to use the images ... as they
     wish, as long as credit is given to the NOAA / NESDIS Center for Satellite Applications and Research"). Each JPG is a crop of the
     GOES-18 ABI fixed grid (geostationary view, sub-point 137.0 W); the crop offsets / pixel sizes below were fitted to the red map lines
     NOAA draws on the image (99% of them within 1 px, stable over the 10 days kept) and are re-checked on every frame (alignment test
     below: a frame that no longer lines up is not shown). Before use the burned-in red lines are masked and filled from the pixels
     around them, and the NOAA logo + time bar are cut off (our own coastlines / borders draw on top). PNW sector (1200 px, every 5 min)
     over the West US sector (1000 px = 2 km, every 10 min) over the full disk (1808 px = 6 km, every 10 min, fills the rest). The CDN lists ~10 days of frames, so the full loop is there on first open.
   11-12 GeoColor / Clean IR line removal must only follow thin bright map strokes seeded from the fitted ref points; a global isolated-bright or red-minus-green test also matches cloud highlights and the fill turns them into tiles.
   12-17 (Benjamin t4191u "Make precip type radar be available on our observations map") "Precip type" button next to Radar:
     the same MRMS base reflectivity frames / loop, recoloured by precipitation type with the chase overlay's precip-type colours
     (rain greens -> yellow / red, snow blues, Mixed pinks / purples; light -> heavy). Type = NOAA/NWS NCEP MRMS precipitation type
     WMS https://opengeo.ncep.noaa.gov/geoserver/conus/conus_pcpn_typ/ows (every 2 min, ~2 h kept, CORS "*"), fetched for the same box,
     size and time as each reflectivity frame (nearestValue picks the closest type scan). 12-19 (Benjamin pt4284u): cool stratiform (cyan) is cool stratiform rain = Rain, no longer Mixed as on the
     chase overlay. The recolour is a WebGL pass (reflectivity colour -> intensity level via a lookup texture built from the MRMS
     colour scale, type colour -> rain / snow / Mixed), so no per-pixel CPU work. A frame whose type image is missing, late or empty is
     drawn as plain reflectivity. Radar and Precip type are two views of one radar loop (never both on).
   11-03 (t2226u) "Hide menu" button: collapses the view / layer / satellite chips (choice kept in localStorage obsMenuMin). */
"use strict";
const ObsImg = (() => {
  const RAD_WMS = "https://opengeo.ncep.noaa.gov/geoserver/conus/conus_bref_qcd/ows";
  const GIBS_WMS = "https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi";
  const GIBS_ACK = "We acknowledge the use of imagery provided by services from NASA's Global Imagery Browse Services (GIBS), part of NASA's Earth Science Data and Information System (ESDIS).";
  const GIBS_ACK2 = ["We acknowledge the use of imagery provided by services from NASA's Global Imagery Browse Services (GIBS),", "part of NASA's Earth Science Data and Information System (ESDIS)."];   // Studio: two lines
  const GIBS_DOM = (layer) => `https://gibs.earthdata.nasa.gov/wmts/epsg4326/best/1.0.0/${layer}/default/2km/all/`;
  // box = [west, south, east, north] degrees; px = image width x height (radar detail 0.0125 deg ~1 km, satellite detail 0.02 deg ~1.5-2 km)
  const SRC = {
    radar: { label: "Radar", kind: "rad", layer: "conus_bref_qcd", fmt: "image/png", alpha: 0.88, n: 24, stepMin: 5, refreshMin: 4,
      tiles: { detail: { box: [-130, 39, -104, 53], px: [2080, 1120] }, wide: { box: [-130, 30, -100, 55], px: [1200, 1250] } },
      credit: "Radar: NOAA/NWS MRMS base reflectivity (public domain)" },
    // 11-12: Clean IR and GeoColor use the same NOAA/NESDIS/STAR sectors as water vapor. NASA GIBS WMS GetMap
    // was hanging / 504ing, so those loops never started and Play did nothing.
    ir: { label: "Clean IR", kind: "star", band: "13", alpha: 1, n: 24, stepMin: 10, refreshMin: 10,
      tiles: { detail: { box: [-126, 32, -108, 50] }, wide: { box: [-160, 20, -100, 62] } },
      credit: "Satellite: NOAA GOES-West and GOES-East Clean IR (band 13), NOAA/NESDIS/STAR" },
    gc: { label: "GeoColor", kind: "star", band: "GEOCOLOR", alpha: 1, n: 24, stepMin: 10, refreshMin: 10,
      tiles: { detail: { box: [-126, 32, -108, 50] }, wide: { box: [-160, 20, -100, 62] } },
      credit: "Satellite: NOAA GOES-West and GOES-East GeoColor, NOAA/NESDIS/STAR, CIRA/NOAA" },
        // detail = PNW sector over the West US sector; wide = West US sector (the box is only used to pick the tile)
    wv: { label: "Water vapor", kind: "star", band: "09", alpha: 1, n: 24, stepMin: 5, refreshMin: 4,
      tiles: { detail: { box: [-126, 32, -108, 50] }, wide: { box: [-160, 20, -100, 62] } },
      credit: "Satellite: NOAA GOES-West and GOES-East Mid-Level Water Vapor (band 9), NOAA/NESDIS/STAR" },
  };
  const PILL = { radar: "Radar", ir: "Satellite Clean IR (band 13)", gc: "Satellite GeoColor", wv: "Satellite Mid-Level Water Vapor (band 9)" };
  const PT_WMS = "https://opengeo.ncep.noaa.gov/geoserver/conus/conus_pcpn_typ/ows";
  const ST = { radar: false, ptype: false, sat: "", pt: new Map(), ptq: [], ptRun: 0, frames: { radar: [], ir: [], gc: [], wv: [] }, img: new Map(), idx: -1, playing: true, timer: 0, last: 0,
    timesAt: {}, hold: false, blank: new Set(), all: { radar: [], ir: [], gc: [], wv: [] }, gl: null, glFail: "", sig: 0, msg: "", obs: null };
  const tf = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", minute: "2-digit" });
  const $ = (id) => document.getElementById(id);
  const on = () => [...(ST.radar ? ["radar"] : []), ...(ST.sat ? [ST.sat] : [])];
  const bump = () => { ST.sig++; if (ST.obs) ST.obs.imgSig = ST.sig + ":" + on().join() + ":" + ST.idx; };

  /* ---- frame times ---- */
  async function times(id) {
    const s = SRC[id], now = Date.now();
    if (s.kind === "star") return starTimes(id);
    if (ST.timesAt[id] && now - ST.timesAt[id] < s.refreshMin * 60e3 && ST.frames[id].length) return ST.frames[id];
    let all = [];
    // a frame that was still black last time gets another try with each new time list
    for (const k of [...ST.blank]) if (k.startsWith(id + "|")) { ST.blank.delete(k); const t = k.slice(id.length + 1); for (const tl of ["detail", "wide"]) ST.img.delete(id + "|" + tl + "|" + t); }
    if (s.kind === "rad") {
      const x = await (await fetch(RAD_WMS + "?service=WMS&request=GetCapabilities&version=1.3.0", { cache: "no-store" })).text();
      const m = x.match(/<Dimension[^>]*name="time"[^>]*>([^<]*)</); if (!m) throw new Error("radar times");
      all = m[1].split(",").map((t) => t.trim()).filter(Boolean);
    } else {
      const a = new Date(now - 8 * 3600e3).toISOString().slice(0, 19) + "Z", b = new Date(now + 600e3).toISOString().slice(0, 19) + "Z";
      const x = await (await fetch(GIBS_DOM(s.layer) + `${a}--${b}.xml`, { cache: "no-store" })).text();
      const m = x.match(/<Domain>([^<]*)<\/Domain>/); if (!m) throw new Error("satellite times");
      for (const part of m[1].split(",")) {   // "start/end/PT10M" or a single time
        const [t0, t1, per] = part.split("/"); if (!t1) { all.push(t0); continue; }
        const st = (+((per || "PT10M").match(/(\d+)M/) || [0, 10])[1]) * 60e3;
        for (let t = Date.parse(t1); t >= Date.parse(t0) && all.length < 400; t -= st) all.push(new Date(t).toISOString().replace(".000Z", "Z"));
      }
      all.sort();
    }
    // newest n frames at least stepMin apart (radar comes every ~2 min; a 5-min step gives a 2-hour loop, about all the radar server keeps)
    const pick = [], gap = s.stepMin * 60e3 - 30e3;
    for (let i = all.length - 1; i >= 0 && pick.length < s.n + (s.kind === "gibs" ? 4 : 0); i--) { const t = Date.parse(all[i]); if (!pick.length || Date.parse(pick[0]) - t >= gap) pick.unshift(all[i]); }
    if (s.kind === "rad") ST.rawR = all.slice(-80);
    ST.all[id] = pick; ST.timesAt[id] = now; return pickFrames(id);
  }
  // 11-17 (t3205u) ONE clock for everything drawn: every loop step is one time, and every layer on the map (the satellite sector,
  // the West US / full-disk sectors drawn under it, and radar when it is on) shows a frame of that same time. Frames whose
  // layers do not all exist at that time are left out of the loop instead of being filled with an older image (that filler is
  // what made the ocean / Canada / radar move at a different speed from the middle of the map).
  const SYNC_MS = 150e3;   // PNW scans start ~1 min after the West US / full-disk scans of the same 10-min slot; MRMS radar is every ~2 min
  function matchT(L, t, tol = SYNC_MS) { if (!L || !t) return null; const x = Date.parse(t); let best = null, bd = tol + 1;
    for (const v of L) { const d = Math.abs(Date.parse(v) - x); if (d < bd) { bd = d; best = v; } } return bd <= tol ? best : null; }
  // 11-17 zoomed in (PNW sector over West US over the full disk) every step needs three images: 13 steps = the same 2-hour loop as
  // before (it was 24 x 5 min) at about the image count production already ran. 24 steps (72 images) ran out of graphics memory.
  const DETAIL_N = 13;
  const nOf = (id) => (SRC[id].kind === "star" && ST.starTile && ST.starTile[id] === "detail" ? DETAIL_N : SRC[id].n);
  function syncFrames() {
    const base = (id) => ST.all[id].filter((t) => !ST.blank.has(id + "|" + t));
    for (const id of Object.keys(SRC)) ST.frames[id] = base(id).slice(-nOf(id));
    ST.syncNote = "";
    if (ST.radar && ST.sat && ST.all[ST.sat].length) {   // radar + satellite: the satellite times are the clock, radar takes the scan nearest each
      const R = (ST.rawR && ST.rawR.length ? ST.rawR : ST.all.radar).filter((t) => !ST.blank.has("radar|" + t)); if (!R.length) return;
      // 11-23 (Benjamin 1:30 PM "fix the radar pairing"): radar must be within SYNC_MS of EVERY satellite image drawn at that step
      // (the main sector AND the full disk / West US under it, and GOES-East when that view draws it), not only the main frame.
      // At the old end of the radar server's 60-scan (~2 h) window the only scan left could be 148 s after a 19:01 PNW frame but
      // 209 s after its 19:00 full disk; that step is now left out of the loop (same rule as a step whose under-sectors are missing)
      // instead of drawn out of sync.
      const pairs = []; for (const t of base(ST.sat)) { const r = matchAll(R, stepTimes(ST.sat, t)); if (r) pairs.push([t, r]); }
      const P = pairs.slice(-nOf(ST.sat));
      if (P.length >= 2) { ST.frames[ST.sat] = P.map((q) => q[0]); ST.frames.radar = P.map((q) => q[1]); }
      else { ST.frames.radar = []; ST.syncNote = "Radar hidden: no radar scans at the satellite times"; }
    }
  }
  // every satellite time drawn at one loop step: the main frame plus its under-sectors (full disk / West US / GOES-East when on; GIBS wide = same time)
  function stepTimes(id, t) { const tile = listTile(id);   // the same tile rule the draw uses (layersReady)
    return [t, ...undersOf(id, tile, t).map((x) => x[1]).filter(Boolean)]; }
  // the scan whose worst gap to all of those times is smallest, if that worst gap is within tol (null otherwise)
  function matchAll(L, times, tol = SYNC_MS) { if (!L || !times || !times.length) return null; const X = times.map((v) => Date.parse(v)); let best = null, bd = tol + 1;
    for (const v of L) { const y = Date.parse(v); let d = 0; for (const x of X) d = Math.max(d, Math.abs(y - x)); if (d < bd) { bd = d; best = v; } } return bd <= tol ? best : null; }
  function pickFrames(id) { syncFrames(); return ST.frames[id]; }
  function url(id, tile, t) {
    const s = SRC[id], T = s.tiles[tile], [w, so, e, n] = T.box, [W, H] = T.px;
    if (s.kind === "rad") return `${RAD_WMS}?SERVICE=WMS&REQUEST=GetMap&VERSION=1.3.0&LAYERS=${s.layer}&STYLES=&CRS=CRS:84&BBOX=${w},${so},${e},${n}&WIDTH=${W}&HEIGHT=${H}&FORMAT=${encodeURIComponent(s.fmt)}&TRANSPARENT=TRUE&TIME=${t}`;
    return `${GIBS_WMS}?SERVICE=WMS&REQUEST=GetMap&VERSION=1.3.0&LAYERS=${s.layer}&STYLES=&CRS=EPSG:4326&BBOX=${so},${w},${n},${e}&WIDTH=${W}&HEIGHT=${H}&FORMAT=${encodeURIComponent(s.fmt)}&TIME=${t}`;
  }
  /* ---- 12-17 precip-type radar: MRMS precipitation type images paired with the reflectivity frames ---- */
  function ptUrl(tile, t) {
    const T = SRC.radar.tiles[tile], [w, so, e, n] = T.box, [W, H] = T.px;
    return `${PT_WMS}?SERVICE=WMS&REQUEST=GetMap&VERSION=1.3.0&LAYERS=conus_pcpn_typ&STYLES=&CRS=CRS:84&BBOX=${w},${so},${e},${n}&WIDTH=${W}&HEIGHT=${H}&FORMAT=image%2Fpng&TRANSPARENT=TRUE&TIME=${t}`;
  }
  function ptGet(tile, t) {   // cached type image for one reflectivity frame; loads in the background (max 3 at a time), never blocks the radar loop
    const key = tile + "|" + t; let r = ST.pt.get(key);
    if (r) return r;
    const im = new Image(); im.crossOrigin = "anonymous"; im.decoding = "async";
    r = { im, ok: false, bad: false, tries: 0 }; ST.pt.set(key, r);
    ST.ptq.push([key, r, tile, t]); ptPump();
    return r;
  }
  function ptPump() {
    while (ST.ptRun < 3 && ST.ptq.length) {
      const [key, r, tile, t] = ST.ptq.shift(); if (ST.pt.get(key) !== r) continue;
      ST.ptRun++;
      const im = r.im;
      let timer = 0, done = false;
      const fin = (ok) => { if (done) return; done = true; clearTimeout(timer); ST.ptRun--;
        if (ok) { r.ok = true; bump(); if (ST.obs && ST.ptype) Obs.redraw(); }
        else if (r.tries < 2 && ST.pt.get(key) === r && ST.ptype) { r.tries++; setTimeout(() => { if (ST.pt.get(key) === r) { ST.ptq.push([key, r, tile, t]); ptPump(); } }, 2000); }
        else r.bad = true;
        ptPump(); };
      im.onload = async () => { try { if (im.decode) await im.decode(); } catch (e) { /* draw uses whatever decoded */ }
        // an empty type image (time outside the server's window) is no type: keep plain reflectivity
        let empty = false; try { empty = ptEmpty(im); } catch (e) { empty = false; }
        fin(!empty && ST.pt.get(key) === r); };
      im.onerror = () => fin(false);
      timer = setTimeout(() => { try { im.removeAttribute("src"); } catch (e) {} fin(false); }, 15000);   // slow type server: give up, plain reflectivity
      im.src = ptUrl(tile, t) + (r.tries ? "&r=" + r.tries : "");
    }
  }
  let ptC = null;
  function ptEmpty(im) {
    if (!ptC) { ptC = document.createElement("canvas"); ptC.width = 64; ptC.height = 40; }
    const g = ptC.getContext("2d", { willReadFrequently: true }); g.clearRect(0, 0, 64, 40); g.drawImage(im, 0, 0, 64, 40);
    const d = g.getImageData(0, 0, 64, 40).data; for (let i = 3; i < d.length; i += 4) if (d[i] > 40) return false; return true;
  }
  function ptWant() {   // request type images for every radar frame / tile in the loop (newest first)
    if (!ST.ptype || !ST.radar) return;
    const ts = [...new Set([...(ST.frames.radar || []), ...(ST.all.radar || [])])].reverse();
    for (const t of ts) for (const tl of ["detail", "wide"]) { const rr = ST.img.get("radar|" + tl + "|" + t); if (rr && rr.ok) ptGet(tl, t); }
  }
  function ptPrune() {
    const keep = new Set(); for (const t of [...(ST.all.radar || []), ...(ST.frames.radar || [])]) for (const tl of ["detail", "wide"]) keep.add(tl + "|" + t);
    for (const k of [...ST.pt.keys()]) if (!ST.radar || !keep.has(k)) { const r = ST.pt.get(k); try { r.im.src = ""; } catch (e) {} ST.pt.delete(k); }
  }

  // Clean IR paints two GIBS images: detail (the east / center box) and wide (the only pixels west of 140W).
  // decoding stays async until decode() finishes, then the bitmap is copied into one canvas per size so the
  // GPU upload is the whole frame. A half-decoded wide JPEG used to land a frame later than the smaller detail image.
  const fullPx = new WeakSet(), pxPool = {};
  function gpuSrc(im) {
    if (!im || !fullPx.has(im)) return im;
    const w = im.naturalWidth, h = im.naturalHeight; if (!w || !h) return im;
    const k = w + "x" + h; let c = pxPool[k];
    // 11-17 a CPU (willReadFrequently) canvas per size: uploading from it keeps no per-image GPU copy. Uploading each of the ~40
    // STAR frames straight from its <img> left a GPU copy of every frame and intermittently blanked the Studio frames.
    if (!c) { c = pxPool[k] = document.createElement("canvas"); c.width = w; c.height = h; c._g = c.getContext("2d", { willReadFrequently: true }); }
    if (c._im !== im) { c._g.clearRect(0, 0, w, h); c._g.drawImage(im, 0, 0); c._im = im; }
    return c;
  }
  function getImg(id, tile, t) {   // cached Image; r.ok means loaded and decoded (null on failure)
    const key = id + "|" + tile + "|" + t; let r = ST.img.get(key);
    if (!r && SRC[id].kind === "star") {   // NOAA STAR water vapor: cleaned in this page, then shown from a blob: URL (same origin)
      const im = new Image(); im.decoding = "async"; r = { im, ok: false, sec: secOf(tile) }; r.p = starImg(r, r.sec, t, bandOf(id), id); ST.img.set(key, r);
    }
    if (!r) {
      const im = new Image(); im.crossOrigin = "anonymous"; im.decoding = "async";
      r = { im, ok: false, p: new Promise((res) => {
        let settled = false, loadWait = 0;
        const done = (v) => { if (!settled) { settled = true; if (loadWait) clearTimeout(loadWait); res(v); } };
        // 11-12: GIBS WMS GetMap often hangs (no onerror) on large tiles, which left the loop stuck on "loading" and Play dead.
        // Bound each request, retry once, then drop that time so older frames can play.
        const loadMs = SRC[id].kind === "gibs" ? 12000 : 20000;
        const srcOf = () => url(id, tile, t) + (r.retried ? "&r=1" : "");
        const armLoad = () => { if (loadWait) clearTimeout(loadWait); loadWait = setTimeout(() => {
          if (settled) return;
          if (!r.retried) { r.retried = true; im.src = srcOf(); armLoad(); return; }
          r.bad = true; try { im.removeAttribute("src"); } catch (e) {}
          done(null); bump(); uiTime();
        }, loadMs); };
        im.onload = async () => {
          try {
            if (ST.img.get(key) !== r) { done(null); return; }
            try { if (im.decode) await im.decode(); } catch (e) { /* drawImage below still uses whatever decoded */ }
            if (ST.img.get(key) !== r) { done(null); return; }
            // GIBS lists the newest times before every tile of them is filled in: such a frame comes back all black. Drop it (the loop uses the rest)
            if (SRC[id].kind === "gibs" && blank(im)) { r.bad = true; ST.blank.add(id + "|" + t); pickFrames(id); done(null); bump(); uiTime(); return; }
            try { im.decoding = "sync"; } catch (e) {}
            if (SRC[id].kind === "gibs") fullPx.add(im);
            r.ok = true; r.okAt = (typeof performance !== "undefined" ? performance.now() : Date.now()); done(im); bump();
            if (id === "radar" && ST.ptype) ptGet(tile, t);   // 12-17: its precipitation type image (background)
            // do not paint a satellite frame until every layer of that time (west and east) has decoded
            if (ST.obs && layersReady(id, t)) Obs.redraw(); else uiTime();
          } catch (e) { if (!r.ok) { r.bad = true; done(null); } }
        };
        // 11-04 (t2299u) a failed request (GIBS is uncached and slow, ~3 s detail / ~6-10 s wide) gets one retry before the frame is dropped
        im.onerror = () => { if (!r.retried) { r.retried = true; setTimeout(() => { if (ST.img.get(key) === r) { im.src = srcOf(); armLoad(); } else done(null); }, 1500); return; } r.bad = true; done(null); };
        armLoad(); }) };
      im.src = url(id, tile, t); ST.img.set(key, r);
    }
    return r;
  }
  function blank(im) {
    const c = document.createElement("canvas"); c.width = 32; c.height = 22; const g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(im, 0, 0, 32, 22);
    const d = g.getImageData(0, 0, 32, 22).data; let m = 0; for (let i = 0; i < d.length; i += 4) m = Math.max(m, d[i], d[i + 1], d[i + 2]); return m < 12;
  }
  function prune() {   // keep only images of the current frame lists
    const keep = new Set(); for (const id of Object.keys(SRC)) for (const t of ST.all[id]) for (const tile of ["detail", "wide"]) keep.add(id + "|" + tile + "|" + t);
    if (ST.sat) for (const t of ST.all[ST.sat]) for (const [tl, u] of undersOf(ST.sat, listTile(ST.sat), t)) if (u) keep.add(ST.sat + "|" + tl + "|" + u);
    for (const id of Object.keys(SRC)) for (const t of ST.frames[id]) for (const tile of ["detail", "wide"]) keep.add(id + "|" + tile + "|" + t);   // radar scans picked to match the satellite clock   // frames drawn under the loop frames
    for (const k of [...ST.img.keys()]) if (!keep.has(k) || !on().includes(k.split("|")[0])) { const r = ST.img.get(k); r.im.src = ""; if (r.u) URL.revokeObjectURL(r.u); ST.img.delete(k); }
    ptPrune();
  }
  const tileFor = (id) => { const S = ST.obs; if (!S) return "detail";
    const T = SRC[id].tiles.detail.box, kmpx = 1 / (S.k * Math.min(S.dpr || 1, 2));   // device-pixel scale
    if (kmpx > 2.2) return "wide";
    // zoomed in: detail box, unless the view centre is outside it
    const ll = inv(S.cx, S.cy); return ll && ll[0] > T[0] && ll[0] < T[2] && ll[1] > T[1] && ll[1] < T[3] ? "detail" : "wide"; };

  // the tile a source's frame list was made for (water vapor PNW and West US frames have different times: never mix them while the list reloads)
  const listTile = (id) => (SRC[id].kind === "star" && ST.starTile && ST.starTile[id] ? ST.starTile[id] : tileFor(id));
  /* ---- water vapor: NOAA/NESDIS/STAR band 9 sector JPGs (ABI fixed grid), map lines / logo / time bar removed ---- */
  const bandOf = (id) => (SRC[id] && SRC[id].band) || "09";
  const satOf = (sec) => (sec === "fe" ? "GOES19" : "GOES18");   // 12-04: "fe" = the GOES-East (GOES-19) full disk, drawn in place of the stretched far-east limb of GOES-West
  const STAR = (sec, band) => `https://cdn.star.nesdis.noaa.gov/${satOf(sec)}/ABI/${sec === "fd" || sec === "fe" ? "FD" : "SECTOR/" + sec}/${band}/`, TAG = (sec) => (sec === "fd" || sec === "fe" ? "FD" : sec);
  // g = [x0, y0, dx, dy]: scan angle (rad) of the image's left / top edge and the size of one pixel; cut = [time bar top, logo right, logo top]
  // (fractions of the image); ref = pixels (x, y pairs) that sit on NOAA's state / border lines when the sector has not moved
  const SEC = {
    pnw: { sz: "1200x1200", W: 1200, H: 1200, g: [0.021729093900522235, 0.12716812531352942, 2.8015897504006866e-05, 2.8001904067229945e-05], cut: [1172 / 1200, 108 / 1200, 1102 / 1200],
      ref: [1177,578,1178,581,965,556,977,585,979,588,989,613,994,624,1001,642,1012,667,1024,696,1030,711,1040,736,1043,744,1053,770,1057,781,1072,819,1075,826,1079,838,1081,842,1088,861,1091,868,1093,876,1098,888,1141,916,1183,918,1190,919,619,4,623,5,625,6,653,27,656,31,615,4,676,63,683,64,685,65,707,82,708,85,682,64,677,64,725,91,716,86,927,39,933,47,935,50,956,81,250,269,248,267,213,243,602,269,563,267,530,266,524,265,511,265,494,267,469,268,451,272,393,280,390,280,387,282,365,283,341,276,324,276,302,281,375,282,532,528,524,528,503,527,495,527,481,526,466,526,444,525,401,524,313,521,298,521,290,521,246,519,644,268,641,260,638,257,603,198,589,169,586,163,569,129,567,123,564,117,553,94,669,366,671,365,672,363,683,310,685,305,665,282,698,392,696,393,741,516,730,488,717,454,714,448,708,434,706,428,700,414,698,411,700,410,700,407,765,233,764,232,723,205,685,187,680,185,678,175,667,166,642,150,639,144,624,115,622,112,618,103,774,235,772,232,815,299,808,292,811,279,806,277,804,271,803,266,799,261,799,258,798,250,796,243,796,242,795,238,794,237,792,236,844,307,833,312,821,306,918,357,897,337,937,364,1079,387,1049,370,1045,372,995,380,1049,382,1025,380,1005,379,1018,380,1083,394,1093,414,1109,444,1111,447,1144,512,1153,529,1160,543,1165,553,1073,376,1064,360,1065,355,1068,355,1074,355,1097,356,1138,359,1172,361,1188,362,742,536,724,535,720,535,706,535,692,534,688,534,684,534,670,533,634,532,612,531,583,530,576,530,568,529,539,528,841,540,870,542,905,543,953,546,1119,1076,1122,991,1128,981,1125,965,1124,961,1100,1026,1091,1010,1086,980,1116,989,1101,982,993,547,1077,552,1071,551,1058,551,1032,549,1006,548,1154,556,1135,555,1103,553,1090,552,1160,556,1117,1071,1107,1065,1083,1049,1074,1042,1059,1033,1045,1023,1040,1020,988,986,974,976,969,973,950,961,945,957,912,936,907,933,903,930,884,918,870,909,851,897,837,888,827,882,813,873,808,870,780,852,771,846,762,841,692,799,660,780,655,778,613,753,600,745,598,738,589,709,587,702,582,688,574,659,563,624,543,562,541,555,206,245,190,237,176,238,167,238,163,239,156,237,151,234,193,75,209,75,313,79,326,79,329,80,361,81,384,82,396,82,409,83,454,85,466,85,479,86,485,86,530,88,533,88,548,89,552,89,605,91,608,92,617,92,648,93,651,94,694,96,704,96,716,97,722,97,728,98,783,101,813,102,822,103,831,103,849,104,867,105,879,106,888,107,897,107,906,108,920,109,926,109,938,110,956,111,967,112,979,112,1002,114,1031,116,1040,116,1057,118,1077,119,1095,120,1151,124,1157,125,1160,125,1188,127] },
    wus: { sz: "1000x1000", W: 1000, H: 1000, g: [-0.0031457580672190942, 0.13670993915230234, 5.6004591692701455e-05, 5.60198112612544e-05], cut: [974 / 1000, 86 / 1000, 920 / 1000],
      ref: [930,457,931,459,945,491,952,507,952,509,959,525,962,533,967,546,972,559,978,574,984,589,989,604,992,610,518,5,522,11,530,24,531,25,534,31,535,32,537,36,539,40,542,45,544,48,546,52,559,75,569,86,567,86,570,89,580,92,589,96,607,101,594,98,609,101,610,102,621,108,624,110,627,112,631,117,632,118,648,122,647,123,650,125,638,118,662,127,663,127,660,127,657,127,693,141,711,152,716,153,730,161,733,162,734,163,738,166,743,168,757,173,762,176,767,179,777,190,777,192,781,196,781,197,787,202,789,207,791,208,808,217,811,218,802,213,756,5,762,12,767,16,771,20,777,27,804,57,830,88,834,92,836,95,838,97,839,99,846,107,876,146,888,162,894,170,898,176,900,178,902,181,922,210,923,212,929,220,916,4,924,11,928,14,933,18,948,31,975,55,977,56,576,310,569,305,563,296,556,293,745,304,742,304,732,304,729,304,712,303,709,303,694,304,683,304,663,307,657,309,627,312,626,311,609,308,592,311,653,310,635,311,695,434,692,433,688,433,659,432,648,432,630,431,622,431,611,431,600,431,593,430,585,430,763,299,759,295,755,290,750,278,746,269,744,266,741,260,740,258,729,234,722,220,780,359,781,346,784,339,788,319,787,317,793,366,793,364,808,411,794,377,794,375,823,284,815,278,810,275,799,268,796,268,789,264,786,261,785,261,781,256,774,250,831,287,852,322,851,321,849,317,851,314,852,313,850,310,843,301,844,298,843,293,838,288,835,289,872,322,866,323,861,326,857,324,853,323,904,350,903,349,927,364,916,355,913,352,911,351,906,349,982,363,969,355,967,355,967,358,943,360,966,360,928,364,940,362,996,387,975,347,991,348,994,348,811,438,806,438,790,437,786,437,772,436,757,436,754,436,728,435,719,434,836,439,844,439,868,440,889,441,893,441,910,442,914,442,917,443,994,685,991,677,990,675,984,662,941,444,934,443,979,446,957,445,992,446,986,694,962,678,960,677,948,669,940,664,936,661,929,656,919,650,917,649,905,641,893,633,888,630,881,626,879,624,874,621,862,614,860,612,841,600,827,592,825,590,813,583,809,581,767,556,753,548,741,532,736,517,733,507,729,493,724,479,722,472,720,465,714,448,712,441,541,290,532,289,523,289,535,207,597,209,615,210,642,211,645,211,674,212,684,213,688,213,696,213,710,214,731,215,734,215,759,216,762,217,763,217,770,217,780,217,784,218,799,218,808,219,811,219,832,220,860,222,872,222,878,223,887,223,888,223,895,224,915,225,919,225,928,226,929,226,938,227,942,227,948,227,958,228,973,229,984,230,990,230,994,230,199,3,199,4,208,7,253,19,249,19] },
    fd: { sz: "1808x1808", W: 1808, H: 1808, g: [-0.151872, 0.151872, 0.000168, 0.000168], cut: [1776 / 1808, 180 / 1808, 1652 / 1808],
      crop: [40, 0, 1730, 1250],   // 11-17 kept part: the top of the disk to ~20 S, limb to limb (Full view 16:9 needs x 130-1721 / y 14-934, 9:16 y 3-1106); the time bar / logo are below it   // full disk (6 km): fills past the West US sector
      ref: [1001,24,1006,25,1196,245,1207,270,1207,271,1212,283,1236,300,1254,301,1282,309,1290,328,1297,346,1290,255,1275,293,1278,300,1341,306,1295,303,1287,303,1357,327,1359,330,1371,356,1372,359,1378,373,1360,373,1356,373,1274,199,1281,210,1338,206,1325,257,1309,234,1304,233,1334,236,1355,240,1348,288,1402,275,1397,275,1376,273,1340,270,1349,308,1363,314,1378,315,1389,327,1388,326,1400,343,1404,343,1455,357,1449,353,1433,352,1427,352,1421,313,1377,309,1375,309,1384,257,1384,257,1010,70,1000,70,972,69,938,69,934,69,925,69,913,69,902,69,909,31,928,37,934,40,935,39,936,42,941,44,949,46,952,47,954,48,954,48,956,50,961,54,961,54,961,54,963,55,968,57,973,58,977,60,986,65,1003,64,992,65,990,65,987,65,1012,70,1038,25,1033,19,1019,24,1031,25,1029,36,1026,35,1016,33,1015,33,1014,32,999,27,1164,80,1058,91,1064,102,1064,102,1070,112,1088,124,1095,129,1112,136,1106,132,1117,137,1127,143,1134,147,1144,154,1145,156,1154,161,1051,72,1106,75,1111,75,1125,79,1170,129,1178,140,1189,156,1288,114,1289,119,1290,123,1290,124,1290,125,1291,128,1294,145,1199,83,1203,84,1216,85,1179,83,1182,85,1188,89,1189,91,1216,113,1220,117,1224,121,1232,128,1242,137,1400,451,1397,446,1434,439,1433,448,1431,457,1445,473,1444,476,1369,449,1368,452,1390,456,1411,476,1429,477,1424,476,1434,482,1444,485,1422,479,1418,486,1444,445,1462,464,1458,485,1071,188,1129,191,1107,192,1098,193,1099,234,1139,191,1144,208,1149,212,1148,178,1146,176,1135,163,1169,197,1167,192,1166,191,1166,191,1173,198,1194,211,1189,207,1203,210,1228,207,1235,207,1267,209,1276,210,1157,236,1230,354,1215,310,1216,317,1215,313,1215,239,1458,298,1468,307,1465,306,1496,373,1502,390,1503,395,1527,409,1486,346,1485,337,1208,318,1153,283,1130,262,1125,244,1408,280,1410,283,1420,293,1429,307,1433,315,1405,269,1408,270,1440,325,1444,321,1461,323,1464,323,1467,323,1470,324,1486,326,1486,326,1490,407,1480,368,1489,344,1497,345,1501,346,1514,364,1525,387,1531,397,1535,405,1536,406,1324,188,1321,186,1357,225,1357,225,1349,215,1404,238,1411,243,1416,248,1417,248,1370,203,1373,211,1374,210,1407,238,1397,231,1380,219,1423,252,1431,272,1429,262,1485,318,1432,252,1435,252,1529,411,1068,187,1067,188,1059,186,1065,159,1104,161,1114,161,1142,162,1144,162,1146,162,1154,163,1180,164,1213,166,1237,168,1259,170,1265,171,1304,174,1323,176,1331,179,1332,180,1334,180,1336,181,1345,182,1347,183,1351,185,1382,190,1282,378,1254,368,1237,363,1236,362,1216,357,1330,374,1333,374,1338,375,1336,375,1348,381,1345,380,1343,378,1438,436,1430,426,1395,412,1394,417,1455,457,1457,459,1478,467,1478,467,880,24,878,30,872,59,897,73,880,67,933,78,933,78,941,83,942,84,905,74] },
    // 12-04 GOES-East (GOES-19, sub-point 75.2 W) full disk, 6 km, kept to the part of the northern hemisphere our maps can show east of ~125 W. The far-east of a GOES-West picture
    // (Great Lakes, Northeast, Quebec / Labrador, the Gulf coast) is seen from 65-80 deg off the vertical: 25-40 km per pixel, smeared, streaky and blocky. GOES-East sees the same
    // places from 25-55 deg. g is NOAA's GOES-19 full-disk grid shifted 2.75 px so its burned-in map lines land on the GOES-18 ones (checked line-to-line, same lon/lat); ref = one or more pixels on every stretch of its
    // NOAA lines (present on 6 frames spread over 10 days). GeoColor full disk has no burned-in lines: raw = no cleaning.
    fe: { sat: "GOES19", sub: -75.2, sz: "1808x1808", W: 1808, H: 1808, g: [-0.15141, 0.151872, 0.000168, 0.000168], cut: [1776 / 1808, 180 / 1808, 1652 / 1808],
      crop: [100, 0, 1630, 800], raw: "GEOCOLOR",
      ref: [880,69,840,17,918,33,1129,179,754,34,658,62,843,55,696,35,959,7,1148,38,1102,66,1011,23,1059,44,1145,76,967,9,1111,26,866,57,1209,63,1247,72,962,64,565,73,459,124,429,151,483,108,420,200,520,87,448,179,547,74,545,90,862,92,1302,94,541,93,507,99,559,94,652,143,684,116,649,116,850,117,1416,163,1361,127,1389,143,505,138,1041,151,1082,139,984,155,631,195,750,163,661,162,710,168,606,165,571,195,686,147,751,155,1014,155,998,167,1028,196,1054,182,987,159,798,197,773,180,834,191,758,214,800,237,968,162,934,196,886,209,978,161,504,166,597,166,1420,170,566,168,536,171,509,173,519,173,744,179,1057,174,492,174,478,178,1068,192,1038,203,859,183,715,181,1456,189,961,183,878,188,753,195,991,188,478,198,691,194,1003,196,407,204,952,200,688,201,850,202,981,205,1482,210,953,205,1014,203,451,207,680,216,644,205,474,218,562,208,548,208,913,249,960,236,934,219,532,211,511,211,850,210,632,229,619,261,664,218,650,252,704,229,739,240,774,234,416,214,856,215,492,217,844,217,852,216,1489,218,756,229,834,223,1611,354,1589,317,1529,268,1516,238,1559,281,1625,387,436,225,816,225,561,229,611,227,842,227,831,230,862,231,895,230,810,237,905,238,703,238,693,242,903,249,363,255,344,285,332,314,470,248,828,248,437,248,423,250,453,260,430,250,540,251,415,253,527,252,393,255,508,255,490,256,684,259,880,276,866,263,874,258,910,261,386,261,557,262,582,263,804,271,775,268,697,272,728,274,528,302,550,276,790,273,798,275,901,272,379,274,750,280,693,278,472,279,636,282,714,293,368,291,700,291,635,288,887,293,665,302,629,313,1562,300,1465,295,623,296,889,300,373,302,597,298,725,298,766,299,699,301,543,301,563,301,455,307,1561,304,474,304,1570,308,534,308,559,308,889,311,374,309,425,308,1484,310,405,311,689,314,760,321,843,339,876,322,520,316,556,320,627,321,715,320,392,322,516,326,554,323,381,326,391,326,552,329,514,330,382,349,330,335,445,333,512,333,562,336,570,337,619,341,440,341,592,340,799,342,624,342,841,342,327,348,335,349,806,352,825,352,624,350,340,353,330,355,663,362,505,357,1057,359,364,360,364,371,500,368,342,375,465,370,463,383,426,374,376,374,439,376,423,381,1648,397,1663,436,759,380,778,381,719,385,729,384,712,386,1586,384,468,388,740,389,674,390,760,389,1626,390,677,395,750,394,625,394,422,398,630,395,645,397,375,398,603,401,649,398,513,403,418,407,599,401,653,402,812,407,820,439,373,405,360,413,374,419,1638,415,415,418,563,423,780,422,360,422,1643,425,554,436,808,433,385,434,346,436,793,441,866,451,853,440,1611,439,1636,442,1650,455,1623,446,804,464,553,451,350,452,367,454,1633,455,1678,477,1662,452,553,454,880,461,366,466,849,472,1660,463,549,464,862,466,393,467,898,477,543,472,1651,479,400,475,352,480,369,480,540,483,890,489,1670,487,1695,505,900,494,795,495,815,499,918,502,1658,501,790,506,860,516,1677,510,794,511,447,515,741,516,441,514,1661,524,958,516,834,521,535,521,1682,520,692,525,678,522,537,528,842,526,701,539,1708,530,524,533,644,538,867,539,524,542,941,548,951,551,1670,558,689,560,794,558,555,571,625,569,510,571,674,573,584,578,866,582,615,584,455,586,624,597,1691,605,706,608,668,609,504,611,574,616,1693,613,718,617,1699,628,752,632,595,631,722,644,756,643,1728,648,1696,650,711,651,681,662,1728,694,1705,673,749,679,698,678,956,680,705,681,1022,681,746,684,711,684,722,693,961,690,716,700,1728,698,729,700,711,703,1716,705,747,704,1100,710,724,722,764,729,780,739,1158,744,750,744,839,748,846,748,870,751,1178,752,867,754,840,757,860,758,783,758,791,765,856,763,779,768,851,772,1154,786,1199,778,1214,785,1221,792,1233,794,1246,795,1271,796] },
  };
  const secOf = (tile) => (tile === "detail" ? "pnw" : tile === "fd" ? "fd" : tile === "fe" ? "fe" : "wus");
  try { indexedDB.deleteDatabase("obsimg-wv"); } catch (e) { /* frames saved by the 11-03 browser-built loop are no longer used */ }
  const doy2iso = (s) => new Date(Date.UTC(+s.slice(0, 4), 0, +s.slice(4, 7), +s.slice(7, 9), +s.slice(9, 11))).toISOString().replace(".000Z", "Z");
  async function starList(sec, band) {
    const x = await (await fetch(STAR(sec, band), { cache: "no-store" })).text(), re = new RegExp(`(\\d{11})_${satOf(sec)}-ABI-${TAG(sec)}-${band}-${SEC[sec].sz}\\.jpg`, "g");
    const set = new Set(); let m; while ((m = re.exec(x))) set.add(m[1]);
    return [...set].sort().slice(sec === "pnw" ? -48 : -40).map(doy2iso);   // PNW is every 5 min: 4 h of names covers the 2-h 10-min loop
  }
  const fname = (sec, t, band) => { const d = new Date(t), y = d.getUTCFullYear(), j = Math.round((Date.UTC(y, d.getUTCMonth(), d.getUTCDate()) - Date.UTC(y, 0, 1)) / 864e5) + 1, p = (v, n) => String(v).padStart(n, "0");
    return `${STAR(sec, band)}${y}${p(j, 3)}${p(d.getUTCHours(), 2)}${p(d.getUTCMinutes(), 2)}_${satOf(sec)}-ABI-${TAG(sec)}-${band}-${SEC[sec].sz}.jpg`; };
  async function starTimes(id) {
    const s = SRC[id], tile = tileFor(id), now = Date.now(), band = bandOf(id);
    if (ST.timesAt[id] && ST.starTile && ST.starTile[id] === tile && ST.starEast === eastOn() && now - ST.timesAt[id] < s.refreshMin * 60e3 && ST.frames[id].length) return ST.frames[id];
    const [wus, fd, fe] = await Promise.all([starList("wus", band), starList("fd", band), starList("fe", band).catch(() => [])]); ST.wusT = wus.slice(-30); ST.fdT = fd.slice(-30); ST.feT = fe.slice(-30); ST.starEast = eastOn(); ST.feOn = !!(ST.starEast && fe.length && fd.length && Date.parse(fe[fe.length - 1]) >= Date.parse(fd[fd.length - 1]) - 45 * 60e3);
    const all = tile === "detail" ? await starList("pnw", band) : wus;
    // 11-17 (t3205u) one 10-min step for every sector (West US and the full disk only come every 10 min), and only times every drawn
    // sector has: a PNW frame with no same-slot West US / full disk (e.g. the newest ones, before those land) is not in the loop.
    const pick = [], gap = 10 * 60e3 - 30e3;
    for (let i = all.length - 1; i >= 0 && pick.length < (tile === "detail" ? DETAIL_N : s.n) + 2; i--) { const t = Date.parse(all[i]); if (!undersOk(tile, all[i], id)) continue; if (!pick.length || Date.parse(pick[0]) - t >= gap) pick.unshift(all[i]); }
    // frames that failed (not on the CDN yet, or did not line up) get another try with each new list
    for (const k of [...ST.blank]) if (k.startsWith(id + "|")) { ST.blank.delete(k); const t = k.slice(id.length + 1); for (const tl of ["detail", "wide", "fd", "fe"]) { const r = ST.img.get(id + "|" + tl + "|" + t); if (r && r.bad) ST.img.delete(id + "|" + tl + "|" + t); } }
    ST.wvMoved = false;
    ST.starTile = ST.starTile || {}; ST.starTile[id] = tile; ST.all[id] = pick; ST.timesAt[id] = now; return pickFrames(id);
  }
  // frames drawn under a main frame (bottom first): full disk, then West US under a PNW frame; each the newest at or before it
  // 11-17 (t3205u) the under sectors must be the SAME scan slot as the main frame (matchT). The old rule took the newest West US /
  // full disk at or before it: PNW comes every 5 min and the others every 10 (and land 10-20 min later), so the outside of the map
  // stepped every other frame and froze on the newest frames while the middle kept moving.
  // 12-04 "fe" (GOES-East full disk) is drawn FIRST and is optional: only when GOES-East has a scan in this slot and its image did not fail; GOES-West layers fade out over it east of ~108 W
  const unders = (tile, t, id) => { const fe = matchT(ST.feT, t), feBad = fe && id && (ST.img.get(id + "|fe|" + fe) || {}).bad; return [...(ST.feOn && !feBad ? [["fe", fe]] : []), ["fd", matchT(ST.fdT, t)], ...(tile === "detail" ? [["wide", matchT(ST.wusT, t)]] : [])]; };   // GOES-East healthy (feOn) = it is needed like the full disk: a slot it has not scanned / published yet is not in the loop (no smeared newest frame); GOES-East down = the old GOES-West-only picture
  const undersOk = (tile, t, id) => unders(tile, t, id).every((x) => !!x[1]);
  // 11-03 (t2248u) what is drawn under a frame so the whole map stays covered at every zoom / pan: water vapor = full disk (+ West US
  // under PNW); GIBS zoomed in = the wide box under the sharper detail box.
  // 11-10: every GIBS product (Clean IR and GeoColor) uses the wide box at the same time as the detail box, and a frame
  // is only shown once both are loaded and decoded, then swapped together. GeoColor no longer steps the wide box every 30 min
  // (that left the west side on a coarser cadence and made it jump when a nearer frame arrived).
  const undersOf = (id, tile, t) => (SRC[id].kind === "star" ? unders(tile, t, id) : SRC[id].kind === "gibs" && tile === "detail" ? [["wide", t]] : []);
  // red / pink map-line pixels (STAR draws them pure red; JPEG blurs them into the background). Yellow / orange (dry air) is not a line.
  const lineAt = (d, i) => { const r = d[i], g = d[i + 1], b = d[i + 2]; return (r - g > 60 && g - b < 60) || (r - g > 12 && Math.abs(g - b) < 31); };
  let procQ = Promise.resolve();
  function starClean(im, sec, band, crop) {   // crop [x, y, w, h] of the cleaned image (page use only; QA hook calls it without)   // -> Promise<Blob | "moved" | null>, one image at a time so the page stays responsive
    const run = async () => {
      const S = SEC[sec], W = im.naturalWidth, H = im.naturalHeight; if (W !== S.W || H !== S.H) return "moved";
      const c0 = document.createElement("canvas"); c0.width = W; c0.height = H; const g = c0.getContext("2d", { willReadFrequently: true }); g.drawImage(im, 0, 0);
      if (!(S.raw && S.raw === band)) {   // 12-04 GOES-East GeoColor full disk has no burned-in lines: no cleaning, only the crop
      const id = g.getImageData(0, 0, W, H), d = id.data, N = W * H, bad = new Uint8Array(N);
      // IR / GeoColor: NOAA draws thin bright white (or pale cyan) boundaries, not the pink water-vapor lines.
      // A global "isolated bright pixel" or red-minus-green test also matches cloud highlights and sunlit land;
      // the neighbour-fill then carves those frames into Voronoi-like tiles (obvious over the Gulf of Alaska /
      // North Pacific on Full view, where the 6 km full disk is the only coverage). Seed from the known ref
      // points and flood only along thin bright strokes. Water vapor keeps the original pink-line cleaner.
      const overlayAt = (i) => { const r = d[i], gg = d[i + 1], b = d[i + 2]; return Math.max(r, gg, b) >= 220 && Math.min(r, gg, b) >= 140; };
      const wv = !band || band === "09";
      if (wv) {
        for (let p = 0, i = 0; p < N; p++, i += 4) if (lineAt(d, i)) bad[p] = 1;
        // 11-03 (t2254u) faint pink JPEG traces of the lines (e.g. over the Prairies / Dakotas on blue or yellow): red-minus-green clearly above its 9x9 neighbourhood mean
        { const I = new Float64Array((W + 1) * (H + 1)), e = (p) => d[p * 4] - d[p * 4 + 1];
          for (let y = 0; y < H; y++) { let row = 0; for (let x = 0; x < W; x++) { row += e(y * W + x); I[(y + 1) * (W + 1) + x + 1] = I[y * (W + 1) + x + 1] + row; } }
          for (let y = 0; y < H; y++) { const y0 = Math.max(0, y - 4), y1 = Math.min(H, y + 5);
            for (let x = 0; x < W; x++) { const p = y * W + x; if (bad[p]) continue; const x0 = Math.max(0, x - 4), x1 = Math.min(W, x + 5);
              const m = (I[y1 * (W + 1) + x1] - I[y0 * (W + 1) + x1] - I[y1 * (W + 1) + x0] + I[y0 * (W + 1) + x0]) / ((y1 - y0) * (x1 - x0));
              if (e(p) - m > 16) bad[p] = 1; } } }
      }
      // alignment test: NOAA's own state / border lines must still be where the fitted geometry puts them
      let hit = 0; const R = S.ref, n = R.length / 2;
      if (wv) {
        for (let k = 0; k < R.length; k += 2) { const x = R[k], y = R[k + 1]; let h = 0; for (let dy = -1; dy <= 1 && !h; dy++) for (let dx = -1; dx <= 1; dx++) if (bad[(y + dy) * W + x + dx]) { h = 1; break; } hit += h; }
        if (hit / n < 0.8) return "moved";
      } else {
        for (let k = 0; k < R.length; k += 2) {
          const x = R[k], y = R[k + 1]; let h = 0;
          for (let dy = -2; dy <= 2 && !h; dy++) for (let dx = -2; dx <= 2; dx++) {
            const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
            if (overlayAt((yy * W + xx) * 4)) { h = 1; break; }
          }
          hit += h;
        }
        // Full-disk GeoColor lines are often too faint at 6 km for the bright-overlay test; size already matched.
        if (hit / n < 0.8 && !(sec === "fd" && band === "GEOCOLOR")) return "moved";
        // thin-line flood: 5x5 mostly-bright neighbourhoods are cloud tops, not map lines
        const I = new Int32Array((W + 1) * (H + 1));
        for (let y = 0; y < H; y++) { let row = 0; for (let x = 0; x < W; x++) { row += overlayAt((y * W + x) * 4) ? 1 : 0; I[(y + 1) * (W + 1) + x + 1] = I[y * (W + 1) + x + 1] + row; } }
        const fatAt = (x, y) => {
          const x0 = Math.max(0, x - 2), x1 = Math.min(W, x + 3), y0 = Math.max(0, y - 2), y1 = Math.min(H, y + 3);
          const same = I[y1 * (W + 1) + x1] - I[y0 * (W + 1) + x1] - I[y1 * (W + 1) + x0] + I[y0 * (W + 1) + x0];
          return same / ((y1 - y0) * (x1 - x0)) >= 0.7;
        };
        const q = [];
        const tryAdd = (x, y) => {
          if (x < 0 || y < 0 || x >= W || y >= H) return;
          const p = y * W + x; if (bad[p] || !overlayAt(p * 4) || fatAt(x, y)) return;
          bad[p] = 1; q.push(p);
        };
        for (let k = 0; k < R.length; k += 2) {
          const x = R[k], y = R[k + 1];
          for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) tryAdd(x + dx, y + dy);
        }
        for (let i = 0; i < q.length; i++) {
          const p = q[i], x = p % W, y = (p - x) / W;
          for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (dx || dy) tryAdd(x + dx, y + dy);
        }
      }
      // grow the mask 2 px (JPEG halo), then fill it. 12-04: first with the mean of the known pixels in a 9x9 (then 17x17) window (summed-area tables, so the cost does not grow with the window), which leaves smooth
      // fills; the old fill (below, still used for anything out of reach) walked the neighbour mean in from the edges and turned the many lines of the 6 km disks into blotchy Voronoi-like cells
      const m = new Uint8Array(N), gr = 2;   // 12-04 2 px for every product (was 3 on the 6 km water-vapor disk): the windowed-mean fill below leaves no pink halo at 2
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (bad[y * W + x]) for (let yy = Math.max(0, y - gr); yy <= Math.min(H - 1, y + gr); yy++) for (let xx = Math.max(0, x - gr); xx <= Math.min(W - 1, x + gr); xx++) m[yy * W + xx] = 1;
      let todo = []; for (let p = 0; p < N; p++) if (m[p]) todo.push(p);
      { const W1 = W + 1, T = [new Int32Array(W1 * (H + 1)), new Int32Array(W1 * (H + 1)), new Int32Array(W1 * (H + 1)), new Int32Array(W1 * (H + 1))];
        for (let y = 0; y < H; y++) { let a = 0, b = 0, c = 0, n = 0; for (let x = 0; x < W; x++) { const p = y * W + x; if (!m[p]) { const i = p * 4; a += d[i]; b += d[i + 1]; c += d[i + 2]; n++; } const o = (y + 1) * W1 + x + 1, u = y * W1 + x + 1; T[0][o] = T[0][u] + a; T[1][o] = T[1][u] + b; T[2][o] = T[2][u] + c; T[3][o] = T[3][u] + n; } }
        for (const rad of [4, 8]) { const fill = [], rest = [];
          for (const p of todo) { const x = p % W, y = (p - x) / W, x0 = Math.max(0, x - rad), x1 = Math.min(W, x + rad + 1), y0 = Math.max(0, y - rad), y1 = Math.min(H, y + rad + 1);
            const at = (t) => T[t][y1 * W1 + x1] - T[t][y0 * W1 + x1] - T[t][y1 * W1 + x0] + T[t][y0 * W1 + x0], k = at(3);
            if (k >= 2) fill.push(p, at(0) / k, at(1) / k, at(2) / k); else rest.push(p); }
          for (let j = 0; j < fill.length; j += 4) { const p = fill[j], i = p * 4; d[i] = fill[j + 1]; d[i + 1] = fill[j + 2]; d[i + 2] = fill[j + 3]; }
          for (let j = 0; j < fill.length; j += 4) m[fill[j]] = 0;   // filled pixels count as known only for the next stage, not inside this one's tables
          todo = rest; if (!todo.length) break; for (const p of todo) m[p] = 1; } }
      for (let it = 0; it < 40 && todo.length; it++) {
        const fill = [], rest = [];
        for (const p of todo) {
          const x = p % W, y = (p - x) / W; let r = 0, gg = 0, b = 0, k = 0;
          for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { if (!dx && !dy) continue; const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue; const q = yy * W + xx; if (!m[q]) { const i = q * 4; r += d[i]; gg += d[i + 1]; b += d[i + 2]; k++; } }
          if (k) fill.push(p, r / k, gg / k, b / k); else rest.push(p);
        }
        for (let j = 0; j < fill.length; j += 4) { const p = fill[j], i = p * 4; d[i] = fill[j + 1]; d[i + 1] = fill[j + 2]; d[i + 2] = fill[j + 3]; m[p] = 0; }
        todo = rest;
      }
      g.putImageData(id, 0, 0);
      }
      // 11-17 (t3205u) the full disk is kept cropped to the part our maps can show (northern hemisphere east of the dateline): every loop
      // step now has its own same-time full disk, and 24 whole 1808 px disks under a PNW loop ran the browser out of graphics memory
      let c = c0; if (crop) { c = document.createElement("canvas"); c.width = crop[2]; c.height = crop[3]; c.getContext("2d", { willReadFrequently: true }).drawImage(c0, -crop[0], -crop[1]); c0.width = c0.height = 0; }
      const enc = (type) => new Promise((res) => c.toBlob(res, type, 0.92));
      let blob = await enc("image/webp"); if (!blob || blob.type !== "image/webp") blob = await enc("image/jpeg");   // Safari cannot write WebP
      return blob;
    };
    const p = procQ.then(run, run); procQ = p.catch(() => null); return p;
  }
  function starImg(r, sec, t, band, id) {   // raw NOAA JPG -> cleaned copy (blob: URL on this page) -> r.im
    const raw = new Image(); raw.crossOrigin = "anonymous"; raw.decoding = "async";
    return new Promise((res) => { raw.onerror = () => { r.bad = true; res(null); };
      raw.onload = async () => {
        let out = null; try { out = await starClean(raw, sec, band, SEC[sec].crop); } catch (e) { out = null; } raw.onload = raw.onerror = null; raw.src = "";   // free the raw copy
        if (out === "moved") { if (sec !== "fe") ST.wvMoved = true; r.bad = true; res(null); return; }
        if (!out) { r.bad = true; res(null); return; }
        r.u = URL.createObjectURL(out); r.im.onload = () => { fullPx.add(r.im); r.ok = true; r.okAt = (typeof performance !== "undefined" ? performance.now() : Date.now()); res(r.im); bump(); if (ST.obs && layersReady(id, t)) Obs.redraw(); else uiTime(); };
        r.im.onerror = () => { r.bad = true; res(null); }; r.im.src = r.u; };
      raw.src = fname(sec, t, band); });
  }

  /* ---- loading: newest frame first (stays on screen), then the rest; the loop starts only once that window is loaded ---- */
  // 11-10: a frame's under-layers must be the same (or intended) time and already decoded. Do not fall back to a
  // nearer/older west image: that is what made GeoColor's ocean jump while the east side had already stepped.
  function underOk(id, tl, tu) { const r = ST.img.get(id + "|" + tl + "|" + tu); return (r && r.ok) ? r : null; }
  // Layers a frame has to have before it can play or be painted. Every GIBS product needs detail (east / center)
  // and wide (west of 140W) at that same timestamp, both loaded and decoded. Water vapor also waits on the full-disk
  // (and West US, under a PNW frame) sector that is drawn under it.
  function needLayers(id, t) {
    if (SRC[id].kind === "gibs" || SRC[id].kind === "rad") return [["detail", t], ["wide", t]];   // 12-10: radar too: Studio frames each have their own camera (one can need "wide" while the other needs "detail"); a frame whose tile was never loaded froze on one still image
    if (SRC[id].kind === "star") { const tile = listTile(id); return [[tile, t], ...unders(tile, t, id)]; }   // a null under time = never ready
    return [[listTile(id), t]];
  }
  function layersReady(id, t) { return !!t && needLayers(id, t).every(([tl, u]) => { if (!u) return false; const r = ST.img.get(id + "|" + tl + "|" + u); return !!(r && r.ok); }); }
  function dropFailed() {   // blank or retry-failed layers are already marked bad; drop that time so it cannot stall the loop
    for (const id of on()) { let cut = false;
      for (const t of [...ST.frames[id]]) if (needLayers(id, t).some(([tl, u]) => { if (!u) return true; const r = ST.img.get(id + "|" + tl + "|" + u); return r && r.bad && !r.ok; })) { ST.blank.add(id + "|" + t); cut = true; }
      if (cut) pickFrames(id); }
    if (ST.idx >= len()) ST.idx = Math.max(0, len() - 1);
  }
  function readyAt(i) { return i >= 0 && on().every((id) => layersReady(id, tAt(id, i))); }
  function loopReady() {
    // 11-12: start the loop once at least two frames are fully decoded. Waiting for the whole window
    // left Play stuck while GIBS hung on later tiles.
    const ids = on(); if (!ids.length) return false;
    return ids.every((id) => ST.frames[id].filter((t) => layersReady(id, t)).length >= 2);
  }
  function loadNote() {
    let n = 0, N = 0;
    for (const id of on()) for (const t of ST.frames[id]) { N++; if (layersReady(id, t)) n++; }
    return N && n < N ? "Loading loop " + n + "/" + N : "";
  }
  let loading = null;
  async function refresh() {
    if (loading) return loading;
    loading = (async () => {
      ST.msg = "";
      for (const id of on()) {
        try { await times(id);
          // 12-04: the first refresh runs before the map camera exists (tileFor() then says "detail"), so Full view started a 13-frame detail loop and swapped to the 24-frame wide one a minute+ later
          // (the corrected refresh was dropped while this one was still loading). Re-list once now that the camera is known, before any image is requested.
          for (let k = 0; k < 2 && SRC[id].kind === "star" && ST.starTile && ST.starTile[id] && ST.starTile[id] !== tileFor(id); k++) await times(id);
        } catch (e) { ST.msg = SRC[id].label + " times unavailable"; continue; }
        if (!ST.frames[id].length) { ST.msg = SRC[id].label + ": no recent frames"; }
      }
      // 11-12: start the whole window now (newest first). Do not wait through hung newest GIBS tiles before loading the rest —
      // that left Play stuck on one pending map. Timeout drops a bad time; the loop starts once two frames are ready.
      const loadWindow = async () => {
        for (let pass = 0; pass < 2; pass++) {   // pass 2: frames that slid in after black ones dropped out
          // 11-04 (t2299u) 6 at a time: GIBS builds each image on request (~3-10 s, never cached), so waiting on 3 left the loop half empty for a minute
          // 11-10: queue every required layer of each frame (newest back), west with east, so a frame becomes ready as a pair
          const todo = []; for (const id of on()) for (const t of [...ST.frames[id]].reverse()) for (const [tl, u] of needLayers(id, t)) if (u) todo.push([id, tl, u, t]);
          await Promise.all([0, 1, 2, 3, 4, 5].map(async () => {
          while (todo.length) { const [id, tile, t, mainT] = todo.shift(); if (on().includes(id)) { const r = getImg(id, tile, t); await r.p; if (r.bad && tile !== "fe") { ST.blank.add(id + "|" + mainT); pickFrames(id); } } } }));
        }
      };
      const windowP = loadWindow();
      for (const id of on()) {
        if (!ST.frames[id].length) continue;
        const tile = listTile(id);
        for (let tries = 0; tries < 3 && ST.frames[id].length; tries++) { const f = ST.frames[id], t = f[f.length - 1];
          const need = needLayers(id, t).filter((x) => x[1]);   // wait for west and east (and water-vapor unders) of this time
          const rs = need.map(([tl, u]) => getImg(id, tl, u));
          { const got = await Promise.all(rs.map((r) => r.p)); if (got.every((v, i) => v || need[i][0] === "fe")) break; }   // a GOES-East image that failed never drops a frame
          if (SRC[id].kind === "star" || SRC[id].kind === "gibs") { ST.blank.add(id + "|" + t); pickFrames(id); } }   // newest real frame first; keep it on screen while the rest load
        if (SRC[id].kind === "star" && ST.wvMoved && !ST.frames[id].some((t) => { const r = ST.img.get(id + "|" + tile + "|" + t); return r && r.ok; })) ST.msg = SRC[id].label + " paused: NOAA moved its image sector, so it would not line up with this map";
      }
      prune(); ptWant(); if (ST.idx < 0 || ST.idx >= len()) ST.idx = len() - 1;
      ui(); bump(); Obs.redraw();   // newest ready still can show; the loop starts as soon as two frames are decoded
      await windowP;
      dropFailed(); ptWant(); if (ST.idx < 0 || ST.idx >= len()) ST.idx = Math.max(0, len() - 1);
      ui(); bump(); Obs.redraw();
    })().finally(() => { loading = null; });
    return loading;
  }
  const len = () => Math.max(0, ...on().map((id) => ST.frames[id].length));
  // frame i of the loop for one source (sources with different counts are aligned at the newest frame)
  const tAt = (id, i) => { const fr = ST.frames[id], L = len(); if (!fr.length) return null; const j = fr.length - (L - i); return fr[Math.max(0, Math.min(fr.length - 1, j))]; };

  /* ---- loop ---- */
  // 11-04 loop speed (0.25x - 4x, 1x = the old 380 ms per frame / 1.6 s on the newest); remembered for the session
  const spd = () => { let v = 1; try { v = +sessionStorage.getItem("oiSpeed") || 1; } catch (e) { /* private mode */ } return Math.max(0.25, Math.min(4, v)); };
  let stepping = false;
  function arm(ms) { clearTimeout(ST.timer); ST.timer = setTimeout(tick, ms); }
  function tick() {
    clearTimeout(ST.timer); ST.timer = 0; if (stepping || !on().length || ST.hold) return;
    if (!ST.playing || !ST.obs || !ST.obs.shown || document.hidden) { arm(600); return; }
    dropFailed(); const L = len(); if (ST.idx >= L) ST.idx = Math.max(0, L - 1);
    if (!loopReady()) { uiTime(); arm(300); return; }   // hold the newest valid still until two frames are ready, then loop those
    let newestReady = ST.idx;
    for (let i = L - 1; i >= 0; i--) if (readyAt(i)) { newestReady = i; break; }
    const pace = () => Math.round((ST.idx === newestReady ? 1600 : 380) / spd());   // 11-04 (t2266u) loop speed slider; dwell on the newest ready frame
    if (L > 1) {
      // skip times still loading or dropped; wrap to the next ready frame so Play always advances
      let nxt = -1;
      for (let k = 1; k <= L; k++) { const j = (ST.idx + k) % L; if (j !== ST.idx && readyAt(j)) { nxt = j; break; } }
      if (nxt >= 0) {
        const dec = [], ahead = [];
        const queueDec = (i, into) => { for (const id of on()) for (const [tl, u] of needLayers(id, tAt(id, i))) { if (!u) continue; const r = ST.img.get(id + "|" + tl + "|" + u); if (r && r.im && r.im.decode) into.push(r.im.decode().catch(() => {})); } };
        queueDec(nxt, dec);
        if (L > 2) { let nxt2 = -1; for (let k = 1; k <= L; k++) { const j = (nxt + k) % L; if (j !== nxt && readyAt(j)) { nxt2 = j; break; } } if (nxt2 >= 0) queueDec(nxt2, ahead); }
        if (ahead.length) Promise.all(ahead).catch(() => {});
        const go = () => { try { ST.idx = nxt; bump(); Obs.drawNow(); uiTime(); } finally { arm(pace()); } };
        if (dec.length) { stepping = true; Promise.all(dec).then(() => { stepping = false; if (!ST.playing || ST.hold || !ST.obs || !ST.obs.shown || document.hidden) { tick(); return; } go(); }); return; }
        go(); return;
      }
    }
    arm(pace());
  }

  /* ---- WebGL reprojection (lat/lon image -> obs map Lambert conformal at the current zoom / pan) ---- */
  const VS = "attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}";
  const FS = `precision highp float;uniform sampler2D tex;uniform sampler2D ptT,lutT;uniform float ptm;uniform vec2 sz;uniform float dpr,k,cx,cy,n,F,rho0,L0,alpha,geo,lim,pt,sub,fm;uniform vec4 box,gg,eg;uniform vec3 cut;
    const float R=6371.,D=0.017453292519943295,A=6378.137,E=0.0818191908426215,H=1.5707963267948966;
    float eV(float lat,float lon){   // 12-04 1 where GOES-East (GOES-19, sub-point 75.2 W) has a pixel for this lon / lat (on its disk and inside the kept crop), else 0
      float la=lat*D,lo=(lon+75.2)*D,lc=atan(.993305616*tan(la)),cl=cos(lc),rc=6356.75231414/sqrt(1.-.00669438*cl*cl);
      float sx=42164.16-rc*cl*cos(lo),sy=-rc*cl*sin(lo),sz=rc*sin(lc);
      if(42164.16*(42164.16-sx)<sy*sy+1.006739501*sz*sz){return 0.;}
      vec2 u=vec2((asin(-sy/sqrt(sx*sx+sy*sy+sz*sz))-eg.x)/eg.z,(eg.y-atan(sz/sx))/eg.w);
      return (u.x<0.||u.x>1.||u.y<0.||u.y>1.)?0.:1.;}
    // 12-17 precip-type radar: chase overlay ramps (light -> heavy, levels 0..14)
    vec3 ramp(float k,float lv){
      vec3 c0,c1,c2,c3,c4,c5,c6,c7,c8,c9,c10,c11,c12,c13,c14;
      if(k<.5){c0=vec3(47.,158.,91.);c1=vec3(47.,170.,95.);c2=vec3(53.,184.,102.);c3=vec3(34.,197.,94.);c4=vec3(22.,163.,74.);c5=vec3(21.,128.,61.);c6=vec3(250.,204.,21.);c7=vec3(251.,191.,36.);c8=vec3(245.,158.,11.);c9=vec3(249.,115.,22.);c10=vec3(239.,68.,68.);c11=vec3(220.,38.,38.);c12=vec3(185.,28.,28.);c13=vec3(232.,121.,249.);c14=vec3(255.);}
      else if(k<1.5){c0=vec3(249.,168.,212.);c1=c0;c2=vec3(244.,114.,182.);c3=c2;c4=vec3(236.,72.,153.);c5=c4;c6=vec3(217.,70.,239.);c7=vec3(192.,38.,211.);c8=vec3(162.,28.,175.);c9=vec3(147.,51.,234.);c10=vec3(126.,34.,206.);c11=vec3(107.,33.,168.);c12=vec3(88.,28.,135.);c13=vec3(233.,213.,255.);c14=vec3(255.);}
      else{c0=vec3(125.,211.,252.);c1=c0;c2=vec3(56.,189.,248.);c3=c2;c4=vec3(14.,165.,233.);c5=vec3(37.,99.,235.);c6=vec3(34.,211.,238.);c7=vec3(6.,182.,212.);c8=vec3(103.,232.,249.);c9=vec3(165.,243.,252.);c10=vec3(207.,250.,254.);c11=vec3(224.,242.,254.);c12=vec3(255.);c13=c12;c14=c12;}
      vec3 o=c0;o=mix(o,c1,step(.5,lv));o=mix(o,c2,step(1.5,lv));o=mix(o,c3,step(2.5,lv));o=mix(o,c4,step(3.5,lv));o=mix(o,c5,step(4.5,lv));o=mix(o,c6,step(5.5,lv));o=mix(o,c7,step(6.5,lv));o=mix(o,c8,step(7.5,lv));o=mix(o,c9,step(8.5,lv));o=mix(o,c10,step(9.5,lv));o=mix(o,c11,step(10.5,lv));o=mix(o,c12,step(11.5,lv));o=mix(o,c13,step(12.5,lv));o=mix(o,c14,step(13.5,lv));
      return o/255.;}
    float d2(vec3 a,vec3 b){vec3 d=(a-b)*255.;return dot(d,d);}
    void main(){vec2 css=vec2(gl_FragCoord.x,sz.y-gl_FragCoord.y)/dpr;vec2 vp=sz/dpr;
      float x=(css.x-vp.x*.5)/k+cx, y=(css.y-vp.y*.5)/k+cy, yr=rho0+y, s=sign(n), lon, lat;
      if(pt<.5){float rho=s*sqrt(x*x+yr*yr), th=atan(s*x,s*yr); lon=(L0+th/n)/D; lat=(2.*atan(pow(R*F/rho,1./n))-H)/D;}
      else{   // 11-21 Studio "Same as map": WGS84 Lambert conformal (pt 1) / Mercator (pt 2), Snyder's inverse (same as PROJ / cartopy)
        float tt, lam;
        if(pt<1.5){float rho=s*sqrt(x*x+yr*yr), th=atan(s*x,s*yr); tt=pow(rho/(A*F),1./n); lam=L0+th/n;}
        else{tt=exp(y/A); lam=L0+x/A;}
        float ph=H-2.*atan(tt);
        for(int i=0;i<6;i++){float es=E*sin(ph); ph=H-2.*atan(tt*pow((1.-es)/(1.+es),E*.5));}
        lon=mod(lam/D+540.,360.)-180.; lat=ph/D;}
      vec2 uv=vec2((lon-box.x)/(box.z-box.x),(box.w-lat)/(box.w-box.y));
      if(geo>.5&&fm>.5&&fm<1.5&&lon<=-110.){discard;}   // 12-04 GOES-East only shows east of -110 (hand-over): skip its navigation for every other pixel (keeps the draw fast; a heavy draw made swiftshader / the GPU watchdog drop the context)
      if(geo>.5){   // GOES-18 ABI fixed grid (GOES-R PUG navigation; GRS80, sub-point 137.0 W, H = 42164.16 km)
        float la=lat*D,lo=(lon-sub)*D,lc=atan(.993305616*tan(la)),cl=cos(lc),rc=6356.75231414/sqrt(1.-.00669438*cl*cl);
        float sx=42164.16-rc*cl*cos(lo),sy=-rc*cl*sin(lo),sz=rc*sin(lc);
        if(42164.16*(42164.16-sx)<sy*sy+1.006739501*sz*sz){discard;}   // far side of the Earth
        uv=vec2((asin(-sy/sqrt(sx*sx+sy*sy+sz*sz))-gg.x)/gg.z,(gg.y-atan(sz/sx))/gg.w);
        if(uv.y>cut.x||(uv.x<cut.y&&uv.y>cut.z)){discard;}
      }
      if(uv.x<0.||uv.x>1.||uv.y<0.||uv.y>1.){discard;}
      if(cos(lat*D)*cos((lon-sub)*D)<lim){discard;}   // GIBS GOES-West: past ~81 deg from the sub-point is no-data black
      float fa=1.;
      if(geo>.5){   // 12-04 limb fade: past ~64 deg from the satellite's sub-point (view angle > ~71 deg, 20+ km per 6 km pixel) a picture is stretched into streaks / blocks; fully transparent by ~73 deg
        fa=1.-smoothstep(1.117,1.274,acos(clamp(cos(lat*D)*cos((lon-sub)*D),-1.,1.)));if(fa<=0.){discard;}}
      if(geo>.5&&fm>.5){   // 12-04 GOES-East / GOES-West hand-over by longitude (the two disks are equally far from the point at ~106 W): east wins past ~102 W, west sectors (2 km) fade a little later
        float ev=lon>-111.?eV(lat,lon):0.;   // the hand-over weights below are 0 west of -110 / -108
        if(fm<1.5){if(ev*smoothstep(-110.,-102.,lon)<=0.){discard;}}
        else if(fm<2.5){fa*=1.-ev*smoothstep(-110.,-102.,lon);}
        else{fa*=1.-ev*smoothstep(-108.,-100.,lon);}
        if(fa<=0.){discard;}}
      vec4 c=texture2D(tex,uv);if(geo>.5&&c.r+c.g+c.b<.13){discard;}   // space / no-data black on the NOAA images
      if(ptm>.5&&c.a>.03){   // 12-17 precip-type radar: intensity level from the reflectivity colour (lookup texture), type from the MRMS type image
        vec3 q=floor(c.rgb*32.);q=clamp(q,0.,31.);
        float lv=floor(texture2D(lutT,vec2((q.b*32.+q.r+.5)/1024.,(q.g+.5)/32.)).r*255./17.+.5);
        vec4 p=texture2D(ptT,uv);bool flagged=p.a>.157;
        if(!flagged&&lv<=1.){discard;}   // unflagged very light echo = clutter (same rule as the chase overlay)
        float k=0.;
        if(flagged){float ds=d2(p.rgb,vec3(200.,200.,200.)/255.),dm=d2(p.rgb,vec3(110.,255.,255.)/255.);
          float dr=min(min(d2(p.rgb,vec3(4.,80.,164.)/255.),d2(p.rgb,vec3(255.,51.,51.)/255.)),min(d2(p.rgb,vec3(160.,0.,160.)/255.),min(d2(p.rgb,vec3(0.,255.,0.)/255.),d2(p.rgb,vec3(0.,140.,0.)/255.))));
          if(ds<=dm&&ds<=dr){k=2.;}}   // 12-19: snow grey -> snow, everything else -> rain (MRMS cool stratiform cyan = cool stratiform RAIN, surface temp <= 5 C, not a mix)
        float a=min(1.,.66+.024*lv)*alpha;
        vec3 o=ramp(k,lv);gl_FragColor=vec4(o*a,a);return;}
      gl_FragColor=vec4(c.rgb*c.a*alpha*fa,c.a*alpha*fa);}`;
  /* 12-17 precip-type radar: reflectivity colour -> intensity level (0..14). The MRMS base reflectivity colour scale (legend
     sampled every 0.2 dBZ from about -27 to +72 dBZ) is turned into a 32x32x32 lookup: cell (r, g, b) = level of the nearest scale
     colour. Level = round((dBZ + 5) / 4), clamped, so level 0 is below about -3 dBZ and level 14 is 51 dBZ and up. Stored as a
     1024 x 32 texture (x = blue * 32 + red, y = green), level * 17 in the red channel. */
  const PT_PAL = [141,129,127,141,130,125,141,130,123,142,131,122,142,131,119,143,132,118,143,133,116,144,134,114,144,134,112,144,135,111,144,135,109,145,136,107,145,137,105,146,137,104,146,138,102,146,139,100,146,139,98,147,140,96,147,140,94,148,141,93,148,142,91,149,143,89,149,143,87,149,144,86,149,144,83,150,145,84,151,147,85,153,148,88,153,149,89,155,151,91,156,152,93,157,153,95,158,154,97,159,156,99,160,157,101,162,159,103,162,160,105,164,161,107,165,162,109,166,164,111,167,165,112,168,167,114,169,168,116,171,169,118,171,170,120,173,172,122,174,173,124,175,175,126,176,176,128,177,177,130,178,178,132,180,180,134,181,181,135,182,183,138,183,184,139,185,185,142,186,186,143,187,188,145,188,189,147,190,191,149,191,192,151,193,193,153,194,195,155,195,196,157,196,197,159,198,199,161,199,200,163,200,202,165,201,203,167,203,204,169,204,205,171,205,207,173,206,208,175,208,210,177,209,211,179,209,211,180,208,210,180,206,209,180,205,207,180,204,206,180,202,205,180,201,204,180,199,203,180,198,202,180,197,200,180,196,199,180,194,198,180,193,197,180,191,195,180,190,194,180,189,193,180,187,192,180,186,191,180,185,190,180,183,188,180,182,187,180,180,186,180,179,185,180,178,183,180,177,182,180,175,181,180,174,180,180,173,179,180,172,178,180,170,177,180,170,176,180,168,175,180,167,174,180,166,172,180,165,172,180,164,170,180,163,169,180,162,168,180,161,167,180,159,166,180,158,165,180,157,164,180,156,163,181,155,162,180,154,161,181,153,159,180,152,159,181,150,157,180,150,156,181,148,155,181,147,154,181,145,152,180,143,151,180,141,149,179,139,148,178,137,146,178,135,145,177,133,143,177,131,142,176,129,141,176,127,139,175,125,138,175,123,136,174,121,135,174,119,133,173,117,132,172,115,130,172,113,129,172,112,127,171,109,126,170,108,124,170,105,123,169,104,122,169,101,120,168,100,119,168,98,117,167,97,116,167,95,115,167,94,114,167,93,113,166,92,113,166,90,111,165,89,111,165,88,109,165,87,109,164,85,107,164,84,107,164,83,106,163,82,105,163,80,104,162,79,103,162,77,102,162,76,101,162,75,100,161,74,99,161,72,98,160,71,97,160,70,96,159,69,95,159,67,94,159,67,95,160,68,98,161,69,102,164,70,105,165,72,108,167,72,111,169,74,114,171,75,117,173,76,121,175,77,124,177,78,127,179,79,130,181,80,133,183,81,136,184,82,140,187,83,143,188,85,146,191,85,149,192,87,152,194,88,155,196,89,159,198,90,161,200,91,165,202,92,168,204,93,171,206,93,173,206,93,175,204,92,177,202,92,179,201,91,180,198,91,182,197,90,183,195,90,185,193,89,186,191,89,188,190,89,190,188,88,192,186,88,193,184,87,195,183,87,196,181,86,198,179,86,200,177,85,201,175,85,203,173,84,205,172,84,206,170,83,208,168,83,210,166,83,211,165,82,213,162,80,214,159,78,214,153,75,214,148,72,214,142,70,214,136,67,214,130,64,214,125,61,214,119,59,214,114,56,214,108,53,214,102,50,214,96,48,214,91,45,214,85,42,214,80,39,214,73,37,214,68,34,214,62,32,214,57,29,214,51,26,214,45,23,214,39,21,214,34,18,214,28,15,214,23,14,212,20,14,209,20,13,206,19,13,203,19,13,200,19,13,197,19,13,193,18,13,190,18,13,187,18,13,184,18,12,181,17,12,178,18,12,175,17,12,172,17,12,168,17,12,165,17,12,162,16,12,159,16,11,156,16,11,153,16,11,150,16,11,147,16,11,143,15,11,140,15,11,137,15,11,135,15,10,133,14,11,132,14,10,130,14,11,128,14,10,126,13,10,125,13,10,123,13,10,122,13,10,120,12,10,118,12,10,116,12,10,115,12,9,113,11,10,111,11,9,110,11,10,108,11,9,106,10,9,105,10,9,103,10,9,101,10,9,99,9,9,98,9,9,96,9,9,95,9,13,96,8,24,102,8,33,107,8,43,112,8,53,117,7,63,123,7,73,128,6,83,133,6,92,138,5,102,144,5,112,149,5,122,155,5,132,160,4,142,165,4,151,170,3,161,176,3,171,181,3,181,186,3,191,191,2,201,197,2,210,202,1,220,207,1,230,212,1,240,218,0,250,223,0,254,225,1,253,223,2,253,221,4,252,219,6,251,217,8,250,215,10,249,214,12,248,211,13,248,210,15,247,208,17,246,206,19,245,204,21,244,202,23,243,200,24,243,199,27,242,196,28,241,195,30,240,193,32,239,191,34,238,189,35,238,187,38,237,185,39,236,184,41,235,181,43,234,180,45,234,179,45,235,179,43,236,178,41,237,179,39,237,178,37,238,178,36,239,178,34,240,178,32,241,178,30,242,178,28,242,178,26,243,178,25,244,178,23,245,178,21,246,177,19,247,178,17,247,177,15,249,177,14,249,177,11,250,177,10,251,177,8,252,177,6,252,177,4,254,177,3,254,177,1,253,0,0,249,0,1,245,1,1,242,2,2,238,3,3,234,3,3,231,4,4,227,4,5,223,5,6,219,6,6,216,7,7,212,7,7,208,8,8,204,8,9,201,9,10,197,10,10,193,10,11,189,11,11,186,12,12,182,12,13,179,13,14,175,13,14,171,14,15,167,15,16,164,16,17,162,15,16,163,15,16,163,14,15,164,14,14,164,13,13,165,12,13,166,11,12,166,11,12,167,10,11,167,10,10,168,9,9,169,8,9,169,8,8,170,7,8,170,6,7,171,6,6,171,5,5,172,5,5,173,4,4,174,3,4,174,2,3,175,2,2,175,1,1,176,1,1,176,0,0,254,252,255,253,246,254,252,241,255,251,235,254,250,230,254,248,224,254,248,219,254,246,213,254,245,208,254,244,202,253,243,196,254,242,191,253,241,185,253,239,180,253,239,174,253,237,168,253,236,163,253,235,157,252,234,152,253,233,146,252,232,141,252,231,135,252,230,130,252,228,124,252,227,119,252,227,116,252,229,116,252,229,116,252,231,116,252,232,116,252,233,116,253,234,116,252,235,116,253,236,116,253,237,116,253,238,116,253,240,116,253,241,116,253,242,116,253,243,116,253,244,116,254,245,116,254,246,117,254,247,116,254,249,117,254,250,116,254,251,117,254,252,116,254,253,117,255,254,117,255,170,0,251,167,0,249,163,0,248,160,0,246,157,0,244,153,0,242,150,0,241,147,0,239,144,0,238,140,0,236,137,0,234,133,0,232,130,0,231,127,0,229,124,0,227,120,0,226,117,0,224,113,0,222,110,0,221,107,0,219,104,0,217,100,0,215,97,0,214,94,0,212,91,0,211];
  function ptLut() {
    const G = 32, out = new Uint8Array(1024 * 32 * 4), N = PT_PAL.length / 3;
    for (let b = 0; b < G; b++) for (let g = 0; g < G; g++) for (let r = 0; r < G; r++) {
      const cr = (r + 0.5) * 256 / G, cg = (g + 0.5) * 256 / G, cb = (b + 0.5) * 256 / G; let best = 0, bd = Infinity;
      for (let i = 0; i < N; i++) { const d = (PT_PAL[i * 3] - cr) ** 2 + (PT_PAL[i * 3 + 1] - cg) ** 2 + (PT_PAL[i * 3 + 2] - cb) ** 2; if (d < bd) { bd = d; best = i; } }
      const dbz = (best - 37) / 5 - 20, lv = Math.max(0, Math.min(14, Math.round((dbz + 5) / 4))), o = (g * 1024 + b * G + r) * 4;
      out[o] = lv * 17; out[o + 3] = 255;
    }
    return out;
  }
  function glInit() {
    if (ST.gl || ST.glFail) return ST.gl;
    const cv = document.createElement("canvas"), gl = cv.getContext("webgl", { premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: false });
    if (!gl) { ST.glFail = "Radar / satellite need WebGL, which this browser has turned off"; return null; }
    const sh = (t, src) => { const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    try {
      const pr = gl.createProgram(); gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pr); gl.useProgram(pr);
      const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(pr, "p"); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      const tex = [0, 1, 2, 3, 4, 5, 6].map((u) => { const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + u); gl.bindTexture(gl.TEXTURE_2D, t);
        if (u >= 5) { for (const [a, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, a, v);
          if (u === 6) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1024, 32, 0, gl.RGBA, gl.UNSIGNED_BYTE, ptLut()); return t; }   // 12-17: 5 = type image (class colours, no blending), 6 = colour -> level lookup
        for (const [a, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, a, v);
        return t; });   // unit 0 = satellite, unit 1 = radar, unit 2 / 3 = water vapor West US / full disk under the main frame (each keeps its last frame), unit 4 = GOES-East full disk
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      const U = {}; for (const u of ["ptT", "lutT", "ptm", "tex", "sz", "dpr", "k", "cx", "cy", "n", "F", "rho0", "L0", "alpha", "box", "geo", "gg", "cut", "lim", "pt", "sub", "fm", "eg"]) U[u] = gl.getUniformLocation(pr, u);
      gl.uniform1i(U.ptT, 5); gl.uniform1i(U.lutT, 6);
      ST.gl = { cv, gl, U, tex, cur: [null, null, null, null, null, null, null] };
    } catch (e) { ST.glFail = "Radar / satellite could not start (" + (e.message || e) + ")"; return null; }
    return ST.gl;
  }
  let PJ = null;   // projection constants for the obs map's current Lambert (same formulas as obs.js makeProj)
  function projOf(S) {
    const key = S.P && S.P.key; if (!key) return null; if (PJ && PJ.key === key) return PJ;
    if (S.P.c) return (PJ = Object.assign({ key }, S.P.c));   // 11-21: WGS84 Lambert / Mercator from obs.js makeProjE (Studio "Same as map")
    const [lon0, p1, p2, lat0] = key.split(",").map(Number), D = Math.PI / 180, R = 6371, t = (p) => Math.tan(Math.PI / 4 + p / 2);
    const P1 = p1 * D, P2 = p2 * D, n = Math.log(Math.cos(P1) / Math.cos(P2)) / Math.log(t(P2) / t(P1)), F = Math.cos(P1) * Math.pow(t(P1), n) / n;
    return (PJ = { key, n, F, rho0: R * F / Math.pow(t(lat0 * D), n), L0: lon0 * D });
  }
  function inv(x, y) { const S = ST.obs, J = S && projOf(S); if (!J) return null;
    if (J.t) {   // 11-21: WGS84 Lambert (t 1) / Mercator (t 2) inverse, same as the shader
      const e = 0.0818191908426215, A = 6378.137; let tt, lam;
      if (J.t === 1) { const yr = J.rho0 + y, s = Math.sign(J.n), rho = s * Math.hypot(x, yr), th = Math.atan2(s * x, s * yr); tt = Math.pow(rho / (A * J.F), 1 / J.n); lam = J.L0 + th / J.n; }
      else { tt = Math.exp(y / A); lam = J.L0 + x / A; }
      let ph = Math.PI / 2 - 2 * Math.atan(tt); for (let i = 0; i < 8; i++) { const es = e * Math.sin(ph); ph = Math.PI / 2 - 2 * Math.atan(tt * Math.pow((1 - es) / (1 + es), e / 2)); }
      return [((lam * 180 / Math.PI + 540) % 360) - 180, ph * 180 / Math.PI]; }
    const yr = J.rho0 + y, s = Math.sign(J.n), rho = s * Math.hypot(x, yr), th = Math.atan2(s * x, s * yr);
    return [(J.L0 + th / J.n) * 180 / Math.PI, (2 * Math.atan(Math.pow(6371 * J.F / rho, 1 / J.n)) - Math.PI / 2) * 180 / Math.PI]; }
  // the newest loaded frame at or before loop index i (so a frame still loading never blanks the layer)
  function frameImg(id, i) {
    const tile = listTile(id), other = tile === "detail" ? "wide" : "detail";
    for (let j = i; j >= 0; j--) {
      const t = tAt(id, j); if (!t) continue;
      if (!layersReady(id, t)) continue;   // never show the east/detail box while its west/wide (or under) image is still decoding
      for (const tl of [tile, other]) { const r = ST.img.get(id + "|" + tl + "|" + t); if (r && r.ok) return { im: r.im, tile: tl, t }; }
    }
    // STAR: still show the newest decoded sector image if unders (fd / wide) are not ready yet
    if (SRC[id].kind === "star") {
      let best = null;
      const lt = listTile(id), inList = new Set(ST.frames[id]);
      for (const [k, r] of ST.img) {
        const [kid, tl, t] = k.split("|");
        if (kid === id && tl === lt && inList.has(t) && r.ok && (!best || t > best.t)) best = { im: r.im, tile: tl, t };
      }
      return best;
    }
    if (SRC[id].kind !== "rad") return null;
    // still loading after a zoom / view change: keep showing the newest frame already here (any box) rather than nothing
    let best = null; for (const [k, r] of ST.img) { const [kid, tl, t] = k.split("|"); if (kid === id && r.ok && (tl === "detail" || tl === "wide") && (!best || t > best.t)) best = { im: r.im, tile: tl, t }; }
    return best;
  }
  const eastOn = () => !ST.obs || viewEast(ST.obs);   // GOES-East is only fetched / needed while the view reaches east of -111 (a Washington / PNW view never shows it)
  function viewEast(S) {   // does any part of the view show longitudes east of -111 (where GOES-East starts to blend in)?
    for (let i = 0; i <= 8; i++) for (let j = 0; j <= 8; j++) { const ll = inv((S.w * i / 8 - S.w / 2) / S.k + S.cx, (S.h * j / 8 - S.h / 2) / S.k + S.cy); if (!ll || ll[0] > -111 || ll[0] !== ll[0]) return true; }
    return false; }
  function under(g, S) {
    ST.obs = S; if (!on().length) return;
    if (ST.gl && ST.gl.gl.isContextLost()) { ST.gl = null; ST.glLost = (ST.glLost || 0) + 1; }   // GPU dropped the context: start a fresh one
    const G = glInit(); if (!G) return;
    const J = projOf(S); if (!J) return;
    const W = Math.round(S.w * S.dpr), H = Math.round(S.h * S.dpr), { gl, U, cv } = G;
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    gl.viewport(0, 0, W, H); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform2f(U.sz, W, H); gl.uniform1f(U.dpr, S.dpr); gl.uniform1f(U.k, S.k); gl.uniform1f(U.cx, S.cx); gl.uniform1f(U.cy, S.cy);
    gl.uniform1f(U.n, J.n); gl.uniform1f(U.F, J.F); gl.uniform1f(U.rho0, J.rho0); gl.uniform1f(U.L0, J.L0); gl.uniform1f(U.pt, J.t || 0);     let drew = 0; ST.shown = {};
    gl.uniform1f(U.ptm, 0); ST.ptShown = false;
    const draw1 = (u, im, setBox, pt) => { try { const src = gpuSrc(im), token = (src && src._im) || src; gl.activeTexture(gl.TEXTURE0 + u); gl.bindTexture(gl.TEXTURE_2D, G.tex[u]); gl.uniform1i(U.tex, u);
      if (G.cur[u] !== token) { gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        // 11-17: every loop step now swaps all three sector textures; same-size frames reuse the texture's storage (texSubImage2D)
        // instead of re-allocating it each step, which ran headless / low-memory GPUs out of memory and blanked the Studio frames
        const w = src.naturalWidth || src.width, h = src.naturalHeight || src.height, sz = G.sz || (G.sz = []);
        if (sz[u] && sz[u][0] === w && sz[u][1] === h) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, src);
        else { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src); sz[u] = [w, h]; }
        G.cur[u] = token; }
      setBox();
      if (pt && pt.ok) {   // 12-17 precip-type radar: the type image of this same box / time on unit 5
        gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, G.tex[5]);
        if (G.cur[5] !== pt.im) { gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, pt.im); G.cur[5] = pt.im; }
        gl.uniform1f(U.ptm, 1); ST.ptShown = true;
      } else gl.uniform1f(U.ptm, 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); if (pt) gl.uniform1f(U.ptm, 0); drew++; } catch (e) { ST.drawErr = (ST.drawErr || 0) + 1; G.cur[u] = null; if (G.sz) G.sz[u] = null; } };
    const FEs = SEC.fe, feG = [FEs.g[0] + FEs.crop[0] * FEs.g[2], FEs.g[1] - FEs.crop[1] * FEs.g[3], FEs.g[2] * FEs.crop[2], FEs.g[3] * FEs.crop[3]];
    const geoBox = (sec, fm) => () => { const S_ = SEC[sec], q = S_.g, cr = S_.crop; gl.uniform1f(U.geo, 1); gl.uniform1f(U.lim, -2); gl.uniform1f(U.sub, S_.sub || -137); gl.uniform1f(U.fm, fm || 0); gl.uniform4f(U.eg, feG[0], feG[1], feG[2], feG[3]);
      if (cr) { gl.uniform4f(U.gg, q[0] + cr[0] * q[2], q[1] - cr[1] * q[3], q[2] * cr[2], q[3] * cr[3]); gl.uniform3f(U.cut, 9, -1, 9); }   // cropped full disk: no time bar / logo left to cut
      else { gl.uniform4f(U.gg, q[0], q[1], q[2] * S_.W, q[3] * S_.H); gl.uniform3f(U.cut, S_.cut[0], S_.cut[1], S_.cut[2]); } gl.uniform4f(U.box, 0, 0, 1, 1); gl.uniform1f(U.alpha, 1); };
    ST.drawn = {};
    // 11-17 (t3205u) one step for every source: the newest loop step at or before the slider whose layers are ALL decoded
    // (satellite sectors and radar alike); each source then draws its frame of that one step
    const i0 = ST.idx < 0 ? len() - 1 : ST.idx; let iJ = -1; for (let j = i0; j >= 0; j--) if (readyAt(j)) { iJ = j; break; }
    for (const id of [ST.sat, ST.radar ? "radar" : ""].filter(Boolean)) {   // satellite first, radar on top
      const f = iJ >= 0 ? frameImg(id, iJ) : frameImg(id, i0);
      ST.dbg = { id, idx: ST.idx, listTile: listTile(id), hasF: !!f, fTile: f && f.tile, fT: f && f.t, fW: f && f.im && f.im.naturalWidth, ready: (ST.frames[id] || []).filter((t) => layersReady(id, t)).length };
      if (!f) continue;
      const u = id === "radar" ? 1 : 0;
      if (SRC[id].kind === "star") {
        const eastSeen = viewEast(S), un = unders(f.tile, f.t, id).filter(([tl]) => tl !== "fe" || eastSeen), hasFe = un.some(([tl, tu]) => { const r_ = tu && tl === "fe" && ST.img.get(id + "|fe|" + tu); return !!(r_ && r_.ok); });   // 12-04 GOES-East is only drawn when the view reaches east of -111 (west views draw exactly what they did before it existed)
        for (const [tl, tu] of un) { if (!tu) continue; const ru = ST.img.get(id + "|" + tl + "|" + tu); if (ru && ru.ok) { draw1(tl === "fe" ? 4 : tl === "fd" ? 3 : 2, ru.im, geoBox(secOf(tl), tl === "fe" ? 1 : hasFe ? (tl === "fd" ? 2 : 3) : 0)); ST.drawn[id + ":" + tl] = tu; } }
        draw1(u, f.im, geoBox(secOf(f.tile), hasFe ? 3 : 0)); ST.shown[id] = f.t; ST.drawn[id + ":" + f.tile] = f.t; continue;
      }
      // 11-12: do not name this "unders" — a later const unders in this block was TDZ-shadowing the
      // unders() helper, throwing ReferenceError (swallowed by Obs.hook) so STAR frames never painted.
      const underLyr = undersOf(id, f.tile, f.t);
      if (SRC[id].kind === "gibs" && underLyr.some(([tl, tu]) => !underOk(id, tl, tu))) continue;   // wide (west) not decoded: do not paint the detail box alone
      for (const [tl, tu] of underLyr) { const ru = underOk(id, tl, tu); if (ru) draw1(2, ru.im, () => { const b = SRC[id].tiles[tl].box; gl.uniform1f(U.geo, 0); gl.uniform1f(U.lim, SRC[id].kind === "gibs" ? 0.165 : -2); gl.uniform4f(U.box, b[0], b[1], b[2], b[3]); gl.uniform1f(U.alpha, SRC[id].alpha); }); }
      let pt = null;
      if (id === "radar" && ST.ptype) { const q = ST.pt.get(f.tile + "|" + f.t); if (q && q.ok) pt = q; else if (!q) ptGet(f.tile, f.t);
        if (!pt) {   // this box's type image is not here yet: the other box of the same time, if it is (same picture, coarser / finer)
          const o = f.tile === "detail" ? "wide" : "detail", q2 = ST.pt.get(o + "|" + f.t); if (q2 && q2.ok) pt = q2; } }
      draw1(u, f.im, () => { const b = SRC[id].tiles[f.tile].box; gl.uniform1f(U.geo, 0); gl.uniform1f(U.lim, SRC[id].kind === "gibs" ? 0.165 : -2); gl.uniform4f(U.box, b[0], b[1], b[2], b[3]); gl.uniform1f(U.alpha, SRC[id].alpha); }, id === "radar" && ST.ptype ? (pt || { ok: false }) : null);
      ST.shown[id] = f.t; ST.drawn[id === "radar" ? "radar" : id + ":" + f.tile] = f.t;
    }
    if (drew) {
      // Flush WebGL before copying onto the map canvas. Without this, some GPUs (and headless Chromium)
      // leave the 2d canvas blank even though the satellite loop is advancing.
      const px = new Uint8Array(4); gl.readPixels(Math.max(0, (W >> 1) - 1), Math.max(0, (H >> 1) - 1), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      ST.dbg = Object.assign(ST.dbg || {}, { drew, px: [px[0], px[1], px[2], px[3]], W, H });
      gl.finish();
      g.setTransform(1, 0, 0, 1, 0, 0); g.imageSmoothingEnabled = true; g.drawImage(cv, 0, 0);
    }
    uiTime();
  }

  /* ---- UI: a second chip row under the obs layer chips ---- */
  const CSS = `.obs-root .obs-img{margin-top:-4px}.obs-root .obs-img .oi-sep{width:1px;height:22px;background:var(--o-rule);margin:0 4px}
    .obs-root .obs-img .oi-t{font:12.5px "IBM Plex Mono",ui-monospace,monospace;color:var(--o-muted);white-space:nowrap}
    .obs-root .obs-img input[type=range]{width:min(180px,32vw);accent-color:var(--o-verm)}
    #obsov .obs-img button[aria-pressed="true"],#obsp .obs-img button[aria-pressed="true"],.obs-root .obs-img button[aria-pressed="true"]{background:#f4f2ee;color:#15171c;border-color:#f4f2ee;font-weight:600}
    .obs-root .obs-img button.oi-play{min-width:38px;padding:5px 10px}.obs-root .obs-img .oi-loop{display:contents}.obs-root .obs-img .oi-loop[hidden]{display:none!important}.obs-root .obs-img .oi-spd{display:inline-flex;align-items:center;gap:5px;font-size:12px;opacity:.9;white-space:nowrap}.obs-root .obs-img .oi-spd input{width:80px}.obs-root .obs-img .oi-spd b{min-width:30px;font-weight:700}
    .obs-root .obs-img .oi-lab{font-size:13px;color:var(--o-muted)}
    .obs-root.obs-min #oviews,.obs-root.obs-min #olayers,.obs-root.obs-min .obs-img>:not(.oi-loop),.obs-root.obs-min .obs-img .oi-loop>.oi-sep:first-child{display:none!important}
    .obs-root.obs-min .obs-img{margin-top:0}
    .obs-root .oi-mrow{margin:2px 0 6px}.obs-root .oi-mrow button,#obsov .mg-top #oi-menu{white-space:nowrap}
    #obsov .obs-root.obs-min .obs-stage{height:max(320px,calc(100dvh - 130px));max-height:none}`;
  function mountUi(root) {
    if ($("oimg")) return;
    const st = document.createElement("style"); st.textContent = CSS; document.head.appendChild(st);
    const bar = document.createElement("div"); bar.className = "obs-bar obs-img"; bar.id = "oimg"; bar.setAttribute("role", "group"); bar.setAttribute("aria-label", "Radar and satellite (off by default)");
    bar.innerHTML = `<button type="button" id="oi-radar" aria-pressed="false" title="NWS radar mosaic (MRMS base reflectivity), last 2 hours">Radar</button>
      <button type="button" id="oi-ptype" aria-pressed="false" title="Precip type radar: the same MRMS radar loop coloured by precipitation type (MRMS precipitation type): Rain green / yellow / red, Snow blue, Mixed pink / purple, light to heavy">Precip type</button>
      <span class="oi-sep"></span>
      <span class="oi-lab">Satellite:</span>
      <button type="button" id="oi-ir" aria-pressed="false" title="GOES-West Clean IR (band 13, 10.3 um): cloud-top temperature, day and night. Last 4 hours (2 hours zoomed in), about 40-60 min behind">Clean IR</button>
      <button type="button" id="oi-gc" aria-pressed="false" title="GOES-West GeoColor (true color by day, IR at night), last 4 hours (2 hours zoomed in), about 40-60 min behind">GeoColor</button>
      <button type="button" id="oi-wv" aria-pressed="false" title="GOES-West mid-level water vapor (band 9, 6.9 um) from NOAA/NESDIS/STAR: moisture around 500 mb (white / green moist, blue drier, yellow dry). Every 10 min, about 10-20 min behind. Last 2 hours zoomed in (4 hours wide)">Water vapor</button>
      <span class="oi-loop" id="oi-loop" hidden><span class="oi-sep"></span><button type="button" class="oi-play" id="oi-play" aria-label="Pause loop">&#10074;&#10074;</button>
      <input type="range" id="oi-slide" min="0" max="0" value="0" aria-label="Loop frame"><span class="oi-t" id="oi-t"></span><label class="oi-spd" title="Loop speed">Speed <input type="range" id="oi-speed" min="0.25" max="4" step="0.25" value="1" aria-label="Loop speed"><b id="oi-spdv">1x</b></label></span>`;
    const ly = root.querySelector("#olayers"); ly.after(bar);
    $("oi-radar").onclick = () => set(ST.radar && !ST.ptype ? { radar: false } : { radar: true, ptype: false });
    $("oi-ptype").onclick = () => set(ST.radar && ST.ptype ? { radar: false } : { radar: true, ptype: true });
    $("oi-ir").onclick = () => set({ sat: ST.sat === "ir" ? "" : "ir" });
    $("oi-gc").onclick = () => set({ sat: ST.sat === "gc" ? "" : "gc" });
    $("oi-wv").onclick = () => set({ sat: ST.sat === "wv" ? "" : "wv" });
    menuUi(root);
    const pc = root.querySelector(".obs-credit");
    if (pc && !$("oi-credit")) { const p = document.createElement("p"); p.className = "obs-credit"; p.id = "oi-credit";
      p.innerHTML = `Radar: NOAA/NWS NCEP MRMS base reflectivity (public domain). Precip type: the same radar coloured by NOAA/NWS NCEP MRMS precipitation type. Satellite: NOAA GOES-West (GOES-18) ABI, with NOAA GOES-East (GOES-19) ABI for the eastern US and Canada. Clean IR (band 13), GeoColor and mid-level water vapor (band 9) from <a href="https://www.star.nesdis.noaa.gov/GOES/">NOAA/NESDIS/STAR</a>; GeoColor imagery: NOAA/NESDIS/STAR, CIRA/NOAA. NOAA's map lines, logo and time bar are removed so the image sits under this map's own lines. Not an official NOAA or NASA product.`;
      pc.after(p); }
    $("oi-play").onclick = () => { ST.playing = !ST.playing; ui(); tick(); };
    { const sp = $("oi-speed"), sv = $("oi-spdv"); sp.value = String(spd()); sv.textContent = spd() + "x";
      sp.oninput = () => { try { sessionStorage.setItem("oiSpeed", sp.value); } catch (e) { /* private mode */ } sv.textContent = +sp.value + "x"; tick(); }; }
    $("oi-slide").oninput = (e) => { ST.playing = false; ST.idx = +e.target.value; bump(); ui(); Obs.drawNow(); };
    ui();
  }
  // "Hide menu" (t2226u): in the viewer's Observations window the button sits in its title bar, elsewhere (Studio) above the chips
  function menuUi(root) {
    if ($("oi-menu")) return;
    const b = document.createElement("button"); b.type = "button"; b.id = "oi-menu"; b.setAttribute("aria-controls", "oviews olayers oimg");
    const top = root.parentElement && root.parentElement.querySelector(":scope > .mg-top");
    if (top) top.insertBefore(b, top.querySelector("#obsx")); else { const row = document.createElement("div"); row.className = "obs-bar oi-mrow"; row.append(b); root.prepend(row); }
    let min = false; try { min = localStorage.getItem("obsMenuMin") === "1"; } catch (e) { /* private mode */ }
    const apply = () => { root.classList.toggle("obs-min", min); b.textContent = min ? "Show menu \u25be" : "Hide menu \u25b4"; b.setAttribute("aria-expanded", String(!min)); };
    b.onclick = () => { min = !min; try { localStorage.setItem("obsMenuMin", min ? "1" : "0"); } catch (e) { /* private mode */ } apply(); };
    apply();
  }
  function ui() {
    if (!$("oimg")) return;
    $("oi-radar").setAttribute("aria-pressed", String(ST.radar && !ST.ptype)); if ($("oi-ptype")) $("oi-ptype").setAttribute("aria-pressed", String(ST.radar && ST.ptype)); $("oi-ir").setAttribute("aria-pressed", String(ST.sat === "ir")); $("oi-gc").setAttribute("aria-pressed", String(ST.sat === "gc")); $("oi-wv").setAttribute("aria-pressed", String(ST.sat === "wv"));
    $("oi-loop").hidden = !on().length; $("oi-play").innerHTML = ST.playing ? "&#10074;&#10074;" : "&#9654;"; $("oi-play").setAttribute("aria-label", ST.playing ? "Pause loop" : "Play loop");
    const sl = $("oi-slide"); sl.max = String(Math.max(0, len() - 1)); sl.value = String(Math.max(0, ST.idx)); uiTime();
  }
  function uiTime() {
    const el = $("oi-t"); if (!el) return;
    const parts = on().map((id) => { const t = (ST.shown && ST.shown[id]) || tAt(id, Math.max(0, ST.idx)); return t ? `${id === "radar" ? (ST.ptype ? "Precip type" : "Radar") : SRC[id].label} ${tf.format(new Date(t))}` : ""; }).filter(Boolean);
    const note = loadNote();
    const txt = ST.glFail || ST.msg || (parts.length ? parts.join(" \u00b7 ") + " PT" + (note ? " \u00b7 " + note : "") : (note || "loading\u2026"));
    if (el.textContent !== txt) el.textContent = txt; const sl = $("oi-slide"); if (sl && document.activeElement !== sl) sl.value = String(Math.max(0, ST.idx));
  }
  function set(o) {
    if ("radar" in o) ST.radar = !!o.radar; if ("sat" in o) ST.sat = SRC[o.sat] ? o.sat : "";
    if ("ptype" in o) ST.ptype = !!o.ptype; if (!ST.radar) ST.ptype = false;
    if (ST.ptype) ptWant();
    if (!on().length) { clearTimeout(ST.timer); prune(); ST.idx = -1; ui(); bump(); Obs.redraw(); return; }
    ST.idx = -1; ST.playing = true; ui(); bump(); Obs.redraw();
    refresh().then(() => { ST.idx = len() - 1; bump(); ui(); Obs.redraw(); tick(); });
  }
  // refresh the frame lists while a layer is on and the map is showing; reload a tile when the zoom crosses detail / wide
  setInterval(() => { if (on().length && ST.obs && ST.obs.shown && !document.hidden && !ST.hold) refresh(); }, 60e3);
  let lastTiles = "";
  setInterval(() => { if (!on().length || !ST.obs || ST.hold) return; const tl = on().map(tileFor).join() + eastOn(); if (tl !== lastTiles && !loading) { lastTiles = tl; refresh(); } }, 1000);   // 12-04: not while a refresh is in flight (it would be dropped and the tile change forgotten)

  // 11-04 (Benjamin t2269u "when I refresh ... it refreshes onto the same exact product and view"): radar / satellite choice and the
  // map's zoom / pan are kept for this tab (sessionStorage) and put back after a refresh; frames always load fresh
  const VKEY = { "-121,44,50,47": "pnw", "-122,45,60,52": "west", "-123,46,50,48.5": "salish", "-133,30,55,42": "full" };
  let rsDone = false;
  setInterval(() => { const S_ = Obs._state; if (!rsDone || !S_ || !S_.w || !S_.P) return;
    try { sessionStorage.setItem("oiState", JSON.stringify({ radar: ST.radar, ptype: !!ST.ptype, sat: ST.sat, view: S_.view, pv: VKEY[S_.P.key] || "", cx: S_.cx, cy: S_.cy, k: S_.k })); } catch (e) { /* private mode */ } }, 1000);
  function restore(n = 0) {
    const S_ = Obs._state; let o = null; try { o = JSON.parse(sessionStorage.getItem("oiState") || "null"); } catch (e) { o = null; }
    if (!o) { rsDone = true; return; }
    if (!n && o.pv && Obs.viewId() !== o.pv) Obs.setView(o.pv);
    if (!S_.w || S_.pending) { if (n < 200) setTimeout(() => restore(n + 1), 100); else rsDone = true; return; }
    if (!o.view && isFinite(o.k) && o.k > 0) { S_.cx = o.cx; S_.cy = o.cy; S_.k = o.k; S_.view = ""; }
    rsDone = true; Obs.redraw();
    if (o.radar || o.sat) set({ radar: !!o.radar, ptype: !!o.radar && !!o.ptype, sat: o.sat || "" });
  }
  Obs.hook("mount", () => setTimeout(restore, 0));
  /* 12-17 precip-type radar key: bottom-left of the map, drawn on the canvas (so downloads and Studio frames carry it too) */
  const PT_KEY = [["Rain", ["#2f9e5b", "#22c55e", "#facc15", "#f97316", "#dc2626", "#e879f9"]], ["Snow", ["#7dd3fc", "#38bdf8", "#2563eb", "#06b6d4", "#a5f3fc", "#ffffff"]], ["Mixed", ["#f9a8d4", "#ec4899", "#d946ef", "#a21caf", "#7e22ce", "#e9d5ff"]]];
  function ptKey(g, S) {
    if (!ST.radar || !ST.ptype || !S.w || !S.h) return;
    const ph = S.w < 520;
    const fs = ph ? 11 : 12.5, rh = ph ? 9 : 11, bw = ph ? 54 : 84, pad = 7, gap = ph ? 5 : 8, labW = ph ? 36 : 40;
    const W = pad * 2 + labW + bw, titleH = fs + 5, H = pad * 2 + titleH + 3 * rh + 2 * 3 + (fs - 1) + 3;
    const x0 = 8, y0 = S.h - H - 8;
    g.save(); g.setTransform(S.dpr, 0, 0, S.dpr, 0, 0);
    g.fillStyle = "rgba(14,24,37,.86)"; g.strokeStyle = "rgba(214,222,232,.28)"; g.lineWidth = 1;
    g.beginPath(); if (g.roundRect) g.roundRect(x0, y0, W, H, 6); else g.rect(x0, y0, W, H); g.fill(); g.stroke();
    g.textBaseline = "middle"; g.textAlign = "left";
    g.font = `700 ${fs}px "IBM Plex Sans", system-ui, sans-serif`; g.fillStyle = "#f1f5f9";
    g.fillText("Precip type", x0 + pad, y0 + pad + titleH / 2);
    let y = y0 + pad + titleH + 1;
    for (const [name, cols] of PT_KEY) {
      g.font = `600 ${fs - 0.5}px "IBM Plex Sans", system-ui, sans-serif`; g.fillStyle = "#e2e8f0";
      g.fillText(name, x0 + pad, y + rh / 2);
      const bx = x0 + pad + labW, cw = bw / cols.length;
      cols.forEach((c, i) => { g.fillStyle = c; g.fillRect(bx + i * cw, y, cw + 0.4, rh); });
      g.strokeStyle = "rgba(214,222,232,.35)"; g.strokeRect(bx, y, bw, rh);
      y += rh + 3;
    }
    g.font = `500 ${fs - 1.5}px "IBM Plex Sans", system-ui, sans-serif`; g.fillStyle = "#aeb9c7";
    g.fillText("light \u2192 heavy", x0 + pad + labW, y + (fs - 1) / 2 - 1);
    g.restore();
  }
  Obs.hook("over", ptKey);
  Obs.hook("under", under);
  Obs.hook("mount", mountUi);
  Obs.hook("credit", () => [...on().map((id) => SRC[id].credit + (id === "radar" && ST.ptype ? " · Precip type: NOAA/NWS MRMS precipitation type" : "")), ...(on().some((id) => SRC[id].kind === "gibs") ? [GIBS_ACK] : [])].join(" · "));

  // Studio: credit lines, the shown frame times, and a hold + seek for the MP4 export (loop frames follow the video's progress)
  // 11-04: Studio frames carry only a short GIBS line (NASA asks for acknowledgement); radar (MRMS) and water vapor (STAR) are public
  // domain, so their credit stays on the Observations page / downloads and the site credits, not on the Studio frames
  function credits() { return on().filter((id) => SRC[id].kind === "gibs").map((id) => (id === "gc" ? "Satellite: GOES-West GeoColor (CIRA/NOAA) via NASA GIBS." : "Satellite: NOAA GOES-West via NASA GIBS.")); }
  function info() { return on().map((id) => ({ id, label: id === "radar" && ST.ptype ? "Precip type radar" : PILL[id], t: (ST.shown && ST.shown[id]) || tAt(id, Math.max(0, ST.idx)) })); }
  function hold(h) { ST.hold = !!h; if (!h) tick(); }
  function seek(p) { const L = len(); if (!L) return; ST.idx = Math.max(0, Math.min(L - 1, Math.floor(p * L * 0.999))); bump(); Obs.drawNow(); uiTime(); }
  // 12-04 (loop sync check): ObsImg.state().imgs / .loaded count every image the CURRENT loop needs (all frames x layers), not only the ones requested so far.
  // A loop that grows (Studio switches the picture from the detail box to the wide one, which takes 24 frames instead of 13) used to report "all loaded"
  // before the older frames had even been requested, so a scrubber / QA step on the oldest frames saw the newest picture.
  const need = () => { const k = new Set(); for (const id of on()) for (const t of ST.frames[id] || []) for (const [tl, u] of needLayers(id, t)) if (u) k.add(id + "|" + tl + "|" + u); return k; };
  // 12-04 satellite edge guard hook: for a ground point, the visible contribution (0-1) and the ground size of one source pixel (km) of the GOES-East and GOES-West layers, with the same
  // limb fade + hand-over as the shader (fe drawn first, the west picture over it). A layer that is >~24 km per pixel and still visible is what shows as streaks / blocks.
  const footprint = (lat, lon) => {
    const D = Math.PI / 180, ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }, one = (sub) => {
      const g = Math.acos(Math.max(-1, Math.min(1, Math.cos(lat * D) * Math.cos((lon - sub) * D)))), Rs = 42164.16, R = 6371, d = Math.sqrt(R * R + Rs * Rs - 2 * R * Rs * Math.cos(g)), ct = (Rs * Math.cos(g) - R) / d;
      return { g, fade: 1 - ss(1.117, 1.274, g), km: ct > 0.02 ? 6 * d / 35786 / ct : 1e9 }; };
    const w = one(-137), e = one(-75.2), eh = ST.feOn ? ss(-110, -102, lon) : 0, we = ST.feOn ? e.fade : 0, ww = w.fade * (1 - eh);
    return { fd: { w: ww, km: w.km }, fe: { w: (1 - ww) * we, km: e.km }, cover: 1 - (1 - ww) * (1 - we) };
  };
  return { _pairTest: (R, sat, satTimes, fdT, wusT, tile, feT) => { const k = { a: ST.all[sat], f: ST.fdT, w: ST.wusT, e: ST.feT, on: ST.feOn, t: ST.starTile }; try { ST.fdT = fdT; ST.wusT = wusT; if (feT) { ST.feT = feT; ST.feOn = true; } else { ST.feT = []; ST.feOn = false; } ST.starTile = Object.assign({}, ST.starTile, { [sat]: tile }); return satTimes.map((t) => [t, matchAll(R, stepTimes(sat, t))]); } finally { ST.fdT = k.f; ST.wusT = k.w; ST.feT = k.e; ST.feOn = k.on; ST.starTile = k.t; } }, set, state: () => ({ speed: spd(), radar: ST.radar, ptype: !!ST.ptype, ptShown: !!ST.ptShown, ptImgs: [...ST.pt.values()].filter((r) => r.ok).length, sat: ST.sat, idx: ST.idx, n: len(), playing: ST.playing, frames: ST.frames, shown: ST.shown, drawn: ST.drawn || {}, feOn: !!ST.feOn, feLast: (ST.feT || []).slice(-1)[0] || null, fdLast: (ST.fdT || []).slice(-1)[0] || null, msg: ST.msg || ST.syncNote || "", wvMoved: !!ST.wvMoved, drawErr: ST.drawErr || 0, glLost: ST.glLost || 0, glFail: ST.glFail, imgs: need().size, loaded: [...need()].filter((k) => { const r = ST.img.get(k); return r && r.ok; }).length, imgsReq: ST.img.size, dbg: ST.dbg || null }),
    _imgs: () => [...ST.img.entries()].map(([k, r]) => [k, !!r.ok, !!r.bad, r.okAt || 0]), _tile: (id) => tileFor(id), _starClean: starClean, _footprint: footprint,   // test hooks (QA)
    active: () => on().length > 0, credits, info, hold, seek, refresh, ready: () => loading || Promise.resolve() };
})();
