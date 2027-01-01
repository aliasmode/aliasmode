import { afterEach, expect, spyOn, test } from "bun:test";
import { clockError, noteServerDate } from "./clock.ts";
import { buildNewProfile } from "./create.ts";
import { firefoxLaunchConfig, hostPersonaOs } from "./firefox-config.ts";
import { profileClockOffset } from "./fingerprint.ts";
import { lookupProxyExitLocation } from "./geoip.ts";
import { Launcher } from "./launcher.ts";
import { ProfileStore } from "./store.ts";
import type { Profile } from "./types.ts";

const header = (ms: number) => new Date(ms).toUTCString();
const forget = () => noteServerDate(header(Date.now()), Date.now(), Date.now());
afterEach(forget);

const SEEDS = Array.from({ length: 4_000 }, (_, index) => (index * 1_048_573 + 1) >>> 0);

test("every profile has a small clock error of its own, the same at every start, as large as its system has", () => {
  for (const [os, limit] of [["windows", 800], ["macos", 120], ["linux", 120]] as const) {
    const errors = SEEDS.map((seed) => profileClockOffset(seed, os));
    expect(SEEDS.map((seed) => profileClockOffset(seed, os))).toEqual(errors);
    expect(errors.every((error) => Number.isInteger(error) && Math.abs(error) <= limit)).toBe(true);
    const share = errors.filter((error) => Math.abs(error) < limit / 2).length / errors.length;
    expect(share).toBeGreaterThan(0.7);
    expect(share).toBeLessThan(0.8);
    expect(Math.abs(errors.reduce((sum, error) => sum + error, 0) / errors.length)).toBeLessThan(limit / 20);
    expect(new Set(errors).size).toBeGreaterThan(limit);
  }
});

const launcher = new Launcher({ store: new ProfileStore(":memory:"), binaryPath: "", hostPlatform: "linux", hostArch: "x64" });
const chromiumOffset = (profile: Profile) =>
  launcher.buildArgs(profile, 9333, "/data/profile", []).filter((arg) => arg.startsWith("--fingerprint-clock-offset=")).map((arg) => Number(arg.split("=")[1]));

test("both engines get the profile's clock error without a measurement, CloakBrowser gets none", () => {
  const chromium = buildNewProfile({ chromiumRuntime: "aliasmode", platformOs: "windows" }, () => false);
  expect(chromiumOffset(chromium)).toEqual([profileClockOffset(chromium.fingerprintSeed, "windows")]);
  const { chromiumRuntime: _runtime, identity: _identity, ...cloakbrowser } = chromium;
  expect(chromiumOffset(cloakbrowser)).toEqual([]);
  const firefox = buildNewProfile({ engine: "firefox" }, () => false);
  const own = profileClockOffset(firefox.fingerprintSeed, hostPersonaOs(process.platform));
  expect(firefoxLaunchConfig(firefox)["clock:offset"]).toBe(own);
  // The value of this launch wins over a stored one.
  firefox.firefox!.config["clock:offset"] = 99_999;
  expect(firefoxLaunchConfig(firefox)["clock:offset"]).toBe(own);
});

test("a proxy exit lookup measures this computer's clock, and every profile then shows only its own error", async () => {
  const chromium = buildNewProfile({ chromiumRuntime: "aliasmode", platformOs: "windows" }, () => false);
  const firefox = buildNewProfile({ engine: "firefox" }, () => false);
  const own = [chromiumOffset(chromium)[0]!, Number(firefoxLaunchConfig(firefox)["clock:offset"])];
  let port = 8080;
  for (const wrongBy of [90_000, -90_000, 5 * 3_600_000, 0]) {
    const fetchFn = async () => ({
      headers: new Headers({ date: header(Date.now() - wrongBy) }),
      json: async () => ({ timezone: "Europe/London", country_code: "GB" }),
    });
    await lookupProxyExitLocation({ type: "http", host: "proxy.example", port: String(port++), user: "", pass: "" }, { fetchFn });
    // The header has whole seconds, so half a second is left.
    expect(Math.abs(clockError() - wrongBy)).toBeLessThan(700);
    if (!wrongBy) expect(clockError()).toBe(0);
    expect([chromiumOffset(chromium)[0], firefoxLaunchConfig(firefox)["clock:offset"]]).toEqual(own.map((error) => error - clockError()));
  }
});

test("an answer without a usable Date header keeps the newest measurement; small and unproven errors do not count", () => {
  const now = Date.parse("2027-01-01T00:00:00Z") + 500;
  noteServerDate(header(now - 60_000), now, now);
  expect(clockError()).toBe(60_000);
  noteServerDate(null, now, now);
  noteServerDate("yesterday", now, now);
  expect(clockError()).toBe(60_000);
  noteServerDate(header(now - 1_000), now, now);
  expect(clockError()).toBe(0);
  noteServerDate(header(now - 2_000), now, now);
  expect(clockError()).toBe(2_000);
  // The server gave its time at the end of a request of six seconds: this clock is right.
  noteServerDate(header(now + 6_000), now, now + 6_000);
  expect(clockError()).toBe(0);
  noteServerDate(header(now + 3_000 - 60_000), now, now + 6_000);
  expect(clockError()).toBe(60_000);
});

test("a slow answer that fits the newest measurement does not replace it", () => {
  const now = Date.parse("2027-01-01T00:00:00Z") + 500;
  noteServerDate(header(now - 4_000), now, now);
  // Eight seconds long, the server gave its time at the end, in the middle, at the start.
  for (const at of [8_000, 4_000, 0]) {
    noteServerDate(header(now + at - 4_000), now, now + 8_000);
    expect(clockError()).toBe(4_000);
  }
  // Both headers rounded the other way: still the same clock.
  noteServerDate(header(now + 9_000 - 4_000), now, now + 8_000);
  expect(clockError()).toBe(4_000);
  // A quick answer corrects a measurement of a slow one.
  noteServerDate(header(now - 60_000), now, now + 8_000);
  expect(clockError()).toBe(64_000);
  noteServerDate(header(now - 60_000), now, now);
  expect(clockError()).toBe(60_000);
});

test("a measurement ends when the computer's clock is set", () => {
  const real = Date.now;
  let wrongBy = 60_000;
  const clock = spyOn(Date, "now").mockImplementation(() => real() + wrongBy);
  try {
    noteServerDate(header(real()), Date.now(), Date.now());
    expect(Math.abs(clockError() - 60_000)).toBeLessThan(700);
    wrongBy = 0;
    expect(clockError()).toBe(0);
  } finally {
    clock.mockRestore();
  }
});
