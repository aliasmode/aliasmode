import { createHmac, randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { normalizeProxySpec, parseProxySpec, proxyHostPort, proxyLegacyString, proxyUrl } from "./proxy.ts";
import { maskSecrets, maskableSecrets } from "./script-secrets.ts";
import type { ProxySpec, ProxyType } from "./types.ts";

export type AgentSecretKind = "credential" | "proxy" | "secret";

export interface AgentCredentialSecret {
  id: string;
  kind: "credential";
  label: string;
  username?: string;
  email?: string;
  password?: string;
  emailPassword?: string;
  totpSecret?: string;
  allowedDomains?: string[];
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AgentProxySecret {
  id: string;
  kind: "proxy";
  label: string;
  proxy: ProxySpec;
  createdAt: string;
  updatedAt: string;
}

export interface AgentGenericSecret {
  id: string;
  kind: "secret";
  label: string;
  value: string;
  allowedDomains?: string[];
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export type AgentSecretEntry = AgentCredentialSecret | AgentProxySecret | AgentGenericSecret;

/** Safe metadata view returned to the UI and the AI model — never contains raw secret values. */
export interface AgentSecretSummary {
  id: string;
  kind: AgentSecretKind;
  label: string;
  fields: string[];
  usernamePreview?: string;
  proxyHostPort?: string;
  proxyType?: ProxyType;
  allowedDomains: string[];
  hasTotp?: boolean;
  notes?: string;
  placeholders: string[];
  /** A proxy from the Proxies page ("Not in use"); it is managed there. */
  fromPool?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AgentSecretSaveInput {
  id?: string;
  kind: AgentSecretKind;
  label: string;
  username?: string;
  email?: string;
  password?: string;
  emailPassword?: string;
  totpSecret?: string;
  allowedDomains?: string[] | string;
  notes?: string;
  proxy?: ProxySpec | string | { type?: string; host?: string; port?: string; user?: string; pass?: string };
  proxyInput?: string;
  proxyType?: ProxyType;
  value?: string;
}

export interface ProfileSecretValues {
  username?: string;
  password?: string;
  email?: string;
  emailPassword?: string;
  twofa?: string;
}

export type GetProfileSecrets = (profileId: string) => Promise<ProfileSecretValues | null> | ProfileSecretValues | null;

export class AgentSecretError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
    this.name = "AgentSecretError";
  }
}

interface VaultFile {
  version: 1;
  entries: AgentSecretEntry[];
}

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const SECRET_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const ANY_PLACEHOLDER_RE = /\{\{(cred|proxy|secret|profile):[^}]*\}\}/;
const PLACEHOLDER_GLOBAL_RE = /\{\{(cred|proxy|secret|profile):([^}]*)\}\}/g;
const PROFILE_CREATE_TOOLS: Record<string, true> = { aliasmode_profile_create: true, aliasmode_profiles_create: true };
const PROFILE_UPDATE_TOOLS: Record<string, true> = { aliasmode_profile_update: true, aliasmode_profiles_update: true };
const PROFILE_CRED_FIELDS = ["username", "password", "email", "emailPassword", "twofa"] as const;
const CRED_PLACEHOLDER_FIELDS: Record<string, true> = { username: true, email: true, password: true, emailPassword: true, totp: true, totpSecret: true };
const PROFILE_PLACEHOLDER_FIELDS: Record<string, true> = { username: true, password: true, email: true, emailPassword: true, twofa: true, totp: true };
const PROFILE_CREATE_ALLOWED_KEYS: Record<string, true> = {
  proxy: true, proxySecretId: true, credentialSecretId: true,
  username: true, password: true, email: true, emailPassword: true, twofa: true,
};
const PROFILE_UPDATE_ALLOWED_TOP: Record<string, true> = { set: true, proxy: true, proxySecretId: true, credentialSecretId: true };
const PROFILE_UPDATE_ALLOWED_SET: Record<string, true> = {
  proxy: true, proxySecretId: true, credentialSecretId: true,
  username: true, password: true, email: true, emailPassword: true, twofa: true,
};

/**
 * Decode an RFC 4648 base32 string strictly after stripping whitespace, hyphens, and trailing padding.
 * Throws AgentSecretError if any invalid character is present or the result is empty.
 */
export function decodeBase32Strict(base32Secret: string): Buffer {
  const stripped = String(base32Secret ?? "").replace(/[\s-]+/g, "").toUpperCase();
  if (!stripped) throw new AgentSecretError("TOTP secret is empty");
  const unpadded = stripped.replace(/=+$/, "");
  if (!unpadded || /[^A-Z2-7]/.test(unpadded)) {
    throw new AgentSecretError("Invalid base32 TOTP secret");
  }
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (let i = 0; i < unpadded.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(unpadded[i]!);
    if (idx < 0) throw new AgentSecretError("Invalid base32 TOTP secret");
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((value >>> bits) & 0xff);
    }
  }
  if (out.length === 0) throw new AgentSecretError("Invalid base32 TOTP secret");
  return Buffer.from(out);
}

/**
 * Built-in RFC 6238 TOTP generator (HMAC-SHA1, 30-second step, 6 digits).
 * Strips spaces/hyphens, validates base32, and returns a zero-padded 6-digit string.
 */
export function generateTotp(base32Secret: string, nowMs = Date.now()): string {
  const key = decodeBase32Strict(base32Secret);
  const counter = BigInt(Math.floor(nowMs / 1000 / 30));
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(counter);
  const hmac = createHmac("sha1", key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1]! & 0x0f;
  const binary =
    ((hmac[offset]! & 0x7f) << 24) |
    ((hmac[offset + 1]! & 0xff) << 16) |
    ((hmac[offset + 2]! & 0xff) << 8) |
    (hmac[offset + 3]! & 0xff);
  return String(binary % 1_000_000).padStart(6, "0");
}

