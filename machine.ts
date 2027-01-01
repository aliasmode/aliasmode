/**
 * The machine an AliasMode Chromium profile shows its pages: CPU threads, memory and screen. Fingerprint
 * Pro makes its visitor id of Chrome mainly from these three, at any address, so two profiles of one
 * computer with the same three can get one id. A new profile therefore takes a machine that no other
 * profile here has. (Its id of Firefox follows the address, so each proxy gives a Firefox profile its own.)
 *
 * Its graphics card is one of this computer's generation: strong checkers calculate on the card and know
 * the last digits that each generation gives.
 *
 * The engine draws the card, the threads and the memory from the profile's seed, so they are drawn here by
 * its rule (base/apostate/compose.cc) from its tables (scripts/chromium-machines.ts).
 */

import { createHash } from "node:crypto";
import { availableParallelism, totalmem } from "node:os";
import tables from "./chromium-data/machines.json";
import { screenShare, withDefaultBrowser } from "./create.ts";
import { CHROMIUM_HOST_GPU_ANCHOR, hostPlatformOs, needsOfficeMachine, platformFromUA } from "./fingerprint.ts";
import { hostGpu } from "./host-gpu.ts";
import type { Profile } from "./types.ts";

type Weighted<T> = Array<[value: T, weight: number]>;
/** GPUs that share their WebGL values. A family without `arch` or `table` belongs to both processors, or to both GPU tables. */
type Family = { id: string; os: string; arch?: string; table?: number; weight: number };

/** This computer: a profile never shows more threads or memory (GiB) than it has. */
export interface HostMachine {
  cores: number;
  memory: number;
  arch: string;
  os?: string;
  /** The vendor of its graphics card; none without a card. */
  gpu?: string;
  /** The generation of the card; none where the engine's list lacks it. */
  generation?: string;
}

const thisComputer = (): HostMachine => ({
  cores: availableParallelism(), memory: totalmem() / 1024 ** 3, arch: process.arch, os: hostPlatformOs(),
  gpu: hostGpu()?.vendor, generation: hostGpu()?.generation,
});

/** The nearest power of two, as navigator.deviceMemory rounds. */
function nearestPowerOfTwo(value: number): number {
  const lower = 2 ** Math.floor(Math.log2(value));
  return value - lower > lower / 2 ? lower * 2 : lower;
}

/** The engine's choice from one table: the first 64 bits of a hash of the seed's root and the table's name. */
function draw<T>(root: Buffer, table: string, options: Weighted<T>): T | undefined {
  const total = options.reduce((sum, [, weight]) => sum + weight, 0);
  const bits = createHash("sha256").update(root).update(`\0${table}\0\0\0\0\0`).digest().readBigUInt64BE();
  let left = Number((bits * BigInt(total)) >> 64n);
  return options.find(([, weight]) => (left -= weight) < 0)?.[0];
}

/**
 * The threads and the memory (GiB) the engine draws for a profile on this computer, undefined where it shows
 * the computer's own, and the generation (host-gpu.ts) of the GPU it draws.
 */
export function drawnMachine(profile: Profile, host = thisComputer()): { cores?: number; memory?: number; generation?: string } {
  const os = profile.platformOs || platformFromUA(profile.ua) || hostPlatformOs();
  const second = profile.identity?.gpuCatalogue === 2;
  const table = second ? "gpu_identity_v2" : "gpu_identity";
  const gpus = tables.gpus[table] as unknown as Record<string, Weighted<[cores: number, memory: number, generation?: string]>>;
  const arch = host.arch === "arm64" ? "arm" : "x86";
  const families = (tables.families as Family[]).filter((family) =>
    family.os === os && (family.arch ?? arch) === arch && [undefined, second ? 2 : 1].includes(family.table));
  // The version numbers in the root are the engine's own constants (compose.h kRoot*Epoch).
  const root = createHash("sha256").update(["apostate/fp/v1", 3, 2, "152.0.7977.83", os, profile.fingerprintSeed].join("\0")).digest();
  const stored = profile.identity?.gpu?.anchor;
  const family = stored && gpus[stored] ? stored : draw(root, "anchor", families.map(({ id, weight }) => [id, weight]));
  const gpu = family ? draw(root, table, gpus[family]!) : undefined;
  if (!gpu) return {};
  const fits = (list: number[][], most: number) => (list as Weighted<number>).filter(([value]) => value <= most);
  return {
    cores: draw(root, "cpu", fits(tables.cores[gpu[0]]!, host.cores)),
    // With the second table a computer that reports 31.8 GB counts as the 32 GB it was sold with.
    memory: draw(root, "memory", fits(tables.memory[gpu[1]]!, second ? Math.max(host.memory, nearestPowerOfTwo(host.memory)) : host.memory)),
    generation: gpu[2],
  };
}

