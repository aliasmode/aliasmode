(async () => {
  const o = {}, cx = document.createElement("canvas").getContext("2d"), T = "mmMWwli10@#&\u00e9 fiAV";
  const fams = "Arial|Segoe UI|Calibri|Candara|Corbel|Bahnschrift|Sitka Text|Sitka Small|Segoe UI Variable Text|Yu Gothic|Yu Gothic UI|Franklin Gothic|Cambria|Cambria Math|Impact|Comic Sans MS|MS Gothic|Courier New|Microsoft JhengHei|Microsoft YaHei|Malgun Gothic|Nirmala UI|Lucida Console|Times New Roman|Verdana|Tahoma|Georgia|Consolas|Segoe Print|Palatino Linotype|Trebuchet MS|Leelawadee UI|SimSun|Symbol|Segoe UI Symbol|Segoe UI Emoji".split("|");
  const w = (font, st, t) => { cx.font = "10px monospace"; cx.fontStretch = "normal"; cx.font = font; if (st) cx.fontStretch = st; const r = +cx.measureText(t || T).width.toFixed(3); cx.fontStretch = "normal"; return r; };
  // weights and slants, run-length coded
  const rle = (a) => { const r = []; for (const [k, v] of a) { const l = r[r.length - 1]; if (l && l[1] === v) continue; r.push([k, v]); } return r; };
  const W = []; for (let i = 0; i <= 1000; i += 25) W.push(Math.max(1, i));
  o.weights = {}; for (const f of fams) { o.weights[f] = {}; for (const s of ["normal", "italic", "oblique", "oblique 20deg"]) o.weights[f][s] = rle(W.map((x) => [x, w(`${s} ${x} 100px "${f}"`)])); }
  o.stretch = {}; for (const f of ["Arial", "Bahnschrift", "Impact", "Segoe UI"]) { o.stretch[f] = {}; for (const s of ["ultra-condensed", "extra-condensed", "condensed", "semi-condensed", "normal", "semi-expanded", "expanded", "extra-expanded", "ultra-expanded"]) o.stretch[f][s] = [w(`100px "${f}"`, s), w(`bold 100px "${f}"`, s), w(`italic 100px "${f}"`, s)]; }
  // sizes: widths, boxes, line heights, fields
  const S = [8, 9, 10, 11, 12, 13, 13.333, 14, 15, 16, 17, 18, 19, 20, 21, 22, 24, 26, 28, 30, 32, 36, 40, 48, 56, 64, 72, 96, 128, 200];
  o.sizes = {}; document.body.innerHTML = "<div id=h style='position:absolute;left:0;top:0;white-space:nowrap'></div>"; const h = document.getElementById("h");
  for (const f of fams) o.sizes[f] = S.map((s) => { const a = w(`${s}px "${f}"`), b = w(`bold ${s}px "${f}"`); cx.font = `${s}px "${f}"`; const m = cx.measureText("Mgjx\u00c5"); h.style.font = `${s}px "${f}"`; h.textContent = T; const r = h.getBoundingClientRect(); return [a, b, m.fontBoundingBoxAscent, m.fontBoundingBoxDescent, m.actualBoundingBoxAscent, m.actualBoundingBoxDescent, m.actualBoundingBoxLeft, m.actualBoundingBoxRight, r.width, r.height].map((x) => +x.toFixed(3)).join(); });
  h.innerHTML = ""; o.fields = {};
  for (const f of fams) { const r = []; for (const css of [`13.333px "${f}"`, `bold 13.333px "${f}"`, `16px "${f}"`, `italic 16px "${f}"`, `20px "${f}"`]) { h.innerHTML = "<input><textarea></textarea><select><option>abc</select><button>Mg</button><input type=date><input type=number><fieldset><legend>x</legend></fieldset>"; for (const e of h.children) e.style.font = css; r.push([...h.children].map((e) => { const b = e.getBoundingClientRect(); return +b.width.toFixed(2) + "x" + +b.height.toFixed(2); }).join()); } o.fields[f] = r; }
  // vertical text and emphasis
  h.innerHTML = ""; o.vertical = {}; for (const f of ["Arial", "MS Gothic", "Yu Gothic", "SimSun", "Microsoft YaHei", "Segoe UI"]) { h.innerHTML = `<span style="writing-mode:vertical-rl;font:50px '${f}'">\u4e2d\u3002A\u30fc1</span><span style="writing-mode:vertical-rl;text-orientation:upright;font:50px '${f}'">\u4e2dAb</span><ruby style="font:50px '${f}'">\u4e2d<rt>zh</rt></ruby>`; o.vertical[f] = [...h.children].map((e) => { const b = e.getBoundingClientRect(); return +b.width.toFixed(2) + "x" + +b.height.toFixed(2); }).join(); }
  return o;
})()
