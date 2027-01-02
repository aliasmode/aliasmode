(async () => { const root = await navigator.storage.getDirectory(); const t = async (f) => { try { const r = await f(); return r === undefined ? "ok" : r; } catch (e) { return e.name + ": " + String(e.message).slice(0, 90); } };
  const list = async (d) => { const a = []; for await (const k of d.keys()) a.push(k); return a.sort().join(" ; "); };
  const s = await root.getDirectoryHandle("s", { create: true }), o = {}; await fetch("/r/before", { method: "POST", body: "1" }).catch(() => 0);
  o.sub = await t(async () => { const h = await s.getFileHandle("o", { create: true }); await h.move("p:"); return h.name + " -> " + await list(s); });
  o.root = await t(async () => { const h = await root.getFileHandle("o", { create: true }); await h.move("p:"); return h.name + " -> " + await list(root); });
  return o; })()
