// Product changes keep the chosen view (11-28-26, t3432u). A different model opens on that model's default view (11-29-26, t3457u). Run: node tools/fast/test_view_persist.js
"use strict";
const fs = require("fs"), vm = require("vm"), path = require("path"), assert = require("assert");
const dir = path.join(__dirname, "site");
const src = fs.readFileSync(path.join(dir, "viewer.js"), "utf8");
const fn = (name) => { const i = src.indexOf(`function ${name}(`); assert(i >= 0, name + " missing"); let d = 0, j = src.indexOf("{", i);
  for (let k = j; k < src.length; k++) { if (src[k] === "{") d++; else if (src[k] === "}" && --d === 0) return src.slice(i, k + 1); } throw new Error("unbalanced " + name); };
const constBlock = (name) => {
  const i = src.indexOf(`const ${name} =`); assert(i >= 0, name + " missing");
  const end = src.indexOf(";", i); assert(end > i, name + " no end");
  return src.slice(i, end + 1);
};
const ctx = {}; vm.createContext(ctx);
vm.runInContext(constBlock("VIEW_ALTS") + "\n" + constBlock("VIEW_SAFE") + "\n" + fn("viewAllowed") + "\n" + fn("pickPersistentView") + "\n" + fn("defaultViewFor"), ctx);
const pick = (want, V, wavy, cur) => ctx.pickPersistentView(want, V, wavy, cur);
const home = (V, wavy) => ctx.defaultViewFor(V, wavy);
const Vh = { puget: {label:"Puget Sound"}, wa:{label:"Washington"}, wwa:{label:"Western Washington"}, ewa:{label:"Eastern Washington"},
  passes:{label:"Cascade Passes"}, newa:{label:"NE WA mountains"}, lm:{label:"Lower Mainland"}, pnwhr:{label:"Pacific NW (high-res)"} };
const Vg = { puget: {label:"Puget Sound"}, wa:{label:"Washington"}, wwa:{label:"Western Washington"}, ewa:{label:"Eastern Washington"},
  passes:{label:"Cascade Passes"}, newa:{label:"NE WA mountains"}, lm:{label:"Lower Mainland"}, bc:{label:"Southern BC"},
  pnwt:{label:"Pacific NW tight"}, pnw:{label:"Pacific Northwest"}, na:{label:"North America"},
  wc:{label:"West Coast", waveOnly:true} };
const Vs = { nepac:{label:"NE Pacific"}, npac:{label:"North Pacific"}, wc:{label:"West Coast"}, pnw:{label:"Pacific Northwest"} };

// stay when the same view exists
assert.strictEqual(pick("ewa", Vh, false, "ewa"), "ewa");
assert.strictEqual(pick("ewa", Vg, false, "ewa"), "ewa");
assert.strictEqual(pick("wa", Vh, false, "wa"), "wa");
assert.strictEqual(pick("wc", Vg, true, "wc"), "wc");   // wave product: West Coast stays
assert.strictEqual(pick("wc", Vs, false, "wc"), "wc");  // sla has wc as a regular view

// model switch: nearest equivalent, not wa / first key
assert.strictEqual(pick("pnwhr", Vg, false, "pnwhr"), "pnwt");  // HRRR high-res -> GFS tight
assert.strictEqual(pick("pnwt", Vh, false, "pnwt"), "pnwhr");   // GFS tight -> HRRR high-res
assert.strictEqual(pick("pnw", Vh, false, "pnw"), "pnwhr");
assert.strictEqual(pick("na", Vh, false, "na"), "pnwhr");       // NA -> widest high-res, not wa
assert.strictEqual(pick("bc", Vh, false, "bc"), "lm");
assert.strictEqual(pick("wawide", Vg, false, "wawide"), "wa");
assert.strictEqual(pick("wawide", Vh, false, "wawide"), "wa");
assert.strictEqual(pick("coast", Vg, false, "coast"), "wwa");
assert.strictEqual(pick("coast", Vh, false, "coast"), "wwa");

