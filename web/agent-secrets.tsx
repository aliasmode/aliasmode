import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "./i18n.tsx";
import { useConfirm } from "./confirm.tsx";
import { Glyph } from "./agent.tsx";
import { parseProxyList, proxyTypeLabel } from "./proxy-input.ts";
import {
  deleteAgentSecret,
  saveAgentSecret,
  saveAgentSecrets,
  type AgentSecretKind,
  type AgentSecretRequest,
  type AgentSecretSaveInput,
  type AgentSecretSummary,
} from "./api.ts";

/** The list gets a search field from this many secrets. */
const SECRET_SEARCH_MIN = 8;
const KINDS = ["credential", "proxy", "secret"] as const;
export const SECRET_ICON = { credential: "user", proxy: "globe", secret: "key" } as const;

const reason = (failure: unknown) => failure instanceof Error ? failure.message : String(failure);

/** Secrets whose name, site, user or proxy contains the text. */
export function filterSecrets(secrets: AgentSecretSummary[], query: string): AgentSecretSummary[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return secrets;
  return secrets.filter((item) => [item.label, item.usernamePreview, item.proxyHostPort, ...item.allowedDomains]
    .some((value) => value?.toLowerCase().includes(needle)));
}

export function SecretMeta({ item }: { item: AgentSecretSummary }) {
  const { t } = useTranslation();
  const parts = [
    item.usernamePreview,
    item.proxyHostPort && item.proxyHostPort !== item.label ? item.proxyHostPort : undefined,
    item.proxyType && proxyTypeLabel(item.proxyType),
    item.kind !== "proxy" && (item.allowedDomains.join(", ") || t("Any site")),
    item.hasTotp && "2FA",
    item.fromPool && t("From your Proxies page"),
  ].filter(Boolean);
  return <span className="agent-secret-meta">{parts.join(" · ")}</span>;
}

function PasswordInput({ value, onChange, placeholder, autoFocus }: { value: string; onChange: (value: string) => void; placeholder?: string; autoFocus?: boolean }) {
  const { t } = useTranslation();
  const [shown, setShown] = useState(false);
  return <span className="agent-secret-pass">
    <input className="input" type={shown ? "text" : "password"} autoComplete="new-password" spellCheck={false} value={value} placeholder={placeholder}
      autoFocus={autoFocus} onChange={(event) => onChange(event.target.value)} />
    <button type="button" className="agent-iconbtn" aria-pressed={shown} title={shown ? t("Hide") : t("Show")} aria-label={shown ? t("Hide") : t("Show")}
      onClick={() => setShown((value) => !value)}><Glyph name="eye" className="sm" /></button>
  </span>;
}

