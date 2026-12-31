// bun appargs.ts <app folder> <chrome> <os> <seed> <software 0|1>: the switches the app starts a new profile with, one per line
const [app, chrome, os, seed, soft] = process.argv.slice(2);
const { buildNewProfile } = await import(`${app}/create.ts`); const { completeProfileFingerprint } = await import(`${app}/firefox-config.ts`); const { Launcher } = await import(`${app}/launcher.ts`); const { ProfileStore } = await import(`${app}/store.ts`);
const created = buildNewProfile({ engine: "chromium", chromiumRuntime: "aliasmode", platformOs: os, name: "x" }, () => false);
const profile = completeProfileFingerprint({ ...created, id: `flag-${os}`, fingerprintSeed: Number(seed), timezone: "America/Chicago", locale: "en-US" });
const store = new ProfileStore(":memory:"); store.upsertProfile(profile);
const l = new Launcher({ store, dataRoot: "/tmp/eng/e2e/none", chromiumRuntimeRoot: "/tmp/eng/e2e/none", portRange: { start: 19400, end: 19499 }, ensureAliasmodeChromium: async () => chrome, baseArgs: [], chromiumSandboxBlocked: () => false } as any);
const fonts = os === "linux" || os === process.env.OWN ? undefined : { os, dir: process.env[os === "macos" ? "MACFONTS" : "WINFONTS"]! };
const args = l.buildArgs(store.getProfile(profile.id), 0, "X", [], undefined, false, false, undefined, false, undefined, soft === "1", fonts) as string[];
console.log(args.filter((a) => !/^--(user-data-dir|remote-debugging|no-first-run|no-default)/.test(a) && !/^https?:|^about:/.test(a)).join("\n")); process.exit(0);
