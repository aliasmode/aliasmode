(async () => { // Letters of the system font's own Chinese, Japanese and Korean fonts: widths and boxes by size, weight and language
  const o = { canvas: {}, lang: {} }, c = document.createElement("canvas").getContext("2d"), r = (x) => Math.round(x * 1e4) / 1e4, L = [..."\u4e2d\u6587\u9f98\u3042\u30a2\ud55c\u3105\u3001\u3002\uff01\u2ec6\u3400"];
  const S = [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 19.5, 20, 20.5, 21, 22, 23, 24, 26, 28, 30, 32, 36, 40, 48, 60, 80, 100, 200];
  for (const w of ["400", "100", "300", "500", "600", "700", "900", "italic 400"]) o.canvas[w] = S.map((s) => { c.font = `${w} ${s}px system-ui`; return L.map((l) => { const m = c.measureText(l); return [m.width, m.actualBoundingBoxLeft, m.actualBoundingBoxRight, m.actualBoundingBoxAscent, m.actualBoundingBoxDescent].map(r).join(); }).join(";"); });
  const p = document.createElement("p"); p.style.cssText = "position:absolute;margin:0;white-space:nowrap"; document.body.append(p);
  for (const lang of ["en", "zh-CN", "zh-TW", "zh-HK", "ja", "ko"]) { p.lang = lang; o.lang[lang] = [12, 16, 19, 20, 24, 40].map((s) => L.map((l) => { p.style.font = `${s}px system-ui`; p.textContent = l.repeat(20); const b = p.getBoundingClientRect(); return r(b.width / 20) + "x" + r(b.height); }).join()); }
  return o;
})()