/** One form for all kinds: the Secrets window adds and edits with it, and the chat shows it when the agent asks. */
export function SecretForm({ editing, request, submitLabel, onSaved, onSubmit, onCancel, cancelLabel, extra }: {
  editing?: AgentSecretSummary;
  request?: AgentSecretRequest;
  submitLabel?: string;
  onSaved?: (saved: AgentSecretSummary[]) => void;
  /** Takes the entry instead of saving it here; used to answer the agent. */
  onSubmit?: (input: AgentSecretSaveInput) => Promise<void>;
  onCancel: () => void;
  cancelLabel?: string;
  extra?: ReactNode;
}) {
  const { t } = useTranslation();
  const [kind, setKind] = useState<AgentSecretKind>(editing?.kind ?? request?.kind ?? "credential");
  const [label, setLabel] = useState(editing?.label ?? request?.label ?? "");
  const [website, setWebsite] = useState(editing?.allowedDomains.join(", ") ?? request?.website ?? "");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [totpSecret, setTotpSecret] = useState("");
  const [email, setEmail] = useState("");
  const [emailPassword, setEmailPassword] = useState("");
  const [more, setMore] = useState(!!editing?.fields.some((field) => field === "emailPassword" || (field === "email" && editing.fields.includes("username"))));
  const [proxyText, setProxyText] = useState("");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const proxies = parseProxyList(proxyText, "http", { deduplicate: true });
  const single = !!editing || !!request;
  const saved = (field: string) => editing?.fields.includes(field) ? t("Saved. Leave blank to keep it.") : undefined;
  // An email address in the first field is the email when the form has no other one.
  const isEmail = username.includes("@") && !email.trim() && !editing?.fields.includes("email");

  const build = (): AgentSecretSaveInput[] => {
    const base = { ...(editing ? { id: editing.id } : {}), kind };
    if (kind === "proxy") {
      if (editing && !proxyText.trim()) return [{ ...base, label: label.trim() }];
      return proxies.valid.map(({ proxy }, index) => {
        const name = label.trim() && proxies.valid.length > 1 ? `${label.trim()} ${index + 1}` : label.trim();
        return { ...base, label: name || `${proxy.host}:${proxy.port}`, proxy: { type: proxy.type, host: proxy.host, port: proxy.port, user: proxy.user, pass: proxy.pass } };
      });
    }
    if (kind === "secret") return [{ ...base, label: label.trim(), allowedDomains: website, ...(value ? { value } : {}) }];
    const user = username.trim();
    const site = website.trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
    return [{
      ...base,
      label: label.trim() || [site, user || email.trim()].filter(Boolean).join(" · "),
      allowedDomains: website,
      ...(user ? isEmail ? { email: user } : { username: user } : {}),
      ...(email.trim() ? { email: email.trim() } : {}),
      ...(password ? { password } : {}),
      ...(emailPassword ? { emailPassword } : {}),
      ...(totpSecret.trim() ? { totpSecret: totpSecret.trim() } : {}),
    }];
  };
  const ready = kind === "proxy"
    ? proxies.errors.length === 0 && (proxies.valid.length > 0 || (!!editing && !!label.trim())) && (!single || proxies.valid.length <= 1)
    : kind === "secret" ? !!label.trim() && !!(value || editing)
      : !!editing || !!(username.trim() || email.trim() || password || totpSecret.trim());

  const submit = async () => {
    setBusy(true); setError(null);
    try {
      const inputs = build();
      if (onSubmit) await onSubmit(inputs[0]!);
      else onSaved?.(editing ? [await saveAgentSecret(inputs[0]!)] : await saveAgentSecrets(inputs));
    } catch (failure) {
      setError(reason(failure));
      setBusy(false);
    }
  };

  const kindLabel = { credential: t("Login"), proxy: t("Proxy"), secret: t("Other secret") };
  const nameField = (optional: boolean) => <label className="fld">
    <span>{optional ? t("Name (optional)") : t("Name")}</span>
    <input className="input" value={label} autoComplete="off" onChange={(event) => setLabel(event.target.value)}
      placeholder={kind === "credential" ? t("e.g. X main account") : kind === "proxy" ? t("e.g. US Residential 1") : t("e.g. API token")} />
  </label>;
  const websiteField = <label className="fld">
    <span>{t("Website")}</span>
    <input className="input" value={website} autoComplete="off" spellCheck={false} placeholder="x.com" autoFocus={kind === "credential" && !website}
      onChange={(event) => setWebsite(event.target.value)} />
    <small>{website.trim() ? t("The agent can type this only on this site.") : t("With a website, the agent can type this only there.")}</small>
  </label>;

  return <form className="agent-secret-form" onSubmit={(event) => { event.preventDefault(); if (ready && !busy) void submit(); }}>
    {!single && <div className="segmented agent-secrets-tabs" role="tablist" aria-label={t("Type")}>
      {KINDS.map((tab) => <button key={tab} type="button" role="tab" aria-selected={kind === tab} className={kind === tab ? "active" : undefined}
        onClick={() => { setKind(tab); setError(null); }}>{kindLabel[tab]}</button>)}
    </div>}

    {kind === "credential" && <>
      {websiteField}
      <div className="fld-row">
        <label className="fld grow">
          <span>{t("Username or email")}</span>
          <input className="input" autoComplete="off" spellCheck={false} value={username} placeholder={editing?.usernamePreview} autoFocus={!!website}
            onChange={(event) => setUsername(event.target.value)} />
        </label>
        <label className="fld grow">
          <span>{t("Password")}</span>
          <PasswordInput value={password} onChange={setPassword} placeholder={saved("password")} />
        </label>
      </div>
      <label className="fld">
        <span>{t("2FA key (optional)")}</span>
        <PasswordInput value={totpSecret} onChange={setTotpSecret} placeholder={saved("totp") ?? "JBSW Y3DP EHPK 3PXP"} />
        <small>{t("The agent makes the 6-digit codes from it.")}</small>
      </label>
      {more ? <div className="fld-row">
        <label className="fld grow">
          <span>{t("Email")}</span>
          <input className="input" autoComplete="off" spellCheck={false} value={email} placeholder={saved("email")} onChange={(event) => setEmail(event.target.value)} />
        </label>
        <label className="fld grow">
          <span>{t("Email password")}</span>
          <PasswordInput value={emailPassword} onChange={setEmailPassword} placeholder={saved("emailPassword")} />
        </label>
      </div> : <button type="button" className="agent-link agent-secret-more" onClick={() => setMore(true)}>{t("Add email login")}</button>}
      {nameField(true)}
    </>}

    {kind === "proxy" && <>
      <label className="fld">
        <span>{single ? t("Proxy") : t("Proxies, one per line")}</span>
        <textarea className="input agent-secret-proxies" rows={single ? 1 : 5} spellCheck={false} autoFocus value={proxyText}
          placeholder={editing ? t("Saved. Leave blank to keep it.") : single ? "socks5://user:pass@host:port" : "socks5://user:pass@host:port\nhost:port:user:pass"}
          onChange={(event) => setProxyText(event.target.value)} />
        {proxies.valid.length > 0 && <small className="count-ok">{proxies.valid.length === 1 ? t("1 proxy ready") : t("{count} proxies ready", { count: proxies.valid.length })}</small>}
        {proxies.errors.slice(0, 3).map((item) => <small key={item.line} className="agent-secrets-parse-err">{t("Line {line}: {error}", { line: item.line, error: item.error })}</small>)}
        {single && proxies.valid.length > 1 && <small className="agent-secrets-parse-err">{t("Enter one proxy here.")}</small>}
      </label>
      {nameField(true)}
    </>}

    {kind === "secret" && <>
      {nameField(false)}
      <label className="fld">
        <span>{t("Value")}</span>
        <PasswordInput value={value} onChange={setValue} placeholder={saved("value")} autoFocus={!!label} />
      </label>
      {websiteField}
    </>}

    {error && <div className="agent-error" role="alert">{error}</div>}
    <div className="agent-secret-form-actions">
      {extra}
      <span className="spacer" />
      <button type="button" className="btn ghost sm" disabled={busy} onClick={onCancel}>{cancelLabel ?? t("Cancel")}</button>
      <button type="submit" className="btn primary sm" disabled={!ready || busy}>{busy ? t("Saving…") : submitLabel ?? t("Save")}</button>
    </div>
  </form>;
}

