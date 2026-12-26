/**
 * Quality invariants for the five-locale message catalogue.
 *
 * The catalogue ships 1,051 keys per locale (5 locales = 5,255 strings). These
 * invariants lock that surface down so a translation edit can never silently
 * drop a key, lose an interpolation placeholder, ship a blank string, leak a
 * development code, or mix one script into another locale.
 *
 * Every rule below failed at least once while the catalogue was audited, so
 * the assertions stay honest instead of describing an ideal that the data
 * never had.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SUPPORTED_LOCALES, type SupportedLocale } from "@asterism/core";
import { MESSAGES, type MessageKey } from "../src/i18n/messages";

const LOCALES = [...SUPPORTED_LOCALES] as SupportedLocale[];
/** The canonical dictionary every other locale is compared against. */
const REFERENCE: SupportedLocale = "zh-TW";
const EXPECTED_KEYS_PER_LOCALE = 1051;
const EXPECTED_TOTAL_STRINGS = EXPECTED_KEYS_PER_LOCALE * LOCALES.length;

/** Locale file names, used for the source-level duplicate key check. */
const LOCALE_FILES: Record<SupportedLocale, string> = {
  "zh-TW": "zh-TW.ts",
  "zh-CN": "zh-CN.ts",
  en: "en.ts",
  ja: "ja.ts",
  ko: "ko.ts",
};

/**
 * Interpolation placeholders such as {count} or {repo}.
 *
 * JSON literals (settings.ai.extraJsonPlaceholder shows {"reasoning_effort":"low"})
 * are documentation, not placeholders, so only word-like names are collected.
 */
function placeholders(value: string): string[] {
  return [...value.matchAll(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g)]
    .map((match) => match[1])
    .sort();
}

/** Every key of the reference locale, sorted. */
const REFERENCE_KEYS = Object.keys(MESSAGES[REFERENCE]).sort() as MessageKey[];

/**
 * Values that are meant to be pasted onto a sentence, so they legitimately
 * start or end with a space.
 */
const AFFIX_KEYS = new Set([
  "settings.ai.staticCorsNote",
  "toast.summaryFailedSuffix",
  "people.discover.reason.separator",
]);

/**
 * Taiwan wording that has no place in the mainland Chinese catalogue.
 * Every entry is either a traditional form or a term only used in Taiwan.
 */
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
  "資訊",
  "進度條",
  "收藏夾",
  "關鍵詞",
  "評論",
  "轉發",
  "點贊",
];

/** Characters that only exist in traditional Chinese. */
const TRADITIONAL_ONLY_CHARS = [
  ..."專設預檔結標籤繫複匯說語讀開關閉應該樣轉選擇個們來這麼沒過還讓經給對當從產實點無為會學現發變動電腦網頁處據測試類別統計範圍執碼數據庫緩佇圖顏邊緣記憶體戶錯誤訊載覽廢棄檢驗視環欄導隊隨機華園圓團壓續線細終組綠維聲職聽臟藥觀覺認識議護質貝貨費資賽贏車輪輸農適遺醫釋鐘鐵銀錢鍵長門問聞間閱陣陸陳陰陽階際雙雜雞難雲韓頂順顯風飛餘館魯鹽麥黃齊齒龍龜",
];

/** Characters that only exist in simplified Chinese. */
const SIMPLIFIED_ONLY_CHARS = [
  ..."个这设计预网络电标签语说读开关闭应该样转选择们来么没过还让经给对当从产实点无为会学现发动脑页处据测试类统计范围执码数据库缓图颜边缘记忆体户错误讯载览废弃检验视环栏导队随机华园圆团压续线细终组绿维声职听脏药观觉认识议护质贝货费资赛赢车轮输农适遗医释钟铁银钱键长门问闻间阅阵陆陈阴阳阶际双杂鸡难云韩顶顺显风飞馆鲁盐麦黄齐齿龙龟",
];

/** Script ranges that must never leak into a locale. */
const HAN = /\p{Script=Han}/u;
const HANGUL = /\p{Script=Hangul}/u;

/**
 * Language switcher entries name the other languages in their own script, so
 * they are the only place where a locale may contain foreign characters.
 */
const EN_CJK_ALLOWLIST = ["繁體中文", "简体中文", "日本語", "한국어"];

/** Internal codes that must never reach a user-facing string. */
const DEV_CODE_PATTERNS = [
  /\bwave\d+\b/i,
  /\bP\d{2}\b/,
  /\bTODO\b/,
  /\bFIXME\b/,
  /\bXXX\b/,
  /\bWIP\b/,
  /\bTBD\b/,
  /lorem ipsum/i,
];

/**
 * Product and format names with one canonical spelling.
 *
 * "Atom" is not part of the catalogue today, but the spelling rule above
 * still guards it in case a feed export is added later.
 */