/** Normalizes a single hostname or URL into a canonical lowercase domain, or "" if invalid. */
export function normalizeDomain(input: string): string {
  let raw = String(input ?? "").trim().toLowerCase();
  if (!raw) return "";
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
    try {
      raw = new URL(raw).hostname.toLowerCase();
    } catch {
      return "";
    }
  } else {
    raw = raw.replace(/^\*\./, "").replace(/^\.+/, "").replace(/[/?#].*$/, "").replace(/:\d+$/, "");
  }
  raw = raw.replace(/\.+$/, "");
  if (!raw || raw.length > 253) return "";
  if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/.test(raw)) {
    return "";
  }
  return raw;
}

/** Parses allowed domains from an array or comma/whitespace/newline-separated string. */
export function parseAllowedDomains(input: unknown): string[] {
  if (input === undefined || input === null || input === "") return [];
  const rawItems = Array.isArray(input)
    ? input
    : typeof input === "string"
      ? input.split(/[\s,;]+/)
      : (() => { throw new AgentSecretError("allowedDomains must be a list of domains"); })();
  const domains: string[] = [];
  const seen = new Set<string>();
  for (const item of rawItems) {
    if (typeof item !== "string") throw new AgentSecretError("allowedDomains must contain strings");
    const trimmed = item.trim();
    if (!trimmed) continue;
    const normalized = normalizeDomain(trimmed);
    if (!normalized) throw new AgentSecretError(`Invalid allowed domain: "${trimmed}"`);
    if (!seen.has(normalized)) {
      seen.add(normalized);
      domains.push(normalized);
    }
  }
  return domains;
}

/**
 * Exact or subdomain match: `x.com` matches `x.com` and `app.x.com`,
 * NEVER `evilx.com` or `x.com.evil.com`.
 */
export function domainMatches(hostname: string, allowedDomains: readonly string[]): boolean {
  const host = normalizeDomain(hostname);
  if (!host) return false;
  return allowedDomains.some((raw) => {
    const allowed = normalizeDomain(raw);
    if (!allowed) return false;
    return host === allowed || host.endsWith(`.${allowed}`);
  });
}

/** Safely extracts the page hostname from a `browser_evaluate` tool response. */
export function extractHostnameFromEvaluateResult(text: string): string | null {
  const trimmed = String(text ?? "").trim();
  if (!trimmed || /^error:/i.test(trimmed)) return null;

  let candidate = trimmed;
  // Playwright MCP wraps evaluation results under `### Result` followed by `### Ran Playwright code`.
  const resultSection = trimmed.match(/(?:^|\n)###\s*Result\s*\n([\s\S]*?)(?:\n###\s|$)/);
  if (resultSection) {
    candidate = resultSection[1]!.trim();
  }
  if (!candidate) return null;

  // Try JSON value first (Playwright MCP formats strings as JSON-quoted literals like `"app.x.com"`).
  try {
    const parsed = JSON.parse(candidate);
    if (typeof parsed === "string") {
      const host = normalizeDomain(parsed);
      return host || null;
    }
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const obj = parsed as Record<string, unknown>;
      if (typeof obj.hostname === "string") return normalizeDomain(obj.hostname) || null;
      if (typeof obj.url === "string") return normalizeDomain(obj.url) || null;
    }
  } catch {
    // Plain single-line hostname or URL (e.g. direct evaluate response).
  }

  const firstLine = candidate.split(/\r?\n/)[0]?.trim() ?? "";
  if (!firstLine || /\s/.test(firstLine)) return null;
  return normalizeDomain(firstLine) || null;
}

function maskPreview(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  const at = trimmed.indexOf("@");
  if (at > 0) {
    const local = trimmed.slice(0, at);
    const domain = trimmed.slice(at);
    const head = local.slice(0, Math.min(2, local.length));
    return `${head}***${domain}`;
  }
  if (trimmed.length <= 3) return `${trimmed[0]}***`;
  if (trimmed.length <= 6) return `${trimmed.slice(0, 2)}***`;
  return `${trimmed.slice(0, 2)}***${trimmed.slice(-2)}`;
}

/** Builds a safe metadata summary with zero raw secret values. */
export function summarizeSecret(entry: AgentSecretEntry): AgentSecretSummary {
  if (entry.kind === "credential") {
    const fields: string[] = [];
    const placeholders: string[] = [];
    if (entry.username) {
      fields.push("username");
      placeholders.push(`{{cred:${entry.id}.username}}`);
    }
    if (entry.email) {
      fields.push("email");
      placeholders.push(`{{cred:${entry.id}.email}}`);
    }
    if (entry.password) {
      fields.push("password");
      placeholders.push(`{{cred:${entry.id}.password}}`);
    }
    if (entry.emailPassword) {
      fields.push("emailPassword");
      placeholders.push(`{{cred:${entry.id}.emailPassword}}`);
    }
    if (entry.totpSecret) {
      fields.push("totp");
      placeholders.push(`{{cred:${entry.id}.totp}}`);
    }
    const previewSource = entry.username || entry.email || "";
    return {
      id: entry.id,
      kind: "credential",
      label: entry.label,
      fields,
      ...(previewSource ? { usernamePreview: maskPreview(previewSource) } : {}),
      allowedDomains: entry.allowedDomains ?? [],
      hasTotp: Boolean(entry.totpSecret),
      ...(entry.notes ? { notes: entry.notes } : {}),
      placeholders,
      createdAt: entry.createdAt,
      updatedAt: entry.updatedAt,
    };
  }

  if (entry.kind === "proxy") {
    return {
      id: entry.id,
      kind: "proxy",
      label: entry.label,
      fields: entry.proxy.user ? ["proxy", "auth"] : ["proxy"],
      proxyHostPort: proxyHostPort(entry.proxy),
      proxyType: entry.proxy.type,
      allowedDomains: [],
      placeholders: [`{{proxy:${entry.id}}}`],
      createdAt: entry.createdAt,
      updatedAt: entry.updatedAt,
    };
  }

  return {
    id: entry.id,
    kind: "secret",
    label: entry.label,
    fields: ["value"],
    allowedDomains: entry.allowedDomains ?? [],
    ...(entry.notes ? { notes: entry.notes } : {}),
    placeholders: [`{{secret:${entry.id}}}`],
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
  };
}

