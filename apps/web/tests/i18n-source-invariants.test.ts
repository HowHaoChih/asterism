/**
 * Source-level invariants for the five-locale copy embedded in apps/web and
 * packages/core.
 *
 * Besides the main web catalogue, both packages keep dozens of local tables
 * (dialog strings, export labels, engine reports) that key their copy by
 * locale. TypeScript checks many of them, but a missing key in an untyped
 * table, a lost `{placeholder}` or a mainland/traditional term slip can still
 * pass a normal build. This test reads the TypeScript sources, finds every
 * locale-keyed object, resolves same-file constants and spreads, and compares
 * key sets, interpolation placeholders and Chinese script/terminology across
 * all five locales.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SUPPORTED_LOCALES, type SupportedLocale } from "@asterism/core";

const LOCALES = [...SUPPORTED_LOCALES] as SupportedLocale[];
const LOCALE_CODES = new Set<string>(LOCALES);
const WEB_SRC = fileURLToPath(new URL("../src", import.meta.url));
const CORE_SRC = fileURLToPath(new URL("../../../packages/core/src", import.meta.url));

function collectSourceFiles(root: string, out: string[] = []): string[] {
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) {
      collectSourceFiles(full, out);
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\./.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

/**
 * Tables that intentionally do not list all five locales.
 *
 * - `i18n/index.ts` is the lazy loader map; zh-TW is bundled statically.
 * - `i18n/messages.ts` is the test barrel and is covered by the runtime test.
 * - `demoLocale.ts` stores the demo snapshot in zh-TW and translates only the
 *   other four locales.
 * - `demo/snapshot.ts` seeds demo summaries and briefs in zh-TW and English.
 */
const PARTIAL_TABLE_ALLOWLIST = new Set([
  "apps/web/src/i18n/index.ts",
  "apps/web/src/i18n/messages.ts",
  "apps/web/src/store/demoLocale.ts",
  "packages/core/src/demo/snapshot.ts",
]);

/** An optional two-part title in English has no CJK counterpart split. */
const OPTIONAL_KEY_ALLOWLIST = new Map<string, ReadonlySet<string>>([
  ["apps/web/src/views/explore/ContributionRadarTrigger.tsx", new Set(["lead"])],
]);

interface Token {
  kind: "string" | "template" | "ident" | "number" | "punct" | "regex";
  value: string;
  start: number;
}

