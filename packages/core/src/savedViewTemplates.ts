/**
 * savedViewTemplates.ts
 *
 * 智慧檢視範本（Saved View Kits）與個人化館藏視角推薦引擎。
 *
 * 特性：
 *  - 零外部依賴、純函式、純本地、確定性：同一組館藏永遠得到同一份預覽。
 *  - 十組內建範本，涵蓋 workflow / domain / maintenance 三大類。
 *  - 五語系文案（zh-TW / zh-CN / en / ja / ko），未知語系一律退回 en。
 *  - 安全邊界：髒星數（NaN / Infinity / 負數）、非法日期、空字串皆安全處理；
 *    一律以 Map / Set 保存狀態，杜絕 __proto__ / constructor / prototype 污染。
 *
 * 範本查詢使用標準 Asterism 搜尋晶片語法：
 *   lang:rust stars:<1500 topic:llm license:MIT has:note is:active
 *
 * 語意與館藏搜尋（librarySearch.ts）一致，預覽的命中數才會等於安裝後看到的結果：
 * 多個 lang: 或 license: 為替代方案（OR），topic: 與 is: 以逗號列出替代方案（`topic:ai,llm`），
 * 其餘條件一律為交集（AND），帶「-」前綴者為排除條件。
 */

export type SavedViewKitCategory = "workflow" | "domain" | "maintenance";

export interface SavedViewKitDefinition {
  id: string;
  category: SavedViewKitCategory;
  /** 合法 Asterism 搜尋語法，例如 `is:active stars:<1500`。 */
  query: string;
  recommendedTags: readonly string[];
  /** 對應 locale 的標題。 */
  title: string;
  /** 對應 locale 的說明。 */
  description: string;
}

export interface SavedViewRepoInput {
  fullName: string;
  language?: string | null;
  stars?: number | null;
  archived?: boolean;
  topics?: readonly string[];
  tags?: readonly string[];
  licenseSpdx?: string | null;
  hasPersonalNote?: boolean;
  inList?: boolean;
  /** ISO timestamp。 */
  pushedAt?: string | null;
}

export interface SavedViewKitPreview {
  kit: SavedViewKitDefinition;
  matchedCount: number;
  /** 最多 5 個，確定性排序。 */
  sampleRepoFullNames: string[];
  alreadyInstalled: boolean;
  /** 0..100 的整數。 */
  relevanceScore: number;
}

export interface SavedViewRecommendationsReport {
  locale: "zh-TW" | "zh-CN" | "en" | "ja" | "ko";
  totalRepos: number;
  /** 全部 10 組範本預覽，依 alreadyInstalled asc -> relevanceScore desc -> id asc。 */
  previews: SavedViewKitPreview[];
  /** 最多 4 組未安裝且 matchedCount > 0 的首推範本。 */
  topRecommended: SavedViewKitPreview[];
  summaryText: string;
}

export interface SavedViewTemplatesOptions {
  /** zh-TW / zh-CN / en / ja / ko，未知 fallback en。 */
  locale?: string;
  /** 以大小寫與空白正規化比對是否已安裝。 */
  existingQueries?: Iterable<string>;
  /** 確定性測試用。 */
  now?: Date | string;
  /** 預設 4。 */
  maxRecommendations?: number;
}

/* -------------------------------------------------------------------------- *
 * 常數
 * -------------------------------------------------------------------------- */

/** 支援的語系。 */
export const SAVED_VIEW_KIT_LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;

export type SavedViewKitLocale = (typeof SAVED_VIEW_KIT_LOCALES)[number];

/** 預設首推筆數。 */
export const DEFAULT_MAX_SAVED_VIEW_RECOMMENDATIONS = 4;

const MS_PER_DAY = 86_400_000;
/** 與館藏健康報告一致：活躍視窗為 180 天（整天計為 181 天）。 */
const ACTIVE_WINDOW_DAYS = 181;
/** 與館藏健康報告一致：停更視窗為 365 天。 */
const STALE_WINDOW_DAYS = 365;
/** 絕對命中數達此數量即視為滿分。 */
const ABSOLUTE_SCORE_SATURATION = 12;
/** 命中比例達此比例即視為滿分覆蓋率。 */
const COVERAGE_SCORE_SATURATION = 0.25;
/** 代表專案取樣上限。 */
const MAX_SAMPLE_REPOS = 5;