/** What the model sees of a secret: enough to pick it and use its placeholders. */
export function modelSecretView(secret: AgentSecretSummary): Record<string, unknown> {
  return {
    id: secret.id,
    kind: secret.kind,
    label: secret.label,
    ...(secret.usernamePreview ? { user: secret.usernamePreview } : {}),
    ...(secret.proxyHostPort ? { proxy: `${secret.proxyType}://${secret.proxyHostPort}` } : {}),
    ...(secret.allowedDomains.length ? { onlyOn: secret.allowedDomains } : {}),
    ...(secret.notes ? { notes: secret.notes } : {}),
    placeholders: secret.placeholders,
  };
}

function stripWrappingQuotes(raw: string): string {
  let value = raw.trim();
  while (value.length >= 2) {
    const first = value[0];
    const last = value[value.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'") || (first === "`" && last === "`")) {
      value = value.slice(1, -1).trim();
    } else {
      break;
    }
  }
  return value;
}

function parseVaultProxy(raw: unknown, fallbackType: ProxyType = "http"): ProxySpec {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const normalized = normalizeProxySpec(raw as Record<string, unknown>);
    if (!normalized) throw new AgentSecretError("Enter a proxy host and port");
    return normalized;
  }
  if (typeof raw !== "string") throw new AgentSecretError("Enter a valid proxy");
  const cleaned = stripWrappingQuotes(raw);
  if (!cleaned) throw new AgentSecretError("Enter a proxy");
  try {
    const parsed = parseProxySpec(fallbackType, cleaned);
    if (!parsed) throw new AgentSecretError("Enter a proxy");
    return parsed;
  } catch (primaryError) {
    // Support provider-style `socks5://host:port:user:pass` and `host:port@user:pass`.
    const schemeMatch = cleaned.match(/^([a-z][a-z0-9+.-]*):\/\/(.*)$/i);
    if (schemeMatch) {
      try {
        const parsed = parseProxySpec(schemeMatch[1], schemeMatch[2]);
        if (parsed) return parsed;
      } catch {
        // Fall through to primary error.
      }
    }
    const at = cleaned.indexOf("@");
    if (at > 0 && !/\s/.test(cleaned)) {
      try {
        const target = parseProxySpec(fallbackType, cleaned.slice(0, at));
        const [user, ...pass] = cleaned.slice(at + 1).split(":");
        if (target && !target.user && user) {
          const withAuth = normalizeProxySpec({ ...target, user, pass: pass.join(":") });
          if (withAuth) return withAuth;
        }
      } catch {
        // Fall through to primary error.
      }
    }
    throw new AgentSecretError(primaryError instanceof Error ? primaryError.message : "Invalid proxy");
  }
}

function slugFromLabel(label: string, taken: Set<string>): string {
  const base = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  const root = base || `s-${randomUUID().slice(0, 8)}`;
  if (!taken.has(root)) return root;
  for (let i = 2; i < 1000; i++) {
    const candidate = `${root}-${i}`;
    if (!taken.has(candidate)) return candidate;
  }
  return `${root.slice(0, 24)}-${randomUUID().slice(0, 8)}`;
}

/** The stored values without name and dates, to find an entry that is already saved. */
function secretValue(entry: AgentSecretEntry): string {
  if (entry.kind === "proxy") return JSON.stringify([entry.kind, proxyUrl(entry.proxy)]);
  if (entry.kind === "secret") return JSON.stringify([entry.kind, entry.value, entry.allowedDomains]);
  return JSON.stringify([entry.kind, entry.username, entry.email, entry.password, entry.emailPassword, entry.totpSecret, entry.allowedDomains]);
}

function writeVaultFileAtomic(path: string, vault: VaultFile): void {
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  writeFileSync(temp, JSON.stringify(vault, null, 2), { mode: 0o600 });
  try {
    chmodSync(temp, 0o600);
  } catch {
    // Windows chmod is best-effort.
  }
  renameSync(temp, path);
}

export class AgentSecretVault {
  /** `pool` gives the saved proxies of the Proxies page, which the agent can use but this vault does not store. */
  constructor(private readonly scopeDir: string, private readonly pool: () => { id: string; proxy: ProxySpec; addedAt: number }[] = () => []) {}

  filePath(): string {
    return join(this.scopeDir, "secrets.json");
  }

  private readAll(): AgentSecretEntry[] {
    const path = this.filePath();
    if (!existsSync(path)) return [];
    try {
      const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<VaultFile>;
      if (!Array.isArray(parsed?.entries)) return [];
      return parsed.entries.filter((entry): entry is AgentSecretEntry =>
        Boolean(entry && typeof entry === "object" && typeof entry.id === "string" && typeof entry.kind === "string"),
      );
    } catch {
      return [];
    }
  }