export function AgentSecretsModal({ secrets, onReload, onUse, onClose }: {
  secrets: AgentSecretSummary[];
  onReload: () => Promise<unknown>;
  onUse: (items: AgentSecretSummary[]) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const [form, setForm] = useState<{ editing?: AgentSecretSummary } | null>(null);
  const [filter, setFilter] = useState<AgentSecretKind | "all">("all");
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  // Focus stays inside, so Escape works on the list too.
  useEffect(() => { if (!form) bodyRef.current?.focus(); }, [form]);

  const shown = filterSecrets(secrets, query).filter((item) => filter === "all" || item.kind === filter);
  const remove = async (item: AgentSecretSummary) => {
    if (!await confirm({ title: t("Delete secret"), message: t("Delete {label}? The agent can no longer use it.", { label: item.label }), confirmLabel: t("Delete"), danger: true })) return;
    setError(null);
    try { await deleteAgentSecret(item.id); await onReload(); } catch (failure) { setError(reason(failure)); }
  };
  const filters = { all: t("All"), credential: t("Logins"), proxy: t("Proxies"), secret: t("Other") };

  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !form) onClose(); }}
    onKeyDown={(event) => { if (event.key === "Escape") { if (form) setForm(null); else onClose(); } }}>
    <div className="agent-secrets-modal" role="dialog" aria-modal="true" aria-label={t("Agent secrets")}>
      <header className="agent-secrets-head">
        {form && <button type="button" className="agent-iconbtn" title={t("Back")} aria-label={t("Back")} onClick={() => setForm(null)}><Glyph name="chevronLeft" /></button>}
        <div className="agent-secrets-title">
          <h3>{!form ? t("Agent secrets") : form.editing ? t("Edit {label}", { label: form.editing.label }) : t("Add a secret")}</h3>
        </div>
        {!form && <button type="button" className="btn primary sm" onClick={() => setForm({})}><Glyph name="plus" className="sm" />{t("Add")}</button>}
        <button type="button" className="agent-iconbtn" title={t("Close")} aria-label={t("Close")} onClick={onClose}><Glyph name="close" /></button>
      </header>
      <div className="agent-secrets-body" ref={bodyRef} tabIndex={-1}>
        {error && <div className="agent-error" role="alert">{error}</div>}
        {form ? <SecretForm editing={form.editing} onCancel={() => setForm(null)}
          onSaved={() => { setForm(null); setQuery(""); setFilter("all"); void onReload(); }} />
          : !secrets.length ? <div className="agent-secrets-empty">
            <span className="agent-secrets-empty-mark"><Glyph name="lock" /></span>
            <strong>{t("Give the agent access without showing it your passwords")}</strong>
            <p>{t("Save a login, a proxy or an API key. The agent uses it by name.")}</p>
            <button type="button" className="btn primary" onClick={() => setForm({})}>{t("Add your first secret")}</button>
          </div> : <>
            <div className="agent-secrets-tools">
              <div className="segmented" role="group" aria-label={t("Type")}>
                {(["all", ...KINDS] as const).map((item) => <button key={item} type="button" aria-pressed={filter === item} className={filter === item ? "active" : undefined}
                  onClick={() => setFilter(item)}>{filters[item]}</button>)}
              </div>
              {secrets.length >= SECRET_SEARCH_MIN && <label className="agent-chat-search">
                <Glyph name="search" className="sm" />
                <input type="search" value={query} placeholder={t("Search")} aria-label={t("Search")} onChange={(event) => setQuery(event.target.value)} />
              </label>}
            </div>
            {!shown.length ? <p className="agent-chats-empty">{t("Nothing here.")}</p> : <ul className="agent-secrets-list">
              {shown.map((item) => <li key={item.id}>
                <span className="agent-secret-icon"><Glyph name={SECRET_ICON[item.kind]} /></span>
                <div className="agent-secret-info"><strong title={item.label}>{item.label}</strong><SecretMeta item={item} /></div>
                <button type="button" className="btn sm" onClick={() => onUse([item])}>{t("Use in chat")}</button>
                {!item.fromPool && <>
                  <button type="button" className="agent-iconbtn" title={t("Edit")} aria-label={t("Edit {label}", { label: item.label })}
                    onClick={() => setForm({ editing: item })}><Glyph name="compose" className="sm" /></button>
                  <button type="button" className="agent-iconbtn agent-secret-del" title={t("Delete")} aria-label={t("Delete {label}", { label: item.label })}
                    onClick={() => void remove(item)}><Glyph name="trash" className="sm" /></button>
                </>}
              </li>)}
            </ul>}
          </>}
      </div>
      <footer className="agent-secrets-foot"><Glyph name="shield" className="sm" />{t("Saved on this computer only. The AI model never gets passwords, 2FA keys or proxy logins.")}</footer>
    </div>
  </div>;
}

