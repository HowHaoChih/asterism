import { useEffect, useState } from "react";
import { FolderOpen } from "@phosphor-icons/react";
import type { AppConfig } from "@asterism/core";
import {
  getDesktopRuntimeInfo,
  openDesktopDataDir,
  setDesktopGlobalShortcut,
  type DesktopRuntimeInfo,
} from "../../adapters/tauri";
import { SelectField, SettingsGroup, SettingsRow } from "./controls";
import { useDraftField } from "./drafts";
import type { Translator } from "./types";

/** Canonical forms, as Rust returns them. */
const SHORTCUT_PRESETS = ["CommandOrControl+Shift+A", "Alt+Shift+A", "CommandOrControl+Alt+A"];
const CUSTOM = "__custom__";
/** `MAX_SHORTCUT_LEN` in `shortcut.rs`. */
const MAX_SHORTCUT_LENGTH = 64;

const ERROR_KEYS = {
  shortcut_invalid: "settings.desktop.error.invalid",
  shortcut_reserved: "settings.desktop.error.reserved",
  shortcut_in_use: "settings.desktop.error.inUse",
  shortcut_unavailable: "settings.desktop.error.unavailable",
  shortcut_failed: "settings.desktop.error.failed",
} as const;

type ShortcutErrorKey = (typeof ERROR_KEYS)[keyof typeof ERROR_KEYS];

function shortcutErrorKey(code: string): ShortcutErrorKey {
  return code in ERROR_KEYS ? ERROR_KEYS[code as keyof typeof ERROR_KEYS] : ERROR_KEYS.shortcut_failed;
}

function isPreset(shortcut: string): boolean {
  return shortcut === "" || SHORTCUT_PRESETS.includes(shortcut);
}

/** `CommandOrControl+Shift+A` as printed on the user's keyboard. */
function shortcutLabel(shortcut: string, platform: string | undefined): string {
  return shortcut
    .replace("CommandOrControl", platform === "macos" ? "Cmd" : "Ctrl")
    .split("+")
    .join(" + ");
}

/** Equal for two spellings of one shortcut, so an imported `ctrl+shift+a` matches Rust's form. */
function shortcutIdentity(shortcut: string | null | undefined): string {
  return (shortcut ?? "")
    .toLowerCase()
    .split("+")
    .map((part) => part.trim().replace(/^(?:ctrl|control|cmdorctrl|cmdorcontrol|commandorctrl)$/, "commandorcontrol"))
    .sort()
    .join("+");
}

interface DesktopSectionProps {
  tr: Translator;
  config: AppConfig;
  onUpdateConfig: (updater: (cfg: AppConfig) => AppConfig) => void;
  /** Replaces the facts read from the desktop shell. */
  runtimeInfo?: DesktopRuntimeInfo;
}

