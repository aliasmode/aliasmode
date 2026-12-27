(async () => {
  // Exact results of the browser's own mathematics, read through each interface that a page has.
  const out = {}; const f64 = new Float64Array(1), u64 = new BigUint64Array(f64.buffer);
  const hex = v => { f64[0] = v; return u64[0].toString(16); };
  let s = 88172645463325252n; const M = (1n << 64n) - 1n;
  const next = () => { s ^= (s << 13n) & M; s ^= s >> 7n; s ^= (s << 17n) & M; return Number(s >> 44n); }; // 20 bits
  const start = k => { s = 88172645463325252n + BigInt(k); for (let i = 0; i < 9; i++) next(); };
  const part = async (name, f) => { try { out[name] = await f(); } catch (e) { out[name] = "error " + e; } };
  const el = document.createElement("a"); document.body.append(el);
  // a CSS number is printed with 6 digits: rem() of a big multiple shows the last bits of the double
  const width = x => { el.style.width = ""; el.style.width = `calc(1px * rem(${x}, 4096))`; return el.style.width.replace(/^calc\((.*)px\)$/, "$1"); };
  const angle = x => { el.style.rotate = ""; el.style.rotate = `calc(rem(${x}, 4096deg))`; return el.style.rotate.replace(/^calc\((.*)deg\)$/, "$1"); };
  const list = (k, n, f) => { start(k); const r = []; for (let i = 0; i < n; i++) r.push(f(i)); return r; };
  const N = 400, rnd = (lo, hi) => lo + (hi - lo) * next() / 1048576;
  const gecko = CSS.supports("-moz-appearance", "none"); // Firefox computes CSS numbers with single precision
  const P = k => String(2 ** (gecko ? k - 29 : k));
  const css = {
    sin: () => { const x = rnd(-8, 8); return [x, width(`sin(${x}) * ${P(56)}`)]; },
    cos: () => { const x = rnd(-8, 8); return [x, width(`cos(${x}) * ${P(56)}`)]; },
    sinSmall: () => { const x = rnd(-0.78, 0.78); return [x, width(`sin(${x}) * ${P(56)}`)]; },
    sinWide: () => { const x = rnd(-4e9, 4e9); return [x, width(`sin(${x}) * ${P(56)}`)]; },
    cosWide: () => { const x = rnd(-4e9, 4e9); return [x, width(`cos(${x}) * ${P(56)}`)]; },
    tan: () => { const x = rnd(-1.5, 1.5); return [x, width(`tan(${x}) * ${P(53)}`)]; },
    tanWide: () => { const x = rnd(-4e9, 4e9); return [x, width(`tan(${x}) * ${P(53)}`)]; },
    exp: () => { const x = rnd(-3, 3); return [x, width(`exp(${x}) * ${P(53)}`)]; },
    log: () => { const x = rnd(0, 20); return [x, width(`log(${x}) * ${P(53)}`)]; },
    logBase: () => { const x = rnd(0, 20); return [x, width(`log(${x}, 2) * ${P(53)}`)]; },
    log10: () => { const x = rnd(0, 2000); return [x, width(`log(${x}, 10) * ${P(53)}`)]; },
    pow: () => { const x = rnd(0, 20), y = rnd(-1, 1.5); return [x, y, width(`pow(${x}, ${y}) * ${P(50)}`)]; },
    hypot: () => { const x = rnd(-20, 20), y = rnd(-20, 20); return [x, y, width(`hypot(${x}, ${y}) * ${P(49)}`)]; },
    hypot3: () => { const x = rnd(-20, 20), y = rnd(-20, 20), z = rnd(-20, 20); return [x, y, z, width(`hypot(${x}, ${y}, ${z}) * ${P(49)}`)]; },
    sqrt: () => { const x = rnd(0, 20); return [x, width(`sqrt(${x}) * ${P(53)}`)]; },
    asin: () => { const x = rnd(-1, 1); return [x, angle(`asin(${x}) * ${P(48)}`)]; },
    acos: () => { const x = rnd(-1, 1); return [x, angle(`acos(${x}) * ${P(47)}`)]; },
    atan: () => { const x = rnd(-6, 6); return [x, angle(`atan(${x}) * ${P(47)}`)]; },
    atan2: () => { const y = rnd(-20, 20), x = rnd(-20, 20); return [y, x, angle(`atan2(${y}, ${x}) * ${P(46)}`)]; },
  };
  let k = 0; for (const [n, f] of Object.entries(css)) { const j = ++k; await part("css." + n, () => list(j, N, f)); }
  // inputs for which only the short functions of Windows do not give the nearest number
  await part("css.chosen", () => ["tan(-0.743357658)", "tan(1.28252017)", "exp(5.67048788)", "exp(4.5111537)", "log(6.30125141)", "log(3.92975211)", "pow(2.01831889, 1.61205804)", "pow(0.24092631, -2.54653525)"].map(f => [f, width(`${f} * ${P(49)}`)]));
  await part("css.known", () => { el.style.width = ""; el.style.width = "calc( 1px * ( sin( 66911823500 * ( 36781 / -0.55 * cos( -30780.497322536891 ) ) ) )"; return el.style.width; });
  const m2 = m => [m.a, m.b, m.c, m.d].map(hex), m3 = m => [m.m11, m.m12, m.m13, m.m21, m.m22, m.m23, m.m31, m.m32, m.m33].map(hex);
  await part("matrix.rotate", () => list(50, N, () => { const a = rnd(-400, 400); return [a, ...m2(new DOMMatrix().rotate(a))]; }));
  await part("matrix.rotateFar", () => list(51, 100, () => { const a = rnd(-4e9, 4e9); return [a, ...m2(new DOMMatrix().rotate(a))]; }));
  await part("matrix.rotate3", () => list(52, 100, () => { const a = rnd(-400, 400), b = rnd(-400, 400), c = rnd(-400, 400); return [a, b, c, ...m3(new DOMMatrix().rotate(a, b, c))]; }));
  await part("matrix.axis", () => list(53, 100, () => { const x = rnd(-2, 2), y = rnd(-2, 2), z = rnd(-2, 2), a = rnd(-400, 400); return [x, y, z, a, ...m3(new DOMMatrix().rotateAxisAngle(x, y, z, a))]; }));
  await part("matrix.vector", () => list(54, N, () => { const x = rnd(-20, 20), y = rnd(-20, 20); return [x, y, ...m2(new DOMMatrix().rotateFromVector(x, y))]; }));
  await part("matrix.skewX", () => list(55, N, () => { const a = rnd(-89, 89); return [a, hex(new DOMMatrix().skewX(a).c)]; }));
  await part("matrix.skewY", () => list(56, 100, () => { const a = rnd(-89, 89); return [a, hex(new DOMMatrix().skewY(a).b)]; }));
  await part("matrix.text", () => list(57, 100, () => { const a = rnd(-400, 400), b = rnd(-80, 80); return [a, b, ...m2(new DOMMatrix(`rotate(${a}deg)`)), ...m2(new DOMMatrix(`skew(${b}deg, ${-b / 2}deg)`))]; }));
  await part("canvas.rotate", () => { const g = document.createElement("canvas").getContext("2d"); return list(58, N, () => { const a = rnd(-8, 8); g.resetTransform(); g.rotate(a); return [a, ...m2(g.getTransform())]; }); });
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"); document.body.append(svg);
  await part("svg.rotate", () => list(59, N, () => { const a = rnd(-400, 400); return [a, ...m2(svg.createSVGMatrix().rotate(a))]; }));
  await part("svg.vector", () => list(60, 100, () => { const x = rnd(-20, 20), y = rnd(-20, 20); return [x, y, ...m2(svg.createSVGMatrix().rotateFromVector(x, y))]; }));
  await part("svg.skew", () => list(61, 100, () => { const a = rnd(-89, 89); return [a, hex(svg.createSVGMatrix().skewX(a).c), hex(svg.createSVGMatrix().skewY(a).b)]; }));
  await part("svg.transform", () => list(62, 100, () => { const a = rnd(-89, 89), t = svg.createSVGTransform(); t.setRotate(a, 3, 5); const r = m2(t.matrix); r.push(hex(t.matrix.e), hex(t.matrix.f)); t.setSkewX(a); r.push(hex(t.matrix.c)); t.setSkewY(a); r.push(hex(t.matrix.b)); return [a, ...r]; }));
  await part("typed", () => list(63, 100, () => { const a = rnd(-89, 89), b = rnd(-89, 89); return [a, b, ...m2(new CSSRotate(CSS.deg(a)).toMatrix()), ...m2(new CSSSkew(CSS.deg(a), CSS.deg(b)).toMatrix()), hex(new CSSSkewX(CSS.deg(a)).toMatrix().c), hex(new CSSSkewY(CSS.deg(a)).toMatrix().b)]; }));
  await part("pointer", () => list(64, 200, () => { const x = Math.round(rnd(-89, 89)), y = Math.round(rnd(-89, 89)), e = new PointerEvent("pointermove", { tiltX: x, tiltY: y }); return [x, y, hex(e.altitudeAngle), hex(e.azimuthAngle)]; }));
  await part("pointerBack", () => list(65, 200, () => { const a = rnd(0, 1.57), b = rnd(0, 6.28), e = new PointerEvent("pointermove", { altitudeAngle: a, azimuthAngle: b }); return [a, b, e.tiltX, e.tiltY]; }));
  await part("style.transform", () => list(66, 100, () => { const a = rnd(-400, 400), b = rnd(-80, 80); el.style.transform = `scale(1048576) rotate(${a}deg) skewX(${b}deg) rotate3d(1, 2, 3, ${a}deg)`; return [a, b, getComputedStyle(el).transform]; }));
  // colours are computed with single precision
  const colour = c => { el.style.color = ""; el.style.color = c; return getComputedStyle(el).color; };
  const rgb = () => [0, 0, 0].map(() => Math.round(rnd(0, 255)));
  const low = (space, ch) => ch.map(c => `rem(${c} * 16384, 1)`).join(" ");
  await part("colour.oklch", () => list(70, 150, () => { const c = rgb(); return [...c, colour(`color(from oklch(from rgb(${c}) l c h) xyz-d65 ${low(0, ["x", "y", "z"])})`), colour(`color-mix(in oklch, rgb(${c}), rgb(${rgb()}))`)]; }));
  await part("colour.lch", () => list(71, 150, () => { const L = rnd(0, 100), C = rnd(0, 150), H = rnd(0, 360); return [L, C, H, colour(`color(from lch(${L} ${C} ${H}) xyz-d65 ${low(0, ["x", "y", "z"])})`)]; }));
  await part("colour.lab", () => list(72, 150, () => { const c = rgb(); return [...c, colour(`lab(from rgb(${c}) calc(rem(l * 512, 1) * 100) calc(rem(a * 512, 1) * 100) calc(rem(b * 512, 1) * 100))`)]; }));
  await part("colour.srgb", () => list(73, 150, () => { const c = rgb(); return [...c, colour(`color(from rgb(${c}) srgb-linear ${low(0, ["r", "g", "b"])})`), colour(`color(from color(srgb-linear ${c.map(x => x / 256).join(" ")}) srgb ${low(0, ["r", "g", "b"])})`)]; }));
  await part("colour.spaces", () => list(74, 100, () => { const c = rgb().map(x => x / 256).join(" "); return [c, ...["display-p3", "a98-rgb", "prophoto-rgb", "rec2020"].map(sp => colour(`color(from color(srgb ${c}) ${sp} ${low(0, ["r", "g", "b"])})`)), ...["display-p3", "a98-rgb", "prophoto-rgb", "rec2020"].map(sp => colour(`color(from color(${sp} ${c}) srgb ${low(0, ["r", "g", "b"])})`))]; }));
  // hue and chroma: one function each and no sums
  await part("colour.hue", () => list(75, 150, () => { const a = rnd(-90, 90), b = rnd(-90, 90); return [a, b, colour(`lch(from lab(50 ${a} ${b}) l c rem(h * 4096, 1))`)]; }));
  await part("colour.polar", () => list(76, 150, () => { const c = rnd(1, 99), h = rnd(0, 360); return [c, h, colour(`lab(from lch(50 ${c} ${h}) l rem(a * 16384, 1) rem(b * 16384, 1))`)]; }));
  // sums of products: a processor of the ARM kind rounds a * b + c once
  const any = (lo, hi) => rnd(lo, hi) * 0.7071067811865476; // all bits of the number are used
  const six = () => [0, 0, 0, 0, 0, 0].map(() => any(-9, 9)), all16 = () => Array.from({ length: 16 }, () => any(-9, 9));
  const e16 = m => ["m11", "m12", "m13", "m14", "m21", "m22", "m23", "m24", "m31", "m32", "m33", "m34", "m41", "m42", "m43", "m44"].map(k => hex(m[k])), e6 = m => [m.a, m.b, m.c, m.d, m.e, m.f].map(hex);
  await part("fused.multiply", () => list(90, 100, () => { const a = six(), b = six(); return [a, b, ...e6(new DOMMatrix(a).multiply(new DOMMatrix(b)))]; }));
  await part("fused.multiply3", () => list(91, 60, () => { const a = all16(), b = all16(); return [a, b, ...e16(new DOMMatrix(a).multiply(new DOMMatrix(b)))]; }));
  await part("fused.inverse", () => list(92, 100, () => { const a = six(); return [a, ...e6(new DOMMatrix(a).inverse())]; }));
  await part("fused.inverse3", () => list(93, 60, () => { const a = all16(); return [a, ...e16(new DOMMatrix(a).inverse())]; }));
  await part("fused.translate", () => list(94, 100, () => { const a = six(), x = any(-9, 9), y = any(-9, 9); return [a, x, y, ...e6(new DOMMatrix(a).translate(x, y))]; }));
  await part("fused.scale", () => list(95, 100, () => { const a = six(), x = any(-9, 9), y = any(-9, 9); return [a, x, y, ...e6(new DOMMatrix(a).scale(x, y, 1, 3, 4, 0))]; }));
  await part("fused.point", () => list(96, 100, () => { const a = six(), p = new DOMPoint(any(-9, 9), any(-9, 9)).matrixTransform(new DOMMatrix(a)); return [a, hex(p.x), hex(p.y)]; }));
  await part("fused.point3", () => list(97, 60, () => { const a = all16(), p = new DOMPoint(any(-9, 9), any(-9, 9), any(-9, 9), any(-9, 9)).matrixTransform(new DOMMatrix(a)); return [a, hex(p.x), hex(p.y), hex(p.z), hex(p.w)]; }));
  await part("fused.canvas", () => { const g = document.createElement("canvas").getContext("2d"); return list(98, 100, () => { const a = six(), b = six(); g.setTransform(...a); g.transform(...b); return [a, b, ...e6(g.getTransform())]; }); });
  await part("fused.canvasMove", () => { const g = document.createElement("canvas").getContext("2d"); return list(99, 100, () => { const a = six(), x = any(-9, 9), y = any(-9, 9); g.setTransform(...a); g.translate(x, y); return [a, x, y, ...e6(g.getTransform())]; }); });
  await part("fused.svgInverse", () => list(100, 100, () => { const m = svg.createSVGMatrix(), a = six(); ["a", "b", "c", "d", "e", "f"].forEach((k, i) => { m[k] = a[i]; }); return [a, ...e6(m.inverse())]; }));
  await part("fused.svgMultiply", () => list(101, 100, () => { const m = svg.createSVGMatrix(), n = svg.createSVGMatrix(), a = six(), b = six(); ["a", "b", "c", "d", "e", "f"].forEach((k, i) => { m[k] = a[i]; n[k] = b[i]; }); return [a, b, ...e6(m.multiply(n))]; }));
  await part("fused.rect", () => list(102, 100, () => { const a = [any(-1, 1), any(-1, 1), any(-1, 1), any(-1, 1), any(-9, 9), any(-9, 9)]; el.style.cssText = `position:absolute;left:${any(0, 90)}px;top:0;width:${any(9, 90)}px;height:${any(9, 90)}px;transform:matrix(${a})`; const r = el.getBoundingClientRect(); return [a, hex(r.x), hex(r.y), hex(r.width), hex(r.height)]; }));
  el.style.cssText = "";
  await part("fused.svgPoint", () => list(103, 100, () => { const m = svg.createSVGMatrix(), a = six(); ["a", "b", "c", "d", "e", "f"].forEach((k, i) => { m[k] = a[i]; }); const p = svg.createSVGPoint(); p.x = any(-9, 9); p.y = any(-9, 9); const q = p.matrixTransform(m); return [a, p.x, p.y, hex(q.x), hex(q.y)]; }));
  await part("fused.audio", async () => { const c = new OfflineAudioContext(1, 1280, 44100), o = c.createOscillator(), f = c.createBiquadFilter(), g = c.createGain(); o.frequency.value = 997; f.frequency.value = 1234.5; g.gain.setValueAtTime(0.3, 0); g.gain.linearRampToValueAtTime(0.9, 0.02); o.connect(f).connect(g).connect(c.destination); o.start(); const d = (await c.startRendering()).getChannelData(0), r = []; for (let i = 0; i < 1280; i += 17) r.push(hex(d[i])); return r; });
  await part("fused.wasm", () => { const v = []; start(104); for (let i = 0; i < 60; i++) { const a = any(-9, 9), b = any(-9, 9), c = any(-9, 9); v.push(hex(a * b + c), hex(Math.fround(Math.fround(a) * Math.fround(b) + Math.fround(c)))); } return v; });
  // lengths of paths
  const path = document.createElementNS(svg.namespaceURI, "path"); svg.append(path);
  await part("path.arc", () => list(80, 150, () => { const a = [rnd(1, 90), rnd(1, 90), rnd(0, 180), rnd(-90, 90), rnd(-90, 90)]; path.setAttribute("d", `M0 0 A ${a[0]} ${a[1]} ${a[2]} 1 1 ${a[3]} ${a[4]}`); const n = path.getTotalLength(), p = path.getPointAtLength(n / 3); return [...a, hex(n), hex(p.x), hex(p.y)]; }));
  await part("path.curve", () => list(81, 150, () => { const a = [0, 0, 0, 0, 0, 0].map(() => rnd(-90, 90)); path.setAttribute("d", `M0 0 C ${a.join(" ")}`); const n = path.getTotalLength(), p = path.getPointAtLength(n / 3); return [...a, hex(n), hex(p.x), hex(p.y)]; }));
  await part("path.shapes", () => list(82, 60, () => { const c = document.createElementNS(svg.namespaceURI, "ellipse"), a = [rnd(1, 90), rnd(1, 90)]; c.setAttribute("rx", a[0]); c.setAttribute("ry", a[1]); svg.append(c); const r = [...a, hex(c.getTotalLength())]; c.remove(); return r; }));
  await part("canvas.arc", () => { const g = document.createElement("canvas").getContext("2d"); return list(83, 100, () => { const p = new Path2D(), a = [rnd(-6, 6), rnd(-6, 6), rnd(5, 60)]; p.arc(70, 70, a[2], a[0], a[1]); p.closePath(); let h = 0; for (let i = 0; i < 64; i++) h = h * 31 + (g.isPointInPath(p, 10 + (i * 37) % 121, 10 + (i * 53) % 119) ? 1 : 0) | 0; return [...a, h]; }); });
  await part("animation", () => list(84, 60, () => { const a = [rnd(0, 1), rnd(-1, 2), rnd(0, 1), rnd(-1, 2)], t = el.animate([{ width: "0px" }, { width: "1000000px" }], { duration: 1000, easing: `cubic-bezier(${a})` }); t.pause(); t.currentTime = 377; const v = getComputedStyle(el).width, q = t.effect.getComputedTiming().progress; t.cancel(); return [...a, v, hex(q)]; }));
  await part("rotate3d", () => list(85, 100, () => { const a = rnd(-300, 300), b = rnd(-300, 300), t = el.animate([{ transform: `rotate3d(1, 2, 3, ${a}deg) scale(1048576)` }, { transform: `rotate3d(3, 1, 2, ${b}deg) scale(1048576)` }], { duration: 1000 }); t.pause(); t.currentTime = 377; const v = getComputedStyle(el).transform; t.cancel(); return [a, b, v]; }));
  // constant expressions of a shader
  await part("shader", () => { const g = document.createElement("canvas").getContext("webgl"); if (!g) return "no webgl"; const x = g.getExtension("WEBGL_debug_shaders"); const fn = ["sin", "cos", "tan", "asin", "acos", "atan", "exp", "log", "exp2", "log2", "sqrt", "inversesqrt"], r = {};
    for (const f of fn) { start(90); let body = ""; for (let i = 0; i < 40; i++) { const v = f === "asin" || f === "acos" ? rnd(-1, 1) : f === "log" || f === "log2" || f === "sqrt" || f === "inversesqrt" ? rnd(0.01, 20) : rnd(-6, 6); body += `gl_FragColor[${i % 4}] += ${f}(${v.toFixed(6)});\n`; } const sh = g.createShader(g.FRAGMENT_SHADER); g.shaderSource(sh, `precision highp float; void main() { gl_FragColor = vec4(0.0);\n${body}}`); g.compileShader(sh); r[f] = [...(x ? x.getTranslatedShaderSource(sh) : g.getShaderInfoLog(sh) || "no text").matchAll(/=\s*([^;=]+);/g)].map(m => m[1].replace(/.*\+\s*/, "").trim()).join(" "); }
    start(91); let body = ""; for (let i = 0; i < 40; i++) body += `gl_FragColor[${i % 4}] += pow(${rnd(0.01, 9).toFixed(6)}, ${rnd(-3, 3).toFixed(6)}) + atan(${rnd(-9, 9).toFixed(6)}, ${rnd(-9, 9).toFixed(6)});\n`; const sh = g.createShader(g.FRAGMENT_SHADER); g.shaderSource(sh, `precision highp float; void main() { gl_FragColor = vec4(0.0);\n${body}}`); g.compileShader(sh); r.two = x ? [...x.getTranslatedShaderSource(sh).matchAll(/=\s*([^;=]+);/g)].map(m => m[1].trim()).join(" ") : "no text"; return r; });
  // short sums for the comparison
  out.sums = {}; for (const [n, v] of Object.entries(out)) if (n !== "sums") { const b = new TextEncoder().encode(JSON.stringify(v)); let h = 0xcbf29ce484222325n; for (const c of b) h = ((h ^ BigInt(c)) * 0x100000001b3n) & M; out.sums[n] = h.toString(16).padStart(16, "0"); }
  return out;
})()