  private poolEntries(): AgentProxySecret[] {
    return this.pool().map(({ id, proxy, addedAt }) => {
      const at = new Date(addedAt).toISOString();
      return { id: `pool-${id.replace(/[^a-zA-Z0-9]/g, "").slice(0, 16)}`, kind: "proxy", label: proxyHostPort(proxy), proxy, createdAt: at, updatedAt: at };
    });
  }

  private writeAll(entries: AgentSecretEntry[]): void {
    const path = this.filePath();
    if (existsSync(path)) {
      // A damaged file reads as empty; keep it, so saving does not destroy what is still in it.
      try { JSON.parse(readFileSync(path, "utf8")); } catch { renameSync(path, `${path}.damaged-${Date.now()}`); }
    }
    writeVaultFileAtomic(this.filePath(), { version: 1, entries });
  }

  list(): AgentSecretSummary[] {
    return this.readAll()
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map(summarizeSecret)
      .concat(this.poolEntries().map((entry) => ({ ...summarizeSecret(entry), fromPool: true })));
  }

  listEntries(): AgentSecretEntry[] {
    return this.readAll();
  }

  getEntry(id: string): AgentSecretEntry | undefined {
    return this.readAll().find((entry) => entry.id === id) ?? this.poolEntries().find((entry) => entry.id === id);
  }

  save(input: unknown): AgentSecretSummary {
    return this.saveMany([input])[0]!;
  }

  /** Saves all or none. A proxy or login that is already saved is returned instead of added again. */
  saveMany(inputs: unknown): AgentSecretSummary[] {
    if (!Array.isArray(inputs) || !inputs.length) throw new AgentSecretError("Enter at least one secret");
    const entries = this.readAll();
    const saved = inputs.map((input) => this.put(entries, input));
    this.writeAll(entries);
    return saved.map(summarizeSecret);
  }

  private put(entries: AgentSecretEntry[], input: unknown): AgentSecretEntry {
    const body = (input ?? {}) as Record<string, unknown>;
    const kind = body.kind;
    if (kind !== "credential" && kind !== "proxy" && kind !== "secret") {
      throw new AgentSecretError("Secret kind must be credential, proxy, or secret");
    }
    const label = typeof body.label === "string" ? body.label.trim() : "";
    if (!label) throw new AgentSecretError("Enter a label for this secret");
    if (label.length > 120) throw new AgentSecretError("Label is too long");

    const taken = new Set(entries.map((entry) => entry.id));
    let id: string;
    let existingIndex = -1;

    if (typeof body.id === "string" && body.id.trim()) {
      id = body.id.trim();
      if (!SECRET_ID_RE.test(id)) {
        throw new AgentSecretError("Secret id must use letters, numbers, hyphens, or underscores");
      }
      existingIndex = entries.findIndex((entry) => entry.id === id);
    } else {
      id = slugFromLabel(label, taken);
    }

    const existing = existingIndex >= 0 ? entries[existingIndex] : undefined;
    const now = new Date().toISOString();
    const createdAt = existing?.createdAt ?? now;
    const notes = typeof body.notes === "string" ? body.notes.trim() || undefined : existing && "notes" in existing ? existing.notes : undefined;

    let entry: AgentSecretEntry;
    if (kind === "credential") {
      const prev = existing?.kind === "credential" ? existing : undefined;
      const username = typeof body.username === "string" ? body.username.trim() || undefined : prev?.username;
      const email = typeof body.email === "string" ? body.email.trim() || undefined : prev?.email;
      const password = typeof body.password === "string" ? (body.password || undefined) : prev?.password;
      const emailPassword = typeof body.emailPassword === "string" ? (body.emailPassword || undefined) : prev?.emailPassword;
      const totpSecretRaw = typeof body.totpSecret === "string" ? body.totpSecret.trim() || undefined : prev?.totpSecret;
      if (totpSecretRaw) {
        // Validate base32 upfront so broken 2FA seeds fail fast on save.
        decodeBase32Strict(totpSecretRaw);
      }
      if (!username && !email && !password && !totpSecretRaw) {
        throw new AgentSecretError("Enter at least a username, email, password, or 2FA secret");
      }
      const allowedDomains = body.allowedDomains !== undefined
        ? parseAllowedDomains(body.allowedDomains)
        : (prev?.allowedDomains ?? []);
      entry = {
        id,
        kind: "credential",
        label,
        ...(username ? { username } : {}),
        ...(email ? { email } : {}),
        ...(password ? { password } : {}),
        ...(emailPassword ? { emailPassword } : {}),
        ...(totpSecretRaw ? { totpSecret: totpSecretRaw } : {}),
        ...(allowedDomains.length ? { allowedDomains } : {}),
        ...(notes ? { notes } : {}),
        createdAt,
        updatedAt: now,
      };
    } else if (kind === "proxy") {
      const fallbackType = body.proxyType === "https" || body.proxyType === "socks5" ? body.proxyType : "http";
      const rawProxy = body.proxyInput !== undefined ? body.proxyInput : body.proxy;
      const prev = existing?.kind === "proxy" ? existing : undefined;
      const proxy = rawProxy !== undefined ? parseVaultProxy(rawProxy, fallbackType) : prev?.proxy;
      if (!proxy) throw new AgentSecretError("Enter a proxy");
      entry = {
        id,
        kind: "proxy",
        label,
        proxy,
        createdAt,
        updatedAt: now,
      };
    } else {
      const prev = existing?.kind === "secret" ? existing : undefined;
      const value = typeof body.value === "string" ? body.value : prev?.value;
      if (!value) throw new AgentSecretError("Enter a secret value");
      const allowedDomains = body.allowedDomains !== undefined
        ? parseAllowedDomains(body.allowedDomains)
        : (prev?.allowedDomains ?? []);
      entry = {
        id,
        kind: "secret",
        label,
        value,
        ...(allowedDomains.length ? { allowedDomains } : {}),
        ...(notes ? { notes } : {}),
        createdAt,
        updatedAt: now,
      };
    }

    if (existingIndex >= 0) {
      entries[existingIndex] = entry;
      return entry;
    }
    const value = secretValue(entry);
    const same = typeof body.id === "string" ? undefined : entries.find((other) => secretValue(other) === value);
    if (same) return same;
    entries.push(entry);
    return entry;
  }

