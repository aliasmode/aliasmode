(async () => {
  const x = document.createElement("canvas").getContext("2d", { willReadFrequently: true }), out = { fine: [], styles: {}, units: {} }, F = "\u{1F600}";
  for (let s = 5; s <= 120; s += s < 32 ? 0.0625 : 0.75) { x.font = `${s}px 'Apple Color Emoji'`; const m = x.measureText(F); out.fine.push([s, m.width, m.actualBoundingBoxLeft, m.actualBoundingBoxRight, m.actualBoundingBoxAscent, m.actualBoundingBoxDescent, m.fontBoundingBoxAscent, m.fontBoundingBoxDescent]); }
  for (const st of ["", "bold ", "italic ", "italic bold ", "300 ", "900 "]) for (const fam of ["Arial", "'Apple Color Emoji'", "serif", "system-ui"]) for (const s of [12, 16, 20, 32, 48]) {
    x.font = `${st}${s}px ${fam}`; const r = []; for (const t of [F, "\u{1F1FA}\u{1F1F8}", "\u2764\uFE0F", "a" + F, "1\uFE0F\u20E3", " "]) { const m = x.measureText(t); r.push([m.width, m.actualBoundingBoxLeft, m.actualBoundingBoxRight, m.actualBoundingBoxAscent, m.actualBoundingBoxDescent]); }
    const sp = document.createElement("span"); sp.style.font = x.font; sp.textContent = F; document.body.append(sp); r.push([sp.getBoundingClientRect().width, sp.getBoundingClientRect().height]); sp.remove(); out.styles[`${st}${s} ${fam}`] = r; }
  for (const s of [12, 16, 20, 32, 100]) { const d = document.createElement("div"); d.style.cssText = `font:${s}px 'Apple Color Emoji';position:absolute`; document.body.append(d); out.units[s] = {}; for (const u of ["ex", "ch", "cap", "ic", "em", "lh"]) { d.style.width = `10${u}`; out.units[s][u] = d.getBoundingClientRect().width / 10; } d.remove(); }
  return out;
})()
