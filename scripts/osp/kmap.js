(async () => { const m = await navigator.keyboard.getLayoutMap(); return Object.fromEntries([...m.entries()].sort()); })()
