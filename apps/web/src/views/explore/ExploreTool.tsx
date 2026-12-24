import { Suspense, useId, type ReactNode } from "react";
import { CaretDown } from "@phosphor-icons/react";
import type { SupportedLocale } from "@asterism/core";
import { AppErrorBoundary } from "../../components/AppErrorBoundary";

/**
 * The name of a tool in two parts. A narrow window only shows `name`; `lead` stays in the
 * document, so screen readers always hear the whole name.
 */
export interface ToolTitle {
  lead?: string;
  name: string;
}

export const EXPLORE_TOOL_CLASS = "btn-ghost explore-tool";

export function ToolLabel({ lead, name }: ToolTitle) {
  return (
    <span className="explore-tool-label">
      {lead && <span className="explore-tool-lead">{lead}</span>}
      <span className="explore-tool-name">{name}</span>
    </span>
  );
}

export interface ExploreToolProps {
  locale: SupportedLocale;
  testId: string;
  title: ToolTitle;
  /** After the name, e.g. a check mark. */
  status?: ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Tailwind height that holds the place of the panel while its code loads. */
  placeholderClass: string;
  /** Lazy: only rendered while the tool is open. */
  children: ReactNode;
}

/**
 * One button of the row above the list, with the panel it folds out below that row. Both are
 * children of the `.explore-tools` grid. The button is drawn with the page, so it never moves
 * the list later.
 */
export function ExploreTool({
  locale,
  testId,
  title,
  status,
  open,
  onOpenChange,
  placeholderClass,
  children,
}: ExploreToolProps) {
  const id = useId();
  return (
    <div className="explore-tool-group" data-testid={testId}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => onOpenChange(!open)}
        className={EXPLORE_TOOL_CLASS}
        data-testid={`${testId}-toggle`}
      >
        <CaretDown size={14} aria-hidden="true" className="explore-tool-caret" />
        <ToolLabel {...title} />
        {status}
      </button>
      {open && (
        <div id={id} className="explore-tool-panel">
          <AppErrorBoundary locale={locale}>
            <Suspense
              fallback={
                <div aria-hidden="true" className={`card-surface p-4 ${placeholderClass}`}>
                  <div className="skeleton-line w-2/5" />
                  <div className="skeleton-line mt-3 w-3/5" />
                </div>
              }
            >
              {children}
            </Suspense>
          </AppErrorBoundary>
        </div>
      )}
    </div>
  );
}
