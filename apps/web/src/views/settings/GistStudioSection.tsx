import { Suspense, useEffect, useRef, useState } from "react";
import { ArrowsLeftRight } from "@phosphor-icons/react";
import type { AppConfig, AsterismState, SupportedLocale } from "@asterism/core";
import { AppErrorBoundary } from "../../components/AppErrorBoundary";
import { registerGistStudioOpener, signInForGist } from "../../components/gistOnboarding";
import type { AppearancePreferences } from "../../lib/appearancePreferences";
import { lazyView } from "../../lib/lazyView";
import { SettingsGroup, SettingsRow } from "./controls";
import { GIST_ERROR_KEYS } from "./GistSyncSection";
import { GistAutoSyncControl } from "./GistAutoSyncControl";
import { GistSyncHealth } from "./GistSyncHealth";
import type { PreferenceHandlers } from "./preferencesPackAccess";
import { sectionAnchorId } from "./SettingsNav";
import type { Translator } from "./types";

const GistSyncHost = lazyView(() => import("./GistSyncHost").then((m) => m.GistSyncHost));

interface SectionCopy {
  title: string;
  label: string;
  desc: string;
  setUp: string;
  open: string;
  linked: (id: string) => string;
}

export const GIST_STUDIO_SECTION_COPY: Record<SupportedLocale, SectionCopy> = {
  "zh-TW": {
    title: "Gist 同步",
    label: "透過私有 Gist 跨裝置同步",
    desc: "同步筆記、標籤、清單、研讀清單與偏好。可手動比對差異，也可啟用自動同步。",
    setUp: "設定 Gist 同步",
    open: "比對與同步",
    linked: (id) => `已綁定 ${id}`,
  },
  "zh-CN": {
    title: "Gist 同步",
    label: "通过私有 Gist 跨设备同步",
    desc: "同步笔记、标签、清单、研读清单与偏好。可以手动比对差异，也可以启用自动同步。",
    setUp: "设置 Gist 同步",
    open: "比对与同步",
    linked: (id) => `已绑定 ${id}`,
  },
  en: {
    title: "Gist sync",
    label: "Sync devices through a private Gist",
    desc: "Sync notes, tags, lists, the reading queue and preferences. Compare changes manually or turn on Auto-sync.",
    setUp: "Set up Gist sync",
    open: "Compare and sync",
    linked: (id) => `Linked to ${id}`,
  },
  ja: {
    title: "Gist 同期",
    label: "非公開 Gist で端末間を同期",
    desc: "メモ、タグ、コレクション、読書キュー、設定を同期します。差分を手動で比較するか、自動同期を有効にできます。",
    setUp: "Gist 同期を設定",
    open: "比較と同期",
    linked: (id) => `${id} とリンク中`,
  },
  ko: {
    title: "Gist 동기화",
    label: "비공개 Gist로 기기 간 동기화",
    desc: "메모, 태그, 컬렉션, 독서 큐, 환경설정을 동기화합니다. 차이를 직접 비교하거나 자동 동기화를 켤 수 있습니다.",
    setUp: "Gist 동기화 설정",
    open: "비교 및 동기화",
    linked: (id) => `${id}에 연결됨`,
  },
};

export interface GistStudioSectionProps extends PreferenceHandlers {
  tr: Translator;
  state: AsterismState;
  locale: SupportedLocale;
  appearance: AppearancePreferences;
  hasAuth: boolean;
  /** Heading level of the group. */
  level: 2 | 3;
  onUpdateConfig: (updater: (config: AppConfig) => AppConfig) => void;
}

/** On a phone each section is a page of its own, which the settings shell opens by its fragment. */
function openSettingsPage(id: string): void {
  const { href } = window.location;
  window.history.replaceState(window.history.state, "", `#${sectionAnchorId(id)}`);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
  // Read by now. Left in place, the fragment would open this page again after a reload.
  window.history.replaceState(window.history.state, "", href);
}

