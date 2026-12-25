(async () => { // every voiceschanged event with its time, and the list once the local voices are there
  const t0 = performance.now(), get = () => speechSynthesis.getVoices(), ev = [], n = () => get().filter((v) => v.localService).length, first = get().length;
  speechSynthesis.addEventListener("voiceschanged", () => ev.push([Math.round(performance.now() - t0), get().length, n()]));
  while (!n() && performance.now() - t0 < 25000) await new Promise((r) => setTimeout(r, 50));
  await new Promise((r) => setTimeout(r, 700));
  return { lang: navigator.languages, first, ev, intl: Intl.DateTimeFormat().resolvedOptions().locale, voices: get().map((v) => [v.name, v.lang, v.localService, v.default, v.voiceURI === v.name ? "" : v.voiceURI].join("|")) };
})()