function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  const n = src.length;
  const regexPrefixChars = new Set(["=", "(", ":", ",", "!", "&", "|", "?", "{", "}", ";", "[", "]", ">", "=>"]);
  const regexKeywords = new Set([
    "return",
    "typeof",
    "instanceof",
    "in",
    "of",
    "new",
    "delete",
    "void",
    "throw",
    "case",
    "do",
    "else",
    "yield",
    "await",
  ]);

  const skipString = (start: number, quote: string): number => {
    let j = start + 1;
    while (j < n) {
      if (src[j] === "\\") {
        j += 2;
        continue;
      }
      if (src[j] === quote) return j + 1;
      j += 1;
    }
    return n;
  };

  const skipTemplate = (start: number): number => {
    let j = start + 1;
    while (j < n) {
      if (src[j] === "\\") {
        j += 2;
        continue;
      }
      if (src[j] === "`") return j + 1;
      if (src[j] === "$" && src[j + 1] === "{") {
        j += 2;
        let depth = 1;
        while (j < n && depth > 0) {
          const c = src[j]!;
          if (c === "\\") {
            j += 2;
            continue;
          }
          if (c === '"' || c === "'") {
            j = skipString(j, c);
            continue;
          }
          if (c === "`") {
            j = skipTemplate(j);
            continue;
          }
          if (c === "/" && src[j + 1] === "/") {
            while (j < n && src[j] !== "\n") j += 1;
            continue;
          }
          if (c === "/" && src[j + 1] === "*") {
            j += 2;
            while (j < n && !(src[j] === "*" && src[j + 1] === "/")) j += 1;
            j += 2;
            continue;
          }
          if (c === "{") depth += 1;
          else if (c === "}") depth -= 1;
          j += 1;
        }
        continue;
      }
      j += 1;
    }
    return n;
  };

  let i = 0;
  while (i < n) {
    const c = src[i]!;
    if (/\s/.test(c)) {
      i += 1;
      continue;
    }
    if (c === "/" && src[i + 1] === "/") {
      while (i < n && src[i] !== "\n") i += 1;
      continue;
    }
    if (c === "/" && src[i + 1] === "*") {
      i += 2;
      while (i < n && !(src[i] === "*" && src[i + 1] === "/")) i += 1;
      i += 2;
      continue;
    }
    if (c === "/") {
      const prev = tokens[tokens.length - 1];
      if (
        !prev ||
        (prev.kind === "punct" && regexPrefixChars.has(prev.value)) ||
        (prev.kind === "ident" && regexKeywords.has(prev.value))
      ) {
        let j = i + 1;
        let inClass = false;
        while (j < n) {
          const d = src[j]!;
          if (d === "\\") {
            j += 2;
            continue;
          }
          if (d === "\n") break;
          if (d === "[") inClass = true;
          else if (d === "]") inClass = false;
          else if (d === "/" && !inClass) break;
          j += 1;
        }
        j += 1;
        while (j < n && /[a-z]/i.test(src[j]!)) j += 1;
        tokens.push({ kind: "regex", value: src.slice(i, j), start: i });
        i = j;
        continue;
      }
    }
    if (c === '"' || c === "'") {
      const end = skipString(i, c);
      tokens.push({ kind: "string", value: src.slice(i + 1, end - 1), start: i });
      i = end;
      continue;
    }
    if (c === "`") {
      const end = skipTemplate(i);
      tokens.push({ kind: "template", value: src.slice(i + 1, end - 1), start: i });
      i = end;
      continue;
    }
    if (/[A-Za-z_$]/.test(c)) {
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_$]/.test(src[j]!)) j += 1;
      tokens.push({ kind: "ident", value: src.slice(i, j), start: i });
      i = j;
      continue;
    }
    if (/[0-9]/.test(c)) {
      let j = i + 1;
      while (j < n && /[0-9.]/.test(src[j]!)) j += 1;
      tokens.push({ kind: "number", value: src.slice(i, j), start: i });
      i = j;
      continue;
    }
    const multi = src.startsWith("...", i) ? "..." : src.startsWith("=>", i) ? "=>" : null;
    if (multi) {
      tokens.push({ kind: "punct", value: multi, start: i });
      i += multi.length;
      continue;
    }
    tokens.push({ kind: "punct", value: c, start: i });
    i += 1;
  }
  return tokens;
}

interface Prop {
  key: string;
  valueStart: number;
  valueEnd: number;
}

type RawEntry = { kind: "prop"; key: string; valueStart: number; valueEnd: number } | { kind: "spread"; name: string };

interface FileAnalysis {
  rel: string;
  tokens: Token[];
  lineOf: (tokenIndex: number) => number;
  objects: Set<number>;
  closeOf: Map<number, number>;
  namedObjects: Map<string, number>;
  effectiveProps: (open: number) => Prop[];
  leaves: (start: number, end: number, prefix: string) => Map<string, string>;
}

const PROJECT_ROOT = path.resolve(WEB_SRC, "../../..");

