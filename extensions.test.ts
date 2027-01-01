import { expect, test } from "bun:test";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  extensionNeedsDeveloperMode,
  installAmoAddon,
  installExtension,
  installFirefoxAddon,
  installWebStoreExtension,
  isFirefoxAddonId,
  isWebStoreExtensionId,
  extensionControlsProxy,
  manifestRequestsUserScripts,
  parseAmoSlug,
  parseWebStoreExtensionId,
  readManifestName,
} from "./extensions.ts";

function concat(...chunks: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(chunks.reduce((n, chunk) => n + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.length; }
  return out;
}

function uint32(value: number): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value, true);
  return out;
}

function storedZip(files: Record<string, string>): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const entries: { name: Uint8Array; len: number; off: number }[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const encodedName = enc.encode(name);
    const data = enc.encode(content);
    const local = new Uint8Array(30 + encodedName.length);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint32(18, data.length, true);
    localView.setUint32(22, data.length, true);
    localView.setUint16(26, encodedName.length, true);
    local.set(encodedName, 30);
    entries.push({ name: encodedName, len: data.length, off: offset });
    chunks.push(local, data);
    offset += local.length + data.length;
  }
  const centralStart = offset;
  for (const entry of entries) {
    const central = new Uint8Array(46 + entry.name.length);
    const centralView = new DataView(central.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint32(20, entry.len, true);
    centralView.setUint32(24, entry.len, true);
    centralView.setUint16(28, entry.name.length, true);
    centralView.setUint32(42, entry.off, true);
    central.set(entry.name, 46);
    chunks.push(central);
    offset += central.length;
  }
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(8, entries.length, true);
  endView.setUint16(10, entries.length, true);
  endView.setUint32(12, offset - centralStart, true);
  endView.setUint32(16, centralStart, true);
  return concat(...chunks, end);
}

function extensionId(publicKey: Uint8Array): string {
  const digest = createHash("sha256").update(publicKey).digest();
  return [...digest.subarray(0, 16)]
    .map((byte) => String.fromCharCode(97 + (byte >> 4), 97 + (byte & 15)))
    .join("");
}

const fixtureKeys = generateKeyPairSync("rsa", { modulusLength: 1024 });
const fixturePublicKey = new Uint8Array(
  fixtureKeys.publicKey.export({ format: "der", type: "spki" }),
);

function crx2(zip: Uint8Array): Uint8Array {
  const signature = new Uint8Array(sign("sha1", zip, fixtureKeys.privateKey));
  return concat(
    new TextEncoder().encode("Cr24"),
    uint32(2),
    uint32(fixturePublicKey.length),
    uint32(signature.length),
    fixturePublicKey,
    signature,
    zip,
  );
}

test("accepts extension IDs and official current or legacy Store URLs", () => {
  const id = "aapbdbdomjkkjkaonfhkkikfgjllcleb";
  expect(parseWebStoreExtensionId(id)).toBe(id);
  expect(parseWebStoreExtensionId(`https://chromewebstore.google.com/detail/google-translate/${id}?hl=en`)).toBe(id);
  expect(parseWebStoreExtensionId(`https://chrome.google.com/webstore/detail/google-translate/${id}`)).toBe(id);
});

test("rejects malformed IDs and non-Store hosts", () => {
  for (const source of [
    "not-an-extension",
    "https://example.com/detail/aapbdbdomjkkjkaonfhkkikfgjllcleb",
    "https://chromewebstore.google.com.evil.example/detail/x/aapbdbdomjkkjkaonfhkkikfgjllcleb",
    "http://chromewebstore.google.com/detail/x/aapbdbdomjkkjkaonfhkkikfgjllcleb",
  ]) expect(() => parseWebStoreExtensionId(source)).toThrow("Chrome Web Store");
});

test("downloads an official CRX, preserves its ID, and resolves its localized name", async () => {
  const id = extensionId(fixturePublicKey);
  const bytes = crx2(storedZip({
    "manifest.json": JSON.stringify({ manifest_version: 3, name: "__MSG_extensionName__", version: "1", default_locale: "en" }),
    "_locales/en/messages.json": JSON.stringify({ extensionName: { message: "Fixture Extension" } }),
  }));
  const root = mkdtempSync(join(tmpdir(), "aliasmode-extension-"));
  let requested = "";

  const installed = await installWebStoreExtension(id, root, async (input) => {
    requested = String(input);
    return new Response(bytes.buffer as ArrayBuffer, { status: 200 });
  });

  const url = new URL(requested);
  expect(url.origin + url.pathname).toBe("https://clients2.google.com/service/update2/crx");
  expect(url.searchParams.get("response")).toBe("redirect");
  expect(url.searchParams.get("acceptformat")).toBe("crx2,crx3");
  expect(url.searchParams.get("x")).toBe(`id=${id}&uc`);
  expect(installed).toMatchObject({ id, name: "Fixture Extension" });
  expect(JSON.parse(readFileSync(join(installed.loadDir, "manifest.json"), "utf8")).key)
    .toBe(Buffer.from(fixturePublicKey).toString("base64"));
});

