import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Plus } from "@phosphor-icons/react";
import { useBackLayer } from "../../hooks/useBackNavigation";
import type { MessageKey } from "../../i18n";

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string;

/** Adds one person by hand: a single button until it is needed, then a two-line form. */
export function AddPersonPopover({
  tr,
  primary,
  onAdd,
}: {
  tr: Translate;
  /** False while another action on the page is the main one. */
  primary: boolean;
  /** Returns false when the login was refused; the form then keeps what was typed. */
  onAdd: (login: string, note: string) => boolean;
}) {
  const [open, setOpen] = useState(false);
  const [login, setLogin] = useState("");
  const [note, setNote] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const loginRef = useRef<HTMLInputElement>(null);
  const popoverId = useId();

  useEffect(() => {
    if (!open) return;
    loginRef.current?.focus();
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  const close = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };

  // The system Back gesture closes the form before it leaves the page.
  useBackLayer(open, close);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!login.trim() || !onAdd(login, note)) return;
    setLogin("");
    setNote("");
    close();
  };

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        ref={triggerRef}
        type="button"
        className={`${primary ? "btn-primary" : "btn-secondary"} people-tool`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        aria-label={tr("people.addButton")}
        onClick={() => setOpen((value) => !value)}
        data-testid="people-add"
      >
        <Plus size={13} weight="bold" />
        <span className="hidden sm:inline">{tr("people.addButton")}</span>
      </button>
      {open && (
        <div
          id={popoverId}
          role="dialog"
          aria-label={tr("people.addLoginAria")}
          className="absolute right-0 top-[calc(100%+6px)] z-30 w-[320px] max-w-[calc(100vw-32px)] rounded-[var(--radius-md)] p-3"
          style={{ background: "var(--surface-elevated)", boxShadow: "var(--shadow-toast)" }}
          onKeyDown={(event) => {
            // Keep the app's global shortcuts out of the form.
            if (event.key !== "Tab") event.stopPropagation();
            if (event.key !== "Escape") return;
            event.preventDefault();
            close();
          }}
          data-testid="people-add-popover"
        >
          <form onSubmit={handleSubmit} className="flex flex-col gap-2">
            <input
              ref={loginRef}
              type="text"
              value={login}
              onChange={(event) => setLogin(event.target.value)}
              placeholder={tr("people.addLoginPlaceholder")}
              aria-label={tr("people.addLoginAria")}
              autoComplete="off"
              spellCheck={false}
              className="field-input h-8 font-mono-code placeholder:font-sans"
            />
            <input
              type="text"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder={tr("people.addNotePlaceholder")}
              aria-label={tr("people.addNoteAria")}
              className="field-input h-8"
            />
            <button type="submit" className="btn-primary mt-1 h-8" disabled={!login.trim()}>
              {tr("people.addButton")}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
