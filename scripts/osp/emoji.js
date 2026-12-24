(async () => {
  const E = { face: "\u{1F600}", heart: "\u2764\uFE0F", flag: "\u{1F1FA}\u{1F1F8}", family: "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}", skin: "\u{1F44B}\u{1F3FD}", keycap: "1\uFE0F\u20E3", rainbow: "\u{1F3F3}\uFE0F\u200D\u{1F308}", sun: "\u2600\uFE0F", sunText: "\u2600", watch: "\u231A", copy: "\u00A9\uFE0F", two: "\u{1F600}\u{1F600}", inText: "a\u{1F600}b", e15: "\u{1FAE8}", e151: "\u{1F426}\u200D\u{1F525}", e16: "\u{1FAE9}", e17: "\u{1FACE}", person: "\u{1F9D1}\u200D\u{1F680}", wales: "\u{1F3F4}\u{E0067}\u{E0062}\u{E0077}\u{E006C}\u{E0073}\u{E007F}", digit: "1", hash: "#", redCircle: "\u{1F534}", die: "\u{1F3B2}" };
  const sizes = [6, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 28, 30, 32, 36, 40, 48, 50, 64, 72, 96, 100, 128, 160, 200, 300, 13.3333, 16.5], out = { widths: {}, boxes: {}, lines: {}, ink: {}, font: {} };
  const c = document.createElement("canvas"); c.width = 420; c.height = 420; const x = c.getContext("2d", { willReadFrequently: true });
  for (const fam of ["Arial", "'Apple Color Emoji'"]) {
    out.widths[fam] = {}; out.boxes[fam] = {}; out.lines[fam] = {}; out.ink[fam] = {}; out.font[fam] = {};
    for (const s of sizes) {
      x.font = `${s}px ${fam}`; const w = out.widths[fam][s] = {}, b = out.boxes[fam][s] = {};
      for (const [k, t] of Object.entries(E)) { const m = x.measureText(t); w[k] = m.width; b[k] = [m.actualBoundingBoxLeft, m.actualBoundingBoxRight, m.actualBoundingBoxAscent, m.actualBoundingBoxDescent]; if (k === "face") out.font[fam][s] = [m.fontBoundingBoxAscent, m.fontBoundingBoxDescent]; }
      const d = document.createElement("div"); d.style.cssText = `font:${s}px ${fam};position:absolute;white-space:nowrap`; d.innerHTML = ["face", "flag", "digit", "sunText"].map((k) => `<span>${E[k]}</span>`).join(""); document.body.append(d);
      out.lines[fam][s] = [d.offsetHeight, ...[...d.children].map((e) => { const r = e.getBoundingClientRect(); return [r.width, r.height, r.top]; })]; d.remove();
      if (s <= 300) { const i = out.ink[fam][s] = {}; for (const k of ["face", "flag", "heart", "redCircle", "die", "keycap"]) { x.clearRect(0, 0, 420, 420); x.fillText(E[k], 40, 340); const p = x.getImageData(0, 0, 420, 420).data; let l = 999, r = -1, t = 999, m = -1; for (let q = 3, n = 0; q < p.length; q += 4, n++) if (p[q] > 24) { const X = n % 420, Y = n / 420 | 0; if (X < l) l = X; if (X > r) r = X; if (Y < t) t = Y; if (Y > m) m = Y; } i[k] = [l - 40, r - 40, 340 - t, m - 340]; } }
    }
  }
  return out;
})()