type KitFilterKind = "lang" | "stars" | "topic" | "license" | "has" | "is" | "tag";

const KIT_FILTER_KINDS: ReadonlySet<string> = new Set([
  "lang",
  "stars",
  "topic",
  "license",
  "has",
  "is",
  "tag",
]);

/* -------------------------------------------------------------------------- *
 * 內建範本
 * -------------------------------------------------------------------------- */

interface KitCopy {
  title: string;
  description: string;
}

interface KitSpec {
  id: string;
  category: SavedViewKitCategory;
  query: string;
  recommendedTags: readonly string[];
  copy: Readonly<Record<SavedViewKitLocale, KitCopy>>;
}

const KITS: readonly KitSpec[] = [
  {
    id: "deep-notes-highlights",
    category: "workflow",
    query: "has:note stars:>=500",
    recommendedTags: ["notes", "highlights"],
    copy: {
      en: {
        title: "Deep notes & highlights",
        description: "Projects you annotated that already have real traction.",
      },
      "zh-TW": {
        title: "深度筆記與重點專案",
        description: "你寫過筆記、而且已經具備人氣的專案。",
      },
      "zh-CN": {
        title: "深度笔记与重点项目",
        description: "你写过笔记、而且已经具备人气的项目。",
      },
      ja: {
        title: "深いノートと重点プロジェクト",
        description: "ノートを書き、しかも人気が出ているプロジェクト。",
      },
      ko: {
        title: "심층 노트와 하이라이트 프로젝트",
        description: "노트를 남겼고 인기도 높은 저장소입니다.",
      },
    },
  },
  {
    id: "curated-list-shortlist",
    category: "workflow",
    query: "has:list stars:>=100",
    recommendedTags: ["curated", "shortlist"],
    copy: {
      en: {
        title: "Curated shortlist",
        description: "Repos from your own curated lists that passed 100 stars.",
      },
      "zh-TW": {
        title: "收藏清單精選",
        description: "收錄在你自己的收藏清單、而且已超過 100 星的專案。",
      },
      "zh-CN": {
        title: "收藏清单精选",
        description: "收录在你自己的收藏清单、而且已超过 100 星的项目。",
      },
      ja: {
        title: "収録リストの精选",
        description: "自分のリストに入って、100 スターを超えたリポジトリ。",
      },
      ko: {
        title: "수집 목록 엄선",
        description: "직접 만든 목록에 담겼고 100 스타를 넘은 저장소입니다.",
      },
    },
  },
  {
    id: "permissive-license-shortlist",
    category: "workflow",
    query: "license:MIT license:Apache-2.0 license:BSD-3-Clause license:ISC",
    recommendedTags: ["license", "reuse"],
    copy: {
      en: {
        title: "Permissive licenses to reuse",
        description: "Repos under licenses that are friendly to building on top of.",
      },
      "zh-TW": {
        title: "可自由改作的授權",
        description: "採用容易二次利用之授權的專案。",
      },
      "zh-CN": {
        title: "可自由改编的授权",
        description: "采用便于二次利用之授权的项目。",
      },
      ja: {
        title: "再利用しやすいライセンス",
        description: "二次利用しやすいライセンスのプロジェクト。",
      },
      ko: {
        title: "자유롭게 재사용할 수 있는 라이선스",
        description: "재사용하기 편한 라이선스를 가진 저장소입니다.",
      },
    },
  },
  {
    id: "hidden-gems-under-1k",
    category: "domain",
    query: "is:active stars:<1500",
    recommendedTags: ["hidden-gems", "rising"],
    copy: {
      en: {
        title: "Hidden gems under 1.5k stars",
        description: "Actively maintained projects that deserve a bigger audience.",
      },
      "zh-TW": {
        title: "1.5k 星以下的隱藏寶石",
        description: "仍在活躍維護、卻還沒有得到應有目光的專案。",
      },
      "zh-CN": {
        title: "1.5k 星以下的隐藏宝石",
        description: "仍在积极维护、却还没有得到应有关注的项目。",
      },
      ja: {
        title: "1.5k スター未満の隠れた名作",
        description: "活発に保守されているのに、まだ十分に知られていないプロジェクト。",
      },
      ko: {
        title: "1.5k 스타 미만인 숨은 보석",
        description: "계속 관리되고 있지만 아직 주목받지 못한 저장소입니다.",
      },
    },
  },
  {
    id: "ai-agent-ecosystem",
    category: "domain",
    query:
      "topic:ai,llm,agent,agents,machine-learning,generative-ai,rag",
    recommendedTags: ["ai", "agents"],
    copy: {
      en: {
        title: "AI & agent ecosystem",
        description: "Everything you kept around agents, LLMs and generative AI.",
      },
      "zh-TW": {
        title: "AI 與 Agent 生態",
        description: "你收藏的 Agent、LLM 與生成式 AI 相關專案。",
      },
      "zh-CN": {
        title: "AI 与 Agent 生态",
        description: "你收藏的 Agent、LLM 与生成式 AI 相关项目。",
      },
      ja: {
        title: "AI・エージェント・エコシステム",
        description: "エージェント、LLM、生成 AI に関するプロジェクトをまとめて見る。",
      },
      ko: {
        title: "AI·에이전트 생태계",
        description: "에이전트, LLM, 생성형 AI 관련 저장소를 모아 봅니다.",
      },
    },
  },
  {
    id: "rust-and-systems-tooling",
    category: "domain",
    query: "lang:rust lang:zig lang:go lang:c lang:c++",
    recommendedTags: ["rust", "systems"],
    copy: {
      en: {
        title: "Rust & systems tooling",
        description: "Low-level languages for tools that run close to the metal.",
      },
      "zh-TW": {
        title: "Rust 與系統層工具",
        description: "Rust、Zig、Go 等系統層語言的工具專案。",
      },
      "zh-CN": {
        title: "Rust 与系统层工具",
        description: "Rust、Zig、Go 等系统层语言的项目。",
      },
      ja: {
        title: "Rust とシステムツール",
        description: "Rust・Zig・Go など低水準言語で書かれたツール。",
      },
      ko: {
        title: "Rust와 시스템 도구",
        description: "Rust, Zig, Go 같은 저수준 언어 도구입니다.",
      },
    },
  },
  {
    id: "frontend-and-design-engineering",
    category: "domain",
    query:
      "topic:frontend,react,vue,svelte,astro,tailwindcss,design-system,web-design",
    recommendedTags: ["frontend", "design"],
    copy: {
      en: {
        title: "Frontend & design engineering",
        description: "UI frameworks, design systems and front-end craft.",
      },
      "zh-TW": {
        title: "前端與設計工程",
        description: "UI 框架、設計系統與前端工藝相關專案。",
      },
      "zh-CN": {
        title: "前端与设计工程",
        description: "UI 框架、设计系统与前端工艺相关项目。",
      },
      ja: {
        title: "フロントエンドとデザイン工学",
        description: "UI フレームワーク、デザインシステム、フロントエンド技法のプロジェクト。",
      },
      ko: {
        title: "프론트엔드와 디자인 엔지니어링",
        description: "UI 프레임워크, 디자인 시스템, 프론트엔드 관련 저장소입니다.",
      },
    },
  },
  {
    id: "stale-and-archived-audit",
    category: "maintenance",
    query: "is:stale,archived",
    recommendedTags: ["audit", "cleanup"],
    copy: {
      en: {
        title: "Stale & archived audit",
        description: "Projects that stopped moving, or were archived upstream.",
      },
      "zh-TW": {
        title: "停更與封存稽核",
        description: "已經停更、或已被上游封存的專案。",
      },
      "zh-CN": {
        title: "停更与封存审计",
        description: "已经停更、或已被上游归档的项目。",
      },
      ja: {
        title: "停止・アーカイブ監査",
        description: "更新が止まった、または上流でアーカイブされたプロジェクト。",
      },
      ko: {
        title: "정체·보관 감사",
        description: "업데이트가 멈췄거나 상위에서 보관 처리된 저장소입니다.",
      },
    },
  },
  {
    id: "license-review-queue",
    category: "maintenance",
    query: "has:license",
    recommendedTags: ["license", "review"],
    copy: {
      en: {
        title: "License review queue",
        description: "Repos whose license is known and still worth a second look.",
      },
      "zh-TW": {
        title: "授權待檢視",
        description: "授權已知、但仍值得再確認一次使用情境的專案。",
      },
      "zh-CN": {
        title: "授权待审阅",
        description: "授权已知、但仍值得再确认一次使用场景的项目。",
      },
      ja: {
        title: "ライセンス確認待ち",
        description: "ライセンスは判明済みだが、利用条件をもう一度確認したいプロジェクト。",
      },
      ko: {
        title: "라이선스 확인 대기열",
        description: "라이선스는 알지만 사용 조건을 다시 볼 저장소입니다.",
      },
    },
  },
  {
    id: "untagged-inbox-triage",
    category: "maintenance",
    query: "is:untagged",
    recommendedTags: ["triage", "inbox"],
    copy: {
      en: {
        title: "Unsorted inbox triage",
        description: "Repos with no tags yet: sort them or drop them.",
      },
      "zh-TW": {
        title: "尚未分類待整理",
        description: "還沒有任何標籤的專案：替它們分類，或果斷移除。",
      },
      "zh-CN": {
        title: "尚未分类待整理",
        description: "还没有任何标签的项目：为它们分类，或果断移除。",
      },
      ja: {
        title: "未分類の受信箱を整理",
        description: "タグがまだないプロジェクト：分類するか整理する。",
      },
      ko: {
        title: "미분류 받은편지함 정리",
        description: "태그가 아직 없는 저장소: 분류하거나 정리하세요.",
      },
    },
  },
];