/** The agent asks for a secret: a form in the chat. The value goes to the vault, not into the chat. */
export function SecretRequestCard({ request, secrets, onAnswer }: {
  request: AgentSecretRequest;
  secrets: AgentSecretSummary[];
  onAnswer: (answer: { secret?: AgentSecretSaveInput; secretId?: string }) => Promise<void>;
}) {
  const { t } = useTranslation();
  const listId = useId();
  const [error, setError] = useState<string | null>(null);
  const usable = secrets.filter((item) => item.kind === request.kind);
  const answer = (value: { secretId?: string }) => { setError(null); onAnswer(value).catch((failure) => setError(reason(failure))); };
  return <div className="agent-notice agent-request" role="group" aria-label={request.label}>
    <span className="agent-notice-icon"><Glyph name="lock" /></span>
    <div className="agent-notice-body">
      <strong>{t("The agent needs: {label}", { label: request.label })}</strong>
      {request.reason && <p>{request.reason}</p>}
      {error && <div className="agent-error" role="alert">{error}</div>}
      <SecretForm request={request} submitLabel={t("Save and continue")} cancelLabel={t("Skip")}
        onSubmit={(secret) => onAnswer({ secret })} onCancel={() => answer({})}
        extra={usable.length > 0 && <select id={listId} className="select sm" aria-label={t("Use a saved one")} value=""
          onChange={(event) => { if (event.target.value) answer({ secretId: event.target.value }); }}>
          <option value="">{t("Use a saved one")}</option>
          {usable.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>} />
      <p className="agent-request-note">{t("Saved on this computer only. The AI model never gets passwords, 2FA keys or proxy logins.")}</p>
    </div>
  </div>;
}
