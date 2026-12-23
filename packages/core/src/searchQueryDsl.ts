/**
 * searchQueryDsl.ts
 *
 * P25-FEAT-SEARCH-QUERY-DSL-OMP — 視覺化搜尋語法晶片解析、反序列化與智慧自動補全引擎。
 *
 * 特性：
 *  - 零外部依賴、純函式、純本地、確定性：同一輸入永遠得到同一輸出。
 *  - 零 ReDoS：所有掃描皆為單次線性走訪，不以使用者輸入建構正則表達式。
 *  - 安全防禦：輸入長度上限（MAX_SEARCH_QUERY_CHARS）、去除控制字元、
 *    大小寫去重、一律以 Map / Set 保存狀態（避免原型污染）。
 *  - 五語系說明：zh-TW / zh-CN / en / ja / ko（未知語系退回 en）。
 *
 * 查詢語法：
 *   lang:rust  stars:>1000  tag:ai  topic:llm  curator:antirez
 *   license:MIT  has:note  is:archived
 *
 * 前綴「-」表示排除（-lang:java、-is:archived）。值可用雙引號包住空白
 * （例如 tag:"ai agent"）。無法辨識的運算子（例如 foo:bar）或網址會原樣保留在
 * 自由文字中，既不誤吞也不丟例外。
 */

/** 輸入長度上限；超過的部分安全截斷（不切開 surrogate pair）。 */
export const MAX_SEARCH_QUERY_CHARS = 4096;

/** 支援的搜尋晶片種類。 */
export type SearchChipKind =
  | "lang"
  | "stars"
  | "tag"
  | "topic"
  | "curator"
  | "license"
  | "has"
  | "is";

/** 全部晶片種類，順序即自動補全的顯示順序。 */
export const SEARCH_CHIP_KINDS: readonly SearchChipKind[] = [
  "lang",
  "stars",
  "tag",
  "topic",
  "curator",
  "license",
  "has",
  "is",
];

/** 可由詞彙表提供建議值的晶片種類。 */
const VALUE_KINDS: readonly SearchChipKind[] = [
  "lang",
  "tag",
  "topic",
  "curator",
  "license",
];

/** 單顆搜尋篩選晶片。 */
export interface SearchFilterChip {
  /** 決定性鍵值：由種類、否定旗標與正規化後的值組成。 */
  id: string;
  kind: SearchChipKind;
  /** 不含引號的正規化值。 */
  value: string;
  /** 例如 -lang:java、-is:archived 為 true。 */
  negated: boolean;
  /** 使用者原始輸入的 token 文字。 */
  rawToken: string;
}

/** 解析結果：篩選晶片 + 自由文字。 */
export interface ParsedSearchQuery {
  chips: SearchFilterChip[];
  /** 自由文字（多個 token 以單一空白連接）。 */
  freeText: string;
  /** 逐一的自由文字 token，保留原始引號以確保可逆。 */
  freeTokens: string[];
}

/** 自動補全使用的既有詞彙表。 */
export interface SearchAutocompleteVocabulary {
  languages?: readonly string[];
  tags?: readonly string[];
  topics?: readonly string[];
  curators?: readonly string[];
  licenses?: readonly string[];
}

/** 單筆自動補全建議。 */
export interface SearchCompletionSuggestion {
  /** 建議插入的文字，例如 lang:rust 。 */
  insertText: string;
  /** 顯示於選單中的標籤。 */
  displayLabel: string;
  /** 本地化說明（zh-TW / zh-CN / en / ja / ko）。 */
  description: string;
  category: "operator" | "value";
  /** 取代原始字串的起點索引。 */
  replaceStart: number;
  /** 取代原始字串的終點索引（slice 慣例，不含此位）。 */
  replaceEnd: number;
}

// ---------------------------------------------------------------------------
// 詞彙表與常數
// ---------------------------------------------------------------------------

/** has: 的合法值。 */
const HAS_VALUES: ReadonlySet<string> = new Set(["note", "tags", "brief"]);

/** is: 的合法值。 */
const IS_VALUES: ReadonlySet<string> = new Set([
  "archived",
  "active",
  "stale",
  "starred",
]);

