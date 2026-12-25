/**
 * bun scripts/chromium-machines.ts <aliasmode-chromium checkout>
 *
 * Writes chromium-data/machines.json, the part of the engine's tables that machine.ts draws from: the
 * GPU families of a system, their GPUs, and the CPU threads and the memory each GPU is sold with. Run it
 * again when a new engine changes its tables.
 */
import { join } from "node:path";

type Option = { weight: number; id: string; value: { cpu?: { logical_cores: number }; memory?: { total_bytes: number } } };
type Table = { option_sets: Array<{ key: Record<string, string>; options: Option[] }> };
type Family = { id: string; platform: string; backend: string; dispersion_weight?: number; host_requirements?: { architecture?: string } };

const profiles = join(process.argv[2] ?? "", "resources", "profiles");
const read = async (name: string) => await Bun.file(join(profiles, name)).json();
const table = async (name: string) => await read(join("dispersion", `${name}.json`)) as Table;

/** The values of one table by GPU, with equal lists stored once. */
async function byGpu(name: string, value: (option: Option) => number) {
  const lists: string[] = [];
  const indexes = new Map((await table(name)).option_sets.map(({ key, options }) => {
    const list = JSON.stringify(options.map((option) => [value(option), option.weight]));
    if (!lists.includes(list)) lists.push(list);
    return [key.gpu_identity!, lists.indexOf(list)];
  }));
  return { lists: lists.map((list) => JSON.parse(list) as Array<[number, number]>), indexes };
}

const cores = await byGpu("cpu", (option) => option.value.cpu!.logical_cores);
const memory = await byGpu("memory", (option) => option.value.memory!.total_bytes / 1024 ** 3);
const gpus = async (name: string) => Object.fromEntries((await table(name)).option_sets.map(({ key, options }) =>
  [key.anchor!, options.map(({ id, weight }) => [[cores.indexes.get(id)!, memory.indexes.get(id)!], weight])]));

const families: Record<string, Array<[string, number]>> = {};
for (const family of ((await read("catalogue.json")).anchors as Family[]).sort((a, b) => (a.id < b.id ? -1 : 1))) {
  if (family.backend.includes("SwiftShader")) continue;
  const architecture = family.host_requirements?.architecture;
  (families[architecture ? `${family.platform}-${architecture}` : family.platform] ??= []).push([family.id, family.dispersion_weight ?? 1]);
}

await Bun.write(join(import.meta.dir, "..", "chromium-data", "machines.json"), JSON.stringify({
  families, gpus: { gpu_identity: await gpus("gpu_identity"), gpu_identity_v2: await gpus("gpu_identity_v2") }, cores: cores.lists, memory: memory.lists,
}) + "\n");
