// swprobe.ts <app folder> <chromium|firefox> <program>: what the app's own card check reads on this desktop
const [app, kind, exe] = process.argv.slice(2); const m = await import(`${app}/software-host.ts`);
const t = Date.now(); const r = await m.probeRenderer(kind, exe, "linux", kind === "chromium" ? ["--no-sandbox"] : []); console.log(kind.padEnd(9), JSON.stringify(r), r === undefined ? "NO ANSWER" : r === null || m.isSoftwareRenderer(r) ? "=> no card" : "=> card", `${Date.now() - t} ms`);
process.exit(0);
