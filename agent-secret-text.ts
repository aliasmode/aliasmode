/**
 * Text forms of saved secrets that the chat page and the agent runner share. No Node imports: the web bundle uses this.
 */
import { formatProxyDisplay, parsePastedProxy } from "./web/proxy-input.ts";
import type { AgentSecretKind, AgentSecretSaveInput } from "./agent-secrets.ts";

export interface SecretAttachment {
  kind: AgentSecretKind;
  label: string;
  placeholders: string[];
}

const KIND_WORD: Record<AgentSecretKind, string> = { credential: "login", proxy: "proxy", secret: "secret" };
const WORD_KIND: Record<string, AgentSecretKind> = { login: "credential", proxy: "proxy", secret: "secret" };
const ATTACHMENT_LINE = /^\[Saved (login|proxy|secret) ("(?:[^"\\]|\\.)*"): (.*)\]$/;

/** One line per attached secret, added under the user's message. The model reads the placeholders; the chat shows chips. */
export function withAttachments(text: string, attached: readonly SecretAttachment[]): string {
  if (!attached.length) return text;
  return `${text}\n\n${attached.map((item) => `[Saved ${KIND_WORD[item.kind]} ${JSON.stringify(item.label)}: ${item.placeholders.join(" ")}]`).join("\n")}`;
}

/** Splits a sent message into the user's words and the secrets attached to it. */
export function splitAttachments(content: string): { text: string; attached: SecretAttachment[] } {
  const lines = content.split("\n");
  const attached: SecretAttachment[] = [];
  while (lines.length) {
    const match = ATTACHMENT_LINE.exec(lines.at(-1)!);
    if (!match) break;
    attached.unshift({ kind: WORD_KIND[match[1]!]!, label: JSON.parse(match[2]!), placeholders: match[3]!.split(" ") });
    lines.pop();
  }
  return { text: attached.length ? lines.join("\n").trimEnd() : content, attached };
}

const EMAIL = /^[^\s@:|]+@[^\s@:|]+\.[^\s@:|]+$/;
const TOTP_KEY = /^[A-Z2-7]{16,}=*$/i;
const FIELD_NAMES: Record<string, "username" | "email" | "password" | "totpSecret" | "website"> = {
  username: "username", user: "username", login: "username", email: "email", "e-mail": "email", mail: "email",
  password: "password", pass: "password", pwd: "password",
  "2fa": "totpSecret", totp: "totpSecret", "2fa secret": "totpSecret", "2fa key": "totpSecret",
  website: "website", site: "website", url: "website",
};

function proxyFrom(line: string): AgentSecretSaveInput | null {
  try {
    const proxy = parsePastedProxy(line);
    // Only a proxy with a login is a secret, and "10:30 to 11:45" is not a proxy.
    if (!proxy.user || !/[.:]/.test(proxy.host)) return null;
    return { kind: "proxy", label: formatProxyDisplay(proxy), proxy: { type: proxy.type, host: proxy.host, port: proxy.port, user: proxy.user, pass: proxy.pass } };
  } catch { return null; }
}

/** `email:password[:2fa]` and `username:password:email[:email password][:2fa]`, with ":" or "|" between the parts. */
function accountFrom(line: string): AgentSecretSaveInput | null {
  if (/\s/.test(line)) return null;
  const parts = line.split(line.includes("|") ? "|" : ":");
  if (parts.length < 2 || parts.some((part) => !part)) return null;
  const [first, password, ...rest] = parts as [string, string, ...string[]];
  const login: AgentSecretSaveInput = { kind: "credential", label: first, password, ...(EMAIL.test(first) ? { email: first } : { username: first }) };
  for (const part of rest) {
    if (!login.email && EMAIL.test(part)) login.email = part;
    else if (!login.totpSecret && TOTP_KEY.test(part)) login.totpSecret = part;
    else if (login.email && !login.emailPassword) login.emailPassword = part;
    else return null;
  }
  return login.email ? login : null;
}

/** "Username: …" and "Password: …" on their own lines. */
function labelledFrom(lines: string[]): AgentSecretSaveInput | null {
  const found: Partial<Record<"username" | "email" | "password" | "totpSecret" | "website", string>> = {};
  for (const line of lines) {
    const match = /^([\w -]+?)\s*[:=]\s*(\S.*)$/.exec(line);
    const field = match ? FIELD_NAMES[match[1]!.toLowerCase()] : undefined;
    if (!field || found[field]) return null;
    found[field] = match![2]!.trim();
  }
  if (!found.password) return null;
  const { website, ...values } = found;
  if (values.totpSecret && !TOTP_KEY.test(values.totpSecret.replace(/[\s-]/g, ""))) return null;
  return { kind: "credential", label: values.username || values.email || website || "Login", ...values, ...(website ? { allowedDomains: website } : {}) };
}

/** Logins and proxies in pasted text, or null when any line is something else. */
export function detectSecrets(text: string): AgentSecretSaveInput[] | null {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (!lines.length) return null;
  const labelled = labelledFrom(lines);
  if (labelled) return [labelled];
  const items: AgentSecretSaveInput[] = [];
  for (const line of lines) {
    const item = proxyFrom(line) ?? accountFrom(line);
    if (!item) return null;
    items.push(item);
  }
  return items;
}