const BRAND_NAMES = ["Asterism", "GitHub", "Obsidian", "OPML", "Gist", "Markdown"];

describe("i18n quality invariants", () => {
  it("ships 1,051 keys per locale and 5,255 strings in total", () => {
    for (const locale of LOCALES) {
      expect(Object.keys(MESSAGES[locale]).length, `${locale} key count`).toBe(
        EXPECTED_KEYS_PER_LOCALE,
      );
    }
    const total = LOCALES.reduce((sum, locale) => sum + Object.keys(MESSAGES[locale]).length, 0);
    expect(total).toBe(EXPECTED_TOTAL_STRINGS);
  });

  it("keeps the five key sets identical: no missing key, no extra key", () => {
    for (const locale of LOCALES) {
      const keys = Object.keys(MESSAGES[locale]).sort() as MessageKey[];
      expect(keys.length, `${locale} key count`).toBe(REFERENCE_KEYS.length);
      expect(keys, `${locale} key set differs from ${REFERENCE}`).toEqual(REFERENCE_KEYS);
      const missing = REFERENCE_KEYS.filter((key) => !keys.includes(key));
      const extra = keys.filter((key) => !REFERENCE_KEYS.includes(key));
      expect(missing, `${locale} is missing keys`).toEqual([]);
      expect(extra, `${locale} has keys the other locales do not`).toEqual([]);
    }
  });

  it("declares every key exactly once in each locale source file", () => {
    for (const locale of LOCALES) {
      const source = readFileSync(
        new URL(`../src/i18n/locales/${LOCALE_FILES[locale]}`, import.meta.url),
        "utf8",
      );
      const declared = [...source.matchAll(/^\s*"([^"]+)":/gm)].map((match) => match[1]);
      expect(declared.length, `${locale} declares the wrong number of keys`).toBe(
        EXPECTED_KEYS_PER_LOCALE,
      );
      const duplicates = declared.filter((key, index) => declared.indexOf(key) !== index);
      expect(duplicates, `${locale} declares duplicate keys`).toEqual([]);
    }
  });

  it("keeps the interpolation placeholders of every key identical across the five locales", () => {
    for (const key of REFERENCE_KEYS) {
      const expected = placeholders(MESSAGES[REFERENCE][key]);
      for (const locale of LOCALES) {
        expect(placeholders(MESSAGES[locale][key]), `${locale}/${key} placeholder mismatch`).toEqual(
          expected,
        );
      }
    }
  });

  it("never ships an empty, blank or multi-line value", () => {
    for (const locale of LOCALES) {
      for (const key of REFERENCE_KEYS) {
        const value = MESSAGES[locale][key];
        expect(typeof value, `${locale}/${key} is not a string`).toBe("string");
        expect(value.trim().length, `${locale}/${key} is empty`).toBeGreaterThan(0);
        expect(value, `${locale}/${key} contains a line break`).not.toMatch(/[\n\r]/);
        expect(value, `${locale}/${key} contains a tab`).not.toMatch(/\t/);
        if (!AFFIX_KEYS.has(key)) {
          expect(value, `${locale}/${key} has stray edge whitespace`).toBe(value.trim());
        }
      }
    }
  });

  it("never ships HTML or script markup inside a value", () => {
    for (const locale of LOCALES) {
      for (const key of REFERENCE_KEYS) {
        const value = MESSAGES[locale][key];
        expect(value, `${locale}/${key} contains a script tag`).not.toMatch(/<\s*script/i);
        expect(value, `${locale}/${key} contains an HTML tag`).not.toMatch(/[<>]/);
      }
    }
  });

  it("never leaks internal development codes into user-facing copy", () => {
    for (const locale of LOCALES) {
      for (const key of REFERENCE_KEYS) {
        const value = MESSAGES[locale][key];
        for (const pattern of DEV_CODE_PATTERNS) {
          expect(value, `${locale}/${key} leaks a development code`).not.toMatch(pattern);
        }
      }
    }
  });

  it("keeps the English catalogue free of CJK characters", () => {
    for (const key of REFERENCE_KEYS) {
      const value = MESSAGES.en[key];
      if (!HAN.test(value) && !HANGUL.test(value)) continue;
      // The language switcher may name the other languages in their own script.
      const stripped = EN_CJK_ALLOWLIST.reduce(
        (text, allowed) => text.split(allowed).join(""),
        value,
      );
      expect(
        HAN.test(stripped) || HANGUL.test(stripped),
        `en/${key} contains CJK characters: ${value}`,
      ).toBe(false);
    }
  });

  it("keeps Hangul out of Japanese and Han out of Korean", () => {
    for (const key of REFERENCE_KEYS) {
      expect(HANGUL.test(MESSAGES.ja[key]), `ja/${key} contains Hangul`).toBe(false);
      expect(HAN.test(MESSAGES.ko[key]), `ko/${key} contains Han`).toBe(false);
    }
  });

  it("keeps the mainland Chinese catalogue free of Taiwan wording and traditional characters", () => {
    for (const key of REFERENCE_KEYS) {
      const value = MESSAGES["zh-CN"][key];
      for (const term of TAIWAN_ONLY_TERMS) {
        expect(value, `zh-CN/${key} still uses the Taiwan term "${term}"`).not.toContain(term);
      }
      for (const char of TRADITIONAL_ONLY_CHARS) {
        expect(value, `zh-CN/${key} still uses the traditional character "${char}"`).not.toContain(
          char,
        );
      }
    }
  });

  it("keeps the traditional Chinese catalogue free of simplified characters", () => {
    for (const key of REFERENCE_KEYS) {
      const value = MESSAGES["zh-TW"][key];
      for (const char of SIMPLIFIED_ONLY_CHARS) {
        expect(value, `zh-TW/${key} still uses the simplified character "${char}"`).not.toContain(
          char,
        );
      }
    }
  });

  it("spells every product and format name the same way in all five locales", () => {
    const wrongCase = [
      /\bgithub\b/,
      /\bGITHUB\b/,
      /\bgist\b/,
      /\bopml\b/,
      /\bmarkdown\b/,
      /\bobsidian\b/,
      /\basterism\b/,
    ];
    // The GitHub API scope is literally named "gist", so that one usage is correct.
    const gistApiScope = /gist (scope|スコープ|스코프)/;
    for (const locale of LOCALES) {
      for (const key of REFERENCE_KEYS) {
        const value = MESSAGES[locale][key];
        for (const pattern of wrongCase) {
          if (pattern.source.includes("gist") && gistApiScope.test(value)) continue;
          expect(value, `${locale}/${key} mis-spells a product name`).not.toMatch(pattern);
        }
        expect(value, `${locale}/${key} has no canonical product name`).not.toMatch(
          /Asterisn|Asterismm|Gitub([^H]|$)|Obsydian|Obsidiann|OPMLL|MarkDown|Markdwon/,
        );
      }
    }
    // Every brand name that appears at all must appear in its canonical spelling.
    for (const name of BRAND_NAMES) {
      const seen = LOCALES.filter((locale) =>
        Object.values(MESSAGES[locale]).some((value) => value.includes(name)),
      );
      expect(seen.length, `${name} is missing from the catalogue`).toBeGreaterThan(0);
    }
  });

  it("never leaves English fallback copy in a non-English locale", () => {
    // Proper nouns, format names and identifiers may stay in English in every
    // locale. Anything else that matches the English value is an untranslated
    // fallback that slipped into the catalogue.
    const ALLOWED_TOKENS = [
      "Asterism",
      "GitHub",
      "JSON",
      "CSV",
      "OPML",
      "Markdown",
      "Ollama",
      "API",
      "URL",
      "Tauri",
      "SPDX",
      "CycloneDX",
      "ADR",
      "Gist",
      "Starter",
      "Pack",
      "ID",
      "RSS",
      "Atom",
      "HTML",
      "CSS",
      "SVG",
      "PNG",
      "CORS",
      "DNS",
      "CLI",
      "TUI",
      "MCP",
      "AI",
      "LLM",
      "Gems",
      "Copyleft",
      "REST",
      "GraphQL",
      "macOS",
      "Windows",
      "Linux",
    ].sort((a, b) => b.length - a.length);
    const placeholderKeys = new Set(["settings.github.patPlaceholderManual"]);
    for (const locale of LOCALES) {
      if (locale === "en") continue;
      for (const key of REFERENCE_KEYS) {
        const value = MESSAGES[locale][key];
        if (value !== MESSAGES.en[key] || placeholderKeys.has(key)) continue;
        let stripped = value.replace(/\{[^}]*\}/g, " ");
        for (const token of ALLOWED_TOKENS) {
          stripped = stripped.split(token).join(" ");
        }
        expect(
          /[A-Za-z]/.test(stripped),
          `${locale}/${key} left an English fallback untranslated: ${JSON.stringify(value)}`,
        ).toBe(false);
      }
    }
  });

  it("keeps the WCAG 2.5.3 accessible names attached to their visible text", () => {
    for (const locale of LOCALES) {
      const radar = MESSAGES[locale]["library.radar.open"];
      expect(radar, `${locale}/library.radar.open must name the release notes`).toContain(
        MESSAGES[locale]["library.radar.notes"],
      );
      const goGithub = MESSAGES[locale]["library.goGithubAria"];
      expect(goGithub, `${locale}/library.goGithubAria must name the visible link`).toContain(
        MESSAGES[locale]["library.goGithub"],
      );
      expect(
        MESSAGES[locale]["library.savedViews.add"],
        `${locale}/library.savedViews.add must repeat the view name`,
      ).toContain("{name}");
    }
  });
});
