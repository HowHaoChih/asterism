import { useLayoutEffect, useRef } from "react";
import type { SupportedLocale } from "@asterism/core";
import { OnboardingChecklistCard } from "../../components/OnboardingChecklistCard";
import {
  updateOnboarding,
  type OnboardingProgressState,
  type OnboardingStepId,
} from "../../lib/onboarding";

export interface OnboardingPanelProps {
  locale: SupportedLocale;
  completed: OnboardingProgressState["completedSteps"];
  collapsed: boolean;
  onActionStep: (step: OnboardingStepId) => void;
}

/** The checklist with its fold and hide controls, which must not drop the keyboard focus. */
export function OnboardingPanel({ locale, completed, collapsed, onActionStep }: OnboardingPanelProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const toggledRef = useRef(false);

  // The folded line and the open card are different elements, so the pressed button is gone.
  useLayoutEffect(() => {
    if (!toggledRef.current) return;
    toggledRef.current = false;
    rootRef.current
      ?.querySelector<HTMLElement>('[data-testid="onboarding-toggle-collapse"]')
      ?.focus({ preventScroll: true });
  }, [collapsed]);

  return (
    <div ref={rootRef}>
      <OnboardingChecklistCard
        locale={locale}
        completed={completed}
        collapsed={collapsed}
        onActionStep={onActionStep}
        onToggleCollapse={() => {
          toggledRef.current = true;
          updateOnboarding((state) => ({ ...state, collapsed: !collapsed }));
        }}
        onDismiss={() => {
          rootRef.current?.closest("main")?.focus({ preventScroll: true });
          updateOnboarding((state) => ({ ...state, dismissed: true }));
        }}
      />
    </div>
  );
}
