// bun handcfg.ts <windows|macos|linux> <out.json>: the settings the app gives a new Firefox profile of that system on this computer
const [os, out] = process.argv.slice(2), app = process.cwd(); const { buildNewProfile } = await import(`${app}/create.ts`); const fc = await import(`${app}/firefox-config.ts`);
const host = process.platform === "win32" ? "windows" : process.platform === "darwin" ? "macos" : "linux";
const made = buildNewProfile({ engine: "firefox", platformOs: os, name: "x" }, () => false, () => 777123);
const p = fc.completeProfileFingerprint({ ...made, id: "hand1", timezone: "America/Chicago", locale: "en-US" });
const config = fc.firefoxLaunchConfig(p, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, host, false);
await Bun.write(out, JSON.stringify({ config, prefs: fc.firefoxStartupPrefs(p, process.platform, process.arch) })); console.log(os, "on", host, Object.keys(config).length); process.exit(0);
