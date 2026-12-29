import type {
  AppConfig,
  AsterismState,
  GithubListsSyncResult,
  RecoveryBackupInfo,
  SupportedLocale,
} from "@asterism/core";
import type { LocalBridgeState } from "../../adapters/bridge";
import type { DesktopRuntimeInfo } from "../../adapters/tauri";
import type { GitHubDeviceLoginActions } from "../../adapters/githubDeviceLogin";
import type { AppearancePreferences, AppearanceTheme } from "../../lib/appearancePreferences";
import type { createTranslator } from "../../i18n";
import type { ListDensity } from "../../components/ListDensityToggle";
import type { ThemePreference } from "../../lib/themePreference";
import type { ImportJsonOutcome } from "../../store/useAsterism";
import type { GistSyncActionResult } from "../../store/useStarManager";

export type ImportJson = (text: string) => void | Promise<ImportJsonOutcome>;

export type Translator = ReturnType<typeof createTranslator>;

/** One section's state: working, not set up, or failing. Drawn as the dot in the index. */
export type SettingsHealth = "ok" | "off" | "error";

/** The theme choice and the list density in use, which the app shell keeps. */
export interface DisplayPreferences {
  theme: ThemePreference;
  onThemeChange: (next: ThemePreference) => void;
  density: ListDensity;
  onDensityChange: (next: ListDensity) => void;
}

export interface SettingsViewProps {
  state: AsterismState;
  locale: SupportedLocale;
  /** The theme in use. */
  theme?: AppearanceTheme;
  /** The appearance studio renders only when both are provided. */
  appearance?: AppearancePreferences;
  onAppearanceChange?: (next: AppearancePreferences) => void;
  /** The Preferences Pack also needs these. */
  display?: DisplayPreferences;
  githubToken: string;
  llmApiKey: string;
  llmEnabled: boolean;
  llmUsingLocalEnv: boolean;
  localBridge: LocalBridgeState;
  onSetUiLanguage: (lang: SupportedLocale) => void;
  onSetGithubToken: (val: string) => Promise<void>;
  githubDeviceLogin?: GitHubDeviceLoginActions;
  onSetLlmApiKey: (val: string) => Promise<void>;
  onUpdateConfig: (updater: (cfg: AppConfig) => AppConfig) => void;
  onVerifyGitHub: () => Promise<{ login: string | null; remaining: number | null; limit: number | null }>;
  onTestLlm: () => Promise<{ ok: boolean; message: string }>;
  onSync: () => void;
  syncingGithubStars?: boolean;
  recoveryBackups: RecoveryBackupInfo[];
  onExportRecoveryBackup: (id: string) => void;
  onDiscardRecoveryBackup: (id: string) => void;
  /** Reports a refused file in a toast; the outcome is for callers that also react to it. */
  onImportJson: ImportJson;
  onApplyLocalFollowConfig: (syncAfter?: boolean) => void;
  onApplyLocalLlmProfile: (profileName: string) => void;
  onRefreshLocalBridge: () => Promise<void>;
  onResetDemo: () => void;
  onNotify: (msg: string) => void;
  /** The private gist card renders only when both gist callbacks are provided. */
  onPushGistSync?: () => Promise<GistSyncActionResult>;
  onPullGistSync?: (gistIdOverride?: string) => Promise<GistSyncActionResult>;
  gistSyncing?: "push" | "pull" | null;
  /** Runs the two-way sync with the native GitHub Star Lists. */
  onSyncStarLists?: () => Promise<GithubListsSyncResult>;
  /** True while the Star Lists sync is running. */
  syncingStarLists?: boolean;
  /** How many remote writes are waiting, and how many gave up for good. */
  pendingSyncCount?: { pending: number; deadLetter: number; total: number };
  /** Delivers the queued writes now. */
  onDrainSyncQueue?: () => Promise<unknown>;
  /** True while the queue is being delivered. */
  drainingSyncQueue?: boolean;
  /** Puts the writes that gave up back in the queue and delivers them. */
  onRetryDeadLetterSyncOps?: () => Promise<unknown>;
  onReviewUncertainLists?: () => Promise<unknown>;
  onAbandonUncertainLists?: () => Promise<unknown>;
  /** True while the data from before the last import can still be brought back. */
  canRestorePreImport?: boolean;
  onRestorePreImport?: () => void;
  /** Shows the desktop section with these facts instead of asking the desktop shell. */
  desktopRuntimeInfo?: DesktopRuntimeInfo;
}