test("rejects a downloaded CRX with a different identity and removes its files", async () => {
  const requestedId = "a".repeat(32);
  expect(requestedId).not.toBe(extensionId(fixturePublicKey));
  const bytes = crx2(storedZip({ "manifest.json": '{"manifest_version":3,"name":"Wrong","version":"1"}' }));
  const root = mkdtempSync(join(tmpdir(), "aliasmode-extension-"));

  await expect(installWebStoreExtension(requestedId, root, async () => new Response(bytes.buffer as ArrayBuffer)))
    .rejects.toThrow("does not match");
  expect(existsSync(join(root, requestedId))).toBe(false);
});

test("does not read localized names outside the extension directory", () => {
  const root = mkdtempSync(join(tmpdir(), "aliasmode-extension-locale-"));
  const dir = join(root, "installed");
  mkdirSync(dir);
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({
    name: "__MSG_extensionName__",
    default_locale: "../..",
  }));
  writeFileSync(join(root, "messages.json"), JSON.stringify({
    extensionName: { message: "Outside Name" },
  }));

  expect(readManifestName(dir, "Fallback Name")).toBe("Fallback Name");
});

test("reads add-on slugs from addons.mozilla.org links and tells Firefox IDs from Chrome IDs", () => {
  expect(parseAmoSlug("https://addons.mozilla.org/en-US/firefox/addon/ublock-origin/")).toBe("ublock-origin");
  expect(parseAmoSlug("https://addons.mozilla.org/firefox/addon/darkreader/?utm_source=x")).toBe("darkreader");
  expect(() => parseAmoSlug("https://example.com/firefox/addon/ublock-origin/")).toThrow();
  expect(() => parseAmoSlug("https://addons.mozilla.org/en-US/firefox/")).toThrow();
  expect(isFirefoxAddonId("uBlock0@raymondhill.net")).toBe(true);
  expect(isFirefoxAddonId("{d10d0bf8-f5b5-c8b4-a8b2-2b9879e08c5d}")).toBe(true);
  expect(isFirefoxAddonId("cjpalhdlnbpafiamejdnhcphjbkeiagm")).toBe(false);
  expect(isFirefoxAddonId("ext0123456789ab")).toBe(false);
  expect(isFirefoxAddonId("../x@y")).toBe(false);
});

test("installs the signed addons.mozilla.org file under the add-on ID the site names", async () => {
  const root = mkdtempSync(join(tmpdir(), "aliasmode-amo-"));
  // A signed AMO file may name no ID in its manifest; the ID lives in its signature.
  const xpi = storedZip({ "manifest.json": JSON.stringify({ name: "Dark Reader" }), "META-INF/mozilla.rsa": "sig" });
  const hash = createHash("sha256").update(xpi).digest("hex");
  const requested: string[] = [];
  const fetcher = async (input: string | URL | Request) => {
    const url = String(input);
    requested.push(url);
    if (url.includes("/api/v5/")) {
      return Response.json({
        guid: "addon@darkreader.org", type: "extension", name: { "en-US": "Dark Reader" },
        current_version: { file: { url: "https://addons.mozilla.org/firefox/downloads/file/1/darkreader.xpi", hash: `sha256:${hash}` } },
      });
    }
    return new Response(Buffer.from(xpi));
  };
  const installed = await installAmoAddon("https://addons.mozilla.org/en-US/firefox/addon/darkreader/", root, fetcher);
  expect(requested[0]).toBe("https://addons.mozilla.org/api/v5/addons/addon/darkreader/");
  expect(installed).toEqual({ id: "addon@darkreader.org", name: "Dark Reader", loadDir: join(root, "addon@darkreader.org", "addon@darkreader.org.xpi") });
  expect(readFileSync(installed.loadDir).equals(Buffer.from(xpi))).toBe(true);

  const tampered = async (input: string | URL | Request) =>
    String(input).includes("/api/v5/") ? fetcher(input) : new Response(Buffer.from(storedZip({ "manifest.json": "{}", "META-INF/mozilla.rsa": "x" })));
  await expect(installAmoAddon("https://addons.mozilla.org/firefox/addon/darkreader/", root, tampered)).rejects.toThrow(/does not match/);
});

test("an uploaded add-on needs a Mozilla signature and an ID in its manifest", async () => {
  const root = mkdtempSync(join(tmpdir(), "aliasmode-xpi-"));
  const manifest = JSON.stringify({ name: "uBlock Origin", browser_specific_settings: { gecko: { id: "uBlock0@raymondhill.net" } } });
  const installed = await installFirefoxAddon(storedZip({ "manifest.json": manifest, "META-INF/mozilla.rsa": "sig" }), "ublock", root);
  expect(installed.id).toBe("uBlock0@raymondhill.net");
  expect(installed.name).toBe("uBlock Origin");
  expect(existsSync(installed.loadDir)).toBe(true);
  await expect(installFirefoxAddon(storedZip({ "manifest.json": manifest }), "x", root)).rejects.toThrow(/not signed/);
  await expect(installFirefoxAddon(storedZip({ "manifest.json": "{}", "META-INF/mozilla.rsa": "sig" }), "x", root)).rejects.toThrow(/no ID/);
});

