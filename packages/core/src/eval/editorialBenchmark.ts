/**
 * Offline editorial checks for triage briefs. Pure and deterministic. The phrase lists are
 * deliberately independent of the production filler filter, so a gap there still shows up here.
 */
import type { SupportedLocale } from "../i18n.ts";
import type { Repo, TriageBrief } from "../types.ts";

export type EditorialIssueCode =
  | "empty_field"
  | "filler"
  | "weak_lead"
  | "repeated_bullet"
  | "wrong_language"
  | "wrong_vocabulary"
  | "leaked_markup"
  | "archived_not_flagged";

export interface EditorialIssue {
  code: EditorialIssueCode;
  field: string;
  text: string;
}

const BANNED = [
  "這是一個開源",
  "这是一个开源",
  "值得關注",
  "值得关注",
  "提供豐富",
  "提供丰富",
  "引起廣泛",
  "引起广泛",
  "worth watching",
  "rich features",
  "widespread attention",
  "注目に値する",
  "豊富な機能を提供",
  "주목할 만한",
  "풍부한 기능을 제공",
];

const WEAK_LEAD = /^(?:[這这]是一|this is an? |it is an? |これは|이것은)/i;

/** Terms that read as the other Chinese variant. Simplified-only characters are listed separately. */
const MAINLAND_TERMS = /項目|軟件|代碼|默認|質量|兼容|社區|開源庫|倉庫|数据|软件|项目|许可证/;
const TAIWAN_TERMS = /專案|軟體|程式|預設|效能|社群|儲存庫|授權條款/;

const EXPECTED_SCRIPT: Record<SupportedLocale, RegExp> = {
  "zh-TW": /[\u4e00-\u9fff]/,
  "zh-CN": /[\u4e00-\u9fff]/,
  en: /[a-z]/i,
  ja: /[\u3040-\u30ff]/,
  ko: /[\uac00-\ud7af]/,
};

/** Quoted titles and READMEs keep their source language, so they are not judged. */
const withoutQuotes = (text: string): string => text.replace(/「[^」]*」|“[^”]*”|"[^"]*"/g, "");

export function reviewBrief(brief: TriageBrief, locale: SupportedLocale, repo?: Repo): EditorialIssue[] {
  const issues: EditorialIssue[] = [];
  const add = (code: EditorialIssueCode, field: string, text: string) => issues.push({ code, field, text });

  const fields: Array<[string, string]> = [
    ["oneLiner", brief.oneLiner],
    ["healthSignal", brief.healthSignal],
    ...brief.highlights.map((h, i): [string, string] => [`highlights[${i}]`, h]),
  ];
  if (brief.whyTrending !== undefined) fields.push(["whyTrending", brief.whyTrending]);
  if (brief.libraryComparison !== null) fields.push(["libraryComparison", brief.libraryComparison]);
  if (brief.highlights.length === 0) add("empty_field", "highlights", "");

  for (const [field, text] of fields) {
    if (!text.trim()) add("empty_field", field, text);
    if (BANNED.some((phrase) => text.toLowerCase().includes(phrase))) add("filler", field, text);
    if (WEAK_LEAD.test(text)) add("weak_lead", field, text);
    if (/<\/?think>|```|\[object Object\]|\bundefined\b|\bNaN\b/i.test(text)) add("leaked_markup", field, text);
    // The heuristic one-liner is the author's own description and keeps its language.
    if (field === "oneLiner" && brief.mode === "heuristic") continue;
    const own = withoutQuotes(text);
    if (!EXPECTED_SCRIPT[locale].test(own)) add("wrong_language", field, text);
    if (locale === "en" && /[\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]/.test(own)) add("wrong_language", field, text);
    if (locale === "zh-TW" && MAINLAND_TERMS.test(own)) add("wrong_vocabulary", field, text);
    if (locale === "zh-CN" && TAIWAN_TERMS.test(own)) add("wrong_vocabulary", field, text);
  }

  const keys = brief.highlights.map((h) => h.toLowerCase().replace(/\s+/g, ""));
  if (new Set(keys).size !== keys.length) add("repeated_bullet", "highlights", brief.highlights.join(" | "));
  if (repo?.archived && brief.verdict !== "caution") add("archived_not_flagged", "verdict", brief.verdict);
  return issues;
}

