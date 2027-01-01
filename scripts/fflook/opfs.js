(async () => {
  const o = {}, d = await navigator.storage.getDirectory();
  for (const x of ["zip", "gz", "ts", "heic", "avi", "7z", "rar", "csv", "md", "msi", "exe", "docx"]) { try { const h = await d.getFileHandle("a." + x, { create: true }); const w = await h.createWritable(); await w.write("x"); await w.close(); o[x] = (await h.getFile()).type; } catch (e) { o[x] = e.name; } }
  return o;
})()
