(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  let v = speechSynthesis.getVoices(); for (let i = 0; !v.length && i < 60; i++) { await wait(100); v = speechSynthesis.getVoices(); }
  await wait(2000); v = speechSynthesis.getVoices();
  const out = { count: v.length, list: v.map((x) => `${x.name}|${x.lang}|${x.localService}|${x.default}|${x.voiceURI}`), said: {} };
  const say = (voice, text) => new Promise((done) => {
    const u = new SpeechSynthesisUtterance(text), ev = [], t0 = performance.now(); if (voice) u.voice = voice;
    for (const n of ["start", "end", "error", "boundary", "pause", "resume", "mark"]) u["on" + n] = (e) => {
      ev.push([n, e.charIndex, e.charLength, e.name, e.elapsedTime?.toFixed(2), Math.round(performance.now() - t0) + "ms", e.error].filter((x) => x !== undefined && x !== "").join(" "));
      if (n === "end" || n === "error") done(ev); };
    speechSynthesis.speak(u); setTimeout(() => done([...ev, "time over"]), 12000); });
  const english = v.filter((x) => /^en/.test(x.lang)), picks = [null, v.find((x) => x.default), english[0], english[1], english.at(-1), v.at(-1)], seen = new Set();
  for (const x of picks) { if (x === undefined) continue; const k = x ? x.voiceURI : "none chosen"; if (seen.has(k)) continue; seen.add(k); out.said[k] = await say(x, "The quick brown fox jumps over the lazy dog."); speechSynthesis.cancel(); await wait(400); }
  return out;
})()
