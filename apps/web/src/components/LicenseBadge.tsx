/**
 * A micro badge naming how much a license asks of whoever reuses the code.
 *
 * Meaning never rests on colour: every badge spells its tier out, carries a glyph
 * of its own, and explains the obligation in its tooltip. Colours come from the
 * theme tokens, so the badge follows the light and dark themes by itself.
 * Everything is rendered as plain text.
 */

export type LicenseTier =
  | "permissive"
  | "weak_copyleft"
  | "strong_copyleft"
  | "source_available"
  | "unknown";

/** From the fewest obligations to the least certain. */
export const LICENSE_TIERS: readonly LicenseTier[] = [
  "permissive",
  "weak_copyleft",
  "strong_copyleft",
  "source_available",
  "unknown",
];

export type LicenseBadgeLocale = "zh-TW" | "zh-CN" | "en" | "ja" | "ko";

export const LICENSE_BADGE_LOCALES: readonly LicenseBadgeLocale[] = [
  "zh-TW",
  "zh-CN",
  "en",
  "ja",
  "ko",
];

export interface LicenseTierCopy {
  label: string;
  /** One sentence on what the tier asks for; shown in the tooltip. */
  hint: string;
}

export const LICENSE_BADGE_COPY: Record<
  LicenseBadgeLocale,
  Record<LicenseTier, LicenseTierCopy>
> = {
  "zh-TW": {
    permissive: { label: "寬鬆授權", hint: "可自由使用、修改與商用，通常只需保留著作權聲明。" },
    weak_copyleft: { label: "弱著佐權", hint: "修改過的部分須以相同條款公開，通常可與閉源程式搭配使用。" },
    strong_copyleft: { label: "強著佐權", hint: "散布衍生作品時，須以相同條款公開完整原始碼。" },
    source_available: { label: "僅公開原始碼", hint: "原始碼可供檢視，但商用或託管可能受限，不屬於開源授權。" },
    unknown: { label: "授權不明", hint: "未偵測到可辨識的授權，使用前請先向作者確認。" },
  },
  "zh-CN": {
    permissive: { label: "宽松许可", hint: "可自由使用、修改和商用，通常只需保留版权声明。" },
    weak_copyleft: { label: "弱著佐权", hint: "修改过的部分须以相同条款公开，通常可与闭源代码搭配使用。" },
    strong_copyleft: { label: "强著佐权", hint: "分发衍生作品时，须以相同条款公开完整源代码。" },
    source_available: { label: "仅公开源码", hint: "源代码可供查看，但商用或托管可能受限，不属于开源许可。" },
    unknown: { label: "许可不明", hint: "未检测到可识别的许可证，使用前请先向作者确认。" },
  },
  en: {
    permissive: {
      label: "Permissive",
      hint: "Free to use, modify and sell; usually only the copyright notice must stay.",
    },
    weak_copyleft: {
      label: "Weak copyleft",
      hint: "Changes to the licensed code stay under the same terms; it can usually sit beside closed-source code.",
    },
    strong_copyleft: {
      label: "Strong copyleft",
      hint: "Distributed derivatives must publish their full source under the same terms.",
    },
    source_available: {
      label: "Source available",
      hint: "The source can be read, but commercial or hosted use may be restricted. Not an open-source license.",
    },
    unknown: {
      label: "Unknown license",
      hint: "No recognisable license was found. Check with the author before using it.",
    },
  },
  ja: {
    permissive: {
      label: "寛容型",
      hint: "自由に利用・改変・商用利用できます。通常は著作権表示を残すだけで済みます。",
    },
    weak_copyleft: {
      label: "弱いコピーレフト",
      hint: "改変した部分は同じ条件で公開が必要です。通常はクローズドなコードと併用できます。",
    },
    strong_copyleft: {
      label: "強いコピーレフト",
      hint: "派生物を配布する場合は、同じ条件で全ソースコードの公開が必要です。",
    },
    source_available: {
      label: "ソース公開のみ",
      hint: "ソースは閲覧できますが、商用やホスティングが制限される場合があります。オープンソースではありません。",
    },
    unknown: {
      label: "ライセンス不明",
      hint: "識別できるライセンスが見つかりません。利用前に作者へ確認してください。",
    },
  },
  ko: {
    permissive: {
      label: "허용적",
      hint: "자유롭게 사용, 수정, 상업적 이용이 가능하며 보통 저작권 고지만 유지하면 됩니다.",
    },
    weak_copyleft: {
      label: "약한 카피레프트",
      hint: "수정한 부분은 같은 조건으로 공개해야 하며, 보통 비공개 코드와 함께 쓸 수 있습니다.",
    },
    strong_copyleft: {
      label: "강한 카피레프트",
      hint: "파생물을 배포할 때 전체 소스 코드를 같은 조건으로 공개해야 합니다.",
    },
    source_available: {
      label: "소스 공개 전용",
      hint: "소스는 볼 수 있지만 상업적 이용이나 호스팅이 제한될 수 있습니다. 오픈소스 라이선스가 아닙니다.",
    },
    unknown: {
      label: "라이선스 불명",
      hint: "식별할 수 있는 라이선스가 없습니다. 사용하기 전에 작성자에게 확인하세요.",
    },
  },
};

