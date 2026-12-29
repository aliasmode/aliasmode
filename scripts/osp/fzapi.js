(async () => {
  // Every function and property of every interface, asked in a wrong way: the shape, the text of the error and the lines of its stack.
  const self_ = globalThis, out = [], kinds = [], seen = new Set();
  const crc = (t) => { let c = ~0 >>> 0; for (let i = 0; i < t.length; i++) { c ^= t.charCodeAt(i); for (let k = 0; k < 16; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; } return (~c >>> 0).toString(16).padStart(8, "0"); };
  const say = (v) => { try { if (v === null || v === undefined || typeof v === "number" || typeof v === "boolean") return String(v); if (typeof v === "string") return "s" + v.slice(0, 60); return typeof v + Object.prototype.toString.call(v); } catch (e) { return "x" + e; } };
  const err = (e) => { try { return (e && e.name) + ":" + (e && e.message) + ":" + String(e && e.stack || "").split("\n").length; } catch (x) { return "?" + x; } };
  const tryIt = (f) => { try { const r = f(); if (r && typeof r.then === "function") { r.then(() => {}, () => {}); return "promise"; } return "ok " + say(r); } catch (e) { return err(e); } };
  const SKIP = /^(close|print|alert|confirm|prompt|open|stop|focus|blur|moveTo|moveBy|resizeTo|resizeBy|requestFileSystem|webkitRequestFileSystem|showOpenFilePicker|showSaveFilePicker|showDirectoryPicker|captureEvents|releaseEvents|find|getScreenDetails|queryLocalFonts|launchQueue|dump|fetch|fetchLater|postMessage|reportError|queueMicrotask|setTimeout|setInterval|clearTimeout|clearInterval|requestIdleCallback|requestAnimationFrame|cancelAnimationFrame|cancelIdleCallback|scroll|scrollTo|scrollBy|debugger|credentialless)$/;
  const put = (k, v) => { out.push(crc(v)); kinds.push(k + " " + v.slice(0, 900)); };
  const look = (path, o, calls) => {
    if (!o || seen.has(o)) return; seen.add(o); let names; try { names = Reflect.ownKeys(o); } catch (e) { return; }
    put(path + " keys", names.map(String).join());
    for (const n of names) { const p = path + "." + String(n); let d; try { d = Object.getOwnPropertyDescriptor(o, n); } catch (e) { put(p, err(e)); continue; } if (!d) continue;
      const v = [d.enumerable, d.configurable, d.writable]; for (const k of ["get", "set", "value"]) { const f = d[k]; if (typeof f !== "function") { if (k === "value" && d.value !== undefined) v.push(say(f)); continue; }
        let src = ""; try { src = Function.prototype.toString.call(f); } catch (e) { src = err(e); } v.push(k, f.name, f.length, src.length < 200 ? src : src.length, Reflect.ownKeys(f).map(String).sort().join(), "prototype" in f);
        if (calls && !SKIP.test(String(n)) && n !== "constructor") { v.push(tryIt(() => Reflect.apply(f, {}, []))); v.push(tryIt(() => Reflect.apply(f, null, k === "set" ? [1] : []))); v.push(tryIt(() => Reflect.apply(f, Object.create(o), k === "set" ? ["x"] : [{}, {}]))); v.push(tryIt(() => new f())); } }
      put(p, v.join("|")); }
  };
  const names = Object.getOwnPropertyNames(self_).sort();
  for (const n of names) { const d = Object.getOwnPropertyDescriptor(self_, n); if (!d || typeof d.value !== "function" || !d.value.prototype || SKIP.test(n)) continue; const C = d.value; look(n, C, true); look(n + ".prototype", C.prototype, true); put(n + "()", tryIt(() => C()) + "|" + tryIt(() => new C()) + "|" + (/^(Worker|SharedWorker|WebSocket|EventSource|RTCPeerConnection|webkitRTCPeerConnection|Notification|AudioContext|webkitAudioContext|WebTransport|PaymentRequest)$/.test(n) ? "" : tryIt(() => new C({}, {})))); }
  for (const n of ["navigator", "screen", "history", "location", "document", "performance", "crypto", "indexedDB", "caches", "localStorage", "customElements", "visualViewport", "external", "chrome", "trustedTypes", "scheduler", "navigation", "styleMedia", "speechSynthesis", "CSS", "Intl", "WebAssembly", "Reflect", "Atomics", "Math", "JSON", "console"]) { let o; try { o = self_[n]; } catch (e) { continue; } look(n, o, !/location|document|history|navigation|console|speech|chrome|localStorage/.test(n)); }
  look("window", self_, false); const f = document.createElement("iframe"); document.body.append(f); const w = f.contentWindow; for (const n of ["Navigator", "Screen", "HTMLElement", "Function", "Object"]) look("frame." + n, w[n].prototype, true); f.remove(); put("gone", tryIt(() => w.navigator.userAgent) + tryIt(() => w.screen.width) + tryIt(() => w.innerWidth) + tryIt(() => w.devicePixelRatio));
  await new Promise(r => setTimeout(r, 300)); return { out, kinds };
})()
