import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "./i18n.tsx";
import { readPref, writePref } from "./shell-prefs.ts";

/* The invitation to the Telegram group of the app language. Everyone sees it. "Join" ends it for good;
   a dismissal brings it back later, up to TELEGRAM_PROMPT_SHOWS times in all. */
export const TELEGRAM_PROMPT_KEY = "aliasmode.community.telegram";

/** The group for the app language. Each group keeps its own answer, so a user who
    joined the English group is still invited to the group in their language. */
export function telegramGroup(language: string): { href: string; key: string } {
  if (language.startsWith("zh")) return { href: "https://t.me/aliasmodeZH", key: `${TELEGRAM_PROMPT_KEY}.zh` };
  if (language.startsWith("ru")) return { href: "https://t.me/aliasmodeRU", key: `${TELEGRAM_PROMPT_KEY}.ru` };
  return { href: "https://t.me/aliasmode", key: TELEGRAM_PROMPT_KEY };
}

export const TELEGRAM_PROMPT_SHOWS = 3;
export const TELEGRAM_PROMPT_GAP_MS = 3 * 86_400_000;
/** The pop-up waits until the first screen is there. */
const TELEGRAM_PROMPT_DELAY_MS = 1500;

export interface TelegramPromptState { joined: boolean; dismissals: number; nextAt: number }
const EMPTY: TelegramPromptState = { joined: false, dismissals: 0, nextAt: 0 };

export function telegramPromptDue(state: TelegramPromptState, now: number): boolean {
  return !state.joined && state.dismissals < TELEGRAM_PROMPT_SHOWS && now >= state.nextAt;
}

export function dismissTelegramPrompt(state: TelegramPromptState, now: number): TelegramPromptState {
  return { ...state, dismissals: state.dismissals + 1, nextAt: now + TELEGRAM_PROMPT_GAP_MS };
}

export function joinTelegramPrompt(state: TelegramPromptState): TelegramPromptState {
  return { ...state, joined: true };
}

export function parseTelegramPromptState(raw: string | null): TelegramPromptState {
  try {
    const saved: unknown = JSON.parse(raw ?? "null");
    if (!saved || typeof saved !== "object") return EMPTY;
    const { joined, dismissals, nextAt } = saved as Record<string, unknown>;
    const count = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : 0;
    return { joined: joined === true, dismissals: count(dismissals), nextAt: count(nextAt) };
  } catch { return EMPTY; }
}

const loadState = (key: string) => parseTelegramPromptState(readPref(key));
const saveState = (key: string, state: TelegramPromptState) => writePref(key, JSON.stringify(state));

/** Shows the invitation once the app is ready, unless another dialog is open at that moment. */
export function useTelegramPrompt(ready: boolean, key: string) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    setVisible(false);
    if (!ready) return;
    const state = loadState(key);
    // Written again on each start, so the answer does not run out with the cookie.
    if (state !== EMPTY) saveState(key, state);
    if (!telegramPromptDue(state, Date.now())) return;
    const timer = window.setTimeout(() => {
      if (!document.querySelector(".modal-backdrop")) setVisible(true);
    }, TELEGRAM_PROMPT_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [ready, key]);
  const dismiss = useCallback(() => { saveState(key, dismissTelegramPrompt(loadState(key), Date.now())); setVisible(false); }, [key]);
  const join = useCallback(() => { saveState(key, joinTelegramPrompt(loadState(key))); setVisible(false); }, [key]);
  return { visible, dismiss, join };
}

const POINTS = [
  "Get answers from the team and other users",
  "See new versions and fixes first",
  "Tell us what to build next",
] as const;

export function TelegramPrompt({ href, markPath, onJoin, onDismiss }: {
  /** The group link; the desktop shell opens it from its allowlist. */
  href: string;
  /** The Telegram mark, as an SVG path. */
  markPath: string;
  onJoin: () => void;
  onDismiss: () => void;
}) {
  const { t } = useTranslation();
  return <div className="modal-backdrop tg-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onDismiss(); }}
    onKeyDown={(event) => { if (event.key === "Escape") onDismiss(); }}>
    <div className="tg-card" role="dialog" aria-modal="true" aria-labelledby="tg-title" aria-describedby="tg-text">
      <div className="tg-hero" aria-hidden="true">
        <span className="tg-bubble one"><i /><i /></span>
        <span className="tg-bubble two"><i /><i /></span>
        <span className="tg-bubble three"><i /></span>
        <span className="tg-mark"><svg viewBox="0 0 24 24"><path d={markPath} /></svg></span>
      </div>
      <button type="button" className="tg-close" aria-label={t("Not now")} onClick={onDismiss}>
        <svg className="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12" /></svg>
      </button>
      <div className="tg-body">
        <h2 id="tg-title">{t("Join the AliasMode group on Telegram")}</h2>
        <p id="tg-text">{t("Talk to the team and to other AliasMode users.")}</p>
        <ul className="tg-points">
          {POINTS.map((point) => <li key={point}>
            <svg className="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>{t(point)}
          </li>)}
        </ul>
        <a className="tg-join" href={href} target="_blank" rel="noreferrer" autoFocus onClick={onJoin}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d={markPath} /></svg>{t("Join on Telegram")}
        </a>
        <button type="button" className="tg-later" onClick={onDismiss}>{t("Not now")}</button>
      </div>
    </div>
  </div>;
}
