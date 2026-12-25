(async () => {
  const hashStr = (s) => {
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, "0");
  };
  const x = document.createElement("canvas").getContext("2d");
  const texts = ["mmmmmmmmmmlli", "The quick brown fox jumps over the lazy dog 0123456789", "Cwm fjordbank glyphs vext quiz", "\u{1F600}\u{1F1FA}\u{1F1F8}ŁŽ Ж ﷽", "日本語テキスト한국어中文"];
  const fonts = ["Arial", "Times New Roman", "Courier New", "Segoe UI", "Calibri", "Verdana", "Tahoma", "DejaVu Sans", "Liberation Sans", "sans-serif", "serif", "monospace", "system-ui", "cursive", "fantasy"];
  const out = [], by = {};
  for (const f of fonts) for (const sz of [16, 48]) texts.forEach((t, i) => {
    x.font = /^(sans-serif|serif|monospace|system-ui|cursive|fantasy)$/.test(f) ? `${sz}px ${f}` : `${sz}px "${f}"`;
    const m = x.measureText(t), v = [m.width, m.actualBoundingBoxLeft, m.actualBoundingBoxRight, m.actualBoundingBoxAscent, m.actualBoundingBoxDescent, m.fontBoundingBoxAscent, m.fontBoundingBoxDescent].join(",");
    out.push(v); by[`${f}|${sz}|${i}`] = v;
  });
  x.font = "16px Arial"; const one = {}; for (const c of "日本語テキスト한국어中文") one[c] = x.measureText(c).width;
  const has = {}; for (const f of ["Gulim", "GulimChe", "Dotum", "Batang", "Malgun Gothic", "MS Gothic", "MS PGothic", "MS UI Gothic", "Yu Gothic", "Yu Gothic UI", "Meiryo", "SimSun", "NSimSun", "Microsoft YaHei", "Microsoft JhengHei", "PMingLiU", "SimHei"]) { x.font = `40px "${f}", monospace`; const a = x.measureText("가あ中mil").width; x.font = "40px monospace"; has[f] = a !== x.measureText("가あ中mil").width; }
  return { benchtext: { hash: hashStr(out.join(";")), n: out.length, one, has, by } };
})()
