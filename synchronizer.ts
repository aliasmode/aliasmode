import { join } from "node:path";
import { playwrightWorkerEnvironment, resolvePlaywrightRuntime } from "./playwright-runtime.ts";
import type { LaunchInfo } from "./types.ts";
import { placeWindow, tileWindows, type ScreenArea } from "./window-fit.ts";

export interface SyncState {
  leader: string;
  followers: { id: string; missed: number; reason?: string }[];
}

export class SynchronizerError extends Error {}

/** The browser one worker connects to: Chromium over its own control address, Firefox through its owner. */
function target(launch: LaunchInfo) {
  return launch.engine === "firefox"
    ? { id: launch.profileId, engine: "firefox", owner: launch.firefoxOwner }
    : { id: launch.profileId, engine: "chromium", endpoint: launch.ws };
}

/** Repeats what the user does in one open profile in other open profiles, until stopped. */
export class Synchronizer {
  private state: SyncState | null = null;
  private child: { stdin: { end(): unknown }; exited: Promise<number>; kill(): unknown } | null = null;

  constructor(private readonly options: {
    launch: (id: string) => LaunchInfo | null | undefined;
    log?: (message: string) => void;
    command?: string[];
  }) {}

  status(): SyncState | null { return this.state; }

  async start(leader: string, followers: string[]): Promise<SyncState> {
    const others = [...new Set(followers)].filter((id) => id !== leader);
    const launches = [leader, ...others].map((id) => this.options.launch(id));
    if (!others.length || launches.some((launch) => !launch)) throw new SynchronizerError("Open the main profile and at least one other profile first.");
    await this.stop();
    const runtime = resolvePlaywrightRuntime();
    const child = Bun.spawn(this.options.command ?? [runtime.nodeExecutable, join(runtime.root, "synchronizer-worker.mjs"), "--synchronize"], {
      stdin: "pipe", stdout: "pipe", stderr: "ignore", windowsHide: true, env: playwrightWorkerEnvironment(),
    });
    this.child = child;
    const [first, ...rest] = launches.map((launch) => target(launch!));
    child.stdin.write(`${JSON.stringify({ leader: first, followers: rest })}\n`);
    child.stdin.flush();
    this.options.log?.(`synchronizer: ${leader} leads ${others.join(", ")}`);
    return new Promise((resolve, reject) => {
      const state: SyncState = { leader, followers: others.map((id) => ({ id, missed: 0 })) };
      let reason = "The synchronizer stopped.";
      const handle = (event: any) => {
        if (event.type === "ready") {
          state.followers = state.followers.filter((item) => event.followers.includes(item.id));
          if (this.child === child) this.state = state;
          resolve(state);
        } else if (event.type === "gone") {
          state.followers = state.followers.filter((item) => item.id !== event.id);
          this.options.log?.(`synchronizer: ${event.id} left${event.reason ? ` (${event.reason})` : ""}`);
        } else if (event.type === "missed") {
          const follower = state.followers.find((item) => item.id === event.id);
          if (follower) { follower.missed = event.missed; follower.reason = event.reason; }
          this.options.log?.(`synchronizer: ${event.id} could not repeat "${event.action}" (${event.reason})`);
        } else if (event.type === "ended") {
          reason = event.reason;
        }
      };
      void (async () => {
        const decoder = new TextDecoder();
        let text = "";
        const reader = child.stdout.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          text += decoder.decode(value, { stream: true });
          const lines = text.split("\n");
          text = lines.pop()!;
          for (const line of lines) try { handle(JSON.parse(line)); } catch {}
        }
        await child.exited;
        if (this.child === child) { this.child = null; this.state = null; }
        this.options.log?.(`synchronizer: ended (${reason})`);
        reject(new SynchronizerError(reason));
      })();
    });
  }

  /** The browser processes, main profile first: on Windows the desktop app places their windows. */
  windows(): number[] {
    if (!this.state) return [];
    return [this.state.leader, ...this.state.followers.map((item) => item.id)].flatMap((id) => {
      const launch = this.options.launch(id);
      const pid = launch?.firefoxOwner?.browserPid || launch?.pid;
      return pid ? [pid] : [];
    });
  }

  /** Places the Chromium windows. Firefox cannot place its own window. */
  async arrange(area: ScreenArea): Promise<void> {
    if (!this.state) return;
    const launches = [this.state.leader, ...this.state.followers.map((item) => item.id)]
      .map((id) => this.options.launch(id)).filter((launch) => launch && launch.engine !== "firefox");
    const tiles = tileWindows(launches.length, area);
    await Promise.all(launches.map((launch, index) => placeWindow(launch!.ws, tiles[index]!)));
  }

  async stop(): Promise<void> {
    const child = this.child;
    if (!child) return;
    this.child = null;
    this.state = null;
    child.stdin.end();
    const timer = setTimeout(() => child.kill(), 6_000);
    await child.exited;
    clearTimeout(timer);
  }
}
