import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ScriptError, type ScriptRun } from "./scripts.ts";
import { maskProfiles } from "./script-secrets.ts";

export interface ScheduleJob {
  id: string;
  name?: string;
  scriptId: string;
  profileIds: string[];
  inputs: Record<string, unknown>;
  useCredentials: boolean;
  /** Open the browsers hidden. */
  headless?: boolean;
  /** Maximum browsers this schedule opens at once; omitted defaults to the runner default (or 1 when configured). */
  concurrency?: number;
  /** Exactly one of these sets the cadence. */
  everyHours?: number;
  /** "HH:MM" in the computer's local time. */
  dailyAt?: string;
  enabled: boolean;
  nextRun: number;
  lastRun?: { at: number; status: HistoryStatus };
}

export type HistoryStatus = "succeeded" | "failed" | "cancelled" | "skipped";

export interface ScheduleHistoryEntry {
  /** A job id, or `open:<profileId>` for a run-on-open run. */
  jobId: string;
  at: number;
  status: HistoryStatus;
  profiles: { id: string; name: string; status: string; error?: string; warning?: string }[];
  runId: string;
  error?: string;
  /** The script the run ran and whether it had saved logins; absent in older entries and when no run started. */
  scriptId?: string;
  useCredentials?: boolean;
}

export interface ScheduleState {
  jobs: ScheduleJob[];
  history: ScheduleHistoryEntry[];
  onOpen: Record<string, string>;
}

/** The part of ScriptSupervisor the scheduler drives. */
export interface ScheduleRunner {
  start(request: { scriptId: string; profileIds: string[]; inputs: Record<string, unknown>; useCredentials: boolean; headless?: boolean; concurrency?: number; startAt?: Record<string, number> }): ScriptRun;
  settled(id?: string): Promise<void>;
  status(id?: string): ScriptRun | null;
  getRun?(id: string): ScriptRun | null;
  usesProfile?(profileId: string): boolean;
  /** The saved login values of a run's profiles; history keeps them masked. */
  secrets?(id: string): string[];
  /** Abort any run and refuse new ones. */
  shutdown(): Promise<void>;
}

export interface SchedulerOptions {
  root: string;
  runner: ScheduleRunner;
  /** The library scope; throws while no account is available. */
  scope: () => string;
  /** Whether the profile's browser is still open; a run on open is dropped when it is not. */
  isOpen?: (profileId: string) => Promise<boolean>;
  /** Maximum scheduled jobs or run-on-open runs launched concurrently; defaults to 4. */
  maxConcurrentJobs?: number;
  now?: () => number;
  tickMs?: number;
  log?: (message: string) => void;
}

interface OpenItem { scope: string; profileId: string; scriptId: string; at: number }
interface InflightJob { id: string; profileIds: Set<string>; done: Promise<void> }

const HISTORY_LIMIT = 50;
const DEFAULT_MAX_CONCURRENT_JOBS = 4;
const DAILY_AT = /^([01]\d|2[0-3]):[0-5]\d$/;

function nextAfter(job: Pick<ScheduleJob, "everyHours" | "dailyAt">, now: number): number {
  if (job.everyHours !== undefined) return now + job.everyHours * 3_600_000;
  const [hours, minutes] = job.dailyAt!.split(":").map(Number);
  const next = new Date(now);
  next.setHours(hours!, minutes!, 0, 0);
  if (next.getTime() <= now) next.setDate(next.getDate() + 1);
  return next.getTime();
}

/**
 * "Daily at 19:57" means that minute, not its first second: each profile starts at a moment of its own in
 * it, another one each day, so no two accounts visit together every day.
 */
function momentsInMinute(profileIds: string[], slot: number): Record<string, number> {
  const date = new Date(slot).toDateString();
  return Object.fromEntries(profileIds.map((id) => [id, slot + createHash("sha256").update(`${id}|${date}`).digest().readUInt32BE() % 60_000]));
}

