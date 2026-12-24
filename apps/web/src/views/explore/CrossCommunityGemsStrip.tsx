import { Suspense, useId, useState } from "react";
import { CaretDown } from "@phosphor-icons/react";
import type { SupportedLocale } from "@asterism/core";
import { AppErrorBoundary } from "../../components/AppErrorBoundary";
import { lazyView } from "../../lib/lazyView";
import type { CrossCommunityGemsHostProps } from "./CrossCommunityGemsHost";

/** The panel and its engine only run once somebody opens the strip. */
const CrossCommunityGemsHost = lazyView(() =>
  import("./CrossCommunityGemsHost").then((m) => m.CrossCommunityGemsHost),
);

const TITLE: Record<SupportedLocale, string> = {
  "zh-TW": "跨社群共振黑馬",
  "zh-CN": "跨社群共振黑马",
  en: "Cross-community gems",
  ja: "コミュニティ横断のスター候補",
  ko: "커뮤니티를 넘나드는 스타 후보",
};

/**
 * A folded line for the wrapping row above the list; the open panel takes the next line. It is
 * drawn with the page, so it never moves the list later.
 */
export function CrossCommunityGemsStrip(props: CrossCommunityGemsHostProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <div className="contents" data-testid="cross-community-gems">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
        className="btn-ghost h-7 min-w-0 max-w-full shrink-0 [@media(hover:none)]:h-10"
        data-testid="cross-community-gems-toggle"
      >
        <CaretDown
          size={14}
          aria-hidden="true"
          className={`shrink-0 transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`}
        />
        <span className="truncate">{TITLE[props.locale]}</span>
      </button>
      {open && (
        <div id={id} className="min-w-0 basis-full pb-4 pt-1">
          <AppErrorBoundary locale={props.locale}>
            <Suspense fallback={<div aria-hidden="true" className="min-h-[320px]" />}>
              <CrossCommunityGemsHost
                {...props}
                onSelectCurator={(login) => {
                  // The filtered list is right below, so the panel makes room for it.
                  setOpen(false);
                  props.onSelectCurator(login);
                }}
              />
            </Suspense>
          </AppErrorBoundary>
        </div>
      )}
    </div>
  );
}
