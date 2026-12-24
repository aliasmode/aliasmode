import { proxyId } from "./proxy-pool.ts";
import { openChromiumIpCheck } from "./cdp.ts";
import { runPlaywrightWorker } from "./playwright-runtime.ts";
import type { ProfileStore } from "./store.ts";

/** What an open tells about the tabs it brought back. */
export interface OpenedTabs {
  ws?: string;
  /** The browser was already running, so nothing opened. */
  reattached?: boolean;
  /** Saved tabs came back, opened by AliasMode or by the browser itself. */
  restoredTabs?: boolean;
  nativeSessionRestored?: boolean;
  /** The browser opened its own last session; its tabs may still be on their way. */
  nativeSessionLoaded?: boolean;
}

export interface IpCheck {
  /** Null: only close the tab of an earlier open. */
  url: string | null;
  /** Do not open the page when a saved tab still appears. */
  unlessRestored: boolean;
}

export interface IpCheckFacts {
  noProxy: boolean;
  changed: boolean;
}

/** Everything about the profile stays after "#", which a browser never sends to a server. */
export function ipCheckUrl(facts: IpCheckFacts, language?: string | null): string {
  const folder = /^zh\b/i.test(language ?? "") ? "zh/" : /^ru\b/i.test(language ?? "") ? "ru/" : "";
  return `https://ipscore.gg/${folder}#${new URLSearchParams({
    am: "1",
    ...(facts.noProxy ? { noproxy: "1" } : {}),
    ...(facts.changed ? { changed: "1" } : {}),
  })}`;
}

const NO_PROXY = "none";

/**
 * After a person opens a profile: the IP check page opens when no saved tab came back, or when the
 * proxy is not the one of the last open. An IP check tab of an earlier open closes.
 */
export function ipCheckAfterOpen(store: ProfileStore, profileId: string, opened: OpenedTabs, language?: string | null): IpCheck | null {
  const profile = store.getProfile(profileId);
  if (!profile || opened.reattached) return null;
  const proxy = profile.proxy ? proxyId(profile.proxy) : NO_PROXY;
  const last = store.ipCheckProxy(profileId);
  store.setIpCheckProxy(profileId, proxy);
  const changed = !!last && last !== proxy;
  if ((opened.restoredTabs || opened.nativeSessionRestored) && !changed) return { url: null, unlessRestored: false };
  const url = ipCheckUrl({
    noProxy: !profile.proxy,
    changed,
  }, language);
  return { url, unlessRestored: !changed && profile.engine !== "firefox" && !!opened.nativeSessionLoaded };
}

export type IpCheckOpener = (ws: string, check: IpCheck) => Promise<void>;

export const openIpCheck: IpCheckOpener = async (ws, { url, unlessRestored }) => {
  if (ws.startsWith("firefox://")) await runPlaywrightWorker("ip-check", { endpoint: ws, url, connectTimeoutMs: 30_000 });
  else await openChromiumIpCheck(ws, url, unlessRestored);
};
