/**
 * Since last visit: what changed in the library while the reader was away.
 *
 * The engine (sinceLastVisit.ts in core) compares the library with the snapshot of the last
 * visit. This dialog shows the recap, hands out a summary without any project name, and moves
 * the snapshot forward only when the reader marks the recap as seen. The very first opening has
 * nothing to compare with, so it saves the library as it is and says so.
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowSquareOut, CaretRight, Copy, DownloadSimple, X } from "@phosphor-icons/react";
import {
  computeSinceLastVisit,
  createLastVisitSnapshot,
  formatSinceLastVisitMarkdown,
  resolveSinceLastVisitLocale,
  type LastVisitRepo,
  type SinceLastVisitItem,
  type SinceLastVisitSection,
  type SinceLastVisitSectionId,
} from "@asterism/core";
import { useDialogFocus } from "../hooks/useDialogFocus";
import "./mobile-tool-workspace.css";
import { downloadTextFile } from "../lib/download";
import { readLastVisit, writeLastVisit } from "../lib/lastVisitStorage";
import { SINCE_LAST_VISIT_STRINGS, type SinceLastVisitStrings } from "./sinceLastVisitStrings";

export interface SinceLastVisitModalProps {
  open: boolean;
  /** Unknown locales fall back to English. */
  locale?: string;
  /** The library of today, newest first. */
  repos?: readonly LastVisitRepo[] | null;
  /** The "now" of the recap; defaults to the moment the dialog opens. */
  referenceDate?: Date | string | number | null;
  /** Whose visit this is: the demo and every account have their own. */
  scope?: string;
  /** Opens the details of a project; without it the projects are not clickable. */
  onOpenRepo?: (fullName: string) => void;
  onClose: () => void;
}

/** Only a real date reaches the filename, so it cannot hold a path or user text. */
export function buildSinceLastVisitFilename(date: unknown): string {
  const day = typeof date === "string" ? /^\d{4}-\d{2}-\d{2}(?=$|T)/.exec(date)?.[0] : undefined;
  return `asterism-since-last-visit-${day ?? "recap"}.md`;
}

export function SinceLastVisitModal({ open, ...props }: SinceLastVisitModalProps) {
  return open ? <SinceLastVisitPanel {...props} /> : null;
}

type ExportState = "copied" | "copyFailed" | "downloaded" | "downloadFailed" | null;

const NO_REPOS: readonly LastVisitRepo[] = [];
const ACTION_BUTTON = "h-8 [@media(hover:none)]:h-11";
const TONE_COLOR: Record<SinceLastVisitItem["tone"], string> = {
  good: "var(--status-ok)",
  warn: "var(--status-warn)",
  neutral: "var(--ink-faint)",
};

