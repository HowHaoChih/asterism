import {
  REFLECTION_COPY,
  type MemoryBoost,
  type SupportedLocale,
  type TasteMemory,
  type TastePreference,
} from "@asterism/core";

/**
 * The demo snapshot is written in Traditional Chinese and its text is part of the demo
 * fingerprint, so it is translated only where it is shown. Stored data never changes.
 *
 * Callers use these functions in demo mode only. Text that is not the built-in wording, such as
 * a note or rule of the user, is returned as it is.
 */
type Translations = Record<Exclude<SupportedLocale, "zh-TW">, string>;

/** Keyed by the exact text in the snapshot. "browser-use / ArchiveBox" reads the same everywhere. */
const DEMO_NOTES = new Map<string, Translations>([
  [
    "devtools 品味標竿",
    {
      en: "A benchmark for devtools taste",
      "zh-CN": "devtools 品味标杆",
      ja: "開発ツール選びのお手本",
      ko: "개발 도구 안목의 기준",
    },
  ],
  [
    "中文圈工具選品，寶藏型",
    {
      en: "Hidden-gem tool picks from the Chinese-speaking community",
      "zh-CN": "中文圈工具选品，宝藏型",
      ja: "中国語圏の隠れた名ツールを発掘",
      ko: "중화권의 숨은 보석 같은 도구 추천",
    },
  ],
  [
    "開源與自架生態",
    {
      en: "Open source and self-hosting",
      "zh-CN": "开源与自托管生态",
      ja: "オープンソースとセルフホスト",
      ko: "오픈소스와 셀프 호스팅 생태계",
    },
  ],
  [
    "BabyAGI 作者，Agent 圈早期玩家",
    {
      en: "BabyAGI author, early agent builder",
      "zh-CN": "BabyAGI 作者，Agent 圈早期玩家",
      ja: "BabyAGI の作者、エージェント分野の先駆者",
      ko: "BabyAGI 제작자, 에이전트 분야의 초기 개척자",
    },
  ],
  [
    "Agent 工具鏈",
    {
      en: "Agent toolchain",
      "zh-CN": "Agent 工具链",
      ja: "エージェント向けツールチェーン",
      ko: "에이전트 툴체인",
    },
  ],
  [
    "MCP 生態",
    {
      en: "MCP ecosystem",
      "zh-CN": "MCP 生态",
      ja: "MCP エコシステム",
      ko: "MCP 생태계",
    },
  ],
  [
    "開源模型與部署",
    {
      en: "Open models and deployment",
      "zh-CN": "开源模型与部署",
      ja: "オープンモデルとデプロイ",
      ko: "오픈 모델과 배포",
    },
  ],
  [
    "範例資料：已忽略的候選人物",
    {
      en: "Sample data: a dismissed suggestion",
      "zh-CN": "示例数据：已忽略的候选人物",
      ja: "サンプルデータ：非表示にした候補",
      ko: "예시 데이터: 숨긴 추천 인물",
    },
  ],
]);

const DEMO_MANUAL_RULE = {
  id: "demo-pref-lightweight",
  label: "偏好輕量、低資源佔用的本機工具",
  translations: {
    en: "Lightweight local tools with a small footprint",
    "zh-CN": "偏好轻量、低资源占用的本地工具",
    ja: "軽量で省リソースなローカルツール",
    ko: "가볍고 리소스를 적게 쓰는 로컬 도구",
  } satisfies Translations,
};

const DEMO_SUMMARY =
  /^根據 (\d+) 個收藏與收錄紀錄，你的主軸集中在 (.+)，特別關注 (.+) 方向的開源專案。$/;

/** The built-in note of a demo curator, or the reason of the dismissed sample, in `locale`. */
export function localizeDemoNote(note: string, locale: SupportedLocale): string {
  return locale === "zh-TW" ? note : (DEMO_NOTES.get(note)?.[locale] ?? note);
}

/** The label of a built-in demo taste rule in `locale`. */
export function localizeDemoRule(
  rule: Pick<TastePreference, "id" | "label" | "origin" | "keywords">,
  locale: SupportedLocale,
): string {
  if (locale === "zh-TW") return rule.label;
  if (rule.id === DEMO_MANUAL_RULE.id && rule.label === DEMO_MANUAL_RULE.label) {
    return DEMO_MANUAL_RULE.translations[locale];
  }
  const topic = rule.keywords[0];
  if (
    topic &&
    rule.origin === "agent" &&
    rule.id === `auto-topic-${topic}` &&
    rule.label === REFLECTION_COPY["zh-TW"].topicLabel(topic)
  ) {
    return REFLECTION_COPY[locale].topicLabel(topic);
  }
  return rule.label;
}

/**
 * A taste-rule boost with its built-in demo labels in `locale`. A boost carries labels only, so
 * a label that a rule of the user shares stays as it is.
 */
export function localizeDemoBoost(
  boost: MemoryBoost,
  rules: readonly TastePreference[],
  locale: SupportedLocale,
): MemoryBoost {
  if (locale === "zh-TW") return boost;
  const labels = boost.labels.map((label) => {
    const shown = new Set(
      rules.filter((rule) => rule.label === label).map((rule) => localizeDemoRule(rule, locale)),
    );
    return shown.size === 1 ? [...shown][0] : label;
  });
  return { ...boost, labels };
}

/** The locally written summary above the demo taste rules in `locale`. */
export function localizeDemoTasteSummary(
  memory: Pick<TasteMemory, "summary" | "source">,
  locale: SupportedLocale,
): string {
  const match = memory.source === "heuristic" ? DEMO_SUMMARY.exec(memory.summary) : null;
  if (locale === "zh-TW" || !match) return memory.summary;
  const copy = REFLECTION_COPY[locale];
  const list = (text: string) => text.split(REFLECTION_COPY["zh-TW"].listSep).join(copy.listSep);
  return copy.summaryWithTopics(Number(match[1]), list(match[2]), list(match[3]));
}
