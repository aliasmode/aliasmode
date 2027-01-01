(async () => { await new Promise((r) => setTimeout(r, 12000)); return { cores: navigator.hardwareConcurrency, now: Date.now() - performance.timeOrigin - performance.now() }; })()