  delete(id: string): void {
    const trimmed = String(id ?? "").trim();
    if (!trimmed || !SECRET_ID_RE.test(trimmed)) {
      throw new AgentSecretError("Unknown secret", 404);
    }
    const entries = this.readAll();
    const next = entries.filter((entry) => entry.id !== trimmed);
    if (next.length === entries.length) {
      throw new AgentSecretError("Unknown secret", 404);
    }
    this.writeAll(next);
  }

  /** Collects every sensitive raw value from the vault and ephemeral secrets for output/error scrubbing. */
  collectScrubValues(extra: Iterable<string> = [], nowMs = Date.now()): string[] {
    const raw = new Set<string>();
    const add = (value: string | undefined) => {
      if (!value) return;
      raw.add(value);
      // Tool output quotes typed text as a JavaScript or JSON string.
      const escaped = JSON.stringify(value).slice(1, -1);
      raw.add(escaped);
      raw.add(escaped.replace(/\\"/g, '"').replace(/'/g, "\\'"));
      try {
        const encoded = encodeURIComponent(value);
        if (encoded !== value) raw.add(encoded);
      } catch {
        // Ignore malformed surrogate sequences.
      }
    };

    for (const entry of [...this.readAll(), ...this.poolEntries()]) {
      if (entry.kind === "credential") {
        add(entry.password);
        add(entry.emailPassword);
        if (entry.totpSecret) {
          add(entry.totpSecret);
          const compact = entry.totpSecret.replace(/[\s-]+/g, "");
          if (compact) add(compact);
          try {
            add(generateTotp(entry.totpSecret, nowMs));
            add(generateTotp(entry.totpSecret, nowMs - 30_000));
          } catch {
            // Ignore undecodable secret during scrubbing.
          }
        }
      } else if (entry.kind === "proxy") {
        add(entry.proxy.pass);
        if (entry.proxy.user || entry.proxy.pass) {
          add(proxyLegacyString(entry.proxy));
          add(proxyUrl(entry.proxy));
        }
      } else if (entry.kind === "secret") {
        add(entry.value);
      }
    }

    for (const value of extra) add(value);
    return maskableSecrets(raw);
  }

  scrub(text: string, extra: Iterable<string> = [], nowMs = Date.now()): string {
    if (!text) return text;
    return maskSecrets(text, this.collectScrubValues(extra, nowMs));
  }
}

/** Recursively checks whether any string inside `value` contains a secret placeholder token. */
export function containsSecretPlaceholder(value: unknown): boolean {
  if (typeof value === "string") return ANY_PLACEHOLDER_RE.test(value);
  if (Array.isArray(value)) return value.some(containsSecretPlaceholder);
  if (value && typeof value === "object") {
    return Object.values(value).some(containsSecretPlaceholder);
  }
  return false;
}

const BLOCKED_SINK_ERROR =
  "Secret placeholders ({{cred:...}}, {{proxy:...}}, {{secret:...}}, {{profile:...}}) are only allowed in form/text entry (browser_type, browser_fill_form), profile create/update, or script run inputs.";

interface ResolveStringOptions {
  vault: AgentSecretVault;
  getProfileSecrets?: GetProfileSecrets;
  enforceDomains: boolean;
  allowProxy: boolean;
  getHostname: () => Promise<string | null>;
  ephemeralSecrets: Set<string>;
  nowMs: number;
}

