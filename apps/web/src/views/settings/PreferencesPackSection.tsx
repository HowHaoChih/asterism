import { Suspense, useState } from "react";
import { SlidersHorizontal } from "@phosphor-icons/react";
import type { SupportedLocale } from "@asterism/core";
import { AppErrorBoundary } from "../../components/AppErrorBoundary";
import type { AppearancePreferences } from "../../lib/appearancePreferences";
import { lazyView } from "../../lib/lazyView";
import { SettingsGroup, SettingsRow } from "./controls";
import type { PreferenceHandlers } from "./preferencesPackAccess";

const PreferencesPackHost = lazyView(() =>
  import("./PreferencesPackHost").then((m) => m.PreferencesPackHost),
);

interface SectionCopy {
  title: string;
  label: string;
  desc: string;
  action: string;
  applied: (count: number) => string;
  reload: string;
}

export const PREFERENCES_PACK_SECTION_COPY: Record<SupportedLocale, SectionCopy> = {
  "zh-TW": {
    title: "偏好設定包",
    label: "在裝置之間帶著偏好設定",
    desc: "把語言、外觀、列表密度與每週目標匯出成小檔案，或從另一台裝置匯入。不含金鑰、筆記與星標。",
    action: "匯出或匯入",
    applied: (count) => `已套用 ${count} 項偏好設定。`,
    reload: "部分項目重新載入後才會看到。",
  },
  "zh-CN": {
    title: "偏好设置包",
    label: "在设备之间带着偏好设置",
    desc: "把语言、外观、列表密度与每周目标导出成小文件，或从另一台设备导入。不含密钥、笔记与星标。",
    action: "导出或导入",
    applied: (count) => `已应用 ${count} 项偏好设置。`,
    reload: "部分项目重新加载后才会看到。",
  },
  en: {
    title: "Preferences Pack",
    label: "Take your preferences to another device",
    desc: "Export language, appearance, list density and weekly goals as a small file, or import one. No keys, notes or stars.",
    action: "Export or import",
    applied: (count) => `${count} ${count === 1 ? "preference" : "preferences"} applied.`,
    reload: "Some of them show after a reload.",
  },
  ja: {
    title: "設定パック",
    label: "設定を別の端末に移す",
    desc: "言語、外観、リストの密度、週の目標を小さなファイルに書き出し、別の端末で読み込めます。キー、メモ、スターは含みません。",
    action: "書き出しまたは読み込み",
    applied: (count) => `${count} 件の設定を適用しました。`,
    reload: "一部は再読み込み後に反映されます。",
  },
  ko: {
    title: "환경설정 팩",
    label: "다른 기기로 환경설정 옮기기",
    desc: "언어, 모양, 리스트 밀도, 주간 목표를 작은 파일로 내보내거나 다른 기기에서 가져옵니다. 키, 메모, 스타는 담기지 않습니다.",
    action: "내보내기 또는 가져오기",
    applied: (count) => `환경설정 ${count}개를 적용했습니다.`,
    reload: "일부는 다시 불러온 뒤 반영됩니다.",
  },
};

interface PreferencesPackSectionProps extends PreferenceHandlers {
  locale: SupportedLocale;
  appearance: AppearancePreferences;
}

/** One row; the dialog and its engine load on the first opening. */
export function PreferencesPackSection(props: PreferencesPackSectionProps) {
  const { locale } = props;
  const copy = PREFERENCES_PACK_SECTION_COPY[locale];
  const [open, setOpen] = useState(false);
  // Counts, not text: applying a pack can change the language.
  const [applied, setApplied] = useState<{ count: number; reload: boolean } | null>(null);
  const close = () => setOpen(false);

  return (
    <SettingsGroup title={copy.title} level={3}>
      <SettingsRow label={copy.label} desc={copy.desc} control="fit" testId="preferences-pack">
        <div className="settings-actions">
          <button
            type="button"
            data-testid="preferences-pack-open"
            aria-haspopup="dialog"
            onClick={() => {
              setApplied(null);
              setOpen(true);
            }}
            className="btn-secondary"
          >
            <SlidersHorizontal size={14} weight="regular" aria-hidden />
            {copy.action}
          </button>
        </div>
        <div role="status" data-testid="preferences-pack-applied">
          {applied && (
            <p className="m-0 mt-1.5 text-[12px] leading-[1.5] text-[var(--ink-secondary)] sm:text-right">
              {copy.applied(applied.count)}
              {applied.reload && ` ${copy.reload}`}
            </p>
          )}
        </div>
        {open && (
          <AppErrorBoundary locale={locale} onClose={close}>
            <Suspense fallback={null}>
              <PreferencesPackHost
                {...props}
                onApplied={({ saved, afterReload }) =>
                  setApplied(saved.length > 0 ? { count: saved.length, reload: afterReload.length > 0 } : null)
                }
                onClose={close}
              />
            </Suspense>
          </AppErrorBoundary>
        )}
      </SettingsRow>
    </SettingsGroup>
  );
}