/** Controls that only exist in the desktop app. The caller decides whether to show them. */
export function DesktopSection({ tr, config, onUpdateConfig, runtimeInfo }: DesktopSectionProps) {
  const stored = config.desktopGlobalShortcut ?? "";
  // `undefined` while reading, `null` when the shell could not answer.
  const [readInfo, setReadInfo] = useState<DesktopRuntimeInfo | null | undefined>(undefined);
  const info = runtimeInfo ?? readInfo;
  /** What the last successful "Apply" registered; it is newer than `info`. */
  const [applied, setApplied] = useState<{ shortcut: string | null } | null>(null);

  const draft = useDraftField({
    key: "settings.desktop.shortcut",
    committed: stored,
    onCommit: () => {},
  });
  const [customOpen, setCustomOpen] = useState(false);
  const custom = customOpen || !isPreset(draft.value);

  const [applying, setApplying] = useState(false);
  const [outcome, setOutcome] = useState<"applied" | "cleared" | ShortcutErrorKey | null>(null);
  const [openFailed, setOpenFailed] = useState(false);

  useEffect(() => {
    if (runtimeInfo) return;
    let current = true;
    void getDesktopRuntimeInfo().then((next) => {
      if (current) setReadInfo(next);
    });
    return () => {
      current = false;
    };
  }, [runtimeInfo]);

  const failed = outcome !== null && outcome !== "applied" && outcome !== "cleared";
  const active = applied ? applied.shortcut : info?.globalShortcut;
  // An import changes the setting without registering it, and a launch may fail to register it.
  const notInEffect =
    !failed &&
    Boolean(info || applied) &&
    shortcutIdentity(active) !== shortcutIdentity(stored);

  const change = (value: string) => {
    draft.setValue(value);
    setOutcome(null);
  };

  const handleSelect = (value: string) => {
    setCustomOpen(value === CUSTOM);
    if (value !== CUSTOM) change(value);
    else setOutcome(null);
  };

  const handleApply = async () => {
    if (applying) return;
    const wanted = draft.value.trim();
    // To Rust a blank text means "clear", which is not what an empty custom field asks for.
    if (custom && !wanted) {
      setOutcome("settings.desktop.error.invalid");
      return;
    }
    setApplying(true);
    setOutcome(null);
    const result = await setDesktopGlobalShortcut(wanted || null);
    setApplying(false);
    if (!result.ok) {
      setOutcome(shortcutErrorKey(result.code));
      return;
    }
    const { shortcut } = result;
    onUpdateConfig((cfg) => ({ ...cfg, desktopGlobalShortcut: shortcut }));
    setApplied({ shortcut });
    draft.setValue(shortcut ?? "");
    setCustomOpen(false);
    setOutcome(shortcut ? "applied" : "cleared");
  };

  const handleOpenFolder = async () => {
    setOpenFailed(false);
    setOpenFailed((await openDesktopDataDir()) === null);
  };

  const statusText = failed
    ? tr(outcome)
    : notInEffect
      ? tr("settings.desktop.shortcutNotInEffect")
      : outcome === "applied"
        ? tr("settings.desktop.shortcutApplied", {
            shortcut: shortcutLabel(applied?.shortcut ?? "", info?.platform),
          })
        : outcome === "cleared"
          ? tr("settings.desktop.shortcutCleared")
          : "";

  const missing = info === undefined ? "…" : tr("settings.desktop.infoUnavailable");

  return (
    <SettingsGroup title={tr("settings.desktop.title")} desc={tr("settings.desktop.desc")}>
      <SettingsRow
        label={tr("settings.desktop.shortcutLabel")}
        htmlFor="settings-desktop-shortcut"
        desc={tr("settings.desktop.shortcutDesc")}
      >
        <div className="flex items-center gap-2">
          <SelectField
            id="settings-desktop-shortcut"
            data-testid="desktop-shortcut-select"
            wrapperClassName="min-w-0 flex-1"
            value={custom ? CUSTOM : draft.value}
            onChange={(e) => handleSelect(e.target.value)}
          >
            <option value="">{tr("settings.desktop.shortcutOff")}</option>
            {SHORTCUT_PRESETS.map((preset) => (
              <option key={preset} value={preset}>
                {shortcutLabel(preset, info?.platform)}
              </option>
            ))}
            <option value={CUSTOM}>{tr("settings.desktop.shortcutCustom")}</option>
          </SelectField>
          <button
            type="button"
            data-testid="desktop-shortcut-apply"
            // Not `disabled`, which would drop the keyboard focus.
            aria-disabled={applying || undefined}
            onClick={() => void handleApply()}
            className="btn-secondary shrink-0"
            style={{ height: 32 }}
          >
            {tr("settings.secret.apply")}
          </button>
        </div>
        {custom && (
          <>
            <input
              type="text"
              data-testid="desktop-shortcut-custom"
              aria-label={tr("settings.desktop.shortcutCustomLabel")}
              aria-describedby="settings-desktop-shortcut-hint"
              aria-invalid={failed || undefined}
              value={draft.value}
              readOnly={applying}
              maxLength={MAX_SHORTCUT_LENGTH}
              onChange={(e) => {
                // Typing through a preset must not close the field.
                setCustomOpen(true);
                change(e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) void handleApply();
              }}
              autoComplete="off"
              spellCheck={false}
              placeholder="Ctrl+Shift+K"
              className="field-input mt-2 h-8 w-full py-0 font-mono-code"
            />
            <p
              id="settings-desktop-shortcut-hint"
              className="m-0 mt-1 text-[12px] leading-[1.5]"
              style={{ color: "var(--ink-muted)" }}
            >
              {tr("settings.desktop.shortcutHint")}
            </p>
          </>
        )}
        <div role="status" aria-live="polite" data-testid="desktop-shortcut-status">
          {statusText && (
            <p
              className="m-0 mt-1.5 text-[12px] leading-[1.5]"
              style={{ color: failed ? "var(--status-danger)" : "var(--ink-secondary)" }}
            >
              {statusText}
            </p>
          )}
        </div>
      </SettingsRow>

      <SettingsRow
        label={tr("settings.desktop.dataDirLabel")}
        control="fit"
        desc={
          <>
            <span className="break-all font-mono-code" data-testid="desktop-data-dir">
              {info?.dataDirDisplay || missing}
            </span>
            <span role="status" aria-live="polite">
              {openFailed && (
                <span className="mt-1 block" style={{ color: "var(--status-danger)" }}>
                  {tr("settings.desktop.openFailed")}
                </span>
              )}
            </span>
          </>
        }
      >
        <div className="flex justify-end">
          <button
            type="button"
            data-testid="desktop-open-data-dir"
            onClick={() => void handleOpenFolder()}
            className="btn-secondary"
            style={{ height: 32 }}
          >
            <FolderOpen size={14} weight="regular" />
            {tr("settings.desktop.openFolder")}
          </button>
        </div>
      </SettingsRow>

      <SettingsRow
        label={tr("settings.desktop.runtimeLabel")}
        control="fit"
        desc={
          <span data-testid="desktop-runtime-summary">
            {info
              ? [
                  `v${info.appVersion}`,
                  info.platform,
                  info.arch,
                  tr(info.trayAvailable ? "settings.desktop.trayOn" : "settings.desktop.trayOff"),
                ].join(" · ")
              : missing}
          </span>
        }
      />
    </SettingsGroup>
  );
}