const KIT_BY_ID: ReadonlyMap<string, KitSpec> = new Map(KITS.map((kit) => [kit.id, kit]));

/** 全部內建範本的 id，順序即定義順序。 */
export const SAVED_VIEW_KIT_IDS: readonly string[] = KITS.map((kit) => kit.id);

/* -------------------------------------------------------------------------- *
 * 語系
 * -------------------------------------------------------------------------- */

function resolveLocale(locale?: string | null): SavedViewKitLocale {
  if (typeof locale !== "string") return "en";
  const normalized = locale.trim().replace(/_/g, "-").toLowerCase();
  if (!normalized) return "en";
  if (
    normalized === "zh-tw" ||
    normalized === "zh-hant" ||
    normalized.startsWith("zh-hant-") ||
    normalized === "zh-hk" ||
    normalized === "zh-mo"
  ) {
    return "zh-TW";
  }
  if (
    normalized === "zh-cn" ||
    normalized === "zh-hans" ||
    normalized.startsWith("zh-hans-") ||
    normalized === "zh-sg" ||
    normalized === "zh"
  ) {
    return "zh-CN";
  }
  if (normalized === "en" || normalized.startsWith("en-")) return "en";
  if (normalized === "ja" || normalized.startsWith("ja-")) return "ja";
  if (normalized === "ko" || normalized.startsWith("ko-")) return "ko";
  return "en";
}

