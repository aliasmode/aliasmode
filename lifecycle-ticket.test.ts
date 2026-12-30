import { expect, test } from "bun:test";
import { BACKGROUND_HEADER, LifecycleTickets, TICKET_HEADER } from "./lifecycle-ticket.ts";

const open = () => new Request("http://127.0.0.1/ui/api/profiles/a/open", { method: "POST", headers: { [BACKGROUND_HEADER]: "1", "content-type": "application/json" }, body: "{\"x\":1}" });

test("a background action answers with a ticket at once and gives its own answer once", async () => {
  const tickets = new LifecycleTickets();
  let finish!: (response: Response) => void;
  let seen: { body: string; type: string | null } | undefined;
  const first = await tickets.start(open(), async (req) => {
    seen = { body: await req.text(), type: req.headers.get("content-type") };
    return new Promise<Response>((resolve) => { finish = resolve; });
  });
  expect(first.status).toBe(202);
  const ticket = first.headers.get(TICKET_HEADER)!;
  await Bun.sleep(1);
  expect(seen).toEqual({ body: "{\"x\":1}", type: "application/json" });
  expect(tickets.collect(ticket).headers.get(TICKET_HEADER)).toBe(ticket);
  finish(Response.json({ ok: false, error: "no" }, { status: 409 }));
  await Bun.sleep(1);
  const answer = tickets.collect(ticket);
  expect([answer.status, answer.headers.get(TICKET_HEADER), await answer.json()]).toEqual([409, null, { ok: false, error: "no" }]);
  expect(tickets.collect(ticket).status).toBe(404);
});

test("the action goes on when the page goes away, a throw becomes an answer, and an uncollected answer is dropped", async () => {
  const tickets = new LifecycleTickets(20);
  const leave = new AbortController();
  let aborted: boolean | undefined;
  const gone = new Request(open(), { signal: leave.signal });
  const first = await tickets.start(gone, async (req) => {
    await Bun.sleep(5);
    aborted = req.signal.aborted;
    throw new Error("engine missing");
  });
  leave.abort();
  await Bun.sleep(10);
  expect(aborted).toBe(false);
  const ticket = first.headers.get(TICKET_HEADER)!;
  expect(await tickets.collect(ticket).json()).toEqual({ ok: false, error: "engine missing" });
  const second = await tickets.start(open(), async () => Response.json({ ok: true }));
  await Bun.sleep(40);
  expect(tickets.collect(second.headers.get(TICKET_HEADER)!).status).toBe(404);
});