/** The machine that the pages of an AliasMode Chromium profile see on this computer, as one text to compare. */
export function machineKey(profile: Profile, host = thisComputer()): string {
  const drawn = drawnMachine(profile, host);
  const cores = Math.min(profile.hardware?.cores ?? drawn.cores ?? host.cores, host.cores);
  // Chrome shows at most 32 GB.
  const memory = Math.min(nearestPowerOfTwo(drawn.memory ?? host.memory), 32);
  return `${cores} threads, ${memory} GB, ${profile.screenWidth}x${profile.screenHeight}`;
}

/** The machines of the profiles made since the app started: a Cloud profile is stored on this computer only when it opens. */
const made = new Map<string, string>();

/**
 * A new profile from `make` with a machine that no other profile has, or else out of 32 tries the one that the
 * fewest have for the share of people with its screen, so a rare screen is not used as often as a usual one. Its GPU is one that was sold with as few threads and as little memory as this computer has:
 * with any other the engine shows this computer's own, for example an Apple M4 Max with 8 threads. It is also
 * of this computer's generation, or else this computer's own GPU. Where the
 * profile needs an office computer (fingerprint.ts), it has 4 threads and 8 GB at most. `others`
 * are the profiles stored on this computer. For a new identity they hold the profile itself, so it leaves
 * its old machine too.
 */
export function withOwnMachine(make: () => Profile, others: Profile[], host = thisComputer()): Profile {
  return besideThese(others, host)(make);
}

/** withOwnMachine that works out the machines of `others` once, for an import of many profiles. */
function besideThese(others: Profile[], host: HostMachine): (make: () => Profile) => Profile {
  const stored = others.filter((other) => other.chromiumRuntime).map((other) => [other.id, machineKey(other, host)] as const);
  return (make) => chooseMachine(make, new Map([...made, ...stored]), host);
}

function chooseMachine(make: () => Profile, machines: Map<string, string>, host: HostMachine): Profile {
  let best = make();
  if (!best.chromiumRuntime) return best;
  const office = needsOfficeMachine(best.platformOs, host.os, host.gpu);
  // The engine draws a GPU of this computer's vendor.
  const sameVendor = !!host.gpu && !!best.identity?.gpu?.anchor?.startsWith(`${host.os}-`);
  const otherGeneration = 1e10;
  const cost = (profile: Profile) => {
    const { cores, memory, generation } = drawnMachine(profile, host);
    if (sameVendor && generation !== host.generation) return otherGeneration;
    const machine = machineKey(profile, host);
    const same = [...machines.values()].filter((other) => other === machine).length;
    return (cores && memory ? 0 : 1e9) + (office && (cores! > 4 || memory! > 8) ? 1e6 : 0) + same / screenShare(profile);
  };
  let lowest = cost(best);
  // A GPU of another generation is no try. The rarest generation is one in fifteen of the engine's list.
  for (let tries = 1, left = sameVendor && !host.generation ? 0 : 32 * 20; lowest > 0 && tries < 32 && left > 0; left--) {
    const profile = make();
    if (profile.fingerprintSeed === best.fingerprintSeed) break; // An imported profile that keeps its seed.
    const next = cost(profile);
    if (next < otherGeneration) tries++;
    if (next < lowest) [best, lowest] = [profile, next];
  }
  if (lowest === otherGeneration) {
    return chooseMachine(() => {
      const profile = make();
      return { ...profile, identity: { ...profile.identity, gpu: { vendor: host.gpu!, anchor: CHROMIUM_HOST_GPU_ANCHOR } } };
    }, machines, host);
  }
  made.set(best.id, machineKey(best, host));
  return best;
}

/**
 * withDefaultBrowser for imported and moved profiles, with the machine rule of a new one. Each further try
 * draws another seed, unless the profile keeps its own (`keepSeed`).
 */
export function defaultMachines(others: Profile[], host = thisComputer()): (profile: Profile, keepSeed?: boolean) => Profile {
  const choose = besideThese(others, host);
  return (profile, keepSeed = false) => {
    let tries = 0;
    return choose(() => withDefaultBrowser(tries++ && !keepSeed
      ? { ...profile, fingerprintSeed: crypto.getRandomValues(new Uint32Array(1))[0]! || 1 }
      : profile));
  };
}
