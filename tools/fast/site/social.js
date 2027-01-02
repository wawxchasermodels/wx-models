// Social loop maker (01-01-2027, Benjamin 3:13-3:19 PM PT). Social = the Studio engine (studio.html?social=1) in #slframe, with one
// control bar (model, run, product tabs, product, view incl. Zoomable), the 9:16 / 16:9 frames in the middle, the loop settings (start / end hour,
// optional start / end points with a guided flow), one Make loop and one Save. Satellite Loops is a separate mode. Nothing here changes Studio itself.
"use strict";
(() => {
const INFRAME = window !== top && (new URLSearchParams(location.search).get("social") === "1" || !document.getElementById("slframe"));
if (!INFRAME) {
  const fr = document.getElementById("slframe"), Q = new URLSearchParams(location.search);
  const q = new URLSearchParams();
  for (const k of ["run", "model", "prod", "view", "zbase", "f", "smode"]) if (Q.has(k)) q.set(k, Q.get(k));
  q.set("studio", "1"); q.set("social", "1");
  if (Q.get("mode") === "sat") q.set("smode", "sat");
  fr.src = "studio.html?" + q.toString();
  fr.addEventListener("load", () => {
    const w = fr.contentWindow; let tries = 0;
    const t = setInterval(() => { tries++;
      try { const d = w.document;
        if (d.getElementById("smode") && d.getElementById("mp4p") && d.querySelector("#run option") && w.__slStudio) {
          clearInterval(t);
          if (!d.getElementById("slui")) { const s = d.createElement("script"); s.id = "slui"; s.src = "social.js?v=20270101bugpass1"; d.body.appendChild(s); }
          const ld = document.getElementById("slload"); if (ld) ld.hidden = true;
        }
      } catch (e) { /* not ready */ }
      if (tries > 600) clearInterval(t); }, 150);
  });
  return;
}
const w = window, d = document;
if (d.getElementById("slcss")) return;
d.body.classList.add("socialloop");
const CSS = `
body.socialloop #smodel, body.socialloop #sexit, body.socialloop #save, body.socialloop #share, body.socialloop #mgbtn, body.socialloop #pfbtn,
body.socialloop #obsbtn, body.socialloop #tidebtn, body.socialloop #rqb, body.socialloop #stat,
body.socialloop .shd button[data-a="png"], body.socialloop .shd button[data-a="mp4"], body.socialloop .shd button[data-a="obs"],
body.socialloop #mp4p [data-m="x"], body.socialloop #mp4p [data-m="min"]{display:none!important}
body.socialloop #slmaps{background:#262931;color:#f4f2ee;border:1px solid #7d828c;border-radius:6px;padding:4px 8px;text-decoration:none;white-space:nowrap}
body.socialloop #sltitle{font-weight:800}
body.socialloop #slsat.on{background:#2f8cff!important;border-color:#2f8cff!important}
body.socialloop #mp4p{position:static!important;left:auto!important;bottom:auto!important;width:auto!important;max-width:none!important;max-height:none!important;margin:10px 14px 0!important;box-shadow:none!important;background:#1d2027!important;overflow:visible!important}
body.socialloop #mp4p .mp-h{cursor:default}
body.socialloop #sladv{margin:4px 0}
body.socialloop #sladv > summary{cursor:pointer;color:#cfd3da;font-weight:700;padding:6px 0}
body.socialloop #slnote{color:#a7abb3;font-size:12.5px;margin:8px 14px 0}
body.socialloop #pinhint{display:none!important}
#slguide{margin:10px 14px 0;background:#1d2027;border:2px solid #2f8cff;border-radius:10px;padding:10px 12px;display:flex;gap:10px;align-items:center;flex-wrap:wrap}
#slguide[hidden]{display:none!important}
#slguide .g-step{font-weight:800;font-size:15px;color:#7db8ff}
#slguide .g-text{flex:1 1 260px;color:#f4f2ee}
#slguide button{background:#262931;color:#f4f2ee;border:1px solid #7d828c;border-radius:6px;padding:6px 14px;font:inherit;font-weight:700;cursor:pointer;min-height:40px;touch-action:manipulation}
#slguide button.pri{background:#2f8cff;border-color:#2f8cff}
#slguide button:disabled{opacity:.45}
body.socialloop .sfr.slpin canvas{outline:4px solid #2f8cff;outline-offset:2px}
body.socialloop .sfr{position:relative}
.sllab{position:absolute;z-index:8;transform:translate(-50%,-100%);background:rgba(17,19,22,.88);color:#fff;font:800 12px Montserrat,system-ui,sans-serif;padding:2px 8px;border-radius:10px;white-space:nowrap;pointer-events:none;border:2px solid #fff}
.sllab.b{border-color:#ff8a8a}.sllab.a{border-color:#7ee2a0}
.slmark{position:absolute;z-index:8;width:26px;height:26px;margin:-13px 0 0 -13px;border-radius:50%;border:3px solid #fff;color:#fff;font:800 14px/20px Montserrat,system-ui,sans-serif;text-align:center;box-shadow:0 0 0 2px #0008;pointer-events:none;box-sizing:border-box}
.slmark.a{background:#16a34a}.slmark.b{background:#dc2626}
.slcatch{z-index:6!important}
#slact{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:10px 14px;padding:10px 12px;background:#1d2027;border:1px solid #4a4f5a;border-radius:10px}
#slact button,#slact a{background:#262931;color:#f4f2ee;border:1px solid #7d828c;border-radius:8px;padding:8px 18px;font:inherit;font-weight:800;font-size:15px;text-decoration:none;cursor:pointer;min-height:44px;display:inline-flex;align-items:center;touch-action:manipulation;box-sizing:border-box}
#slact button.pri{background:#2f8cff;border-color:#2f8cff}
#slact button:disabled,#slact a[aria-disabled="true"]{opacity:.45;pointer-events:none}
#slact .st{color:#cfd3da;font-weight:600;flex:1 1 200px}
#slact progress{width:140px;accent-color:#2f8cff}
#slact [hidden], #slguide [hidden]{display:none!important}
body.socialloop #mp4p .mp-row:has(> #mpgo){display:none!important}
body.socialloop #mpout .mp-row{display:none!important}
@media (max-width:820px),(pointer:coarse){
 body.socialloop #bar select, body.socialloop #bar button, body.socialloop #bar a, body.socialloop #mp4p select, body.socialloop #mp4p button, body.socialloop #tabs button, body.socialloop .shd button{min-height:44px;font-size:16px;box-sizing:border-box}
 body.socialloop #bar{gap:8px;padding:8px;padding-top:calc(8px + env(safe-area-inset-top))}
 body.socialloop #bar label{min-height:44px}
 body.socialloop #mp4p input[type=range], body.socialloop #bar input[type=range], body.socialloop .shd input[type=range]{min-height:44px}
 body.socialloop select, body.socialloop input, body.socialloop textarea{font-size:16px!important}
 body.socialloop #slguide button{min-height:44px;font-size:16px}
}
@media (max-width:820px){
 body.socialloop #bar{position:sticky;top:0;bottom:auto;z-index:16}
 body.socialloop #slact button, body.socialloop #slact a{flex:1 1 30%;justify-content:center}
 body.socialloop #slact .st{flex-basis:100%;order:5;font-size:13px}
 body.socialloop #studio{display:flex;flex-direction:column}
 body.socialloop #fv{order:1} body.socialloop #fh{order:2}
}
@media (max-width:820px){
 body.socialloop #bar > label:has(> #slmodel), body.socialloop #bar > label:has(> #run){flex:1 1 42%;display:flex}
 body.socialloop #slmodel, body.socialloop #run{flex:1 1 auto;min-width:0;max-width:100%!important;width:auto!important}
 body.socialloop #bar > label:has(> #prod), body.socialloop #bar > label:has(> #view){flex:1 1 100%;display:flex}
 body.socialloop #prod, body.socialloop #view{flex:1 1 auto;min-width:0;max-width:100%!important;width:auto!important}
 body.socialloop #tabs{flex:1 1 100%;overflow-x:auto;flex-wrap:nowrap!important;max-width:100%}
 body.socialloop #slnote{display:none}
 body.socialloop #bar > [hidden]{display:none!important}
 body.socialloop #bar > label:has(> #run){flex:1 1 42%;display:flex}
}
/* Takeover 01-01-2027: no max-height clamp on the frame canvases. The old clamp (100vh - 520px) squashed the 9:16 preview on
   desktop, made it 0 px tall on landscape phones, and left the Zoomable frame iframes (scaled from the frame width) hanging over
   the loop settings. Studio sizes both frames itself, keeping 9:16 and 16:9. */
/* Desktop: the page itself scrolls, and #studio grows with the full-size frames so the loop settings sit below them. */
@media (min-width:821px) and (min-height:501px){
 html:has(body.socialloop), body.socialloop{height:auto!important;max-height:none!important;overflow:auto!important;display:block!important}
 body.socialloop #studio{height:auto!important;flex:none!important;overflow:visible!important;min-height:0!important}
}
/* Desktop: shrink both frames by the same factor, keeping 9:16 and 16:9, so the frames, loop settings and Make loop fit on one
   screen. Zoom is the frame's own control, so the loop output is unchanged. */
@media (min-width:821px) and (min-height:501px){
 body.socialloop #studio canvas#cv{height:min(var(--slvh, 734px), calc(100vh - 480px))!important;width:calc(min(var(--slvh, 734px), calc(100vh - 480px)) * 0.5625)!important}
 body.socialloop #studio canvas#ch{height:min(var(--slhh, 642px), calc((100vh - 480px) * 0.875))!important;width:calc(min(var(--slhh, 642px), calc((100vh - 480px) * 0.875)) * 1.77778)!important}
}
@media (min-width:821px){
 body.socialloop #studio{padding-bottom:0}
 body.socialloop #studio .shint{display:none}
}
@media (max-height:500px){
 html:has(body.socialloop), body.socialloop{height:auto!important;max-height:none!important;overflow:auto!important;display:block!important}
 body.socialloop #studio{display:block!important;overflow:visible!important;min-height:0!important}
}
body.socialloop.sinline #bar{position:static!important;width:auto!important;max-width:none!important;background:#1d2027!important;border-bottom:1px solid #2c3039!important;flex-wrap:wrap!important;pointer-events:auto!important}
body.socialloop.sinline #bar > #slmaps, body.socialloop.sinline #bar > #sltitle, body.socialloop.sinline #bar > #slsat{display:inline-flex!important;align-items:center}
body.socialloop.sinline #mgp{padding-left:12px!important}
@media (max-width:820px),(pointer:coarse) and (max-height:500px){
 body.socialloop #slact{position:fixed;left:0;right:0;bottom:calc(54px + env(safe-area-inset-bottom));z-index:15;margin:0;border-radius:0;border-left:0;border-right:0;padding:8px 10px;box-shadow:0 -4px 14px rgba(0,0,0,.45)}
 body.socialloop.satmode #slact{bottom:0;padding-bottom:calc(8px + env(safe-area-inset-bottom))}
 body.socialloop{padding-bottom:calc(130px + env(safe-area-inset-bottom))!important}
 body.socialloop #dock button{min-height:44px;min-width:44px;font-size:16px}
 body.socialloop #dock #step{height:44px}
 body.socialloop #sladv summary{min-height:44px;display:flex;align-items:center;font-size:16px}
 body.socialloop #mp4p input[type=checkbox], body.socialloop #mgp input[type=checkbox], body.socialloop #bar input[type=checkbox]{width:24px;height:24px}
 body.socialloop #mp4p label:has(> input[type=checkbox]), body.socialloop #mgp label:has(> input[type=checkbox]){min-height:44px;display:inline-flex;align-items:center;gap:6px}
}
body.socialloop.satmode #mgp{display:block!important}
/* Social scrolls as a page: show every Satellite control instead of clipping the panel to Studio's fixed band. */
@media (min-width:821px) and (min-height:501px){
 body.socialloop.satmode #mgp{height:auto!important;max-height:none!important;overflow:visible!important}
 body.socialloop.satmode #studio{margin-top:0!important}
}
/* Takeover 01-01-2027 phone fixes */
body.socialloop .tide-tip[hidden], body.socialloop .mg-tip[hidden], body.socialloop #bar label[hidden], body.socialloop #bar [hidden]:not(option){display:none!important}
@media (max-width:820px),(pointer:coarse){
 body.socialloop #sprev, body.socialloop #snext{min-width:44px!important;min-height:44px!important;width:44px;height:44px;font-size:22px;padding:0}
 body.socialloop #hscrub{min-height:44px!important;height:44px}
 body.socialloop .sr{align-items:center}
 body.socialloop input[type=checkbox]{width:28px!important;height:28px!important;min-width:28px;min-height:28px}
 body.socialloop label:has(> input[type=checkbox]){min-height:44px;min-width:44px;display:inline-flex!important;align-items:center;gap:8px}
 body.socialloop #mp4p input[type=text], body.socialloop #mp4p input:not([type]), body.socialloop #mgp input[type=text]{min-height:44px;box-sizing:border-box}
 body.socialloop #mp4p button, body.socialloop #mgp button, body.socialloop #mgp select{min-height:44px;box-sizing:border-box}
 body.socialloop #sladv > summary{min-height:44px;display:flex;align-items:center}
 body.socialloop #tabs{flex-wrap:wrap!important;overflow-x:visible!important}
 body.socialloop #tabs button{flex:0 0 auto}
}
/* Takeover 01-01-2027 landscape phones: the fixed Make loop bar sat over the middle of the 9:16 preview. In landscape the
   action bar stays in the page flow above the frames, and the controls share rows so the bar is shorter. */
@media (max-height:500px) and (orientation:landscape){
 body.socialloop #slact{position:static!important;margin:8px 10px!important;border-radius:10px!important;border:1px solid #4a4f5a!important;box-shadow:none!important;padding:8px 10px!important}
 body.socialloop{padding-bottom:calc(16px + env(safe-area-inset-bottom))!important}
 body.socialloop #bar > label:has(> #prod), body.socialloop #bar > label:has(> #view){flex:1 1 40%!important}
 body.socialloop #tabs{flex:1 1 auto!important}
 body.socialloop #slsat{margin-left:auto}
}


/* Takeover 01-01-2027: Studio hides every bar item in Satellite mode except #smodel, which left phones with no way back.
   Keep Maps, the title and Back to model loops visible in Satellite mode on every screen. */
body.socialloop.satmode #bar > #slmaps, body.socialloop.satmode #bar > #sltitle, body.socialloop.satmode #bar > #slsat{display:inline-flex!important;align-items:center;min-height:44px}

`;
const st = d.createElement("style"); st.id = "slcss"; st.textContent = CSS; d.head.appendChild(st);
const $ = (id) => d.getElementById(id);
const bar = $("bar");
const maps = d.createElement("a"); maps.id = "slmaps"; maps.href = "./"; maps.target = "_top"; maps.textContent = "\u2190 Maps";
const title = d.createElement("b"); title.id = "sltitle"; title.textContent = "Social";
bar.prepend(title); bar.prepend(maps);

// Model menu built from the same Runs list as the main map; choosing a model picks its latest run.
const runSel = $("run");
const mlab = d.createElement("label"); mlab.id = "slmodellab"; mlab.innerHTML = 'Model <select id="slmodel" aria-label="Model"></select>';
(runSel.closest("label") || runSel).before(mlab);
const modelSel = $("slmodel");
const runLab = runSel.closest("label"); if (runLab && runLab.firstChild && runLab.firstChild.nodeType === 3) runLab.firstChild.textContent = "Run ";
const modelOf = (v) => String(v).split("/")[0];
function syncModels() {
  const opts = [...runSel.options]; if (!opts.length) return;
  const seen = new Map();
  for (const o of opts) { const m = modelOf(o.value); if (!seen.has(m)) seen.set(m, o.textContent.replace(/\s+\d\dZ\b.*$/, "")); }
  const cur = modelOf(runSel.value);
  const html = [...seen].map(([m, t]) => `<option value="${m}">${t}</option>`).join("");
  if (modelSel.dataset.html !== html) { modelSel.innerHTML = html; modelSel.dataset.html = html; }
  if (modelSel.value !== cur) modelSel.value = cur;
  for (const o of opts) o.hidden = modelOf(o.value) !== cur;
}
modelSel.onchange = () => { const m = modelSel.value; const first = [...runSel.options].find((o) => modelOf(o.value) === m);
  if (first) { runSel.value = first.value; runSel.dispatchEvent(new Event("change", { bubbles: true })); } setTimeout(syncModels, 80); };
runSel.addEventListener("change", () => setTimeout(syncModels, 80));
new MutationObserver(() => syncModels()).observe(runSel, { childList: true });

// Satellite Loops: a separate mode
const sat = d.createElement("button"); sat.type = "button"; sat.id = "slsat"; sat.textContent = "Satellite Loops";
sat.title = "Make GOES-West satellite loops (a separate mode)";
sat.onclick = () => { const s = $("smode"); if (!s) return; s.value = d.body.classList.contains("satmode") ? "map" : "sat"; s.dispatchEvent(new Event("change", { bubbles: true })); setTimeout(refresh, 400); };
bar.appendChild(sat);

const mp = $("mp4p"), studio = $("studio");
bar.after(studio);   // preview frames right under the one control bar
const mgp = $("mgp");
const mgpNext = mgp ? mgp.nextSibling : null;
function placeSatPanel() { if (!mgp) return;
  if (d.body.classList.contains("satmode")) { if (mgp.previousElementSibling !== bar) bar.after(mgp); }
  else if (mgp.previousElementSibling === bar) mgp.parentNode.insertBefore(mgp, mgpNext);
}

studio.after(mp);
const note = d.createElement("div"); note.id = "slnote";
note.textContent = "The 9:16 and 16:9 frames above are exactly what the loop will show.";
studio.after(note);

const guide = d.createElement("div"); guide.id = "slguide"; guide.hidden = true;
guide.innerHTML = '<span class="g-step" id="slgstep"></span><span class="g-text" id="slgtext"></span><button type="button" class="pri" id="slgnext">Next</button><button type="button" id="slgredo">Redo</button><button type="button" id="slgcancel">Cancel</button>';
mp.after(guide);

const act = d.createElement("div"); act.id = "slact";
act.innerHTML = '<button type="button" class="pri" id="slmake">Make loop</button><button type="button" id="slstop" hidden>Stop</button><progress id="slprog" max="1" value="0" hidden></progress><a id="slsave" aria-disabled="true">Save</a><button type="button" id="slshare" hidden>Share / Save to Photos</button><span class="st" id="slst"></span>';
guide.after(act);   // below the loop settings on portrait and desktop; landscape phones move it above the frames
// Landscape phones: keep Make loop / Save in the page flow just above the frames, so the button is near the top and never covers the preview.
const LAND = matchMedia("(max-height:500px) and (orientation:landscape)");
function placeActLandscape() {
  const studio = $("studio"); if (!studio) return;
  if (LAND.matches) { if (act.nextElementSibling !== studio) studio.before(act); }
  else if (act.previousElementSibling !== guide) guide.after(act);
}
LAND.addEventListener("change", placeActLandscape);
placeActLandscape();


function openPanel() { if (!mp.hidden) return; const b = d.querySelector('.shd button[data-a="mp4"]'); if (b) b.click(); }
function fold() {
  if ($("sladv")) return;
  const rows = [...mp.children].filter((e) => e.classList && e.classList.contains("mp-row"));
  const keep = (r) => r.querySelector("#mpa,#mpb,#mpmode,#mpk") || r.id === "mppan";
  const adv = rows.filter((r) => !keep(r));
  const others = [...mp.children].filter((e) => e.tagName === "DETAILS");
  if (!adv.length) return;
  const det = d.createElement("details"); det.id = "sladv"; det.innerHTML = "<summary>More loop options (presets, speed, zoom, crossfade, branding)</summary>";
  adv[0].before(det); for (const r of adv) det.appendChild(r); for (const o of others) det.appendChild(o);
}

// ---- guided start / end points
const SL = w.__slStudio, hint = $("pinhint");
const G = { on: false, step: "a", before: null, key: null };
const pinsNow = () => { try { return SL.pins() || {}; } catch (e) { return {}; } };
function writePins(p) { try { localStorage.setItem(G.key || SL.pinKey(), JSON.stringify(p)); } catch (e) {} }
const esc = () => w.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
function clearLabs() { d.querySelectorAll(".sllab,.slmark").forEach((e) => e.remove()); }
function placeLabs() {
  clearLabs();
  const p = pinsNow(); if (!p.a && !p.b) return;
  if (!SL.show()) return;
  for (const k of ["v", "h"]) {
    const cv = $(k === "v" ? "cv" : "ch"); if (!cv) continue; const box = cv.parentNode, cr = cv.getBoundingClientRect(); if (!cr.width || !cr.height) continue;
    const br = box.getBoundingClientRect();
    for (const n of ["a", "b"]) { if (!p[n]) continue; let xy; try { xy = SL.pinXY(k, p[n]); } catch (e) { continue; }
      const W = cv.width || 1, H = cv.height || 1;
      const x = cr.left - br.left + xy[0] * cr.width / W, y = cr.top - br.top + xy[1] * cr.height / H - (k === "v" ? 16 : 14);
      if (xy[0] < 0 || xy[1] < 0 || xy[0] > W || xy[1] > H) continue;
      const zoom = !!d.querySelector("body > iframe.zoomfr");
      const px = cr.left + xy[0] * cr.width / W, py = cr.top + xy[1] * cr.height / H;
      const l = d.createElement("div"); l.className = "sllab " + n; l.textContent = n === "a" ? "Start" : "End";
      if (zoom) {
        // Fixed markers sit above the Zoomable iframe; hide any that fall outside their own frame or under the fixed Make loop / dock bars.
        if (px < cr.left - 1 || px > cr.right + 1 || py < cr.top - 1 || py > cr.bottom + 1) continue;
        let coverTop = innerHeight;
        for (const id of ["slact", "dock"]) { const e = $(id); if (!e) continue; const cs = getComputedStyle(e); if (cs.position !== "fixed" || cs.display === "none") continue; const q = e.getBoundingClientRect(); if (q.height > 0) coverTop = Math.min(coverTop, q.top); }
        if (py + 14 > coverTop || py - 40 < 0) continue;
        l.style.position = "fixed"; l.style.left = px + "px"; l.style.top = (py - (k === "v" ? 18 : 16)) + "px"; d.body.appendChild(l);
        const m = d.createElement("div"); m.className = "slmark " + n; m.textContent = n.toUpperCase(); m.style.position = "fixed"; m.style.left = px + "px"; m.style.top = py + "px"; d.body.appendChild(m); }
      else { l.style.left = x + "px"; l.style.top = y + "px"; box.appendChild(l); } }
  }
}
function frameShape() { const k = $("mpk") ? $("mpk").value : "v"; return k === "h" ? "16:9" : "9:16"; }
function drawGuide() {
  if (!G.on) return;
  const p = pinsNow(), shape = frameShape();
  $("slgstep").textContent = G.step === "a" ? "Step 1 of 2" : "Step 2 of 2";
  $("slgtext").textContent = G.step === "a"
    ? `Tap the ${shape} frame (outlined in blue) where the loop should start.`
    : `Start is set. Now tap the ${shape} frame where the loop should end. You can drag either point to adjust it.`;
  $("slgnext").textContent = G.step === "a" ? "Next" : "Done";
  $("slgnext").disabled = G.step === "a" ? !p.a : !(p.a && p.b);
  const want = $("mpk") && $("mpk").value === "h" ? "fh" : "fv";
  for (const f of d.querySelectorAll(".sfr")) f.classList.toggle("slpin", f.id === want);
  placeLabs();
}
function guideStart() {
  G.on = true; G.key = SL.pinKey(); G.before = JSON.stringify(pinsNow());
  G.step = /END/.test(hint.textContent) ? "b" : "a";
  guide.hidden = false; drawGuide();
  guide.scrollIntoView({ block: "nearest" });
}
function guideEnd() { G.on = false; guide.hidden = true; for (const f of d.querySelectorAll(".sfr.slpin")) f.classList.remove("slpin"); }
new MutationObserver(() => {
  const showing = !hint.hidden;
  if (showing && !G.on) guideStart();
  else if (!showing && G.on) { guideEnd(); placeLabs(); }
  else if (showing) { G.step = /END/.test(hint.textContent) ? "b" : "a"; drawGuide(); }
}).observe(hint, { attributes: true, childList: true, characterData: true, subtree: true });
function clickPinBtn(m) { const b = mp.querySelector(`button[data-m="${m}"]`); if (!b) return; const was = mp.hidden; mp.hidden = false; b.click(); if (was) mp.hidden = true; }
$("slgnext").onclick = () => {
  if (G.step === "a") { clickPinBtn("b"); G.step = "b"; setTimeout(drawGuide, 80); }
  else { esc(); guideEnd(); mp.hidden = false; setTimeout(placeLabs, 150); }
};
$("slgredo").onclick = () => {
  const p = pinsNow();
  // Step 2 with no end point yet: Redo goes back to the start point. Otherwise Redo clears the point for the current step.
  if (G.step === "b" && !p.b) { delete p.a; writePins(p); clickPinBtn("a"); G.step = "a"; }
  else if (G.step === "b") { delete p.b; writePins(p); clickPinBtn("b"); }
  else { delete p.a; writePins(p); clickPinBtn("a"); }
  setTimeout(() => { w.dispatchEvent(new Event("resize")); drawGuide(); }, 150);
};
$("slgcancel").onclick = () => {
  if (G.before != null) { try { localStorage.setItem(G.key || SL.pinKey(), G.before); } catch (e) {} }
  esc(); guideEnd(); mp.hidden = false;
  setTimeout(() => { w.dispatchEvent(new Event("resize")); placeLabs(); }, 150);
};
// a tap on a frame places the point; refresh the guide after it
d.addEventListener("pointerup", () => { if (G.on) setTimeout(drawGuide, 120); else setTimeout(placeLabs, 200); }, true);

// ---- one Make loop, one Save
$("slmake").onclick = () => { openPanel(); $("mpgo").click(); setTimeout(refresh, 200); if (innerWidth <= 820) setTimeout(() => act.scrollIntoView({ block: "end" }), 300); };
$("slstop").onclick = () => $("mpstop").click();
$("slshare").onclick = () => $("mpshare").click();


// Zoomable frames are map iframes on top of the frame canvas, so a tap there never reached Studio's pin handler. During pin
// placement a transparent catcher over each frame passes the tap to Studio.
function syncCatchers() {
  const on = G.on && !!SL.mode();
  for (const k of ["v", "h"]) {
    const cv = $(k === "v" ? "cv" : "ch"); if (!cv) continue; const box = cv.parentNode;
    let c = d.querySelector(`.slcatch[data-k="${k}"]`);
    // Studio's Zoomable frame iframes sit directly under <body>, laid over the frame canvas
    const zf = [...d.querySelectorAll("body > iframe.zoomfr")].filter((i) => i.getBoundingClientRect().width > 0);
    const cr = cv.getBoundingClientRect();
    const ifr = [...box.querySelectorAll("iframe")].find((i) => i.getBoundingClientRect().width > 0) || zf.find((i) => { const r = i.getBoundingClientRect(); const cx = r.left + r.width / 2, cy = r.top + r.height / 2; return cx >= cr.left && cx <= cr.right && cy >= cr.top && cy <= cr.bottom; });
    if (!on || !ifr) { d.querySelectorAll(`.slcatch[data-k="${k}"]`).forEach((e) => e.remove()); continue; }
    if (!c) { c = d.createElement("div"); c.className = "slcatch"; c.style.cssText = "position:absolute;z-index:6;cursor:crosshair;touch-action:none"; (ifr.parentNode === box ? box : d.body).appendChild(c);
      c.dataset.k = k;
      c.addEventListener("pointerdown", (e) => { e.preventDefault(); });
      c.addEventListener("click", (e) => { e.preventDefault(); SL.place(c.dataset.k, e.clientX, e.clientY); setTimeout(drawGuide, 150); });
    }
    c.dataset.k = k;
    const br = box.getBoundingClientRect(), ir = ifr.getBoundingClientRect();
    if (ifr.parentNode !== box) { c.style.position = "fixed"; c.style.left = ir.left + "px"; c.style.top = ir.top + "px"; }
    else { c.style.position = "absolute"; c.style.left = (ir.left - br.left) + "px"; c.style.top = (ir.top - br.top) + "px"; } c.style.width = ir.width + "px"; c.style.height = ir.height + "px";
  }
}
setInterval(syncCatchers, 400);

let lastLabels = "";
function refresh() {
  const satOn = d.body.classList.contains("satmode");
  sat.classList.toggle("on", satOn); sat.textContent = satOn ? "\u2190 Back to model loops" : "Satellite Loops";
  title.textContent = satOn ? "Social \u00b7 Satellite Loops" : "Social";
  if (!G.on && hint.hidden) openPanel();
  fold(); placeSatPanel();
  const s = $("mpst"), prog = $("mpprog");
  $("slst").textContent = s ? s.textContent : "";
  $("slprog").hidden = !prog || prog.hidden; if (prog) $("slprog").value = prog.value;
  const busy = $("mpgo") && $("mpgo").disabled;
  $("slmake").disabled = !!busy; $("slstop").hidden = !busy;
  const out = $("mpout"), dl = $("mpdl");
  const ready = out && !out.hidden && dl && dl.getAttribute("href");
  $("slsave").setAttribute("aria-disabled", ready ? "false" : "true");
  $("slsave").textContent = ready ? "Save loop" : "Save";
  if (ready) { $("slsave").href = dl.href; $("slsave").download = dl.download || "loop.mp4"; }
  const sh = $("mpshare");
  $("slshare").hidden = !(ready && sh && !sh.hidden);
  if (!G.on) { const p = pinsNow(); const zr = d.querySelector("body > iframe.zoomfr"); const zb = zr ? zr.getBoundingClientRect() : null;
    const key = JSON.stringify(p) + SL.show() + innerWidth + "x" + innerHeight + (($("view") || {}).value) + (zb ? " z" + Math.round(zb.left) + "," + Math.round(zb.top) + "," + Math.round(zb.width) : "") + "," + Math.round(scrollY);
    if (key !== lastLabels) { lastLabels = key; placeLabs(); } }
  const pb = [...mp.querySelectorAll('#mppan button')];
  for (const b of pb) { const m = b.dataset.m; const t = m === "a" ? "Set start point" : m === "b" ? "Set end point" : m === "c" ? "Clear points" : null; if (t && b.textContent !== t) b.textContent = t; }
  syncModels();
}
setInterval(refresh, 500);
w.addEventListener("resize", () => setTimeout(placeLabs, 200));
const hd = mp.querySelector(".mp-h b"); if (hd) hd.textContent = "Loop settings";
const hh = mp.querySelector(".mp-hint"); if (hh) hh.textContent = "Pick the start and end hour. Choose Track storm to move the camera from a start point to an end point.";
if (matchMedia("(pointer:coarse)").matches) { for (const e of d.querySelectorAll(".shint")) if (/arrow keys/i.test(e.textContent)) e.textContent = "Drag a frame to line the map up, and use its zoom slider. Framing is saved per frame and view."; }
refresh();
d.title = "WX Models \u00b7 Social";
w.__socialLoopReady = true;
})();
