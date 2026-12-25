// bun jobs.ts <app folder> <jobs.json>: the starts for checkers.py, with the arguments the app itself gives. Environment: CR, FF = our browsers, SC, SF = stock; SOFT=1 on a computer without a graphics card
const [app, out] = process.argv.slice(2); const { CR, FF, SC, SF } = process.env as Record<string, string>; const soft = process.env.SOFT === "1";
const { buildNewProfile } = await import(`${app}/create.ts`); const fc = await import(`${app}/firefox-config.ts`); const { Launcher } = await import(`${app}/launcher.ts`); const { withOwnMachine, machineKey } = await import(`${app}/machine.ts`); const { ProfileStore } = await import(`${app}/store.ts`); const hg = await import(`${app}/host-gpu.ts`);
const { createHash } = await import("node:crypto");
const gpu = await hg.waitForHostGpu(); console.log("card", JSON.stringify(gpu));
const store = new ProfileStore(":memory:"); const jobs: any[] = []; const OP = "https://overpoweredjs.com/", FP = "https://demo.fingerprint.com/playground";
// As in the app: each new profile takes a machine (threads, memory, screen) that no other has. Fixed seeds, so a run can be repeated.
const SEEDS = [4242, 777, 31337, ...Array.from({ length: 200 }, (_, i) => 1000 + i * 7919)];
const chromium = () => {
  const p = withOwnMachine(() => { const seed = SEEDS.shift()!; const made = buildNewProfile({ engine: "chromium", chromiumRuntime: "aliasmode", platformOs: "windows", name: "x" }, () => false);
    return fc.completeProfileFingerprint({ ...made, id: `c${seed}`, fingerprintSeed: seed, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, locale: "en-US" }); }, []);
  store.upsertProfile(p); console.log("profile", p.id, machineKey(p));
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
const OTHER = "ANGLE (NVIDIA, NVIDIA GeForce GTX 980 Direct3D11 vs_5_0 ps_5_0), or similar";
// Fingerprint's page refuses more than about four visits per address in a few minutes: one of them in every group of three windows.
const withGl = (a: string[]) => a.map((x) => x.startsWith("--fingerprint-noise=") ? x.replace(",webgl=0", "") : x); 
const op: any[] = [], fp: any[] = []; const to = (list: any[], name: string, exe: string | undefined, kind: string, site: string, more: any = {}) => { if (exe) list.push({ name, exe, kind, site, ...more }); };
for (const s of ["1", "2", "3"]) { const a = chromium(); to(op, `cr-op-${s}-gl`, CR, "chromium", OP, { args: withGl(a) }); to(fp, `cr-fp-${s}-gl`, CR, "chromium", FP, { args: withGl(a) }); to(op, `cr-op-${s}`, CR, "chromium", OP, { args: a }); to(fp, `cr-fp-${s}`, CR, "chromium", FP, { args: a }); }
to(op, "cr-op-stock", SC, "chromium", OP, { args: [] }); to(fp, "cr-fp-stock", SC, "chromium", FP, { args: [] });
to(op, "ff-op-a", FF, "firefox", OP, firefox(11)); to(op, "ff-op-b", FF, "firefox", OP, firefox(22)); to(op, "ff-op-a2", FF, "firefox", OP, firefox(11));
to(op, "ff-op-none", FF, "firefox", OP, firefox(11, (c) => { for (const k of gl(c)) delete c[k]; }));
to(op, "ff-op-other", FF, "firefox", OP, firefox(11, (c) => { for (const k of gl(c)) if (/renderer$/i.test(k)) c[k] = OTHER; }));
to(op, "ff-op-seed0", FF, "firefox", OP, firefox(11, (c) => { c["aliasmode:canvasSeed"] = 0; }));
to(op, "ff-op-stock", SF, "firefox", OP); to(fp, "ff-fp-a", FF, "firefox", FP, firefox(11)); to(fp, "ff-fp-b", FF, "firefox", FP, firefox(22));
while (op.length || fp.length) { jobs.push(...fp.splice(0, 1), ...op.splice(0, 2)); }
await Bun.write(out!, JSON.stringify(jobs)); for (const j of jobs) console.log(j.name.padEnd(14), j.note ?? (j.args?.length ? j.args.find((a: string) => a.startsWith("--fingerprint-noise")) ?? "no change of pictures" : "stock")); process.exit(0);