function analyzeFile(file: string): FileAnalysis {
  const src = readFileSync(file, "utf8");
  const tokens = tokenize(src);
  const rel = path.relative(PROJECT_ROOT, file).split(path.sep).join("/");

  // Pair every bracket so nested objects/arrays can be sliced safely.
  const closeOf = new Map<number, number>();
  const objects = new Set<number>();
  const stack: number[] = [];
  const expected: Record<string, string> = { ")": "(", "]": "[", "}": "{" };
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!;
    if (token.kind !== "punct") continue;
    if (token.value === "{" || token.value === "[" || token.value === "(") {
      stack.push(i);
      if (token.value === "{") objects.add(i);
    } else if (token.value === ")" || token.value === "]" || token.value === "}") {
      const open = stack.pop();
      if (open !== undefined && tokens[open]!.value === expected[token.value]) closeOf.set(open, i);
    }
  }

  const namedObjects = new Map<string, number>();
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!;
    if (token.kind !== "ident" || !["const", "let", "var"].includes(token.value)) continue;
    const nameToken = tokens[i + 1];
    if (!nameToken || nameToken.kind !== "ident") continue;
    let depth = 0;
    let eq = -1;
    for (let j = i + 2; j < tokens.length; j += 1) {
      const candidate = tokens[j]!;
      if (candidate.kind !== "punct") continue;
      if ("([{".includes(candidate.value)) depth += 1;
      else if (")]}".includes(candidate.value)) depth -= 1;
      else if (candidate.value === "=" && depth === 0) {
        eq = j;
        break;
      } else if (candidate.value === ";" && depth === 0) break;
    }
    if (eq < 0) continue;
    let valueIndex = eq + 1;
    // Unwrap simple wrappers such as Object.freeze({ ... }).
    while (valueIndex < tokens.length && valueIndex <= eq + 4) {
      const candidate = tokens[valueIndex]!;
      if (candidate.kind === "punct" && candidate.value === "{") break;
      if (candidate.kind === "punct" && (candidate.value === "(" || candidate.value === ".")) {
        valueIndex += 1;
        continue;
      }
      if (candidate.kind === "ident") {
        valueIndex += 1;
        continue;
      }
      break;
    }
    if (objects.has(valueIndex)) namedObjects.set(nameToken.value, valueIndex);
  }

  const propsCache = new Map<number, RawEntry[]>();
  const rawEntries = (open: number): RawEntry[] => {
    const cached = propsCache.get(open);
    if (cached) return cached;
    const close = closeOf.get(open);
    const entries: RawEntry[] = [];
    if (close === undefined) {
      propsCache.set(open, entries);
      return entries;
    }
    const handle = (start: number, end: number) => {
      if (start > end) return;
      const first = tokens[start]!;
      if (first.kind === "punct" && first.value === "...") {
        const target = tokens[start + 1];
        if (target?.kind === "ident") entries.push({ kind: "spread", name: target.value });
        return;
      }
      const second = tokens[start + 1];
      if (
        (first.kind === "string" || first.kind === "ident") &&
        second?.kind === "punct" &&
        second.value === ":"
      ) {
        entries.push({ kind: "prop", key: first.value, valueStart: start + 2, valueEnd: end });
        return;
      }
      if (first.kind === "ident" && start === end) {
        entries.push({ kind: "prop", key: first.value, valueStart: start, valueEnd: start });
      }
    };
    let segmentStart = open + 1;
    let depth = 0;
    for (let i = open + 1; i < close; i += 1) {
      const token = tokens[i]!;
      if (token.kind !== "punct") continue;
      if ("([{".includes(token.value)) depth += 1;
      else if (")]}".includes(token.value)) depth -= 1;
      else if (token.value === "," && depth === 0) {
        handle(segmentStart, i - 1);
        segmentStart = i + 1;
      }
    }
    handle(segmentStart, close - 1);
    propsCache.set(open, entries);
    return entries;
  };

  const effectiveProps = (open: number, seen: Set<number> = new Set()): Prop[] => {
    const out: Prop[] = [];
    for (const entry of rawEntries(open)) {
      if (entry.kind === "prop") {
        out.push({
          key: entry.key,
          valueStart: entry.valueStart,
          valueEnd: entry.valueEnd,
        });
      } else {
        const target = namedObjects.get(entry.name);
        if (target === undefined || seen.has(target)) continue;
        seen.add(target);
        out.push(...effectiveProps(target, seen));
        seen.delete(target);
      }
    }
    return out;
  };

  const unwrap = (start: number, end: number): [number, number] => {
    let s = start;
    let e = end;
    while (
      s <= e &&
      tokens[s]!.kind === "punct" &&
      tokens[s]!.value === "(" &&
      closeOf.get(s) === e
    ) {
      s += 1;
      e -= 1;
    }
    let depth = 0;
    for (let i = s; i <= e; i += 1) {
      const token = tokens[i]!;
      if (token.kind === "punct") {
        if ("([{".includes(token.value)) depth += 1;
        else if (")]}".includes(token.value)) depth -= 1;
      } else if (
        depth === 0 &&
        token.kind === "ident" &&
        (token.value === "as" || token.value === "satisfies")
      ) {
        e = i - 1;
        break;
      }
    }
    return [s, e];
  };

  const leaves = (start: number, end: number, prefix: string): Map<string, string> => {
    const [s, e] = unwrap(start, end);
    const out = new Map<string, string>();
    if (s > e) return out;
    const first = tokens[s]!;
    if (s === e && (first.kind === "string" || first.kind === "template")) {
      out.set(prefix, first.value);
      return out;
    }
    if (first.kind === "punct" && first.value === "{" && closeOf.get(s) === e) {
      return leavesFromObject(s, prefix);
    }
    if (first.kind === "ident" && s === e) {
      const target = namedObjects.get(first.value);
      if (target !== undefined) return leavesFromObject(target, prefix);
    }
    if (first.kind === "punct" && first.value === "[" && closeOf.get(s) === e) {
      let segmentStart = s + 1;
      let depth = 0;
      let index = 0;
      const handle = (a: number, b: number) => {
        if (a > b) return;
        const childPrefix = prefix ? `${prefix}.${index}` : String(index);
        index += 1;
        for (const [key, value] of leaves(a, b, childPrefix)) out.set(key, value);
      };
      for (let i = s + 1; i < e; i += 1) {
        const token = tokens[i]!;
        if (token.kind !== "punct") continue;
        if ("([{".includes(token.value)) depth += 1;
        else if (")]}".includes(token.value)) depth -= 1;
        else if (token.value === "," && depth === 0) {
          handle(segmentStart, i - 1);
          segmentStart = i + 1;
        }
      }
      handle(segmentStart, e - 1);
      return out;
    }
    let text = "";
    for (let i = s; i <= e; i += 1) {
      const token = tokens[i]!;
      if (token.kind === "string" || token.kind === "template") text += token.value;
    }
    out.set(prefix, text || "<expression>");
    return out;
  };

  const leavesFromObject = (
    open: number,
    prefix: string,
    ancestors: Set<number> = new Set(),
  ): Map<string, string> => {
    const out = new Map<string, string>();
    if (ancestors.has(open)) return out;
    ancestors.add(open);
    for (const prop of effectiveProps(open)) {
      const childPrefix = prefix ? `${prefix}.${prop.key}` : prop.key;
      for (const [key, value] of leaves(prop.valueStart, prop.valueEnd, childPrefix)) {
        out.set(key, value);
      }
    }
    ancestors.delete(open);
    return out;
  };

  const lineStarts = [0];
  for (let i = 0; i < src.length; i += 1) if (src[i] === "\n") lineStarts.push(i + 1);
  const lineOf = (tokenIndex: number): number => {
    const offset = tokens[tokenIndex]?.start ?? 0;
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid]! <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };

  return {
    rel,
    tokens,
    lineOf,
    objects,
    closeOf,
    namedObjects,
    effectiveProps,
    leaves,
  };
}

