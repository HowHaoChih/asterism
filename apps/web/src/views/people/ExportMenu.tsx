import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import {
  CaretDown,
  Check,
  Copy,
  DownloadSimple,
  FileCode,
  Rss,
  WarningCircle,
  type Icon,
} from "@phosphor-icons/react";
import type { AsterismState, Tastemaker } from "@asterism/core";
import type { MessageKey } from "../../i18n";
import { downloadTextFile } from "../../lib/download";
import { exportShareableStarterPack, exportTastemakersOpml } from "../../store/digestExport";

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string;
type ExportAction = "opml" | "pack" | "copy";

const FEEDBACK_MS = 3200;

const ITEMS: Array<{ id: ExportAction; icon: Icon; label: MessageKey; hint: MessageKey }> = [
  { id: "opml", icon: Rss, label: "people.export.opml", hint: "people.export.opmlHint" },
  { id: "pack", icon: FileCode, label: "people.export.pack", hint: "people.export.packHint" },
  { id: "copy", icon: Copy, label: "people.export.copyPack", hint: "people.export.copyPackHint" },
];

const DONE_KEY: Record<ExportAction, MessageKey> = {
  opml: "people.export.opmlDone",
  pack: "people.export.packDone",
  copy: "people.export.copyDone",
};

/** Exports the followed people as an RSS subscription list or a shareable Starter Pack. */
export function ExportMenu({ tr, tastemakers }: { tr: Translate; tastemakers: Tastemaker[] }) {
  const [open, setOpen] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const empty = tastemakers.length === 0;

  useEffect(() => {
    if (!open) return;
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  useEffect(() => {
    if (!feedback) return;
    const timer = setTimeout(() => setFeedback(null), FEEDBACK_MS);
    return () => clearTimeout(timer);
  }, [feedback]);

  const run = async (action: ExportAction) => {
    setOpen(false);
    triggerRef.current?.focus();
    const day = new Date().toISOString().slice(0, 10);
    try {
      if (action === "opml") {
        downloadTextFile({
          filename: `asterism-tastemakers-${day}.opml`,
          content: exportTastemakersOpml(tastemakers, { title: tr("people.export.docTitle") }),
          mimeType: "text/x-opml;charset=utf-8",
        });
      } else {
        // Only the people are handed over, so nothing else in the settings can reach the file.
        const json = exportShareableStarterPack(
          { config: { tastemakers } as AsterismState["config"] },
          {
            id: `asterism-pack-${day}`,
            title: tr("people.export.docTitle"),
            description: tr("people.export.packDescription"),
          },
        );
        if (action === "copy") await navigator.clipboard.writeText(json);
        else {
          downloadTextFile({
            filename: `asterism-starter-pack-${day}.json`,
            content: json,
            mimeType: "application/json;charset=utf-8",
          });
        }
      }
      setFeedback({ ok: true, text: tr(DONE_KEY[action]) });
    } catch {
      setFeedback({ ok: false, text: tr("people.export.failed") });
    }
  };

  const onMenuKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Tab") {
      setOpen(false);
      return;
    }
    // Keep the app's global single-key shortcuts out of the open menu.
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
      return;
    }
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [],
    );
    const index = items.indexOf(document.activeElement as HTMLElement);
    const next = {
      ArrowDown: (index + 1) % items.length,
      ArrowUp: (index - 1 + items.length) % items.length,
      Home: 0,
      End: items.length - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    items[next]?.focus();
  };

  return (
    <div className={`relative flex min-w-0 items-center ${feedback ? "sm:gap-3" : ""}`}>
      <span
        role="status"
        className={`inline-flex min-w-0 items-center gap-1.5 text-[12.5px] ${
          // On a phone the message hangs below the button, over the page.
          feedback
            ? "max-sm:absolute max-sm:right-0 max-sm:top-[calc(100%+6px)] max-sm:z-30 max-sm:w-max max-sm:max-w-[60vw] max-sm:rounded-[var(--radius-md)] max-sm:bg-[var(--surface-elevated)] max-sm:px-2.5 max-sm:py-1.5 max-sm:shadow-[var(--shadow-toast)]"
            : ""
        }`}
        style={{ color: "var(--ink-secondary)" }}
        data-testid="people-export-status"
      >
        {feedback && (
          <>
            {feedback.ok ? (
              <Check size={13} weight="bold" className="shrink-0" style={{ color: "var(--status-ok)" }} />
            ) : (
              <WarningCircle size={14} className="shrink-0" style={{ color: "var(--status-danger)" }} />
            )}
            <span className="truncate">{feedback.text}</span>
          </>
        )}
      </span>
      <div ref={rootRef} className="relative shrink-0">
        <button
          ref={triggerRef}
          type="button"
          className="btn-secondary people-tool"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={open ? menuId : undefined}
          disabled={empty}
          title={tr(empty ? "people.export.empty" : "people.export.button")}
          onClick={() => setOpen((value) => !value)}
          data-testid="people-export"
        >
          <DownloadSimple size={14} />
          {/* Narrow windows have no room for it beside the other header actions. */}
          <span className="max-lg:sr-only">{tr("people.export.button")}</span>
          <CaretDown size={11} className="max-sm:hidden" style={{ color: "var(--ink-muted)" }} />
        </button>
        {open && (
          <div
            ref={menuRef}
            id={menuId}
            role="menu"
            aria-label={tr("people.export.menuAria")}
            onKeyDown={onMenuKeyDown}
            className="absolute right-0 top-[calc(100%+6px)] z-30 w-[300px] max-w-[calc(100vw-32px)] rounded-[var(--radius-md)] p-1"
            style={{ background: "var(--surface-elevated)", boxShadow: "var(--shadow-toast)" }}
          >
            {ITEMS.map(({ id, icon: ItemIcon, label, hint }) => (
              <button
                key={id}
                type="button"
                role="menuitem"
                tabIndex={-1}
                onClick={() => void run(id)}
                className="flex w-full cursor-pointer items-start gap-2.5 rounded-[var(--radius-sm)] border-0 bg-transparent px-2.5 py-2 text-left hover:bg-[var(--surface-active)] focus:bg-[var(--surface-active)] focus-visible:-outline-offset-2 [@media(hover:none)]:min-h-11"
                data-testid={`people-export-${id}`}
              >
                <ItemIcon size={15} className="mt-0.5 shrink-0 text-[var(--ink-secondary)]" />
                <span className="min-w-0">
                  <span className="block text-[13px] font-medium leading-5" style={{ color: "var(--ink)" }}>
                    {tr(label)}
                  </span>
                  <span className="block text-[12px] leading-[1.45]" style={{ color: "var(--ink-muted)" }}>
                    {tr(hint)}
                  </span>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
