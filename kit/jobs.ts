// bun jobs.ts <app folder> <jobs.json>: the starts for checkers.py, with the arguments the app itself gives. Environment: CR, FF = our browsers, SC, SF = stock; SOFT=1 on a computer without a graphics card
const [app, out] = process.argv.slice(2); const { CR, FF, SC, SF } = process.env as Record<string, string>; const soft = process.env.SOFT === "1";
const { buildNewProfile } = await import(`${app}/create.ts`); const fc = await import(`${app}/firefox-config.ts`); const { Launcher } = await import(`${app}/launcher.ts`); const { ProfileStore } = await import(`${app}/store.ts`); const hg = await import(`${app}/host-gpu.ts`);
const { createHash } = await import("node:crypto");
const gpu = await hg.waitForHostGpu(); console.log("card", JSON.stringify(gpu));
const store = new ProfileStore(":memory:"); const jobs: any[] = []; const OP = "https://overpoweredjs.com/", FP = "https://demo.fingerprint.com/playground";
const chromium = (seed: number) => {
  const made = buildNewProfile({ engine: "chromium", chromiumRuntime: "aliasmode", platformOs: "windows", name: "x" }, () => false);
  const p = fc.completeProfileFingerprint({ ...made, id: `c${seed}`, fingerprintSeed: seed, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, locale: "en-US" }); store.upsertProfile(p);
  const l: any = new Launcher({ store, dataRoot: "none", chromiumRuntimeRoot: "none", portRange: { start: 19400, end: 19499 }, ensureAliasmodeChromium: async () => CR, baseArgs: [], chromiumSandboxBlocked: () => false } as any);
  return (l.buildArgs(store.getProfile(p.id), 0, "X", [], undefined, false, false, undefined, false, undefined, soft, undefined) as string[]).filter((a) => !/^--(user-data-dir|remote-debugging|no-first-run|no-default)/.test(a) && !/^https?:|^about:/.test(a));
};
const ascii = (v: any) => JSON.stringify(v).replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
const chunks = (name: string, text: string) => Object.fromEntries(Array.from({ length: Math.ceil(text.length / 2047) }, (_, i) => [`${name}_${i + 1}`, text.slice(i * 2047, i * 2047 + 2047)]));
const firefox = (seed: number, change?: (c: any) => void) => {
  const made = buildNewProfile({ engine: "firefox", platformOs: "windows", name: "x" }, () => false, () => seed);
  const p = fc.completeProfileFingerprint({ ...made, id: `f${seed}`, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, locale: "en-US" });
  const c = fc.firefoxLaunchConfig(p, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, "windows", soft); change?.(c);
  const prefs = fc.firefoxStartupPrefs(p, "win32", "x64");
  return { env: { ...chunks("CAMOU_CONFIG", ascii(c)), ...chunks("CAMOU_PREFS", ascii(prefs)) }, note: `${c["webGl:renderer"] ?? "no card"} | seed ${c["aliasmode:canvasSeed"] ? "yes" : "no"} | threads ${c["navigator.hardwareConcurrency"]}` };
};
const gl = (c: any) => Object.keys(c).filter((k) => /^webGl2?:/.test(k));
const WRONG = "ANGLE (Intel, Intel(R) HD Graphics Direct3D11 vs_5_0 ps_5_0), or similar", OTHER = "ANGLE (NVIDIA, NVIDIA GeForce GTX 980 Direct3D11 vs_5_0 ps_5_0), or similar";
const add = (name: string, exe: string, kind: string, site: string, more: any = {}) => exe && jobs.push({ name, exe, kind, site, ...more });
for (const s of [4242, 777, 31337, 101]) add(`cr-op-${s}`, CR!, "chromium", OP, { args: chromium(s) });
add("cr-op-stock", SC!, "chromium", OP, { args: [] });
add("ff-op-a", FF!, "firefox", OP, firefox(11)); add("ff-op-b", FF!, "firefox", OP, firefox(22)); add("ff-op-a2", FF!, "firefox", OP, firefox(11));
add("ff-op-none", FF!, "firefox", OP, firefox(11, (c) => { for (const k of gl(c)) delete c[k]; }));
add("ff-op-other", FF!, "firefox", OP, firefox(11, (c) => { for (const k of gl(c)) if (/renderer$/i.test(k)) c[k] = OTHER; }));
add("ff-op-seed0", FF!, "firefox", OP, firefox(11, (c) => { c["aliasmode:canvasSeed"] = 0; }));
add("ff-op-stock", SF!, "firefox", OP);
for (const s of [4242, 777]) add(`cr-fp-${s}`, CR!, "chromium", FP, { args: chromium(s) });
add("ff-fp-a", FF!, "firefox", FP, firefox(11)); add("ff-fp-b", FF!, "firefox", FP, firefox(22));
await Bun.write(out!, JSON.stringify(jobs)); for (const j of jobs) console.log(j.name.padEnd(14), j.note ?? (j.args?.length ? j.args.find((a: string) => a.startsWith("--fingerprint-noise")) ?? "no change of pictures" : "stock")); process.exit(0);