function placeholders(value: string): string[] {
  return [...value.matchAll(/(?<!\$)\{([A-Za-z_][A-Za-z0-9_]*)\}/g)]
    .map((match) => match[1])
    .sort();
}

const TAIWAN_ONLY_TERMS = [
  "專案",
  "設定",
  "捲動",
  "預設",
  "檔案",
  "連結",
  "系統匣",
  "標籤",
  "程式碼",
  "資料庫",
  "快取",
  "列印",
  "匯出",
  "匯入",
  "伺服器",
  "用戶",
  "滑鼠",
  "網路",
  "記憶體",
  "訊息",
  "視窗",
  "登入",
  "註冊",
  "隱私權",
  "權限",
  "群組",
  "檢視",
  "佇列",
  "陣列",
  "物件",
  "函式",
  "迴圈",
  "模組",
  "資料結構",
  "臺灣",
  "軟體",
  "硬體",
  "應用程式",
  "資料夾",
  "剪貼簿",
  "垃圾桶",
  "帳號",
  "頭像",
  "預覽",
  "螢幕",
  "解析度",
  "藍芽",
  "視訊",
  "影片",
  "資訊",
  "復原",
  "繁體",
  "簡體",
  "觸控",
  "下載",
  "上傳",
  "點擊",
  "設置",
  "默認",
  "鏈接",
  "滾動",
  "文件夾",
  "隊列",
  "註解",
  "參數",
  "變數",
  "類別",
  "套件",
  "網頁",
  "信箱",
  "音效",
  "隨身碟",
  "硬碟",
  "資料",
  "程式",
  "執行",
  "顯示",
  "篩選",
  "進度條",
  "收藏夾",
  "關鍵詞",
  "評論",
  "轉發",
  "點贊",
];

