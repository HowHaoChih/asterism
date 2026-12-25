import { Suspense, useState } from "react";
import { ArrowsLeftRight } from "@phosphor-icons/react";
import type { AsterismState, SupportedLocale } from "@asterism/core";
import { AppErrorBoundary } from "../../components/AppErrorBoundary";
import type { AppearancePreferences } from "../../lib/appearancePreferences";
import { lazyView } from "../../lib/lazyView";
import { SettingsGroup, SettingsRow } from "./controls";
import { GIST_ERROR_KEYS } from "./GistSyncSection";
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
    label: "先看差異，再跨裝置同步",
    desc: "把筆記、標籤、清單、研讀清單與偏好存進自己的私有 Gist，確認差異後才合併、推送或拉取。",
    setUp: "設定 Gist 同步",
    open: "比對與同步",
    linked: (id) => `已綁定 ${id}`,
  },
  "zh-CN": {
    title: "Gist 同步",
    label: "先看差异，再跨设备同步",
    desc: "把笔记、标签、清单、研读清单与偏好存进自己的私有 Gist，确认差异后才合并、推送或拉取。",
    setUp: "设置 Gist 同步",
    open: "比对与同步",
    linked: (id) => `已绑定 ${id}`,
  },
  en: {
    title: "Gist sync",
    label: "See the differences, then sync your devices",
    desc: "Keep notes, tags, lists, the reading queue and preferences in your own private Gist. Merge, push or pull only after you confirm.",
    setUp: "Set up Gist sync",
    open: "Compare and sync",
    linked: (id) => `Linked to ${id}`,
  },
  ja: {
    title: "Gist 同期",
    label: "差分を確かめてから端末間で同期",
    desc: "メモ、タグ、コレクション、読書キュー、設定を自分の非公開 Gist に保存します。統合、送信、取得は差分を確認した後に行います。",
    setUp: "Gist 同期を設定",
    open: "比較と同期",
    linked: (id) => `${id} とリンク中`,
  },
  ko: {
    title: "Gist 동기화",
    label: "차이를 먼저 보고 기기 간 동기화",
    desc: "메모, 태그, 컬렉션, 독서 큐, 환경설정을 내 비공개 Gist에 저장합니다. 차이를 확인한 뒤에만 병합하거나 보내고 가져옵니다.",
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
}

/** One row; the dialog, the comparison and the sync rules load on the first opening. */
export function GistStudioSection({ tr, ...props }: GistStudioSectionProps) {
  const { state, locale } = props;
  const copy = GIST_STUDIO_SECTION_COPY[locale];
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const { gistId, lastSyncedAt, lastDirection } = state.config.gistSync ?? {};
  const lastSync = lastSyncedAt
    ? tr(lastDirection === "pull" ? "settings.gist.lastPull" : "settings.gist.lastPush", {
        time: new Date(lastSyncedAt).toLocaleString(locale),
      })
    : tr("settings.gist.neverSynced");

  return (
    <SettingsGroup title={copy.title} level={3}>
      <SettingsRow
        label={copy.label}
        control="fit"
        testId="gist-studio"
        desc={
          <>
            {copy.desc}
            {gistId && (
              <span data-testid="gist-studio-state" className="mt-0.5 block [overflow-wrap:anywhere]">
                {copy.linked(gistId)} · {lastSync}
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
            onClick={() => setOpen(true)}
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
                  lastSync,
                  error: (code) =>
                    tr(code === "unknown" ? "settings.gist.error.unknown" : GIST_ERROR_KEYS[code]),
                }}
                onOpenGithubSettings={() => {
                  close();
                  // After the dialog has given the focus back.
                  window.setTimeout(() => {
                    const section = document.getElementById(sectionAnchorId("github"));
                    section?.focus({ preventScroll: true });
                    section?.scrollIntoView({ block: "start" });
                  });
                }}
                onClose={close}
              />
            </Suspense>
          </AppErrorBoundary>
        )}
      </SettingsRow>
    </SettingsGroup>
  );
}