// sea height (sla) has only ocean cameras: WA-state views map to PNW, not the first key (nepac)
assert.strictEqual(pick("ewa", Vs, false, "ewa"), "pnw");
assert.strictEqual(pick("wa", Vs, false, "wa"), "pnw");
assert.strictEqual(pick("pnwhr", Vs, false, "pnwhr"), "pnw");
assert.strictEqual(pick("na", Vs, false, "na"), "npac");
assert.strictEqual(pick("pnw", Vs, false, "pnw"), "pnw");

// product switch: wave-only West Coast falls back to PNW, and wantView restores it
assert.strictEqual(pick("wc", Vg, false, "wc"), "pnw");         // leave Waves
assert.strictEqual(pick("wc", Vg, true, "pnw"), "wc");          // return to Waves: restore wc

// model switch: new model opens on its default view, not the previous camera
assert.strictEqual(home(Vh, false), "wa");          // HRRR-like list: Washington
assert.strictEqual(home(Vg, false), "wa");          // GFS-like list: Washington
assert.strictEqual(home(Vs, false), "pnw");         // sea-height: first standard view it actually has
assert.strictEqual(home(Vg, true), "wa");           // waves still prefer wa when it exists
assert.strictEqual(home({ nepac:{label:"NE Pacific"}, npac:{label:"North Pacific"} }, false), "nepac");
const Vna = { na:{label:"North America"}, pnw:{label:"Pacific Northwest"}, wc:{label:"West Coast", waveOnly:true}, pnwt:{label:"Pacific NW tight"} };
assert.strictEqual(home(Vna, false), "pnw");        // RRFS NA-like: PNW, not tight
assert.notStrictEqual(home(Vh, false), "ewa");      // must not keep a leftover regional camera
assert.notStrictEqual(home(Vg, false), "coast");

// last resort is a stable regional default, not Object.keys()[0]
const odd = { zzz:{label:"Z"}, aaa:{label:"A"} };
assert.strictEqual(pick("wa", odd, false, "wa"), "zzz"); // no family; first remaining after the known order (zzz then aaa? keys zzz, aaa)
// Object.keys insertion order: zzz, aaa. Known order doesn't include them, VIEW_SAFE miss, then Object.keys. So zzz.
assert.strictEqual(pick("missing", odd, false, "missing"), "zzz");

// wiring: setLists and alignRrfs use the helper; product change rebuilds lists; user pick is remembered
const sl = fn("setLists");
assert(sl.includes("pickPersistentView(S.wantView || S.view, V, wavy, S.view)"), "setLists uses pickPersistentView");
assert(!/S\.view = V\.wa \? "wa" : Object\.keys\(V\)\[0\]/.test(sl), "setLists no longer jumps to wa or keys[0]");
const al = fn("alignRrfsViewToRun");
assert(al.includes("pickPersistentView"), "alignRrfs uses pickPersistentView");
assert(!al.includes("native.wa || Object.keys"), "alignRrfs no longer prefers wa / first key");
assert(src.includes('S.prod = e.target.value; S.lastTab[S.tab || tabOf(S.prod)] = S.prod; setLists(); draw();'), "product change refills views");
assert(src.includes("S.view = e.target.value; S.wantView = S.view;"), "view pick is remembered");
assert(src.includes("wantView: Q.get(\"view\") || \"wa\""), "wantView starts from the URL / default");
const runCh = src.slice(src.indexOf('$("run").onchange'), src.indexOf('$("run").onchange') + 1800);
assert(runCh.includes("defaultViewFor(VIEWS()"), "model change uses defaultViewFor on the new model's own views");
assert(runCh.includes('prevModel !== S.run.split("/")[0]'), "model change is distinct from a same-model run change");
assert(runCh.includes("S.wantView = S.view"), "model change clears the previous wantView");
assert(runCh.includes("resetZoom()"), "model change resets zoom to the new default camera");
assert(src.includes("function defaultViewFor("), "defaultViewFor exists");
for (const h of ["index.html", "studio.html"]) {
  const t = fs.readFileSync(path.join(dir, h), "utf8");
  assert(/viewer\.js\?v=2026\d{4}\w+/.test(t), h + " token");
}
console.log("test_view_persist: OK");
