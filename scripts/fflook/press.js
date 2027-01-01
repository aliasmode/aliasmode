(async () => {
  const o = {}; const wait = (t) => new Promise(r => setTimeout(r, t));
  o.has = typeof PressureObserver; if (o.has === 'undefined') return o;
  o.src = [...(PressureObserver.knownSources || [])].join(); const log = []; const t0 = performance.now();
  try { const p = new PressureObserver((rs) => { for (const r of rs) log.push([Math.round(r.time - t0), r.state, r.ownContributionEstimate]); }); await p.observe('cpu', { sampleInterval: 1000 }); } catch (e) { o.err = String(e).slice(0, 120); return o; }
  await wait(12000); o.idle = log.length; const code = 'const e=performance.now()+17000;while(performance.now()<e);'; const u = URL.createObjectURL(new Blob([code]));
  const w = []; for (let i = 0; i < (navigator.hardwareConcurrency || 4); i++) w.push(new Worker(u)); await wait(18000); w.forEach(x => x.terminate()); await wait(8000);
  o.log = log.map(x => x.join(':')).join(' '); o.states = [...new Set(log.map(x => x[1]))].join(); return o;
})()
