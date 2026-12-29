(async () => {
  // Widths that depend on the average character of a font: text fields, a missing letter, the units of CSS
  const out = [], kinds = [], add = (k, v) => { kinds.push(k); out.push(Math.round(v * 10000) / 10000); };
  const box = document.createElement("div"); document.body.append(box); const x = document.createElement("canvas").getContext("2d");
  const FONTS = ['"Apple Color Emoji"', '"Apple Color Emoji", Arial', 'Arial, "Apple Color Emoji"', "Times", "Helvetica", "system-ui", "Menlo"];
  for (const f of FONTS) for (const w of ["normal", "bold"]) for (const s of [9, 13.3333, 16, 20, 23, 32, 100]) {
    const font = `${w} ${s}px ${f}`;
    for (const [n, h] of [["field", '<input style="padding:0;border:0">'], ["field size=5", '<input size=5 style="padding:0;border:0">'], ["area", '<textarea style="padding:0;border:0"></textarea>'], ["area cols=3", '<textarea cols=3 style="padding:0;border:0"></textarea>']]) { box.innerHTML = h; box.firstChild.style.font = font; add(`${font} ${n}`, box.firstChild.getBoundingClientRect().width); }
    for (const [n, t] of [["missing", "\u{1FAFF}"], ["missing2", "\u{10FFFD}"], ["face", "\u{1F600}"], ["nbsp", "\u00a0"], ["zero", "0"]]) { box.innerHTML = "<span></span>"; box.firstChild.style.font = font; box.firstChild.textContent = t; add(`${font} span ${n}`, box.firstChild.getBoundingClientRect().width); x.font = font; add(`${font} canvas ${n}`, x.measureText(t).width); }
    for (const u of ["ch", "ic", "ex", "cap", "rch"]) { box.innerHTML = `<i style="display:block;width:10${u}"></i>`; box.firstChild.style.font = font; add(`${font} ${u}`, box.firstChild.getBoundingClientRect().width); }
  }
  box.remove(); return { ua: navigator.userAgent, out, kinds };
})()
