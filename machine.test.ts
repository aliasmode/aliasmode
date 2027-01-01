import { expect, test } from "bun:test";
import { buildNewProfile } from "./create.ts";
import { drawnMachine, machineKey, withOwnMachine } from "./machine.ts";
import type { Profile } from "./types.ts";

const INTEL = "windows-d3d11-intel-79dfeb5b4f99";
const NVIDIA = "windows-d3d11-nvidia-0947761dfbe9";
const APPLE = "macos-metal-apple-850a91233555";

test("the threads and the memory of a seed are the engine's own", () => {
  // From the engine's reference (aliasmode-chromium scripts/profile_resolver.py), which its tests hold equal to the browser.
  for (const [platformOs, anchor, gpuCatalogue, fingerprintSeed, cores, memory, arch, drawnCores, drawnMemory] of [
    ["windows", INTEL, 2, 3273968006, 12, 31.8, "x64", 12, 16],
    ["windows", NVIDIA, 1, 3935348977, 12, 63.9, "x64", 8, 16],
    ["windows", undefined, 2, 2206632490, 8, 24, "x64", 6, 8],
    ["windows", undefined, 1, 3280070800, 16, 15.8, "x64", 12, 8],
    ["windows", undefined, 2, 3443818038, 10, 36, "arm64", undefined, 32],
    ["macos", APPLE, 2, 4180941929, 10, 31.8, "arm64", 10, 16],
    ["macos", APPLE, 1, 2060737144, 24, 63.9, "arm64", 8, 24],
    ["macos", undefined, 1, 3683092270, 8, 15.8, "arm64", undefined, undefined],
    ["linux", undefined, 2, 1272987057, 24, 63.9, "x64", 8, 16],
    ["linux", undefined, 1, 4217987068, 16, 15.8, "x64", 16, undefined],
  ] as const) {
    const profile = { platformOs, fingerprintSeed, identity: { gpuCatalogue, ...(anchor ? { gpu: { vendor: "x", anchor } } : {}) } } as unknown as Profile;
    expect(drawnMachine(profile, { cores, memory, arch }) as unknown).toEqual({ cores: drawnCores, memory: drawnMemory });
  }
});

const pc = { cores: 8, memory: 15.8, arch: "x64" };
/** New profiles with the seeds 1, 2, 3 …, so every run and every computer makes the same ones. */
// Their screen is no real one: the machines of profiles that other tests make in the same run stay known.
function chromium(anchor: string) {
  let seed = 1;
  return (): Profile => ({
    ...buildNewProfile({ engine: "chromium", chromiumRuntime: "aliasmode", platformOs: anchor.split("-")[0], screen: "1922x1082" }, () => false, () => seed++),
    identity: { gpu: { vendor: "x", anchor }, mediaCatalogue: 2, gpuCatalogue: 2 },
  });
}

test("a new Chromium profile takes a machine that no other profile has, then the one that the fewest have", () => {
  const profiles: Profile[] = [];
  const make = chromium(NVIDIA);
  const machines = () => Object.values(Object.groupBy(profiles, (profile) => machineKey(profile, pc))).map((same) => same!.length);
  // This computer can show 4, 6 or 8 threads with 8 or 16 GB, and the screen is given.
  for (let i = 0; i < 6; i++) profiles.push(withOwnMachine(make, profiles, pc));
  expect(machines()).toEqual([1, 1, 1, 1, 1, 1]);
  for (let i = 0; i < 6; i++) profiles.push(withOwnMachine(make, profiles, pc));
  expect(machines()).toEqual([2, 2, 2, 2, 2, 2]);
});

test("when every machine is taken, a usual screen is taken again before a rare one", () => {
  const office = { cores: 8, memory: 15.8, arch: "x64", os: "windows", gpu: "nvidia" };
  // Displays of 100% that people have: 1920x1080 27%, 3440x1440 1%.
  const screens = ["1920x1080", "3440x1440"];
  let next = 0;
  const make = chromium(NVIDIA);
  const profiles: Profile[] = [];
  for (let i = 0; i < 80; i++) {
    const [screenWidth, screenHeight] = screens[next++ % 2]!.split("x").map(Number) as [number, number];
    profiles.push(withOwnMachine(() => {
      const [width, height] = screens[next++ % 2]!.split("x").map(Number) as [number, number];
      return { ...make(), platformOs: "windows", screenWidth: width, screenHeight: height };
    }, profiles, office));
  }
  const rare = profiles.filter((profile) => profile.screenWidth === 3440).length;
  // Each machine once, then in proportion to the screens.
  expect(rare).toBeGreaterThan(0);
  expect(rare).toBeLessThan(16);
});

test("a new Mac profile names a chip that was sold with the threads and the memory of this Mac", () => {
  const macBook = { cores: 8, memory: 8, arch: "arm64" };
  const make = chromium(APPLE);
  for (let i = 0; i < 12; i++) {
    const profile = withOwnMachine(make, [], macBook);
    expect(drawnMachine(profile, macBook)).toEqual({ cores: 8, memory: 8 });
  }
});

test("a Windows profile on a Linux computer without a graphics card has 4 threads and 8 GB at most", () => {
  const server = { cores: 32, memory: 125.6, arch: "x64", os: "linux" };
  const machines = (gpu?: string) => {
    const make = chromium(INTEL);
    return Array.from({ length: 12 }, () => drawnMachine(withOwnMachine(make, [], { ...server, gpu }), server));
  };
  for (const { cores, memory } of machines()) expect([cores! <= 4, memory! <= 8]).toEqual([true, true]);
  expect(machines("nvidia").some(({ cores, memory }) => cores! > 4 || memory! > 8)).toBe(true);
});

test("a new identity leaves the machine of the old one", () => {
  const make = chromium(NVIDIA);
  const old = withOwnMachine(make, [], pc);
  const fresh = withOwnMachine(() => ({ ...make(), id: old.id }), [old], pc);
  expect(machineKey(fresh, pc)).not.toBe(machineKey(old, pc));
});

test("a Firefox profile is made once", () => {
  let made = 0;
  const profile = withOwnMachine(() => { made++; return buildNewProfile({ engine: "firefox" }, () => false); }, [], pc);
  expect([made, profile.engine]).toEqual([1, "firefox"]);
});