async function resolveStringPlaceholders(text: string, opts: ResolveStringOptions): Promise<string> {
  if (!ANY_PLACEHOLDER_RE.test(text)) return text;

  const matches = [...text.matchAll(PLACEHOLDER_GLOBAL_RE)];
  if (!matches.length) return text;

  let out = "";
  let cursor = 0;

  for (const match of matches) {
    const index = match.index!;
    const full = match[0]!;
    const ns = match[1] as "cred" | "proxy" | "secret" | "profile";
    const body = match[2]!;
    out += text.slice(cursor, index);
    cursor = index + full.length;

    if (ns === "proxy") {
      if (!opts.allowProxy) {
        throw new AgentSecretError("Proxy placeholders ({{proxy:...}}) can only be used in profile create/update or script inputs.");
      }
      const proxy = resolveProxyEntry(opts.vault, body, opts.ephemeralSecrets);
      out += proxyUrl(proxy);
      continue;
    }

    if (ns === "secret") {
      const id = body.trim();
      const entry = opts.vault.getEntry(id);
      if (!entry || entry.kind !== "secret") {
        throw new AgentSecretError(`Unknown secret "${id}". Call aliasmode_secrets_list to see available secrets.`);
      }
      if (opts.enforceDomains && entry.allowedDomains?.length) {
        await verifyAllowedDomain(id, entry.allowedDomains, opts.getHostname);
      }
      opts.ephemeralSecrets.add(entry.value);
      out += entry.value;
      continue;
    }

    if (ns === "cred") {
      const dot = body.lastIndexOf(".");
      if (dot <= 0 || dot === body.length - 1) {
        throw new AgentSecretError(`Invalid credential placeholder "${full}". Expected {{cred:<id>.<field>}}.`);
      }
      const id = body.slice(0, dot).trim();
      const field = body.slice(dot + 1).trim();
      if (!CRED_PLACEHOLDER_FIELDS[field]) {
        throw new AgentSecretError(`Unsupported credential field "${field}" in "${full}".`);
      }
      const entry = opts.vault.getEntry(id);
      if (!entry || entry.kind !== "credential") {
        throw new AgentSecretError(`Unknown credential "${id}". Call aliasmode_secrets_list to see available credentials.`);
      }
      if (opts.enforceDomains && entry.allowedDomains?.length) {
        await verifyAllowedDomain(id, entry.allowedDomains, opts.getHostname);
      }
      if (field === "totp") {
        if (!entry.totpSecret) throw new AgentSecretError(`Credential "${id}" has no saved 2FA/TOTP secret.`);
        const code = generateTotp(entry.totpSecret, opts.nowMs);
        opts.ephemeralSecrets.add(code);
        opts.ephemeralSecrets.add(entry.totpSecret);
        out += code;
      } else if (field === "totpSecret") {
        if (!entry.totpSecret) throw new AgentSecretError(`Credential "${id}" has no saved 2FA/TOTP secret.`);
        opts.ephemeralSecrets.add(entry.totpSecret);
        out += entry.totpSecret;
      } else {
        const value = entry[field as "username" | "email" | "password" | "emailPassword"];
        if (!value) throw new AgentSecretError(`Credential "${id}" has no saved ${field}.`);
        if (field === "password" || field === "emailPassword") opts.ephemeralSecrets.add(value);
        out += value;
      }
      continue;
    }

    if (ns === "profile") {
      const dot = body.lastIndexOf(".");
      if (dot <= 0 || dot === body.length - 1) {
        throw new AgentSecretError(`Invalid profile placeholder "${full}". Expected {{profile:<profileId>.<field>}}.`);
      }
      const profileId = body.slice(0, dot).trim();
      const field = body.slice(dot + 1).trim();
      if (!PROFILE_PLACEHOLDER_FIELDS[field]) {
        throw new AgentSecretError(`Unsupported profile credential field "${field}" in "${full}".`);
      }
      if (!opts.getProfileSecrets) {
        throw new AgentSecretError("Profile credential lookup is not available in this session.");
      }
      const secrets = await opts.getProfileSecrets(profileId);
      if (!secrets) {
        throw new AgentSecretError(`Profile "${profileId}" was not found.`);
      }
      if (secrets.password) opts.ephemeralSecrets.add(secrets.password);
      if (secrets.emailPassword) opts.ephemeralSecrets.add(secrets.emailPassword);
      if (secrets.twofa) opts.ephemeralSecrets.add(secrets.twofa);

      if (field === "totp") {
        if (!secrets.twofa) throw new AgentSecretError(`Profile "${profileId}" has no saved 2FA/TOTP secret.`);
        const code = generateTotp(secrets.twofa, opts.nowMs);
        opts.ephemeralSecrets.add(code);
        out += code;
      } else {
        const value = secrets[field as keyof ProfileSecretValues];
        if (!value) throw new AgentSecretError(`Profile "${profileId}" has no saved ${field}.`);
        if (field === "password" || field === "emailPassword" || field === "twofa") {
          opts.ephemeralSecrets.add(value);
        }
        out += value;
      }
    }
  }

  out += text.slice(cursor);
  return out;
}

function resolveProxyEntry(vault: AgentSecretVault, idRaw: string, ephemeralSecrets: Set<string>): ProxySpec {
  const id = idRaw.trim();
  const entry = vault.getEntry(id);
  if (!entry || entry.kind !== "proxy") {
    throw new AgentSecretError(`Unknown proxy secret "${id}". Call aliasmode_secrets_list to see available proxies.`);
  }
  if (entry.proxy.pass) ephemeralSecrets.add(entry.proxy.pass);
  if (entry.proxy.user || entry.proxy.pass) {
    ephemeralSecrets.add(proxyLegacyString(entry.proxy));
    ephemeralSecrets.add(proxyUrl(entry.proxy));
  }
  return { ...entry.proxy };
}

function parseExactProxyPlaceholder(value: string): string | null {
  const match = value.trim().match(/^\{\{proxy:([^}\s]+)\}\}$/);
  return match ? match[1]! : null;
}

async function verifyAllowedDomain(
  secretId: string,
  allowedDomains: readonly string[],
  getHostname: () => Promise<string | null>,
): Promise<void> {
  const hostname = await getHostname();
  if (!hostname) {
    throw new AgentSecretError(
      `Could not verify the current browser domain for restricted secret "${secretId}" (allowed: ${allowedDomains.join(", ")}).`,
    );
  }
  if (!domainMatches(hostname, allowedDomains)) {
    throw new AgentSecretError(
      `Refused: secret "${secretId}" is restricted to [${allowedDomains.join(", ")}] and cannot be used on "${hostname}".`,
    );
  }
}

async function resolveScriptInputValue(value: unknown, opts: ResolveStringOptions): Promise<unknown> {
  if (typeof value === "string") {
    const exactProxyId = parseExactProxyPlaceholder(value);
    if (exactProxyId) return resolveProxyEntry(opts.vault, exactProxyId, opts.ephemeralSecrets);
    return resolveStringPlaceholders(value, opts);
  }
  if (Array.isArray(value)) {
    return Promise.all(value.map((item) => resolveScriptInputValue(item, opts)));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      if (containsSecretPlaceholder(key)) throw new AgentSecretError(BLOCKED_SINK_ERROR);
      out[key] = await resolveScriptInputValue(item, opts);
    }
    return out;
  }
  return value;
}

export interface ResolveToolCallOptions {
  name: string;
  args: Record<string, unknown>;
  vault: AgentSecretVault;
  getProfileSecrets?: GetProfileSecrets;
  getCurrentHostname?: () => Promise<string | null>;
  nowMs?: number;
}