const SUMMARY_WITH_NAMES: Readonly<Record<SavedViewKitLocale, string>> = {
  en: "Your library holds {total} repos, and {installed} built-in kits are already installed. Based on your collection, start with: {names}.",
  "zh-TW": "你的館藏共有 {total} 個專案，已安裝 {installed} 組內建範本。依目前館藏分佈，建議先建立：{names}。",
  "zh-CN": "你的馆藏共有 {total} 个项目，已安装 {installed} 组内置范本。依目前馆藏分布，建议先建立：{names}。",
  ja: "ライブラリには {total} 件のプロジェクトがあり、内蔵キットは {installed} 組導入済みです。収集中から、まず次を作るのがおすすめです：{names}。",
  ko: "라이브러리에 {total}개의 저장소가 있고, 내장 키트는 {installed}개 이미 설치되어 있습니다. 수집 현황을 기준으로 먼저 만들면 좋을 것: {names}.",
};

const SUMMARY_WITHOUT_NAMES: Readonly<Record<SavedViewKitLocale, string>> = {
  en: "Your library holds {total} repos, and none of the built-in kits matched. Add more repos or narrow a kit by hand.",
  "zh-TW": "你的館藏共有 {total} 個專案，目前沒有任何內建範本命中；可以收藏更多專案，或手動調整範本條件。",
  "zh-CN": "你的馆藏共有 {total} 个项目，目前没有任何内置范本命中；可以收藏更多项目，或手动调整范本条件。",
  ja: "ライブラリには {total} 件のプロジェクトがあり、内蔵キットに一致するものはありません。プロジェクトを増やすか、条件を手で調整してください。",
  ko: "라이브러리에 {total}개의 저장소가 있지만 내장 키트와 일치하는 것이 없습니다. 저장소를 더 모으거나 조건을 직접 조정해 보세요.",
};

