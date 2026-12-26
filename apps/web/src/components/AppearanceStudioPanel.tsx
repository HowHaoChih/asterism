import { useId, useRef, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { normalizeLocale, type SupportedLocale } from "@asterism/core";
import { Check } from "@phosphor-icons/react";
import {
  ACCENT_PALETTES,
  ACCENT_PALETTE_ORDER,
  DEFAULT_APPEARANCE_PREFERENCES,
  FONT_SCALE_ORDER,
  FONT_SCALE_VALUES,
  FONT_SIZE_COPY,
  MOTION_ORDER,
  accentCssVariables,
  normalizeAppearancePreferences,
  type AccentPaletteId,
  type AppearancePreferences,
  type AppearanceTheme,
  type FontScalePreset,
  type MotionPreference,
} from "../lib/appearancePreferences";
import { SETTING, SETTING_DESC, SETTING_LABEL } from "../lib/settingsSearch";

/* ============================================================================
 * AppearanceStudioPanel: accent, reading size and motion, with a live preview of both themes.
 *
 * Fully controlled. It neither stores nor applies anything: the owner passes `value` and
 * handles `onChange` with the helpers of lib/appearancePreferences.
 * ========================================================================== */

export interface AppearanceStudioPanelProps {
  value: AppearancePreferences;
  /** Marks the preview of the theme in use. */
  resolvedTheme?: AppearanceTheme;
  locale?: string;
  onChange: (next: AppearancePreferences) => void;
  /** Without it, the reset button calls `onChange` with the defaults. */
  onReset?: () => void;
  className?: string;
}

export interface AppearanceStudioCopy {
  title: string;
  description: string;
  accent: string;
  accents: Record<AccentPaletteId, string>;
  fontScale: string;
  fontScales: Record<FontScalePreset, string>;
  motion: string;
  motions: Record<MotionPreference, string>;
  motionHint: string;
  preview: string;
  themes: Record<AppearanceTheme, string>;
  inUse: string;
  sampleTag: string;
  sampleBody: string;
  sampleLink: string;
  sampleAction: string;
  reset: string;
}

export const APPEARANCE_STUDIO_COPY: Record<SupportedLocale, AppearanceStudioCopy> = {
  "zh-TW": {
    title: "外觀",
    description: "選擇強調色、字體大小與動態效果。",
    accent: "強調色",
    accents: { ink: "靜謐墨色", amber: "琥珀天文台", cobalt: "深空鈷藍", emerald: "森系翠綠", rose: "編輯部玫瑰" },
    fontScale: FONT_SIZE_COPY["zh-TW"].title,
    fontScales: FONT_SIZE_COPY["zh-TW"].names,
    motion: "動態效果",
    motions: { system: "跟隨系統", reduce: "降低動態" },
    motionHint: "「降低動態」會關閉介面的轉場效果。",
    preview: "預覽",
    themes: { dark: "深色", light: "淺色" },
    inUse: "使用中",
    sampleTag: "新發現",
    sampleBody: "三位你追蹤的開發者，這週都收藏了同一個專案。",
    sampleLink: "查看訊號",
    sampleAction: "加入收藏",
    reset: "恢復預設",
  },
  "zh-CN": {
    title: "外观",
    description: "选择强调色、字体大小与动态效果。",
    accent: "强调色",
    accents: { ink: "静谧墨色", amber: "琥珀天文台", cobalt: "深空钴蓝", emerald: "森系翠绿", rose: "编辑部玫瑰" },
    fontScale: FONT_SIZE_COPY["zh-CN"].title,
    fontScales: FONT_SIZE_COPY["zh-CN"].names,
    motion: "动态效果",
    motions: { system: "跟随系统", reduce: "减少动态" },
    motionHint: "“减少动态”会关闭界面的过渡效果。",
    preview: "预览",
    themes: { dark: "深色", light: "浅色" },
    inUse: "使用中",
    sampleTag: "新发现",
    sampleBody: "三位你关注的开发者，这周都收藏了同一个项目。",
    sampleLink: "查看信号",
    sampleAction: "加入收藏",
    reset: "恢复默认",
  },
  en: {
    title: "Appearance",
    description: "Choose an accent colour, a font size and how much moves.",
    accent: "Accent colour",
    accents: {
      ink: "Quiet ink",
      amber: "Observatory amber",
      cobalt: "Deep-space cobalt",
      emerald: "Forest emerald",
      rose: "Editorial rose",
    },
    fontScale: FONT_SIZE_COPY["en"].title,
    fontScales: FONT_SIZE_COPY["en"].names,
    motion: "Motion",
    motions: { system: "Match system", reduce: "Reduce motion" },
    motionHint: "Reduce motion turns off interface transitions.",
    preview: "Preview",
    themes: { dark: "Dark", light: "Light" },
    inUse: "In use",
    sampleTag: "New find",
    sampleBody: "Three developers you follow starred the same project this week.",
    sampleLink: "View signals",
    sampleAction: "Add to library",
    reset: "Restore defaults",
  },
  ja: {
    title: "外観",
    description: "アクセントカラー、文字サイズ、動きの量を選べます。",
    accent: "アクセントカラー",
    accents: {
      ink: "静かなインク",
      amber: "天文台アンバー",
      cobalt: "深宇宙コバルト",
      emerald: "森のエメラルド",
      rose: "編集部ローズ",
    },
    fontScale: FONT_SIZE_COPY["ja"].title,
    fontScales: FONT_SIZE_COPY["ja"].names,
    motion: "動き",
    motions: { system: "システムに合わせる", reduce: "動きを減らす" },
    motionHint: "「動きを減らす」を選ぶと、画面の切り替え効果がオフになります。",
    preview: "プレビュー",
    themes: { dark: "ダーク", light: "ライト" },
    inUse: "使用中",
    sampleTag: "新着",
    sampleBody: "フォロー中の開発者3人が、今週同じプロジェクトにスターを付けました。",
    sampleLink: "シグナルを見る",
    sampleAction: "ライブラリに追加",
    reset: "デフォルトに戻す",
  },
  ko: {
    title: "화면 스타일",
    description: "강조 색상, 글자 크기, 움직임 정도를 선택하세요.",
    accent: "강조 색상",
    accents: {
      ink: "차분한 잉크",
      amber: "천문대 앰버",
      cobalt: "심우주 코발트",
      emerald: "숲속 에메랄드",
      rose: "편집부 로즈",
    },
    fontScale: FONT_SIZE_COPY["ko"].title,
    fontScales: FONT_SIZE_COPY["ko"].names,
    motion: "움직임",
    motions: { system: "시스템 설정 따르기", reduce: "움직임 줄이기" },
    motionHint: "‘움직임 줄이기’를 선택하면 화면 전환 효과가 꺼집니다.",
    preview: "미리보기",
    themes: { dark: "다크", light: "라이트" },
    inUse: "사용 중",
    sampleTag: "새로운 발견",
    sampleBody: "팔로우하는 개발자 세 명이 이번 주에 같은 프로젝트에 스타를 눌렀습니다.",
    sampleLink: "시그널 보기",
    sampleAction: "라이브러리에 추가",
    reset: "기본값으로 되돌리기",
  },
};

/* -------------------------------------------------------------------------- */
/* Radio group                                                                 */
/* -------------------------------------------------------------------------- */

interface RadioChoiceGroupProps<T extends string> {
  label: string;
  hint?: string;
  options: readonly T[];
  value: T;
  onSelect: (next: T) => void;
  /** The visible text is the accessible name, so a choice never needs an aria-label. */
  renderOption: (option: T) => ReactNode;
  gridClassName: string;
  optionClassName?: (option: T, index: number) => string;
}

/** Arrow keys select and wrap, Home and End jump, and the group is a single tab stop. */
function RadioChoiceGroup<T extends string>({
  label,
  hint,
  options,
  value,
  onSelect,
  renderOption,
  gridClassName,
  optionClassName,
}: RadioChoiceGroupProps<T>) {
  const id = useId();
  const refs = useRef(new Map<T, HTMLButtonElement>());

  const select = (next: T) => {
    if (next !== value) onSelect(next);
  };

  const onKeyDown = (event: KeyboardEvent, option: T) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const at = options.indexOf(option);
    let to: number;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") to = (at + 1) % options.length;
    else if (event.key === "ArrowLeft" || event.key === "ArrowUp") to = (at - 1 + options.length) % options.length;
    else if (event.key === "Home") to = 0;
    else if (event.key === "End") to = options.length - 1;
    else return;
    event.preventDefault();
    refs.current.get(options[to])?.focus();
    select(options[to]);
  };

  return (
    <div {...SETTING} className="min-w-0">
      <h4 {...SETTING_LABEL} id={`${id}-label`} className="m-0 text-[13px] font-medium text-[var(--ink)]">
        {label}
      </h4>
      <div
        role="radiogroup"
        aria-labelledby={`${id}-label`}
        aria-describedby={hint ? `${id}-hint` : undefined}
        className={`mt-2 grid gap-2 ${gridClassName}`}
      >
        {options.map((option, index) => {
          const checked = option === value;
          return (
            <button
              key={option}
              ref={(el) => {
                if (el) refs.current.set(option, el);
                else refs.current.delete(option);
              }}
              type="button"
              role="radio"
              aria-checked={checked}
              tabIndex={checked ? 0 : -1}
              data-option={option}
              onClick={() => select(option)}
              onKeyDown={(event) => onKeyDown(event, option)}
              className={`btn-press flex min-h-11 min-w-0 cursor-pointer items-center gap-2 rounded-[var(--radius-sm)] border px-2.5 py-2 text-start text-[13px] leading-[1.35] [line-break:strict] [overflow-wrap:anywhere] ${optionClassName?.(option, index) ?? ""} ${
                checked
                  ? "border-[var(--ink)] bg-[var(--surface-active)] font-medium text-[var(--ink)]"
                  : "border-[var(--border-strong)] bg-transparent text-[var(--ink-secondary)] hover:text-[var(--ink)]"
              }`}
            >
              {renderOption(option)}
              {/* The slot is always there, so choosing an option never rewraps its label */}
              <span aria-hidden="true" className="ms-auto flex w-3.5 shrink-0 justify-center">
                {checked && <Check size={14} weight="bold" data-testid="appearance-check" />}
              </span>
            </button>
          );
        })}
      </div>
      {hint && (
        <p {...SETTING_DESC} id={`${id}-hint`} className="m-0 mt-2 text-[12px] leading-[1.5] text-[var(--ink-muted)]">
          {hint}
        </p>
      )}
    </div>
  );
}

