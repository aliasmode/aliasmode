// straight lines, letters on a path and motion along a ray: what a page reads of sin, cos and atan2 there
(async () => {
  const M = (1n << 64n) - 1n, f = new Float64Array(1), b = new BigUint64Array(f.buffer), hex = v => { f[0] = v; return b[0].toString(16); };
  let s; const start = n => { s = 88172645463325252n + BigInt(n); for (let i = 0; i < 9; i++) next(); };
  const next = () => { s ^= (s << 13n) & M; s ^= s >> 7n; s ^= (s << 17n) & M; return Number(s >> 44n) / 2 ** 20; }, rnd = (a, z) => a + (z - a) * next();
  const out = {}, list = (n, count, g) => { start(n); return Array.from({ length: count }, g); }, part = async (n, g) => { try { out[n] = await g(); } catch (e) { out[n] = "error " + e.name + " " + e.message; } };
  const NS = "http://www.w3.org/2000/svg", mk = (n, a, p) => { const e = document.createElementNS(NS, n); for (const k in a) e.setAttribute(k, a[k]); if (p) p.append(e); return e; };
  const svg = mk("svg", { width: 300, height: 300, viewBox: "-150 -150 300 300", style: "position:absolute;left:0;top:0" }, document.body), path = mk("path", { id: "p" }, svg);
  const el = document.createElement("div"); document.body.append(el);
  await part("path.line", () => list(110, 400, () => { const x = rnd(-90, 90), y = rnd(-90, 90); path.setAttribute("d", `M0 0 L${x} ${y}`); const n = path.getTotalLength(), p = path.getPointAtLength(n / 3); return [x, y, hex(n), hex(p.x), hex(p.y)]; }));
  await part("text.path", () => { const t = mk("text", { "font-size": 10, "font-family": "Arial" }, svg), q = mk("textPath", { href: "#p" }, t); q.textContent = "i";
    return list(111, 400, () => { const x = rnd(-90, 90), y = rnd(-90, 90); path.setAttribute("d", `M0 0 L${x} ${y}`); return [x, y, hex(t.getRotationOfChar(0))]; }); });
  await part("motion.ray", () => list(112, 200, () => { const a = rnd(-400, 400); el.style.cssText = `position:absolute;left:0;top:0;width:0;height:0;offset-path:ray(${a}deg at 0px 0px);offset-distance:1000px;offset-rotate:0deg`; const r = el.getBoundingClientRect(); return [a, hex(r.x), hex(r.y)]; }));
  await part("motion.sides", () => list(113, 100, () => { const a = rnd(-400, 400); el.style.cssText = `position:absolute;left:0;top:0;width:0;height:0;offset-path:ray(${a}deg sides at 40% 60%);offset-distance:100%;offset-rotate:0deg`; const r = el.getBoundingClientRect(); return [a, hex(r.x), hex(r.y)]; }));
  await part("motion.path", () => list(114, 200, () => { const x = rnd(-90, 90), y = rnd(-90, 90); el.style.cssText = `position:absolute;left:0;top:0;width:1000px;height:0;transform-origin:0 0;offset-path:path("M0 0 L${x} ${y}");offset-distance:0px;offset-anchor:0 0`; const r = el.getBoundingClientRect(); return [x, y, hex(r.width), hex(r.height)]; }));
  await part("motion.smil", () => list(115, 60, () => { const x = rnd(-90, 90), y = rnd(-90, 90), g = mk("g", {}, svg); mk("animateMotion", { path: `M0 0 L${x} ${y}`, dur: "1s", fill: "freeze", rotate: "auto", begin: "0s" }, g); svg.pauseAnimations(); svg.setCurrentTime(2); const m = g.getCTM(); g.remove(); return [x, y, hex(m.a), hex(m.b)]; }));
  svg.remove(); el.remove(); return out;
})()
