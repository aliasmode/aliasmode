import { useContext, useEffect, useState } from "react";
import { useTranslation } from "./i18n.tsx";
import { CartIcon, ProxyStoreContext, proxyOfferUrl } from "./proxy-offer.tsx";

/** What the reminder needs to know about a profile in the list. */
export interface NoProxyCandidate { proxy: string | null; proxyError?: string; proxyUnknown?: boolean }

/** A quarantined proxy has its own error, and a Cloud profile that was not read yet may have one. */
export const opensWithoutProxy = (profile: NoProxyCandidate): boolean =>
  !profile.proxy?.trim() && !profile.proxyError && !profile.proxyUnknown;

/** Shown before profiles without a proxy open. Escape or a click outside opens nothing. */
export function NoProxyReminder({ names, onContinue, onAdd, onClose }: {
  /** The names of the profiles without a proxy. */
  names: string[];
  /** Open the profiles as they are. `never` is the answer to "Don't show again". */
  onContinue: (never: boolean) => void;
  /** Absent when the user may not edit the profile. */
  onAdd?: (never: boolean) => void;
  onClose: (never: boolean) => void;
}) {
  const { t, language } = useTranslation();
  const openStore = useContext(ProxyStoreContext);
  const [never, setNever] = useState(false);
  // Capture on window, so a dialog or menu underneath does not take the key too.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      onClose(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  const buy = <><CartIcon className="sm" />{t("Buy proxy")}</>;
  return <div className="modal-backdrop confirm-backdrop" onClick={() => onClose(false)}>
    <div className="modal mode-confirm no-proxy-reminder" role="alertdialog" aria-modal="true" aria-labelledby="no-proxy-title" aria-describedby="no-proxy-text" onClick={(event) => event.stopPropagation()}>
      <div className="modal-head" id="no-proxy-title">
        {names.length === 1 ? t("{name} has no proxy", { name: names[0]! }) : t("{count} profiles have no proxy", { count: names.length })}
      </div>
      <div className="modal-body">
        <p id="no-proxy-text">{names.length === 1
          ? t("This profile uses your own network, so websites see your real IP. With its own proxy it gets a separate IP, and your accounts are harder to link.")
          : t("These profiles use your own network, so websites see your real IP. With its own proxy each profile gets a separate IP, and your accounts are harder to link.")}</p>
        <label className="extchk">
          <input type="checkbox" checked={never} onChange={(event) => setNever(event.target.checked)} />
          <span>{t("Don't show again")}</span>
        </label>
      </div>
      <div className="modal-foot">
        <button type="button" className="btn ghost" onClick={() => onContinue(never)}>{t("Continue without proxy")}</button>
        {onAdd && <button type="button" className="btn" onClick={() => onAdd(never)}>{t("Add proxy")}</button>}
        {openStore
          ? <button type="button" className="btn primary" autoFocus onClick={() => { onClose(never); openStore(names.length, "open-no-proxy"); }}>{buy}</button>
          : <a className="btn primary" autoFocus href={proxyOfferUrl("open-no-proxy", language, names.length)} target="_blank" rel="noreferrer" onClick={() => onClose(never)}>{buy}</a>}
      </div>
    </div>
  </div>;
}