const TRADITIONAL_ONLY_CHARS = [
  ..."專設預檔結標籤繫複匯說語讀開關閉應該樣轉選擇個們來這麼沒過還讓經給對當從產實點無為會學現發變動電腦網頁處據測試類別統計範圍執碼數據庫緩佇圖顏邊緣記憶體戶錯誤訊載覽廢棄檢驗視環欄導隊隨機華園圓團壓續線細終組綠維聲職聽臟藥觀覺認識議護質貝貨費資賽贏車輪輸農適遺醫釋鐘鐵銀錢鍵長門問聞間閱陣陸陳陰陽階際雙雜雞難雲韓頂順顯風飛餘館魯鹽麥黃齊齒龍龜",
];

const SIMPLIFIED_ONLY_CHARS = [
  ..."个这设计预网络电标签语说读开关闭应该样转选择们来么没过还让经给对当从产实点无为会学现发动脑页处据测试类统计范围执码数据库缓图颜边缘记忆体户错误讯载览废弃检验视环栏导队随机华园圆团压续线细终组绿维声职听脏药观觉认识议护质贝货费资赛赢车轮输农适遗医释钟铁银钱键长门问闻间阅阵陆陈阴阳阶际双杂鸡难云韩顶顺显风飞馆鲁盐麦黄齐齿龙龟",
];

interface AnalysedTable {
  rel: string;
  line: number;
  leavesByLocale: Map<SupportedLocale, Map<string, string>>;
}

function inspectSources() {
  const files = [...collectSourceFiles(WEB_SRC), ...collectSourceFiles(CORE_SRC)];
  const tables: AnalysedTable[] = [];
  const labelGroups = new Map<
    string,
    { rel: string; line: number; byLocale: Map<SupportedLocale, Map<string, string>> }
  >();
  const localePrefixes: Record<string, SupportedLocale> = {
    EN: "en",
    ZH_TW: "zh-TW",
    ZH_CN: "zh-CN",
    JA: "ja",
    KO: "ko",
  };

  for (const file of files) {
    const analysis = analyzeFile(file);
    const { rel, lineOf, objects, closeOf, effectiveProps, leaves, namedObjects } = analysis;
    if (PARTIAL_TABLE_ALLOWLIST.has(rel)) continue;

    for (const open of objects) {
      const props = effectiveProps(open);
      const localeProps = props.filter((prop) => LOCALE_CODES.has(prop.key));
      if (localeProps.length < 2) continue;
      const line = lineOf(open);
      const byLocale = new Map<SupportedLocale, Map<string, string>>();
      for (const prop of localeProps) {
        byLocale.set(prop.key as SupportedLocale, leaves(prop.valueStart, prop.valueEnd, ""));
      }

      // Alias maps such as { en: "en", ja: "ja", ko: "ko" } carry codes, not copy.
      const allLocaleCodeValues = [...byLocale.values()].every((map) =>
        [...map.values()].every((value) => LOCALE_CODES.has(value)),
      );
      if (allLocaleCodeValues) continue;

      tables.push({ rel, line, leavesByLocale: byLocale });
    }

    for (const [name, open] of namedObjects) {
      const match = /^(EN|ZH_TW|ZH_CN|JA|KO)_(.+)$/.exec(name);
      if (!match) continue;
      const close = closeOf.get(open);
      if (close === undefined) continue;
      const locale = localePrefixes[match[1]!]!;
      const groupKey = `${rel}::${match[2]}`;
      let group = labelGroups.get(groupKey);
      if (!group) {
        group = { rel, line: lineOf(open), byLocale: new Map() };
        labelGroups.set(groupKey, group);
      }
      group.byLocale.set(locale, leaves(open, close, ""));
    }
  }

  return { tables, labelGroups };
}

