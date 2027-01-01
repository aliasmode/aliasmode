// bun newcards.ts <app folder> <chrome> <count> <out folder> [gens]: new Chromium profiles of this computer's own system, as the app makes them; writes the switches of each (new-<n>.flags)
// with "gens" also one Windows profile of every card generation (gen-<generation>.flags) and two macOS profiles, by fixed seeds
import { cpus } from "node:os";
const [app, chrome, count, out, gens] = process.argv.slice(2) as [string, string, string, string, string?];
const { buildNewProfile } = await import(`${app}/create.ts`); const { completeProfileFingerprint } = await import(`${app}/firefox-config.ts`); const { Launcher } = await import(`${app}/launcher.ts`); const { ProfileStore } = await import(`${app}/store.ts`);
const { withOwnMachine, drawnMachine } = await import(`${app}/machine.ts`); const { waitForHostGpu } = await import(`${app}/host-gpu.ts`); const { hostPlatformOs } = await import(`${app}/fingerprint.ts`);
console.log("processor:", cpus()[0]?.model, "| card of this computer:", JSON.stringify(await waitForHostGpu()));
const store = new ProfileStore(":memory:"); const made: any[] = []; const os = hostPlatformOs();
const start = performance.now();
for (let i = 0; i < Number(count); i++) { const p = completeProfileFingerprint({ ...withOwnMachine(() => buildNewProfile({ engine: "chromium", chromiumRuntime: "aliasmode", platformOs: os, name: "x" }, () => false), made), timezone: "America/Chicago", locale: "en-US" }); made.push(p); store.upsertProfile(p); }
console.log("made", made.length, "in", Math.round(performance.now() - start), "ms");
const l = new Launcher({ store, dataRoot: `${out}/none`, chromiumRuntimeRoot: `${out}/none`, portRange: { start: 19400, end: 19499 }, ensureAliasmodeChromium: async () => chrome, baseArgs: [], chromiumSandboxBlocked: () => false } as any);
let n = 0;
for (const p of made) { const a = l.buildArgs(store.getProfile(p.id), 0, "X", [], undefined, false, false, undefined, false, undefined, false, undefined) as string[];
  const d = drawnMachine(p); console.log(++n, "seed", p.fingerprintSeed, "card:", p.identity?.gpu?.anchor === "host" ? "its own" : d.generation, "threads", d.cores, "memory", d.memory, "screen", `${p.screenWidth}x${p.screenHeight}`);
  await Bun.write(`${out}/new-${n}.flags`, a.filter((x) => !/^--(user-data-dir|remote-debugging|no-first-run|no-default)/.test(x) && !/^https?:|^about:/.test(x)).join("\n") + "\n"); }
if (gens) { const { families } = await Bun.file(`${app}/chromium-data/machines.json`).json(); const seen = new Set<string>();
  for (const [os, prefix] of [["windows", "gen"], ["macos", "mac"]]) for (const f of families.filter((f: any) => f.os === os)) for (let seed = 1; seed <= 150; seed++) {
    const made = completeProfileFingerprint({ ...buildNewProfile({ engine: "chromium", chromiumRuntime: "aliasmode", platformOs: os, name: "x" }, () => false, () => seed), id: `${prefix}${seed}`, timezone: "America/Chicago", locale: "en-US" });
    const p = { ...made, id: `${prefix}-${f.id}-${seed}`, ...(os === "windows" ? { identity: { ...made.identity, gpu: { vendor: f.id.split("-")[2], anchor: f.id } } } : {}) } as any;
    const g = `${prefix}-${drawnMachine(p).generation ?? "none"}`; if (seen.has(g)) continue; seen.add(g); store.upsertProfile(p);
    const a = l.buildArgs(store.getProfile(p.id), 0, "X", [], undefined, false, false, undefined, false, undefined, false, undefined) as string[];
    console.log(g, "seed", p.fingerprintSeed, "family", f.id);
    await Bun.write(`${out}/${g}.flags`, a.filter((x) => !/^--(user-data-dir|remote-debugging|no-first-run|no-default)/.test(x) && !/^https?:|^about:/.test(x)).join("\n") + "\n"); } }
process.exit(0);
