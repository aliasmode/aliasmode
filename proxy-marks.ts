/** Actions on what the app keeps about one proxy on this computer: its warning and its change-IP link. */

import { forgetProxyExits } from "./geoip.ts";
import type { ProfileStore } from "./store.ts";

const ACTIONS = new Set(["dismiss-country", "link", "link-save", "change-ip"]);

function webLink(value: string): boolean {
  try { return ["http:", "https:"].includes(new URL(value).protocol); } catch { return false; }
}

/** Null when the path is not one of these actions. No answer or log here quotes the link, except "link". */
export async function handleProxyMarkRequest(req: Request, store: ProfileStore): Promise<Response | null> {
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
    store.setProxyLink(id, url);
  }
  if (action === "change-ip") {
    const url = store.getProxyLink(id);
    if (!url) return reply({ ok: false, error: "This proxy has no change-IP link" }, 404);
    // Called once, from this computer and not through the proxy.
    let answer: Response;
    try { answer = await fetch(url, { signal: req.signal }); }
    catch { return reply({ ok: false, error: "The change-IP link could not be opened" }, 502); }
    void answer.body?.cancel().catch(() => {});
    if (!answer.ok) return reply({ ok: false, error: "The change-IP link answered with an error", linkStatus: answer.status }, 502);
    forgetProxyExits();
  }
  return reply({ ok: true });
}
