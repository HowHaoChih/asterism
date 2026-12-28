import type { ReactNode } from "react";
import { LOCALE_OPTIONS, type SupportedLocale } from "@asterism/core";
import { SelectField, SettingsGroup, SettingsRow } from "./controls";

interface LanguageBandProps {
  locale: SupportedLocale;
  children?: ReactNode;
  llmEnabled: boolean;
  onSetUiLanguage: (lang: SupportedLocale) => void;
}

interface LanguageCopy {
  title: string;
  label: string;
  hintAi: string;
  hintNoAi: string;
}

const COPY: Record<SupportedLocale, LanguageCopy> = {
  en: {
    title: "General",
    label: "Interface & AI language",
    hintAi: "Missing AI summaries are generated in the background after you switch.",
    hintNoAi: "Until AI is configured, items show cached summaries or their original descriptions.",
  },
  "zh-TW": {
    title: "一般",
    label: "介面與 AI 語言",
    hintAi: "切換後會在背景補齊尚未產生的 AI 摘要。",
    hintNoAi: "設定 AI 之前，項目會顯示該語系快取或原文描述。",
  },
  "zh-CN": {
    title: "常规",
    label: "界面与 AI 语言",
    hintAi: "切换后会在后台补齐尚未生成的 AI 摘要。",
    hintNoAi: "配置 AI 之前，项目会显示该语系缓存或原文描述。",
  },
  ja: {
    title: "一般",
    label: "表示と AI の言語",
    hintAi: "切り替え後、未生成の AI 要約はバックグラウンドで作成されます。",
    hintNoAi: "AI を設定するまでは、キャッシュ済みの要約または原文の説明を表示します。",
  },
  ko: {
    title: "일반",
    label: "인터페이스 및 AI 언어",
    hintAi: "전환하면 아직 없는 AI 요약을 백그라운드에서 생성합니다.",
    hintNoAi: "AI를 설정하기 전에는 해당 언어 캐시 또는 원문 설명을 표시합니다.",
  },
};

export function LanguageBand({ locale, llmEnabled, onSetUiLanguage, children }: LanguageBandProps) {
  const copy = COPY[locale];
  return (
    <SettingsGroup title={copy.title}>
      <SettingsRow
        label={copy.label}
        htmlFor="settings-language-select"
        desc={llmEnabled ? copy.hintAi : copy.hintNoAi}
      >
        <SelectField
          id="settings-language-select"
          data-testid="settings-language"
          value={locale}
          onChange={(e) => onSetUiLanguage(e.target.value as SupportedLocale)}
        >
          {LOCALE_OPTIONS.map((opt) => (
            <option key={opt.code} value={opt.code}>
              {opt.label}
            </option>
          ))}
        </SelectField>
      </SettingsRow>
      {children}
    </SettingsGroup>
  );
}