test("an uploaded extension without a key has the same id on every computer", async () => {
  const root = mkdtempSync(join(tmpdir(), "aliasmode-upload-"));
  const zip = (version: string, key?: string) => storedZip({ "manifest.json": JSON.stringify({ manifest_version: 3, name: "Own", version, ...(key ? { key } : {}) }) });
  const keyOf = async (bytes: Uint8Array, folder: string) =>
    JSON.parse(readFileSync(join((await installExtension(bytes, folder, "Own", root)).loadDir, "manifest.json"), "utf8")).key;
  const first = await keyOf(zip("1"), "extfirst0000001");
  expect(first).toBe(createHash("sha256").update(zip("1")).digest("base64"));
  expect(await keyOf(zip("1"), "extsecond000001")).toBe(first);
  expect(await keyOf(zip("2"), "extthird0000001")).not.toBe(first);
  expect(await keyOf(zip("1", "b3du"), "extowner0000001")).toBe("b3du");
});

test("detects local uploads and userScripts manifests for Chromium Developer Mode", async () => {
  const root = mkdtempSync(join(tmpdir(), "aliasmode-devmode-"));
  const storeId = "aapbdbdomjkkjkaonfhkkikfgjllcleb";
  const plainDir = join(root, "plain");
  const userScriptsDir = join(root, "userscripts");
  const optionalUserScriptsDir = join(root, "optional-userscripts");
  mkdirSync(plainDir, { recursive: true });
  mkdirSync(userScriptsDir, { recursive: true });
  mkdirSync(optionalUserScriptsDir, { recursive: true });
  writeFileSync(join(plainDir, "manifest.json"), JSON.stringify({ manifest_version: 3, name: "Plain", version: "1", permissions: ["storage"] }));
  writeFileSync(join(userScriptsDir, "manifest.json"), "\uFEFF" + JSON.stringify({ manifest_version: 3, name: "Tampermonkey", version: "1", permissions: ["userScripts"] }));
  writeFileSync(join(optionalUserScriptsDir, "manifest.json"), JSON.stringify({ manifest_version: 3, name: "Optional", version: "1", optional_permissions: ["userScripts"] }));

  expect(isWebStoreExtensionId(storeId)).toBe(true);
  expect(isWebStoreExtensionId("ext0123456789ab")).toBe(false);
  expect(manifestRequestsUserScripts(plainDir)).toBe(false);
  expect(manifestRequestsUserScripts(userScriptsDir)).toBe(true);
  expect(manifestRequestsUserScripts(optionalUserScriptsDir)).toBe(true);
  expect(manifestRequestsUserScripts(join(root, "missing"))).toBe(false);

  expect(extensionNeedsDeveloperMode(storeId, plainDir)).toBe(false);
  expect(extensionNeedsDeveloperMode(storeId, userScriptsDir)).toBe(true);
  expect(extensionNeedsDeveloperMode(storeId, optionalUserScriptsDir)).toBe(true);
  expect(extensionNeedsDeveloperMode("ext0123456789ab", plainDir)).toBe(true);
  expect(extensionNeedsDeveloperMode("uBlock0@raymondhill.net", userScriptsDir)).toBe(false);

  // UTF-8 BOM in manifest.json should still resolve name and allow CRX key injection.
  expect(readManifestName(userScriptsDir, "Fallback")).toBe("Tampermonkey");
  const bomCrx = crx2(storedZip({ "manifest.json": "\uFEFF" + JSON.stringify({ manifest_version: 3, name: "BOM Ext", version: "1" }) }));
  const installed = await installExtension(bomCrx, "extbom00000001", "Fallback", root);
  expect(installed.name).toBe("BOM Ext");
  expect(JSON.parse(readFileSync(join(installed.loadDir, "manifest.json"), "utf8")).key)
    .toBe(Buffer.from(fixturePublicKey).toString("base64"));
});


test("finds the extensions that ask for the proxy permission, unpacked or as a Firefox add-on file", async () => {
  const root = mkdtempSync(join(tmpdir(), "aliasmode-proxyperm-"));
  const manifest = (fields: object) => JSON.stringify({ manifest_version: 3, name: "x", version: "1", ...fields });
  const unpacked = (name: string, text: string) => {
    mkdirSync(join(root, name));
    writeFileSync(join(root, name, "manifest.json"), text);
    return join(root, name);
  };
  const addon = join(root, "addon.xpi");
  writeFileSync(addon, storedZip({ "manifest.json": manifest({ permissions: ["proxy"] }) }));
  expect(await extensionControlsProxy(unpacked("asks", manifest({ permissions: ["proxy"] })))).toBe(true);
  expect(await extensionControlsProxy(unpacked("optional", manifest({ optional_permissions: ["proxy"] })))).toBe(true);
  expect(await extensionControlsProxy(unpacked("plain", manifest({ permissions: ["storage"] })))).toBe(false);
  expect(await extensionControlsProxy(addon)).toBe(true);
  expect(await extensionControlsProxy(join(root, "missing"))).toBe(false);
});
