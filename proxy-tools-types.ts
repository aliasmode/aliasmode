import type { ProxyCheckResult } from "./proxy-check.ts";

export interface ProxyScope {
  all?: boolean;
  groups?: string[];
  ids?: string[];
}

export type ProxyReplacementMode = "profileId" | "oldProxy" | "list";

export interface ProxyPreviewInput {
  scope: ProxyScope;
  mode: ProxyReplacementMode;
  input: string;
  profilesPerProxy?: number;
  /** List mode: each pasted proxy takes the place of one current proxy, on every profile that shares it. */
  keepSharing?: boolean;
  /** List mode: use the saved proxies that no profile uses, in place of a pasted list. */
  pool?: boolean;
}

export interface ProxyReplacementView {
  index: number;
  profileId?: string;
  name?: string;
  group?: string;
  previousProxy: string | null;
  proxy: string | null;
  status: "ready" | "updated" | "unchanged" | "missing" | "skipped" | "failed";
  code?: string;
}

export interface ProxyPreview {
  ok: true;
  previewId: string;
  rows: ProxyReplacementView[];
  unusedProxies: number;
}

/** The last result of a real check, kept on this computer. A check that gave no answer is not kept. */
export interface SavedProxyCheck {
  status: "working" | "failed" | "unstable";
  reason?: string;
  ip?: string;
  country?: string;
  checkedAt: number;
}

/** A saved proxy that no profile uses, as a picker shows it. */
export interface SavedProxyView {
  key: string;
  proxy: string;
  status: ProxyCheckView["status"];
  country?: string;
}

/** Profiles whose proxy failed its last check. `proxy` names the proxy without its address, so shared proxies count once. */
export interface ProxyHealth {
  ok: true;
  profiles: Record<string, { status: "failed" | "unstable"; reason?: string; proxy: string; checkedAt: number }>;
  /** Saved proxies that no profile uses. */
  saved: number;
  /** What to show on a proxy, by proxy ID. */
  marks: Record<string, ProxyMark>;
  /** The profiles on a proxy that has a mark, and that proxy's ID. */
  marked: Record<string, string>;
}

export interface ProxyMark {
  /** The exit country changed and the warning was not dismissed. */
  moved?: { from: string; to: string };
  /** The proxy has a change-IP link. The link itself is read only to edit it. */
  changeIp?: boolean;
}

export interface ProxyCheckView {
  key: string;
  proxy: string | null;
  /** Names the proxy without its address or login, the same in every listing. */
  proxyId?: string;
  profiles: Array<{ id: string; name: string; group: string }>;
  /** A saved proxy that no profile uses. Its key stays the same between listings. */
  pool?: boolean;
  /** "unchecked": listed, with no check run yet. */
  status: ProxyCheckResult["status"] | "missing" | "invalid" | "unsupported" | "unchecked";
  reason?: string;
  ip?: string;
  country?: string;
  checkedAt: number;
}

export type ProxyProgressEvent =
  | { type: "progress"; phase: "loading" | "checking" | "applying"; completed: number; total: number }
  | { type: "summary"; selectedProfiles: number; uniqueProxies: number; duplicatesSkipped: number }
  | { type: "check"; row: ProxyCheckView }
  | { type: "replacement"; row: ProxyReplacementView }
  | { type: "done" }
  | { type: "error"; error: string };

export interface TrashProfileView {
  id: string;
  name: string;
  group: string;
  trashedAt: number;
  version?: number;
  canRestore: boolean;
  canPurge: boolean;
}

export interface TrashMutationResult {
  ok: true;
  results: Array<{ id: string; status: "restored" | "purged" | "failed"; code?: string }>;
}