/** 運算子別名 → 正規化種類。以 Map 保存，避免原型污染鍵。 */
const KIND_ALIASES: ReadonlyMap<string, SearchChipKind> = new Map([
  ["lang", "lang"],
  ["language", "lang"],
  ["stars", "stars"],
  ["star", "stars"],
  ["tag", "tag"],
  ["tags", "tag"],
  ["topic", "topic"],
  ["topics", "topic"],
  ["curator", "curator"],
  ["curators", "curator"],
  ["license", "license"],
  ["licence", "license"],
  ["licenses", "license"],
  ["has", "has"],
  ["is", "is"],
]);

/** 內建值建議（不依賴詞彙表）。 */
const FIXED_VALUES: ReadonlyMap<SearchChipKind, readonly string[]> = new Map([
  ["stars", [">1000", ">=500", "<100", "100..5000"]],
  ["has", ["note", "tags", "brief"]],
  ["is", ["archived", "active", "stale", "starred"]],
]);

/** 預設自動補全筆數上限。 */
const DEFAULT_COMPLETION_LIMIT = 20;

/** 開引號字元（半形雙引號、全形雙引號、左彎引號）。 */
const QUOTE_OPEN: ReadonlySet<string> = new Set(["\"", "＂", "“"]);

/** 閉引號字元（半形雙引號、全形雙引號、右彎引號）。 */
const QUOTE_CLOSE: ReadonlySet<string> = new Set(["\"", "＂", "”"]);

/** 冒號（半形與全形）。 */
const COLONS: ReadonlySet<string> = new Set([":", "："]);

// ---------------------------------------------------------------------------
// 本地化文案
// ---------------------------------------------------------------------------

type SupportedLocale = "zh-TW" | "zh-CN" | "en" | "ja" | "ko";

/** 支援的語系清單。 */
export const SEARCH_QUERY_DSL_LOCALES: readonly SupportedLocale[] = [
  "zh-TW",
  "zh-CN",
  "en",
  "ja",
  "ko",
];

interface LocaleCopy {
  /** 每個運算子的說明。 */
  operators: Readonly<Record<SearchChipKind, string>>;
  /** 詞彙表值的說明模板，{value} 會被替換。 */
  valueTemplates: Readonly<Record<SearchChipKind, string>>;
  /** 內建值的說明，鍵為 kind:value。 */
  fixedValues: Readonly<Record<string, string>>;
}

