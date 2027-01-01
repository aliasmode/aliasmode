(async () => {
  const o = {}, t = async (k, f, ms = 5000) => { try { const v = await Promise.race([f(), new Promise((r) => setTimeout(() => r("no answer"), ms))]); o[k] = v === undefined ? "undefined" : v; } catch (e) { o[k] = `${e && e.name}: ${e && e.message}`.slice(0, 160); } };
  const n = navigator;
  await t("cpuPerformance", () => n.cpuPerformance);
  await t("bluetooth", () => n.bluetooth ? n.bluetooth.getAvailability() : "none");
  await t("uvpaa", () => PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable());
  await t("clientCaps", async () => JSON.stringify(await PublicKeyCredential.getClientCapabilities()));
  await t("ml", () => typeof n.ml);
  for (const d of ["cpu", "gpu", "npu"]) await t("ml " + d, async () => { const c = await n.ml.createContext({ deviceType: d }); return JSON.stringify([c.accelerated, c.opSupportLimits && c.opSupportLimits()]).slice(0, 3000); });
  await t("pressure sources", () => typeof PressureObserver === "undefined" ? "none" : JSON.stringify(PressureObserver.knownSources));
  await t("pressure", async () => { const a = []; let e = null; const p = new PressureObserver((r) => r.forEach((x) => a.push(Object.keys(x.toJSON ? x.toJSON() : x).join() + " " + x.source))); await p.observe("cpu", { sampleInterval: 500 }); await new Promise((r) => setTimeout(r, 2600)); p.disconnect(); return a.length ? a[0] : "no record"; });
  const raf = (ctx) => new Promise((r) => { const a = []; const f = (x) => { a.push(x); a.length < 50 ? ctx.requestAnimationFrame(f) : r(a); }; ctx.requestAnimationFrame(f); });
  const med = (a) => { const d = a.slice(1).map((x, i) => x - a[i]).sort((x, y) => x - y); return +d[d.length >> 1].toFixed(1); };
  await t("raf", async () => med(await raf(window)));
  await t("raf worker", () => new Promise((r) => { const w = new Worker(URL.createObjectURL(new Blob([`const a=[];const f=x=>{a.push(x);a.length<50?requestAnimationFrame(f):postMessage(a)};try{requestAnimationFrame(f)}catch(e){postMessage(e.name)}`]))); w.onmessage = (e) => r(typeof e.data === "string" ? e.data : med(e.data)); }));
  await t("touch", () => [n.maxTouchPoints, matchMedia("(pointer:fine)").matches, matchMedia("(any-pointer:coarse)").matches, matchMedia("(any-hover:hover)").matches].join());
  const A = window.AudioContext;
  await t("audio", async () => { const r = []; for (const l of ["interactive", "balanced", "playback", 0, 0.03, 0.2]) for (const s of [undefined, 44100, 96000, 8000]) { const c = new A({ latencyHint: l, ...(s ? { sampleRate: s } : {}) }); r.push([l, s || "-", c.sampleRate, +(c.baseLatency || 0).toFixed(5), c.destination.maxChannelCount, c.state].join(" ")); await c.close(); } return r.join("; "); });
  await t("audio more", async () => { const c = new A(); const r = [Object.keys(A.prototype).join(), typeof c.playbackStats, typeof c.playoutStats, typeof c.renderQuantumSize, c.renderQuantumSize]; await c.close(); return r.join("|"); });
  await t("gamepads", () => n.getGamepads().length);
  await t("hid", async () => n.hid ? (await n.hid.getDevices()).length : "none");
  await t("serial", async () => n.serial ? (await n.serial.getPorts()).length : "none");
  await t("usb", async () => n.usb ? (await n.usb.getDevices()).length : "none");
  await t("keyboard", async () => n.keyboard ? (await n.keyboard.getLayoutMap()).size : "none");
  await t("posture", () => n.devicePosture ? n.devicePosture.type : "none");
  return o;
})()