/** One disc, two halves: the accent as it looks in the dark and in the light theme. */
function AccentSwatch({ accent }: { accent: AccentPaletteId }) {
  const { dark, light } = ACCENT_PALETTES[accent];
  return (
    <span
      aria-hidden="true"
      data-testid={`accent-swatch-${accent}`}
      className="h-5 w-5 shrink-0 rounded-full"
      style={{
        background: `linear-gradient(135deg, ${dark.accent} 50%, ${light.accent} 50%)`,
        boxShadow: "0 0 0 1px var(--border-strong)",
      }}
    />
  );
}

/* -------------------------------------------------------------------------- */
/* Preview                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * `data-theme` rescopes the design tokens to this card, so both themes show at once.
 * The controls are plain text: a preview must not add tab stops that do nothing.
 */
function PreviewCard({
  theme,
  value,
  copy,
  inUse,
}: {
  theme: AppearanceTheme;
  value: AppearancePreferences;
  copy: AppearanceStudioCopy;
  inUse: boolean;
}) {
  const size = (px: number) => `${px * FONT_SCALE_VALUES[value.fontScale]}px`;
  const transition = value.motion === "reduce" ? "none" : undefined;
  return (
    <figure
      data-theme={theme}
      data-testid={`appearance-preview-${theme}`}
      className="m-0 min-w-0 rounded-[var(--radius-md)] p-4"
      style={
        {
          ...accentCssVariables(value.accent, theme),
          background: "var(--surface)",
          color: "var(--ink)",
          boxShadow: "inset 0 0 0 1px var(--border-strong)",
        } as CSSProperties
      }
    >
      <figcaption className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--ink-muted)]">
        <span>{copy.themes[theme]}</span>
        {inUse && <span>{copy.inUse}</span>}
      </figcaption>
      <span
        className="mt-3 inline-block rounded-[var(--radius-xs)] px-1.5 py-0.5 font-medium"
        style={{ background: "var(--accent-soft)", color: "var(--accent)", fontSize: size(12), transition }}
      >
        {copy.sampleTag}
      </span>
      <p
        data-testid={`appearance-preview-body-${theme}`}
        className="m-0 mt-2 [overflow-wrap:anywhere]"
        style={{ fontSize: size(14), lineHeight: 1.6 }}
      >
        {copy.sampleBody}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <span
          data-testid={`appearance-preview-action-${theme}`}
          className="btn-primary pointer-events-none"
          style={{ fontSize: size(13), whiteSpace: "normal", transition }}
        >
          {copy.sampleAction}
        </span>
        <span
          className="underline underline-offset-4"
          style={{ color: "var(--accent)", fontSize: size(13), transition }}
        >
          {copy.sampleLink}
        </span>
      </div>
    </figure>
  );
}

