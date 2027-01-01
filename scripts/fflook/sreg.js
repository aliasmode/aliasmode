(async () => {
  const sleep = (m) => new Promise((r) => setTimeout(r, m)), log = [], out = {}; for (const n of ["blur", "focus"]) addEventListener(n, () => log.push(n)); await sleep(1500);
  const ua = navigator.userAgent, list = /Windows/.test(ua) ? ["ms-settings"] : /Mac/.test(ua) ? ["facetime"] : ["mailto"];
  for (const s of ["amnone", ...list].slice(/Firefox/.test(ua) ? 0 : 1)) { log.length = 0; const a = document.hasFocus(); location.href = s + ":x"; await sleep(2500); out[s === "amnone" ? s : "own"] = [a, document.hasFocus(), log.join()].join("|"); }
  return out;
})()
