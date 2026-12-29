// bun scripts/bare/prefs.ts <out dir>: the start preferences that the app gives a Firefox profile, as they are now and without what this branch adds
import { writeFileSync } from "node:fs"; import { firefoxStartupPrefs } from "../../firefox-config.ts";
const profile = { id: "firefox-5", accId: "", name: "", group: "", username: "", password: "", twofa: "", proxy: null, ua: "", timezone: "", screenWidth: 1920, screenHeight: 1080, fingerprintSeed: 5,
  cookies: [], seeded: false, engine: "firefox", firefox: { version: 1, runtimeVersion: "159.0-beta.43", config: { "navigator.platform": "Win32" } } } as any;
const now = firefoxStartupPrefs(profile, "win32", "x64") as Record<string, unknown>, before = { ...now };
for (const k of Object.keys(before)) if (/^browser\.taskbar|privateWindowSeparation|winRegister|windowsLaunchOnLogin|notificationserver/.test(k)) delete before[k];
writeFileSync(`${process.argv[2]}/now.json`, JSON.stringify(now)); writeFileSync(`${process.argv[2]}/before.json`, JSON.stringify(before)); console.log(Object.keys(now).length, Object.keys(before).length);