const LOCALE_COPY: Readonly<Record<SupportedLocale, LocaleCopy>> = {
  en: {
    operators: {
      lang: "Filter by programming language, e.g. lang:rust",
      stars: "Filter by star count, e.g. stars:>1000",
      tag: "Filter by your own tags, e.g. tag:ai",
      topic: "Filter by GitHub topic, e.g. topic:llm",
      curator: "Filter by the curators who starred it, e.g. curator:antirez",
      license: "Filter by SPDX license, e.g. license:MIT",
      has: "Filter by attached content, e.g. has:note",
      is: "Filter by library state, e.g. is:archived",
    },
    valueTemplates: {
      lang: "{value} (language)",
      stars: "{value} (star count)",
      tag: "{value} (tag)",
      topic: "{value} (topic)",
      curator: "{value} (curator)",
      license: "{value} (license)",
      has: "{value} (attachment)",
      is: "{value} (state)",
    },
    fixedValues: {
      "stars:>1000": "More than 1000 stars",
      "stars:>=500": "500 stars or more",
      "stars:<100": "Fewer than 100 stars",
      "stars:100..5000": "Between 100 and 5000 stars",
      "has:note": "Has a note",
      "has:tags": "Has tags",
      "has:brief": "Has a brief",
      "is:archived": "Archived",
      "is:active": "Actively maintained",
      "is:stale": "Stale (no recent push)",
      "is:starred": "Starred by you",
    },
  },
  "zh-TW": {
    operators: {
      lang: "依程式語言篩選，例如 lang:rust",
      stars: "依星標數篩選，例如 stars:>1000",
      tag: "依自訂標籤篩選，例如 tag:ai",
      topic: "依 GitHub Topic 篩選，例如 topic:llm",
      curator: "依收藏者篩選，例如 curator:antirez",
      license: "依 SPDX 授權篩選，例如 license:MIT",
      has: "依附帶內容篩選，例如 has:note",
      is: "依收藏狀態篩選，例如 is:archived",
    },
    valueTemplates: {
      lang: "{value}（語言）",
      stars: "{value}（星標數條件）",
      tag: "{value}（標籤）",
      topic: "{value}（Topic）",
      curator: "{value}（收藏者）",
      license: "{value}（授權）",
      has: "{value}（附帶內容）",
      is: "{value}（狀態）",
    },
    fixedValues: {
      "stars:>1000": "星標數大於 1000",
      "stars:>=500": "星標數大於等於 500",
      "stars:<100": "星標數小於 100",
      "stars:100..5000": "星標數介於 100 到 5000",
      "has:note": "含筆記",
      "has:tags": "含標籤",
      "has:brief": "含摘要",
      "is:archived": "已封存",
      "is:active": "活躍維護中",
      "is:stale": "已停滯（近期無推送）",
      "is:starred": "已加星",
    },
  },
  "zh-CN": {
    operators: {
      lang: "按编程语言筛选，例如 lang:rust",
      stars: "按星标数筛选，例如 stars:>1000",
      tag: "按自定义标签筛选，例如 tag:ai",
      topic: "按 GitHub Topic 筛选，例如 topic:llm",
      curator: "按收藏者筛选，例如 curator:antirez",
      license: "按 SPDX 授权筛选，例如 license:MIT",
      has: "按附加内容筛选，例如 has:note",
      is: "按收藏状态筛选，例如 is:archived",
    },
    valueTemplates: {
      lang: "{value}（语言）",
      stars: "{value}（星标数条件）",
      tag: "{value}（标签）",
      topic: "{value}（Topic）",
      curator: "{value}（收藏者）",
      license: "{value}（授权）",
      has: "{value}（附加内容）",
      is: "{value}（状态）",
    },
    fixedValues: {
      "stars:>1000": "星标数大于 1000",
      "stars:>=500": "星标数大于等于 500",
      "stars:<100": "星标数小于 100",
      "stars:100..5000": "星标数介于 100 到 5000",
      "has:note": "含笔记",
      "has:tags": "含标签",
      "has:brief": "含摘要",
      "is:archived": "已归档",
      "is:active": "活跃维护中",
      "is:stale": "已停滞（近期无推送）",
      "is:starred": "已加星",
    },
  },
  ja: {
    operators: {
      lang: "プログラミング言語で絞り込み（例: lang:rust）",
      stars: "スター数で絞り込み（例: stars:>1000）",
      tag: "自分のタグで絞り込み（例: tag:ai）",
      topic: "GitHub Topic で絞り込み（例: topic:llm）",
      curator: "スターしたユーザーで絞り込み（例: curator:antirez）",
      license: "SPDX ライセンスで絞り込み（例: license:MIT）",
      has: "添付コンテンツで絞り込み（例: has:note）",
      is: "ライブラリ状態で絞り込み（例: is:archived）",
    },
    valueTemplates: {
      lang: "{value}（言語）",
      stars: "{value}（スター数条件）",
      tag: "{value}（タグ）",
      topic: "{value}（Topic）",
      curator: "{value}（スターしたユーザー）",
      license: "{value}（ライセンス）",
      has: "{value}（添付コンテンツ）",
      is: "{value}（状態）",
    },
    fixedValues: {
      "stars:>1000": "スター数 1000 超",
      "stars:>=500": "スター数 500 以上",
      "stars:<100": "スター数 100 未満",
      "stars:100..5000": "スター数 100〜5000",
      "has:note": "ノートあり",
      "has:tags": "タグあり",
      "has:brief": "ブリーフあり",
      "is:archived": "アーカイブ済み",
      "is:active": "活発に保守中",
      "is:stale": "停滞（最近のプッシュなし）",
      "is:starred": "スター済み",
    },
  },
  ko: {
    operators: {
      lang: "프로그래밍 언어로 필터링 (예: lang:rust)",
      stars: "스타 수로 필터링 (예: stars:>1000)",
      tag: "내 태그로 필터링 (예: tag:ai)",
      topic: "GitHub 토픽으로 필터링 (예: topic:llm)",
      curator: "스타한 사용자로 필터링 (예: curator:antirez)",
      license: "SPDX 라이선스로 필터링 (예: license:MIT)",
      has: "첨부 콘텐츠로 필터링 (예: has:note)",
      is: "라이브러리 상태로 필터링 (예: is:archived)",
    },
    valueTemplates: {
      lang: "{value} (언어)",
      stars: "{value} (스타 수 조건)",
      tag: "{value} (태그)",
      topic: "{value} (토픽)",
      curator: "{value} (스타한 사용자)",
      license: "{value} (라이선스)",
      has: "{value} (첨부 콘텐츠)",
      is: "{value} (상태)",
    },
    fixedValues: {
      "stars:>1000": "스타 1000 초과",
      "stars:>=500": "스타 500 이상",
      "stars:<100": "스타 100 미만",
      "stars:100..5000": "스타 100~5000",
      "has:note": "노트 있음",
      "has:tags": "태그 있음",
      "has:brief": "브리프 있음",
      "is:archived": "보관됨",
      "is:active": "적극적으로 유지됨",
      "is:stale": "정체됨 (최근 푸시 없음)",
      "is:starred": "스타함",
    },
  },
};

