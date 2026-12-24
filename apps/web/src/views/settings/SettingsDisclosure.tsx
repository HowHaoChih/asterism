import { Suspense, useId, useState, type ReactNode } from "react";
import { CaretDown } from "@phosphor-icons/react";
import type { SupportedLocale } from "@asterism/core";
import { AppErrorBoundary } from "../../components/AppErrorBoundary";
import { SettingsGroup, SettingsRow } from "./controls";

export interface DisclosureCopy {
  title: string;
  label: string;
  desc: string;
  open: string;
  close: string;
}

/** A report that loads and runs only once it is asked for: one row, and the report below it. */
export function SettingsDisclosure({
  id,
  locale,
  copy,
  children,
}: {
  /** Prefix of the test ids. */
  id: string;
  locale: SupportedLocale;
  copy: DisclosureCopy;
  children: ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const panelId = useId();
  const action = expanded ? copy.close : copy.open;

  return (
    <div data-testid={`${id}-section`}>
      <SettingsGroup title={copy.title} level={3}>
        <SettingsRow label={copy.label} desc={copy.desc} control="fit">
          <div className="settings-actions">
            <button
              type="button"
              aria-expanded={expanded}
              aria-controls={panelId}
              aria-label={`${action} · ${copy.title}`}
              onClick={() => setExpanded(!expanded)}
              className="btn-secondary"
              data-testid={`${id}-toggle`}
            >
              {action}
              <CaretDown size={12} aria-hidden className="settings-caret" data-open={expanded} />
            </button>
          </div>
        </SettingsRow>
        <div id={panelId} hidden={!expanded}>
          {expanded && (
            <AppErrorBoundary locale={locale} onClose={() => setExpanded(false)}>
              <Suspense fallback={<ReportSkeleton />}>
                <div className="settings-report">{children}</div>
              </Suspense>
            </AppErrorBoundary>
          )}
        </div>
      </SettingsGroup>
    </div>
  );
}

/** As tall as the reports while they read their figures, so the page moves once at most. */
function ReportSkeleton() {
  return (
    <div aria-hidden className="min-h-[420px] space-y-4 px-4 py-4">
      {[0, 1, 2].map((row) => (
        <div key={row} className="space-y-2">
          <div className="skeleton-line w-2/5" />
          <div className="skeleton-line w-full" />
        </div>
      ))}
    </div>
  );
}