const NAME_SEPARATOR: Readonly<Record<SavedViewKitLocale, string>> = {
  en: ", ",
  "zh-TW": "、",
  "zh-CN": "、",
  ja: "、",
  ko: ", ",
};

/* -------------------------------------------------------------------------- *
 * 查詢解析與比對
 * -------------------------------------------------------------------------- */

interface KitFilter {
  kind: KitFilterKind;
  negated: boolean;
  /** 正規化後的值（stars 為原始運算式）。 */
  value: string;
  /** stars 的下限（含）。 */
  min?: number;
  /** stars 的上限（含）。 */
  max?: number;
}

interface StarsBounds {
  min?: number;
  max?: number;
}

/** 與館藏搜尋一致的 stars 語意：`>n` 為 n+1 以上，`<n` 為 n-1 以下。 */
function parseStarsBounds(raw: string): StarsBounds | null {
  const range = /^(\d+)\.\.(\d+)$/.exec(raw);
  if (range) {
    const min = Number(range[1]);
    const max = Number(range[2]);
    return min <= max ? { min, max } : null;
  }
  const match = /^(>=|<=|>|<)?(\d+)$/.exec(raw);
  if (!match) return null;
  const value = Number(match[2]);
  if (!Number.isFinite(value)) return null;
  switch (match[1]) {
    case ">":
      return { min: value + 1 };
    case ">=":
      return { min: value };
    case "<":
      return { max: value - 1 };
    case "<=":
      return { max: value };
    default:
      return { min: value, max: value };
  }
}

/** 把範本查詢拆成篩選條件；無法辨識的 token 直接忽略。 */
function parseKitQuery(query: string): KitFilter[] {
  const filters: KitFilter[] = [];
  const text = typeof query === "string" ? query : "";
  for (const token of text.trim().split(/\s+/)) {
    if (!token) continue;
    let body = token;
    let negated = false;
    if (body.startsWith("-")) {
      negated = true;
      body = body.slice(1);
    }
    const colon = body.indexOf(":");
    if (colon <= 0) continue;
    const kind = body.slice(0, colon).toLowerCase();
    if (!KIT_FILTER_KINDS.has(kind)) continue;
    const value = body.slice(colon + 1).toLowerCase();
    if (!value) continue;
    if (kind === "stars") {
      const bounds = parseStarsBounds(value);
      if (!bounds) continue;
      filters.push({ kind: "stars", negated, value, ...bounds });
      continue;
    }
    filters.push({ kind: kind as KitFilterKind, negated, value });
  }
  return filters;
}

/** 預先解析所有範本查詢，避免每次評估重複解析。 */
const KIT_FILTERS: ReadonlyMap<string, readonly KitFilter[]> = new Map(
  KITS.map((kit) => [kit.id, parseKitQuery(kit.query)]),
);

interface NormalizedRepo {
  fullName: string;
  /** 小寫的 fullName，用於去重。 */
  key: string;
  language: string;
  /** 髒值一律視為未知（null）。 */
  stars: number | null;
  archived: boolean;
  topics: readonly string[];
  tags: readonly string[];
  license: string;
  hasNote: boolean;
  hasTags: boolean;
  inList: boolean;
  /** epoch 毫秒；非法日期為 null。 */
  pushedAt: number | null;
}

