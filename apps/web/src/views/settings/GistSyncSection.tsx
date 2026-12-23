import { useEffect, useState } from "react";
import {
  ArrowSquareOut,
  CaretDown,
  CheckCircle,
  CloudArrowDown,
  CloudArrowUp,
  ShieldCheck,
  XCircle,
} from "@phosphor-icons/react";
import type { AppConfig, SupportedLocale } from "@asterism/core";
import type { MessageKey } from "../../i18n";
import type { GistSyncActionErrorCode, GistSyncActionResult } from "../../store/useStarManager";
import type { SettingsHealth, Translator } from "./types";
import { SettingsGroup, SettingsRow, Switch } from "./controls";
import { SettingsFold, useFold } from "./SettingsFold";

export interface GistSyncSectionProps {
  tr: Translator;
  locale: SupportedLocale;
  config: AppConfig;
  gistSyncing?: "push" | "pull" | null;
  onPushGistSync: () => Promise<GistSyncActionResult>;
  onPullGistSync: (gistIdOverride?: string) => Promise<GistSyncActionResult>;
  /** Writes the "back up after every star sync" setting. */
  onUpdateConfig?: (updater: (cfg: AppConfig) => AppConfig) => void;
  onHealthChange?: (health: SettingsHealth) => void;
}

/** Exhaustive on purpose: a new error code fails the type check until it has copy. */
export const GIST_ERROR_KEYS: Record<GistSyncActionErrorCode, MessageKey> = {
  "gist_sync.missing_scope": "settings.gist.error.missingScope",
  "gist_sync.not_found": "settings.gist.error.notFound",
  "gist_sync.rate_limit": "settings.gist.error.rateLimit",
  "gist_sync.network_error": "settings.gist.error.networkError",
  "gist_sync.unauthorized": "settings.gist.error.unauthorized",
  "gist_sync.invalid_payload": "settings.gist.error.invalidPayload",
  "gist_sync.secret_detected": "settings.gist.error.secretDetected",
  "gist_sync.not_configured": "settings.gist.error.notConfigured",
  "gist_sync.invalid_gist_id": "settings.gist.error.invalidGistId",
  "gist_sync.busy": "settings.gist.error.busy",
  "gist_sync.superseded": "settings.gist.error.superseded",
};

type Outcome = GistSyncActionResult | { ok: false; code: "unknown" };

