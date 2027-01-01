(async () => {
(() => {
  // dl/fpscanner/package/dist/fpScanner.es.js
  function e() {
    return navigator.webdriver;
  }
  function t() {
    return navigator.userAgent;
  }
  function n() {
    return navigator.platform;
  }
  var r = "ERROR";
  var i = "INIT";
  var a = "SKIPPED";
  var o = "high";
  function s(e2) {
    if (typeof e2 == "string" && e2.length !== 0 && e2 !== "NA" && e2 !== "ERROR" && e2 !== "SKIPPED" && e2 !== "INIT")
      return e2;
  }
  function c(...e2) {
    return e2.map(s).filter((e3) => e3 !== undefined);
  }
  function l(e2) {
    let t2 = 0;
    for (let n2 = 0, r2 = e2.length;n2 < r2; n2++) {
      let r3 = e2.charCodeAt(n2);
      t2 = (t2 << 5) - t2 + r3, t2 |= 0;
    }
    return t2.toString(16).padStart(8, "0");
  }
  function u(e2, t2) {
    for (let n2 in e2)
      e2[n2] = t2;
  }
  function d() {
    return navigator.buildID === "20181001000000";
  }
  function f() {
    try {
      let e2 = false, t2 = Error.prepareStackTrace;
      return Error.prepareStackTrace = function() {
        return e2 = true, t2;
      }, console.log(/* @__PURE__ */ Error("")), e2;
    } catch {
      return r;
    }
  }
  function p() {
    let e2 = {
      vendor: i,
      renderer: i
    };
    if (d())
      return u(e2, "NA"), e2;
    try {
      var t2 = document.createElement("canvas"), n2 = t2.getContext("webgl") || t2.getContext("experimental-webgl");
      n2.getSupportedExtensions().indexOf("WEBGL_debug_renderer_info") >= 0 ? (e2.vendor = n2.getParameter(n2.getExtension("WEBGL_debug_renderer_info").UNMASKED_VENDOR_WEBGL), e2.renderer = n2.getParameter(n2.getExtension("WEBGL_debug_renderer_info").UNMASKED_RENDERER_WEBGL)) : u(e2, "NA");
    } catch {
      u(e2, r);
    }
    return e2;
  }
  function m() {
    return "__pwInitScripts" in window || "__playwright__binding__" in window;
  }
  function h() {
    return navigator.hardwareConcurrency || "NA";
  }
  function g() {
    let e2 = [];
    return [
      "E",
      "LN10",
      "LN2",
      "LOG10E",
      "LOG2E",
      "PI",
      "SQRT1_2",
      "SQRT2"
    ].forEach(function(t2) {
      try {
        e2.push(Math[t2]);
      } catch {
        e2.push(-1);
      }
    }), [
      "tan",
      "sin",
      "exp",
      "atan",
      "acosh",
      "asinh",
      "atanh",
      "expm1",
      "log1p",
      "sinh"
    ].forEach(function(t2) {
      try {
        e2.push(Math[t2](0.123456789));
      } catch {
        e2.push(-1);
      }
    }), "sumPrecise" in Math ? e2.push(Math.sumPrecise([
      100000000000000000000,
      0.1,
      -100000000000000000000
    ])) : e2.push(-1), l(e2.map(String).join(","));
  }
  function _() {
    return navigator.deviceMemory || "NA";
  }
  function v() {
    return eval.toString().length;
  }
  function ee() {
    let e2 = {
      timezone: i,
      localeLanguage: i
    };
    try {
      if (typeof Intl < "u" && Intl.DateTimeFormat !== undefined) {
        let t2 = Intl.DateTimeFormat().resolvedOptions();
        e2.timezone = t2.timeZone, e2.localeLanguage = t2.locale;
      } else
        e2.timezone = "NA", e2.localeLanguage = "NA";
    } catch {
      e2.timezone = r, e2.localeLanguage = r;
    }
    return e2;
  }
  function te() {
    return {
      width: window.screen.width,
      height: window.screen.height,
      pixelDepth: window.screen.pixelDepth,
      colorDepth: window.screen.colorDepth,
      availableWidth: window.screen.availWidth,
      availableHeight: window.screen.availHeight,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      hasMultipleDisplays: screen.isExtended === undefined ? "NA" : screen.isExtended
    };
  }
  function ne() {
    return {
      languages: navigator.languages,
      language: navigator.language
    };
  }
  async function re() {
    let e2 = {
      vendor: i,
      architecture: i,
      device: i,
      description: i
    };
    if ("gpu" in navigator)
      try {
        let t2 = await navigator.gpu.requestAdapter();
        t2 && (e2.vendor = t2.info.vendor, e2.architecture = t2.info.architecture, e2.device = t2.info.device, e2.description = t2.info.description);
      } catch {
        u(e2, r);
      }
    else
      u(e2, "NA");
    return e2;
  }
  function ie() {
    let e2 = [
      "__driver_evaluate",
      "__webdriver_evaluate",
      "__selenium_evaluate",
      "__fxdriver_evaluate",
      "__driver_unwrapped",
      "__webdriver_unwrapped",
      "__selenium_unwrapped",
      "__fxdriver_unwrapped",
      "_Selenium_IDE_Recorder",
      "_selenium",
      "calledSelenium",
      "$cdc_asdjflasutopfhvcZLmcfl_",
      "$chrome_asyncScriptInfo",
      "__$webdriverAsyncExecutor",
      "webdriver",
      "__webdriverFunc",
      "domAutomation",
      "domAutomationController",
      "__lastWatirAlert",
      "__lastWatirConfirm",
      "__lastWatirPrompt",
      "__webdriver_script_fn",
      "_WEBDRIVER_ELEM_CACHE"
    ], t2 = false;
    for (let n2 = 0;n2 < e2.length; n2++)
      if (e2[n2] in window) {
        t2 = true;
        break;
      }
    return t2 = t2 || !!document.__webdriver_script_fn || !!window.domAutomation || !!window.domAutomationController, t2;
  }
  function ae() {
    try {
      let e2 = "webdriver", t2 = window.navigator;
      if (!t2[e2] && !t2.hasOwnProperty(e2)) {
        t2[e2] = 1;
        let n2 = t2[e2] === 1;
        return delete t2[e2], n2;
      }
      return true;
    } catch {
      return false;
    }
  }
  async function y() {
    let e2 = window.navigator, t2 = {
      architecture: i,
      bitness: i,
      brands: i,
      mobile: i,
      model: i,
      platform: i,
      platformVersion: i,
      uaFullVersion: i
    };
    if ("userAgentData" in e2)
      try {
        let n2 = await e2.userAgentData.getHighEntropyValues([
          "architecture",
          "bitness",
          "brands",
          "mobile",
          "model",
          "platform",
          "platformVersion",
          "uaFullVersion"
        ]);
        t2.architecture = n2.architecture, t2.bitness = n2.bitness, t2.brands = n2.brands, t2.mobile = n2.mobile, t2.model = n2.model, t2.platform = n2.platform, t2.platformVersion = n2.platformVersion, t2.uaFullVersion = n2.uaFullVersion;
      } catch {
        u(t2, r);
      }
    else
      u(t2, "NA");
    return t2;
  }
  function b() {
    if (!navigator.plugins)
      return false;
    let e2 = typeof navigator.plugins.toString == "function" ? navigator.plugins.toString() : navigator.plugins.constructor && typeof navigator.plugins.constructor.toString == "function" ? navigator.plugins.constructor.toString() : typeof navigator.plugins;
    return e2 === "[object PluginArray]" || e2 === "[object MSPluginsCollection]" || e2 === "[object HTMLPluginsCollection]";
  }
  function x() {
    if (!navigator.plugins)
      return "NA";
    let e2 = [];
    for (let t2 = 0;t2 < navigator.plugins.length; t2++)
      e2.push(navigator.plugins[t2].name);
    return l(e2.join(","));
  }
  function S() {
    return navigator.plugins ? navigator.plugins.length : "NA";
  }
  function C() {
    if (!navigator.plugins)
      return "NA";
    try {
      return navigator.plugins[0] === navigator.plugins[0][0].enabledPlugin;
    } catch {
      return r;
    }
  }
  function w() {
    if (!navigator.plugins)
      return "NA";
    try {
      return navigator.plugins.item(4294967296) !== navigator.plugins[0];
    } catch {
      return r;
    }
  }
  function T() {
    let e2 = {
      isValidPluginArray: i,
      pluginCount: i,
      pluginNamesHash: i,
      pluginConsistency1: i,
      pluginOverflow: i
    };
    try {
      e2.isValidPluginArray = b(), e2.pluginCount = S(), e2.pluginNamesHash = x(), e2.pluginConsistency1 = C(), e2.pluginOverflow = w();
    } catch {
      u(e2, r);
    }
    return e2;
  }
  async function E() {
    return new Promise(async function(e2) {
      var t2 = {
        audiooutput: 0,
        audioinput: 0,
        videoinput: 0
      };
      if (navigator.mediaDevices && navigator.mediaDevices.enumerateDevices) {
        let i2 = await navigator.mediaDevices.enumerateDevices();
        if (i2 !== undefined) {
          for (var n2 = 0;n2 < i2.length; n2++) {
            var r2 = i2[n2].kind;
            t2[r2] = t2[r2] + 1;
          }
          return e2({
            speakers: t2.audiooutput,
            microphones: t2.audioinput,
            webcams: t2.videoinput
          });
        }
        return u(t2, "NA"), e2(t2);
      }
      return u(t2, "NA"), e2(t2);
    });
  }
  function D() {
    let e2 = {
      webdriver: i,
      userAgent: i,
      platform: i,
      memory: i,
      cpuCount: i,
      language: i
    }, t2 = document.createElement("iframe"), n2 = false;
    try {
      t2.style.display = "none", t2.src = "about:blank", document.body.appendChild(t2), n2 = true;
      let r2 = t2.contentWindow?.navigator;
      e2.webdriver = r2.webdriver ?? false, e2.userAgent = r2.userAgent ?? "NA", e2.platform = r2.platform ?? "NA", e2.memory = r2.deviceMemory ?? "NA", e2.cpuCount = r2.hardwareConcurrency ?? "NA", e2.language = r2.language ?? "NA";
    } catch {
      u(e2, r);
    } finally {
      if (n2)
        try {
          document.body.removeChild(t2);
        } catch {}
    }
    return e2;
  }
  async function O() {
    return new Promise((e2) => {
      let t2 = {
        vendor: i,
        renderer: i,
        userAgent: i,
        language: i,
        platform: i,
        memory: i,
        cpuCount: i
      }, n2 = null, a2 = null, o2 = null, s2 = () => {
        o2 && clearTimeout(o2), n2 && n2.terminate(), a2 && URL.revokeObjectURL(a2);
      };
      try {
        let i2 = new Blob([`var fingerprintWorker = {
                userAgent: 'NA',
                language: 'NA',
                cpuCount: 'NA',
                platform: 'NA',
                memory: 'NA',
                vendor: 'NA',
                renderer: 'NA'
            };
            try {
                fingerprintWorker.userAgent = navigator.userAgent;
                fingerprintWorker.language = navigator.language;
                fingerprintWorker.cpuCount = navigator.hardwareConcurrency;
                fingerprintWorker.platform = navigator.platform;
                if (typeof navigator.deviceMemory !== 'undefined') {
                    fingerprintWorker.memory = navigator.deviceMemory;
                }

                try {
                    if (typeof OffscreenCanvas === 'undefined') {
                        fingerprintWorker.vendor = 'NA';
                        fingerprintWorker.renderer = 'NA';
                    } else {
                        var canvas = new OffscreenCanvas(1, 1);
                        var gl = canvas.getContext('webgl');
                        var isFirefox = navigator.userAgent.indexOf('Firefox') !== -1;
                        if (gl && !isFirefox) {
                            var glExt = gl.getExtension('WEBGL_debug_renderer_info');
                            if (glExt) {
                                fingerprintWorker.vendor = gl.getParameter(glExt.UNMASKED_VENDOR_WEBGL);
                                fingerprintWorker.renderer = gl.getParameter(glExt.UNMASKED_RENDERER_WEBGL);
                            } else {
                                fingerprintWorker.vendor = 'NA';
                                fingerprintWorker.renderer = 'NA';
                            }
                        } else {
                            fingerprintWorker.vendor = 'NA';
                            fingerprintWorker.renderer = 'NA';
                        }
                    }
                } catch (_) {
                    fingerprintWorker.vendor = 'ERROR';
                    fingerprintWorker.renderer = 'ERROR';
                }
                self.postMessage(fingerprintWorker);
            } catch (e) {
                self.postMessage(fingerprintWorker);
            }`], { type: "application/javascript" });
        a2 = URL.createObjectURL(i2), n2 = new Worker(a2), o2 = window.setTimeout(() => {
          s2(), u(t2, r), e2(t2);
        }, 2000), n2.onmessage = function(n3) {
          try {
            let e3 = (e4) => e4 === undefined ? "NA" : e4;
            t2.vendor = e3(n3.data.vendor), t2.renderer = e3(n3.data.renderer), t2.userAgent = e3(n3.data.userAgent), t2.language = e3(n3.data.language), t2.platform = e3(n3.data.platform), t2.memory = e3(n3.data.memory), t2.cpuCount = e3(n3.data.cpuCount);
          } catch {
            u(t2, r);
          } finally {
            s2(), e2(t2);
          }
        }, n2.onerror = function() {
          s2(), u(t2, r), e2(t2);
        };
      } catch {
        s2(), u(t2, r), e2(t2);
      }
    });
  }
  function k() {
    let e2 = {
      toSourceError: i,
      hasToSource: false
    };
    try {
      null.usdfsh;
    } catch (t2) {
      e2.toSourceError = t2.toString();
    }
    try {
      throw "xyz";
    } catch (t2) {
      try {
        t2.toSource(), e2.hasToSource = true;
      } catch {
        e2.hasToSource = false;
      }
    }
    return e2;
  }
  var A = [
    'audio/mp4; codecs="mp4a.40.2"',
    "audio/mpeg;",
    'audio/webm; codecs="vorbis"',
    'audio/ogg; codecs="vorbis"',
    'audio/wav; codecs="1"',
    'audio/ogg; codecs="speex"',
    'audio/ogg; codecs="flac"',
    'audio/3gpp; codecs="samr"'
  ];
  var j = [
    'video/mp4; codecs="avc1.42E01E, mp4a.40.2"',
    'video/mp4; codecs="avc1.42E01E"',
    'video/mp4; codecs="avc1.58A01E"',
    'video/mp4; codecs="avc1.4D401E"',
    'video/mp4; codecs="avc1.64001E"',
    'video/mp4; codecs="mp4v.20.8"',
    'video/mp4; codecs="mp4v.20.240"',
    'video/webm; codecs="vp8"',
    'video/ogg; codecs="theora"',
    'video/ogg; codecs="dirac"',
    'video/3gpp; codecs="mp4v.20.8"',
    'video/x-matroska; codecs="theora"'
  ];
  function M(e2, t2) {
    let n2 = {};
    try {
      let r2 = document.createElement(t2);
      for (let t3 of e2)
        try {
          n2[t3] = r2.canPlayType(t3) || null;
        } catch {
          n2[t3] = null;
        }
    } catch {
      for (let t3 of e2)
        n2[t3] = null;
    }
    return n2;
  }
  function N(e2) {
    let t2 = {}, n2 = window.MediaSource;
    if (!n2 || typeof n2.isTypeSupported != "function") {
      for (let n3 of e2)
        t2[n3] = null;
      return t2;
    }
    for (let r2 of e2)
      try {
        t2[r2] = n2.isTypeSupported(r2);
      } catch {
        t2[r2] = null;
      }
    return t2;
  }
  function P(e2) {
    try {
      let t2 = window.RTCRtpReceiver;
      if (t2 && typeof t2.getCapabilities == "function") {
        let n2 = t2.getCapabilities(e2);
        return l(JSON.stringify(n2));
      }
      return "NA";
    } catch {
      return r;
    }
  }
  function F() {
    let e2 = {
      audioCanPlayTypeHash: "NA",
      videoCanPlayTypeHash: "NA",
      audioMediaSourceHash: "NA",
      videoMediaSourceHash: "NA",
      rtcAudioCapabilitiesHash: "NA",
      rtcVideoCapabilitiesHash: "NA",
      hasMediaSource: false
    };
    try {
      e2.hasMediaSource = !!window.MediaSource;
      let t2 = M(A, "audio"), n2 = M(j, "video");
      e2.audioCanPlayTypeHash = l(JSON.stringify(t2)), e2.videoCanPlayTypeHash = l(JSON.stringify(n2));
      let r2 = N(A), i2 = N(j);
      e2.audioMediaSourceHash = l(JSON.stringify(r2)), e2.videoMediaSourceHash = l(JSON.stringify(i2)), e2.rtcAudioCapabilitiesHash = P("audio"), e2.rtcVideoCapabilitiesHash = P("video");
    } catch {
      u(e2, r);
    }
    return e2;
  }
  async function I() {
    return new Promise((e2) => {
      try {
        let t2 = new Image, n2 = document.createElement("canvas").getContext("2d");
        t2.onload = () => {
          n2.drawImage(t2, 0, 0), e2(n2.getImageData(0, 0, 1, 1).data.filter((e3) => e3 === 0).length != 4);
        }, t2.onerror = () => {
          e2(r);
        }, t2.src = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVQYV2NgAAIAAAUAAarVyFEAAAAASUVORK5CYII=";
      } catch {
        e2(r);
      }
    });
  }
  function L() {
    var e2 = document.createElement("canvas");
    e2.width = 400, e2.height = 200, e2.style.display = "inline";
    var t2 = e2.getContext("2d");
    try {
      return t2.rect(0, 0, 10, 10), t2.rect(2, 2, 6, 6), t2.textBaseline = "alphabetic", t2.fillStyle = "#f60", t2.fillRect(125, 1, 62, 20), t2.fillStyle = "#069", t2.font = "11pt no-real-font-123", t2.fillText("Cwm fjordbank glyphs vext quiz, \uD83D\uDE03", 2, 15), t2.fillStyle = "rgba(102, 204, 0, 0.2)", t2.font = "18pt Arial", t2.fillText("Cwm fjordbank glyphs vext quiz, \uD83D\uDE03", 4, 45), t2.globalCompositeOperation = "multiply", t2.fillStyle = "rgb(255,0,255)", t2.beginPath(), t2.arc(50, 50, 50, 0, 2 * Math.PI, true), t2.closePath(), t2.fill(), t2.fillStyle = "rgb(0,255,255)", t2.beginPath(), t2.arc(100, 50, 50, 0, 2 * Math.PI, true), t2.closePath(), t2.fill(), t2.fillStyle = "rgb(255,255,0)", t2.beginPath(), t2.arc(75, 100, 50, 0, 2 * Math.PI, true), t2.closePath(), t2.fill(), t2.fillStyle = "rgb(255,0,255)", t2.arc(75, 75, 75, 0, 2 * Math.PI, true), t2.arc(75, 75, 25, 0, 2 * Math.PI, true), t2.fill("evenodd"), l(e2.toDataURL());
    } catch {
      return r;
    }
  }
  async function R() {
    let e2 = {
      hasModifiedCanvas: i,
      canvasFingerprint: i
    };
    return e2.hasModifiedCanvas = await I(), e2.canvasFingerprint = L(), e2;
  }
  function z() {
    let e2 = [
      "deviceMemory",
      "hardwareConcurrency",
      "language",
      "languages",
      "platform"
    ], t2 = [];
    for (let n2 of e2) {
      let e3 = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(navigator), n2);
      e3 && e3.value ? t2.push("1") : t2.push("0");
    }
    return t2.join("");
  }
  function B() {
    return Math.random().toString(36).substring(2, 15);
  }
  function V() {
    return (/* @__PURE__ */ new Date()).getTime();
  }
  function H() {
    return window.location.href;
  }
  function U(e2, t2) {
    let n2 = e2.signals;
    return t2 === "iframe" ? n2.contexts.iframe.webdriver !== n2.automation.webdriver || n2.contexts.iframe.userAgent !== n2.browser.userAgent || n2.contexts.iframe.platform !== n2.device.platform || n2.contexts.iframe.memory !== n2.device.memory || n2.contexts.iframe.cpuCount !== n2.device.cpuCount : n2.contexts.webWorker.webdriver !== n2.automation.webdriver || n2.contexts.webWorker.userAgent !== n2.browser.userAgent || n2.contexts.webWorker.platform !== n2.device.platform || n2.contexts.webWorker.memory !== n2.device.memory || n2.contexts.webWorker.cpuCount !== n2.device.cpuCount;
  }
  function W() {
    let e2 = {
      bitmask: i,
      extensions: []
    }, t2 = document.body.hasAttribute("data-gr-ext-installed"), n2 = window.ethereum !== undefined, r2 = document.getElementById("coupon-birds-drop-div") !== null, a2 = document.querySelector("deepl-input-controller") !== null, o2 = document.getElementById("monica-content-root") !== null, s2 = document.querySelector("chatgpt-sidebar") !== null, c2 = window.__REQUESTLY__ !== undefined, l2 = Array.from(document.querySelectorAll("*")).filter((e3) => e3.tagName.toLowerCase().startsWith("veepn-")).length > 0;
    return e2.bitmask = [
      t2 ? "1" : "0",
      n2 ? "1" : "0",
      r2 ? "1" : "0",
      a2 ? "1" : "0",
      o2 ? "1" : "0",
      s2 ? "1" : "0",
      c2 ? "1" : "0",
      l2 ? "1" : "0"
    ].join(""), t2 && e2.extensions.push("grammarly"), n2 && e2.extensions.push("metamask"), r2 && e2.extensions.push("coupon-birds"), a2 && e2.extensions.push("deepl"), o2 && e2.extensions.push("monica-ai"), s2 && e2.extensions.push("sider-ai"), c2 && e2.extensions.push("requestly"), l2 && e2.extensions.push("veepn"), e2;
  }
  function G(e2) {
    try {
      return e2();
    } catch {
      return false;
    }
  }
  function K() {
    let e2 = {
      bitmask: i,
      chrome: G(() => ("chrome" in window)),
      brave: G(() => ("brave" in navigator)),
      applePaySupport: G(() => ("ApplePaySetup" in window)),
      opera: G(() => window.opr !== undefined || typeof window.onoperadetachedviewchange == "object"),
      serial: G(() => window.navigator.serial !== undefined),
      attachShadow: G(() => !!Element.prototype.attachShadow),
      caches: G(() => !!window.caches),
      webAssembly: G(() => !!window.WebAssembly && !!window.WebAssembly.instantiate),
      buffer: G(() => ("Buffer" in window)),
      showModalDialog: G(() => ("showModalDialog" in window)),
      safari: G(() => ("safari" in window)),
      webkitPrefixedFunction: G(() => ("webkitCancelAnimationFrame" in window)),
      mozPrefixedFunction: G(() => ("mozGetUserMedia" in navigator)),
      usb: G(() => typeof window.USB == "function"),
      browserCapture: G(() => typeof window.BrowserCaptureMediaStreamTrack == "function"),
      paymentRequestUpdateEvent: G(() => typeof window.PaymentRequestUpdateEvent == "function"),
      pressureObserver: G(() => typeof window.PressureObserver == "function"),
      audioSession: G(() => ("audioSession" in navigator)),
      selectAudioOutput: G(() => typeof navigator < "u" && navigator.mediaDevices !== undefined && typeof navigator.mediaDevices.selectAudioOutput == "function"),
      barcodeDetector: G(() => ("BarcodeDetector" in window)),
      battery: G(() => ("getBattery" in navigator)),
      devicePosture: G(() => ("DevicePosture" in window)),
      documentPictureInPicture: G(() => ("documentPictureInPicture" in window)),
      eyeDropper: G(() => ("EyeDropper" in window)),
      editContext: G(() => ("EditContext" in window)),
      fencedFrame: G(() => ("FencedFrameConfig" in window)),
      sanitizer: G(() => ("Sanitizer" in window)),
      otpCredential: G(() => ("OTPCredential" in window)),
      sumPrecise: G(() => ("sumPrecise" in Math))
    };
    return e2.bitmask = Object.keys(e2).filter((e3) => e3 !== "bitmask").map((t2) => e2[t2] ? "1" : "0").join(""), e2;
  }
  function q() {
    let e2 = {
      prefersColorScheme: i,
      prefersReducedMotion: i,
      prefersReducedTransparency: i,
      colorGamut: i,
      pointer: i,
      anyPointer: i,
      hover: i,
      anyHover: i,
      colorDepth: i
    };
    try {
      e2.prefersColorScheme = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : null, e2.prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches, e2.prefersReducedTransparency = window.matchMedia("(prefers-reduced-transparency: reduce)").matches, e2.colorGamut = window.matchMedia("(color-gamut: rec2020)").matches ? "rec2020" : window.matchMedia("(color-gamut: p3)").matches ? "p3" : window.matchMedia("(color-gamut: srgb)").matches ? "srgb" : null, e2.pointer = window.matchMedia("(pointer: fine)").matches ? "fine" : window.matchMedia("(pointer: coarse)").matches ? "coarse" : window.matchMedia("(pointer: none)").matches ? "none" : null, e2.anyPointer = window.matchMedia("(any-pointer: fine)").matches ? "fine" : window.matchMedia("(any-pointer: coarse)").matches ? "coarse" : window.matchMedia("(any-pointer: none)").matches ? "none" : null, e2.hover = window.matchMedia("(hover: hover)").matches, e2.anyHover = window.matchMedia("(any-hover: hover)").matches;
      let t2 = 0;
      for (let e3 = 0;e3 <= 16; e3++)
        window.matchMedia(`(color: ${e3})`).matches && (t2 = e3);
      e2.colorDepth = t2;
    } catch {
      u(e2, r);
    }
    return e2;
  }
  async function J() {
    let e2 = {
      layout: i,
      layoutSize: i
    };
    if ("keyboard" in navigator && navigator.keyboard.getLayoutMap !== undefined)
      try {
        let t2 = await navigator.keyboard.getLayoutMap();
        e2.layout = Array.from(t2.entries()).map(([e3, t3]) => `${e3},${t3}`).join(" "), e2.layoutSize = t2.size;
      } catch {
        u(e2, r);
      }
    else
      u(e2, "NA");
    return e2;
  }
  function oe() {
    return window.opr !== undefined;
  }
  async function se() {
    let e2 = {
      summarizerAvailability: i,
      summarizerLanguageAvailability: i
    };
    if ("Summarizer" in window && !oe())
      try {
        e2.summarizerAvailability = await window.Summarizer.availability(), e2.summarizerLanguageAvailability = await window.Summarizer.availability({ expectedInputLanguages: [navigator.language] });
      } catch {
        u(e2, r);
      }
    else
      u(e2, "NA");
    return e2;
  }
  function ce(e2) {
    let t2 = e2.signals.device.screenResolution;
    return t2.width === 800 && t2.height === 600 || t2.availableWidth === 800 && t2.availableHeight === 600 || t2.innerWidth === 800 && t2.innerHeight === 600;
  }
  function le(e2) {
    return e2.signals.automation.webdriver === true;
  }
  function ue(e2) {
    return !!e2.signals.automation.selenium;
  }
  function de(e2) {
    return e2.signals.automation.cdp === true;
  }
  function fe(e2) {
    return e2.signals.automation.playwright === true;
  }
  function pe(e2) {
    return typeof e2.signals.device.memory == "number" ? e2.signals.device.memory > 32 || e2.signals.device.memory < 0.25 : false;
  }
  function me(e2) {
    return typeof e2.signals.device.cpuCount == "number" && e2.signals.device.cpuCount > 70;
  }
  var Y = /^(iPhone|iPad|iPod)/;
  var he = /(iPhone|iPad|iPod)/;
  var ge = /Android/;
  var _e = /Windows NT/;
  var ve = /Macintosh/;
  var ye = /(Chrome|Chromium|CriOS)\//;
  var be = /(Firefox|FxiOS)\//;
  var xe = /Version\/[\d.]+( Mobile\/\S+)? Safari\//;
  function X(e2) {
    let t2 = s(e2);
    return t2 !== undefined && Y.test(t2);
  }
  function Se(e2) {
    let t2 = e2.signals;
    return c(t2.device.platform, t2.contexts.iframe.platform, t2.contexts.webWorker.platform).some((e3) => Y.test(e3)) ? true : c(t2.browser.userAgent, t2.contexts.iframe.userAgent, t2.contexts.webWorker.userAgent).some((e3) => he.test(e3));
  }
  function Ce(e2, t2) {
    return Se(e2) ? "ios" : t2 === undefined ? "other" : ge.test(t2) ? "android" : _e.test(t2) ? "windows" : ve.test(t2) ? "macos" : "other";
  }
  function we(e2, t2) {
    return e2 === "ios" ? "webkit" : t2 === undefined ? "unknown" : ye.test(t2) ? "v8" : be.test(t2) ? "gecko" : xe.test(t2) ? "webkit" : "unknown";
  }
  var Z = /* @__PURE__ */ new WeakMap;
  function Q(e2) {
    let t2 = Z.get(e2);
    if (t2 !== undefined)
      return t2;
    let n2 = s(e2.signals.browser.userAgent), r2 = Ce(e2, n2), i2 = {
      userAgent: n2,
      os: r2,
      isDesktop: r2 === "windows" || r2 === "macos",
      engine: we(r2, n2)
    };
    return Z.set(e2, i2), i2;
  }
  function Te(e2) {
    let { os: t2, engine: n2 } = Q(e2);
    return n2 !== "v8" || t2 === "android" ? false : e2.signals.browser.features.chrome === false;
  }
  function Ee(e2) {
    return e2.signals.contexts.iframe.webdriver === true;
  }
  function De(e2) {
    return e2.signals.contexts.webWorker.webdriver === true;
  }
  function Oe(e2) {
    let t2 = e2.signals.contexts.webWorker, n2 = e2.signals.graphics.webGL;
    return c(n2.vendor, n2.renderer, t2.vendor, t2.renderer).length === 4 ? t2.vendor !== n2.vendor || t2.renderer !== n2.renderer : false;
  }
  function ke(e2, t2) {
    if (X(e2) === X(t2))
      return false;
    let n2 = (e3) => e3 === "MacIntel" || e3 === "MacPPC";
    return n2(e2) || n2(t2);
  }
  function Ae(e2) {
    let t2 = s(e2.signals.device.platform), n2 = s(e2.signals.contexts.webWorker.platform);
    return !(t2 === undefined || n2 === undefined || t2 === n2 || ke(t2, n2));
  }
  function je(e2) {
    let t2 = s(e2.signals.device.platform), n2 = s(e2.signals.contexts.iframe.platform);
    return t2 === undefined || n2 === undefined ? false : t2 !== n2;
  }
  function Me(e2) {
    return e2.signals.automation.webdriverWritable === true;
  }
  function Ne(e2) {
    return e2.signals.graphics.webGL.renderer.includes("SwiftShader");
  }
  function Pe(e2) {
    return e2.signals.locale.internationalization.timezone === "UTC";
  }
  function $(e2) {
    let t2 = e2.signals.locale.languages.languages, n2 = e2.signals.locale.languages.language;
    return n2 && t2 && Array.isArray(t2) && t2.length > 0 ? t2[0] !== n2 : false;
  }
  var Fe = 33;
  var Ie = 37;
  function Le(e2) {
    let t2 = e2.signals.browser.etsl;
    if (typeof t2 != "number")
      return false;
    let { engine: n2, isDesktop: r2 } = Q(e2);
    switch (n2) {
      case "v8":
        return r2 && t2 !== Fe;
      case "gecko":
      case "webkit":
        return t2 !== Ie;
      default:
        return false;
    }
  }
  function Re(e2) {
    return [
      e2.signals.browser.userAgent,
      e2.signals.contexts.iframe.userAgent,
      e2.signals.contexts.webWorker.userAgent
    ].some((e3) => /bot|headless/i.test(e3.toLowerCase()));
  }
  function ze(e2) {
    let t2 = e2.signals.graphics.webgpu, n2 = e2.signals.graphics.webGL, r2 = e2.signals.browser.userAgent;
    return !!((n2.vendor.includes("Apple") || n2.renderer.includes("Apple")) && !r2.includes("Mac") || t2.vendor.includes("apple") && !r2.includes("Mac") || t2.vendor.includes("apple") && !n2.renderer.includes("Apple"));
  }
  function Be(e2) {
    let t2 = e2.signals.device.platform, n2 = e2.signals.browser.userAgent, r2 = e2.signals.browser.highEntropyValues.platform;
    return !!(n2.includes("Mac") && (t2.includes("Win") || t2.includes("Linux")) || n2.includes("Windows") && (t2.includes("Mac") || t2.includes("Linux")) || n2.includes("Linux") && (t2.includes("Mac") || t2.includes("Win")) || r2 !== "ERROR" && r2 !== "NA" && (r2.includes("Mac") && (t2.includes("Win") || t2.includes("Linux")) || r2.includes("Windows") && (t2.includes("Mac") || t2.includes("Linux")) || r2.includes("Linux") && (t2.includes("Mac") || t2.includes("Win"))));
  }
  async function Ve(e2, t2) {
    let n2 = new TextEncoder().encode(t2), r2 = new TextEncoder().encode(e2), i2 = new Uint8Array(r2.length);
    for (let e3 = 0;e3 < r2.length; e3++)
      i2[e3] = r2[e3] ^ n2[e3 % n2.length];
    let a2 = String.fromCharCode(...i2);
    return btoa(a2);
  }
  var He = class {
    constructor() {
      this.fingerprint = {
        signals: {
          automation: {
            webdriver: i,
            webdriverWritable: i,
            selenium: i,
            cdp: i,
            playwright: i,
            navigatorPropertyDescriptors: i
          },
          device: {
            cpuCount: i,
            memory: i,
            platform: i,
            screenResolution: {
              width: i,
              height: i,
              pixelDepth: i,
              colorDepth: i,
              availableWidth: i,
              availableHeight: i,
              innerWidth: i,
              innerHeight: i,
              hasMultipleDisplays: i
            },
            multimediaDevices: {
              speakers: i,
              microphones: i,
              webcams: i
            },
            mediaQueries: {
              prefersColorScheme: i,
              prefersReducedMotion: i,
              prefersReducedTransparency: i,
              colorGamut: i,
              pointer: i,
              anyPointer: i,
              hover: i,
              anyHover: i,
              colorDepth: i
            },
            keyboard: {
              layout: i,
              layoutSize: i
            }
          },
          browser: {
            userAgent: i,
            features: {
              bitmask: i,
              chrome: i,
              brave: i,
              applePaySupport: i,
              opera: i,
              serial: i,
              attachShadow: i,
              caches: i,
              webAssembly: i,
              buffer: i,
              showModalDialog: i,
              safari: i,
              webkitPrefixedFunction: i,
              mozPrefixedFunction: i,
              usb: i,
              browserCapture: i,
              paymentRequestUpdateEvent: i,
              pressureObserver: i,
              audioSession: i,
              selectAudioOutput: i,
              barcodeDetector: i,
              battery: i,
              devicePosture: i,
              documentPictureInPicture: i,
              eyeDropper: i,
              editContext: i,
              fencedFrame: i,
              sanitizer: i,
              otpCredential: i
            },
            plugins: {
              isValidPluginArray: i,
              pluginCount: i,
              pluginNamesHash: i,
              pluginConsistency1: i,
              pluginOverflow: i
            },
            extensions: {
              bitmask: i,
              extensions: i
            },
            highEntropyValues: {
              architecture: i,
              bitness: i,
              brands: i,
              mobile: i,
              model: i,
              platform: i,
              platformVersion: i,
              uaFullVersion: i
            },
            etsl: i,
            maths: i,
            toSourceError: {
              toSourceError: i,
              hasToSource: i
            },
            ai: {
              summarizerAvailability: i,
              summarizerLanguageAvailability: i
            }
          },
          graphics: {
            webGL: {
              vendor: i,
              renderer: i
            },
            webgpu: {
              vendor: i,
              architecture: i,
              device: i,
              description: i
            },
            canvas: {
              hasModifiedCanvas: i,
              canvasFingerprint: i
            }
          },
          codecs: {
            audioCanPlayTypeHash: i,
            videoCanPlayTypeHash: i,
            audioMediaSourceHash: i,
            videoMediaSourceHash: i,
            rtcAudioCapabilitiesHash: i,
            rtcVideoCapabilitiesHash: i,
            hasMediaSource: i
          },
          locale: {
            internationalization: {
              timezone: i,
              localeLanguage: i
            },
            languages: {
              languages: i,
              language: i
            }
          },
          contexts: {
            iframe: {
              webdriver: i,
              userAgent: i,
              platform: i,
              memory: i,
              cpuCount: i,
              language: i
            },
            webWorker: {
              webdriver: i,
              userAgent: i,
              platform: i,
              memory: i,
              cpuCount: i,
              language: i,
              vendor: i,
              renderer: i
            }
          }
        },
        fsid: i,
        nonce: i,
        time: i,
        url: i,
        fastBotDetection: false,
        fastBotDetectionDetails: {
          headlessChromeScreenResolution: {
            detected: false,
            severity: "high"
          },
          hasWebdriver: {
            detected: false,
            severity: "high"
          },
          hasWebdriverWritable: {
            detected: false,
            severity: "high"
          },
          hasSeleniumProperty: {
            detected: false,
            severity: "high"
          },
          hasCDP: {
            detected: false,
            severity: "high"
          },
          hasPlaywright: {
            detected: false,
            severity: "high"
          },
          hasImpossibleDeviceMemory: {
            detected: false,
            severity: "high"
          },
          hasHighCPUCount: {
            detected: false,
            severity: "high"
          },
          hasMissingChromeObject: {
            detected: false,
            severity: "high"
          },
          hasWebdriverIframe: {
            detected: false,
            severity: "high"
          },
          hasWebdriverWorker: {
            detected: false,
            severity: "high"
          },
          hasMismatchWebGLInWorker: {
            detected: false,
            severity: "high"
          },
          hasMismatchPlatformIframe: {
            detected: false,
            severity: "high"
          },
          hasMismatchPlatformWorker: {
            detected: false,
            severity: "high"
          },
          hasSwiftshaderRenderer: {
            detected: false,
            severity: "low"
          },
          hasUTCTimezone: {
            detected: false,
            severity: "medium"
          },
          hasMismatchLanguages: {
            detected: false,
            severity: "low"
          },
          hasInconsistentEtsl: {
            detected: false,
            severity: "high"
          },
          hasBotUserAgent: {
            detected: false,
            severity: "high"
          },
          hasGPUMismatch: {
            detected: false,
            severity: "high"
          },
          hasPlatformMismatch: {
            detected: false,
            severity: "high"
          }
        }
      };
    }
    async collectSignal(e2) {
      try {
        return await e2();
      } catch {
        return r;
      }
    }
    generateFingerprintScannerId() {
      try {
        let e2 = this.fingerprint.signals, t2 = this.fingerprint.fastBotDetectionDetails;
        return [
          "FS1",
          [
            t2.headlessChromeScreenResolution.detected,
            t2.hasWebdriver.detected,
            t2.hasWebdriverWritable.detected,
            t2.hasSeleniumProperty.detected,
            t2.hasCDP.detected,
            t2.hasPlaywright.detected,
            t2.hasImpossibleDeviceMemory.detected,
            t2.hasHighCPUCount.detected,
            t2.hasMissingChromeObject.detected,
            t2.hasWebdriverIframe.detected,
            t2.hasWebdriverWorker.detected,
            t2.hasMismatchWebGLInWorker.detected,
            t2.hasMismatchPlatformIframe.detected,
            t2.hasMismatchPlatformWorker.detected,
            t2.hasSwiftshaderRenderer.detected,
            t2.hasUTCTimezone.detected,
            t2.hasMismatchLanguages.detected,
            t2.hasInconsistentEtsl.detected,
            t2.hasBotUserAgent.detected,
            t2.hasGPUMismatch.detected,
            t2.hasPlatformMismatch.detected
          ].map((e3) => e3 ? "1" : "0").join(""),
          `${[
            e2.automation.webdriver === true,
            e2.automation.webdriverWritable === true,
            e2.automation.selenium === true,
            e2.automation.cdp === true,
            e2.automation.playwright === true
          ].map((e3) => e3 ? "1" : "0").join("")}h${l(String(e2.automation.navigatorPropertyDescriptors)).slice(0, 4)}`,
          `${typeof e2.device.screenResolution.width == "number" ? e2.device.screenResolution.width : 0}x${typeof e2.device.screenResolution.height == "number" ? e2.device.screenResolution.height : 0}c${typeof e2.device.cpuCount == "number" ? String(e2.device.cpuCount).padStart(2, "0") : "00"}m${typeof e2.device.memory == "number" ? String(Math.round(e2.device.memory)).padStart(2, "0") : "00"}b${[
            e2.device.screenResolution.hasMultipleDisplays === true,
            e2.device.mediaQueries.prefersReducedMotion === true,
            e2.device.mediaQueries.prefersReducedTransparency === true,
            e2.device.mediaQueries.hover === true,
            e2.device.mediaQueries.anyHover === true
          ].map((e3) => e3 ? "1" : "0").join("")}h${l([
            e2.device.platform,
            e2.device.screenResolution.pixelDepth,
            e2.device.screenResolution.colorDepth,
            e2.device.multimediaDevices.speakers,
            e2.device.multimediaDevices.microphones,
            e2.device.multimediaDevices.webcams,
            e2.device.mediaQueries.prefersColorScheme,
            e2.device.mediaQueries.colorGamut,
            e2.device.mediaQueries.pointer,
            e2.device.mediaQueries.anyPointer,
            e2.device.mediaQueries.colorDepth,
            e2.device.keyboard.layout,
            e2.device.keyboard.layoutSize
          ].map((e3) => String(e3)).join("|")).slice(0, 6)}`,
          `f${typeof e2.browser.features.bitmask == "string" ? e2.browser.features.bitmask : "0".repeat(29)}e${typeof e2.browser.extensions.bitmask == "string" ? e2.browser.extensions.bitmask : "0".repeat(8)}p${[
            e2.browser.plugins.isValidPluginArray === true,
            e2.browser.plugins.pluginConsistency1 === true,
            e2.browser.plugins.pluginOverflow === true,
            e2.browser.toSourceError.hasToSource === true
          ].map((e3) => e3 ? "1" : "0").join("")}h${l([
            e2.browser.userAgent,
            e2.browser.etsl,
            e2.browser.maths,
            e2.browser.plugins.pluginCount,
            e2.browser.plugins.pluginNamesHash,
            e2.browser.toSourceError.toSourceError,
            e2.browser.highEntropyValues.architecture,
            e2.browser.highEntropyValues.bitness,
            e2.browser.highEntropyValues.platform,
            e2.browser.highEntropyValues.platformVersion,
            e2.browser.highEntropyValues.uaFullVersion,
            e2.browser.highEntropyValues.mobile,
            e2.browser.ai.summarizerAvailability,
            e2.browser.ai.summarizerLanguageAvailability
          ].map((e3) => String(e3)).join("|")).slice(0, 6)}`,
          `${[e2.graphics.canvas.hasModifiedCanvas === true].map((e3) => e3 ? "1" : "0").join("")}h${l([
            e2.graphics.webGL.vendor,
            e2.graphics.webGL.renderer,
            e2.graphics.webgpu.vendor,
            e2.graphics.webgpu.architecture,
            e2.graphics.webgpu.device,
            e2.graphics.webgpu.description,
            e2.graphics.canvas.canvasFingerprint
          ].map((e3) => String(e3)).join("|")).slice(0, 6)}`,
          `${[e2.codecs.hasMediaSource === true].map((e3) => e3 ? "1" : "0").join("")}h${l([
            e2.codecs.audioCanPlayTypeHash,
            e2.codecs.videoCanPlayTypeHash,
            e2.codecs.audioMediaSourceHash,
            e2.codecs.videoMediaSourceHash,
            e2.codecs.rtcAudioCapabilitiesHash,
            e2.codecs.rtcVideoCapabilitiesHash
          ].map((e3) => String(e3)).join("|")).slice(0, 6)}`,
          `${typeof e2.locale.languages.language == "string" ? e2.locale.languages.language.slice(0, 2).toLowerCase() : "xx"}${Array.isArray(e2.locale.languages.languages) ? e2.locale.languages.languages.length : 0}t${(typeof e2.locale.internationalization.timezone == "string" ? e2.locale.internationalization.timezone : "unknown").replace(/[\/\s]/g, "-")}_h${l([
            e2.locale.internationalization.timezone,
            e2.locale.internationalization.localeLanguage,
            Array.isArray(e2.locale.languages.languages) ? e2.locale.languages.languages.join(",") : e2.locale.languages.languages,
            e2.locale.languages.language
          ].map((e3) => String(e3)).join("|")).slice(0, 4)}`,
          `${[
            U(this.fingerprint, "iframe"),
            U(this.fingerprint, "worker"),
            e2.contexts.iframe.webdriver === true,
            e2.contexts.webWorker.webdriver === true
          ].map((e3) => e3 ? "1" : "0").join("")}h${l([
            e2.contexts.iframe.userAgent,
            e2.contexts.iframe.platform,
            e2.contexts.iframe.memory,
            e2.contexts.iframe.cpuCount,
            e2.contexts.iframe.language,
            e2.contexts.webWorker.userAgent,
            e2.contexts.webWorker.platform,
            e2.contexts.webWorker.memory,
            e2.contexts.webWorker.cpuCount,
            e2.contexts.webWorker.language,
            e2.contexts.webWorker.vendor,
            e2.contexts.webWorker.renderer
          ].map((e3) => String(e3)).join("|")).slice(0, 6)}`
        ].join("_");
      } catch (e2) {
        return console.error("Error generating fingerprint scanner id", e2), r;
      }
    }
    async encryptFingerprint(e2) {
      let t2 = "__DEFAULT_FPSCANNER_KEY__";
      return t2.indexOf("DEFAULT") > 0 && t2.indexOf("FPSCANNER") > 0 && console.warn('[fpscanner] WARNING: Using default encryption key! Run "npx fpscanner build --key=your-secret-key" to inject your own key. See: https://github.com/antoinevastel/fpscanner#advanced-custom-builds'), await Ve(JSON.stringify(e2), t2);
    }
    getDetectionRules() {
      return [
        {
          name: "headlessChromeScreenResolution",
          severity: o,
          test: ce
        },
        {
          name: "hasWebdriver",
          severity: o,
          test: le
        },
        {
          name: "hasWebdriverWritable",
          severity: o,
          test: Me
        },
        {
          name: "hasSeleniumProperty",
          severity: o,
          test: ue
        },
        {
          name: "hasCDP",
          severity: o,
          test: de
        },
        {
          name: "hasPlaywright",
          severity: o,
          test: fe
        },
        {
          name: "hasImpossibleDeviceMemory",
          severity: o,
          test: pe
        },
        {
          name: "hasHighCPUCount",
          severity: o,
          test: me
        },
        {
          name: "hasMissingChromeObject",
          severity: o,
          test: Te
        },
        {
          name: "hasWebdriverIframe",
          severity: o,
          test: Ee
        },
        {
          name: "hasWebdriverWorker",
          severity: o,
          test: De
        },
        {
          name: "hasMismatchWebGLInWorker",
          severity: o,
          test: Oe
        },
        {
          name: "hasMismatchPlatformIframe",
          severity: o,
          test: je
        },
        {
          name: "hasMismatchPlatformWorker",
          severity: o,
          test: Ae
        },
        {
          name: "hasSwiftshaderRenderer",
          severity: "low",
          test: Ne
        },
        {
          name: "hasUTCTimezone",
          severity: "medium",
          test: Pe
        },
        {
          name: "hasMismatchLanguages",
          severity: "low",
          test: $
        },
        {
          name: "hasInconsistentEtsl",
          severity: o,
          test: Le
        },
        {
          name: "hasBotUserAgent",
          severity: o,
          test: Re
        },
        {
          name: "hasGPUMismatch",
          severity: o,
          test: ze
        },
        {
          name: "hasPlatformMismatch",
          severity: o,
          test: Be
        }
      ];
    }
    runDetectionRules() {
      let e2 = this.getDetectionRules(), t2 = {
        headlessChromeScreenResolution: {
          detected: false,
          severity: "high"
        },
        hasWebdriver: {
          detected: false,
          severity: "high"
        },
        hasWebdriverWritable: {
          detected: false,
          severity: "high"
        },
        hasSeleniumProperty: {
          detected: false,
          severity: "high"
        },
        hasCDP: {
          detected: false,
          severity: "high"
        },
        hasPlaywright: {
          detected: false,
          severity: "high"
        },
        hasImpossibleDeviceMemory: {
          detected: false,
          severity: "high"
        },
        hasHighCPUCount: {
          detected: false,
          severity: "high"
        },
        hasMissingChromeObject: {
          detected: false,
          severity: "high"
        },
        hasWebdriverIframe: {
          detected: false,
          severity: "high"
        },
        hasWebdriverWorker: {
          detected: false,
          severity: "high"
        },
        hasMismatchWebGLInWorker: {
          detected: false,
          severity: "high"
        },
        hasMismatchPlatformIframe: {
          detected: false,
          severity: "high"
        },
        hasMismatchPlatformWorker: {
          detected: false,
          severity: "high"
        },
        hasSwiftshaderRenderer: {
          detected: false,
          severity: "low"
        },
        hasUTCTimezone: {
          detected: false,
          severity: "medium"
        },
        hasMismatchLanguages: {
          detected: false,
          severity: "low"
        },
        hasInconsistentEtsl: {
          detected: false,
          severity: "high"
        },
        hasBotUserAgent: {
          detected: false,
          severity: "high"
        },
        hasGPUMismatch: {
          detected: false,
          severity: "high"
        },
        hasPlatformMismatch: {
          detected: false,
          severity: "high"
        }
      };
      for (let n2 of e2)
        try {
          let e3 = n2.test(this.fingerprint);
          t2[n2.name] = {
            detected: e3,
            severity: n2.severity
          };
        } catch {
          t2[n2.name] = {
            detected: false,
            severity: n2.severity
          };
        }
      return t2;
    }
    async collectFingerprint(r2 = { encrypt: true }) {
      let { encrypt: i2 = true, skipWorker: o2 = false } = r2, s2 = this.fingerprint.signals, c2 = {
        webdriver: this.collectSignal(e),
        webdriverWritable: this.collectSignal(ae),
        selenium: this.collectSignal(ie),
        cdp: this.collectSignal(f),
        playwright: this.collectSignal(m),
        navigatorPropertyDescriptors: this.collectSignal(z),
        cpuCount: this.collectSignal(h),
        memory: this.collectSignal(_),
        platform: this.collectSignal(n),
        screenResolution: this.collectSignal(te),
        multimediaDevices: this.collectSignal(E),
        mediaQueries: this.collectSignal(q),
        keyboard: this.collectSignal(J),
        userAgent: this.collectSignal(t),
        browserFeatures: this.collectSignal(K),
        plugins: this.collectSignal(T),
        browserExtensions: this.collectSignal(W),
        highEntropyValues: this.collectSignal(y),
        etsl: this.collectSignal(v),
        maths: this.collectSignal(g),
        toSourceError: this.collectSignal(k),
        ai: this.collectSignal(se),
        webGL: this.collectSignal(p),
        webgpu: this.collectSignal(re),
        canvas: this.collectSignal(R),
        mediaCodecs: this.collectSignal(F),
        internationalization: this.collectSignal(ee),
        languages: this.collectSignal(ne),
        iframe: this.collectSignal(D),
        webWorker: o2 ? Promise.resolve({
          webdriver: a,
          userAgent: a,
          platform: a,
          memory: a,
          cpuCount: a,
          language: a,
          vendor: a,
          renderer: a
        }) : this.collectSignal(O),
        nonce: this.collectSignal(B),
        time: this.collectSignal(V),
        url: this.collectSignal(H)
      }, l2 = Object.keys(c2), u2 = await Promise.all(Object.values(c2)), d2 = Object.fromEntries(l2.map((e2, t2) => [e2, u2[t2]]));
      return s2.automation.webdriver = d2.webdriver, s2.automation.webdriverWritable = d2.webdriverWritable, s2.automation.selenium = d2.selenium, s2.automation.cdp = d2.cdp, s2.automation.playwright = d2.playwright, s2.automation.navigatorPropertyDescriptors = d2.navigatorPropertyDescriptors, s2.device.cpuCount = d2.cpuCount, s2.device.memory = d2.memory, s2.device.platform = d2.platform, s2.device.screenResolution = d2.screenResolution, s2.device.multimediaDevices = d2.multimediaDevices, s2.device.mediaQueries = d2.mediaQueries, s2.device.keyboard = d2.keyboard, s2.browser.userAgent = d2.userAgent, s2.browser.features = d2.browserFeatures, s2.browser.plugins = d2.plugins, s2.browser.extensions = d2.browserExtensions, s2.browser.highEntropyValues = d2.highEntropyValues, s2.browser.etsl = d2.etsl, s2.browser.maths = d2.maths, s2.browser.toSourceError = d2.toSourceError, s2.browser.ai = d2.ai, s2.graphics.webGL = d2.webGL, s2.graphics.webgpu = d2.webgpu, s2.graphics.canvas = d2.canvas, s2.codecs = d2.mediaCodecs, s2.locale.internationalization = d2.internationalization, s2.locale.languages = d2.languages, s2.contexts.iframe = d2.iframe, s2.contexts.webWorker = d2.webWorker, this.fingerprint.nonce = d2.nonce, this.fingerprint.time = d2.time, this.fingerprint.url = d2.url, this.fingerprint.fastBotDetectionDetails = this.runDetectionRules(), this.fingerprint.fastBotDetection = Object.values(this.fingerprint.fastBotDetectionDetails).some((e2) => e2.detected), this.fingerprint.fsid = this.generateFingerprintScannerId(), i2 ? await this.encryptFingerprint(JSON.stringify(this.fingerprint)) : this.fingerprint;
    }
  };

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

  // entry/fpscanner.js
  globalThis.__run = async () => {
    const s2 = new He;
    const r2 = await s2.collectFingerprint({ encrypt: false });
    return flat(r2);
  };
})();

;return await globalThis.__run();
})()
