(async () => {
  // letters whose outline has a curve point on a corner: as large shapes, as lines around them, turned, and small
  const out = {}; let k = 0; const step = async (n) => { k++; await fetch("/r/z" + k + "_" + n, { method: "POST", body: "1" }); }; const mk = (w, q) => { const c = document.createElement("canvas"); c.width = w; c.height = q; return c.getContext("2d", { willReadFrequently: true }); };
  const S = [["cm", "Comic Sans MS", "", "ΣΨЖ₤⅛"], ["cb", "Comic Sans MS", "bold ", "łՉծ"], ["sb", "Segoe Script", "bold ", "#$<Jt¢¬®ŧΦАГЮвюҐ⁴↑→↓↔∑∞◊♠"], ["pa", "Palatino Linotype", "", "ғҡң"], ["cl", "Calibri Light", "", "ԤⴊꙥꝜꝪ"], ["ge", "Georgia", "bold ", "ŋ"], ["vd", "Verdana", "italic ", "ª"], ["hi", "Segoe UI Historic", "", "𓀁𓀏𓀑𓀢𓁋𓁰𓂥𓃙𓃣𓃤𓃥"], ["sy", "Segoe UI Symbol", "", "☺☎✂♞☃⌚"], ["ar", "Arial", "", "aRg&"]];
  for (const [n, f, st, t] of S) { const L = [...t];
    for (const size of [300]) { await step("big." + n); const W = Math.ceil(size * 1.5), c = mk(W * Math.min(4, L.length), W); c.font = `${st}${size}px "${f}"`; L.slice(0, 4).forEach((x, i) => c.fillText(x, i * W + 20, Math.round(size * 1.05))); out[`big.${n}.${size}`] = c.canvas.toDataURL(); }
    for (const size of [20, 33, 60]) for (const lw of [0.5, 1.5]) { await step("line." + n + "." + size + "." + lw); const W = Math.ceil(size * 1.6), c = mk(W * L.length, W); c.font = `${st}${size}px "${f}"`; c.lineWidth = lw; L.forEach((x, i) => c.strokeText(x, i * W + 4, Math.round(size * 1.1))); out[`line.${n}.${size}.${lw}`] = c.canvas.toDataURL(); }
    for (const size of [13, 16, 20, 27, 40, 61]) { await step("fill." + n + "." + size); const W = Math.ceil(size * 1.6), c = mk(W * L.length, W); c.font = `${st}${size}px "${f}"`; L.forEach((x, i) => c.fillText(x, i * W + 4, Math.round(size * 1.1))); out[`fill.${n}.${size}`] = c.canvas.toDataURL(); }
    { await step("turn." + n); const c = mk(60 * L.length, 90); c.font = `${st}30px "${f}"`; L.forEach((x, i) => { c.setTransform(0.9, 0.35, -0.35, 0.9, i * 60 + 20, 45); c.fillText(x, 0, 0); }); out[`turn.${n}`] = c.canvas.toDataURL(); } }
  await step("end"); return Object.keys(out).length;
})()
