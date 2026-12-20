import { useEffect, useRef, useState } from "react";
import type {
  PublishedScript,
  PublishedScriptSummary,
  ScriptLanguage,
  ScriptRecord,
  ScriptSummary,
} from "../contracts/cloud-v1.ts";
import type { ScriptRun } from "../scripts.ts";
import type { PythonRuntimeStatus } from "../python-runtime.ts";
import type { ScheduleJobInput, ScheduleState, UiProfile } from "./api.ts";
import { useTranslation } from "./i18n.tsx";
import { useConfirm } from "./confirm.tsx";
import { AGENT_FINISHED_EVENT, Glyph } from "./agent.tsx";
import {
  createScript,
  deleteSchedule,
  deleteScript,
  downloadPythonRuntime,
  fetchPublishedScript,
  fetchPublishedScripts,
  fetchPythonRuntime,
  fetchScript,
  fetchScriptLibraryInfo,
  fetchScripts,
  fetchScriptLog,
  fetchSchedules,
  importPublishedScript,
  publishScript,
  saveSchedule,
  scriptsDesktopAvailable,
  setOnOpenScript,
  startScriptRun,
  unpublishScript,
  updateScript,
} from "./api.ts";

let preferredRunId: string | null = null;

function desktopInvoke(): ((cmd: string) => Promise<unknown>) | undefined {
  if (typeof window !== "object" || !window || !("__TAURI_INTERNALS__" in window)) return undefined;
  const internals = window.__TAURI_INTERNALS__;
  if (!internals || typeof internals !== "object" || !("invoke" in internals)) return undefined;
  return typeof internals.invoke === "function" ? internals.invoke as (cmd: string) => Promise<unknown> : undefined;
}

