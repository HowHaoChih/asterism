import { useMemo, useState } from "react";
import type { AsterismState, SupportedLocale } from "@asterism/core";
import { createTranslator } from "../i18n";
import { planStarterPack } from "../store/coldStart";
import { getColdStartBridge } from "../store/coldStartBridge";
import { getStarterPackText, STARTER_PACKS } from "../store/starterPacks";
import { StarterPacksDialog, type StarterPackView } from "./StarterPacksDialog";

interface StarterPacksHostProps {
  locale: SupportedLocale;
  state: AsterismState;
  onClose: () => void;
}

/** Plans every Starter Pack against the current list and applies through the store. */
export function StarterPacksHost({ locale, state, onClose }: StarterPacksHostProps) {
  const [error, setError] = useState<string | null>(null);
  const packs = useMemo<StarterPackView[]>(
    () =>
      STARTER_PACKS.map((pack) => {
        const plan = planStarterPack(state, pack, locale);
        const tracked = new Set(plan.skippedExisting);
        const excluded = new Set(plan.skippedExcluded);
        return {
          id: pack.id,
          title: getStarterPackText(pack, "title", locale),
          description: getStarterPackText(pack, "description", locale),
          addedCount: plan.added.length,
          skippedCount: tracked.size + excluded.size,
          members: pack.members.map((member) => ({
            ...member,
            status: excluded.has(member.login)
              ? ("excluded" as const)
              : tracked.has(member.login)
                ? ("tracked" as const)
                : ("new" as const),
          })),
        };
      }),
    [state, locale],
  );

  const apply = (packId: string) => {
    const bridge = getColdStartBridge();
    if (!bridge) {
      setError(createTranslator(locale)("coldstart.unavailable"));
      return;
    }
    setError(null);
    // The store asks before it leaves the demo, and reports the result in a toast.
    bridge.applyStarterPack(packId);
  };

  return (
    <StarterPacksDialog
      locale={locale}
      packs={packs}
      demoMode={state.config.mode === "demo"}
      error={error}
      onApply={apply}
      onClose={onClose}
    />
  );
}