function resolveLocale(locale?: string | null): SupportedLocale {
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

// ---------------------------------------------------------------------------
// 低階工具
// ---------------------------------------------------------------------------

/** 去除控制字元（C0 與 DEL）。 */
function stripControl(text: string): string {
  let out = "";
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) continue;
    out += text.charAt(index);
  }
  return out;
}

/** 空白字元（含全形空格）。 */
function isSpace(ch: string): boolean {
  return (
    ch === " " ||
    ch === "\t" ||
    ch === "\n" ||
    ch === "\r" ||
    ch === "\f" ||
    ch === "\v" ||
    ch === "　"
  );
}

/** 截斷過長輸入，且不切開 surrogate pair。 */
function clampQuery(raw: unknown): string {
  if (typeof raw !== "string" || raw.length === 0) return "";
  if (raw.length <= MAX_SEARCH_QUERY_CHARS) return raw;
  let end = MAX_SEARCH_QUERY_CHARS;
  const code = raw.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  return raw.slice(0, end);
}

/** 讀取引號內容；未閉合時讀到字串結尾。 */
function readQuoted(text: string, start: number): { value: string; end: number } {
  let index = start + 1;
  while (index < text.length && !QUOTE_CLOSE.has(text.charAt(index))) index += 1;
  const value = text.slice(start + 1, index);
  return { value, end: index < text.length ? index + 1 : index };
}

/** 運算子別名解析。 */
function resolveKind(key: string): SearchChipKind | null {
  return KIND_ALIASES.get(key.toLowerCase()) ?? null;
}

