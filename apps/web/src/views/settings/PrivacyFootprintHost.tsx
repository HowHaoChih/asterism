import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { buildPrivacyFootprint, type AsterismState, type SupportedLocale } from "@asterism/core";
import { PrivacyFootprintPanel } from "../../components/PrivacyFootprintPanel";
import {
  footprintFacts,
  measureFootprint,
  type FootprintConnection,
  type FootprintMeasurement,
} from "./privacyFootprintMetrics";

export interface PrivacyFootprintHostProps extends FootprintConnection {
  state: AsterismState;
  locale: SupportedLocale;
}

/** Measures when it opens, on request and when other data takes over. The checklist follows the settings right away. */
export function PrivacyFootprintHost({
  state,
  locale,
  hasManualKey,
  hasEnvironmentKey,
  hasGithubToken,
  llmEnabled,
}: PrivacyFootprintHostProps) {
  const [measurement, setMeasurement] = useState<FootprintMeasurement | null>(null);
  const [measuring, setMeasuring] = useState(true);
  const stateRef = useRef(state);
  stateRef.current = state;
  /** Only the latest measurement counts, and none after closing. */
  const run = useRef(0);

  const measure = useCallback(async () => {
    const current = ++run.current;
    setMeasuring(true);
    const next = await measureFootprint(stateRef.current).catch(
      (): FootprintMeasurement => ({ metrics: [], storage: null, measuredAt: Date.now() }),
    );
    if (run.current !== current) return;
    setMeasurement(next);
    setMeasuring(false);
  }, []);

  const { config } = state;
  // The mode changes when the saved data arrives after the start and when a reset replaces it.
  useEffect(() => {
    void measure();
    return () => {
      run.current++;
    };
  }, [measure, config.mode]);

  const report = useMemo(
    () =>
      measurement &&
      buildPrivacyFootprint(
        {
          metrics: measurement.metrics,
          storage: measurement.storage,
          facts: footprintFacts({ config }, { hasManualKey, hasEnvironmentKey, hasGithubToken, llmEnabled }),
        },
        { locale, measuredAt: measurement.measuredAt },
      ),
    [measurement, config, hasManualKey, hasEnvironmentKey, hasGithubToken, llmEnabled, locale],
  );

  return (
    <PrivacyFootprintPanel
      report={report}
      measuring={measuring}
      locale={locale}
      onRefresh={() => void measure()}
    />
  );
}
