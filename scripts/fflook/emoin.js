(async () => { // The text field, the text area and the units of the emoji font: they show the average and the widest glyph of the font
  const o = {}, d = document.createElement("div"); document.body.append(d);
  for (const w of [400, 700]) for (const s of [12, 16, 20, 32, 48, 100, 200]) {
    const f = `font:${w} ${s}px 'Apple Color Emoji';padding:0;border:0;overflow:hidden`, u = (x) => `<i style="display:inline-block;${f};width:10${x}"></i>`;
    d.innerHTML = `<input style="${f}"><input size=1 style="${f}"><textarea cols=20 style="${f}"></textarea>` + ["ex", "ch", "cap", "ic", "em", "lh"].map(u).join("");
    o[`${w} ${s}`] = [...d.children].map((e) => +e.getBoundingClientRect().width.toFixed(3)); }
  return o;
})()
