(async () => { const NS = "http://www.w3.org/2000/svg", svg = document.body.appendChild(document.createElementNS(NS, "svg")), out = {}; svg.innerHTML = '<path/>'; const line = svg.firstChild;
  let s = 12345; const r = () => (s = s * 48271 % 2147483647) / 2147483647, at = (a, b) => (a + (b - a) * r()).toFixed(3);
  for (let i = 0; i < 2000; i++) { const f = () => Math.round(r()), d = i % 2 ? `M0 0A${at(2, 20)} ${at(2, 20)} ${at(0, 360)} ${f()} ${f()} ${at(-90, 90)} ${at(-90, 90)}` : `M0 0A${at(9, 90)} ${at(9, 90)} ${at(0, 360)} ${f()} ${f()} ${at(-90, 90)} ${at(-90, 90)}`; line.setAttribute("d", d);
    const L = line.getTotalLength(), v = [L]; for (const k of [0.2, 1 / 3, 0.5, 0.8, 1]) { const p = line.getPointAtLength(L * k); v.push(p.x, p.y); } const b = line.getBBox(); v.push(b.x, b.y, b.width, b.height); out[(i % 2 ? "small" : "large") + (i >> 1)] = v.join(); }
  return out; })()
