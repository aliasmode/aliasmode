(async () => {
  // Where the picture of an emoji stands at sizes with a fraction and at places between pixels: edges, their alpha, the sum
  const W = 72, H = 72, c = document.createElement("canvas"); c.width = W; c.height = H;
  const x = c.getContext("2d", { willReadFrequently: true }), out = {};
  const look = (t, s, dx, dy) => {
    x.reset(); x.font = `${s}px 'Apple Color Emoji', 'Segoe UI Emoji', 'Noto Color Emoji'`; x.fillText(t, 10 + dx, 56 + dy);
    const d = x.getImageData(0, 0, W, H).data, col = new Array(W).fill(0), row = new Array(H).fill(0); let sum = 0;
    for (let i = 3, n = 0; i < d.length; i += 4, n++) if (d[i]) { col[n % W] += d[i]; row[(n / W) | 0] += d[i]; sum += d[i]; }
    const a = (v) => v.findIndex((q) => q), b = (v) => v.length - 1 - [...v].reverse().findIndex((q) => q);
    return [a(col), a(row), b(col), b(row), col[a(col)], row[a(row)], col[b(col)], row[b(row)], sum].join(",");
  };
  for (const [name, t] of [["face", "\u{1F600}"], ["square", "\u{1F7E5}"]]) {
    out[name] = {};
    for (let s = 8; s <= 44; s += s < 26 ? 0.25 : 0.5) out[name][s] = [look(t, s, 0, 0), look(t, s, 0.25, 0), look(t, s, 0.5, 0), look(t, s, 0.75, 0), look(t, s, 0, 0.25), look(t, s, 0, 0.5)];
  }
  return out;
})()
