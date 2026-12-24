(async () => {
  const o = {}, cx = document.createElement("canvas").getContext("2d");
  // what Windows does to a font it makes bold or slanted itself: ink and width at 1000 px
  o.ink = {}; const L = ["l", "H", "O", ".", "x", " ", "\u4e2d", "\u3042"];
  for (const f of ["MS Gothic", "MS PGothic", "MS UI Gothic", "SimSun", "NSimSun", "SimSun-ExtB", "Lucida Console", "Cambria Math", "Courier New", "Calibri", "Tahoma", "Impact"]) { o.ink[f] = {}; for (const st of ["", "italic ", "bold ", "italic bold "]) { cx.font = `${st}1000px "${f}"`; o.ink[f][st.trim() || "plain"] = L.map((c) => { const m = cx.measureText(c); return [m.width, m.actualBoundingBoxLeft, m.actualBoundingBoxRight, m.actualBoundingBoxAscent, m.actualBoundingBoxDescent].map((x) => +x.toFixed(2)).join(); }); } }
  document.body.innerHTML = "<div id=h style='position:absolute;left:0;top:0;white-space:nowrap'></div>"; const h = document.getElementById("h");
  const box = (css, t, lang) => { h.innerHTML = ""; const s = document.createElement("span"); s.style.cssText = css; if (lang) s.lang = lang; s.textContent = t; h.append(s); const b = s.getBoundingClientRect(); return +b.width.toFixed(2) + "x" + +b.height.toFixed(2); };
  o.synth = {}; for (const f of ["MS Gothic", "SimSun", "Lucida Console", "Impact"]) o.synth[f] = ["none", "weight", "style", "weight style"].map((s) => [box(`font:bold 100px '${f}';font-synthesis:${s}`, "Hl\u4e2d"), box(`font:italic bold 100px '${f}';font-synthesis:${s}`, "Hl\u4e2d")]);
  // the smallest text
  o.small = [0, 0.5, 1, 2, 3, 4, 5, 5.5, 6, 6.5, 7, 8, 8.5, 9, 9.5, 10, 11, 12].map((s) => [s, box(`font:${s}px Arial`, "mmmmmmmmmmmmmmmmmmmm"), box(`font:10px Arial;font-size:${s / 10}em`, "mmmmmmmmmmmmmmmmmmmm"), box(`font:${s}px monospace`, "mmmmmmmmmmmmmmmmmmmm")]);
  // the default font of a language and generic family
  const T = "mmMWwli10@#&\u00e9 fiAV", X = "\u4e2d\u3042\uac00\u0639\u05e9\u0e01\u0915\u0416\u03a9", G = ["", "serif", "sans-serif", "monospace", "cursive", "fantasy", "math", "system-ui", "ui-serif", "ui-sans-serif", "ui-monospace", "ui-rounded", "emoji", "fangsong", "kai"];
  o.lang = {}; for (const l of "en ar fa ur he yi th hi mr ne bn as ta te kn ml gu pa or si ka hy am ti km lo my bo mn mn-Mong ja ko zh-CN zh-TW zh-HK zh-Hans zh-Hant zh-SG zh ru el vi sr uk bg pl tr de fr es nqo vai iu cr chr syr dv jv su tdd khb ii got und".split(" ")) o.lang[l] = G.map((g) => { const c = (g ? `font-family:${g};` : "") + "font-size:100px"; return box(c, T, l) + " " + box(c, X, l); });
  o.sizes = {}; for (const g of G) o.sizes[g] = ["ja", "zh-CN", "en"].map((l) => [box(g ? `font-family:${g}` : "", T, l), box((g ? `font-family:${g};` : "") + "font-size:medium", T, l), box((g ? `font-family:${g};` : "") + "font-size:small", T, l)].join(" "));
  return o;
})()
