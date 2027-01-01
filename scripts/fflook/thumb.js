(async () => {
(() => {
  // dl/thumbmarkjs_thumbmarkjs/package/dist/thumbmark.esm.js
  var e = 259200000;
  var t = "thumbmark";
  var n = "https://api.thumbmarkjs.com";
  var r = { exclude: [], include: [], stabilize: ["private", "iframe"], logging: true, collect_beacon: true, timeout: 5000, cache_api_call: true, cache_lifetime_in_ms: 0, performance: false, experimental: false, simple_request: false, property_name_factory: (e2) => `${t}_${e2}` };
  var o = { ...r };
  var i = { private: [{ exclude: ["canvas"], browsers: ["firefox", "safari>=17", "brave"] }, { exclude: ["audio"], browsers: ["samsungbrowser", "safari"] }, { exclude: ["fonts"], browsers: ["firefox"] }, { exclude: ["audio.sampleHash", "hardware.deviceMemory", "header.acceptLanguage.q", "system.hardwareConcurrency", "plugins"], browsers: ["brave"] }, { exclude: ["tls.extensions"], browsers: ["firefox", "chrome", "safari"] }, { exclude: ["header.acceptLanguage"], browsers: ["edge", "chrome"] }], iframe: [{ exclude: ["system.applePayVersion", "system.cookieEnabled"], browsers: ["safari"] }, { exclude: ["permissions"] }], vpn: [{ exclude: ["ip"] }], always: [{ exclude: ["speech"], browsers: ["brave", "firefox"] }] };
  var s = typeof window != "undefined" ? window.OfflineAudioContext || window.webkitOfflineAudioContext : null;
  function c(e2) {
    let t2 = 0;
    for (let n2 = 0;n2 < e2.length; ++n2)
      t2 += Math.abs(e2[n2]);
    return t2;
  }
  function l(e2, t2, n2) {
    if (e2.length === 1)
      return e2[0];
    if (e2.length === 3) {
      const r3 = e2[0].data, o3 = e2[1].data, a = e2[2].data, i2 = new Uint8ClampedArray(r3.length);
      for (let e3 = 0;e3 < r3.length; e3++) {
        const t3 = r3[e3], n3 = o3[e3], s2 = a[e3];
        i2[e3] = t3 === n3 || t3 === s2 ? t3 : n3 === s2 ? n3 : t3;
      }
      return new ImageData(i2, t2, n2);
    }
    let r2 = [];
    for (let t3 = 0;t3 < e2[0].data.length; t3++) {
      let n3 = [];
      for (let r3 = 0;r3 < e2.length; r3++)
        n3.push(e2[r3].data[t3]);
      r2.push(u(n3));
    }
    const o2 = new Uint8ClampedArray(r2);
    return new ImageData(o2, t2, n2);
  }
  function u(e2) {
    if (e2.length === 0)
      return 0;
    const t2 = {};
    for (const n3 of e2)
      t2[n3] = (t2[n3] || 0) + 1;
    let n2 = e2[0];
    for (const e3 in t2)
      t2[e3] > t2[n2] && (n2 = parseInt(e3, 10));
    return n2;
  }
  function d(e2) {
    return e2 ^= e2 >>> 16, e2 = Math.imul(e2, 2246822507), e2 ^= e2 >>> 13, e2 = Math.imul(e2, 3266489909), (e2 ^= e2 >>> 16) >>> 0;
  }
  var p = new Uint32Array([597399067, 2869860233, 951274213, 2716044179]);
  function m(e2, t2) {
    return e2 << t2 | e2 >>> 32 - t2;
  }
  function f(e2, t2 = 0) {
    if (t2 = t2 ? 0 | t2 : 0, typeof e2 == "string" && (e2 = function(e3) {
      if (typeof TextEncoder != "undefined")
        return new TextEncoder().encode(e3).buffer;
      const t3 = [];
      for (let n3 = 0;n3 < e3.length; n3++) {
        let r3 = e3.charCodeAt(n3);
        r3 < 128 ? t3.push(r3) : r3 < 2048 ? t3.push(192 | r3 >> 6, 128 | 63 & r3) : r3 < 55296 || r3 >= 57344 ? t3.push(224 | r3 >> 12, 128 | r3 >> 6 & 63, 128 | 63 & r3) : (n3++, r3 = 65536 + ((1023 & r3) << 10 | 1023 & e3.charCodeAt(n3)), t3.push(240 | r3 >> 18, 128 | r3 >> 12 & 63, 128 | r3 >> 6 & 63, 128 | 63 & r3));
      }
      return new Uint8Array(t3).buffer;
    }(e2)), !(e2 instanceof ArrayBuffer))
      throw new TypeError("Expected key to be ArrayBuffer or string");
    const n2 = new Uint32Array([t2, t2, t2, t2]);
    (function(e3, t3) {
      const n3 = e3.byteLength / 16 | 0, r3 = new Uint32Array(e3, 0, 4 * n3);
      for (let e4 = 0;e4 < n3; e4++) {
        const n4 = r3.subarray(4 * e4, 4 * (e4 + 1));
        n4[0] = Math.imul(n4[0], p[0]), n4[0] = m(n4[0], 15), n4[0] = Math.imul(n4[0], p[1]), t3[0] = t3[0] ^ n4[0], t3[0] = m(t3[0], 19), t3[0] = t3[0] + t3[1], t3[0] = Math.imul(t3[0], 5) + 1444728091, n4[1] = Math.imul(n4[1], p[1]), n4[1] = m(n4[1], 16), n4[1] = Math.imul(n4[1], p[2]), t3[1] = t3[1] ^ n4[1], t3[1] = m(t3[1], 17), t3[1] = t3[1] + t3[2], t3[1] = Math.imul(t3[1], 5) + 197830471, n4[2] = Math.imul(n4[2], p[2]), n4[2] = m(n4[2], 17), n4[2] = Math.imul(n4[2], p[3]), t3[2] = t3[2] ^ n4[2], t3[2] = m(t3[2], 15), t3[2] = t3[2] + t3[3], t3[2] = Math.imul(t3[2], 5) + 2530024501, n4[3] = Math.imul(n4[3], p[3]), n4[3] = m(n4[3], 18), n4[3] = Math.imul(n4[3], p[0]), t3[3] = t3[3] ^ n4[3], t3[3] = m(t3[3], 13), t3[3] = t3[3] + t3[0], t3[3] = Math.imul(t3[3], 5) + 850148119;
      }
    })(e2, n2), function(e3, t3) {
      const n3 = e3.byteLength / 16 | 0, r3 = e3.byteLength % 16, o2 = new Uint32Array(4), a = new Uint8Array(e3, 16 * n3, r3);
      switch (r3) {
        case 15:
          o2[3] = o2[3] ^ a[14] << 16;
        case 14:
          o2[3] = o2[3] ^ a[13] << 8;
        case 13:
          o2[3] = o2[3] ^ (0 | a[12]), o2[3] = Math.imul(o2[3], p[3]), o2[3] = m(o2[3], 18), o2[3] = Math.imul(o2[3], p[0]), t3[3] = t3[3] ^ o2[3];
        case 12:
          o2[2] = o2[2] ^ a[11] << 24;
        case 11:
          o2[2] = o2[2] ^ a[10] << 16;
        case 10:
          o2[2] = o2[2] ^ a[9] << 8;
        case 9:
          o2[2] = o2[2] ^ (0 | a[8]), o2[2] = Math.imul(o2[2], p[2]), o2[2] = m(o2[2], 17), o2[2] = Math.imul(o2[2], p[3]), t3[2] = t3[2] ^ o2[2];
        case 8:
          o2[1] = o2[1] ^ a[7] << 24;
        case 7:
          o2[1] = o2[1] ^ a[6] << 16;
        case 6:
          o2[1] = o2[1] ^ a[5] << 8;
        case 5:
          o2[1] = o2[1] ^ (0 | a[4]), o2[1] = Math.imul(o2[1], p[1]), o2[1] = m(o2[1], 16), o2[1] = Math.imul(o2[1], p[2]), t3[1] = t3[1] ^ o2[1];
        case 4:
          o2[0] = o2[0] ^ a[3] << 24;
        case 3:
          o2[0] = o2[0] ^ a[2] << 16;
        case 2:
          o2[0] = o2[0] ^ a[1] << 8;
        case 1:
          o2[0] = o2[0] ^ (0 | a[0]), o2[0] = Math.imul(o2[0], p[0]), o2[0] = m(o2[0], 15), o2[0] = Math.imul(o2[0], p[1]), t3[0] = t3[0] ^ o2[0];
      }
    }(e2, n2), function(e3, t3) {
      t3[0] = t3[0] ^ e3.byteLength, t3[1] = t3[1] ^ e3.byteLength, t3[2] = t3[2] ^ e3.byteLength, t3[3] = t3[3] ^ e3.byteLength, t3[0] = t3[0] + t3[1] | 0, t3[0] = t3[0] + t3[2] | 0, t3[0] = t3[0] + t3[3] | 0, t3[1] = t3[1] + t3[0] | 0, t3[2] = t3[2] + t3[0] | 0, t3[3] = t3[3] + t3[0] | 0, t3[0] = d(t3[0]), t3[1] = d(t3[1]), t3[2] = d(t3[2]), t3[3] = d(t3[3]), t3[0] = t3[0] + t3[1] | 0, t3[0] = t3[0] + t3[2] | 0, t3[0] = t3[0] + t3[3] | 0, t3[1] = t3[1] + t3[0] | 0, t3[2] = t3[2] + t3[0] | 0, t3[3] = t3[3] + t3[0] | 0;
    }(e2, n2);
    const r2 = new Uint8Array(n2.buffer);
    return Array.from(r2).map((e3) => e3.toString(16).padStart(2, "0")).join("");
  }
  var h = 280;
  function g(e2, t2) {
    return new Promise((n2) => setTimeout(n2, e2, t2));
  }
  var v = ["Arial", "Arial Black", "Arial Narrow", "Arial Rounded MT", "Arimo", "Archivo", "Barlow", "Bebas Neue", "Bitter", "Bookman", "Calibri", "Cabin", "Candara", "Century", "Century Gothic", "Comic Sans MS", "Constantia", "Courier", "Courier New", "Crimson Text", "DM Mono", "DM Sans", "DM Serif Display", "DM Serif Text", "Dosis", "Droid Sans", "Exo", "Fira Code", "Fira Sans", "Franklin Gothic Medium", "Garamond", "Geneva", "Georgia", "Gill Sans", "Helvetica", "Impact", "Inconsolata", "Indie Flower", "Inter", "Josefin Sans", "Karla", "Lato", "Lexend", "Lucida Bright", "Lucida Console", "Lucida Sans Unicode", "Manrope", "Merriweather", "Merriweather Sans", "Montserrat", "Myriad", "Noto Sans", "Nunito", "Nunito Sans", "Open Sans", "Optima", "Orbitron", "Oswald", "Pacifico", "Palatino", "Perpetua", "PT Sans", "PT Serif", "Poppins", "Prompt", "Public Sans", "Quicksand", "Rajdhani", "Recursive", "Roboto", "Roboto Condensed", "Rockwell", "Rubik", "Segoe Print", "Segoe Script", "Segoe UI", "Sora", "Source Sans Pro", "Space Mono", "Tahoma", "Taviraj", "Times", "Times New Roman", "Titillium Web", "Trebuchet MS", "Ubuntu", "Varela Round", "Verdana", "Work Sans"];
  var w = ["monospace", "sans-serif", "serif"];
  function y(e2, t2) {
    return e2.font = `72px ${t2}`, e2.measureText("WwMmLli0Oo").width;
  }
  function b() {
    var e2;
    const t2 = document.createElement("canvas"), n2 = (e2 = t2.getContext("webgl")) !== null && e2 !== undefined ? e2 : t2.getContext("experimental-webgl");
    if (n2 && "getParameter" in n2)
      try {
        const e3 = (n2.getParameter(n2.VENDOR) || "").toString(), t3 = (n2.getParameter(n2.RENDERER) || "").toString();
        let r2 = { vendor: e3, renderer: t3, version: (n2.getParameter(n2.VERSION) || "").toString(), shadingLanguageVersion: (n2.getParameter(n2.SHADING_LANGUAGE_VERSION) || "").toString() };
        if (!t3.length || !e3.length) {
          const e4 = n2.getExtension("WEBGL_debug_renderer_info");
          if (e4) {
            const t4 = (n2.getParameter(e4.UNMASKED_VENDOR_WEBGL) || "").toString(), o2 = (n2.getParameter(e4.UNMASKED_RENDERER_WEBGL) || "").toString();
            t4 && (r2.vendorUnmasked = t4), o2 && (r2.rendererUnmasked = o2);
          }
        }
        return r2;
      } catch (e3) {}
    return "undefined";
  }
  function S() {
    const e2 = new Float32Array(1), t2 = new Uint8Array(e2.buffer);
    return e2[0] = 1 / 0, e2[0] = e2[0] - e2[0], t2[3];
  }
  var _ = (e2, t2, n2, r2) => {
    const o2 = (n2 - t2) / r2;
    let a = 0;
    for (let n3 = 0;n3 < r2; n3++) {
      a += e2(t2 + (n3 + 0.5) * o2);
    }
    return a * o2;
  };
  function x(e2, t2) {
    const n2 = {};
    return t2.forEach((t3) => {
      const r2 = function(e3) {
        if (e3.length === 0)
          return null;
        const t4 = {};
        e3.forEach((e4) => {
          const n4 = String(e4);
          t4[n4] = (t4[n4] || 0) + 1;
        });
        let n3 = e3[0], r3 = 1;
        return Object.keys(t4).forEach((e4) => {
          t4[e4] > r3 && (n3 = e4, r3 = t4[e4]);
        }), n3;
      }(e2.map((e3) => (t3 in e3) ? e3[t3] : undefined).filter((e3) => e3 !== undefined));
      r2 && (n2[t3] = r2);
    }), n2;
  }
  var E = ["accelerometer", "accessibility", "accessibility-events", "ambient-light-sensor", "background-fetch", "background-sync", "bluetooth", "camera", "clipboard-read", "clipboard-write", "device-info", "display-capture", "gyroscope", "geolocation", "local-fonts", "magnetometer", "microphone", "midi", "nfc", "notifications", "payment-handler", "persistent-storage", "push", "speaker", "storage-access", "top-level-storage-access", "window-management", "query"];
  var P = new Map;
  function k() {
    if (typeof navigator == "undefined")
      return { name: "unknown", version: "unknown" };
    const e2 = !!navigator.brave, t2 = (e2 ? "B|" : "N|") + navigator.userAgent, n2 = P.get(t2);
    if (n2)
      return n2;
    const r2 = [{ name: "Brave", detect: () => e2 }];
    let o2;
    for (const e3 of r2)
      if (e3.detect()) {
        const n3 = A(navigator.userAgent);
        return o2 = { name: e3.name, version: n3.version }, P.set(t2, o2), o2;
      }
    return o2 = A(navigator.userAgent), P.set(t2, o2), o2;
  }
  function A(e2) {
    var t2, n2, r2, o2, a, i2;
    const s2 = [/(?<name>SamsungBrowser)\/(?<version>\d+(?:\.\d+)+)/, /(?<name>EdgA|EdgiOS|Edg)\/(?<version>\d+(?:\.\d+)+)/, /(?<name>OPR|OPX)\/(?<version>\d+(?:\.\d+)+)/, /Opera[\s\/](?<version>\d+(?:\.\d+)+)/, /Opera Mini\/(?<version>\d+(?:\.\d+)+)/, /Opera Mobi\/(?<version>\d+(?:\.\d+)+)/, /(?<name>Vivaldi)\/(?<version>\d+(?:\.\d+)+)/, /(?<name>CriOS)\/(?<version>\d+(?:\.\d+)+)/, /(?<name>FxiOS)\/(?<version>\d+(?:\.\d+)+)/, /(?<name>Chrome|Chromium)\/(?<version>\d+(?:\.\d+)+)/, /(?<name>Firefox|Waterfox|Iceweasel|IceCat)\/(?<version>\d+(?:\.\d+)+)/, /Version\/(?<version1>[\d.]+).*Safari\/[\d.]+|(?<name>Safari)\/(?<version2>[\d.]+)/, /(?<name>MSIE|Trident|IEMobile).+?(?<version>\d+(?:\.\d+)+)/, /(?<name>[A-Za-z]+)\/(?<version>\d+(?:\.\d+)+)/], c2 = { edg: "Edge", edga: "Edge", edgios: "Edge", opr: "Opera", opx: "Opera", crios: "Chrome", fxios: "Firefox", samsung: "SamsungBrowser", vivaldi: "Vivaldi" };
    for (const l2 of s2) {
      const s3 = e2.match(l2);
      if (s3) {
        let e3 = (t2 = s3.groups) === null || t2 === undefined ? undefined : t2.name, u2 = ((n2 = s3.groups) === null || n2 === undefined ? undefined : n2.version) || ((r2 = s3.groups) === null || r2 === undefined ? undefined : r2.version1) || ((o2 = s3.groups) === null || o2 === undefined ? undefined : o2.version2);
        if (e3 || !((a = s3.groups) === null || a === undefined ? undefined : a.version1) && !((i2 = s3.groups) === null || i2 === undefined ? undefined : i2.version2) || (e3 = "Safari"), !e3 && l2.source.includes("Opera Mini") && (e3 = "Opera Mini"), !e3 && l2.source.includes("Opera Mobi") && (e3 = "Opera Mobi"), !e3 && l2.source.includes("Opera") && (e3 = "Opera"), !e3 && s3[1] && (e3 = s3[1]), !u2 && s3[2] && (u2 = s3[2]), e3) {
          return { name: c2[e3.toLowerCase()] || e3, version: u2 || "unknown" };
        }
      }
    }
    return { name: "unknown", version: "unknown" };
  }
  function C() {
    if (typeof navigator == "undefined" || !navigator.userAgent)
      return false;
    const e2 = navigator.userAgent;
    return /Mobi|Android|iPhone|iPod|IEMobile|Opera Mini|Opera Mobi|webOS|BlackBerry|Windows Phone/i.test(e2) && !/iPad/i.test(e2);
  }
  function M() {
    let e2 = [];
    const t2 = { "prefers-contrast": ["high", "more", "low", "less", "forced", "no-preference"], "any-hover": ["hover", "none"], "any-pointer": ["none", "coarse", "fine"], pointer: ["none", "coarse", "fine"], hover: ["hover", "none"], update: ["fast", "slow"], "inverted-colors": ["inverted", "none"], "prefers-reduced-motion": ["reduce", "no-preference"], "prefers-reduced-transparency": ["reduce", "no-preference"], scripting: ["none", "initial-only", "enabled"], "forced-colors": ["active", "none"] };
    return Object.keys(t2).forEach((n2) => {
      t2[n2].forEach((t3) => {
        matchMedia(`(${n2}: ${t3})`).matches && e2.push(`${n2}: ${t3}`);
      });
    }), e2;
  }
  function T() {
    if (window.location.protocol === "https:" && typeof window.ApplePaySession == "function")
      try {
        const e2 = window.ApplePaySession.supportsVersion;
        for (let t2 = 15;t2 > 0; t2--)
          if (e2(t2))
            return t2;
      } catch (e2) {
        return 0;
      }
    return 0;
  }
  var R = k().name !== "SamsungBrowser" ? 1 : 3;
  var O = k().name !== "Brave";
  var I = 137;
  var D = (() => {
    const e2 = new Float32Array(548), t2 = 2 * Math.PI / I;
    for (let n2 = 0;n2 < I; n2++) {
      const r2 = n2 * t2;
      e2[4 * n2] = 0, e2[4 * n2 + 1] = 0, e2[4 * n2 + 2] = 100 * Math.cos(r2), e2[4 * n2 + 3] = 50 * Math.sin(r2);
    }
    return e2;
  })();
  var B = null;
  function N() {
    try {
      if (typeof document == "undefined")
        return null;
      const e2 = document.createElement("canvas");
      e2.width = 200, e2.height = 100;
      const t2 = e2.getContext("webgl");
      if (!t2)
        return null;
      e2.addEventListener("webglcontextlost", (e3) => {
        e3.preventDefault(), B = null;
      }, { once: true });
      const n2 = t2.createShader(t2.VERTEX_SHADER), r2 = t2.createShader(t2.FRAGMENT_SHADER);
      if (!n2 || !r2)
        return null;
      if (t2.shaderSource(n2, `
    attribute vec2 position;
    void main() {
        gl_Position = vec4(position, 0.0, 1.0);
    }
`), t2.compileShader(n2), !t2.getShaderParameter(n2, t2.COMPILE_STATUS))
        return null;
      if (t2.shaderSource(r2, `
    precision mediump float;
    void main() {
        gl_FragColor = vec4(0.812, 0.195, 0.553, 0.921); // Set line color
    }
`), t2.compileShader(r2), !t2.getShaderParameter(r2, t2.COMPILE_STATUS))
        return null;
      const o2 = t2.createProgram();
      if (!o2)
        return null;
      if (t2.attachShader(o2, n2), t2.attachShader(o2, r2), t2.linkProgram(o2), !t2.getProgramParameter(o2, t2.LINK_STATUS))
        return null;
      const a = t2.createBuffer();
      return a ? (t2.bindBuffer(t2.ARRAY_BUFFER, a), t2.bufferData(t2.ARRAY_BUFFER, D, t2.STATIC_DRAW), t2.bindBuffer(t2.ARRAY_BUFFER, null), { canvas: e2, gl: t2, program: o2, buffer: a }) : null;
    } catch (e2) {
      return null;
    }
  }
  function j(e2) {
    const t2 = new Set;
    return function e(n2) {
      if (n2 && n2.toJSON && typeof n2.toJSON == "function" && (n2 = n2.toJSON()), n2 === undefined)
        return;
      if (typeof n2 == "number")
        return isFinite(n2) ? "" + n2 : "null";
      if (typeof n2 != "object")
        return JSON.stringify(n2);
      let r2, o2;
      if (Array.isArray(n2)) {
        for (o2 = "[", r2 = 0;r2 < n2.length; r2++)
          r2 && (o2 += ","), o2 += e(n2[r2]) || "null";
        return o2 + "]";
      }
      if (n2 === null)
        return "null";
      if (t2.has(n2))
        throw new TypeError("Converting circular structure to JSON");
      t2.add(n2);
      const a = Object.keys(n2).sort();
      for (o2 = "", r2 = 0;r2 < a.length; r2++) {
        const t3 = a[r2], i2 = e(n2[t3]);
        i2 && (o2 && (o2 += ","), o2 += JSON.stringify(t3) + ":" + i2);
      }
      return t2.delete(n2), "{" + o2 + "}";
    }(e2) || "";
  }
  var L = { audio: async function() {
    return s ? async function() {
      return new Promise((e2, t2) => {
        try {
          const t3 = new s(1, 5000, 44100), n2 = t3.createBufferSource(), r2 = t3.createOscillator();
          r2.frequency.value = 1000;
          const o2 = t3.createDynamicsCompressor();
          let a;
          o2.threshold.value = -50, o2.knee.value = 40, o2.ratio.value = 12, o2.attack.value = 0, o2.release.value = 0.2, r2.connect(o2), o2.connect(t3.destination), r2.start(), t3.oncomplete = (r3) => {
            a = r3.renderedBuffer.getChannelData(0), e2({ sampleHash: c(a), maxChannels: t3.destination.maxChannelCount, channelCountMode: n2.channelCountMode });
          }, t3.startRendering();
        } catch (e3) {
          t2(e3);
        }
      });
    }() : null;
  }, canvas: async function() {
    return new Promise((e2) => {
      const t2 = Array.from({ length: 3 }, () => function() {
        const e3 = document.createElement("canvas"), t3 = e3.getContext("2d");
        if (!t3)
          return null;
        e3.width = h, e3.height = 20;
        const n2 = t3.createLinearGradient(0, 0, e3.width, e3.height);
        n2.addColorStop(0, "red"), n2.addColorStop(1 / 6, "orange"), n2.addColorStop(2 / 6, "yellow"), n2.addColorStop(0.5, "green"), n2.addColorStop(4 / 6, "blue"), n2.addColorStop(5 / 6, "indigo"), n2.addColorStop(1, "violet"), t3.fillStyle = n2, t3.fillRect(0, 0, e3.width, e3.height);
        const r2 = "Random Text WMwmil10Oo";
        return t3.font = "23.123px Arial", t3.fillStyle = "black", t3.fillText(r2, -5, 15), t3.fillStyle = "rgba(0, 0, 255, 0.5)", t3.fillText(r2, -3.3, 17.7), t3.beginPath(), t3.moveTo(0, 0), t3.lineTo(2 * e3.width / 7, e3.height), t3.strokeStyle = "white", t3.lineWidth = 2, t3.stroke(), t3.getImageData(0, 0, e3.width, e3.height);
      }()).filter((e3) => e3 !== null);
      t2.length !== 0 ? e2({ commonPixelsHash: f(l(t2, h, 20).data.toString()).toString() }) : e2(null);
    });
  }, fonts: async function(e2) {
    return new Promise((e3) => {
      try {
        (async function(e4) {
          for (var t2;!document.body; )
            await g(50);
          const n2 = document.createElement("iframe");
          n2.setAttribute("frameBorder", "0");
          const r2 = n2.style;
          r2.setProperty("position", "fixed"), r2.setProperty("display", "block", "important"), r2.setProperty("visibility", "visible"), r2.setProperty("border", "0"), r2.setProperty("opacity", "0"), n2.src = "about:blank", document.body.appendChild(n2);
          const o2 = n2.contentDocument || ((t2 = n2.contentWindow) === null || t2 === undefined ? undefined : t2.document);
          if (!o2)
            throw new Error("Iframe document is not accessible");
          e4({ iframe: o2 }), setTimeout(() => {
            document.body.removeChild(n2);
          }, 0);
        })(async ({ iframe: t2 }) => {
          const n2 = t2.createElement("canvas").getContext("2d");
          if (!n2)
            return void e3(null);
          const r2 = w.map((e4) => y(n2, e4));
          let o2 = {};
          v.forEach((e4) => {
            const t3 = y(n2, e4);
            r2.includes(t3) || (o2[e4] = t3);
          }), e3(o2);
        });
      } catch (t2) {
        e3(null);
      }
    });
  }, hardware: function() {
    return new Promise((e2, t2) => {
      const n2 = navigator.deviceMemory !== undefined ? navigator.deviceMemory : 0, r2 = window.performance && window.performance.memory ? window.performance.memory : 0;
      e2({ videocard: b(), architecture: S(), deviceMemory: n2.toString() || "undefined", jsHeapSizeLimit: r2.jsHeapSizeLimit || 0 });
    });
  }, locales: function() {
    return new Promise((e2) => {
      e2({ languages: navigator.language, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone });
    });
  }, math: function() {
    return new Promise((e2) => {
      e2({ acos: Math.acos(0.5), asin: _(Math.asin, -1, 1, 97), cos: _(Math.cos, 0, Math.PI, 97), largeCos: Math.cos(100000000000000000000), largeSin: Math.sin(100000000000000000000), largeTan: Math.tan(100000000000000000000), sin: _(Math.sin, -Math.PI, Math.PI, 97), tan: _(Math.tan, 0, 2 * Math.PI, 97) });
    });
  }, permissions: async function(e2) {
    const t2 = (e2 == null ? undefined : e2.permissions_to_check) || E;
    return x(await Promise.all(Array.from({ length: 3 }, () => async function(e3) {
      const t3 = {};
      for (const n2 of e3)
        try {
          const e4 = await navigator.permissions.query({ name: n2 });
          t3[n2] = e4.state.toString();
        } catch (e4) {}
      return t3;
    }(t2))), t2);
  }, plugins: async function() {
    const e2 = [];
    if (navigator.plugins)
      for (let t2 = 0;t2 < navigator.plugins.length; t2++) {
        const n2 = navigator.plugins[t2];
        e2.push([n2.name, n2.filename, n2.description].join("|"));
      }
    return new Promise((t2) => {
      t2({ plugins: e2 });
    });
  }, screen: function() {
    return new Promise((e2) => {
      if (typeof matchMedia == "undefined" || typeof screen == "undefined")
        return void e2(null);
      const t2 = { is_touchscreen: navigator.maxTouchPoints > 0, maxTouchPoints: navigator.maxTouchPoints, colorDepth: screen.colorDepth, mediaMatches: M() };
      C() && navigator.maxTouchPoints > 0 && (t2.resolution = function() {
        const e3 = window.screen.width, t3 = window.screen.height, n2 = Math.max(e3, t3).toString(), r2 = Math.min(e3, t3).toString();
        return `${n2}x${r2}`;
      }()), e2(t2);
    });
  }, system: function() {
    return new Promise((e2) => {
      const t2 = k();
      e2({ platform: window.navigator.platform, productSub: navigator.productSub, product: navigator.product, useragent: navigator.userAgent, hardwareConcurrency: navigator.hardwareConcurrency, browser: { name: t2.name, version: t2.version }, mobile: C(), applePayVersion: T(), cookieEnabled: window.navigator.cookieEnabled });
    });
  }, webgl: async function() {
    const e2 = O ? (B || (B = N()), B) : N();
    if (!e2)
      return { webgl: "unsupported" };
    try {
      const t2 = Array.from({ length: R }, () => function(e3) {
        const { canvas: t3, gl: n2, program: r2, buffer: o2 } = e3;
        try {
          n2.useProgram(r2), n2.bindBuffer(n2.ARRAY_BUFFER, o2);
          const e4 = n2.getAttribLocation(r2, "position");
          n2.enableVertexAttribArray(e4), n2.vertexAttribPointer(e4, 2, n2.FLOAT, false, 0, 0), n2.viewport(0, 0, t3.width, t3.height), n2.clearColor(0, 0, 0, 1), n2.clear(n2.COLOR_BUFFER_BIT), n2.drawArrays(n2.LINES, 0, 274);
          const a = new Uint8ClampedArray(t3.width * t3.height * 4);
          return n2.readPixels(0, 0, t3.width, t3.height, n2.RGBA, n2.UNSIGNED_BYTE, a), new ImageData(a, t3.width, t3.height);
        } catch (e4) {
          return B = null, new ImageData(1, 1);
        } finally {
          n2.bindBuffer(n2.ARRAY_BUFFER, null), n2.useProgram(null), n2.viewport(0, 0, n2.drawingBufferWidth, n2.drawingBufferHeight), n2.clearColor(0, 0, 0, 0);
        }
      }(e2));
      return { commonPixelsHash: f(l(t2, e2.canvas.width, e2.canvas.height).data.toString()).toString() };
    } catch (e3) {
      return { webgl: "unsupported" };
    }
  }, webrtc: async function(e2) {
    return new Promise((e3) => {
      let t2;
      try {
        const n2 = window.RTCPeerConnection || window.webkitRTCPeerConnection || window.mozRTCPeerConnection;
        if (!n2)
          return void e3({ supported: false, error: "WebRTC not supported" });
        t2 = new n2({ iceCandidatePoolSize: 1, iceServers: [] });
        const r2 = t2;
        r2.createDataChannel("");
        const o2 = async () => {
          try {
            const t3 = { offerToReceiveAudio: true, offerToReceiveVideo: true }, n3 = await r2.createOffer(t3);
            await r2.setLocalDescription(n3);
            const o3 = n3.sdp || "", a = [...new Set((o3.match(/extmap:\d+ [^\n\r]+/g) || []).map((e4) => e4.replace(/extmap:\d+ /, "")))].sort(), i2 = (e4) => {
              const t4 = o3.match(new RegExp(`m=${e4} [^\\s]+ [^\\s]+ ([^\\n\\r]+)`));
              return t4 ? t4[1].split(" ") : [];
            }, s2 = (e4, t4) => t4.map((t5) => {
              const n4 = new RegExp(`(rtpmap|fmtp|rtcp-fb):${t5} (.+)`, "g"), r3 = [...o3.matchAll(n4)];
              if (!r3.length)
                return null;
              const a2 = {};
              return r3.forEach((t6) => {
                const [n5, r4, o4] = t6, i3 = o4.split("/");
                r4 === "rtpmap" ? (a2.mimeType = `${e4}/${i3[0]}`, a2.clockRate = +i3[1], e4 === "audio" && (a2.channels = +i3[2] || 1)) : r4 === "rtcp-fb" ? (a2.feedbackSupport = a2.feedbackSupport || [], a2.feedbackSupport.push(o4)) : r4 === "fmtp" && (a2.sdpFmtpLine = o4);
              }), a2;
            }).filter(Boolean), c2 = s2("audio", i2("audio")), l2 = s2("video", i2("video")), u2 = { audio: { count: c2.length, hash: f(j(c2)) }, video: { count: l2.length, hash: f(j(l2)) }, extensionsHash: f(j(a)) };
            r2.close();
            const d2 = { supported: true, ...u2, candidateType: "host" };
            e3({ details: d2, hash: f(j(d2)) });
          } catch (t3) {
            r2.close(), e3({ supported: true, error: `WebRTC offer failed: ${t3.message}` });
          }
        };
        o2();
      } catch (n2) {
        t2 == null || t2.close(), e3({ supported: false, error: `WebRTC error: ${n2.message}` });
      }
    });
  }, speech: async function() {
    return new Promise((e2) => {
      try {
        if (typeof window == "undefined" || !window.speechSynthesis || typeof window.speechSynthesis.getVoices != "function")
          return void e2({ supported: false, error: "Speech Synthesis API not supported" });
        let t2 = false, n2 = null;
        const r2 = (r3) => {
          if (!t2) {
            t2 = true, n2 && clearTimeout(n2);
            try {
              const t3 = r3.map((e3) => {
                const t4 = (e4) => e4.replace(/\\/g, "\\\\").replace(/,/g, "\\,");
                return [t4(e3.voiceURI || ""), t4(e3.name || ""), t4(e3.lang || ""), e3.localService ? "1" : "0", e3.default ? "1" : "0"].join(",");
              });
              t3.sort();
              const n3 = { voiceCount: r3.length, voicesHash: f(j(t3)) };
              e2({ details: n3, hash: f(j(n3)) });
            } catch (t3) {
              e2({ supported: true, error: `Voice processing failed: ${t3.message}` });
            }
          }
        }, o2 = window.speechSynthesis.getVoices();
        if (o2.length > 0)
          return void r2(o2);
        n2 = setTimeout(() => {
          const e3 = window.speechSynthesis.getVoices();
          r2(e3);
        }, 800);
        const a = () => {
          window.speechSynthesis.removeEventListener("voiceschanged", a);
          const e3 = window.speechSynthesis.getVoices();
          r2(e3);
        };
        window.speechSynthesis.addEventListener("voiceschanged", a);
      } catch (t2) {
        e2({ supported: false, error: `Speech Synthesis error: ${t2.message}` });
      }
    });
  } };
  var U = {};
  var $ = { timeout: "true" };
  function z(e2, t2) {
    var n2, r2;
    let o2 = k();
    if (o2.name === "unknown" && t2) {
      const e3 = (n2 = t2.system) === null || n2 === undefined ? undefined : n2.browser;
      (e3 == null ? undefined : e3.name) && (o2 = { name: String(e3.name), version: String(e3.version || "unknown") });
    }
    const a = o2.name.toLowerCase(), s2 = parseInt(o2.version.split(".")[0] || "0", 10), c2 = Array.isArray(e2 == null ? undefined : e2.exclude) ? [...e2.exclude] : [], l2 = [...new Set([...(e2 == null ? undefined : e2.stabilize) || [], "always"])];
    for (const e3 of l2) {
      const t3 = i[e3];
      if (t3)
        for (const e4 of t3)
          "browsers" in e4 && !((r2 = e4.browsers) === null || r2 === undefined ? undefined : r2.some((e5) => {
            const t4 = e5.match(/(.+?)(>=)(\d+)/);
            return t4 ? a === t4[1] && s2 >= +t4[3] : a === e5;
          })) || c2.push(...e4.exclude);
    }
    return c2;
  }
  function V(e2, t2) {
    const n2 = z(t2, e2), r2 = Array.isArray(t2 == null ? undefined : t2.include) ? t2.include : [];
    return function e(t3, o2 = "") {
      const a = {};
      for (const [i2, s2] of Object.entries(t3)) {
        const t4 = o2 ? `${o2}.${i2}` : i2;
        if (typeof s2 != "object" || Array.isArray(s2) || s2 === null) {
          const e3 = n2.some((e4) => t4.startsWith(e4)), o3 = r2.some((e4) => t4.startsWith(e4));
          e3 && !o3 || (a[i2] = s2);
        } else {
          const n3 = e(s2, t4);
          Object.keys(n3).length > 0 && (a[i2] = n3);
        }
      }
      return a;
    }(e2);
  }
  var G = "https://experimental.thumbmarkjs.com/experimental.min.js";
  var H = 131072;
  function q(e2, t2) {
    const n2 = { target: "request", type: e2 };
    return t2 && (n2.message = t2.slice(0, 200)), { schema: 0, payload_id: "none", signals: {}, errors: [n2] };
  }
  function J(e2) {
    if (typeof e2 != "object" || e2 === null || Array.isArray(e2))
      return false;
    const t2 = Object.getPrototypeOf(e2);
    return t2 === Object.prototype || t2 === null;
  }
  function K(e2) {
    return e2 instanceof Error ? e2.message : undefined;
  }
  async function Y() {
    var e2;
    try {
      return (e2 = await function(e3, t2) {
        let n2;
        const r2 = new Promise((e4) => {
          n2 = setTimeout(() => e4(null), t2);
        });
        return Promise.race([e3, r2]).finally(() => clearTimeout(n2));
      }(async function() {
        let e3, t2;
        try {
          const t3 = await fetch(G, { method: "GET" });
          if (!t3.ok)
            return q("http", `HTTP ${t3.status}`);
          e3 = await t3.text();
        } catch (e4) {
          return q("fetch", K(e4));
        }
        if (!e3)
          return q("empty");
        if (e3.length > H)
          return q("oversized", `${e3.length} chars`);
        try {
          const n2 = eval;
          t2 = await Promise.resolve(n2(e3));
        } catch (e4) {
          return q(function(e5) {
            return e5 instanceof SyntaxError ? "syntax" : e5 instanceof EvalError ? "eval_blocked" : "threw";
          }(e4), K(e4));
        }
        return function(e4) {
          return !!J(e4) && !(typeof e4.schema != "number" || e4.schema < 1) && typeof e4.payload_id == "string" && J(e4.signals);
        }(t2) ? { ...t2, errors: Array.isArray(t2.errors) ? t2.errors : [] } : q("malformed");
      }(), 2000)) !== null && e2 !== undefined ? e2 : q("timeout", "exceeded 2000ms");
    } catch (e3) {
      return q("threw", K(e3));
    }
  }
  var X = "_tmjs_c";
  function Z(e2) {
    return new TextEncoder().encode(e2).length;
  }
  function Q() {
    try {
      if (typeof sessionStorage == "undefined")
        return;
      sessionStorage.setItem(X, "1");
    } catch (e2) {}
  }
  function ee(e2, t2, n2) {
    try {
      if (t2.collect_beacon === false)
        return;
      if (!e2 || Z(e2) > 64)
        return;
      if (function() {
        try {
          return typeof sessionStorage != "undefined" && !!sessionStorage.getItem(X);
        } catch (e3) {
          return false;
        }
      }())
        return;
      const r2 = t2.collect_endpoint || "https://collect.thumbmarkjs.com/beacon", o2 = typeof navigator != "undefined" ? navigator.userAgent : "", a = { thumbmark: e2 };
      o2 && Z(o2) <= 512 && (a.ua = o2), (n2 == null ? undefined : n2.ja4) && Z(n2.ja4) <= 64 && (a.ja4 = n2.ja4), (n2 == null ? undefined : n2.source) && Z(n2.source) <= 32 && (a.ja4_source = n2.source);
      const i2 = JSON.stringify(a);
      if (typeof navigator != "undefined" && typeof navigator.sendBeacon == "function") {
        let e3 = false;
        try {
          e3 = navigator.sendBeacon(r2, i2);
        } catch (t3) {
          e3 = false;
        }
        if (e3)
          return void Q();
      }
      try {
        const e3 = fetch(r2, { method: "POST", mode: "no-cors", keepalive: true, headers: { "Content-Type": "text/plain;charset=UTF-8" }, body: i2 });
        Q(), e3.catch(() => {});
      } catch (e3) {}
    } catch (e3) {}
  }
  var te = "visitor_id";
  function ne(e2) {
    return e2.storage_property_name ? e2.storage_property_name : e2.property_name_factory(te);
  }
  var re = `${t}_${te}`;
  function oe(e2, t2) {
    try {
      localStorage.setItem(ne(t2), e2);
    } catch (e3) {}
  }
  var ae = "cache";
  function ie(e2) {
    try {
      const t2 = localStorage.getItem(e2.property_name_factory(ae)), n2 = JSON.parse(t2);
      return n2 || {};
    } catch (e3) {}
    return {};
  }
  function se(t2) {
    return t2.cache_lifetime_in_ms > e ? Date.now() + e : Date.now() + t2.cache_lifetime_in_ms;
  }

  class ce extends Error {
    constructor(e2) {
      super(`HTTP error! status: ${e2}`), this.status = e2;
    }
  }
  var le = null;
  var ue = null;
  async function de(e2, t2, n2, r2) {
    const o2 = n2.simple_request ? { "Content-Type": "text/plain" } : { "x-api-key": n2.api_key, Authorization: "custom-authorized", "Content-Type": "application/json" }, a = await fetch(e2, { method: "POST", headers: o2, body: JSON.stringify(t2) });
    if (!a.ok)
      throw new ce(a.status);
    const i2 = await a.json();
    return i2.visitorId && i2.visitorId !== r2 && oe(i2.visitorId, n2), ue = i2, function(e3, t3) {
      if (!e3.cache_api_call || !e3.cache_lifetime_in_ms)
        return;
      const { collect: n3, ...r3 } = t3;
      (function(e4, t4) {
        const n4 = { ...ie(e4), ...t4 };
        try {
          localStorage.setItem(e4.property_name_factory(ae), JSON.stringify(n4));
        } catch (e5) {}
      })(e3, { apiResponseExpiry: se(e3), apiResponse: r3 });
    }(n2, i2), i2;
  }
  function pe(e2) {
    if (!e2.cache_api_call)
      return;
    if (ue)
      return Promise.resolve(ue);
    const t2 = function(e3) {
      const t3 = ie(e3);
      if (t3 && t3.apiResponse && t3.apiResponseExpiry && Date.now() <= t3.apiResponseExpiry)
        return t3.apiResponse;
      return;
    }(e2);
    return t2 ? Promise.resolve(t2) : le != null ? le : undefined;
  }
  var me = (e2, t2, r2) => {
    var o2;
    const a = pe(e2);
    if (a)
      return a;
    const i2 = e2.api_endpoint || n;
    let s2;
    try {
      const e3 = new URL(i2);
      s2 = e3.pathname !== "/" || i2.endsWith("/") ? i2 : `${e3.origin}/thumbmark`;
    } catch (e3) {
      s2 = `${i2}/thumbmark`;
    }
    const c2 = function(e3) {
      try {
        const t3 = ne(e3);
        let n2 = localStorage.getItem(t3);
        return n2 || t3 === re || (n2 = localStorage.getItem(re), n2 && oe(n2, e3)), n2;
      } catch (e4) {
        return null;
      }
    }(e2), { api_key: l2, ...u2 } = e2, d2 = { components: t2, options: u2, clientHash: f(j(t2)), version: "1.14.0", path: (o2 = window === null || window === undefined ? undefined : window.location) === null || o2 === undefined ? undefined : o2.pathname };
    if (c2 && (d2.visitorId = c2), e2.metadata) {
      const t3 = typeof e2.metadata == "function" ? e2.metadata() : e2.metadata;
      if (t3) {
        (typeof t3 == "string" ? t3.length : JSON.stringify(t3).length) > 1000 ? console.error("ThumbmarkJS: Metadata exceeds 1000 characters. Skipping metadata.") : d2.metadata = t3;
      }
    }
    const p2 = e2.timeout || 5000;
    r2 && (d2.observations = r2.snapshot());
    const m2 = async function(e3, t3, n2, r3) {
      for (let o3 = 0;o3 < 3; o3++) {
        o3 > 0 && await new Promise((e4) => setTimeout(e4, 200 * o3));
        try {
          return await de(e3, t3, n2, r3);
        } catch (e4) {
          if (e4 instanceof ce || o3 === 2)
            throw e4;
        }
      }
      throw new Error("Unreachable");
    }(s2, d2, e2, c2).finally(() => {
      le = null;
    }), h2 = new Promise((t3) => {
      setTimeout(() => {
        const n2 = ie(e2);
        t3((n2 == null ? undefined : n2.apiResponse) || { info: { timed_out: true }, ...c2 && { visitorId: c2 } });
      }, p2);
    });
    return le = Promise.race([m2, h2]), le;
  };
  var fe = ["hardwareConcurrency", "userAgent", "platform", "language"];
  var he = "_phantom callPhantom __nightmare __webdriver_evaluate __selenium_evaluate __webdriver_script_function __driver_evaluate __fxdriver_evaluate __driver_unwrapped __selenium_unwrapped __fxdriver_unwrapped domAutomation domAutomationController".split(" ");
  var ge = "ad-banner ad-container ad-slot banner-ad text-ad sponsored-ad google-ad ad-unit".split(" ");
  var ve = [['video/mp4; codecs="avc1.42E01E"', "h264"], ['video/mp4; codecs="hvc1.1.6.L93.B0"', "hevc"], ['video/webm; codecs="vp09.00.10.08"', "vp9"], ['video/mp4; codecs="av01.0.05M.08"', "av1"], ['audio/mp4; codecs="mp4a.40.2"', "aac"], ['audio/webm; codecs="opus"', "opus"]];
  var we = (e2, t2) => Object.prototype.hasOwnProperty.call(e2, t2);
  var ye;
  function be() {
    if (ye)
      return ye;
    ye = {};
    try {
      const e2 = document.createElement("canvas"), t2 = e2.getContext("webgl") || e2.getContext("experimental-webgl");
      if (t2) {
        const e3 = (e4) => {
          const n2 = t2.getParameter(e4);
          return typeof n2 == "string" && n2 ? n2 : undefined;
        };
        if ("MozAppearance" in document.documentElement.style)
          ye = { vendor: e3(t2.VENDOR), renderer: e3(t2.RENDERER) };
        else {
          const n2 = t2.getExtension("WEBGL_debug_renderer_info");
          n2 && (ye = { vendor: e3(n2.UNMASKED_VENDOR_WEBGL), renderer: e3(n2.UNMASKED_RENDERER_WEBGL) });
        }
      }
    } catch (e2) {}
    return ye;
  }
  var Se = { webglVendorUnmasked: () => be().vendor, webglRendererUnmasked: () => be().renderer, mediaDecode: function() {
    const e2 = navigator.mediaCapabilities;
    if (!e2 || typeof e2.decodingInfo != "function")
      return;
    const t2 = ve.map(([t3, n2]) => {
      const r2 = t3.startsWith("video/") ? { type: "file", video: { contentType: t3, width: 1920, height: 1080, bitrate: 4000000, framerate: 30 } } : { type: "file", audio: { contentType: t3, channels: "2", bitrate: 128000, samplerate: 48000 } };
      return Promise.resolve().then(() => e2.decodingInfo(r2)).then((e3) => {
        const t4 = ["supported", "smooth", "powerEfficient"].filter((t5) => e3 && e3[t5]);
        return `${n2}:${t4.length ? t4.join("+") : "unsupported"}`;
      }, () => `${n2}:error`);
    });
    return Promise.all(t2).then((e3) => e3.sort());
  }, webdriver: () => typeof navigator.webdriver == "boolean" ? navigator.webdriver : undefined, automationGlobals: () => {
    const e2 = Object.getOwnPropertyNames(globalThis);
    return [...he.filter((t2) => e2.includes(t2)), ...e2.filter((e3) => e3.startsWith("cdc_") || e3.startsWith("$cdc_"))];
  }, engineApiMarkers: () => {
    const e2 = window;
    return [["blink", () => ("chrome" in window) && typeof e2.chrome == "object"], ["gecko", () => typeof CSS == "object" && typeof CSS.supports == "function" && CSS.supports("-moz-appearance", "none")], ["webkit", () => typeof e2.safari == "object" && e2.safari !== null]].filter(([, e3]) => {
      try {
        return e3();
      } catch (e4) {
        return false;
      }
    }).map(([e3]) => e3);
  }, navigatorAccessorOverrides: () => fe.filter((e2) => we(navigator, e2)), getterNativeSourceTamper: () => {
    const e2 = Object.getPrototypeOf(navigator);
    return fe.filter((t2) => {
      var n2;
      const r2 = (n2 = Object.getOwnPropertyDescriptor(e2, t2)) === null || n2 === undefined ? undefined : n2.get;
      if (typeof r2 != "function")
        return false;
      try {
        r2.call({});
      } catch (e3) {
        return false;
      }
      return true;
    });
  }, hardwareConcurrency: () => Number.isFinite(navigator.hardwareConcurrency) ? navigator.hardwareConcurrency : undefined, overriddenPrototypeMethods: () => {
    const e2 = [];
    return we([], "push") && e2.push("push"), we({}, "hasOwnProperty") && e2.push("hasOwnProperty"), we(function() {}, "bind") && e2.push("bind"), we(new Date, "getTime") && e2.push("getTime"), typeof Document == "function" && document instanceof Document && we(document, "createElement") && e2.push("createElement"), e2;
  }, adBaitBlocked: function() {
    var e2;
    if (!document.body)
      return;
    const t2 = document.createElement("div");
    t2.style.cssText = "position:fixed;top:-9999px;left:-9999px;width:1px;height:1px;overflow:visible;pointer-events:none;";
    const n2 = ge.map((e3) => {
      const n3 = document.createElement("div");
      return n3.className = e3, n3.style.cssText = "width:2px;height:2px;", t2.appendChild(n3), n3;
    });
    try {
      return document.body.appendChild(t2), n2.filter((e3) => e3.offsetParent === null || e3.offsetWidth === 0 && e3.offsetHeight === 0).map((e3) => e3.className);
    } finally {
      (e2 = t2.parentNode) === null || e2 === undefined || e2.removeChild(t2);
    }
  }, canvasReadbackDiffBytes: function() {
    const e2 = document.createElement("canvas");
    e2.width = 16, e2.height = 16;
    const t2 = e2.getContext("2d", { willReadFrequently: true });
    if (!t2)
      return;
    t2.fillStyle = "#ff0000", t2.fillRect(0, 0, 8, 8), t2.fillStyle = "#00ff00", t2.fillRect(8, 0, 8, 8), t2.fillStyle = "#0000ff", t2.beginPath(), t2.arc(8, 12, 4, 0, 2 * Math.PI), t2.fill();
    const n2 = t2.getImageData(0, 0, 16, 16).data, r2 = t2.getImageData(0, 0, 16, 16).data;
    if (n2.length !== r2.length)
      return Math.max(n2.length, r2.length);
    let o2 = 0;
    for (let e3 = 0;e3 < n2.length; e3++)
      n2[e3] !== r2[e3] && o2++;
    return o2;
  } };
  var _e = [[/gptbot/i, "gptbot", "openai", "crawler"], [/oai-searchbot/i, "oai-searchbot", "openai", "crawler"], [/oai-adsbot/i, "oai-adsbot", "openai", "crawler"], [/chatgpt-user/i, "chatgpt-user", "openai", "fetcher"], [/claude-agent/i, "claude-agent", "anthropic", "agent"], [/claude-user/i, "claude-user", "anthropic", "fetcher"], [/claude-searchbot/i, "claude-searchbot", "anthropic", "crawler"], [/claudebot|claude-web|anthropic-ai/i, "claudebot", "anthropic", "crawler"], [/perplexity-user/i, "perplexity-user", "perplexity", "fetcher"], [/perplexitybot/i, "perplexitybot", "perplexity", "crawler"], [/google-agent/i, "google-agent", "google", "agent"], [/gemini-deep-research/i, "gemini-deep-research", "google", "agent"], [/google-notebooklm/i, "google-notebooklm", "google", "fetcher"], [/google-read-aloud/i, "google-read-aloud", "google", "fetcher"], [/feedfetcher-google/i, "feedfetcher-google", "google", "fetcher"], [/google-cloudvertexbot/i, "google-cloudvertexbot", "google", "crawler"], [/googleother/i, "googleother", "google", "crawler"], [/google-inspectiontool/i, "google-inspectiontool", "google", "crawler"], [/storebot-google/i, "storebot-google", "google", "crawler"], [/adsbot-google/i, "adsbot-google", "google", "crawler"], [/mediapartners-google/i, "mediapartners-google", "google", "crawler"], [/googlebot/i, "googlebot", "google", "crawler"], [/bingbot|bingpreview|adidxbot/i, "bingbot", "microsoft", "crawler"], [/applebot/i, "applebot", "apple", "crawler"], [/meta-externalfetcher/i, "meta-externalfetcher", "meta", "fetcher"], [/meta-externalagent/i, "meta-externalagent", "meta", "crawler"], [/meta-webindexer/i, "meta-webindexer", "meta", "crawler"], [/meta-externalads/i, "meta-externalads", "meta", "crawler"], [/facebookexternalhit/i, "facebookexternalhit", "meta", "fetcher"], [/facebookbot/i, "facebookbot", "meta", "crawler"], [/bytespider|tiktokspider/i, "bytespider", "bytedance", "crawler"], [/amzn-searchbot/i, "amzn-searchbot", "amazon", "crawler"], [/amazonbot/i, "amazonbot", "amazon", "crawler"], [/duckassistbot/i, "duckassistbot", "duckduckgo", "fetcher"], [/duckduckbot/i, "duckduckbot", "duckduckgo", "crawler"], [/amazon-bedrock-agentcore-browser/i, "bedrock-agentcore-browser", "amazon", "agent"], [/manus-user/i, "manus-user", "manus", "agent"], [/mistralai-user/i, "mistralai-user", "mistral", "fetcher"], [/yeti\/\d|ads-naver/i, "yeti", "naver", "crawler"], [/ccbot/i, "ccbot", "commoncrawl", "crawler"], [/cohere-ai/i, "cohere-ai", "cohere", "crawler"], [/petalbot/i, "petalbot", "huawei", "crawler"], [/baiduspider/i, "baiduspider", "baidu", "crawler"], [/yandexbot|yandex\.com\/bots/i, "yandexbot", "yandex", "crawler"], [/headlesschrome/i, "headless-chrome", "unknown", "automation"]];
  var xe = new RegExp([String.raw`\+https?:\/\/`, String.raw`compatible;[^)]*https?:\/\/`, String.raw`(?:bot|spider|scraper|crawler)\/\d`, String.raw`\b(?:bot|crawler|spider)\b`, String.raw`[a-z](?:crawler|spider)\b`, String.raw`(?:bot|spider|scraper)$`, String.raw`^(?!mozilla)[^(]*?(?:bot|spider|scrap|crawl)`].join("|"), "i");
  function Ee(e2, t2) {
    const n2 = e2.exec(t2);
    return n2 !== null && (n2.index === 0 || !/[a-z]/i.test(t2[n2.index - 1]));
  }
  function Pe(e2) {
    if (typeof e2 != "string" || e2.length === 0)
      return null;
    for (const [t2, n2, r2, o2] of _e)
      if (Ee(t2, e2))
        return { name: n2, operator: r2, kind: o2 };
    return xe.test(e2) ? { name: "unknown", operator: "unknown", kind: "crawler" } : null;
  }
  function ke(e2) {
    const t2 = typeof e2 == "string" && e2.length > 0 ? Pe(e2) : undefined;
    return { declared_bot: t2 === undefined ? null : t2 !== null, declared_bot_name: t2 ? t2.name : null, declared_bot_operator: t2 ? t2.operator : null, declared_bot_kind: t2 ? t2.kind : null };
  }
  function Ae(e2) {
    const t2 = e2.system;
    return { ...ke(t2 == null ? undefined : t2.useragent) };
  }
  async function Ce(e2, t2 = {}) {
    var o2;
    if (typeof document == "undefined" || typeof window == "undefined")
      return { thumbmark: "", components: {}, info: {}, version: "1.14.0", error: [{ type: "fatal", message: "Browser environment required" }] };
    try {
      const a = { ...r, ...e2 }, i2 = [], s2 = a.logging && !sessionStorage.getItem("_tmjs_l") && Math.random() < 0.0001, c2 = { ...L, ...U, ...t2 }, l2 = !(!a.api_key && !a.simple_request), u2 = l2 && !((e3) => !!pe(e3))(a) || s2, d2 = u2 ? function() {
        const e3 = { v: 1 };
        return Object.keys(Se).forEach((t3) => Promise.resolve().then(Se[t3]).then((n2) => {
          n2 != null && (e3[t3] = n2);
        }, () => {})), { snapshot: () => ({ ...e3 }) };
      }() : undefined, { elapsed: p2, resolvedComponents: m2, errors: h2, pipelineTimings: g2 } = await Me(c2, a);
      i2.push(...h2);
      const v2 = l2 ? me(a, m2, d2) : null;
      let w2 = null;
      if (v2)
        try {
          w2 = await v2;
        } catch (e3) {
          if (e3 instanceof ce && e3.status === 403)
            return { error: [{ type: "api_unauthorized", message: "Invalid API key or quota exceeded" }], components: {}, info: {}, version: "1.14.0", thumbmark: "" };
          i2.push({ type: e3 instanceof ce ? "api_error" : "network_error", message: e3 instanceof Error ? e3.message : String(e3) });
        }
      ((o2 = w2 == null ? undefined : w2.info) === null || o2 === undefined ? undefined : o2.timed_out) && i2.push({ type: "api_timeout", message: "API request timed out" });
      const y2 = performance.now(), b2 = V((w2 == null ? undefined : w2.components) || {}, a), S2 = performance.now() - y2, _2 = { ...m2, ...b2 }, x2 = (w2 == null ? undefined : w2.info) || { uniqueness: { score: "api only" }, signals: Ae(m2) };
      let E2, P2 = 0, k2 = 0;
      if (w2 == null ? undefined : w2.thumbmark)
        E2 = w2.thumbmark;
      else {
        const e3 = performance.now(), t3 = j(_2);
        P2 = performance.now() - e3;
        const n2 = performance.now();
        E2 = f(t3), k2 = performance.now() - n2;
      }
      const A2 = "1.14.0";
      s2 && async function(e3, t3, r2, o3 = [], a2) {
        var i3;
        const s3 = `${n}/log`;
        sessionStorage.setItem("_tmjs_l", "1");
        const c3 = await Y(), l3 = a2 == null ? undefined : a2.snapshot(), { api_key: u3, metadata: d3, ...p3 } = r2, m3 = { thumbmark: e3, components: t3, ...l3 && { observations: l3 }, experimental: c3, version: "1.14.0", options: p3, path: (i3 = window === null || window === undefined ? undefined : window.location) === null || i3 === undefined ? undefined : i3.pathname, ...o3.length > 0 && { errors: o3 } };
        try {
          await fetch(s3, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(m3) });
        } catch (e4) {}
      }(E2, _2, a, i2, d2).catch(() => {}), (w2 == null ? undefined : w2.collect) && typeof w2.collect == "object" && ee(E2, a, w2.collect);
      const C2 = { "_pipeline.dispatch": g2["_pipeline.dispatch"], "_pipeline.resolve": g2["_pipeline.resolve"], "_pipeline.filter": g2["_pipeline.filter"] + S2, "_pipeline.stringify": P2, "_pipeline.hash": k2, "_pipeline.assembly": 0 }, M2 = { ...p2, ...g2, ...C2 }, T2 = a.performance ? { elapsed: M2 } : {}, R2 = performance.now(), O2 = { ...(w2 == null ? undefined : w2.visitorId) && { visitorId: w2.visitorId }, thumbmark: E2, components: _2, info: x2, version: A2, ...T2, ...i2.length > 0 && { error: i2 }, ...(w2 == null ? undefined : w2.requestId) && { requestId: w2.requestId }, ...(w2 == null ? undefined : w2.metadata) && { metadata: w2.metadata } };
      return M2["_pipeline.assembly"] = performance.now() - R2, O2;
    } catch (e3) {
      return { thumbmark: "", components: {}, info: {}, version: "1.14.0", error: [{ type: "fatal", message: e3 instanceof Error ? e3.message : String(e3) }] };
    }
  }
  async function Me(e2, t2) {
    const n2 = { ...r, ...t2 }, o2 = z(n2).filter((e3) => !e3.includes(".")), a = Object.entries(e2).filter(([e3]) => {
      var t3;
      return !((t3 = n2 == null ? undefined : n2.exclude) === null || t3 === undefined ? undefined : t3.includes(e3));
    }).filter(([e3]) => !o2.includes(e3)).filter(([e3]) => {
      var t3, r2, o3, a2;
      return ((t3 = n2 == null ? undefined : n2.include) === null || t3 === undefined ? undefined : t3.some((e4) => e4.includes("."))) ? (r2 = n2 == null ? undefined : n2.include) === null || r2 === undefined ? undefined : r2.some((t4) => t4.startsWith(e3)) : ((o3 = n2 == null ? undefined : n2.include) === null || o3 === undefined ? undefined : o3.length) === 0 || ((a2 = n2 == null ? undefined : n2.include) === null || a2 === undefined ? undefined : a2.includes(e3));
    }), i2 = a.map(([e3]) => e3), s2 = {}, c2 = performance.now(), l2 = a.map(([e3, n3]) => {
      const r2 = performance.now(), o3 = n3(t2);
      return s2[`_dispatch.${e3}`] = performance.now() - r2, o3;
    }), u2 = performance.now() - c2, d2 = performance.now(), p2 = await function(e3, t3, n3) {
      return Promise.all(e3.map((e4) => {
        const r2 = performance.now();
        let o3;
        const a2 = e4.then((e5) => (o3 !== undefined && clearTimeout(o3), { value: e5, elapsed: performance.now() - r2 })).catch((e5) => (o3 !== undefined && clearTimeout(o3), { value: n3, elapsed: performance.now() - r2, error: e5 instanceof Error ? e5.message : String(e5) })), i3 = new Promise((e5) => {
          o3 = setTimeout(() => {
            e5({ value: n3, elapsed: performance.now() - r2, error: "timeout" });
          }, t3);
        });
        return Promise.race([a2, i3]);
      }));
    }(l2, (n2 == null ? undefined : n2.timeout) || 5000, $), m2 = performance.now() - d2, f2 = {}, h2 = {}, g2 = [];
    p2.forEach((e3, t3) => {
      var n3;
      const r2 = i2[t3];
      f2[r2] = (n3 = e3.elapsed) !== null && n3 !== undefined ? n3 : 0, e3.error === "timeout" ? g2.push({ type: "component_timeout", message: `Component '${r2}' timed out`, component: r2 }) : e3.error && g2.push({ type: "component_error", message: e3.error, component: r2 }), e3.value != null && (h2[r2] = e3.value);
    });
    const v2 = performance.now(), w2 = V(h2, n2), y2 = { "_pipeline.dispatch": u2, "_pipeline.resolve": m2, "_pipeline.filter": performance.now() - v2, ...s2 };
    return { elapsed: f2, resolvedComponents: w2, errors: g2, pipelineTimings: y2 };
  }
  class Ie {
    constructor(e2) {
      this.options = { ...r, ...e2 }, this.customComponents = {};
    }
    async get(e2) {
      return Ce({ ...this.options, ...e2 }, this.customComponents);
    }
    getVersion() {
      return "1.14.0";
    }
    includeComponent(e2, t2) {
      this.customComponents[e2] = t2;
    }
  }

  // entry/common.js
  var H2 = (s2) => {
    s2 = String(s2);
    let h2 = 2166136261;
    for (let i2 = 0;i2 < s2.length; i2++) {
      h2 ^= s2.charCodeAt(i2);
      h2 = Math.imul(h2, 16777619) >>> 0;
    }
    return "#" + h2.toString(16) + ":" + s2.length;
  };
  function flat(o2, p2 = "", out = {}, d2 = 0, seen = new WeakSet) {
    if (o2 === null || o2 === undefined || typeof o2 !== "object") {
      let v2 = o2 === undefined ? "undef" : typeof o2 === "function" ? "fn" : typeof o2 === "bigint" ? String(o2) : o2;
      if (typeof v2 === "string" && v2.length > 160)
        v2 = v2.slice(0, 60) + H2(v2);
      out[p2] = v2;
      return out;
    }
    if (seen.has(o2)) {
      out[p2] = "cycle";
      return out;
    }
    seen.add(o2);
    let j2;
    try {
      j2 = JSON.stringify(o2);
    } catch {
      j2 = null;
    }
    if (j2 && j2.length <= 160) {
      out[p2] = j2;
      return out;
    }
    if (Array.isArray(o2) && o2.every((x2) => typeof x2 !== "object")) {
      out[p2] = o2.length + " items " + H2(j2);
      return out;
    }
    if (d2 >= 5) {
      out[p2] = H2(j2);
      return out;
    }
    for (const k2 of Object.keys(o2).slice(0, 400))
      flat(o2[k2], p2 ? p2 + "." + k2 : k2, out, d2 + 1, seen);
    return out;
  }

  // entry/thumb.js
  globalThis.__run = async () => {
    const t2 = new Ie({ logging: false, timeout: 15000 });
    const r2 = await t2.get();
    const o2 = r2.components || r2.data || r2;
    return flat(o2);
  };
})();

;return await globalThis.__run();
})()