export interface ResolvedToolCall {
  args: Record<string, unknown>;
  ephemeralSecrets: string[];
}

/**
 * Resolves secret placeholders strictly for allowlisted safe sinks and refuses
 * every blocked sink or disallowed field to defend against prompt-injection exfiltration.
 */
export async function resolveToolCallSecrets(options: ResolveToolCallOptions): Promise<ResolvedToolCall> {
  const { name, args, vault, getProfileSecrets, getCurrentHostname } = options;
  const nowMs = options.nowMs ?? Date.now();
  const ephemeralSecrets = new Set<string>();

  let cachedHostname: string | null | undefined;
  const getHostname = async (): Promise<string | null> => {
    if (cachedHostname !== undefined) return cachedHostname;
    cachedHostname = getCurrentHostname ? await getCurrentHostname() : null;
    return cachedHostname;
  };

  if (name === "browser_type") {
    for (const [key, value] of Object.entries(args)) {
      if (key !== "text" && containsSecretPlaceholder(value)) {
        throw new AgentSecretError(BLOCKED_SINK_ERROR);
      }
    }
    if (typeof args.text === "string" && containsSecretPlaceholder(args.text)) {
      const text = await resolveStringPlaceholders(args.text, {
        vault,
        getProfileSecrets,
        enforceDomains: true,
        allowProxy: false,
        getHostname,
        ephemeralSecrets,
        nowMs,
      });
      return { args: { ...args, text }, ephemeralSecrets: [...ephemeralSecrets] };
    }
    return { args, ephemeralSecrets: [] };
  }

  if (name === "browser_fill_form") {
    for (const [key, value] of Object.entries(args)) {
      if (key !== "fields" && containsSecretPlaceholder(value)) {
        throw new AgentSecretError(BLOCKED_SINK_ERROR);
      }
    }
    if (Array.isArray(args.fields)) {
      let changed = false;
      const resolvedFields = [];
      for (const item of args.fields) {
        if (!item || typeof item !== "object" || Array.isArray(item)) {
          if (containsSecretPlaceholder(item)) throw new AgentSecretError(BLOCKED_SINK_ERROR);
          resolvedFields.push(item);
          continue;
        }
        const field = item as Record<string, unknown>;
        for (const [key, value] of Object.entries(field)) {
          if (key !== "value" && containsSecretPlaceholder(value)) {
            throw new AgentSecretError(BLOCKED_SINK_ERROR);
          }
        }
        if (typeof field.value === "string" && containsSecretPlaceholder(field.value)) {
          const value = await resolveStringPlaceholders(field.value, {
            vault,
            getProfileSecrets,
            enforceDomains: true,
            allowProxy: false,
            getHostname,
            ephemeralSecrets,
            nowMs,
          });
          resolvedFields.push({ ...field, value });
          changed = true;
        } else {
          resolvedFields.push(field);
        }
      }
      if (changed) return { args: { ...args, fields: resolvedFields }, ephemeralSecrets: [...ephemeralSecrets] };
    }
    return { args, ephemeralSecrets: [] };
  }

  if (PROFILE_CREATE_TOOLS[name]) {
    for (const [key, value] of Object.entries(args)) {
      if (!PROFILE_CREATE_ALLOWED_KEYS[key] && containsSecretPlaceholder(value)) {
        throw new AgentSecretError(BLOCKED_SINK_ERROR);
      }
    }
    const next: Record<string, unknown> = { ...args };

    if (typeof next.proxySecretId === "string" && next.proxySecretId.trim()) {
      next.proxy = resolveProxyEntry(vault, next.proxySecretId, ephemeralSecrets);
      delete next.proxySecretId;
    } else if (next.proxySecretId !== undefined) {
      delete next.proxySecretId;
    }

    if (typeof next.proxy === "string" && containsSecretPlaceholder(next.proxy)) {
      const proxyId = parseExactProxyPlaceholder(next.proxy);
      if (!proxyId) throw new AgentSecretError("proxy placeholder must be {{proxy:<id>}}.");
      next.proxy = resolveProxyEntry(vault, proxyId, ephemeralSecrets);
    } else if (next.proxy !== undefined && typeof next.proxy !== "string" && containsSecretPlaceholder(next.proxy)) {
      throw new AgentSecretError("proxy placeholder must be {{proxy:<id>}}.");
    }

    if (typeof next.credentialSecretId === "string" && next.credentialSecretId.trim()) {
      const credId = next.credentialSecretId.trim();
      const entry = vault.getEntry(credId);
      if (!entry || entry.kind !== "credential") {
        throw new AgentSecretError(`Unknown credential "${credId}". Call aliasmode_secrets_list to see available credentials.`);
      }
      delete next.credentialSecretId;
      if (entry.username && next.username === undefined) next.username = entry.username;
      if (entry.email && next.email === undefined) next.email = entry.email;
      if (entry.password && next.password === undefined) {
        next.password = entry.password;
        ephemeralSecrets.add(entry.password);
      }
      if (entry.emailPassword && next.emailPassword === undefined) {
        next.emailPassword = entry.emailPassword;
        ephemeralSecrets.add(entry.emailPassword);
      }
      if (entry.totpSecret && next.twofa === undefined) {
        next.twofa = entry.totpSecret;
        ephemeralSecrets.add(entry.totpSecret);
      }
    } else if (next.credentialSecretId !== undefined) {
      delete next.credentialSecretId;
    }

    for (const field of PROFILE_CRED_FIELDS) {
      if (typeof next[field] === "string" && containsSecretPlaceholder(next[field])) {
        next[field] = await resolveStringPlaceholders(next[field] as string, {
          vault,
          getProfileSecrets,
          enforceDomains: false,
          allowProxy: false,
          getHostname,
          ephemeralSecrets,
          nowMs,
        });
      }
    }

    return { args: next, ephemeralSecrets: [...ephemeralSecrets] };
  }

  if (PROFILE_UPDATE_TOOLS[name]) {
    for (const [key, value] of Object.entries(args)) {
      if (!PROFILE_UPDATE_ALLOWED_TOP[key] && containsSecretPlaceholder(value)) {
        throw new AgentSecretError(BLOCKED_SINK_ERROR);
      }
    }
    const rawSet = args.set && typeof args.set === "object" && !Array.isArray(args.set)
      ? (args.set as Record<string, unknown>)
      : undefined;
    if (rawSet) {
      for (const [key, value] of Object.entries(rawSet)) {
        if (!PROFILE_UPDATE_ALLOWED_SET[key] && containsSecretPlaceholder(value)) {
          throw new AgentSecretError(BLOCKED_SINK_ERROR);
        }
      }
    }
    if (
      (args.proxy !== undefined && typeof args.proxy !== "string" && containsSecretPlaceholder(args.proxy)) ||
      (rawSet?.proxy !== undefined && typeof rawSet.proxy !== "string" && containsSecretPlaceholder(rawSet.proxy))
    ) {
      throw new AgentSecretError("proxy placeholder must be {{proxy:<id>}}.");
    }

    const next: Record<string, unknown> = { ...args };
    const set: Record<string, unknown> = rawSet ? { ...rawSet } : {};
    let touchedSet = false;

    const proxySecretId = typeof next.proxySecretId === "string" && next.proxySecretId.trim()
      ? next.proxySecretId
      : typeof set.proxySecretId === "string" && set.proxySecretId.trim()
        ? set.proxySecretId
        : undefined;
    delete next.proxySecretId;
    delete set.proxySecretId;

    if (proxySecretId) {
      const proxy = resolveProxyEntry(vault, proxySecretId, ephemeralSecrets);
      set.proxy = proxyLegacyString(proxy);
      set.proxyType = proxy.type;
      touchedSet = true;
    } else {
      const rawProxy = typeof set.proxy === "string" && containsSecretPlaceholder(set.proxy)
        ? set.proxy
        : typeof next.proxy === "string" && containsSecretPlaceholder(next.proxy)
          ? next.proxy
          : undefined;
      if (rawProxy) {
        const proxyId = parseExactProxyPlaceholder(rawProxy);
        if (!proxyId) throw new AgentSecretError("proxy placeholder must be {{proxy:<id>}}.");
        const proxy = resolveProxyEntry(vault, proxyId, ephemeralSecrets);
        delete next.proxy;
        set.proxy = proxyLegacyString(proxy);
        set.proxyType = proxy.type;
        touchedSet = true;
      }
    }

    const credSecretId = typeof next.credentialSecretId === "string" && next.credentialSecretId.trim()
      ? next.credentialSecretId
      : typeof set.credentialSecretId === "string" && set.credentialSecretId.trim()
        ? set.credentialSecretId
        : undefined;
    delete next.credentialSecretId;
    delete set.credentialSecretId;

    if (credSecretId) {
      const credId = credSecretId.trim();
      const entry = vault.getEntry(credId);
      if (!entry || entry.kind !== "credential") {
        throw new AgentSecretError(`Unknown credential "${credId}". Call aliasmode_secrets_list to see available credentials.`);
      }
      if (entry.username && set.username === undefined) set.username = entry.username;
      if (entry.email && set.email === undefined) set.email = entry.email;
      if (entry.password && set.password === undefined) {
        set.password = entry.password;
        ephemeralSecrets.add(entry.password);
      }
      if (entry.emailPassword && set.emailPassword === undefined) {
        set.emailPassword = entry.emailPassword;
        ephemeralSecrets.add(entry.emailPassword);
      }
      if (entry.totpSecret && set.twofa === undefined) {
        set.twofa = entry.totpSecret;
        ephemeralSecrets.add(entry.totpSecret);
      }
      touchedSet = true;
    }

    for (const field of PROFILE_CRED_FIELDS) {
      if (typeof set[field] === "string" && containsSecretPlaceholder(set[field])) {
        set[field] = await resolveStringPlaceholders(set[field] as string, {
          vault,
          getProfileSecrets,
          enforceDomains: false,
          allowProxy: false,
          getHostname,
          ephemeralSecrets,
          nowMs,
        });
        touchedSet = true;
      }
    }

    if (touchedSet || rawSet !== undefined) next.set = set;
    return { args: next, ephemeralSecrets: [...ephemeralSecrets] };
  }

  if (name === "aliasmode_scripts_run") {
    for (const [key, value] of Object.entries(args)) {
      if (key !== "inputs" && containsSecretPlaceholder(value)) {
        throw new AgentSecretError(BLOCKED_SINK_ERROR);
      }
    }
    if (args.inputs !== undefined && containsSecretPlaceholder(args.inputs)) {
      const inputs = await resolveScriptInputValue(args.inputs, {
        vault,
        getProfileSecrets,
        enforceDomains: false,
        allowProxy: true,
        getHostname,
        ephemeralSecrets,
        nowMs,
      });
      return { args: { ...args, inputs }, ephemeralSecrets: [...ephemeralSecrets] };
    }
    return { args, ephemeralSecrets: [] };
  }

  // Blocked sink: no other tool may ever receive secret placeholders or secret IDs.
  if (containsSecretPlaceholder(args) || "proxySecretId" in args || "credentialSecretId" in args) {
    throw new AgentSecretError(BLOCKED_SINK_ERROR);
  }

  return { args, ephemeralSecrets: [] };
}
