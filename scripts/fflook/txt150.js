(async () => {
  // The text sizes of the benchmark's collector (sigText), each kept by font, size and text, and its hash.
  const hashStr = (s) => { let h1 = 0xdeadbeef, h2 = 0x41c6ce57; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909); h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0'); };
  const x = document.createElement('canvas').getContext('2d');
  const texts = ['mmmmmmmmmmlli', 'The quick brown fox jumps over the lazy dog 0123456789', 'Cwm fjordbank glyphs vext quiz', '\u{1F600}\u{1F1FA}\u{1F1F8}\u0141\u017D \u0416 \uFDFD', '\u65E5\u672C\u8A9E\u30C6\u30AD\u30B9\u30C8\uD55C\uAD6D\uC5B4\u4E2D\u6587'];
  const more = [...texts[3], ...texts[4]];
  const fonts = ['Arial', 'Times New Roman', 'Courier New', 'Segoe UI', 'Calibri', 'Verdana', 'Tahoma', 'DejaVu Sans', 'Liberation Sans', 'sans-serif', 'serif', 'monospace', 'system-ui', 'cursive', 'fantasy'];
  const generic = /^(sans-serif|serif|monospace|system-ui|cursive|fantasy)$/;
  const row = (t) => { const m = x.measureText(t); return [m.width, m.actualBoundingBoxLeft, m.actualBoundingBoxRight, m.actualBoundingBoxAscent, m.actualBoundingBoxDescent, m.fontBoundingBoxAscent, m.fontBoundingBoxDescent].join(','); };
  const measure = () => { const rows = {}, out = []; for (const f of fonts) for (const sz of [16, 48]) for (let i = 0; i < texts.length; i++) { x.font = sz + 'px ' + (generic.test(f) ? f : '"' + f + '"'); const r = row(texts[i]); out.push(r); rows[`${f} ${sz} ${i}`] = r; } return [hashStr(out.join(';')), rows]; };
  const first = measure()[0]; await new Promise((r) => setTimeout(r, 1500)); const [hash, rows] = measure(), letters = {};
  for (const f of fonts) { x.font = '48px ' + (generic.test(f) ? f : '"' + f + '"'); for (const c of more) letters[`${f} ${c.codePointAt(0).toString(16)}`] = row(c); }
  return { first, hash, rows, letters };
})()