/** 決定性晶片 id。 */
function chipId(kind: SearchChipKind, value: string, negated: boolean): string {
  const key = stripControl(value).replace(/[\s"]+/g, "_").toLowerCase();
  return (negated ? "-" : "") + kind + ":" + key;
}

/** stars: 的合法值檢查。 */
function isValidStars(value: string): boolean {
  const range = /^(\d+)\.\.(\d+)$/.exec(value);
  if (range) return Number(range[1]) <= Number(range[2]);
  return /^(?:[<>]=?\d+|\d+)$/.test(value);
}

/** 正規化並驗證晶片值；不合法時回傳 null（該 token 退回自由文字）。 */
function normalizeChipValue(kind: SearchChipKind, value: string): string | null {
  const cleaned = stripControl(value).replace(/"/g, "").trim();
  if (!cleaned) return null;
  switch (kind) {
    case "has": {
      const lower = cleaned.toLowerCase();
      return HAS_VALUES.has(lower) ? lower : null;
    }
    case "is": {
      const lower = cleaned.toLowerCase();
      return IS_VALUES.has(lower) ? lower : null;
    }
    case "stars":
      return isValidStars(cleaned) ? cleaned : null;
    default:
      return cleaned;
  }
}

/** 晶片值的輸出格式：含空白或冒號時加上雙引號。 */
function formatValue(value: string): string {
  const cleaned = stripControl(value).replace(/"/g, "");
  if (!cleaned) return "";
  if (/[\s:]/.test(cleaned)) return "\"" + cleaned + "\"";
  return cleaned;
}

// ---------------------------------------------------------------------------
// 掃描器
// ---------------------------------------------------------------------------

interface ScannedToken {
  raw: string;
  start: number;
  end: number;
  negated: boolean;
  /** 運算子名稱；非運算子 token 為空字串。 */
  key: string;
  /** 運算子值；自由文字 token 為整段文字。 */
  value: string;
}

/**
 * 單次線性走訪，把查詢切成 token。
 *
 * 不使用任何以輸入建構的正則表達式，故無 backtracking 風險。
 */
function scanTokens(text: string): ScannedToken[] {
  const tokens: ScannedToken[] = [];
  const length = text.length;
  let index = 0;

  while (index < length) {
    while (index < length && isSpace(text.charAt(index))) index += 1;
    if (index >= length) break;

    const start = index;
    let negated = false;
    if (text.charAt(index) === "-") {
      negated = true;
      index += 1;
    }

    const headStart = index;
    while (
      index < length &&
      !isSpace(text.charAt(index)) &&
      !COLONS.has(text.charAt(index)) &&
      !QUOTE_OPEN.has(text.charAt(index))
    ) {
      index += 1;
    }
    const head = text.slice(headStart, index);
    const hasColon = index < length && COLONS.has(text.charAt(index));

    if (hasColon && head.length > 0) {
      index += 1;
      // lang: rust 與 lang:rust 等價：冒號後允許空白。
      while (
        index < length &&
        (text.charAt(index) === " " || text.charAt(index) === "\t")
      ) {
        index += 1;
      }
      let value = "";
      if (index < length && QUOTE_OPEN.has(text.charAt(index))) {
        const quoted = readQuoted(text, index);
        value = quoted.value;
        index = quoted.end;
      } else {
        const valueStart = index;
        while (index < length && !isSpace(text.charAt(index))) index += 1;
        value = text.slice(valueStart, index);
      }
      tokens.push({
        raw: text.slice(start, index),
        start,
        end: index,
        negated,
        key: head,
        value,
      });
      continue;
    }

    if (head.length > 0) {
      tokens.push({
        raw: text.slice(start, index),
        start,
        end: index,
        negated,
        key: "",
        value: head,
      });
      continue;
    }

    // 開頭就是引號或冒號：自由文字 token。
    if (index < length && QUOTE_OPEN.has(text.charAt(index))) {
      const quoted = readQuoted(text, index);
      index = quoted.end;
      tokens.push({
        raw: text.slice(start, index),
        start,
        end: index,
        negated,
        key: "",
        value: quoted.value,
      });
      continue;
    }

    if (index < length) {
      index += 1;
      while (index < length && !isSpace(text.charAt(index))) index += 1;
      const raw = text.slice(start, index);
      tokens.push({ raw, start, end: index, negated, key: "", value: raw });
      continue;
    }

    const raw = text.slice(start, index);
    tokens.push({ raw, start, end: index, negated, key: "", value: raw });
  }

  return tokens;
}

/** 把掃描到的 token 轉成晶片；不合法時回傳 null。 */
function toChip(token: ScannedToken): SearchFilterChip | null {
  if (!token.key) return null;
  const kind = resolveKind(token.key);
  if (!kind) return null;
  const value = normalizeChipValue(kind, token.value);
  if (value === null) return null;
  return {
    id: chipId(kind, value, token.negated),
    kind,
    value,
    negated: token.negated,
    rawToken: stripControl(token.raw),
  };
}

// ---------------------------------------------------------------------------
// 公開 API
// ---------------------------------------------------------------------------

/**
 * 把任意搜尋字串拆解為結構化晶片與自由文字。
 *
 * - 未知運算子、網址、無效值一律保留在自由文字中，既不誤吞也不拋例外。
 * - 相同晶片以大小寫不敏感的方式去重，保留第一次出現者。
 * - 超過 MAX_SEARCH_QUERY_CHARS 的輸入會安全截斷。
 */
export function parseSearchQueryToChips(rawQuery: string): ParsedSearchQuery {
  const text = clampQuery(rawQuery);
  const chips: SearchFilterChip[] = [];
  const freeTokens: string[] = [];
  const seen = new Set<string>();

  for (const token of scanTokens(text)) {
    const chip = toChip(token);
    if (!chip) {
      const raw = stripControl(token.raw).trim();
      if (raw) freeTokens.push(raw);
      continue;
    }
    const key = chip.kind + "|" + (chip.negated ? "1" : "0") + "|" + chip.value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    chips.push(chip);
  }

  return { chips, freeText: freeTokens.join(" "), freeTokens };
}

/**
 * 把晶片與自由文字序列化回標準搜尋字串。
 *
 * 晶片依傳入順序排在前面，自由文字接在後面；含空白的值會自動補上雙引號。
 */
export function serializeSearchChips(parsed: {
  chips: readonly SearchFilterChip[];
  freeText?: string;
}): string {
  const parts: string[] = [];
  const chips = Array.isArray(parsed?.chips) ? parsed.chips : [];
  for (const chip of chips) {
    if (!chip || typeof chip.kind !== "string") continue;
    const value = formatValue(chip.value ?? "");
    if (!value) continue;
    parts.push((chip.negated ? "-" : "") + chip.kind + ":" + value);
  }
  const free = stripControl(
    typeof parsed?.freeText === "string" ? parsed.freeText : "",
  ).trim();
  if (free) parts.push(free);
  return parts.join(" ");
}

/**
 * 新增／切換一顆晶片。
 *
 * - 查詢中已有相同種類與相同值（大小寫不敏感）的晶片時，切換其否定旗標；
 *   若否定旗標本來就相同則原樣不動（冪等）。
 * - 否則把新晶片附加在查詢末端。
 * - 值不合法時原樣返回查詢。
 */
export function upsertSearchChip(
  rawQuery: string,
  chip: { kind: SearchChipKind; value: string; negated?: boolean },
): string {
  const parsed = parseSearchQueryToChips(rawQuery);
  if (!chip || typeof chip.kind !== "string") {
    return serializeSearchChips(parsed);
  }
  const kind = resolveKind(chip.kind);
  if (!kind) return serializeSearchChips(parsed);
  const value = normalizeChipValue(kind, chip.value ?? "");
  if (value === null) return serializeSearchChips(parsed);

  const negated = chip.negated === true;
  const wanted = value.toLowerCase();
  const index = parsed.chips.findIndex(
    (existing) => existing.kind === kind && existing.value.toLowerCase() === wanted,
  );

  const next = parsed.chips.slice();
  if (index >= 0) {
    const existing = next[index]!;
    if (existing.negated === negated) {
      return serializeSearchChips({ chips: next, freeText: parsed.freeText });
    }
    next[index] = {
      ...existing,
      negated,
      id: chipId(kind, existing.value, negated),
    };
    return serializeSearchChips({ chips: next, freeText: parsed.freeText });
  }

  next.push({
    id: chipId(kind, value, negated),
    kind,
    value,
    negated,
    rawToken: (negated ? "-" : "") + kind + ":" + formatValue(value),
  });
  return serializeSearchChips({ chips: next, freeText: parsed.freeText });
}

/**
 * 依晶片 id 移除一顆晶片。
 *
 * 找不到對應 id 時原樣返回輸入，不做任何更動。
 */
export function removeSearchChip(rawQuery: string, chipId: string): string {
  const parsed = parseSearchQueryToChips(rawQuery);
  if (typeof chipId !== "string" || !chipId) return rawQuery;
  const next = parsed.chips.filter((chip) => chip.id !== chipId);
  if (next.length === parsed.chips.length) return rawQuery;
  return serializeSearchChips({ chips: next, freeText: parsed.freeText });
}

/** 詞彙表對應的晶片種類。 */
function vocabularyFor(
  vocabulary: SearchAutocompleteVocabulary,
  kind: SearchChipKind,
): readonly string[] {
  switch (kind) {
    case "lang":
      return vocabulary.languages ?? [];
    case "tag":
      return vocabulary.tags ?? [];
    case "topic":
      return vocabulary.topics ?? [];
    case "curator":
      return vocabulary.curators ?? [];
    case "license":
      return vocabulary.licenses ?? [];
    default:
      return [];
  }
}

function resolveLimit(value: number | undefined, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  if (value <= 0) return 0;
  return Math.floor(value);
}

/** 自動補全插入文字中的值格式：含空白或冒號時加上雙引號。 */
function formatInsertValue(value: string): string {
  const cleaned = stripControl(value).replace(/"/g, "");
  if (!cleaned) return "";
  if (/[\s:]/.test(cleaned)) return "\"" + cleaned + "\"";
  return cleaned;
}

/**
 * 依游標位置產生 Raycast 風格的自動補全建議。
 *
 * - 游標前的片段含有冒號時，提供該運算子的合法值建議（內建值 + 詞彙表值）。
 * - 否則提供符合前綴的運算子名稱建議，以及詞彙表中符合前綴的完整值建議。
 * - replaceStart / replaceEnd 指向被取代的 token 起訖；插入時請以
 *   rawQuery.slice(0, replaceStart) + insertText + rawQuery.slice(replaceEnd) 組合。
 */
export function suggestQueryCompletions(
  rawQuery: string,
  cursorOffset: number,
  vocabulary: SearchAutocompleteVocabulary = {},
  locale?: string,
  limit?: number,
): SearchCompletionSuggestion[] {
  const text = clampQuery(rawQuery);
  const max = resolveLimit(limit, DEFAULT_COMPLETION_LIMIT);
  if (max === 0) return [];

  const cursor =
    typeof cursorOffset === "number" && Number.isFinite(cursorOffset)
      ? Math.max(0, Math.min(Math.floor(cursorOffset), text.length))
      : text.length;

  const copy = LOCALE_COPY[resolveLocale(locale)];

  // 找出游標所在的 token。
  let replaceStart = cursor;
  let replaceEnd = cursor;
  let prefix = "";
  const tokens = scanTokens(text);
  for (const token of tokens) {
    if (cursor - 1 >= token.start && cursor - 1 < token.end) {
      replaceStart = token.start;
      replaceEnd = token.end;
      prefix = text.slice(token.start, cursor);
      break;
    }
  }

  const negated = prefix.startsWith("-");
  const bare = negated ? prefix.slice(1) : prefix;
  const colonIndex = bare.indexOf(":");
  const suggestions: SearchCompletionSuggestion[] = [];

  const pushValue = (kind: SearchChipKind, value: string, description: string): void => {
    const formatted = formatInsertValue(value);
    if (!formatted) return;
    const sign = negated ? "-" : "";
    suggestions.push({
      insertText: sign + kind + ":" + formatted + " ",
      displayLabel: sign + kind + ":" + formatted,
      description,
      category: "value",
      replaceStart,
      replaceEnd,
    });
  };

  if (colonIndex >= 0) {
    const kind = resolveKind(bare.slice(0, colonIndex));
    const typed = bare.slice(colonIndex + 1).toLowerCase();
    if (kind) {
      for (const fixed of FIXED_VALUES.get(kind) ?? []) {
        if (!fixed.toLowerCase().startsWith(typed)) continue;
        const template = copy.valueTemplates[kind];
        pushValue(
          kind,
          fixed,
          copy.fixedValues[kind + ":" + fixed] ?? template.replace("{value}", fixed),
        );
      }
      const template = copy.valueTemplates[kind];
      for (const value of vocabularyFor(vocabulary ?? {}, kind)) {
        if (typeof value !== "string") continue;
        const trimmed = value.trim();
        if (!trimmed) continue;
        if (!trimmed.toLowerCase().startsWith(typed)) continue;
        pushValue(kind, trimmed, template.replace("{value}", trimmed));
      }
    }
    return suggestions.slice(0, max);
  }

  const lower = bare.toLowerCase();
  const sign = negated ? "-" : "";
  for (const kind of SEARCH_CHIP_KINDS) {
    if (!kind.startsWith(lower)) continue;
    suggestions.push({
      insertText: sign + kind + ":",
      displayLabel: sign + kind + ":",
      description: copy.operators[kind],
      category: "operator",
      replaceStart,
      replaceEnd,
    });
  }

  if (lower.length > 0) {
    for (const kind of VALUE_KINDS) {
      const template = copy.valueTemplates[kind];
      for (const value of vocabularyFor(vocabulary ?? {}, kind)) {
        if (typeof value !== "string") continue;
        const trimmed = value.trim();
        if (!trimmed) continue;
        if (!trimmed.toLowerCase().startsWith(lower)) continue;
        pushValue(kind, trimmed, template.replace("{value}", trimmed));
      }
    }
  }

  return suggestions.slice(0, max);
}
