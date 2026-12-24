import { Suspense, useDeferredValue, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { CaretDown, ListChecks, Package, PencilSimple, Plus, Trash } from "@phosphor-icons/react";
import {
  BUILTIN_CURATION_RULE_TEMPLATES,
  evaluateCurationRulesForRepo,
  MAX_CURATION_RULES,
  normalizeCurationRules,
  previewCurationRulesBatch,
  type CurationRule,
  type CurationRuleCondition,
  type CurationRuleContext,
  type CurationRuleRepo,
  type SupportedLocale,
} from "@asterism/core";
import { TabList, tabPanelProps } from "../../components/TabList";
import { lazyView } from "../../lib/lazyView";
import type { CurationRun } from "../../store/curationBatch";
import { cleanName } from "../../store/starCollections";
import { Switch } from "../settings/controls";
import { LibraryDialog } from "./LibraryDialog";
import type { LibraryEntry, StarManagerActions, Translate } from "./model";

const CurationRulePacks = lazyView(() =>
  import("./CurationRulePacks").then((m) => m.CurationRulePacks),
);

type DialogTab = "rules" | "packs";

const TAB_LABELS: Record<SupportedLocale, Record<DialogTab, string>> = {
  en: { rules: "My rules", packs: "Rule packs & health check" },
  "zh-TW": { rules: "我的規則", packs: "規則包市集與健康檢查" },
  "zh-CN": { rules: "我的规则", packs: "规则包市集与健康检查" },
  ja: { rules: "マイルール", packs: "ルールパックと健全性チェック" },
  ko: { rules: "내 규칙", packs: "규칙 팩 및 상태 점검" },
};

// ---------------------------------------------------------------------------
// Copy. Kept here, so the text loads with the dialog and not with every locale.
// ---------------------------------------------------------------------------

interface Copy {
  intro: string;
  rules: string;
  empty: string;
  matched: (matched: string, total: string) => string;
  pending: (tags: string, placements: string, repos: string) => string;
  nothing: string;
  hits: (count: string) => string;
  off: string;
  reviewOnly: string;
  upToDate: string;
  tag: string;
  list: string;
  samples: (rule: string) => string;
  more: (count: string) => string;
  apply: string;
  applied: (tags: string, placements: string, repos: string) => string;
  undo: string;
  undone: string;
  add: string;
  edit: (rule: string) => string;
  remove: (rule: string) => string;
  saved: string;
  form: {
    name: string;
    languages: string;
    keywords: string;
    minStars: string;
    tags: string;
    lists: string;
    hint: string;
    save: string;
    needName: string;
    needCondition: string;
    needAction: string;
    invalid: string;
  };
  cond: {
    except: string;
    language: string;
    topics: string;
    keywords: string;
    license: string;
    stars: string;
    curators: string;
    pushedWithin: (days: string) => string;
    pushedBefore: (days: string) => string;
    archived: string;
    notArchived: string;
    noLists: string;
  };
}

function englishTotals(tags: string, lists: string, repos: string): string {
  const count = (n: string, one: string, many: string) => `${n} ${n === "1" ? one : many}`;
  return `${count(tags, "tag", "tags")} and ${count(lists, "list entry", "list entries")} to ${count(repos, "repository", "repositories")}`;
}

const COPY: Record<SupportedLocale, Copy> = {
  en: {
    intro:
      "Rules only add tags and lists. Your existing tags, lists and notes stay as they are, and nothing is written until you apply.",
    rules: "Rules",
    empty: "Your library is empty. Matches appear here once it has repositories.",
    matched: (n, total) => `${n} of ${total} repositories match`,
    pending: (tags, lists, repos) => `Will add ${englishTotals(tags, lists, repos)}`,
    nothing: "Nothing new to add",
    hits: (n) => `${n} matched`,
    off: "Off",
    reviewOnly: "For review only; writes nothing",
    upToDate: "all present",
    tag: "Tag",
    list: "List",
    samples: (rule) => `Matching repositories: ${rule}`,
    more: (n) => `and ${n} more`,
    apply: "Apply",
    applied: (tags, lists, repos) => `Added ${englishTotals(tags, lists, repos)}.`,
    undo: "Undo",
    undone: "Undone. The added tags and list entries were removed.",
    add: "Add rule",
    edit: (rule) => `Edit rule: ${rule}`,
    remove: (rule) => `Delete rule: ${rule}`,
    saved: "Rules are saved on this device and included in backups.",
    form: {
      name: "Rule name",
      languages: "Languages",
      keywords: "Keywords",
      minStars: "Minimum stars",
      tags: "Add tags",
      lists: "Add to lists",
      hint: "Separate values with commas. Every condition you fill in must match; one value per field is enough.",
      save: "Save rule",
      needName: "Enter a rule name.",
      needCondition: "Enter a language, a keyword or a minimum number of stars.",
      needAction: "Enter at least one tag or list to add.",
      invalid: "This rule is not valid. Use shorter or fewer values, and a star count of 0 or more.",
    },
    cond: {
      except: "Anything except",
      language: "Language",
      topics: "Topics",
      keywords: "Keywords",
      license: "License",
      stars: "Stars",
      curators: "Curators",
      pushedWithin: (d) => `updated within ${d} days`,
      pushedBefore: (d) => `not updated for ${d} days`,
      archived: "archived",
      notArchived: "not archived",
      noLists: "no awesome lists",
    },
  },
  "zh-TW": {
    intro: "規則只會新增標籤與清單，不會更動你既有的標籤、清單和筆記；按下套用前不會寫入任何資料。",
    rules: "規則",
    empty: "館藏目前是空的，有專案後就會在這裡顯示命中結果。",
    matched: (n, total) => `${total} 個專案中命中 ${n} 個`,
    pending: (tags, lists, repos) => `將為 ${repos} 個專案新增 ${tags} 個標籤、${lists} 筆清單歸類`,
    nothing: "沒有需要新增的內容",
    hits: (n) => `命中 ${n} 個`,
    off: "已停用",
    reviewOnly: "僅供檢視，不會寫入",
    upToDate: "皆已具備",
    tag: "標籤",
    list: "清單",
    samples: (rule) => `命中的專案：${rule}`,
    more: (n) => `還有 ${n} 個`,
    apply: "套用",
    applied: (tags, lists, repos) => `已為 ${repos} 個專案新增 ${tags} 個標籤、${lists} 筆清單歸類。`,
    undo: "復原",
    undone: "已復原，剛才新增的標籤與清單歸類都已移除。",
    add: "新增規則",
    edit: (rule) => `編輯規則：${rule}`,
    remove: (rule) => `刪除規則：${rule}`,
    saved: "規則會儲存在這台裝置，並包含在備份中。",
    form: {
      name: "規則名稱",
      languages: "程式語言",
      keywords: "關鍵字",
      minStars: "最低星數",
      tags: "新增標籤",
      lists: "加入清單",
      hint: "多個值以逗號分隔。填寫的條件必須全部符合，同一欄符合其中一個值即可。",
      save: "儲存規則",
      needName: "請輸入規則名稱。",
      needCondition: "請至少填寫語言、關鍵字或最低星數其中一項。",
      needAction: "請至少填寫一個要新增的標籤或清單。",
      invalid: "規則無效。請縮短或減少填寫的值，星數須為 0 以上。",
    },
    cond: {
      except: "以下情況除外",
      language: "語言",
      topics: "主題",
      keywords: "關鍵字",
      license: "授權",
      stars: "星數",
      curators: "策展人",
      pushedWithin: (d) => `${d} 天內有更新`,
      pushedBefore: (d) => `超過 ${d} 天未更新`,
      archived: "已封存",
      notArchived: "未封存",
      noLists: "排除 Awesome 清單",
    },
  },
  "zh-CN": {
    intro: "规则只会新增标签和列表，不会改动你已有的标签、列表和笔记；点击应用前不会写入任何数据。",
    rules: "规则",
    empty: "收藏库目前是空的，有项目后就会在这里显示命中结果。",
    matched: (n, total) => `${total} 个项目中命中 ${n} 个`,
    pending: (tags, lists, repos) => `将为 ${repos} 个项目新增 ${tags} 个标签、${lists} 条列表归类`,
    nothing: "没有需要新增的内容",
    hits: (n) => `命中 ${n} 个`,
    off: "已停用",
    reviewOnly: "仅供查看，不会写入",
    upToDate: "均已具备",
    tag: "标签",
    list: "列表",
    samples: (rule) => `命中的项目：${rule}`,
    more: (n) => `还有 ${n} 个`,
    apply: "应用",
    applied: (tags, lists, repos) => `已为 ${repos} 个项目新增 ${tags} 个标签、${lists} 条列表归类。`,
    undo: "撤销",
    undone: "已撤销，刚才新增的标签和列表归类都已移除。",
    add: "新增规则",
    edit: (rule) => `编辑规则：${rule}`,
    remove: (rule) => `删除规则：${rule}`,
    saved: "规则会保存在此设备上，并包含在备份中。",
    form: {
      name: "规则名称",
      languages: "编程语言",
      keywords: "关键词",
      minStars: "最低星数",
      tags: "新增标签",
      lists: "加入列表",
      hint: "多个值用逗号分隔。填写的条件必须全部符合，同一栏符合其中一个值即可。",
      save: "保存规则",
      needName: "请输入规则名称。",
      needCondition: "请至少填写语言、关键词或最低星数中的一项。",
      needAction: "请至少填写一个要新增的标签或列表。",
      invalid: "规则无效。请缩短或减少填写的值，星数须为 0 或以上。",
    },
    cond: {
      except: "以下情况除外",
      language: "语言",
      topics: "主题",
      keywords: "关键词",
      license: "许可证",
      stars: "星数",
      curators: "策展人",
      pushedWithin: (d) => `${d} 天内有更新`,
      pushedBefore: (d) => `超过 ${d} 天未更新`,
      archived: "已归档",
      notArchived: "未归档",
      noLists: "排除 Awesome 列表",
    },
  },
  ja: {
    intro:
      "ルールはタグとリストを追加するだけです。既存のタグ、リスト、メモは変更されず、適用するまで何も書き込まれません。",
    rules: "ルール",
    empty: "ライブラリは空です。リポジトリが追加されると、ここに一致結果が表示されます。",
    matched: (n, total) => `${total} 件中 ${n} 件が一致`,
    pending: (tags, lists, repos) => `${repos} 件のリポジトリにタグ ${tags} 個、リスト登録 ${lists} 件を追加します`,
    nothing: "新しく追加するものはありません",
    hits: (n) => `${n} 件一致`,
    off: "オフ",
    reviewOnly: "確認用のみ、書き込みなし",
    upToDate: "すべて設定済み",
    tag: "タグ",
    list: "リスト",
    samples: (rule) => `一致したリポジトリ：${rule}`,
    more: (n) => `ほか ${n} 件`,
    apply: "適用",
    applied: (tags, lists, repos) => `${repos} 件のリポジトリにタグ ${tags} 個、リスト登録 ${lists} 件を追加しました。`,
    undo: "元に戻す",
    undone: "元に戻しました。追加したタグとリスト登録を削除しました。",
    add: "ルールを追加",
    edit: (rule) => `ルールを編集：${rule}`,
    remove: (rule) => `ルールを削除：${rule}`,
    saved: "ルールはこのデバイスに保存され、バックアップにも含まれます。",
    form: {
      name: "ルール名",
      languages: "言語",
      keywords: "キーワード",
      minStars: "最小スター数",
      tags: "追加するタグ",
      lists: "追加先リスト",
      hint: "複数の値はカンマで区切ります。入力した条件はすべて満たす必要があり、同じ欄ではどれか 1 つに一致すれば十分です。",
      save: "ルールを保存",
      needName: "ルール名を入力してください。",
      needCondition: "言語、キーワード、最小スター数のいずれかを入力してください。",
      needAction: "追加するタグまたはリストを 1 つ以上入力してください。",
      invalid: "ルールが無効です。値を短くするか減らし、スター数は 0 以上にしてください。",
    },
    cond: {
      except: "次に当てはまるものを除く",
      language: "言語",
      topics: "トピック",
      keywords: "キーワード",
      license: "ライセンス",
      stars: "スター",
      curators: "キュレーター",
      pushedWithin: (d) => `${d} 日以内に更新`,
      pushedBefore: (d) => `${d} 日以上更新なし`,
      archived: "アーカイブ済み",
      notArchived: "未アーカイブ",
      noLists: "Awesome リストを除く",
    },
  },
  ko: {
    intro:
      "규칙은 태그와 목록을 추가하기만 합니다. 기존 태그, 목록, 메모는 그대로 유지되며 적용하기 전에는 아무것도 기록되지 않습니다.",
    rules: "규칙",
    empty: "라이브러리가 비어 있습니다. 저장소가 추가되면 여기에 일치 결과가 표시됩니다.",
    matched: (n, total) => `저장소 ${total}개 중 ${n}개 일치`,
    pending: (tags, lists, repos) => `저장소 ${repos}개에 태그 ${tags}개, 목록 항목 ${lists}개를 추가합니다`,
    nothing: "새로 추가할 내용이 없습니다",
    hits: (n) => `${n}개 일치`,
    off: "꺼짐",
    reviewOnly: "검토용이며 기록하지 않음",
    upToDate: "모두 있음",
    tag: "태그",
    list: "목록",
    samples: (rule) => `일치하는 저장소: ${rule}`,
    more: (n) => `외 ${n}개`,
    apply: "적용",
    applied: (tags, lists, repos) => `저장소 ${repos}개에 태그 ${tags}개, 목록 항목 ${lists}개를 추가했습니다.`,
    undo: "실행 취소",
    undone: "실행을 취소했습니다. 추가한 태그와 목록 항목을 제거했습니다.",
    add: "규칙 추가",
    edit: (rule) => `규칙 편집: ${rule}`,
    remove: (rule) => `규칙 삭제: ${rule}`,
    saved: "규칙은 이 기기에 저장되며 백업에도 포함됩니다.",
    form: {
      name: "규칙 이름",
      languages: "언어",
      keywords: "키워드",
      minStars: "최소 스타 수",
      tags: "추가할 태그",
      lists: "추가할 목록",
      hint: "여러 값은 쉼표로 구분하세요. 입력한 조건은 모두 충족해야 하며, 한 칸에서는 값 하나만 일치하면 됩니다.",
      save: "규칙 저장",
      needName: "규칙 이름을 입력하세요.",
      needCondition: "언어, 키워드, 최소 스타 수 중 하나 이상을 입력하세요.",
      needAction: "추가할 태그나 목록을 하나 이상 입력하세요.",
      invalid: "올바르지 않은 규칙입니다. 값을 줄이고 스타 수는 0 이상으로 입력하세요.",
    },
    cond: {
      except: "다음에 해당하는 항목 제외",
      language: "언어",
      topics: "토픽",
      keywords: "키워드",
      license: "라이선스",
      stars: "스타",
      curators: "큐레이터",
      pushedWithin: (d) => `${d}일 이내 업데이트`,
      pushedBefore: (d) => `${d}일 이상 업데이트 없음`,
      archived: "보관됨",
      notArchived: "보관되지 않음",
      noLists: "Awesome 목록 제외",
    },
  },
};

/** The conditions in words, so nobody has to guess what a rule looks at. */
function describeConditions(
  conditions: CurationRuleCondition,
  { cond }: Copy,
  number: (value: number) => string,
): string {
  const parts: string[] = [];
  const values = (label: string, list?: string[]) => {
    if (list?.length) parts.push(`${label}: ${list.join(", ")}`);
  };
  values(cond.language, conditions.languages);
  values(cond.topics, conditions.topicsAny);
  if (conditions.topicsAll?.length) {
    parts.push(`${cond.topics}: ${conditions.topicsAll.join(" + ")}`);
  }
  values(cond.keywords, conditions.keywordsAny);
  values(cond.license, conditions.licenses);
  const { minStars, maxStars, minCurators, maxDaysSincePush, minDaysSincePush } = conditions;
  if (minCurators !== undefined) parts.push(`${cond.curators} ≥ ${number(minCurators)}`);
  if (minStars !== undefined) parts.push(`${cond.stars} ≥ ${number(minStars)}`);
  if (maxStars !== undefined) parts.push(`${cond.stars} ≤ ${number(maxStars)}`);
  if (maxDaysSincePush !== undefined) parts.push(cond.pushedWithin(number(maxDaysSincePush)));
  if (minDaysSincePush !== undefined) parts.push(cond.pushedBefore(number(minDaysSincePush)));
  if (conditions.archived !== undefined) {
    parts.push(conditions.archived ? cond.archived : cond.notArchived);
  }
  const text = conditions.negate ? `${cond.except}: ${parts.join(" + ")}` : parts.join(" · ");
  return conditions.excludeCuratedLists ? [text, cond.noLists].filter(Boolean).join(" · ") : text;
}

// ---------------------------------------------------------------------------
// Plan
// ---------------------------------------------------------------------------

const labelKey = (label: string) => cleanName(label).toLowerCase();

interface PlannedRepo {
  fullName: string;
  /** Only what the repository does not have yet. */
  tags: string[];
  lists: string[];
}

interface CurationPlan {
  repos: PlannedRepo[];
  tags: number;
  placements: number;
  /** New labels per rule. Rules may overlap, so these can add up to more than the totals. */
  byRule: Map<string, { tags: Map<string, number>; lists: Map<string, number> }>;
}

function toRuleRepo({ star }: LibraryEntry): CurationRuleRepo {
  const { fullName, description, language, topics, pushedAt, archived, stars } = star;
  return { fullName, description, language, topics, pushedAt, archived, stars };
}

function planCuration(
  entries: readonly LibraryEntry[],
  repos: readonly CurationRuleRepo[],
  rules: readonly CurationRule[],
  context: CurationRuleContext,
): CurationPlan {
  const enabled = rules.filter((rule) => rule.enabled);
  const byId = new Map(enabled.map((rule) => [rule.id, rule]));
  const plan: CurationPlan = {
    repos: [],
    tags: 0,
    placements: 0,
    byRule: new Map(enabled.map(({ id }) => [id, { tags: new Map(), lists: new Map() }])),
  };
  if (enabled.length === 0) return plan;
  const count = (counts: Map<string, number>, labels: string[] | undefined, owned: Set<string>) => {
    for (const label of labels ?? []) {
      if (!owned.has(labelKey(label))) counts.set(label, (counts.get(label) ?? 0) + 1);
    }
  };
  entries.forEach(({ star }, index) => {
    const result = evaluateCurationRulesForRepo(repos[index], enabled, context);
    if (result.matchedRuleIds.length === 0) return;
    const ownTags = new Set(star.tags.map(labelKey));
    const ownLists = new Set(star.collections.map((collection) => labelKey(collection.name)));
    for (const id of result.matchedRuleIds) {
      const counts = plan.byRule.get(id)!;
      const { actions } = byId.get(id)!;
      count(counts.tags, actions.addTags, ownTags);
      count(counts.lists, actions.addCollections, ownLists);
    }
    const tags = result.addTags.filter((tag) => !ownTags.has(labelKey(tag)));
    const lists = result.addCollections.filter((name) => !ownLists.has(labelKey(name)));
    if (tags.length + lists.length === 0) return;
    plan.repos.push({ fullName: star.fullName, tags, lists });
    plan.tags += tags.length;
    plan.placements += lists.length;
  });
  return plan;
}

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

const TEMPLATES = new Map(BUILTIN_CURATION_RULE_TEMPLATES.map((rule) => [rule.id, rule]));
const CUSTOM_ID = /^custom-(\d+)$/;

/**
 * The stored rules, with the built-in ones first and in their current wording: of those, only the
 * switch is the user's. Built-in rules that are not stored yet take whatever room is left.
 */
function resolveRules(stored: readonly CurationRule[] = []): CurationRule[] {
  const known = new Map(stored.map((rule) => [rule.id, rule]));
  let room = MAX_CURATION_RULES - stored.length;
  const builtins = normalizeCurationRules(BUILTIN_CURATION_RULE_TEMPLATES).flatMap((template) => {
    const own = known.get(template.id);
    if (own) return [{ ...template, enabled: own.enabled }];
    return room-- > 0 ? [template] : [];
  });
  return [...builtins, ...stored.filter((rule) => !TEMPLATES.has(rule.id))];
}

function splitValues(text: string): string[] {
  return text
    .split(/[,，、;；\n]/)
    .map(cleanName)
    .filter(Boolean);
}

/** The tag spelling of the rest of the app: lowercase, with hyphens for spaces. */
function toTag(text: string): string {
  return text.replace(/^#+\s*/, "").replace(/\s+/g, "-").toLowerCase();
}

interface RuleFormProps {
  copy: Copy;
  cancelLabel: string;
  /** The rule being edited; a new one otherwise. */
  rule?: CurationRule;
  newId: string;
  onSave: (rule: CurationRule) => void;
  onCancel: () => void;
}

function RuleForm({ copy, cancelLabel, rule, newId, onSave, onCancel }: RuleFormProps) {
  const { form } = copy;
  const id = useId();
  const [error, setError] = useState("");
  const [draft, setDraft] = useState(() => ({
    name: rule?.name ?? "",
    languages: rule?.conditions.languages?.join(", ") ?? "",
    keywords: rule?.conditions.keywordsAny?.join(", ") ?? "",
    minStars: rule?.conditions.minStars?.toString() ?? "",
    tags: rule?.actions.addTags?.join(", ") ?? "",
    lists: rule?.actions.addCollections?.join(", ") ?? "",
  }));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const name = cleanName(draft.name);
    const languages = splitValues(draft.languages);
    const keywordsAny = splitValues(draft.keywords);
    const minStars = draft.minStars.trim();
    const addTags = splitValues(draft.tags).map(toTag).filter(Boolean);
    const addCollections = splitValues(draft.lists);
    if (!name) return setError(form.needName);
    if (!languages.length && !keywordsAny.length && !minStars) return setError(form.needCondition);
    if (!addTags.length && !addCollections.length) return setError(form.needAction);
    const { languages: _l, keywordsAny: _k, minStars: _m, ...otherConditions } = rule?.conditions ?? {};
    const [saved] = normalizeCurationRules([
      {
        // An imported rule may use more than this form shows; dropping it would widen the rule.
        ...rule,
        id: rule?.id ?? newId,
        name,
        enabled: rule?.enabled ?? true,
        conditions: {
          ...otherConditions,
          ...(languages.length > 0 && { languages }),
          ...(keywordsAny.length > 0 && { keywordsAny }),
          ...(minStars && { minStars: Number(minStars) }),
        },
        actions: { ...rule?.actions, addTags, addCollections },
      },
    ]);
    // Labels that are too long are dropped by the engine; the user should hear about it.
    const kept = (saved?.actions.addTags?.length ?? 0) + (saved?.actions.addCollections?.length ?? 0);
    const wanted =
      new Set(addTags.map(labelKey)).size + new Set(addCollections.map(labelKey)).size;
    if (!saved || kept < wanted) return setError(form.invalid);
    onSave(saved);
  };

  const field = (key: keyof typeof draft, className = "") => (
    <div className={`min-w-0 ${className}`}>
      <label htmlFor={`${id}-${key}`} className="mb-1 block text-[12px] text-[var(--ink-secondary)]">
        {form[key]}
      </label>
      <input
        id={`${id}-${key}`}
        type={key === "minStars" ? "number" : "text"}
        min={key === "minStars" ? 0 : undefined}
        autoFocus={key === "name"}
        autoComplete="off"
        value={draft[key]}
        aria-describedby={error ? `${id}-error` : `${id}-hint`}
        onChange={(event) => {
          setError("");
          setDraft({ ...draft, [key]: event.target.value });
        }}
        className="field-input h-8 py-0 text-[13px]"
      />
    </div>
  );

  return (
    <form
      noValidate
      onSubmit={submit}
      aria-label={rule ? copy.edit(rule.name) : copy.add}
      data-testid="curation-rule-form"
      className="grid gap-3 py-3 sm:grid-cols-2"
    >
      {field("name", "sm:col-span-2")}
      {field("languages")}
      {field("keywords")}
      {field("minStars", "sm:col-span-2")}
      {field("tags")}
      {field("lists")}
      <p
        id={`${id}-hint`}
        className="m-0 text-[12px] leading-[1.5] text-[var(--ink-muted)] sm:col-span-2"
      >
        {form.hint}
      </p>
      {error && (
        <p
          id={`${id}-error`}
          role="alert"
          className="m-0 text-[12.5px] text-[var(--status-danger)] sm:col-span-2"
        >
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2 sm:col-span-2">
        <button type="button" onClick={onCancel} className="btn-ghost">
          {cancelLabel}
        </button>
        <button type="submit" className="btn-secondary">
          {form.save}
        </button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Dialog
// ---------------------------------------------------------------------------

export interface CurationRulesDialogProps {
  tr: Translate;
  locale: SupportedLocale;
  title: string;
  /** The whole library, whatever the list on screen shows. */
  entries: readonly LibraryEntry[];
  /** The rules in the store; none until the user changes one. */
  storedRules?: readonly CurationRule[];
  starManager: StarManagerActions;
  /** The last Apply that can still be undone. */
  run: CurationRun | null;
  onRunChange: (run: CurationRun | null) => void;
  onClose: () => void;
}

/** Shows what the auto-curation rules would add to the library, and adds it on request. */
export function CurationRulesDialog({
  tr,
  locale,
  title,
  entries,
  storedRules,
  starManager,
  run,
  onRunChange,
  onClose,
}: CurationRulesDialogProps) {
  const copy = COPY[locale];
  const number = (value: number) => value.toLocaleString(locale);
  const rules = useMemo(() => resolveRules(storedRules), [storedRules]);
  const [now] = useState(() => Date.now());
  /** Rule id, or "new". */
  const [editing, setEditing] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [undone, setUndone] = useState(false);
  const [tab, setTab] = useState<DialogTab>("rules");
  /** The result of the last pack installation. */
  const [notice, setNotice] = useState("");
  const listRef = useRef<HTMLUListElement>(null);
  const statusRef = useRef<HTMLParagraphElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const samplesId = useId();

  const repos = useMemo(() => entries.map(toRuleRepo), [entries]);
  const context = useMemo<CurationRuleContext>(
    () => ({
      now,
      curatorCounts: new Map(entries.map(({ star }) => [star.fullName, star.curators.length])),
    }),
    [entries, now],
  );
  const preview = useMemo(
    () => previewCurationRulesBatch(repos, rules, context),
    [context, repos, rules],
  );
  const previews = new Map(preview.rules.map((rule) => [rule.ruleId, rule]));
  // Looking at every repository takes longer than counting; switches must not wait for it.
  const inputs = useMemo(() => ({ entries, repos, rules, context }), [context, entries, repos, rules]);
  const settled = useDeferredValue(inputs);
  const plan = useMemo(
    () => planCuration(settled.entries, settled.repos, settled.rules, settled.context),
    [settled],
  );
  const ready = settled === inputs && plan.repos.length > 0;

  const setRules = starManager.setCurationRules;
  const ruleName = (rule: CurationRule) => TEMPLATES.get(rule.id)?.names[locale] ?? rule.name;
  const nextId = `custom-${
    Math.max(0, ...rules.map((rule) => Number(CUSTOM_ID.exec(rule.id)?.[1] ?? 0))) + 1
  }`;

  const closeForm = () => {
    setEditing(null);
    // The button is not rendered while the form for a new rule is open.
    requestAnimationFrame(() => addRef.current?.focus());
  };
  const apply = () => {
    if (!ready) return;
    setUndone(false);
    setNotice("");
    onRunChange(starManager.applyCuration(plan.repos));
    // Apply is disabled once nothing is left to add, and would drop the focus.
    statusRef.current?.focus();
  };
  const undo = () => {
    if (!run) return;
    // The button disappears together with the run.
    statusRef.current?.focus();
    starManager.undoCuration(run);
    setNotice("");
    setUndone(true);
    onRunChange(null);
  };

  const focusRule = (ruleId: string) => {
    setTab("rules");
    const index = rules.findIndex((rule) => rule.id === ruleId);
    // The list is hidden until the tab has changed.
    requestAnimationFrame(() => {
      const row = listRef.current?.children[index];
      row?.scrollIntoView?.({ block: "center" });
      row?.querySelector<HTMLElement>("input")?.focus({ preventScroll: true });
    });
  };

  const form = (rule?: CurationRule) => (
    <RuleForm
      key={rule?.id ?? "new"}
      copy={copy}
      cancelLabel={tr("library.cancel")}
      rule={rule}
      newId={nextId}
      onSave={(saved) => {
        setRules(rule ? rules.map((r) => (r.id === rule.id ? saved : r)) : [...rules, saved]);
        closeForm();
      }}
      onCancel={closeForm}
    />
  );

  /** The labels a rule adds, each with the number of repositories that do not have it yet. */
  const labels = (rule: CurationRule) => {
    const counts = plan.byRule.get(rule.id);
    const chip = (kind: string, name: string, count: number | undefined) => (
      <li
        key={`${kind}-${name}`}
        className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-[var(--radius-xs)] bg-[var(--surface-active)] px-2 py-0.5 text-[12px] text-[var(--ink-secondary)]"
      >
        <span className="shrink-0">{kind}</span>
        <span className="min-w-0 truncate font-medium text-[var(--ink)]" title={name}>
          {name}
        </span>
        {rule.enabled && (previews.get(rule.id)?.matchCount ?? 0) > 0 && (
          <span className="shrink-0 tabular">{count ? `+${number(count)}` : copy.upToDate}</span>
        )}
      </li>
    );
    const { addTags = [], addCollections = [] } = rule.actions;
    if (addTags.length + addCollections.length === 0) {
      return <p className="m-0 mt-1.5 text-[12px] text-[var(--ink-muted)]">{copy.reviewOnly}</p>;
    }
    return (
      <ul className="m-0 mt-1.5 flex list-none flex-wrap gap-1.5 p-0">
        {addTags.map((name) => chip(copy.tag, name, counts?.tags.get(name)))}
        {addCollections.map((name) => chip(copy.list, name, counts?.lists.get(name)))}
      </ul>
    );
  };

  return (
    <LibraryDialog
      tr={tr}
      title={title}
      testId="library-curation-dialog"
      maxWidth={680}
      onClose={onClose}
      footer={
        <>
          <p
            ref={statusRef}
            role="status"
            tabIndex={-1}
            data-testid="curation-status"
            className="m-0 mr-auto min-w-0 flex-1 basis-[160px] text-[12.5px] leading-[1.5] tabular text-[var(--ink-secondary)] outline-none"
          >
            {notice ||
              (run
                ? copy.applied(
                    number(run.totals.tags),
                    number(run.totals.placements),
                    number(run.totals.repos),
                  )
                : undone
                  ? copy.undone
                  : "")}
          </p>
          {tab === "rules" && run && (
            <button type="button" onClick={undo} className="btn-secondary">
              {copy.undo}
            </button>
          )}
          {/* Only next to the preview of what it would change. */}
          {tab === "rules" && (
            <button type="button" disabled={!ready} onClick={apply} className="btn-primary">
              {copy.apply}
            </button>
          )}
        </>
      }
    >
      <div className="mb-4 overflow-x-auto border-0 border-b border-solid border-[var(--divider)]">
        <TabList
          ariaLabel={title}
          activeId={tab}
          onSelect={setTab}
          panelIdPrefix="curation"
          className="flex w-max gap-4"
          items={[
            { id: "rules", label: TAB_LABELS[locale].rules, icon: <ListChecks size={14} /> },
            { id: "packs", label: TAB_LABELS[locale].packs, icon: <Package size={14} /> },
          ]}
        />
      </div>
      {tab === "packs" && (
        <div {...tabPanelProps("curation", "packs")}>
          <Suspense fallback={null}>
            <CurationRulePacks
              locale={locale}
              rules={rules}
              ruleName={ruleName}
              onInstall={(next, message) => {
                if (next) setRules(next);
                setNotice(message);
                // The install button is disabled now and would drop the focus.
                statusRef.current?.focus();
              }}
              onFocusRule={focusRule}
            />
          </Suspense>
        </div>
      )}
      {/* Hidden, not unmounted, so that a half-written rule survives a look at the packs. */}
      <div {...tabPanelProps("curation", "rules")} hidden={tab !== "rules"}>
        <p className="m-0 leading-relaxed text-[var(--ink-secondary)]">{copy.intro}</p>
        <div
          data-testid="curation-summary"
          className="mt-3 rounded-[var(--radius-sm)] bg-[var(--surface-active)] px-3 py-2 leading-[1.5] tabular"
        >
          {entries.length === 0 ? (
            <p className="m-0">{copy.empty}</p>
          ) : (
            <>
              <p className="m-0 font-medium">
                {copy.matched(number(preview.matchedRepos), number(preview.totalRepos))}
              </p>
              <p className="m-0 text-[12.5px] text-[var(--ink-secondary)]">
                {plan.repos.length > 0
                  ? copy.pending(number(plan.tags), number(plan.placements), number(plan.repos.length))
                  : copy.nothing}
              </p>
            </>
          )}
        </div>

        <ul ref={listRef} aria-label={copy.rules} className="m-0 mt-2 list-none p-0">
          {rules.map((rule) => {
            const name = ruleName(rule);
            const custom = !TEMPLATES.has(rule.id);
            const { matchCount = 0, sampleRepos = [] } = previews.get(rule.id) ?? {};
            const open = expanded === rule.id && matchCount > 0;
            return (
              <li
                key={rule.id}
                data-testid={`curation-rule-${rule.id}`}
                className="border-0 border-b border-solid border-[var(--divider)]"
              >
                {editing === rule.id ? (
                  form(rule)
                ) : (
                  <div className="py-3">
                    <div className="flex min-h-6 items-center gap-3">
                      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 py-0.5">
                        <Switch
                          checked={rule.enabled}
                          onChange={(event) => {
                            const enabled = event.target.checked;
                            setRules(rules.map((r) => (r.id === rule.id ? { ...r, enabled } : r)));
                          }}
                        />
                        <span className="min-w-0 break-words font-medium">{name}</span>
                      </label>
                      {custom && (
                        <span className="flex shrink-0">
                          <button
                            type="button"
                            aria-label={copy.edit(name)}
                            title={copy.edit(name)}
                            onClick={() => setEditing(rule.id)}
                            className="btn-ghost h-7 w-7"
                            style={{ padding: 0 }}
                          >
                            <PencilSimple size={14} weight="regular" />
                          </button>
                          <button
                            type="button"
                            aria-label={copy.remove(name)}
                            title={copy.remove(name)}
                            onClick={() => {
                              setRules(rules.filter((r) => r.id !== rule.id));
                              addRef.current?.focus();
                            }}
                            className="btn-ghost h-7 w-7"
                            style={{ padding: 0 }}
                          >
                            <Trash size={14} weight="regular" />
                          </button>
                        </span>
                      )}
                      {matchCount > 0 ? (
                        <button
                          type="button"
                          aria-expanded={open}
                          aria-controls={open ? samplesId : undefined}
                          onClick={() => setExpanded(open ? null : rule.id)}
                          className="btn-ghost shrink-0 tabular"
                          style={{ height: 26, padding: "0 8px", fontSize: 12.5 }}
                        >
                          {copy.hits(number(matchCount))}
                          <CaretDown size={10} weight="bold" className={open ? "rotate-180" : ""} />
                        </button>
                      ) : (
                        <span className="shrink-0 px-2 text-[12.5px] tabular text-[var(--ink-muted)]">
                          {rule.enabled ? copy.hits("0") : copy.off}
                        </span>
                      )}
                    </div>
                    <div className="pl-[42px]">
                      <p className="m-0 break-words text-[12px] leading-[1.5] text-[var(--ink-muted)]">
                        {describeConditions(rule.conditions, copy, number)}
                      </p>
                      {labels(rule)}
                      {open && (
                        <ul
                          id={samplesId}
                          aria-label={copy.samples(name)}
                          className="m-0 mt-2 list-none p-0 font-mono-code text-[12px] leading-[1.7] text-[var(--ink-secondary)]"
                        >
                          {sampleRepos.map((repo) => (
                            <li key={repo} className="break-all">
                              {repo}
                            </li>
                          ))}
                          {matchCount > sampleRepos.length && (
                            <li className="text-[var(--ink-muted)]">
                              {copy.more(number(matchCount - sampleRepos.length))}
                            </li>
                          )}
                        </ul>
                      )}
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        {editing === "new" ? (
          form()
        ) : (
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
            <button
              ref={addRef}
              type="button"
              disabled={rules.length >= MAX_CURATION_RULES}
              onClick={() => setEditing("new")}
              className="btn-secondary"
            >
              <Plus size={13} weight="bold" />
              {copy.add}
            </button>
            <span className="min-w-0 flex-1 basis-[200px] text-[12px] text-[var(--ink-muted)]">
              {copy.saved}
            </span>
          </div>
        )}
      </div>
    </LibraryDialog>
  );
}