/** Theme tokens of every tier; each pairing meets WCAG AA in both themes. */
export const LICENSE_TIER_TONES: Record<LicenseTier, { ink: string; background: string }> = {
  permissive: { ink: "--status-ok", background: "--status-ok-soft" },
  weak_copyleft: { ink: "--signal-accent", background: "--signal-accent-soft" },
  strong_copyleft: { ink: "--status-warn", background: "--status-warn-soft" },
  source_available: { ink: "--status-danger", background: "--status-danger-soft" },
  unknown: { ink: "--ink-secondary", background: "--surface-active" },
};

/** Unknown locales fall back to English. */
export function resolveLicenseBadgeLocale(locale?: string | null): LicenseBadgeLocale {
  return LICENSE_BADGE_LOCALES.find((known) => known === locale) ?? "en";
}

/** Anything that is not a known tier is honestly reported as unknown. */
export function resolveLicenseTier(tier?: string | null): LicenseTier {
  return LICENSE_TIERS.find((known) => known === tier) ?? "unknown";
}

/** The SPDX id worth showing; GitHub and SPDX placeholders say nothing to a reader. */
function displayLicense(license?: string | null): string {
  const text = typeof license === "string" ? license.trim() : "";
  return /^(noassertion|none|other)$/i.test(text) ? "" : text;
}

/** One shape per tier: the fuller the ring, the more the license asks for. */
function TierGlyph({ tier }: { tier: LicenseTier }) {
  return (
    <svg
      aria-hidden="true"
      data-glyph={tier}
      width={9}
      height={9}
      viewBox="0 0 10 10"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.4}
      className="shrink-0"
    >
      {tier === "source_available" ? (
        <path d="M5 1 9 5 5 9 1 5Z" strokeLinejoin="round" />
      ) : (
        <circle cx={5} cy={5} r={4} strokeDasharray={tier === "unknown" ? "2 2.19" : undefined} />
      )}
      {tier === "weak_copyleft" ? <path d="M5 1a4 4 0 0 1 0 8Z" fill="currentColor" /> : null}
      {tier === "strong_copyleft" ? <circle cx={5} cy={5} r={4} fill="currentColor" /> : null}
    </svg>
  );
}

export interface LicenseBadgeProps {
  /** Anything outside the five tiers is shown as unknown. */
  tier: LicenseTier | (string & {}) | null | undefined;
  /** SPDX id such as "MIT"; shown before the tier when it is known. */
  license?: string | null;
  locale?: string;
  className?: string;
}

export function LicenseBadge({ tier, license, locale, className }: LicenseBadgeProps) {
  const known = resolveLicenseTier(tier);
  const { label, hint } = LICENSE_BADGE_COPY[resolveLicenseBadgeLocale(locale)][known];
  const tone = LICENSE_TIER_TONES[known];
  const id = displayLicense(license);

  return (
    <span
      data-testid="license-badge"
      data-tier={known}
      title={`${id ? `${id} · ` : ""}${label}\n${hint}`}
      className={`inline-flex max-w-full items-center gap-1 whitespace-nowrap rounded-[var(--radius-xs)] px-1.5 py-[3px] text-[11px] font-medium leading-[1.1]${
        className ? ` ${className}` : ""
      }`}
      style={{ color: `var(${tone.ink})`, backgroundColor: `var(${tone.background})` }}
    >
      <TierGlyph tier={known} />
      {id ? (
        <>
          <span className="min-w-0 truncate">{id}</span>
          <span aria-hidden="true">·</span>
        </>
      ) : null}
      <span className="shrink-0">{label}</span>
    </span>
  );
}

export default LicenseBadge;