function compareLocaleSet(
  label: string,
  byLocale: Map<SupportedLocale, Map<string, string>>,
  rel: string,
  allowExtraKeys: ReadonlySet<string> = new Set(),
): string[] {
  const problems: string[] = [];
  const missingLocales = LOCALES.filter((locale) => !byLocale.has(locale));
  if (missingLocales.length > 0) {
    problems.push(`${label} (${rel}) is missing locales: ${missingLocales.join(", ")}`);
    return problems;
  }
  const reference = byLocale.get("zh-TW")!;
  const refKeys = [...reference.keys()];
  for (const locale of LOCALES) {
    if (locale === "zh-TW") continue;
    const map = byLocale.get(locale)!;
    const keys = [...map.keys()];
    const missing = refKeys.filter((key) => !map.has(key) && !allowExtraKeys.has(key));
    const extra = keys.filter((key) => !reference.has(key) && !allowExtraKeys.has(key));
    if (missing.length > 0 || extra.length > 0) {
      problems.push(
        `${label} (${rel}) ${locale} key mismatch: missing [${missing.join(", ")}], extra [${extra.join(", ")}]`,
      );
    }
  }
  const union = new Set<string>();
  for (const map of byLocale.values()) for (const key of map.keys()) union.add(key);
  for (const key of union) {
    if (allowExtraKeys.has(key)) continue;
    const expected = placeholders(reference.get(key) ?? "");
    for (const locale of LOCALES) {
      const value = byLocale.get(locale)!.get(key);
      if (value === undefined) continue;
      if (JSON.stringify(placeholders(value)) !== JSON.stringify(expected)) {
        problems.push(
          `${label} (${rel}) ${locale}/${key} placeholder mismatch: ${JSON.stringify(value)} vs ${JSON.stringify(reference.get(key))}`,
        );
      }
    }
  }
  // Chinese script and terminology must stay in each locale's own script.
  for (const [key, value] of byLocale.get("zh-CN")!) {
    for (const term of TAIWAN_ONLY_TERMS) {
      if (value.includes(term)) problems.push(`${label} (${rel}) zh-CN/${key} uses Taiwan term "${term}": ${JSON.stringify(value)}`);
    }
    for (const char of TRADITIONAL_ONLY_CHARS) {
      if (value.includes(char)) problems.push(`${label} (${rel}) zh-CN/${key} uses traditional character "${char}": ${JSON.stringify(value)}`);
    }
  }
  for (const [key, value] of byLocale.get("zh-TW")!) {
    for (const char of SIMPLIFIED_ONLY_CHARS) {
      if (value.includes(char)) problems.push(`${label} (${rel}) zh-TW/${key} uses simplified character "${char}": ${JSON.stringify(value)}`);
    }
  }
  return problems;
}

const { tables, labelGroups } = inspectSources();

describe("embedded five-locale i18n tables", () => {
  it("finds the embedded locale tables in both apps/web and packages/core", () => {
    expect(tables.length).toBeGreaterThan(200);
    expect(tables.some((table) => table.rel.startsWith("apps/web/src/"))).toBe(true);
    expect(tables.some((table) => table.rel.startsWith("packages/core/src/"))).toBe(true);
    const completeLabelGroups = [...labelGroups.values()].filter(
      (group) => group.byLocale.size === LOCALES.length,
    );
    expect(completeLabelGroups.length).toBeGreaterThanOrEqual(6);
  });

  it("ships all five locales with identical keys and placeholders in every embedded table", () => {
    const problems: string[] = [];
    for (const table of tables) {
      problems.push(
        ...compareLocaleSet(`table@${table.line}`, table.leavesByLocale, table.rel, OPTIONAL_KEY_ALLOWLIST.get(table.rel)),
      );
    }
    expect(problems).toEqual([]);
  });

  it("keeps every per-locale label constant complete and placeholder-consistent", () => {
    const problems: string[] = [];
    for (const [groupKey, group] of labelGroups) {
      if (group.byLocale.size < LOCALES.length) {
        // EN_COPY / EN_STRINGS are partial bases spread into a full table.
        continue;
      }
      problems.push(...compareLocaleSet(groupKey, group.byLocale, group.rel));
    }
    expect(problems).toEqual([]);
  });
});
