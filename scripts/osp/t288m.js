(async () => {
  const all = (1n << 64n) - 1n, one = new Float64Array(1), bits = new BigUint64Array(one.buffer), result = {}; let row;
  const next = () => { row ^= (row << 13n) & all; row ^= row >> 7n; row ^= (row << 17n) & all; return Number(row >> 44n) / 2 ** 20; };
  const at = (low, high) => low + (high - low) * next(), hex = (...values) => values.map((v) => { one[0] = v; return bits[0].toString(16); }).join();
  const box = document.body.appendChild(document.createElement("i")), canvas = document.createElement("canvas").getContext("2d");
  const svg = document.body.appendChild(document.createElementNS("http://www.w3.org/2000/svg", "svg")), matrix = (m) => hex(m.a, m.b, m.c, m.d);
  svg.innerHTML = '<path id="line"/><text font-size="10"><textPath href="#line">i</textPath></text>';
  const [line, text] = svg.children, draw = () => line.setAttribute("d", `M0 0 L${at(-90, 90)} ${at(-90, 90)}`);
  // CSS writes six digits. The rest of a large multiple has the last bits.
  const length = (x) => { box.style.width = `calc(1px * rem(${x}, 4096))`; return parseFloat(box.style.width.slice(5)); };
  const angle = (x) => { box.style.rotate = `calc(rem(${x}, 4096deg))`; return parseFloat(box.style.rotate.slice(5)); };
  const color = (x) => { box.style.color = x; return getComputedStyle(box).color; };
  const read = {
    sin: [1, 200, () => length(`sin(${at(-8, 8)}) * ${2 ** 56}`)],
    cos: [5, 200, () => length(`cos(${at(-4e9, 4e9)}) * ${2 ** 56}`)],
    tan: [6, 50, () => length(`tan(${at(-1.5, 1.5)}) * ${2 ** 53}`)],
    exp: [8, 400, () => length(`exp(${at(-3, 3)}) * ${2 ** 53}`)],
    hypot: [14, 40, () => length(`hypot(${at(-20, 20)}, ${at(-20, 20)}, ${at(-20, 20)}) * ${2 ** 49}`)],
    asin: [16, 40, () => angle(`asin(${at(-1, 1)}) * ${2 ** 48}`)],
    acos: [17, 40, () => angle(`acos(${at(-1, 1)}) * ${2 ** 47}`)],
    atan: [18, 40, () => angle(`atan(${at(-6, 6)}) * ${2 ** 47}`)],
    rotate: [50, 400, () => matrix(new DOMMatrix().rotate(at(-400, 400)))],
    skew: [55, 50, () => hex(new DOMMatrix().skewX(at(-89, 89)).c)],
    canvas: [58, 400, () => { canvas.resetTransform(); canvas.rotate(at(-8, 8)); return matrix(canvas.getTransform()); }],
    svg: [59, 100, () => matrix(svg.createSVGMatrix().rotate(at(-400, 400)))],
    line: [110, 400, () => { draw(); const p = line.getPointAtLength(line.getTotalLength() / 3); return hex(p.x, p.y); }],
    letters: [111, 400, () => { draw(); return hex(text.getRotationOfChar(0)); }],
    arc: [112, 400, () => { const flag = () => Math.round(at(0, 1)); line.setAttribute("d",
        `M0 0 A${at(9, 90)} ${at(9, 90)} ${at(0, 360)} ${flag()} ${flag()} ${at(-90, 90)} ${at(-90, 90)}`);
      const b = line.getBBox(); return hex(b.x, b.y, b.width, b.height); }],
    pointer: [64, 100, () => { const e = new PointerEvent("pointermove", { tiltX: Math.round(at(-89, 89)), tiltY: Math.round(at(-89, 89)) });
      return hex(e.altitudeAngle, e.azimuthAngle); }],
    hue: [75, 150, () => color(`lch(from lab(50 ${at(-90, 90)} ${at(-90, 90)}) l c rem(h * 4096, 1))`)],
    polar: [76, 150, () => color(`lab(from lch(50 ${at(1, 99)} ${at(0, 360)}) l rem(a * 16384, 1) rem(b * 16384, 1))`)],
    spaces: [74, 100, () => { const c = [0, 0, 0].map(() => Math.round(at(0, 255)) / 256).join(" ");
      return ["display-p3", "a98-rgb", "prophoto-rgb", "rec2020"].map((space) =>
        color(`color(from color(${space} ${c}) srgb rem(r * 16384, 1) rem(g * 16384, 1) rem(b * 16384, 1))`)); }],
  };
  for (const [name, [start, count, value]] of Object.entries(read)) {
    row = 88172645463325252n + BigInt(start); for (let i = 0; i < 9; i++) next();
    const text = new TextEncoder().encode(Array.from({ length: count }, value).join("\n"));
    result[name] = [...new Uint8Array(await crypto.subtle.digest("SHA-256", text), 0, 4)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  // Fingerprint Pro reads this one.
  box.style.width = "calc(1px * sin(66911823500 * (36781 / -0.55 * cos(-30780.497322536891))))"; result.known = box.style.width;
  // The power function of Windows does not give the nearest number here.
  result.power = color("color(from rgb(8 48 33) srgb-linear rem(r * 16384, 1) rem(g * 16384, 1) rem(b * 16384, 1))").slice(18, -1);
  result.architecture = (await navigator.userAgentData?.getHighEntropyValues(["architecture"]))?.architecture;
  return result;
})()
