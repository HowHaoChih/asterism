import type { ReactNode } from "react";
import { Warning } from "@phosphor-icons/react";

/** Looks and small pieces that the steps of the sync dialog share. */
export const TITLE = "m-0 text-[13px] font-semibold text-[var(--ink)]";
export const HINT = "m-0 text-[12.5px] leading-[1.6] text-[var(--ink-muted)]";
export const CARD = "rounded-[var(--radius-md)] border border-solid border-[var(--border)]";
export const BUTTON = "h-9 max-w-full max-sm:w-full [@media(hover:none)]:h-11";
export const SMALL_BUTTON = "h-8 [@media(hover:none)]:h-11";
export const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]";

export function Notice({ tone, testId, children }: { tone: "warn" | "danger"; testId: string; children: ReactNode }) {
  return (
    <div
      role={tone === "danger" ? "alert" : undefined}
      data-testid={testId}
      className={`${CARD} flex items-start gap-2 px-3 py-2.5 text-[12.5px] leading-[1.6] text-[var(--ink)]`}
    >
      <Warning
        size={15}
        weight="fill"
        aria-hidden
        className="mt-0.5 shrink-0"
        style={{ color: tone === "danger" ? "var(--status-danger)" : "var(--status-warn)" }}
      />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
