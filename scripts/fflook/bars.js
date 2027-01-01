(async ([shot, height]) => {
  const pixels = async (url) => {
    const image = new Image(); image.src = url; await image.decode();
    const canvas = document.createElement("canvas"), paint = canvas.getContext("2d");
    canvas.width = 90; canvas.height = 80; paint.imageSmoothingEnabled = false; paint.drawImage(image, 0, 0, 90, 80);
    const {data} = paint.getImageData(0, 0, 90, 80);
    return (x, y) => { const [red, , blue] = data.subarray((y * 90 + x) * 4); return red === blue ? red : `${red}.${blue}`; };
  };
  const run = (values) => values.reduce((runs, value) => {
    if (runs.at(-1)?.[0] === value) runs.at(-1)[1]++; else runs.push([value, 1]); return runs; }, []).map(([value, times]) => `${value}x${times}`).join(" ");
  const row = (at, y, from = 75) => run(Array.from({length: 90 - from}, (_, i) => at(from + i, y)));
  if (shot) return row(await pixels(shot), height);
  const r = {};
  for (const style of ["scrollbar-width:auto", "scrollbar-width:thin", "scrollbar-color:red blue", "color-scheme:dark"]) {
    const box = `<div xmlns="http://www.w3.org/1999/xhtml" style="width:90px;height:80px;overflow:scroll;${style}"><div style="width:200px;height:300px"></div></div>`;
    const at = await pixels("data:image/svg+xml," + encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="90" height="80"><foreignObject width="100%" height="100%">${box}</foreignObject></svg>`));
    r[style.split(":")[1]] = {across: row(at, 30, style.endsWith("thin") ? 80 : 75), down: run(Array.from({length: 80}, (_, y) => at(82, y)))};
  }
  return r;
})([null,0])
