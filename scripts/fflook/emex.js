(async () => {
  const out = {}, lim = (p) => Promise.race([p, new Promise((r) => setTimeout(() => r("late"), 4000))]);
  const sys = ["org.w3.clearkey", "com.widevine.alpha", "com.widevine.alpha.experiment", "com.microsoft.playready", "com.microsoft.playready.recommendation", "com.microsoft.playready.recommendation.3000", "com.microsoft.playready.hardware", "com.apple.fps", "com.apple.fps.1_0"];
  const V = ['video/mp4; codecs="avc1.42E01E"', 'video/mp4; codecs="hvc1.1.6.L93.B0"', 'video/mp4; codecs="dvh1.05.06"', 'video/mp4; codecs="av01.0.04M.08"', 'video/webm; codecs="vp9"'], A = ['audio/mp4; codecs="mp4a.40.2"', 'audio/mp4; codecs="ec-3"', 'audio/webm; codecs="opus"'];
  const ask = async (k, c) => { try { const a = await lim(navigator.requestMediaKeySystemAccess(k, [c])); if (a === "late") return a; const g = a.getConfiguration(); return [g.distinctiveIdentifier, g.persistentState, (g.sessionTypes || []).join("+"), (g.videoCapabilities || []).map((v) => v.robustness + "/" + v.encryptionScheme).join()].join(); } catch (e) { return e.name; } };
  for (const k of sys) {
    for (const v of V) out[k + " " + v.slice(6, 40)] = await ask(k, { initDataTypes: ["cenc", "webm", "keyids"], videoCapabilities: [{ contentType: v }] });
    for (const v of A) out[k + " " + v.slice(6, 40)] = await ask(k, { audioCapabilities: [{ contentType: v }] });
    for (const [n, x] of [["pers", { persistentState: "required" }], ["lic", { persistentState: "required", sessionTypes: ["persistent-license"] }], ["dist", { distinctiveIdentifier: "required" }], ["cbcs", {}], ["hw", {}], ["hw150", {}], ["sw", {}]]) out[k + " " + n] = await ask(k, { ...x, videoCapabilities: [{ contentType: V[0], ...(n === "cbcs" ? { encryptionScheme: "cbcs" } : n === "hw" ? { robustness: "HW_SECURE_ALL" } : n === "hw150" ? { robustness: "3000" } : n === "sw" ? { robustness: "SW_SECURE_DECODE" } : {}) }] });
    for (const h of ["", "1.0", "2.2"]) out[k + " hdcp" + h] = await (async () => { try { const a = await lim(navigator.requestMediaKeySystemAccess(k, [{ videoCapabilities: [{ contentType: V[0] }] }])); const m = await lim(a.createMediaKeys()); if (!m.getStatusForPolicy) return "absent"; return await lim(m.getStatusForPolicy(h ? { minHdcpVersion: h } : {})); } catch (e) { return e.name + ":" + String(e.message).slice(0, 60); } })();
  }
  return out;
})()