function SinceLastVisitPanel({
  locale,
  repos,
  referenceDate,
  scope = "default",
  onOpenRepo,
  onClose,
}: Omit<SinceLastVisitModalProps, "open">) {
  const activeLocale = resolveSinceLastVisitLocale(locale);
  const copy = SINCE_LAST_VISIT_STRINGS[activeLocale];
  const id = useId();
  const panelRef = useDialogFocus<HTMLDivElement>(true, { onClose });
  const exportTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [openedAt] = useState(() => Date.now());
  const now = referenceDate ?? openedAt;
  const library = repos ?? NO_REPOS;

  // Held while the dialog is open: marking the recap as seen must not empty it.
  const [previous] = useState(() => readLastVisit(scope));
  const [visit, setVisit] = useState<"open" | "saved" | "failed">("open");
  const [exportState, setExportState] = useState<ExportState>(null);
  const [toggled, setToggled] = useState<Partial<Record<SinceLastVisitSectionId, boolean>>>({});

  const recap = useMemo(
    () => computeSinceLastVisit(previous, library, { referenceDate: now, locale: activeLocale }),
    [previous, library, now, activeLocale],
  );
  const { status } = recap;

  const saveVisit = () =>
    setVisit(writeLastVisit(scope, createLastVisitSnapshot(library, now)) ? "saved" : "failed");

  // There is no recap to lose on the first visit, so it needs no button.
  useEffect(() => {
    if (status === "first_visit" && visit === "open") saveVisit();
  });

  useEffect(
    () => () => {
      if (exportTimer.current) clearTimeout(exportTimer.current);
    },
    [],
  );

  const report = (state: ExportState) => {
    setExportState(state);
    if (exportTimer.current) clearTimeout(exportTimer.current);
    exportTimer.current = setTimeout(() => setExportState(null), 2400);
  };
  const copySummary = async () => {
    try {
      await navigator.clipboard.writeText(formatSinceLastVisitMarkdown(recap));
      report("copied");
    } catch {
      report("copyFailed");
    }
  };
  const downloadSummary = () => {
    try {
      downloadTextFile({
        content: formatSinceLastVisitMarkdown(recap),
        filename: buildSinceLastVisitFilename(recap.referenceDate),
        mimeType: "text/markdown;charset=utf-8",
      });
      report("downloaded");
    } catch {
      report("downloadFailed");
    }
  };

  const { previousVisitAt, elapsedDays } = recap;
  const since =
    previousVisitAt !== null && elapsedDays !== null
      ? copy.since(
          new Intl.DateTimeFormat(activeLocale, { dateStyle: "medium" }).format(new Date(previousVisitAt)),
          elapsedDays,
        )
      : copy.sinceUnknown;
  const compared = status === "changes" || status === "no_changes";
  const canMark = compared && visit !== "saved";
  const calm =
    status === "first_visit"
      ? { title: copy.firstTitle, body: visit === "failed" ? "" : copy.firstBody(recap.currentCount) }
      : status === "empty"
        ? { title: copy.emptyTitle, body: copy.emptyBody }
        : status === "no_changes"
          ? { title: copy.calmTitle, body: copy.calmBody }
          : null;

  return createPortal(
    <div
      className="mobile-tool-workspace fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6"
      lang={activeLocale}
    >
      <div className="drawer-backdrop fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        lang={activeLocale}
        data-testid="since-last-visit-modal"
        data-status={status}
        tabIndex={-1}
        data-mobile="page"
        // One height while sections open and close, so that they stay under the pointer.
        className={`dialog-surface relative flex max-h-full w-full max-w-[640px] flex-col overflow-hidden ${
          calm ? "" : "h-[720px]"
        }`}
      >
        <div className="flex h-12 shrink-0 items-center gap-3 border-0 border-b border-solid border-[var(--divider)] pl-4 pr-3 sm:pl-6">
          <h2
            id={`${id}-title`}
            data-testid="since-last-visit-title"
            className="m-0 mr-auto min-w-0 truncate text-[14px] font-semibold text-[var(--ink)]"
          >
            {copy.title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            data-testid="since-last-visit-close"
            className="btn-ghost h-7 w-7 shrink-0 [@media(hover:none)]:h-11 [@media(hover:none)]:w-11"
            style={{ padding: 0 }}
            aria-label={copy.close}
            title={copy.close}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-4 py-4 sm:px-6">
          {compared && (
            <div className="text-[12.5px] leading-[1.6] text-[var(--ink-secondary)]">
              <p className="tabular m-0" data-testid="since-last-visit-date">
                {since}
              </p>
              <ul
                className="tabular m-0 flex list-none flex-wrap gap-x-4 gap-y-0.5 p-0"
                data-testid="since-last-visit-facts"
              >
                {status === "changes" && <li>{copy.changed(recap.changedProjects)}</li>}
                <li>{copy.library(recap.previousCount, recap.currentCount)}</li>
                <li>{copy.pushed(recap.pushedProjects)}</li>
              </ul>
            </div>
          )}

          {calm ? (
            <div data-testid="since-last-visit-calm" className="px-2 py-8 text-center">
              <h3 className="m-0 text-[15px] font-semibold text-[var(--ink)]">{calm.title}</h3>
              {calm.body && (
                <p className="mx-auto mb-0 mt-2 max-w-[44ch] text-[13px] leading-[1.6] text-[var(--ink-secondary)]">
                  {calm.body}
                </p>
              )}
            </div>
          ) : (
            <>
              {recap.highlights.length > 0 && (
                <Block id={`${id}-highlights`} title={copy.highlights}>
                  <ItemList items={recap.highlights} name="highlights" copy={copy} onOpenRepo={onOpenRepo} />
                </Block>
              )}

              {recap.actions.length > 0 && (
                <Block id={`${id}-next`} title={copy.next}>
                  <ul className="m-0 mt-2 flex list-none flex-col gap-2 p-0" data-testid="since-last-visit-actions">
                    {recap.actions.map((action) => (
                      <li
                        key={action.id}
                        data-action-id={action.id}
                        className="border-0 border-l-2 border-solid border-[var(--border-strong)] pl-3 text-[13px] leading-[1.5] text-[var(--ink)]"
                      >
                        <span className="block [overflow-wrap:anywhere]">{action.title}</span>
                        {onOpenRepo && (
                          <button
                            type="button"
                            onClick={() => onOpenRepo(action.fullName)}
                            className="btn-ghost -ml-1.5 mt-0.5 min-h-7 max-w-full [@media(hover:none)]:min-h-11"
                            style={{ padding: "4px 6px", fontSize: 12.5, whiteSpace: "normal", textAlign: "left" }}
                          >
                            <span className="min-w-0 leading-[1.4] [overflow-wrap:anywhere]">
                              {copy.startWith(action.fullName)}
                            </span>
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                </Block>
              )}

              <Block id={`${id}-all`} title={copy.all}>
                <div className="mt-2 border-0 border-t border-solid border-[var(--divider)]">
                  {recap.sections.map((section, index) => {
                    // Without highlights the first section is the news.
                    const open = toggled[section.id] ?? (index === 0 && recap.highlights.length === 0);
                    return (
                      <Section
                        key={section.id}
                        id={`${id}-${section.id}`}
                        section={section}
                        open={open}
                        copy={copy}
                        onToggle={() => setToggled((known) => ({ ...known, [section.id]: !open }))}
                        onOpenRepo={onOpenRepo}
                      />
                    );
                  })}
                </div>
              </Block>

              <div className="mt-5 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void copySummary()}
                  data-testid="since-last-visit-copy"
                  className={`btn-secondary ${ACTION_BUTTON}`}
                  style={{ padding: "0 10px", fontSize: 12 }}
                >
                  <Copy size={14} aria-hidden="true" />
                  {copy.copy}
                </button>
                <button
                  type="button"
                  onClick={downloadSummary}
                  data-testid="since-last-visit-download"
                  className={`btn-secondary ${ACTION_BUTTON}`}
                  style={{ padding: "0 10px", fontSize: 12 }}
                >
                  <DownloadSimple size={14} aria-hidden="true" />
                  {copy.download}
                </button>
                <span
                  role="status"
                  data-testid="since-last-visit-export-status"
                  className="text-[12px] text-[var(--ink-secondary)]"
                >
                  {exportState ? copy[exportState] : ""}
                </span>
              </div>
              <p className="m-0 mt-2 text-[12px] leading-[1.5] text-[var(--ink-muted)]">{copy.privacy}</p>
            </>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-3 border-0 border-t border-solid border-[var(--divider)] px-4 py-3 sm:px-6">
          <div className="mr-auto min-w-0 text-[12px] leading-[1.5]">
            {visit === "failed" && (
              <p role="alert" data-testid="since-last-visit-not-saved" className="m-0 text-[var(--status-warn)]">
                {copy.notSaved}
              </p>
            )}
            {canMark && visit === "open" && (
              <p id={`${id}-hint`} className="m-0 text-[var(--ink-muted)]">
                {copy.notSeen}
              </p>
            )}
            <p role="status" data-testid="since-last-visit-seen" className="m-0 text-[var(--status-ok)]">
              {compared && visit === "saved" ? copy.seen : ""}
            </p>
          </div>
          {/* One button for both, so that the focus stays where it is. */}
          <button
            type="button"
            onClick={canMark ? saveVisit : onClose}
            data-testid={canMark ? "since-last-visit-mark" : "since-last-visit-done"}
            aria-describedby={canMark && visit === "open" ? `${id}-hint` : undefined}
            className={`btn-primary shrink-0 ${ACTION_BUTTON}`}
            style={{ padding: "0 12px", fontSize: 12.5 }}
          >
            {canMark ? copy.markSeen : copy.done}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function Block({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="mt-5">
      <h3 id={id} className="m-0 text-[13.5px] font-semibold text-[var(--ink)]">
        {title}
      </h3>
      {children}
    </section>
  );
}

/** One kind of change, folded to its name and count. */
function Section({
  id,
  section,
  open,
  copy,
  onToggle,
  onOpenRepo,
}: {
  id: string;
  section: SinceLastVisitSection;
  open: boolean;
  copy: SinceLastVisitStrings;
  onToggle: () => void;
  onOpenRepo?: (fullName: string) => void;
}) {
  return (
    <div className="border-0 border-b border-solid border-[var(--divider)]">
      <h4 className="m-0">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          data-testid={`since-last-visit-section-${section.id}`}
          className="btn-ghost min-h-10 w-full [@media(hover:none)]:min-h-11"
          style={{ padding: "6px 4px", justifyContent: "flex-start", gap: 8, whiteSpace: "normal" }}
        >
          <CaretRight
            size={13}
            aria-hidden="true"
            className={`shrink-0 transition-transform motion-reduce:transition-none ${open ? "rotate-90" : ""}`}
          />
          <span className="min-w-0 text-left text-[13px] font-[550] text-[var(--ink)]">
            {section.title}
            <span className="sr-only">{copy.count(section.total)}</span>
          </span>
          <span aria-hidden="true" className="tabular ml-auto shrink-0 text-[12.5px] text-[var(--ink-muted)]">
            {section.total}
          </span>
        </button>
      </h4>
      {open && (
        <div id={id} className="pb-3">
          <ItemList items={section.items} name={section.id} copy={copy} onOpenRepo={onOpenRepo} />
          {section.leftOutCount > 0 && (
            <p className="m-0 mt-2 text-[12px] text-[var(--ink-muted)]">{copy.leftOut(section.leftOutCount)}</p>
          )}
        </div>
      )}
    </div>
  );
}

function ItemList({
  items,
  name,
  copy,
  onOpenRepo,
}: {
  items: readonly SinceLastVisitItem[];
  name: string;
  copy: SinceLastVisitStrings;
  onOpenRepo?: (fullName: string) => void;
}) {
  return (
    <ul className="m-0 mt-2 flex list-none flex-col gap-2 p-0" data-testid={`since-last-visit-list-${name}`}>
      {items.map((item) => (
        <li
          key={item.id}
          data-testid="since-last-visit-item"
          data-kind={item.kind}
          className="card-surface flex min-w-0 items-start gap-2.5 py-2 pl-3 pr-1.5"
        >
          <span
            aria-hidden="true"
            className="status-dot mt-[7px] shrink-0"
            style={{ background: TONE_COLOR[item.tone] }}
          />
          <span className="min-w-0 flex-1">
            <span className="block text-[13px] font-semibold text-[var(--ink)] [overflow-wrap:anywhere]">
              {item.fullName}
            </span>{" "}
            <span className="tabular block text-[12.5px] leading-[1.5] text-[var(--ink-secondary)] [overflow-wrap:anywhere]">
              {[item.label, item.detail].filter(Boolean).join(" · ")}
            </span>
          </span>
          {/* A project that left the library has no page here to open. */}
          {onOpenRepo && item.kind !== "removed" && (
            <button
              type="button"
              onClick={() => onOpenRepo(item.fullName)}
              data-testid="since-last-visit-open"
              aria-label={copy.open(item.fullName)}
              title={copy.open(item.fullName)}
              className="btn-ghost h-7 w-7 shrink-0 [@media(hover:none)]:h-11 [@media(hover:none)]:w-11"
              style={{ padding: 0 }}
            >
              <ArrowSquareOut size={15} aria-hidden="true" />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
