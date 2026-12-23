/** Actions on what the app keeps about one proxy on this computer. */

import type { ProfileStore } from "./store.ts";

const ACTIONS = new Set(["dismiss-country"]);

/** Null when the path is not one of these actions. */
export async function handleProxyMarkRequest(req: Request, store: ProfileStore): Promise<Response | null> {
  const action = new URL(req.url).pathname.split("/").pop()!;
  if (!ACTIONS.has(action)) return null;
  const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
  const body = await req.json().catch(() => null) as { proxyId?: unknown } | null;
  if (typeof body?.proxyId !== "string" || !body.proxyId) return reply({ ok: false, error: "Invalid request" }, 400);
  store.dismissProxyCountryChange(body.proxyId);
  return reply({ ok: true });
}
