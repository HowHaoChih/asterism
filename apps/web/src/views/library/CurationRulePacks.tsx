import { useMemo } from "react";
import {
  getBuiltinCurationRulePacks,
  lintCurationRules,
  MAX_CURATION_RULES,
  mergeRulePackIntoRules,
  type CurationRule,
  type SupportedLocale,
} from "@asterism/core";
import { RulePackPickerPanel } from "../../components/RulePackPickerPanel";

type PackGroup = "ai" | "systems" | "apps" | "library";

/** Every pack has a category of its own; a filter needs broader ones. */
const GROUP_OF_PACK: Record<string, PackGroup> = {
  "ai-agents-llm": "ai",
  "python-data-ml": "ai",
  "rust-systems": "systems",
  "devops-infra": "systems",
  "local-first-databases": "systems",
  "security-auditing": "systems",
  "go-cloud-native": "systems",
  "cli-terminal": "systems",
  "frontend-ui": "apps",
  "mobile-cross-platform": "apps",
  "learning-awesome-lists": "library",
  "stale-archived-hygiene": "library",
};

interface Copy {
  groups: Record<PackGroup, string>;
  installed: (pack: string, count: string) => string;
  full: (max: string) => string;
}

const COPY: Record<SupportedLocale, Copy> = {
  en: {
    groups: { ai: "AI & data", systems: "Systems & infrastructure", apps: "Web & mobile", library: "Learning & cleanup" },
    installed: (pack, count) =>
      `Installed “${pack}”. New rules: ${count}. Preview them under My rules, then apply.`,
    full: (max) => `There is no room for this pack: the limit is ${max} rules. Delete some rules first.`,
  },
  "zh-TW": {
    groups: { ai: "AI 與資料", systems: "系統與基礎設施", apps: "網頁與行動", library: "學習與整理" },
    installed: (pack, count) => `已安裝「${pack}」，新增 ${count} 條規則。請到「我的規則」預覽後再套用。`,
    full: (max) => `放不下這組規則包：規則上限為 ${max} 條，請先刪除一些規則。`,
  },
  "zh-CN": {
    groups: { ai: "AI 与数据", systems: "系统与基础设施", apps: "网页与移动", library: "学习与整理" },
    installed: (pack, count) => `已安装「${pack}」，新增 ${count} 条规则。请到「我的规则」预览后再应用。`,
    full: (max) => `放不下这组规则包：规则上限为 ${max} 条，请先删除一些规则。`,
  },
  ja: {
    groups: { ai: "AI とデータ", systems: "システムとインフラ", apps: "Web とモバイル", library: "学習と整理" },
    installed: (pack, count) =>
      `「${pack}」を導入し、ルールを ${count} 件追加しました。「マイルール」で確認してから適用してください。`,
    full: (max) => `ルールの上限は ${max} 件のため、このパックは追加できません。先にルールを削除してください。`,
  },
  ko: {
    groups: { ai: "AI와 데이터", systems: "시스템과 인프라", apps: "웹과 모바일", library: "학습과 정리" },
    installed: (pack, count) =>
      `‘${pack}’ 팩을 설치했습니다. 새 규칙 ${count}개를 ‘내 규칙’에서 확인한 뒤 적용하세요.`,
    full: (max) => `규칙은 최대 ${max}개까지라 이 팩을 추가할 수 없습니다. 먼저 규칙을 삭제하세요.`,
  },
};

interface CurationRulePacksProps {
  locale: SupportedLocale;
  /** Every rule of the dialog, built-in ones included. */
  rules: readonly CurationRule[];
  ruleName: (rule: CurationRule) => string;
  /** Receives the new rules, or null when nothing changed, and what to tell the user. */
  onInstall: (rules: CurationRule[] | null, message: string) => void;
  onFocusRule: (ruleId: string) => void;
}

/** Connects the rule pack picker and the rule health check to the rules of the library. */
export function CurationRulePacks({
  locale,
  rules,
  ruleName,
  onInstall,
  onFocusRule,
}: CurationRulePacksProps) {
  const copy = COPY[locale];
  const packs = useMemo(() => {
    const known = new Set(rules.map((rule) => rule.id));
    return getBuiltinCurationRulePacks(locale).map(({ id, category, name, description, rules }) => {
      const group = GROUP_OF_PACK[id];
      return {
        id,
        category: group ? COPY[locale].groups[group] : category,
        name,
        description,
        ruleCount: rules.length,
        installed: rules.every((rule) => known.has(rule.id)),
      };
    });
  }, [locale, rules]);

  const names = new Map(rules.map((rule) => [rule.id, ruleName(rule)]));
  // The linter only knows the ids, which mean nothing to the user.
  const issues = lintCurationRules(rules, locale).map((issue) => ({
    ...issue,
    ruleName: names.get(issue.ruleId),
    message: issue.message.replace(
      /(["「])([^"」]+)(["」])/g,
      (quoted, open: string, id: string, close: string) =>
        names.has(id) ? open + names.get(id) + close : quoted,
    ),
  }));

  const install = (packId: string) => {
    const { nextRules, addedCount } = mergeRulePackIntoRules(rules, packId, locale);
    if (nextRules.length > MAX_CURATION_RULES) {
      onInstall(null, copy.full(MAX_CURATION_RULES.toLocaleString(locale)));
      return;
    }
    const name = packs.find((pack) => pack.id === packId)?.name ?? packId;
    onInstall(nextRules, copy.installed(name, addedCount.toLocaleString(locale)));
  };

  return (
    <RulePackPickerPanel
      packs={packs}
      lintIssues={issues}
      locale={locale}
      onInstallPack={install}
      onFocusRule={onFocusRule}
    />
  );
}