interface EvalContext {
  activeSince: number;
  staleBefore: number;
}

function normalizeStringList(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") continue;
    const cleaned = entry.trim().toLowerCase();
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
  }
  return out;
}

function normalizeStars(value: unknown): number | null {
  if (typeof value !== "number") return null;
  if (!Number.isFinite(value)) return null;
  if (value < 0) return null;
  return Math.floor(value);
}

function normalizeTimestamp(value: unknown): number | null {
  if (value instanceof Date) {
    const time = value.getTime();
    return Number.isFinite(time) ? time : null;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value !== "string") return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

/** 髒輸入一律安全降級；無法識別 fullName 的項目直接略過。 */
function normalizeRepo(raw: unknown): NormalizedRepo | null {
  if (!raw || typeof raw !== "object") return null;
  const source = raw as Record<string, unknown>;
  const fullName = typeof source.fullName === "string" ? source.fullName.trim() : "";
  if (!fullName) return null;
  const language = typeof source.language === "string" ? source.language.trim().toLowerCase() : "";
  const license =
    typeof source.licenseSpdx === "string" ? source.licenseSpdx.trim().toLowerCase() : "";
  const tags = normalizeStringList(source.tags);
  return {
    fullName,
    key: fullName.toLowerCase(),
    language,
    stars: normalizeStars(source.stars),
    archived: source.archived === true,
    topics: normalizeStringList(source.topics),
    tags,
    license,
    hasNote: source.hasPersonalNote === true,
    hasTags: tags.length > 0,
    inList: source.inList === true,
    pushedAt: normalizeTimestamp(source.pushedAt),
  };
}

/** 正規化館藏：大小寫不敏感去重（第一筆勝出），並保留輸入順序以外的穩定結果。 */
function normalizeRepos(repos: readonly SavedViewRepoInput[] | undefined): NormalizedRepo[] {
  if (!Array.isArray(repos)) return [];
  const seen = new Map<string, NormalizedRepo>();
  for (const raw of repos) {
    const repo = normalizeRepo(raw);
    if (!repo) continue;
    if (seen.has(repo.key)) continue;
    seen.set(repo.key, repo);
  }
  return [...seen.values()];
}

function isInState(repo: NormalizedRepo, state: string, ctx: EvalContext): boolean {
  switch (state) {
    case "archived":
      return repo.archived;
    case "active":
      return !repo.archived && repo.pushedAt !== null && repo.pushedAt > ctx.activeSince;
    case "stale":
      return !repo.archived && repo.pushedAt !== null && repo.pushedAt <= ctx.staleBefore;
    case "untagged":
      return !repo.hasTags;
    default:
      return false;
  }
}

function matchesFilter(repo: NormalizedRepo, filter: KitFilter, ctx: EvalContext): boolean {
  switch (filter.kind) {
    case "lang":
      return repo.language === filter.value;
    case "topic":
      return filter.value.split(",").some((topic) => repo.topics.includes(topic));
    case "tag":
      return repo.tags.includes(filter.value);
    case "license":
      return repo.license === filter.value;
    case "stars": {
      if (repo.stars === null) return false;
      if (filter.min !== undefined && repo.stars < filter.min) return false;
      if (filter.max !== undefined && repo.stars > filter.max) return false;
      return true;
    }
    case "has":
      switch (filter.value) {
        case "note":
          return repo.hasNote;
        case "tags":
          return repo.hasTags;
        case "list":
          return repo.inList;
        case "license":
          return repo.license !== "";
        default:
          return false;
      }
    case "is":
      return filter.value.split(",").some((state) => isInState(repo, state, ctx));
  }
}

/** 多個 lang: 或 license: 為替代方案（OR），其餘為交集（AND），帶「-」者必須不成立。 */
function matchesKit(
  filters: readonly KitFilter[],
  repo: NormalizedRepo,
  ctx: EvalContext,
): boolean {
  const alternatives = new Map<KitFilterKind, boolean>();
  for (const filter of filters) {
    const hit = matchesFilter(repo, filter, ctx);
    if (!filter.negated && (filter.kind === "lang" || filter.kind === "license")) {
      alternatives.set(filter.kind, hit || alternatives.get(filter.kind) === true);
    } else if (hit === filter.negated) {
      return false;
    }
  }
  return ![...alternatives.values()].includes(false);
}

/* -------------------------------------------------------------------------- *
 * 評分與排序
 * -------------------------------------------------------------------------- */

function clampScore(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  if (value > 100) return 100;
  return Math.round(value);
}

/**
 * 相關度：命中數的絕對量（飽和於 12 筆）佔六成，
 * 命中占館藏的比例（飽和於 25%）佔四成。
 */
function computeRelevanceScore(matchedCount: number, totalRepos: number): number {
  if (matchedCount <= 0) return 0;
  const absolute = Math.min(1, matchedCount / ABSOLUTE_SCORE_SATURATION);
  const share = totalRepos > 0 ? matchedCount / totalRepos : 0;
  const coverage = Math.min(1, share / COVERAGE_SCORE_SATURATION);
  return clampScore(100 * (0.6 * absolute + 0.4 * coverage));
}

function compareText(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/** 星數高者在前，星數相同時以 fullName 排序（大小寫不敏感）。 */
function compareRepos(a: NormalizedRepo, b: NormalizedRepo): number {
  const starsA = a.stars ?? -1;
  const starsB = b.stars ?? -1;
  if (starsA !== starsB) return starsB - starsA;
  const byKey = compareText(a.key, b.key);
  if (byKey !== 0) return byKey;
  return compareText(a.fullName, b.fullName);
}

function comparePreviews(a: SavedViewKitPreview, b: SavedViewKitPreview): number {
  if (a.alreadyInstalled !== b.alreadyInstalled) return a.alreadyInstalled ? 1 : -1;
  if (a.relevanceScore !== b.relevanceScore) return b.relevanceScore - a.relevanceScore;
  return compareText(a.kit.id, b.kit.id);
}

/* -------------------------------------------------------------------------- *
 * 已安裝偵測
 * -------------------------------------------------------------------------- */

function normalizeQuery(query: unknown): string {
  if (typeof query !== "string") return "";
  return query.trim().replace(/\s+/g, " ").toLowerCase();
}

/** 查詢鍵：整串正規化 + token 排序，兩者皆視為同一組查詢。 */
function queryKeys(query: string): string[] {
  const normalized = normalizeQuery(query);
  if (!normalized) return [];
  const sorted = normalized.split(" ").sort().join(" ");
  return sorted === normalized ? [normalized] : [normalized, sorted];
}

function collectInstalledKeys(existingQueries: Iterable<string> | undefined): Set<string> {
  const keys = new Set<string>();
  if (!existingQueries) return keys;
  let iterable: Iterable<string>;
  try {
    iterable = existingQueries as Iterable<string>;
    if (typeof (iterable as { [Symbol.iterator]?: unknown })[Symbol.iterator] !== "function") {
      return keys;
    }
  } catch {
    return keys;
  }
  try {
    for (const query of iterable) {
      for (const key of queryKeys(String(query ?? ""))) keys.add(key);
    }
  } catch {
    // 迭代器本身壞掉時視為沒有已安裝的查詢。
  }
  return keys;
}

/* -------------------------------------------------------------------------- *
 * 公開 API
 * -------------------------------------------------------------------------- */

/** 以指定語系列出全部內建範本（回傳新的物件，呼叫端可安全修改）。 */
export function listSavedViewKits(locale?: string): SavedViewKitDefinition[] {
  const resolved = resolveLocale(locale);
  return KITS.map((kit) => {
    const copy = kit.copy[resolved];
    return {
      id: kit.id,
      category: kit.category,
      query: kit.query,
      recommendedTags: [...kit.recommendedTags],
      title: copy.title,
      description: copy.description,
    };
  });
}

function toDefinition(kit: KitSpec, locale: SavedViewKitLocale): SavedViewKitDefinition {
  const copy = kit.copy[locale];
  return {
    id: kit.id,
    category: kit.category,
    query: kit.query,
    recommendedTags: [...kit.recommendedTags],
    title: copy.title,
    description: copy.description,
  };
}

function resolveNow(now: Date | string | undefined): number {
  if (now === undefined || now === null) return Date.now();
  const time = normalizeTimestamp(now);
  return time === null ? Date.now() : time;
}

function buildContext(now: number): EvalContext {
  return {
    activeSince: now - ACTIVE_WINDOW_DAYS * MS_PER_DAY,
    staleBefore: now - STALE_WINDOW_DAYS * MS_PER_DAY,
  };
}

/**
 * 評估單一範本對館藏的命中情形；未知 id 回傳 null。
 *
 * 純函式：不修改輸入，也不依賴系統時鐘（除非未提供 `now`）。
 */
export function evaluateSavedViewKit(
  kitId: string,
  repos: readonly SavedViewRepoInput[],
  options?: Pick<SavedViewTemplatesOptions, "locale" | "now">,
): SavedViewKitPreview | null {
  if (typeof kitId !== "string") return null;
  const kit = KIT_BY_ID.get(kitId);
  if (!kit) return null;
  const locale = resolveLocale(options?.locale);
  const normalized = normalizeRepos(repos);
  const ctx = buildContext(resolveNow(options?.now));
  const filters = KIT_FILTERS.get(kit.id) ?? [];
  const matched = normalized.filter((repo) => matchesKit(filters, repo, ctx));
  const samples = [...matched].sort(compareRepos).slice(0, MAX_SAMPLE_REPOS);
  return {
    kit: toDefinition(kit, locale),
    matchedCount: matched.length,
    sampleRepoFullNames: samples.map((repo) => repo.fullName),
    alreadyInstalled: false,
    relevanceScore: computeRelevanceScore(matched.length, normalized.length),
  };
}

function resolveMaxRecommendations(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_MAX_SAVED_VIEW_RECOMMENDATIONS;
  }
  if (value <= 0) return 0;
  return Math.floor(value);
}

/**
 * 依館藏分佈產生完整預覽與首推名單。
 *
 * 預覽排序：alreadyInstalled asc -> relevanceScore desc -> id asc。
 * 首推名單只含未安裝且有命中的範本，數量上限預設 4 組。
 */
export function recommendSavedViewKits(
  repos: readonly SavedViewRepoInput[],
  options?: SavedViewTemplatesOptions,
): SavedViewRecommendationsReport {
  const locale = resolveLocale(options?.locale);
  const normalized = normalizeRepos(repos);
  const ctx = buildContext(resolveNow(options?.now));
  const installed = collectInstalledKeys(options?.existingQueries);
  const totalRepos = normalized.length;

  const previews: SavedViewKitPreview[] = KITS.map((kit) => {
    const filters = KIT_FILTERS.get(kit.id) ?? [];
    const matched = normalized.filter((repo) => matchesKit(filters, repo, ctx));
    const samples = [...matched].sort(compareRepos).slice(0, MAX_SAMPLE_REPOS);
    const alreadyInstalled = queryKeys(kit.query).some((key) => installed.has(key));
    return {
      kit: toDefinition(kit, locale),
      matchedCount: matched.length,
      sampleRepoFullNames: samples.map((repo) => repo.fullName),
      alreadyInstalled,
      relevanceScore: computeRelevanceScore(matched.length, totalRepos),
    };
  });

  previews.sort(comparePreviews);

  const max = resolveMaxRecommendations(options?.maxRecommendations);
  const topRecommended = previews
    .filter((preview) => !preview.alreadyInstalled && preview.matchedCount > 0)
    .slice(0, max);

  const installedCount = previews.filter((preview) => preview.alreadyInstalled).length;
  const names = topRecommended.map((preview) => preview.kit.title);
  const template = names.length > 0 ? SUMMARY_WITH_NAMES : SUMMARY_WITHOUT_NAMES;
  const summaryText = template[locale]
    .replace("{total}", String(totalRepos))
    .replace("{installed}", String(installedCount))
    .replace("{names}", names.join(NAME_SEPARATOR[locale]));

  return {
    locale,
    totalRepos,
    previews,
    topRecommended,
    summaryText,
  };
}