function jobInput(value: unknown): Pick<ScheduleJob, "name" | "scriptId" | "profileIds" | "inputs" | "useCredentials" | "headless" | "concurrency" | "everyHours" | "dailyAt" | "enabled"> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ScriptError("Choose a script, profiles, and a JSON object for inputs");
  }
  const raw = value as Record<string, unknown>;
  const hours = raw.everyHours;
  const daily = raw.dailyAt;
  if (typeof raw.scriptId !== "string" || !raw.scriptId
    || !Array.isArray(raw.profileIds) || !raw.profileIds.length || !raw.profileIds.every((id): id is string => typeof id === "string" && id.length > 0)
    || !raw.inputs || typeof raw.inputs !== "object" || Array.isArray(raw.inputs)) {
    throw new ScriptError("Choose a script, profiles, and a JSON object for inputs");
  }
  if ((hours === undefined) === (daily === undefined)
    || (hours !== undefined && !(typeof hours === "number" && Number.isFinite(hours) && hours > 0))
    || (daily !== undefined && !(typeof daily === "string" && DAILY_AT.test(daily)))) {
    throw new ScriptError("Set either a positive number of hours or a daily time as HH:MM");
  }
  const concurrency = raw.concurrency;
  if (concurrency !== undefined && (typeof concurrency !== "number" || !Number.isSafeInteger(concurrency) || concurrency < 1)) {
    throw new ScriptError("Parallel browsers must be a positive whole number");
  }
  return {
    ...(typeof raw.name === "string" && raw.name.trim() ? { name: raw.name.trim() } : {}),
    scriptId: raw.scriptId, profileIds: [...new Set<string>(raw.profileIds)], inputs: raw.inputs as Record<string, unknown>,
    useCredentials: raw.useCredentials === true,
    ...(raw.headless === true ? { headless: true } : {}),
    ...(concurrency !== undefined ? { concurrency } : {}),
    ...(typeof hours === "number" ? { everyHours: hours } : { dailyAt: daily as string }),
    enabled: raw.enabled !== false,
  };
}

function summarize(view: ScriptRun | null): { status: HistoryStatus; profiles: ScheduleHistoryEntry["profiles"] } {
  const profiles = (view?.profiles ?? []).map(({ id, name, status, error, warning }) => ({ id, name, status, ...(error ? { error } : {}), ...(warning ? { warning } : {}) }));
  const status = !view || profiles.some((item) => item.status === "failed") ? "failed"
    : profiles.some((item) => item.status === "cancelled") ? "cancelled" : "succeeded";
  return { status, profiles };
}

/**
 * Runs saved scripts on a timer and when a profile opens. Multiple due jobs targeting different
 * profiles run concurrently up to `maxConcurrentJobs`, while overlapping profiles wait safely.
 * Jobs only run while the app is open.
 */
export class Scheduler {
  private readonly directory: string;
  private readonly maxConcurrentJobs: number;
  private timer?: NodeJS.Timeout;
  private closed = false;
  private dispatching = false;
  private readonly tickMs: number;
  private rescanRequested = false;
  private readonly inflight = new Map<string, InflightJob>();
  private opens: OpenItem[] = [];
  constructor(private readonly options: SchedulerOptions) {
    this.directory = join(options.root, "schedules");
    const limit = options.maxConcurrentJobs;
    this.maxConcurrentJobs = typeof limit === "number" && Number.isSafeInteger(limit) && limit >= 1
      ? limit
      : DEFAULT_MAX_CONCURRENT_JOBS;
    this.tickMs = options.tickMs ?? 30_000;
  }

  private now(): number { return (this.options.now ?? Date.now)(); }

  start(): void {
    this.timer ??= setInterval(() => { void this.tick(); }, this.tickMs);
    this.timer.unref?.();
  }

  async shutdown(): Promise<void> {
    this.closed = true;
    clearInterval(this.timer);
    this.timer = undefined;
    // Abort all active runs first; waiting for them to end on their own could outlast the quit deadline.
    await this.options.runner.shutdown();
    await Promise.all([...this.inflight.values()].map((entry) => entry.done));
  }

  private read(scope: string): ScheduleState {
    const path = join(this.directory, `${scope}.json`);
    const state = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
    return { jobs: state.jobs ?? [], history: state.history ?? [], onOpen: state.onOpen ?? {} };
  }

  private write(scope: string, state: ScheduleState): void {
    if (this.options.scope() !== scope) throw new ScriptError("The signed-in account changed", 409);
    mkdirSync(this.directory, { recursive: true });
    const path = join(this.directory, `${scope}.json`);
    const temporary = `${path}.${randomUUID()}.tmp`;
    writeFileSync(temporary, JSON.stringify(state), { mode: 0o600 });
    try { renameSync(temporary, path); } finally { rmSync(temporary, { force: true }); }
  }

