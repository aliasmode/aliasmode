/** Actions on what the app keeps about one proxy on this computer: its warning and its change-IP link. */

import { forgetProxyExits } from "./geoip.ts";
import type { ProfileStore } from "./store.ts";

const ACTIONS = new Set(["dismiss-country", "link", "link-save", "change-ip"]);

function webLink(value: string): boolean {
  try { return ["http:", "https:"].includes(new URL(value).protocol); } catch { return false; }
}

/** One character for each byte that a part of a parsed link stands for. */
const percentBytes = (part: string) => part.replace(/%([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));

/** Null when the path is not one of these actions. No answer or log here quotes the link, except "link". */
export async function handleProxyMarkRequest(req: Request, store: ProfileStore, account?: string): Promise<Response | null> {
  const action = new URL(req.url).pathname.split("/").pop()!;
  if (!ACTIONS.has(action)) return null;
  const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
  const body = await req.json().catch(() => null) as { proxyId?: unknown; url?: unknown } | null;
  const id = body?.proxyId;
  if (typeof id !== "string" || !id) return reply({ ok: false, error: "Invalid request" }, 400);
  if (action === "dismiss-country") store.dismissProxyCountryChange(id);
  if (action === "link") return reply({ ok: true, url: store.getProxyLink(id) });
  if (action === "link-save") {
    const url = typeof body!.url === "string" ? body!.url.trim() : null;
    if (url === null || (url && !webLink(url))) return reply({ ok: false, error: "Enter an http or https link" }, 400);
    store.setProxyLink(id, url, account);
  }
  if (action === "change-ip") {
    const url = store.getProxyLink(id);
    if (!url) return reply({ ok: false, error: "This proxy has no change-IP link" }, 404);
    // Called once, from this computer and not through the proxy.
    let answer: Response;
    try {
      // fetch does not send a login that is part of the link. It also drops this header on a redirect to another host.
      const target = new URL(url);
      const login = target.username || target.password ? `${percentBytes(target.username)}:${percentBytes(target.password)}` : "";
      target.username = target.password = "";
      answer = await fetch(target, { signal: req.signal, headers: login ? { Authorization: `Basic ${Buffer.from(login, "latin1").toString("base64")}` } : {} });
    }
    catch { return reply({ ok: false, error: "The change-IP link could not be opened" }, 502); }
    void answer.body?.cancel().catch(() => {});
    if (!answer.ok) return reply({ ok: false, error: "The change-IP link answered with an error", linkStatus: answer.status }, 502);
    forgetProxyExits();
  }
  return reply({ ok: true });
}
