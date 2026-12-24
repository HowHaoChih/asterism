import { Suspense, useId, useState } from "react";
import { CaretDown } from "@phosphor-icons/react";
import type { SupportedLocale } from "@asterism/core";
import { AppErrorBoundary } from "../../components/AppErrorBoundary";
import { lazyView } from "../../lib/lazyView";
import { SettingsGroup } from "./controls";
import type { PrivacyFootprintHostProps } from "./PrivacyFootprintHost";

/** The engine, the measuring and the panel load with the first opening at the latest. */
const PrivacyFootprintHost = lazyView(() =>
  import("./PrivacyFootprintHost").then((m) => m.PrivacyFootprintHost),
);

const COPY: Record<
  SupportedLocale,
  { title: string; label: string; desc: string; open: string; close: string }
> = {
  "zh-TW": {
    title: "本機資料與隱私",
    label: "這台裝置上存了什麼",
    desc: "查看各類資料的數量與大小、儲存空間用量，以及隱私檢查。只會讀取，不會更動資料。",
    open: "查看用量",
    close: "收合",
  },
  "zh-CN": {
    title: "本地数据与隐私",
    label: "这台设备上存了什么",
    desc: "查看各类数据的数量与大小、存储空间用量，以及隐私检查。只会读取，不会更改数据。",
    open: "查看用量",
    close: "收起",
  },
  en: {
    title: "Local data and privacy",
    label: "What is stored on this device",
    desc: "See how much of each kind of data there is, how much storage it uses, and a privacy checklist. It only reads and changes nothing.",
    open: "Show footprint",
    close: "Collapse",
  },
  ja: {
    title: "ローカルデータとプライバシー",
    label: "この端末に保存されているもの",
    desc: "データの種類ごとの件数とサイズ、保存容量の使用量、プライバシーの確認結果を表示します。読み取るだけで、データは変更しません。",
    open: "使用量を表示",
    close: "閉じる",
  },
  ko: {
    title: "로컬 데이터와 개인정보",
    label: "이 기기에 저장된 것",
    desc: "데이터 종류별 개수와 크기, 저장 공간 사용량, 개인정보 점검 결과를 보여 줍니다. 읽기만 하며 데이터를 바꾸지 않습니다.",
    open: "사용량 보기",
    close: "접기",
  },
};

/** Folded until it is asked for, so that opening Settings measures nothing. */
export function PrivacyFootprintSection(props: PrivacyFootprintHostProps) {
  const { locale } = props;
  const [expanded, setExpanded] = useState(false);
  const panelId = useId();
  const copy = COPY[locale] ?? COPY.en;
  const action = expanded ? copy.close : copy.open;

  return (
    <div data-testid="privacy-footprint-section">
      <SettingsGroup title={copy.title}>
        <div className="flex min-h-[52px] flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-2.5">
          <div className="min-w-0 grow basis-[200px]">
            <p className="m-0 text-[13px] font-medium">{copy.label}</p>
            <p className="m-0 mt-0.5 text-[12px] leading-[1.5]" style={{ color: "var(--ink-muted)" }}>
              {copy.desc}
            </p>
          </div>
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={panelId}
            aria-label={`${action} · ${copy.title}`}
            onClick={() => setExpanded(!expanded)}
            className="btn-secondary shrink-0"
            style={{ height: 32 }}
            data-testid="privacy-footprint-toggle"
          >
            {action}
            <CaretDown
              size={12}
              aria-hidden
              className={`transition-transform motion-reduce:transition-none ${expanded ? "rotate-180" : ""}`}
            />
          </button>
        </div>
        <div id={panelId} hidden={!expanded}>
          {expanded && (
            <AppErrorBoundary locale={locale} onClose={() => setExpanded(false)}>
              <Suspense fallback={<div aria-hidden className="min-h-[420px]" />}>
                <PrivacyFootprintHost {...props} />
              </Suspense>
            </AppErrorBoundary>
          )}
        </div>
      </SettingsGroup>
    </div>
  );
}
