/**
 * A dashboard page gets six connections to this server. An open, close or reset can take minutes,
 * and six of them waiting for their answer left no connection for anything else: every other button
 * stopped until one ended. The dashboard therefore asks with BACKGROUND_HEADER, gets a ticket at
 * once, and asks for the ticket's answer with short requests.
 */
export const BACKGROUND_HEADER = "x-aliasmode-background";
export const TICKET_HEADER = "x-aliasmode-ticket";
export const TICKET_PATH = "/ui/api/pending/";

/** How long an answer that nobody collects is kept, for example after a page reload. */
const KEEP_ANSWER_MS = 5 * 60_000;

export class LifecycleTickets {
  private answers = new Map<string, Response | null>();

  constructor(private readonly keepMs = KEEP_ANSWER_MS) {}

  /** Starts `dispatch` and answers with its ticket. The work goes on when the page goes away. */
  async start(req: Request, dispatch: (req: Request) => Promise<Response>): Promise<Response> {
    // The connection ends with the ticket, so the work gets its own copy of the request.
    const body = await req.text();
    const detached = new Request(req.url, { method: req.method, headers: req.headers, ...(body ? { body } : {}) });
    const ticket = crypto.randomUUID();
    this.answers.set(ticket, null);
    void dispatch(detached)
      .catch((error) => Response.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, { status: 500 }))
      .then((response) => {
        this.answers.set(ticket, response);
        setTimeout(() => this.answers.delete(ticket), this.keepMs).unref?.();
      });
    return this.waiting(ticket);
  }

  /** The finished answer, once; until then the ticket again. */
  collect(ticket: string): Response {
    const answer = this.answers.get(ticket);
    if (answer === undefined) return Response.json({ ok: false, error: "This action is no longer known; reload the page" }, { status: 404 });
    if (answer === null) return this.waiting(ticket);
    this.answers.delete(ticket);
    return answer;
  }

  private waiting(ticket: string): Response {
    return Response.json({ ok: true, ticket }, { status: 202, headers: { [TICKET_HEADER]: ticket, "cache-control": "no-store" } });
  }
}
