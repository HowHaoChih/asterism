import { ArrowUpRight, X } from "@phosphor-icons/react";
import type { SupportedLocale } from "@asterism/core";
import { t } from "../../i18n";

interface ExploreDemoBannerProps {
  locale: SupportedLocale;
  onGoSettings: () => void;
  onDismiss: () => void;
}

export function ExploreDemoBanner({
  locale,
  onGoSettings,
  onDismiss,
}: ExploreDemoBannerProps) {
  return (
    <div
      data-testid="explore-demo-banner"
      className="explore-demo-banner border-b"
      style={{ background: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}
    >
      <div className="page-shell flex min-h-8 items-center justify-between gap-x-4 text-[12px] max-sm:flex-wrap max-sm:py-1 leading-[1.4]">
        <span className="py-1 [text-wrap:pretty]" style={{ color: "var(--ink-secondary)" }}>
          {t(locale, "explore.demoNotice")}
        </span>
        <div className="flex shrink-0 items-center gap-2 max-sm:w-full max-sm:justify-between">
          <button
            type="button"
            data-testid="explore-demo-connect"
            onClick={onGoSettings}
            className="btn-press inline-flex cursor-pointer items-center gap-1 whitespace-nowrap border-0 bg-transparent p-0 text-[12px] font-medium hover:underline"
            style={{ color: "var(--signal-accent)" }}
          >
            {t(locale, "explore.connectGithub")}
            <ArrowUpRight size={12} weight="regular" />
          </button>
          <button
            type="button"
            onClick={onDismiss}
            className="btn-ghost h-6 w-6 [@media(hover:none)]:-my-1.5 [@media(hover:none)]:h-9 [@media(hover:none)]:w-9"
            style={{ padding: 0 }}
            aria-label={t(locale, "explore.dismissBannerAria")}
          >
            <X size={13} weight="regular" />
          </button>
        </div>
      </div>
    </div>
  );
}
