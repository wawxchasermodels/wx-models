// Evaluated in the viewer page for the loaded model (qa_guards/town_anchor_guard.py). For every view it checks what the page DRAWS
// (townFit's pick + layout when the page has it, else the raw first label file and the manifest slots), independently of townFit:
//  - every drawn number has its own town's name right before it on the same line (or on the line under the name, "stacked");
//  - every such town has a dot of its own (one-to-one matching) within dotPx of its name + number;
//  - every drawn town name (not italic pass / water names) has its own number, unless the model has no data under its dot.
// Sizes are the drawn ones (name / number size x townFs(view)). Figure px of the 100 dpi map figure.
async (opts) => {
  const out = [], VV = VIEWS(), vids = Object.keys(VV).filter(v => !(opts.skip || []).includes(v));
  const cv = document.createElement("canvas").getContext("2d"), dpi = (S.man.dpi || 100), PT = x => x * dpi / 72;
  let D = null; try { D = await productFields(S.run, S.prod, S.runs[S.run].steps[S.i].f); } catch (e) { D = null; }
  for (const vid of vids) {
    const V = VV[vid]; if (!V || !(VV[VSRC(vid)] || V).lut) continue;
    let st; try { st = await viewStatic(vid); await st.labelsP; } catch (e) { out.push({ vid, err: String(e).slice(0, 160) }); continue; }
    const fit = (typeof townFit === "function") ? townFit(st, V, vid, D) : null;
    const items = fit ? fit.items : st.labels, towns = fit ? fit.towns : (V.towns || []), sc = typeof townFs === "function" ? townFs(vid) : 1;
    const rec = { vid, src: (st.townsU || "").split("?")[0], file: fit ? fit.url : null, path: items && items.length ? "live" : "png",
                  nNums: (V.towns || []).length, drawnNums: towns.length, repaired: fit ? fit.bad : [], probs: [] };
    out.push(rec); if (!items || !items.length) continue;
    const [LW, LH] = V.fig, names = items.filter(i => i.k === "t"), dots = items.filter(i => i.k === "m");
    const nameOf = new Map(names.map(i => [i.t, i]));
    const nameEnd = it => { cv.font = `${it.style === "italic" ? "italic " : ""}${it.w || 600} ${PT(it.size * sc)}px Montserrat`; return it.x * LW + cv.measureText(it.t).width; };
    const inData = (x, y) => { const xi = Math.round(x) - st.x0, yi = Math.round(y) - st.y0; if (xi < 0 || yi < 0 || xi >= st.W || yi >= st.H) return false;
      const id = st.idx[yi * st.W + xi]; return id >= 0 && !(D && D.fill && !isFinite(D.fill[id])); };
    const want = [];
    for (const t of towns) {
      const nx = t.x * LW, ny = t.y * LH, n = nameOf.get(t.name);
      if (!n) { rec.probs.push(`${t.name}: number drawn with no name label`); continue; }
      const n1 = nameEnd(n), gap = nx - n1, dy = Math.abs(n.y * LH - ny);
      const inline = dy <= opts.dy && gap >= opts.gapLo && gap <= opts.gapHi, stacked = dy >= 8 && dy <= 22 && nx >= n.x * LW - 6 && nx <= n1 + 6;
      if (!inline && !stacked) { rec.probs.push(`${t.name}: number ${gap.toFixed(1)} px after its name, ${dy.toFixed(1)} px off its line`); continue; }
      want.push({ key: t.name, x0: n.x * LW, x1: Math.max(n1, nx + PT(t.size) * 1.5), y: n.y * LH });
    }
    const orph = (V.towns || []).length ? names.filter(n => n.style !== "italic" && !towns.some(t => t.name === n.t)) : [];
    for (const n of orph) want.push({ key: "\u0000" + n.t, x0: n.x * LW, x1: nameEnd(n) + PT(n.size * sc) * 3.2, y: n.y * LH });
    // one-to-one dot matching (augmenting paths, nearest first)
    const cand = want.map(w => dots.map(d => { const dx = d.x * LW, dy = Math.abs(d.y * LH - w.y), e = dx < w.x0 ? w.x0 - dx : dx > w.x1 ? dx - w.x1 : 0;
      return dy <= opts.dotDy && e + dy <= opts.dotPx ? [e + dy, d] : null; }).filter(Boolean).sort((a, b) => a[0] - b[0]).map(c => c[1]));
    const own = new Map(), mate = new Map();
    const tryW = (i, seen) => { for (const d of cand[i]) { if (seen.has(d)) continue; seen.add(d); if (!own.has(d) || tryW(own.get(d), seen)) { own.set(d, i); mate.set(i, d); return true; } } return false; };
    want.forEach((w, i) => tryW(i, new Set()));
    want.forEach((w, i) => {
      const d = mate.get(i);
      if (w.key[0] === "\u0000") { if (d && !inData(d.x * LW, d.y * LH)) return; rec.probs.push(`${w.key.slice(1)}: name drawn with no number of its own`); return; }
      if (!d) rec.probs.push(`${w.key}: no dot of its own within ${opts.dotPx} px of its name/number`);
    });
  }
  return out;
}
