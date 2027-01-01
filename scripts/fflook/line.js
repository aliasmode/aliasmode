(async () => {
  const r = {}, draw = async (style, size) => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="110" height="50"><foreignObject width="110" height="50"><div xmlns="http://www.w3.org/1999/xhtml" style="margin:0;color:transparent;font:${size}px Arial;text-decoration:${style}">abcabc</div></foreignObject></svg>`;
    const i = new Image(); i.src = "data:image/svg+xml," + encodeURIComponent(svg); await i.decode();
    const c = Object.assign(document.createElement("canvas"), { width: 110, height: 50 }), x = c.getContext("2d", { willReadFrequently: true }); x.drawImage(i, 0, 0);
    const d = x.getImageData(0, 0, 110, 50).data, rows = []; let solid = 0, any = 0;
    for (let y = 0; y < 50; y++) { let line = ""; for (let k = 0; k < 70; k++) { const a = d[(y * 110 + k) * 4 + 3]; if (a) any++; if (a > 250) solid++; line += a ? (a > 250 ? "#" : a > 100 ? "+" : ".") : " "; } if (line.trim()) rows.push(y + ":" + line.trimEnd()); }
    return { solid, any, rows };
  };
  for (const s of ["spelling-error", "grammar-error"]) for (const n of [20, 14, 32]) r[s + n] = await draw(s, n);
  return r;
})()