  list(): ScheduleState {
    return this.read(this.options.scope());
  }

  save(value: unknown, id?: string): ScheduleJob {
    const scope = this.options.scope();
    const state = this.read(scope);
    const input = jobInput(value);
    const existing = id ? state.jobs.find((job) => job.id === id) : undefined;
    if (id && !existing) throw new ScriptError("Schedule not found", 404);
    const reschedule = !existing || existing.everyHours !== input.everyHours || existing.dailyAt !== input.dailyAt || (!existing.enabled && input.enabled);
    const job: ScheduleJob = {
      ...(existing ? { lastRun: existing.lastRun } : {}),
      ...input, id: existing?.id ?? randomUUID(),
      nextRun: reschedule ? nextAfter(input, this.now()) : existing!.nextRun,
    };
    this.write(scope, { ...state, jobs: [...state.jobs.filter((item) => item.id !== job.id), job] });
    return job;
  }

  remove(id: string): void {
    const scope = this.options.scope();
    const state = this.read(scope);
    if (!state.jobs.some((job) => job.id === id)) throw new ScriptError("Schedule not found", 404);
    this.write(scope, { ...state, jobs: state.jobs.filter((job) => job.id !== id) });
  }

  setOnOpen(profileId: string, scriptId: string | null): void {
    if (typeof scriptId === "string" && !scriptId) throw new ScriptError("Choose a script or None");
    const scope = this.options.scope();
    const state = this.read(scope);
    const { [profileId]: _removed, ...rest } = state.onOpen;
    this.write(scope, { ...state, onOpen: scriptId ? { ...rest, [profileId]: scriptId } : rest });
  }