/* -------------------------------------------------------------------------- */
/* Panel                                                                       */
/* -------------------------------------------------------------------------- */

export function AppearanceStudioPanel({
  value,
  resolvedTheme,
  locale,
  onChange,
  onReset,
  className,
}: AppearanceStudioPanelProps) {
  const titleId = useId();
  const lang = normalizeLocale(locale, "en");
  const copy = APPEARANCE_STUDIO_COPY[lang];
  // An unknown value would leave a group with no checked radio, and so without a tab stop.
  const current = normalizeAppearancePreferences(value);

  const reset = () => {
    if (onReset) onReset();
    else onChange({ ...DEFAULT_APPEARANCE_PREFERENCES });
  };

  return (
    <section
      {...SETTING}
      lang={lang}
      aria-labelledby={titleId}
      data-testid="appearance-studio"
      className={`settings-group min-w-0 ${className ?? ""}`.trim()}
    >
      <header className="mb-2 flex items-center justify-between gap-4">
        <div className="min-w-0">
          <h3 {...SETTING_LABEL} id={titleId} className="settings-subtitle">
            {copy.title}
          </h3>
          <p {...SETTING_DESC} className="m-0 mt-0.5 text-[12.5px] text-[var(--ink-muted)]">
            {copy.description}
          </p>
        </div>
        <button type="button" onClick={reset} className="btn-secondary shrink-0">
          {copy.reset}
        </button>
      </header>

      <div className="card-surface grid gap-6 p-4 sm:p-5">
        <RadioChoiceGroup
          label={copy.accent}
          options={ACCENT_PALETTE_ORDER}
          value={current.accent}
          onSelect={(accent) => onChange({ ...current, accent })}
          gridClassName="grid-cols-2 lg:grid-cols-6 min-[1680px]:!grid-cols-5"
          optionClassName={(_, index) =>
            `${index < 3 ? "lg:col-span-2" : "lg:col-span-3"} min-[1680px]:!col-span-1`
          }
          renderOption={(accent) => (
            <>
              <AccentSwatch accent={accent} />
              <span className="min-w-0">{copy.accents[accent]}</span>
            </>
          )}
        />
        <RadioChoiceGroup
          label={copy.fontScale}
          options={FONT_SCALE_ORDER}
          value={current.fontScale}
          onSelect={(fontScale) => onChange({ ...current, fontScale })}
          gridClassName="grid-cols-1 min-[420px]:grid-cols-2 lg:grid-cols-4"
          renderOption={(fontScale) => (
            <span className="min-w-0" style={{ fontSize: `${13 * FONT_SCALE_VALUES[fontScale]}px` }}>
              {copy.fontScales[fontScale]}
            </span>
          )}
        />
        <RadioChoiceGroup
          label={copy.motion}
          hint={copy.motionHint}
          options={MOTION_ORDER}
          value={current.motion}
          onSelect={(motion) => onChange({ ...current, motion })}
          gridClassName="grid-cols-2"
          renderOption={(motion) => <span className="min-w-0">{copy.motions[motion]}</span>}
        />
        <div className="min-w-0">
          <h4 className="m-0 text-[13px] font-medium text-[var(--ink)]">{copy.preview}</h4>
          <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {(["dark", "light"] as const).map((theme) => (
              <PreviewCard
                key={theme}
                theme={theme}
                value={current}
                copy={copy}
                inUse={theme === resolvedTheme}
              />
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
