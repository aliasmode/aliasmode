import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "./i18n.tsx";

export interface ConfirmOptions {
  /** Dialog heading, already translated. Defaults to "Please confirm". */
  title?: string;
  /** The question and its consequence, already translated. Line breaks are kept. */
  message: ReactNode;
  /** Label of the confirming button, already translated. Defaults to "Confirm". */
  confirmLabel?: string;
  /** Paint the confirming button as destructive. */
  danger?: boolean;
}

export type Confirm = (options: ConfirmOptions) => Promise<boolean>;

// Outside the provider (a component rendered alone in a test) the browser's own
// dialog still answers, so a destructive action is never left without a question.
const ConfirmContext = createContext<Confirm>(async (options) =>
  typeof window !== "undefined" && window.confirm(typeof options.message === "string" ? options.message : options.title ?? ""));

/** Ask a yes/no question in an app dialog. Resolves true only when the user confirms. */
export function useConfirm(): Confirm {
  return useContext(ConfirmContext);
}

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<ConfirmOptions | null>(null);
  const resolver = useRef<((answer: boolean) => void) | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);

  const answer = useCallback((value: boolean) => {
    resolver.current?.(value);
    resolver.current = null;
    setOpen(null);
    returnFocus.current?.focus?.();
    returnFocus.current = null;
  }, []);

  const confirm = useCallback<Confirm>((options) => new Promise<boolean>((resolve) => {
    // A second question while one is open answers the first with "no".
    resolver.current?.(false);
    resolver.current = resolve;
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setOpen(options);
  }), []);

  // Escape answers "no". Capture on window so the dialog underneath does not close too.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      answer(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, answer]);

  return <ConfirmContext.Provider value={confirm}>
    {children}
    {open && <div className="modal-backdrop confirm-backdrop" onClick={() => answer(false)}>
      <div className="modal mode-confirm confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-message" onClick={(event) => event.stopPropagation()}>
        <div className="modal-head" id="confirm-title">{open.title ?? t("Please confirm")}</div>
        <div className="modal-body"><div className="confirm-message" id="confirm-message">{open.message}</div></div>
        <div className="modal-foot">
          <button className="btn ghost" type="button" onClick={() => answer(false)}>{t("Cancel")}</button>
          <button className={`btn ${open.danger ? "solid-danger" : "primary"}`} type="button" autoFocus onClick={() => answer(true)}>{open.confirmLabel ?? t("Confirm")}</button>
        </div>
      </div>
    </div>}
  </ConfirmContext.Provider>;
}
