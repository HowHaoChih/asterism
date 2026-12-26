import { useEffect, useRef } from "react";
import type { GistSyncEvent, SupportedLocale } from "@asterism/core";
import type { GistStudioErrorCode } from "../store/gistStudio";
import { GIST_JOURNAL_STRINGS } from "./gistJournalStrings";

/** The last syncs of this device: when, why, how it ended and how much changed. */
export function GistSyncHistory({
  locale,
  history,
  initiallyOpen,
  errorText,
}: {
  locale: SupportedLocale;
  history: readonly GistSyncEvent[];
  initiallyOpen?: boolean;
  errorText: (code: Exclude<GistStudioErrorCode, "gist_sync.not_writable">) => string;
}) {
  const t = GIST_JOURNAL_STRINGS[locale];
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (!initiallyOpen || !element) return;
    element.open = true;
    element.scrollIntoView?.({ block: "nearest" });
  }, [initiallyOpen]);
  const reason = (code: string) =>
    code in t.reasons
      ? t.reasons[code as keyof typeof t.reasons]
      : code === "gist_sync.not_writable"
        ? ""
        : errorText(code as Exclude<GistStudioErrorCode, "gist_sync.not_writable">);
  return (
    <details ref={ref} data-testid="gist-sync-history">
      <summary className="cursor-pointer py-1 text-[13px] font-semibold text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] [@media(hover:none)]:py-3">
        {t.historyTitle}
      </summary>
      {history.length === 0 ? (
        <p className="m-0 text-[12.5px] text-[var(--ink-muted)]">{t.historyEmpty}</p>
      ) : (
        <ol className="m-0 mt-1 list-none divide-y divide-[var(--divider)] rounded-[var(--radius-md)] border border-solid border-[var(--border)] p-0">
          {history.map((event, index) => (
            <li
              key={`${event.at} ${index}`}
              data-outcome={event.outcome}
              data-trigger={event.trigger}
              className="px-3 py-1.5 text-[12.5px] leading-[1.5] [overflow-wrap:anywhere]"
            >
              <span className="font-medium text-[var(--ink)]">{t.outcomes[event.outcome]}</span>
              {event.device + event.gist > 0 && (
                <span className="text-[var(--ink-secondary)]"> · {t.counts(event.device, event.gist)}</span>
              )}
              <span className="block text-[var(--ink-muted)]">
                {new Date(event.at).toLocaleString(locale)} · {t.triggers[event.trigger]}
                {event.reason && reason(event.reason) && ` · ${reason(event.reason)}`}
              </span>
            </li>
          ))}
        </ol>
      )}
    </details>
  );
}