export function GistSyncSection({
  tr,
  locale,
  config,
  gistSyncing,
  onPushGistSync,
  onPullGistSync,
  onUpdateConfig,
  onHealthChange,
}: GistSyncSectionProps) {
  const storedId = config.gistSync?.gistId ?? "";
  // `null` follows the stored id, so an id created by the first push shows up on its own.
  const [draft, setDraft] = useState<string | null>(null);
  const [pending, setPending] = useState<"push" | "pull" | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const gistId = draft ?? storedId;
  const typedId = gistId.trim();
  // A push always writes to the stored gist, so an id that was only typed must be pulled first.
  const unpulledId = typedId !== "" && typedId !== storedId;
  const active = gistSyncing ?? pending;
  // Until a gist exists, this optional section is one row; a draft, a sync or its result opens it.
  const fold = useFold(!storedId, unpulledId || active !== null || outcome !== null);
  const showSummary = fold.showSummary && !storedId;
  const { lastSyncedAt, lastDirection } = config.gistSync ?? {};

  const health: SettingsHealth = outcome && !outcome.ok ? "error" : storedId ? "ok" : "off";
  useEffect(() => onHealthChange?.(health), [health, onHealthChange]);

  const run = async (direction: "push" | "pull", task: () => Promise<GistSyncActionResult>) => {
    setPending(direction);
    setOutcome(null);
    try {
      const result = await task();
      setOutcome(result);
      if (result.ok) setDraft(null);
    } catch {
      setOutcome({ ok: false, code: "unknown" });
    } finally {
      setPending(null);
    }
  };

  const lastSyncText = lastSyncedAt
    ? tr(lastDirection === "pull" ? "settings.gist.lastPull" : "settings.gist.lastPush", {
        time: new Date(lastSyncedAt).toLocaleString(locale),
      })
    : tr("settings.gist.neverSynced");

  return (
    <SettingsGroup
      title={tr("settings.gist.title")}
      // The summary row already says both.
      desc={showSummary ? undefined : tr("settings.gist.desc")}
      aside={!showSummary && <span data-testid="gist-last-sync">{lastSyncText}</span>}
    >
      <SettingsFold
        tr={tr}
        id="settings-gist-form"
        title={tr("settings.gist.title")}
        fold={{ ...fold, showSummary }}
        openLabel={tr("settings.fold.setup")}
        summary={
          <div className="min-w-0">
            <p className="m-0 text-[13px] font-medium">{tr("settings.gist.notSetUp")}</p>
            <p className="m-0 mt-0.5 text-[12px]" style={{ color: "var(--ink-muted)" }}>
              {tr("settings.gist.desc")}
            </p>
          </div>
        }
      >
        <details className="group" data-testid="gist-safety-note">
          <summary
            className="flex min-h-11 cursor-pointer list-none items-center gap-2.5 px-4 py-2 text-[12px] leading-[1.6] select-none"
            style={{ color: "var(--ink-secondary)" }}
          >
            <ShieldCheck
              size={16}
              weight="fill"
              aria-hidden
              className="shrink-0"
              style={{ color: "var(--status-ok)" }}
            />
            <span className="min-w-0 flex-1">{tr("settings.gist.safetyShort")}</span>
            <CaretDown
              size={12}
              aria-hidden
              className="shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none"
              style={{ color: "var(--ink-muted)" }}
            />
          </summary>
          <div className="pb-3 pl-[42px] pr-4 text-[12px] leading-[1.6]">
            <p className="m-0" style={{ color: "var(--ink-secondary)" }}>
              {tr("settings.gist.safety")}
            </p>
            <p className="m-0" style={{ color: "var(--ink-muted)" }}>
              {tr("settings.gist.visibility")}
            </p>
          </div>
        </details>

        <SettingsRow
          label={tr("settings.gist.autoSyncLabel")}
          htmlFor="settings-gist-auto-sync"
          descId="settings-gist-auto-sync-desc"
          control="switch"
          desc={
            storedId ? (
              tr("settings.gist.autoSyncDesc")
            ) : (
              <span style={{ color: "var(--status-warn)" }} data-testid="gist-auto-sync-needs-gist">
                {tr("settings.gist.autoSyncNeedsGist")}
              </span>
            )
          }
        >
          <Switch
            id="settings-gist-auto-sync"
            data-testid="gist-auto-sync-switch"
            aria-describedby="settings-gist-auto-sync-desc"
            disabled={!storedId}
            checked={config.autoGistSync === true}
            onChange={(e) => {
              const enabled = e.target.checked;
              onUpdateConfig?.((c) => ({ ...c, autoGistSync: enabled }));
            }}
          />
        </SettingsRow>

        <SettingsRow
          label={tr("settings.gist.idLabel")}
          htmlFor="settings-gist-id"
          desc={tr("settings.gist.newDeviceHint")}
        >
          <input
            id="settings-gist-id"
            type="text"
            data-testid="gist-id-input"
            value={gistId}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => {
              if (!typedId) setDraft(null);
            }}
            disabled={active !== null}
            autoComplete="off"
            spellCheck={false}
            placeholder={tr("settings.gist.idPlaceholder")}
            className="field-input h-8 w-full py-0 font-mono-code placeholder:font-sans"
          />
        </SettingsRow>

        <div className="px-4 py-2.5">
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              data-testid="gist-pull"
              disabled={active !== null || !typedId}
              onClick={() => void run("pull", () => onPullGistSync(typedId))}
              className="btn-secondary"
              style={{ minHeight: 32 }}
            >
              <CloudArrowDown size={14} weight="regular" />
              {active === "pull" ? tr("settings.gist.pulling") : tr("settings.gist.pull")}
            </button>
            <button
              type="button"
              data-testid="gist-push"
              disabled={active !== null || unpulledId}
              onClick={() => void run("push", onPushGistSync)}
              className="btn-secondary"
              style={{ minHeight: 32 }}
            >
              <CloudArrowUp size={14} weight="regular" />
              {active === "push" ? tr("settings.gist.pushing") : tr("settings.gist.push")}
            </button>
          </div>
          {unpulledId && (
            <p
              className="m-0 mt-1.5 text-right text-[12px]"
              style={{ color: "var(--ink-muted)" }}
              data-testid="gist-pull-first"
            >
              {tr("settings.gist.pullFirst")}
            </p>
          )}
          <div role="status" aria-live="polite">
            {outcome && <GistOutcome tr={tr} outcome={outcome} />}
          </div>
        </div>
      </SettingsFold>
    </SettingsGroup>
  );
}

function GistOutcome({ tr, outcome }: { tr: Translator; outcome: Outcome }) {
  const Icon = outcome.ok ? CheckCircle : XCircle;
  return (
    <div
      className="mt-2 flex items-start justify-end gap-1.5 text-[12.5px]"
      style={{ color: outcome.ok ? "var(--status-ok)" : "var(--status-danger)" }}
      data-testid="gist-outcome"
    >
      <Icon size={15} weight="fill" aria-hidden className="mt-0.5 shrink-0" />
      <div className="min-w-0 break-words">
        {outcome.ok ? (
          <>
            <span>{successText(tr, outcome)}</span>{" "}
            <a
              href={outcome.url ?? `https://gist.github.com/${encodeURIComponent(outcome.gistId)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 underline decoration-dotted underline-offset-2 hover:opacity-80"
              style={{ color: "var(--accent)" }}
            >
              {tr("settings.gist.open")}
              <ArrowSquareOut size={12} weight="regular" aria-hidden />
            </a>
          </>
        ) : (
          tr(
            outcome.code === "unknown"
              ? "settings.gist.error.unknown"
              : (GIST_ERROR_KEYS[outcome.code] ?? "settings.gist.error.unknown"),
          )
        )}
      </div>
    </div>
  );
}

function successText(tr: Translator, result: Extract<GistSyncActionResult, { ok: true }>): string {
  if (result.direction === "push") return tr("settings.gist.pushed");
  const { diff } = result;
  if (!diff) return tr("settings.gist.pulledNoChange");
  if (Object.values(diff).every((count) => count === 0)) return tr("settings.gist.pulledNoChange");
  return tr("settings.gist.pulled", {
    decisions: diff.addedDecisions + diff.updatedDecisions,
    notes: diff.updatedNotes + diff.addedAnnotations,
    tags: diff.mergedTags,
    people: diff.addedTastemakers,
    lists: diff.addedCollections + diff.addedSmartLists,
  });
}