  /** Queue the profile's run-on-open script after a UI open. Never waits for the script. */
  enqueueOpen(profileId: string): void {
    if (this.closed) return;
    try {
      const scope = this.options.scope();
      const scriptId = this.read(scope).onOpen[profileId];
      if (!scriptId) return;
      this.opens = this.opens.filter((item) => item.profileId !== profileId);
      this.opens.push({ scope, profileId, scriptId, at: this.now() });
      void this.tick();
    } catch (error) {
      this.options.log?.(`run on open skipped: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private hasBusyProfile(profileIds: string[]): boolean {
    for (const id of profileIds) {
      if (this.options.runner.usesProfile?.(id)) return true;
      for (const active of this.inflight.values()) {
        if (active.profileIds.has(id)) return true;
      }
    }
    return false;
  }

  /** Start due items whose profiles are free, up to `maxConcurrentJobs`, and wait for launched runs to settle. */
  async tick(): Promise<void> {
    if (this.closed) return;
    if (this.dispatching) {
      this.rescanRequested = true;
      return;
    }
    const launched: Promise<void>[] = [];
    this.dispatching = true;
    try {
      do {
        this.rescanRequested = false;
        if (this.closed || this.inflight.size >= this.maxConcurrentJobs) break;
        let scope: string;
        try { scope = this.options.scope(); } catch { break; }
        this.opens = this.opens.filter((item) => item.scope === scope);
        let state: ScheduleState;
        try { state = this.read(scope); } catch (error) {
          this.options.log?.(`schedules unreadable: ${error instanceof Error ? error.message : String(error)}`);
          break;
        }
        const now = this.now();
        // A daily job is taken up to one tick early, so that the first moments of its minute are still ahead.
        const early = (job: ScheduleJob) => job.dailyAt === undefined ? 0 : this.tickMs;
        const dueItems = ([
          ...this.opens.map((item) => ({ at: item.at, open: item })),
          ...state.jobs.filter((job) => job.enabled && job.nextRun <= now + early(job)).map((job) => ({ at: job.nextRun, job })),
        ] as { at: number; job?: ScheduleJob; open?: OpenItem }[]).sort((a, b) => a.at - b.at);

        for (const due of dueItems) {
          if (this.closed || this.inflight.size >= this.maxConcurrentJobs) break;
          const id = due.job?.id ?? `open:${due.open!.profileId}`;
          if (this.inflight.has(id)) continue;
          const targetProfiles = due.job ? due.job.profileIds : [due.open!.profileId];
          if (this.hasBusyProfile(targetProfiles)) continue;

          if (due.open) {
            if (!this.opens.includes(due.open)) continue;
            if (this.options.isOpen && !await this.options.isOpen(due.open.profileId).catch(() => false)) {
              this.opens = this.opens.filter((item) => item !== due.open);
              this.record(scope, undefined, { jobId: id, at: now, status: "skipped", profiles: [], runId: "", error: "skipped: profile closed" });
              continue;
            }
            // Re-check after async isOpen() in case another run claimed the profile or scheduler closed.
            if (this.closed || this.inflight.size >= this.maxConcurrentJobs || this.inflight.has(id) || this.hasBusyProfile(targetProfiles)) {
              continue;
            }
          }

          const request = due.job
            ? {
                scriptId: due.job.scriptId,
                profileIds: due.job.profileIds,
                inputs: due.job.inputs,
                useCredentials: due.job.useCredentials,
                ...(due.job.headless ? { headless: true } : {}),
                ...(due.job.concurrency !== undefined ? { concurrency: due.job.concurrency } : {}),
                // A missed slot has its moments from now on.
                ...(due.job.dailyAt !== undefined ? { startAt: momentsInMinute(due.job.profileIds, Math.max(now, due.job.nextRun)) } : {}),
              }
            : { scriptId: due.open!.scriptId, profileIds: [due.open!.profileId], inputs: {}, useCredentials: false };

          let view: ScriptRun;
          try {
            view = this.options.runner.start(request);
          } catch (error) {
            // A busy or paused runner retries on the next tick; anything else is a failed slot.
            if (error instanceof ScriptError && error.status === 409) break;
            this.opens = this.opens.filter((item) => item !== due.open);
            if (due.job) this.update(scope, due.job.id, (job) => ({ ...job, nextRun: nextAfter(job, Math.max(now, due.job!.nextRun)) }));
            this.record(scope, due.job, { jobId: id, at: now, status: "failed", profiles: [], runId: "", error: error instanceof Error ? error.message : String(error) });
            continue;
          }

          this.opens = this.opens.filter((item) => item !== due.open);
          // A missed run runs once; the next slot counts from now, so no backlog builds up.
          if (due.job) this.update(scope, due.job.id, (job) => ({ ...job, nextRun: nextAfter(job, Math.max(now, due.job!.nextRun)) }));

          const entry: InflightJob = {
            id,
            profileIds: new Set(targetProfiles),
            done: Promise.resolve(),
          };
          entry.done = this.options.runner.settled(view.id).then(() => {
            const runView = this.options.runner.getRun ? this.options.runner.getRun(view.id) : this.options.runner.status(view.id);
            const { status, profiles } = summarize(runView);
            this.record(scope, due.job, {
              jobId: id,
              at: this.now(),
              status,
              profiles: maskProfiles(profiles, this.options.runner.secrets?.(view.id) ?? []),
              runId: view.id,
              scriptId: request.scriptId,
              useCredentials: request.useCredentials,
            });
          }).finally(() => {
            if (this.inflight.get(id) === entry) this.inflight.delete(id);
            // When running on the live scheduler loop, immediately wake waiting jobs as soon as a slot or profile frees.
            if (!this.closed && this.timer) void this.tick();
          });
          this.inflight.set(id, entry);
          launched.push(entry.done);
        }
      } while (this.rescanRequested && !this.closed);
    } finally {
      this.dispatching = false;
    }
    if (launched.length) await Promise.all(launched);
  }

  private update(scope: string, id: string, change: (job: ScheduleJob) => ScheduleJob): void {
    try {
      const state = this.read(scope);
      this.write(scope, { ...state, jobs: state.jobs.map((job) => job.id === id ? change(job) : job) });
    } catch (error) {
      this.options.log?.(`schedule update skipped: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private record(scope: string, job: ScheduleJob | undefined, entry: ScheduleHistoryEntry): void {
    try {
      const state = this.read(scope);
      this.write(scope, {
        ...state,
        jobs: state.jobs.map((item) => item.id === job?.id ? { ...item, lastRun: { at: entry.at, status: entry.status } } : item),
        history: [entry, ...state.history].slice(0, HISTORY_LIMIT),
      });
    } catch (error) {
      // The account changed or the disk refused; the run itself already ended.
      this.options.log?.(`schedule history skipped: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
