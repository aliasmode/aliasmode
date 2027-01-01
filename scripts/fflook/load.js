(async () => {
  const o = { claimed: navigator.hardwareConcurrency }; if (!window.PressureObserver) return { none: 1 };
  const url = URL.createObjectURL(new Blob([`let x=1;while(true)x=Math.imul(x,48271)+1|0;`]));
  const watch = async (ms) => { const a = []; const p = new PressureObserver((r) => r.forEach((x) => a.push(x.state + (x.ownContributionEstimate === undefined ? "" : " " + x.ownContributionEstimate)))); await p.observe("cpu", { sampleInterval: 500 }); await new Promise((r) => setTimeout(r, ms)); p.disconnect(); return a.join(", ") || "no record"; };
  o.idle = await watch(4000); const w = []; for (let i = 0; i < o.claimed; i++) w.push(new Worker(url));
  o["busy with all claimed"] = await watch(9000); for (let i = 0; i < 16; i++) w.push(new Worker(url)); o["busy with more"] = await watch(9000); w.forEach((x) => x.terminate()); return o;
})()
