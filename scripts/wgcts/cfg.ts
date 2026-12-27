// bun cfg.ts <out.json> <own|claim system>: the launch settings of the app for a Firefox profile on this computer, with a drawing seed, for the WebGL pages
const [out, who] = process.argv.slice(2); const host = process.platform === "win32" ? "windows" : process.platform === "darwin" ? "macos" : "linux"; const os = who === "own" ? host : who;
const { buildNewProfile } = await import("../../create.ts"); const fc = await import("../../firefox-config.ts");
const made = buildNewProfile({ engine: "firefox", platformOs: os, name: "x" }, () => false, () => 4242);
const p = fc.completeProfileFingerprint({ ...made, id: "f4242", timezone: "America/Chicago", locale: "en-US" });
const c = fc.firefoxLaunchConfig(p, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, host, os === host && host !== "macos");
c["aliasmode:canvasSeed"] = 424242;
await Bun.write(out, JSON.stringify({ config: c, prefs: fc.firefoxStartupPrefs(p, process.platform, process.arch) })); console.log("settings", Object.keys(c).length); process.exit(0);
