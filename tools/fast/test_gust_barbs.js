// Wind barbs on the model gust maps (11-26-26, t3417u): static + geometry checks on viewer.js. Run: node tools/fast/test_gust_barbs.js
const fs = require("fs"), vm = require("vm"), path = require("path"), assert = require("assert");
const src = fs.readFileSync(path.join(__dirname, "site/viewer.js"), "utf8");
const fn = (name) => { const i = src.indexOf(`function ${name}(`); assert(i >= 0, name + " missing"); let d = 0, j = src.indexOf("{", i);
  for (let k = j; k < src.length; k++) { if (src[k] === "{") d++; else if (src[k] === "}" && --d === 0) return src.slice(i, k + 1); } throw new Error("unbalanced " + name); };
// 1. the same standard barb routine the site's wind maps use: counts of flags / barbs / half barbs, calm circle, shaft toward the source
const calls = []; const ctx = { beginPath() { calls.push("b"); }, moveTo() { calls.push("m"); }, lineTo() { calls.push("l"); }, closePath() { calls.push("c"); },
  arc() { calls.push("arc"); }, stroke() { calls.push("s"); }, fill() { calls.push("f"); } };
const sb = { Math }; vm.createContext(sb); vm.runInContext(fn("barb"), sb);
const run = (kt) => { calls.length = 0; sb.barb(ctx, 100, 100, 0, -1, kt, 25); return calls.join(""); };
assert(run(2).includes("arc"), "calm = open circle");
const lines = (kt) => (run(kt).match(/l/g) || []).length;
assert.strictEqual(lines(10), 2, "10 kt: shaft + 1 barb");
assert.strictEqual(lines(5), 2, "5 kt: shaft + half barb");
assert.strictEqual(lines(15), 3, "15 kt: shaft + barb + half");
assert.strictEqual(lines(50), 3, "50 kt: shaft + 2 flag edges");
assert.strictEqual(lines(65), 5, "65 kt: shaft + flag(2) + barb + half");
// 2. gust-map wiring
assert(/const GUST_BARB_PIDS = \/\^\(gust\(6\|10\|12\|24\|max\)\)\$\//.test(src), "barbs on the valid-hour and window gust products only");
const ok = fn("gustBarbsOK"); assert(ok.includes('"u10"') && ok.includes('"v10"') && ok.includes("isMemRun"), "needs the run's own u10 / v10; no member runs");
assert(!/egust90/.test(src.slice(src.indexOf("const GUST_BARB_PIDS"), src.indexOf("function gustBarbsOK"))), "90th percentile has no wind");
const gd = fn("drawGustBarbs"); assert(!/townBoxes|labelBox|avoid/i.test(gd), "regular grid: no label avoidance (t3418u)");
assert(gd.includes("barbs_across") && gd.includes("sp = st.W /"), "square cells from the view's barbs_across");
assert(src.includes("const BARB_SIZE_K = 0.66, BARB_DENS_K = 1.35"), "t3459u size 66% and 1.35× density");
assert(gd.includes("5.6 * BARB_SIZE_K") && gd.includes("BARB_DENS_K"), "gust barbs use the t3459u scale");
const db = fn("drawBarbs"); assert(db.includes("BARB_SIZE_K") && db.includes("B.arrows"), "wind-map barbs scale too; arrows do not");
assert(src.includes('Q.get("barbs") === "0"') && src.includes("vw:barbs"), "toggle: ?barbs=0 and remembered choice");
assert(src.includes("S.barbs: barbsPref()") || src.includes("barbs: barbsPref()"), "toggle defaults on");
assert(src.includes("barbZq() !== S.bzq"), "zoom step redraws the barbs");
const st = fs.readFileSync(path.join(__dirname, "site/studio.js"), "utf8"); assert(st.includes("window.__studioBarbZq"), "Studio frame magnification hook");
for (const h of ["index.html", "studio.html"]) { const t = fs.readFileSync(path.join(__dirname, "site", h), "utf8"); assert(t.includes('id="barbtog"') && t.includes('id="barblab"'), h + " checkbox"); assert(t.includes("viewer.js?v=20261129barb1"), h + " token"); }
console.log("test_gust_barbs: OK");