async function desktopScriptRequest(path: string, init: RequestInit = {}): Promise<Record<string, unknown>> {
  const invoke = desktopInvoke();
  if (!invoke) throw new Error("Scripts require the desktop app.");
  const capability = await invoke("script_capability");
  if (typeof capability !== "string" || !capability) throw new Error("Scripts are unavailable in this desktop app.");
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${capability}`);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const response = await fetch(path, { ...init, headers });
  const body = await response.json() as Record<string, unknown>;
  if (!response.ok || body.ok !== true) throw new Error(typeof body.error === "string" ? body.error : "Scripts request failed");
  return body;
}

async function fetchScriptRuns(): Promise<ScriptRun[]> {
  const body = await desktopScriptRequest("/ui/api/scripts/run");
  if (Array.isArray(body.runs)) return body.runs as ScriptRun[];
  return body.run && typeof body.run === "object" ? [body.run as ScriptRun] : [];
}

async function stopScriptRunById(runId?: string): Promise<{ run: ScriptRun | null; runs: ScriptRun[] }> {
  const body = await desktopScriptRequest("/ui/api/scripts/stop", {
    method: "POST",
    body: JSON.stringify(runId ? { runId } : {}),
  });
  const run = body.run && typeof body.run === "object" ? body.run as ScriptRun : null;
  const runs = Array.isArray(body.runs) ? body.runs as ScriptRun[] : (run ? [run] : []);
  return { run, runs };
}

function isRunActive(run: ScriptRun): boolean {
  return run.status === "running" || run.status === "stopping";
}

function runProgressSummary(run: ScriptRun): string {
  const completed = run.profiles.filter((item) => item.status !== "queued" && item.status !== "running").length;
  return `${completed}/${run.profiles.length}`;
}

export function ActiveRunsStrip({ runs, busy, onViewRun, onStopRun, onStopAll }: {
  runs: ScriptRun[];
  busy: boolean;
  onViewRun: (runId: string) => void;
  onStopRun: (runId: string) => void;
  onStopAll: () => void;
}) {
  const { t } = useTranslation();
  const active = runs.filter(isRunActive);
  if (active.length === 0) {
    const latest = runs[0];
    if (!latest) return null;
    return <button className="scripts-run-note" type="button" onClick={() => onViewRun(latest.id)}>
      {t("{scriptName}: {status}. View run", { scriptName: latest.scriptName, status: latest.status })}
    </button>;
  }
  return (
    <div className="script-progress" aria-label={t("Active script runs")}>
      <div className="script-actions" style={{ justifyContent: "space-between" }}>
        <b>{active.length === 1 ? t("1 script running") : t("{n} scripts running", { n: String(active.length) })}</b>
        {active.length > 1 && <button className="btn sm danger" type="button" disabled={busy} onClick={onStopAll}>{t("Stop all")}</button>}
      </div>
      {active.map((item) => (
        <div key={item.id} className="script-profile running" style={{ alignItems: "center" }}>
          <span>{item.scriptName} · {runProgressSummary(item)} · {item.status}</span>
          <span className="script-actions">
            <button className="btn sm" type="button" onClick={() => onViewRun(item.id)}>{t("View")}</button>
            <button className="btn sm danger" type="button" disabled={busy || item.status === "stopping"} onClick={() => onStopRun(item.id)}>
              {item.status === "stopping" ? t("Stopping…") : t("Stop")}
            </button>
          </span>
        </div>
      ))}
    </div>
  );
}

function languageFor(file: File): ScriptLanguage | null {
  const name = file.name.toLowerCase();
  if (name.endsWith(".js") || name.endsWith(".mjs")) return "javascript";
  if (name.endsWith(".py")) return "python";
  return null;
}

function fileTitle(file: File): string {
  return file.name.replace(/\.(?:mjs|js|py)$/i, "") || file.name;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const FIX_LOG_LINES = 40;
const FIX_LINE_CHARS = 300;

/**
 * The agent prompt for a failed run: the script, the profile and its error, and the last lines of
 * the profile's part of the run log. That part runs from its "--- name ---" line to the next one;
 * a profile that failed before its browser opened gets the lines the run wrote before any profile.
 * Profiles of one run share the log without a prefix, so a run of several profiles sends no lines,
 * and neither does a run with saved logins.
 */
export function fixScriptPrompt(script: { id?: string; name: string }, run: { profiles: unknown[]; useCredentials?: boolean }, profile: { id: string; name: string; error?: string }, log: string): string {
  const marker = `\n--- ${profile.name || profile.id} ---\n`;
  const at = log.lastIndexOf(marker);
  const part = run.profiles.length > 1 || run.useCredentials !== false ? "" : log.slice(at < 0 ? 0 : at + marker.length).split(/\n--- .* ---\n/, 1)[0]!;
  const lines = part.split("\n").filter((line) => line.trim()).slice(-FIX_LOG_LINES)
    .map((line) => line.length > FIX_LINE_CHARS ? `${line.slice(0, FIX_LINE_CHARS)}…` : line);
  return `Fix my script "${script.name}"${script.id ? ` (id ${script.id})` : ""}. It failed on profile "${profile.name || profile.id}"${profile.error ? `: ${profile.error}` : "."}`
    + (lines.length ? `\n\nLast lines of its log:\n${lines.join("\n")}` : "");
}

/** The whole log of a run while it is the latest one; empty once a newer run replaced it. */
async function readRunLog(runId: string): Promise<string> {
  let text = "";
  try {
    for (let offset = 0; ;) {
      const next = await fetchScriptLog(runId, offset);
      if (next.nextOffset === offset) return text;
      text += next.text;
      offset = next.nextOffset;
    }
  } catch { return text; }
}

/** "Customize with AI": the user says what should change, and the agent edits the script. */
export function ScriptAiCard({ busy, onAsk }: { busy: boolean; onAsk: (change: string) => void }) {
  const { t } = useTranslation();
  const [change, setChange] = useState("");
  return <form className="script-ai" onSubmit={(event) => {
    event.preventDefault();
    if (!change.trim()) return;
    onAsk(change.trim());
    setChange("");
  }}>
    <span className="agent-notice-icon"><Glyph name="sparkle" /></span>
    <div className="script-ai-body">
      <strong>{t("Customize with AI")}</strong>
      <p>{t("Need a change? Our AI agent can edit this script for you.")}</p>
      <textarea className="input" rows={2} value={change} placeholder={t("What should change?")} aria-label={t("What should change?")}
        onChange={(event) => setChange(event.target.value)}
        onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} />
      <div><button className="btn primary" type="submit" disabled={busy || !change.trim()}>{t("Ask the agent")}</button></div>
      <small>{t("Uses your free monthly credits, then your workspace balance.")}</small>
    </div>
  </form>;
}

/** Marks a public script published by AliasMode. */
export function OfficialBadge() {
  const { t } = useTranslation();
  return <span className="chip official"><Glyph name="check" />{t("Official")}</span>;
}

function FixWithAiButton({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation();
  return <button className="btn accent sm script-ai-fix" type="button" onClick={onClick}><Glyph name="sparkle" />{t("Ask AI to fix this script")}</button>;
}

type ScriptsTab = "mine" | "schedules" | "library";

function languageName(language: ScriptLanguage): string {
  return language === "python" ? "Python" : "JavaScript";
}

function publicationPending(script: ScriptRecord): boolean {
  return script.publishedRevision !== null && script.publishedRevision !== undefined && script.publishedRevision !== script.revision;
}

/** The Python runtime status while `active`; polls while it downloads. */
function usePythonRuntime(active: boolean): [PythonRuntimeStatus | null, () => void] {
  const [status, setStatus] = useState<PythonRuntimeStatus | null>(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!active) return;
    let live = true;
    let timer: number | undefined;
    const poll = () => {
      void fetchPythonRuntime().then((next) => {
        if (!live) return;
        setStatus(next);
        if (next?.state === "downloading") timer = window.setTimeout(poll, 1000);
      }).catch(() => {});
    };
    poll();
    return () => { live = false; window.clearTimeout(timer); };
  }, [active, round]);
  const download = () => {
    void downloadPythonRuntime().then(() => setRound((value) => value + 1)).catch(() => {});
  };
  return [active ? status : null, download];
}

function PythonRuntimeNote({ status, onDownload }: { status: PythonRuntimeStatus | null; onDownload: () => void }) {
  const { t } = useTranslation();
  if (!status || status.state === "ready") return null;
  const size = `${Math.round(status.totalBytes / 1e6)} MB`;
  if (status.state === "downloading") {
    const percent = Math.floor(status.receivedBytes * 100 / status.totalBytes);
    return <p className="formnote" role="status">{percent >= 100
      ? t("Installing the Python runtime for Python scripts…")
      : t("Downloading the Python runtime for Python scripts: {percent}% of {size}.", { percent: String(percent), size })}</p>;
  }
  if (status.state === "failed") {
    return <div className="modal-err" role="alert">{t("The Python runtime for Python scripts could not be downloaded: {error}. Check your internet connection.", { error: status.error ?? "" })} <button className="btn" type="button" onClick={onDownload}>{t("Try again")}</button></div>;
  }
  return <p className="formnote">{t("Python scripts need the Python runtime ({size}). It downloads once, before the first Python script runs.", { size })} <button className="btn" type="button" onClick={onDownload}>{t("Download now")}</button></p>;
}

export function ScriptsPage({ onViewRun, onAskAgent, profiles, initialRuns }: { onViewRun: () => void; onAskAgent: (prompt: string, send?: boolean) => void; profiles: UiProfile[]; initialRuns?: ScriptRun[] }) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const [scripts, setScripts] = useState<ScriptSummary[]>([]);
  const [script, setScript] = useState<ScriptRecord | null>(null);
  const [tab, setTab] = useState<ScriptsTab>("mine");
  const [canPublish, setCanPublish] = useState(false);
  const [publicationDefaultName, setPublicationDefaultName] = useState("");
  const [publicationOpen, setPublicationOpen] = useState(false);
  const [authorName, setAuthorName] = useState("");
  const [showEmail, setShowEmail] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [runs, setRuns] = useState<ScriptRun[]>(initialRuns ?? []);
  const importRef = useRef<HTMLInputElement>(null);
  const replaceRef = useRef<HTMLInputElement>(null);
  const selectionRequest = useRef(0);
  const desktop = scriptsDesktopAvailable();
  const [python, downloadPython] = usePythonRuntime(desktop && scripts.some((item) => item.language === "python"));
  const hasActiveRuns = runs.some(isRunActive);

  const reload = async () => {
    const [info, nextRuns] = await Promise.all([fetchScriptLibraryInfo(), fetchScriptRuns()]);
    setScripts(info.scripts);
    setCanPublish(info.canPublish);
    setPublicationDefaultName(info.publicationDefaults?.authorName ?? "");
    setRuns(nextRuns);
  };

  // After the agent finishes, reload the list and the open script so its saved changes are not overwritten.
  const openId = useRef<string | undefined>(undefined);
  openId.current = script?.id;
  useEffect(() => {
    if (!desktop) return;
    const refresh = () => {
      void reload().catch(() => {});
      const id = openId.current;
      if (id) void fetchScript(id).then((next) => { if (openId.current === id) setScript((current) => current && current.revision !== next.revision ? next : current); }, () => {});
    };
    window.addEventListener(AGENT_FINISHED_EVENT, refresh);
    return () => window.removeEventListener(AGENT_FINISHED_EVENT, refresh);
  }, [desktop]);

  useEffect(() => {
    if (!desktop) return;
    void reload().catch((nextError) => setError(errorText(nextError)));
  }, [desktop]);

  useEffect(() => {
    if (!desktop) return;
    const intervalMs = hasActiveRuns ? 1000 : 5000;
    const timer = window.setInterval(() => {
      void fetchScriptRuns().then((nextRuns) => {
        setRuns(nextRuns);
      }).catch(() => {});
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [desktop, hasActiveRuns]);

  const viewRun = (runId: string) => {
    preferredRunId = runId;
    onViewRun();
  };

  const stopOneOrAll = async (runId?: string) => {
    setBusy(true);
    setError(null);
    try {
      const result = await stopScriptRunById(runId);
      setRuns(result.runs);
    } catch (nextError) { setError(errorText(nextError)); }
    finally { setBusy(false); }
  };

  const select = async (id: string) => {
    const request = ++selectionRequest.current;
    setBusy(true);
    setError(null);
    setScript(null);
    setPublicationOpen(false);
    try {
      const nextScript = await fetchScript(id);
      if (request === selectionRequest.current) setScript(nextScript);
    } catch (nextError) {
      if (request === selectionRequest.current) setError(errorText(nextError));
    } finally {
      if (request === selectionRequest.current) setBusy(false);
    }
  };

  const importFile = async (file: File) => {
    const language = languageFor(file);
    if (!language) { setError(t("Choose a .js, .mjs, or .py file.")); return; }
    setBusy(true);
    setError(null);
    try {
      const created = await createScript({ name: fileTitle(file), description: "", language, source: await file.text() });
      setScript(created);
      await reload();
    } catch (nextError) { setError(errorText(nextError)); }
    finally { setBusy(false); }
  };

  const replaceFile = async (file: File) => {
    if (!script) return;
    const language = languageFor(file);
    if (!language) { setError(t("Choose a .js, .mjs, or .py file.")); return; }
    setBusy(true);
    setError(null);
    try {
      const updated = await updateScript(script.id, { ...script, language, source: await file.text() });
      setScript(updated);
      await reload();
    } catch (nextError) { setError(errorText(nextError)); }
    finally { setBusy(false); }
  };

  const saveDetails = async () => {
    if (!script) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await updateScript(script.id, script);
      setScript(updated);
      await reload();
    } catch (nextError) { setError(errorText(nextError)); }
    finally { setBusy(false); }
  };

  const remove = async () => {
    if (!script) return;
    const alsoUnpublishes = script.publishedRevision !== null && script.publishedRevision !== undefined;
    if (!await confirm({
      title: t("Delete script"),
      message: t("Delete {name}?", { name: script.name }) + (alsoUnpublishes ? t(" This also removes its public listing.") : ""),
      confirmLabel: t("Delete"),
      danger: true,
    })) return;
    setBusy(true);
    setError(null);
    try {
      await deleteScript(script.id, script.revision);
      setScript(null);
      setPublicationOpen(false);
      await reload();
    } catch (nextError) { setError(errorText(nextError)); }
    finally { setBusy(false); }
  };

  const openPublication = () => {
    setAuthorName(publicationDefaultName);
    setShowEmail(false);
    setPublicationOpen(true);
  };

  const publish = async () => {
    if (!script) return;
    setBusy(true);
    setError(null);
    try {
      await publishScript(script.id, { expectedRevision: script.revision, authorName, showEmail });
      setPublicationOpen(false);
      await reload();
      await select(script.id);
    } catch (nextError) { setError(errorText(nextError)); }
    finally { setBusy(false); }
  };

  const unpublish = async () => {
    if (!script) return;
    setBusy(true);
    setError(null);
    try {
      await unpublishScript(script.id);
      setPublicationOpen(false);
      await reload();
      await select(script.id);
    } catch (nextError) { setError(errorText(nextError)); }
    finally { setBusy(false); }
  };

  const imported = async (created: ScriptRecord) => {
    ++selectionRequest.current;
    setTab("mine");
    setScript(created);
    setPublicationOpen(false);
    setError(null);
    try { await reload(); }
    catch (nextError) { setError(errorText(nextError)); }
  };

  if (!desktop) {
    return <div className="workspace scripts-page"><div className="emptystate"><b>{t("Scripts require the desktop app.")}</b><p>{t("Open AliasMode in the desktop app to manage local scripts.")}</p></div></div>;
  }

  const isPublished = script?.publishedRevision !== null && script?.publishedRevision !== undefined;
  const savedScript = scripts.find((item) => item.id === script?.id);
  const detailsChanged = !!script && (script.name !== savedScript?.name || script.description !== savedScript?.description);
  return (
    <div className="workspace scripts-page">
      {/* The page header already says "Scripts": the tabs sit right under it, as in Settings. */}
      <div className="scripts-bar">
        <div className="tabs" role="tablist" aria-label={t("Script library")}>
          <button className={`tab${tab === "mine" ? " active" : ""}`} role="tab" aria-selected={tab === "mine"} type="button" onClick={() => setTab("mine")}>{t("My scripts")}</button>
          <button className={`tab${tab === "schedules" ? " active" : ""}`} role="tab" aria-selected={tab === "schedules"} type="button" onClick={() => setTab("schedules")}>{t("Schedules")}</button>
          <button className={`tab${tab === "library" ? " active" : ""}`} role="tab" aria-selected={tab === "library"} type="button" onClick={() => setTab("library")}>{t("Public library")}</button>
        </div>
        {tab === "mine" && <button className="btn primary sm" type="button" disabled={busy} onClick={() => importRef.current?.click()}>{t("Import script")}</button>}
      </div>
      <div className="scripts-body">
      {error && <div className="modal-err" role="alert">{error}</div>}
      {(tab === "mine" || tab === "schedules") && runs.length > 0 && (
        <ActiveRunsStrip
          runs={runs}
          busy={busy}
          onViewRun={viewRun}
          onStopRun={(runId) => void stopOneOrAll(runId)}
          onStopAll={() => void stopOneOrAll()}
        />
      )}
      {tab === "schedules" ? <SchedulesPanel scripts={scripts} profiles={profiles} onAskAgent={onAskAgent} /> : tab === "library" ? <PublicLibrary mine={scripts} onImported={imported} onAskAgent={onAskAgent} /> : <>
        <p className="scripts-lede">{t("Private scripts sync with your account in Cloud mode. Runs and logs stay on this computer.")}</p>
        <PythonRuntimeNote status={python} onDownload={downloadPython} />
        <div className="scripts-layout">
          <div className="scripts-list" aria-label={t("Saved scripts")}>
            {scripts.length === 0 ? <p className="formnote">{t("No scripts yet.")}</p> : scripts.map((item) => (
              <button className={`script-row${script?.id === item.id ? " active" : ""}`} type="button" key={item.id} disabled={busy} onClick={() => void select(item.id)}>
                <b>{item.name}</b><span>{languageName(item.language)}</span>
                {item.description && <small>{item.description}</small>}
              </button>
            ))}
          </div>
          {script ? (
            <section className="settings-card script-detail">
              <header><h2>{script.name}</h2><span className="chip">{languageName(script.language)}</span>{isPublished && <span className="chip">{publicationPending(script) ? t("Published, private changes pending") : t("Published")}</span>}</header>
              <div className="card-body">
                <label className="fld"><span>{t("Title")}</span><input className="input" value={script.name} onChange={(event) => setScript({ ...script, name: event.target.value })} /></label>
                <label className="fld"><span>{t("Description")}</span><input className="input" value={script.description} onChange={(event) => setScript({ ...script, description: event.target.value })} /></label>
                <div className="script-actions">
                  <button className="btn primary" type="button" disabled={busy} onClick={() => void saveDetails()}>{busy ? t("Saving…") : t("Save details")}</button>
                  <button className="btn" type="button" disabled={busy} onClick={() => replaceRef.current?.click()}>{t("Replace file")}</button>
                  <button className="btn danger" type="button" disabled={busy} onClick={() => void remove()}>{t("Delete")}</button>
                </div>
                <div className="script-actions">
                  <button className="btn" type="button" disabled={busy || !canPublish || detailsChanged} onClick={openPublication}>{isPublished ? t("Update publication") : t("Publish")}</button>
                  {isPublished && <button className="btn danger" type="button" disabled={busy || !canPublish} onClick={() => void unpublish()}>{t("Unpublish")}</button>}
                </div>
                {canPublish && detailsChanged && <p className="formnote">{t("Save details before publishing.")}</p>}
                {!canPublish && <p className="formnote">{t("Publishing is available after you sign in to Cloud mode.")}</p>}
                {publicationOpen && <form className="script-publication" onSubmit={(event) => { event.preventDefault(); void publish(); }}>
                  <label className="fld"><span>{t("Author name")}</span><input className="input" value={authorName} onChange={(event) => setAuthorName(event.target.value)} disabled={busy} /></label>
                  <label className="script-credentials"><input type="checkbox" checked={showEmail} onChange={(event) => setShowEmail(event.target.checked)} disabled={busy} />{t("Show my account email")}</label>
                  <div className="script-publication-preview"><b>{script.name}</b><span>{script.description || t("No description")}</span><span>{languageName(script.language)}</span></div>
                  <div className="script-actions"><button className="btn primary" type="submit" disabled={busy || detailsChanged}>{busy ? t("Publishing…") : isPublished ? t("Update publication") : t("Publish")}</button><button className="btn" type="button" disabled={busy} onClick={() => setPublicationOpen(false)}>{t("Cancel")}</button></div>
                </form>}
                <ScriptAiCard key={script.id} busy={busy} onAsk={(change) => onAskAgent(`Change my script "${script.name}" (id ${script.id}): ${change}`)} />
                <label className="fld"><span>{t("Source")}</span><pre className="script-source">{script.source}</pre></label>
              </div>
            </section>
          ) : <div className="emptystate"><b>{t("Select a script")}</b><p>{t("Import a .js, .mjs, or .py file to begin.")}</p></div>}
        </div>
      </>}
      </div>
      <input ref={importRef} type="file" accept=".js,.mjs,.py,text/javascript,text/x-python" hidden onChange={(event) => { const file = event.target.files?.[0]; if (file) void importFile(file); event.target.value = ""; }} />
      <input ref={replaceRef} type="file" accept=".js,.mjs,.py,text/javascript,text/x-python" hidden onChange={(event) => { const file = event.target.files?.[0]; if (file) void replaceFile(file); event.target.value = ""; }} />
    </div>
  );
}

function PublicLibrary({ mine, onImported, onAskAgent }: { mine: ScriptSummary[]; onImported: (script: ScriptRecord) => Promise<void>; onAskAgent: (prompt: string) => void }) {
  const { t } = useTranslation();
  const [queryInput, setQueryInput] = useState("");
  const [query, setQuery] = useState("");
  const [language, setLanguage] = useState<ScriptLanguage | "">("");
  const [offset, setOffset] = useState(0);
  const [scripts, setScripts] = useState<PublishedScriptSummary[]>([]);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [script, setScript] = useState<PublishedScript | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const searchRequest = useRef(0);
  const detailRequest = useRef(0);

  useEffect(() => {
    let active = true;
    const request = ++searchRequest.current;
    ++detailRequest.current;
    setBusy(true);
    setError(null);
    setScripts([]);
    setNextOffset(null);
    setScript(null);
    void fetchPublishedScripts({ q: query, ...(language ? { language } : {}), offset }).then((result) => {
      if (!active || request !== searchRequest.current) return;
      setScripts(result.scripts);
      setNextOffset(result.nextOffset);
    }).catch((nextError) => {
      if (active && request === searchRequest.current) setError(errorText(nextError));
    }).finally(() => {
      if (active && request === searchRequest.current) setBusy(false);
    });
    return () => { active = false; };
  }, [query, language, offset]);

  const search = () => {
    setOffset(0);
    setQuery(queryInput);
  };

  const select = async (id: string) => {
    const request = ++detailRequest.current;
    setBusy(true);
    setError(null);
    setScript(null);
    try {
      const nextScript = await fetchPublishedScript(id);
      if (request === detailRequest.current) setScript(nextScript);
    } catch (nextError) {
      if (request === detailRequest.current) setError(errorText(nextError));
    } finally {
      if (request === detailRequest.current) setBusy(false);
    }
  };

  const importScript = async () => {
    if (!script) return;
    setBusy(true);
    setError(null);
    try {
      const created = await importPublishedScript(script.id);
      await onImported(created);
    } catch (nextError) { setError(errorText(nextError)); }
    finally { setBusy(false); }
  };

  // The agent edits the user's own copy: an earlier copy with the same name, language and source, or a new import.
  const customize = async (change: string) => {
    if (!script) return;
    setBusy(true);
    setError(null);
    try {
      let copy: ScriptRecord | undefined;
      for (const item of mine.filter((entry) => entry.name === script.name && entry.language === script.language)) {
        const candidate = await fetchScript(item.id);
        if (candidate.source === script.source) { copy = candidate; break; }
      }
      copy ??= await importPublishedScript(script.id);
      onAskAgent(`Change my script "${copy.name}" (id ${copy.id}): ${change}`);
      await onImported(copy);
    } catch (nextError) { setError(errorText(nextError)); }
    finally { setBusy(false); }
  };

  return <div className="scripts-library">
    <form className="scripts-library-search" onSubmit={(event) => { event.preventDefault(); search(); }}>
      <input className="input" aria-label={t("Search public scripts")} placeholder={t("Search scripts")} value={queryInput} onChange={(event) => setQueryInput(event.target.value)} />
      <select className="select" aria-label={t("Script language")} value={language} onChange={(event) => { setOffset(0); setLanguage(event.target.value as ScriptLanguage | ""); }}>
        <option value="">{t("All languages")}</option><option value="javascript">JavaScript</option><option value="python">Python</option>
      </select>
      <button className="btn primary" type="submit" disabled={busy}>{t("Search")}</button>
    </form>
    {error && <div className="modal-err" role="alert">{error}</div>}
    <div className="scripts-layout">
      <div className="scripts-list" aria-label={t("Public scripts")}>
        {busy && scripts.length === 0 ? <p className="formnote">{t("Loading scripts…")}</p> : scripts.length === 0 ? <p className="formnote">{t("No public scripts found.")}</p> : scripts.map((item) => (
          <button className={`script-row${script?.id === item.id ? " active" : ""}`} type="button" key={item.id} disabled={busy} onClick={() => void select(item.id)}>
            <b>{item.name}{item.official && <OfficialBadge />}</b><span>{item.authorName} · {languageName(item.language)} · {new Date(item.updatedAt).toLocaleDateString()}</span>
            {item.description && <small>{item.description}</small>}
          </button>
        ))}
        <div className="script-library-pager"><button className="btn" type="button" disabled={busy || offset === 0} onClick={() => setOffset(Math.max(0, offset - 50))}>{t("Previous")}</button><button className="btn" type="button" disabled={busy || nextOffset === null} onClick={() => setOffset(nextOffset ?? offset)}>{t("Next")}</button></div>
      </div>
      {script ? <section className="settings-card script-detail">
        <header><h2>{script.name}{script.official && <OfficialBadge />}</h2><span className="chip">{languageName(script.language)}</span></header>
        <div className="card-body">
          <p>{script.description || t("No description")}</p>
          <p className="formnote">{t("By {authorName}", { authorName: script.authorName })}{script.authorEmail && <> · {script.authorEmail}</>} · {new Date(script.updatedAt).toLocaleDateString()}</p>
          <button className="btn primary" type="button" disabled={busy} onClick={() => void importScript()}>{t("Add to my scripts")}</button>
          <ScriptAiCard key={script.id} busy={busy} onAsk={(change) => void customize(change)} />
          <label className="fld"><span>{t("Source")}</span><pre className="script-source">{script.source}</pre></label>
        </div>
      </section> : <div className="emptystate"><b>{t("Select a public script")}</b><p>{t("Choose a script to view its details and source.")}</p></div>}
    </div>
  </div>;
}

export interface ScheduleForm {
  id?: string;
  name: string;
  scriptId: string;
  profileIds: string[];
  inputs: string;
  useCredentials: boolean;
  headless: boolean;
  concurrency: string;
  mode: "every" | "daily";
  hours: string;
  dailyAt: string;
  enabled: boolean;
}

const NEW_SCHEDULE: ScheduleForm = { name: "", scriptId: "", profileIds: [], inputs: "{}", useCredentials: false, headless: false, concurrency: "1", mode: "every", hours: "6", dailyAt: "09:00", enabled: true };

export function SchedulesPanel({ scripts, profiles, onAskAgent, initialForm, initialState }: {
  scripts: ScriptSummary[];
  profiles: UiProfile[];
  onAskAgent: (prompt: string, send?: boolean) => void;
  initialForm?: ScheduleForm | null;
  initialState?: ScheduleState;
}) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const [state, setState] = useState<ScheduleState>(initialState ?? { jobs: [], history: [], onOpen: {} });
  const [form, setForm] = useState<ScheduleForm | null>(initialForm ?? null);
  const [filter, setFilter] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const reload = async () => setState(await fetchSchedules());
  useEffect(() => {
    void reload().catch((nextError) => setError(errorText(nextError)));
    // Run results arrive while the page is open.
    const timer = window.setInterval(() => { void reload().catch(() => {}); }, 15000);
    return () => window.clearInterval(timer);
  }, []);

  const scriptName = (id: string) => scripts.find((item) => item.id === id)?.name ?? t("Missing script");
  const statusText = (status: string) => ({ succeeded: t("Succeeded"), failed: t("Failed"), cancelled: t("Canceled"), skipped: t("Skipped") } as Record<string, string>)[status] ?? status;
  const historyError = (error: string) => error === "skipped: profile closed" ? t("skipped: profile closed") : error;
  const cadence = (job: ScheduleState["jobs"][number]) => job.dailyAt
    ? t("Daily at {time}", { time: job.dailyAt })
    : t("Every {n} hours", { n: String(job.everyHours) });
  const askFix = async (entry: ScheduleState["history"][number], scriptId: string) => {
    const failed = entry.profiles.find((item) => item.status === "failed")!;
    onAskAgent(fixScriptPrompt({ id: scriptId, name: scriptName(scriptId) }, entry, failed, await readRunLog(entry.runId)), false);
  };
  const jobLabel = (jobId: string) => {
    if (jobId.startsWith("open:")) return t("Run on open: {name}", { name: profiles.find((item) => item.id === jobId.slice(5))?.name ?? jobId.slice(5) });
    const job = state.jobs.find((item) => item.id === jobId);
    return job ? job.name || scriptName(job.scriptId) : t("Deleted schedule");
  };
  const edit = (job: ScheduleState["jobs"][number]) => setForm({
    id: job.id, name: job.name ?? "", scriptId: job.scriptId, profileIds: job.profileIds.filter((id) => profiles.some((item) => item.id === id)), inputs: JSON.stringify(job.inputs), useCredentials: job.useCredentials, headless: job.headless === true,
    concurrency: String(job.concurrency ?? 1),
    mode: job.dailyAt ? "daily" : "every", hours: String(job.everyHours ?? 6), dailyAt: job.dailyAt ?? "09:00", enabled: job.enabled,
  });
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try { await work(); await reload(); }
    catch (nextError) { setError(errorText(nextError)); }
    finally { setBusy(false); }
  };
  const submit = async () => {
    if (!form) return;
    let inputs: unknown;
    try { inputs = JSON.parse(form.inputs); }
    catch { setError(t("Inputs must be valid JSON.")); return; }
    if (!inputs || typeof inputs !== "object" || Array.isArray(inputs)) { setError(t("Inputs must be a JSON object.")); return; }
    const hours = Number(form.hours);
    if (form.mode === "every" && !(hours > 0)) { setError(t("Hours must be a number above zero.")); return; }
    const parallel = Number(form.concurrency);
    if (!Number.isSafeInteger(parallel) || parallel < 1) { setError(t("Parallel browsers must be a positive whole number.")); return; }
    const payload: ScheduleJobInput & { concurrency?: number } = {
      ...(form.name.trim() ? { name: form.name.trim() } : {}), scriptId: form.scriptId, profileIds: form.profileIds, inputs: inputs as Record<string, unknown>,
      useCredentials: form.useCredentials, headless: form.headless, concurrency: parallel, enabled: form.enabled,
      ...(form.mode === "every" ? { everyHours: hours } : { dailyAt: form.dailyAt }),
    };
    await run(async () => {
      await saveSchedule(payload, form.id);
      setForm(null);
    });
  };
  const shown = profiles.filter((item) => item.name.toLowerCase().includes(filter.toLowerCase()));
  const toggle = (id: string) => form && setForm({ ...form, profileIds: form.profileIds.includes(id) ? form.profileIds.filter((item) => item !== id) : [...form.profileIds, id] });

  return <div className="scripts-library">
    <p className="formnote">{t("Schedules run only while AliasMode is open. Multiple schedules and manual runs can execute concurrently when they target different profiles; overlapping profiles wait until the earlier run finishes. A missed run happens once when AliasMode is open again.")}</p>
    {error && <div className="modal-err" role="alert">{error}</div>}
    <div className="script-actions"><button className="btn primary" type="button" disabled={busy || !!form} onClick={() => { setError(null); setForm(NEW_SCHEDULE); }}>{t("New schedule")}</button></div>
    {form && <section className="settings-card script-detail">
      <header><h2>{form.id ? t("Edit schedule") : t("New schedule")}</h2></header>
      <form className="card-body" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <label className="fld"><span>{t("Name")}</span><input className="input" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
        <label className="fld"><span>{t("Script")}</span><select className="select" value={form.scriptId} onChange={(event) => setForm({ ...form, scriptId: event.target.value })}><option value="">{t("Choose a script…")}</option>{scripts.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <div className="fld"><span>{t("Profiles")} ({form.profileIds.length})</span>
          <input className="input" aria-label={t("Search profiles")} placeholder={t("Search profiles")} value={filter} onChange={(event) => setFilter(event.target.value)} />
          <div className="schedule-profiles">{shown.map((item) => <label key={item.id} className="script-credentials"><input type="checkbox" checked={form.profileIds.includes(item.id)} onChange={() => toggle(item.id)} />{item.name}</label>)}</div>
        </div>
        <div className="fld"><span>{t("Repeat")}</span>
          <div className="script-actions">
            <select className="select" aria-label={t("Repeat")} value={form.mode} onChange={(event) => setForm({ ...form, mode: event.target.value as ScheduleForm["mode"] })}><option value="every">{t("Every N hours")}</option><option value="daily">{t("Daily at a time")}</option></select>
            {form.mode === "every"
              ? <input className="input" type="number" min={0.5} step={0.5} aria-label={t("Hours")} value={form.hours} onChange={(event) => setForm({ ...form, hours: event.target.value })} />
              : <input className="input" type="time" aria-label={t("Time")} value={form.dailyAt} onChange={(event) => setForm({ ...form, dailyAt: event.target.value })} />}
          </div>
        </div>
        <label className="fld"><span>{t("Parallel browsers")}</span><input className="input" type="number" min={1} step={1} aria-label={t("Parallel browsers")} value={form.concurrency} onChange={(event) => setForm({ ...form, concurrency: event.target.value })} /></label>
        <label className="fld"><span>{t("JSON inputs")}</span><textarea className="input script-inputs" value={form.inputs} onChange={(event) => setForm({ ...form, inputs: event.target.value })} /></label>
        <label className="script-credentials"><input type="checkbox" checked={form.useCredentials} onChange={(event) => setForm({ ...form, useCredentials: event.target.checked })} />{t("Use saved profile login details")}</label>
        <label className="script-credentials"><input type="checkbox" checked={form.headless} onChange={(event) => setForm({ ...form, headless: event.target.checked })} />{t("Run hidden (headless)")}</label>
        <label className="script-credentials"><input type="checkbox" checked={form.enabled} onChange={(event) => setForm({ ...form, enabled: event.target.checked })} />{t("Schedule is on")}</label>
        <div className="script-actions">
          <button className="btn primary" type="submit" disabled={busy || !form.scriptId || form.profileIds.length === 0}>{busy ? t("Saving…") : t("Save schedule")}</button>
          <button className="btn" type="button" disabled={busy} onClick={() => setForm(null)}>{t("Cancel")}</button>
        </div>
      </form>
    </section>}
    <div className="scripts-list schedule-list" aria-label={t("Schedules")}>
      {state.jobs.length === 0 ? <p className="formnote">{t("No schedules yet.")}</p> : state.jobs.map((job) => {
        const toggled: ScheduleJobInput & { concurrency?: number } = { ...job, enabled: !job.enabled };
        return (
        <div className="script-row" key={job.id}>
          <b>{job.name || scriptName(job.scriptId)}</b>
          <span>{scriptName(job.scriptId)} · {t("{n} profiles", { n: String(job.profileIds.length) })}{job.concurrency && job.concurrency > 1 ? ` · ${t("{n} parallel", { n: String(job.concurrency) })}` : ""} · {cadence(job)}</span>
          <small>{job.enabled ? t("Next run: {time}", { time: new Date(job.nextRun).toLocaleString() }) : t("Off")}{job.lastRun ? ` · ${t("Last run: {status}", { status: statusText(job.lastRun.status) })} ${new Date(job.lastRun.at).toLocaleString()}` : ""}</small>
          <div className="script-actions">
            <button className="btn sm" type="button" disabled={busy} onClick={() => edit(job)}>{t("Edit")}</button>
            <button className="btn sm" type="button" disabled={busy} onClick={() => void run(() => saveSchedule(toggled, job.id))}>{job.enabled ? t("Turn off") : t("Turn on")}</button>
            <button className="btn sm danger" type="button" disabled={busy} onClick={async () => { if (await confirm({ title: t("Delete schedule"), message: t("Delete {name}?", { name: job.name || scriptName(job.scriptId) }), confirmLabel: t("Delete"), danger: true })) void run(() => deleteSchedule(job.id)); }}>{t("Delete")}</button>
          </div>
        </div>
        );
      })}
    </div>
    <section className="settings-card">
      <header><h2>{t("History")}</h2></header>
      <div className="card-body">
        {state.history.length === 0 ? <p className="formnote">{t("Nothing has run yet.")}</p> : state.history.map((entry) => {
          // Older entries do not record their script, and a deleted script cannot be fixed.
          const scriptId = scripts.some((item) => item.id === entry.scriptId) ? entry.scriptId : undefined;
          return <div key={`${entry.runId}-${entry.at}`} className={`script-profile ${entry.status}`}>
            <span>{new Date(entry.at).toLocaleString()} · {jobLabel(entry.jobId)}</span><span>{statusText(entry.status)}</span>
            {(entry.error || entry.profiles.some((item) => item.error)) && <small>{entry.error ? historyError(entry.error) : entry.profiles.filter((item) => item.error).map((item) => `${item.name}: ${item.error}`).join("; ")}</small>}
            {entry.profiles.some((item) => item.warning) && <small className="warning">{entry.profiles.filter((item) => item.warning).map((item) => `${item.name}: ${item.warning}`).join("; ")}</small>}
            {scriptId && entry.profiles.some((item) => item.status === "failed") && <FixWithAiButton onClick={() => void askFix(entry, scriptId)} />}
          </div>;
        })}
      </div>
    </section>
  </div>;
}

/** Picks the library script that runs each time this profile opens from the dashboard. */
export function RunOnOpenField({ profileId }: { profileId: string }) {
  const { t } = useTranslation();
  const [scripts, setScripts] = useState<ScriptSummary[]>([]);
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void Promise.all([fetchScripts(), fetchSchedules()]).then(([nextScripts, state]) => {
      if (!live) return;
      setScripts(nextScripts);
      setValue(state.onOpen[profileId] ?? "");
    }).catch(() => {});
    return () => { live = false; };
  }, [profileId]);
  if (!scriptsDesktopAvailable()) return null;
  const change = (scriptId: string) => {
    setError(null);
    void setOnOpenScript(profileId, scriptId || null).then(() => setValue(scriptId)).catch((nextError) => setError(errorText(nextError)));
  };
  return <label className="fld">
    <span>{t("Run a script on open")}</span>
    <select className="select" value={value} onChange={(event) => change(event.target.value)}>
      <option value="">{t("None")}</option>
      {scripts.map((script) => <option key={script.id} value={script.id}>{script.name}</option>)}
    </select>
    <small>{error ?? t("Runs after you open this profile from the dashboard. Saved as soon as you choose.")}</small>
  </label>;
}

export function ScriptRunPanel({ open, selectedProfiles, onClose, onAskAgent, initialRuns }: {
  open: boolean;
  selectedProfiles: UiProfile[];
  onClose: () => void;
  onAskAgent?: (prompt: string, send?: boolean) => void;
  initialRuns?: ScriptRun[];
}) {
  const { t } = useTranslation();
  const [scripts, setScripts] = useState<ScriptSummary[]>([]);
  const [scriptId, setScriptId] = useState("");
  const [inputs, setInputs] = useState("{}");
  const [useCredentials, setUseCredentials] = useState(false);
  const [headless, setHeadless] = useState(false);
  const [concurrency, setConcurrency] = useState("10");
  const [runs, setRuns] = useState<ScriptRun[]>(initialRuns ?? []);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(initialRuns?.[0]?.id ?? null);
  const [log, setLog] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const offset = useRef(0);
  const desktop = scriptsDesktopAvailable();
  const run = runs.find((item) => item.id === selectedRunId) ?? runs[0] ?? null;
  const activeRuns = runs.filter(isRunActive);
  const runActive = !!run && isRunActive(run);
  const failed = run?.profiles.find((profile) => profile.status === "failed");
  const [python, downloadPython] = usePythonRuntime(open && desktop && scripts.find((script) => script.id === scriptId)?.language === "python");

  useEffect(() => {
    if (!open || !desktop) return;
    setError(null);
    const requestedRunId = preferredRunId;
    preferredRunId = null;
    void Promise.all([fetchScripts(), fetchScriptRuns()]).then(([nextScripts, nextRuns]) => {
      setScripts(nextScripts);
      setRuns(nextRuns);
      if (requestedRunId && nextRuns.some((item) => item.id === requestedRunId)) {
        setSelectedRunId(requestedRunId);
      } else if (nextRuns.length > 0) {
        setSelectedRunId((current) => current && nextRuns.some((item) => item.id === current) ? current : nextRuns[0]!.id);
      }
    }).catch((nextError) => setError(errorText(nextError)));
  }, [open, desktop]);

  useEffect(() => {
    if (!open || !run) return;
    let active = true;
    let timer: number | undefined;
    offset.current = 0;
    setLog("");
    const currentRunId = run.id;
    const poll = async () => {
      try {
        const nextRuns = await fetchScriptRuns();
        const before = offset.current;
        const nextLog = await fetchScriptLog(currentRunId, before);
        if (!active) return;
        setRuns(nextRuns);
        if (nextLog.text) setLog((current) => current + nextLog.text);
        offset.current = nextLog.nextOffset;
        const anyRunning = nextRuns.some(isRunActive);
        if (anyRunning || nextLog.nextOffset !== before) timer = window.setTimeout(() => { void poll(); }, 1000);
      } catch (nextError) {
        if (!active) return;
        setError(errorText(nextError));
        timer = window.setTimeout(() => { void poll(); }, 1000);
      }
    };
    void poll();
    return () => { active = false; if (timer !== undefined) window.clearTimeout(timer); };
  }, [open, run?.id]);

  const start = async () => {
    let parsed: unknown;
    try { parsed = JSON.parse(inputs); }
    catch { setError(t("Inputs must be valid JSON.")); return; }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) { setError(t("Inputs must be a JSON object.")); return; }
    if (!scriptId || selectedProfiles.length === 0) return;
    const parallel = Number(concurrency);
    if (!Number.isSafeInteger(parallel) || parallel < 1) { setError(t("Parallel browsers must be a positive whole number.")); return; }
    setBusy(true);
    setError(null);
    try {
      offset.current = 0;
      setLog("");
      const started = await startScriptRun({ scriptId, profileIds: selectedProfiles.map((profile) => profile.id), inputs: parsed, useCredentials, ...(headless ? { headless } : {}), concurrency: parallel });
      setRuns((current) => [started, ...current.filter((item) => item.id !== started.id)]);
      setSelectedRunId(started.id);
    } catch (nextError) { setError(errorText(nextError)); }
    finally { setBusy(false); }
  };

  const stop = async (targetRunId?: string) => {
    setBusy(true);
    setError(null);
    try {
      const result = await stopScriptRunById(targetRunId);
      setRuns(result.runs);
    } catch (nextError) { setError(errorText(nextError)); }
    finally { setBusy(false); }
  };

  if (!open) return null;
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal script-run-modal" role="dialog" aria-modal="true" aria-labelledby="script-run-title" onClick={(event) => event.stopPropagation()}>
        <div className="modal-head" id="script-run-title">{t("Run script")}<button type="button" className="modal-close" aria-label={t("Close")} onClick={onClose}><Glyph name="close" /></button></div>
        <div className="modal-body">
          {!desktop ? <div className="modal-err">{t("Scripts require the desktop app.")}</div> : <>
            <p className="formnote">{t("Scripts run locally with your computer permissions.")}</p>
            {error && <div className="modal-err" role="alert">{error}</div>}
            <PythonRuntimeNote status={python} onDownload={downloadPython} />
            <label className="fld"><span>{t("Script")}</span><select className="select" value={scriptId} onChange={(event) => setScriptId(event.target.value)} disabled={busy}><option value="">{t("Choose a script…")}</option>{scripts.map((script) => <option key={script.id} value={script.id}>{script.name}</option>)}</select></label>
            <label className="fld"><span>{t("JSON inputs")}</span><textarea className="input script-inputs" value={inputs} onChange={(event) => setInputs(event.target.value)} disabled={busy} /></label>
            <label className="script-credentials"><input type="checkbox" checked={useCredentials} onChange={(event) => setUseCredentials(event.target.checked)} disabled={busy} />{t("Use saved profile login details")}</label>
            <label className="script-credentials"><input type="checkbox" checked={headless} onChange={(event) => setHeadless(event.target.checked)} disabled={busy} />{t("Run hidden (headless)")}</label>
            <label className="fld"><span>{t("Parallel browsers")}</span><input className="input" type="number" min={1} step={1} value={concurrency} onChange={(event) => setConcurrency(event.target.value)} disabled={busy} /></label>
            <p className="formnote">{t("{n} selected profiles. Run up to this many at a time; the rest wait for a free slot. Browser startup may be staggered. Parallel runs share the log below.", { n: String(selectedProfiles.length) })}</p>
            {runs.length > 1 && (
              <div className="script-actions" role="tablist" aria-label={t("Script runs")}>
                {runs.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={run?.id === item.id}
                    className={`btn sm${run?.id === item.id ? " primary" : ""}`}
                    onClick={() => setSelectedRunId(item.id)}
                  >
                    {item.scriptName} · {runProgressSummary(item)} · {item.status}
                  </button>
                ))}
              </div>
            )}
            {run && <div className="script-progress"><b>{run.scriptName} · {run.status}</b>{run.profiles.map((profile) => <div key={profile.id} className={`script-profile ${profile.status}`}><span>{profile.name}</span><span>{profile.status}</span>{profile.error && <small>{profile.error}</small>}{profile.warning && <small className="warning">{profile.warning}</small>}</div>)}
              {failed && onAskAgent && <FixWithAiButton onClick={() => { onAskAgent(fixScriptPrompt({ id: run.scriptId, name: run.scriptName }, run, failed, log), false); onClose(); }} />}</div>}
            {run && <pre className="script-log" aria-label={t("Script log")}>{log || t("Waiting for log output…")}</pre>}
          </>}
        </div>
        <div className="modal-foot">
          <button className="btn ghost" type="button" onClick={onClose}>{t("Close")}</button>
          {desktop && <button className="btn primary" type="button" disabled={busy || !scriptId || selectedProfiles.length === 0} onClick={() => void start()}>{busy ? t("Starting…") : t("Run script")}</button>}
          {desktop && runActive && run && <button className="btn solid-danger" type="button" disabled={busy || run.status === "stopping"} onClick={() => void stop(run.id)}>{run.status === "stopping" ? t("Stopping…") : busy ? t("Stopping…") : t("Stop")}</button>}
          {desktop && activeRuns.length > 1 && <button className="btn danger" type="button" disabled={busy} onClick={() => void stop()}>{t("Stop all")}</button>}
        </div>
      </div>
    </div>
  );
}
