/**
 * The GPU of this computer, which new profiles keep to (GPU-family rule): a profile that claims
 * another vendor's GPU draws its pages on this one, and a site can compare the two.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type GpuVendor = "nvidia" | "intel" | "amd" | "apple" | "qualcomm";

/** `name` is the adapter's name on Windows, which Firefox takes a card's class from (firefoxCardName). */
export interface HostGpu { vendor: GpuVendor; name?: string }

// PCI vendor ids. Virtual and server display adapters (Hyper-V, VMware, VirtualBox, QEMU, ASPEED)
// have none here: such a computer draws in software and has no GPU family.
const PCI_VENDORS: Record<string, GpuVendor> = { "10de": "nvidia", "8086": "intel", "1002": "amd", "1022": "amd", "5143": "qualcomm" };

/** One display adapter from `Win32_VideoController`. */
interface WindowsAdapter { PNPDeviceID?: unknown; Name?: unknown; CurrentHorizontalResolution?: unknown }

/**
 * The adapter Chrome and Firefox draw on, from `Get-CimInstance Win32_VideoController` as JSON:
 * the one that drives a display, as the integrated GPU does in a laptop with two.
 */
export function windowsGpu(json: string): HostGpu | undefined {
  let parsed: unknown;
  try { parsed = JSON.parse(json); } catch { return undefined; }
  const adapters = (Array.isArray(parsed) ? parsed : [parsed]) as WindowsAdapter[];
  const vendorOf = (adapter: WindowsAdapter): GpuVendor | undefined => {
    const id = String(adapter?.PNPDeviceID ?? "").toUpperCase();
    if (/^ACPI\\QCOM/.test(id)) return "qualcomm";
    return PCI_VENDORS[/^PCI\\VEN_([0-9A-F]{4})/.exec(id)?.[1]?.toLowerCase() ?? ""];
  };
  const known = adapters.filter((adapter) => vendorOf(adapter));
  const drawing = known.find((adapter) => Number(adapter.CurrentHorizontalResolution) > 0) ?? known[0];
  return drawing && { vendor: vendorOf(drawing)!, ...(typeof drawing.Name === "string" && drawing.Name ? { name: drawing.Name } : {}) };
}

/** The vendor of the boot display GPU, or of the first GPU, under /sys/class/drm. */
export function linuxGpuVendor(drm = "/sys/class/drm", read = (path: string) => readFileSync(path, "utf8")): GpuVendor | undefined {
  let cards: string[];
  try { cards = readdirSync(drm).filter((name) => /^card\d+$/.test(name)).sort(); } catch { return undefined; }
  const vendors = cards.flatMap((card) => {
    try {
      const vendor = PCI_VENDORS[read(join(drm, card, "device", "vendor")).trim().replace(/^0x/, "").toLowerCase()];
      let boot = false;
      try { boot = read(join(drm, card, "device", "boot_vga")).trim() === "1"; } catch {}
      return vendor ? [{ vendor, boot }] : [];
    } catch {
      return [];
    }
  });
  return (vendors.find((card) => card.boot) ?? vendors[0])?.vendor;
}

/** How long one detection command may run before the vendor counts as not read yet. */
const DETECT_TIMEOUT_MS = 15_000;

/** A command's output, without blocking the event loop. Throws when it runs out of time or fails. */
export async function spawnText(command: string[]): Promise<string> {
  const child = Bun.spawn(command, { stdout: "pipe", stderr: "ignore", windowsHide: true, timeout: DETECT_TIMEOUT_MS });
  const [text, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);
  if (child.signalCode) throw new Error("GPU detection timed out");
  if (code !== 0) throw new Error(`GPU detection exited with code ${code}`);
  return text;
}

/**
 * The GPU vendor of an Intel Mac, from `system_profiler SPDisplaysDataType -json`. A Mac with
 * both draws WebGL on its integrated Intel GPU unless a page asks for high performance.
 */
export function intelMacGraphicsVendor(report: string): "intel" | "amd" | undefined {
  let cards: unknown;
  try {
    cards = (JSON.parse(report) as { SPDisplaysDataType?: unknown }).SPDisplaysDataType;
  } catch {
    return undefined;
  }
  if (!Array.isArray(cards)) return undefined;
  const names = cards.map((card) => ["spdisplays_vendor", "sppci_vendor", "sppci_model", "_name"]
    .map((key) => String(card?.[key] ?? "")).join(" ").toLowerCase());
  if (names.some((name) => name.includes("intel"))) return "intel";
  if (names.some((name) => /amd|radeon|vendor_ati|\bati\b/.test(name))) return "amd";
  return undefined;
}

/** Detect this computer's GPU. Undefined when it has none that a GPU family covers; rejects when it could not be read. */
export async function detectHostGpu(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
  run: (command: string[]) => Promise<string> = spawnText,
): Promise<HostGpu | undefined> {
  const gpu = (vendor: GpuVendor | undefined) => vendor && { vendor };
  if (platform === "darwin") {
    if (arch === "arm64") return gpu("apple");
    return gpu(intelMacGraphicsVendor(await run(["/usr/sbin/system_profiler", "SPDisplaysDataType", "-json"])));
  }
  if (platform === "linux") return gpu(linuxGpuVendor());
  if (platform === "win32") {
    // The full path also works when PATH has no PowerShell folder.
    const powershell = join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const script = "Get-CimInstance Win32_VideoController -ErrorAction Stop | Select-Object PNPDeviceID, Name, CurrentHorizontalResolution | ConvertTo-Json -Compress";
    return windowsGpu(await run([powershell, "-NoProfile", "-NonInteractive", "-Command", script]));
  }
  return undefined;
}

let known: { gpu: HostGpu | undefined } | undefined;
let reading: Promise<HostGpu | undefined> | undefined;

/**
 * Read this computer's GPU once per app run; a new profile waits for it. A failed or timed-out
 * read gives undefined (the profile stores no GPU decision) and is not kept, so the next one reads again.
 */
export function waitForHostGpu(detect: () => Promise<HostGpu | undefined> = detectHostGpu): Promise<HostGpu | undefined> {
  if (known) return Promise.resolve(known.gpu);
  reading ??= detect().then(
    (gpu) => (known = { gpu }).gpu,
    () => undefined,
  ).finally(() => { reading = undefined; });
  return reading;
}

/** This computer's GPU once read, else undefined (and the read starts). */
export function hostGpu(): HostGpu | undefined {
  if (!known) void waitForHostGpu();
  return known?.gpu;
}

/** Tests only: forget the read GPU. */
export function resetHostGpuForTest(): void {
  known = undefined;
  reading = undefined;
}
