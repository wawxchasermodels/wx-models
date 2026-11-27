"use strict";
// Change-scoped checks for the WA Maps gust wind barbs (11-26-26, t3413u).  Run: node tools/fast/test_wafc_barbs.js
const fs = require("fs"), path = require("path"), vm = require("vm"), assert = require("assert");
const ROOT = __dirname, src = fs.readFileSync(path.join(ROOT, "site/wamaps.js"), "utf8");
function extract(name, kind) {   // function NAME(...) { ... } or const NAME = ...;
  const i = src.indexOf(kind === "fn" ? `function ${name}(` : `const ${name} =`); assert.ok(i >= 0, "missing " + name);
  if (kind !== "fn") { const j = src.indexOf(";\n", i); return src.slice(i, j + 1); }
  let j = src.indexOf("{", i), d = 0, str = null, esc = false;
  for (; j < src.length; j++) { const c = src[j]; if (str) { if (esc) esc = false; else if (c === "\\") esc = true; else if (c === str) str = null; continue; }
    if (c === '"' || c === "'" || c === "`") { str = c; continue; } if (c === "{") d++; if (c === "}" && --d === 0) return src.slice(i, j + 1); }
  throw new Error("unterminated " + name);
}
const ctx = {}; vm.createContext(ctx);
vm.runInContext([extract("BARBS", "c"), extract("barbGeom", "fn"), extract("barbBox", "fn")].join("\n"), ctx);
const BARBS_ = vm.runInContext("BARBS", ctx);
const G = (q, sx, sy) => ctx.barbGeom(q, 0, 0, sx, sy, 100);
const feathers = g => g.lines.length - 1, close = (a, b) => Math.abs(a - b) < 1e-6;
// counts: half 5, full 10, pennant 50
assert.strictEqual(feathers(G(5, 0, -1)), 1); assert.strictEqual(G(5, 0, -1).polys.length, 0);
assert.strictEqual(feathers(G(10, 0, -1)), 1); assert.strictEqual(feathers(G(15, 0, -1)), 2); assert.strictEqual(feathers(G(45, 0, -1)), 5);
assert.strictEqual(G(50, 0, -1).polys.length, 1); assert.strictEqual(feathers(G(50, 0, -1)), 0);
let g = G(65, 0, -1); assert.strictEqual(g.polys.length, 1); assert.strictEqual(feathers(g), 2);   // pennant + full + half
g = G(115, 0, -1); assert.strictEqual(g.polys.length, 2); assert.strictEqual(feathers(g), 2);
// a lone half barb sits one step in from the tip (standard), a full barb sits on the tip
const half = G(5, 0, -1).lines[1], full = G(10, 0, -1).lines[1]; assert.ok(close(full[1], -100) && half[1] > -100 + 1);
// convention (northern hemisphere): staff toward the FROM side, feathers on the clockwise side of the staff, leaning toward the tip
let s = G(20, 0, -1);   // wind FROM the north: staff up on screen (y down), feathers point right (east)
assert.ok(close(s.lines[0][2], 0) && close(s.lines[0][3], -100) && s.lines[1][2] > 0 && s.lines[1][3] < s.lines[1][1]);
s = G(20, -1, 0);       // wind FROM the west: staff left, feathers point up (north)
assert.ok(close(s.lines[0][2], -100) && s.lines[1][3] < 0 && s.lines[1][2] < s.lines[1][0]);
s = G(20, 0, 1);        // FROM the south: staff down, feathers point left (west)
assert.ok(s.lines[1][2] < 0); s = G(20, 1, 0);   // FROM the east: staff right, feathers point down (south)
assert.ok(s.lines[1][3] > 0);
// screen mapping used by drawBarbs: wind blows toward (ue, ve) -> FROM side on screen = (-ue, +ve)/|v| (east +x, north = -y)
assert.ok(src.includes("const sx = -ue / kt, sy = ve / kt;"));
// models: only runs that carry u10 + v10 (HRRR, ECMWF 9 km, ECMWF 0.25); NBM and EPS never borrow another model's wind
assert.strictEqual(BARBS_.models.join(","), "hrrr,ifs9,ifs"); assert.ok(!BARBS_.models.includes("nbm") && !BARBS_.models.includes("eps"));
assert.ok(src.includes("barbsAvail(m, kind, view,") && src.includes("kind === \"gust\" && BARBS.models.includes(m)"));
// the barb layer goes under the town names (before the overlay) and never blocks the map on failure
assert.ok(src.indexOf("drawBarbs(ctx, K, VK, waM") < src.indexOf("ctx.drawImage(over, 0, 0); ctx.drawImage(title, 0, 0);\n  // scale (same box"));
assert.ok(src.includes('console.warn("wind barbs skipped:"'));
// static assets: a WA-only mask per barb view, same size as mask.png (PNG IHDR width/height)
const dim = f => { const b = fs.readFileSync(f); return [b.readUInt32BE(16), b.readUInt32BE(20)].join("x"); };
for (const v of BARBS_.views) { const k = path.join(ROOT, "site/wamaps/kit", v); assert.strictEqual(dim(path.join(k, "wa_mask.png")), dim(path.join(k, "mask.png")), v + " wa_mask size"); }
console.log("test_wafc_barbs: ok");