/** Exposes the background setting and loads the manual studio on demand. */
export function GistStudioSection({ tr, level, ...props }: GistStudioSectionProps) {
  const { state, locale } = props;
  const copy = GIST_STUDIO_SECTION_COPY[locale];
  const [open, setOpen] = useState<false | "compare" | "history">(false);
  const [previewId, setPreviewId] = useState<string>();
  /** Linked when the sign-in expired. Compared again only if the next account lists it. */
  const interrupted = useRef<string>(undefined);
  const close = () => {
    setOpen(false);
    setPreviewId(undefined);
  };
  // The sign-in card and the quick sync section lead here too.
  useEffect(
    () =>
      registerGistStudioOpener((id) => {
        setPreviewId(id ?? interrupted.current);
        interrupted.current = undefined;
        setOpen("compare");
      }),
    [],
  );
  const openGithub = () => {
    close();
    // After the dialog has given the focus back.
    window.setTimeout(() => {
      const section = document.getElementById(sectionAnchorId("github"));
      // Missing on the first page of the phone settings, where no section is open.
      if (!section) {
        openSettingsPage("github");
        return;
      }
      section.focus({ preventScroll: true });
      section.scrollIntoView({ block: "start" });
    });
  };
  const signIn = () => {
    interrupted.current = state.config.gistSync?.gistId;
    openGithub();
    signInForGist();
  };
  const autoSync = {
    tr, config: state.config, locale, hasAuth: props.hasAuth, onUpdateConfig: props.onUpdateConfig,
    onOpenGithubSettings: openGithub,
  };
  const { gistId, lastSyncedAt, lastDirection } = state.config.gistSync ?? {};
  const enabled = state.config.autoGistSync === true;
  const lastSync = lastSyncedAt
    ? tr(lastDirection === "pull" ? "settings.gist.lastPull" : "settings.gist.lastPush", {
        time: new Date(lastSyncedAt).toLocaleString(locale),
      })
    : tr("settings.gist.neverSynced");

  return (
    <SettingsGroup title={copy.title} level={level}>
      <SettingsRow
        label={copy.label}
        control="fit"
        testId="gist-studio"
        desc={
          <>
            {copy.desc}
            {gistId && (
              <span data-testid="gist-studio-state" className="mt-0.5 block [overflow-wrap:anywhere]">
                {copy.linked(gistId)}{!enabled && ` · ${lastSync}`}
              </span>
            )}
          </>
        }
      >
        <div className="settings-actions">
          <button
            type="button"
            data-testid="gist-studio-open"
            aria-haspopup="dialog"
            onClick={() => setOpen("compare")}
            className="btn-secondary"
          >
            <ArrowsLeftRight size={14} weight="regular" aria-hidden />
            {gistId ? copy.open : copy.setUp}
          </button>
        </div>
        {open && (
          <AppErrorBoundary locale={locale} onClose={close}>
            <Suspense fallback={null}>
              <GistSyncHost
                {...props}
                shared={{
                  safety: tr("settings.gist.safetyShort"),
                  visibility: tr("settings.gist.visibility"),
                  open: tr("settings.gist.open"),
                  lastSync: enabled ? "" : lastSync,
                  error: (code) =>
                    tr(code === "unknown" ? "settings.gist.error.unknown" : GIST_ERROR_KEYS[code]),
                }}
                autoSync={autoSync}
                onOpenGithubSettings={openGithub}
                onSignIn={signIn}
                initialGistId={previewId}
                onClose={close}
                showHistory={open === "history"}
              />
            </Suspense>
          </AppErrorBoundary>
        )}
      </SettingsRow>
      <GistAutoSyncControl {...autoSync} onReview={() => setOpen("compare")} />
      {gistId && (
        <GistSyncHealth
          locale={locale}
          gistId={gistId}
          lastSyncedAt={lastSyncedAt}
          autoEnabled={enabled}
          onShowHistory={() => setOpen("history")}
        />
      )}
    </SettingsGroup>
  );
}
