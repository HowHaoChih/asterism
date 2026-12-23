/**
 * Open-Source Taste Passport: turns a curator's aggregate taste into a 1200x675 SVG card,
 * a Markdown summary and a PNG.
 *
 * The builders are pure and dependency-free. The SVG uses no script, no foreignObject, no web
 * font and no remote resource, so a canvas can rasterise it without being tainted.
 */

export type TastePassportTheme = "obsidian-observatory" | "warm-editorial";

export interface TastePassportLanguageSlice {
  name: string;
  count: number;
  /** Share of the whole library, 0 to 100. Derived from `count` when a slice has none. */
  percentage: number;
  /** Hex colour. Anything else falls back to the built-in palette. */
  color?: string;
}

export interface TastePassportCurator {
  login: string;
  sharedStars?: number;
  /** Either a ratio (0 to 1) or a percentage (above 1, up to 100). */
  matchScore?: number;
}

export interface TastePassportEarlyGem {
  fullName: string;
  language?: string;
  stars?: number;
}

export interface TastePassportData {
  handle?: string;
  totalStars: number;
  totalCurators: number;
  topLanguages: TastePassportLanguageSlice[];
  topTopics: string[];
  /** Best match first: the order is kept. */
  topCurators: TastePassportCurator[];
  /** Earliest first: the order is kept. */
  earliestGems?: TastePassportEarlyGem[];
  /** Printed as the issue date. Omitted from the card when missing, so output stays deterministic. */
  generatedAt?: string;
  locale?: string;
  /** Replaces the handle, and every other mention of it, before anything is rendered. */
  redactHandle?: boolean;
}

export interface TasteArchetype {
  id: string;
  title: string;
  subtitle: string;
}

export type TastePassportLocale = "zh-TW" | "zh-CN" | "en" | "ja" | "ko";

export const TASTE_PASSPORT_WIDTH = 1200;
export const TASTE_PASSPORT_HEIGHT = 675;

const DEFAULT_HANDLE = "@curator";
const REDACTED_HANDLE = "Anonymous Curator";
const REDACTED_OWNER = "•••";

/** Unknown locales read in English. */
export function resolveTastePassportLocale(locale?: string): TastePassportLocale {
  const tag = (typeof locale === "string" ? locale : "").trim().toLowerCase().replace(/_/g, "-");
  if (/^zh-(tw|hk|mo|hant)\b/.test(tag)) return "zh-TW";
  if (/^zh\b/.test(tag)) return "zh-CN";
  if (/^ja\b/.test(tag)) return "ja";
  if (/^ko\b/.test(tag)) return "ko";
  return "en";
}

/* ------------------------------------------------------------------ copy */

interface CardCopy {
  stars: string;
  curators: string;
  spectrum: string;
  other: string;
  topics: string;
  matches: string;
  gems: string;
  shared: (count: string) => string;
  match: (score: string) => string;
  noLanguages: string;
  noTopics: string;
  noMatches: string;
  noGems: string;
}

const CARD_COPY: Record<TastePassportLocale, CardCopy> = {
  "zh-TW": {
    stars: "策展星標",
    curators: "追蹤伯樂",
    spectrum: "語言光譜",
    other: "其他",
    topics: "標誌主題",
    matches: "最合拍伯樂",
    gems: "最早慧眼發掘",
    shared: (count) => `共同星標 ${count}`,
    match: (score) => `契合 ${score}`,
    noLanguages: "尚無語言資料",
    noTopics: "尚無主題標籤",
    noMatches: "尚無合拍的伯樂",
    noGems: "尚無早期發掘紀錄",
  },
  "zh-CN": {
    stars: "策展星标",
    curators: "关注伯乐",
    spectrum: "语言光谱",
    other: "其他",
    topics: "标志主题",
    matches: "最合拍伯乐",
    gems: "最早慧眼发掘",
    shared: (count) => `共同星标 ${count}`,
    match: (score) => `契合 ${score}`,
    noLanguages: "暂无语言数据",
    noTopics: "暂无主题标签",
    noMatches: "暂无合拍的伯乐",
    noGems: "暂无早期发掘记录",
  },
  en: {
    stars: "Curated Stars",
    curators: "Tastemakers",
    spectrum: "Language Spectrum",
    other: "Other",
    topics: "Signature Topics",
    matches: "Closest Tastemakers",
    gems: "Earliest Finds",
    shared: (count) => `${count} shared`,
    match: (score) => `${score} match`,
    noLanguages: "No languages yet",
    noTopics: "No topics yet",
    noMatches: "No matching tastemakers yet",
    noGems: "No early finds yet",
  },
  ja: {
    stars: "選んだスター",
    curators: "目利き",
    spectrum: "言語スペクトル",
    other: "その他",
    topics: "主なトピック",
    matches: "好みが近い目利き",
    gems: "いち早く見つけた名作",
    shared: (count) => `共通スター ${count}`,
    match: (score) => `一致 ${score}`,
    noLanguages: "言語データはまだありません",
    noTopics: "トピックはまだありません",
    noMatches: "好みが近い目利きはまだいません",
    noGems: "早期の発見はまだありません",
  },
  ko: {
    stars: "큐레이션한 스타",
    curators: "안목가",
    spectrum: "언어 스펙트럼",
    other: "기타",
    topics: "대표 토픽",
    matches: "취향이 가까운 안목가",
    gems: "가장 먼저 발견한 프로젝트",
    shared: (count) => `공통 스타 ${count}`,
    match: (score) => `일치 ${score}`,
    noLanguages: "아직 언어 데이터가 없습니다",
    noTopics: "아직 토픽이 없습니다",
    noMatches: "아직 취향이 가까운 안목가가 없습니다",
    noGems: "아직 초기 발견 기록이 없습니다",
  },
};

type ArchetypeId =
  | "ai-systems-scout"
  | "systems-rust-craftsperson"
  | "frontend-design-engineer"
  | "infra-devtools-architect"
  | "data-research-explorer"
  | "mobile-native-builder"
  | "full-stack-polymath"
  | "first-light-stargazer";

type ArchetypeCopy = Record<TastePassportLocale, readonly [title: string, subtitle: string]>;

const ARCHETYPES: Record<ArchetypeId, ArchetypeCopy> = {
  "ai-systems-scout": {
    "zh-TW": ["AI 系統偵察者", "在模型、代理與推論工具成名之前，先找到它們。"],
    "zh-CN": ["AI 系统侦察者", "在模型、智能体与推理工具成名之前，先找到它们。"],
    en: ["AI Systems Scout", "Finds the models, agents and inference tools before the crowd."],
    ja: ["AI システムの斥候", "モデルやエージェントを、話題になる前に見つけ出す。"],
    ko: ["AI 시스템 정찰자", "모델과 에이전트, 추론 도구를 유명해지기 전에 찾아냅니다."],
  },
  "systems-rust-craftsperson": {
    "zh-TW": ["系統與 Rust 工藝師", "偏愛貼近硬體、經得起細讀的程式碼。"],
    "zh-CN": ["系统与 Rust 工匠", "偏爱贴近硬件、经得起细读的代码。"],
    en: ["Systems & Rust Craftsperson", "Prefers code close to the metal that rewards a careful read."],
    ja: ["システムと Rust の職人", "ハードウェアに近く、精読に耐えるコードを好む。"],
    ko: ["시스템 & Rust 장인", "하드웨어에 가깝고 꼼꼼히 읽을 가치가 있는 코드를 좋아합니다."],
  },
  "frontend-design-engineer": {
    "zh-TW": ["前端與設計工程師", "收藏手感細膩、像素與互動都講究的介面。"],
    "zh-CN": ["前端与设计工程师", "收藏手感细腻、像素与交互都讲究的界面。"],
    en: ["Frontend & Design Engineer", "Collects interfaces where every pixel and motion is considered."],
    ja: ["フロントエンド & デザインエンジニア", "細部の動きまで考え抜かれた画面を集める。"],
    ko: ["프런트엔드 & 디자인 엔지니어", "픽셀과 움직임 하나까지 신경 쓴 인터페이스를 모읍니다."],
  },
  "infra-devtools-architect": {
    "zh-TW": ["基礎設施與開發工具建築師", "看重讓整個團隊走得更快的管線與工具。"],
    "zh-CN": ["基础设施与开发工具架构师", "看重让整个团队走得更快的管线与工具。"],
    en: ["Infra & DevTools Architect", "Values the pipelines and tools that make whole teams faster."],
    ja: ["インフラ & 開発ツールの建築家", "チーム全体を速くする基盤と道具を重んじる。"],
    ko: ["인프라 & 개발 도구 설계자", "팀 전체를 더 빠르게 만드는 파이프라인과 도구를 중시합니다."],
  },
  "data-research-explorer": {
    "zh-TW": ["資料與研究探索者", "循著資料集、筆記本與論文，走向下一個問題。"],
    "zh-CN": ["数据与研究探索者", "循着数据集、笔记本与论文，走向下一个问题。"],
    en: ["Data & Research Explorer", "Follows datasets, notebooks and papers to the next question."],
    ja: ["データと研究の探検家", "データと論文をたどり、次の問いへ向かう。"],
    ko: ["데이터 & 연구 탐험가", "데이터셋과 노트북, 논문을 따라 다음 질문으로 나아갑니다."],
  },
  "mobile-native-builder": {
    "zh-TW": ["行動與原生應用匠人", "在意裝置上每一次觸控的回應。"],
    "zh-CN": ["移动与原生应用匠人", "在意设备上每一次触控的回应。"],
    en: ["Mobile & Native Builder", "Cares how software answers every touch on the device itself."],
    ja: ["モバイル & ネイティブの作り手", "端末に触れたときの応えにこだわる。"],
    ko: ["모바일 & 네이티브 빌더", "기기에서 손끝에 닿는 모든 반응을 소중히 여깁니다."],
  },
  "full-stack-polymath": {
    "zh-TW": ["全端博學家", "跨越語言與領域，不讓品味困在單一技術棧。"],
    "zh-CN": ["全栈博学家", "跨越语言与领域，不让品味困在单一技术栈。"],
    en: ["Full-Stack Polymath", "Ranges across languages and fields, never tied to one stack."],
    ja: ["フルスタックの博識家", "言語も分野も越え、ひとつの技術に縛られない。"],
    ko: ["풀스택 박식가", "언어와 분야를 넘나들며 하나의 스택에 얽매이지 않습니다."],
  },
  "first-light-stargazer": {
    "zh-TW": ["初光觀星者", "望遠鏡剛架好，第一批星標正要入鏡。"],
    "zh-CN": ["初光观星者", "望远镜刚架好，第一批星标正要入镜。"],
    en: ["First-Light Stargazer", "The telescope is set up and the first stars are coming in."],
    ja: ["ファーストライトの観測者", "望遠鏡は据えられ、最初の星が見え始めた。"],
    ko: ["첫 빛을 보는 관측자", "망원경을 막 세웠고, 첫 별들이 들어오고 있습니다."],
  },
};

/* ------------------------------------------------------- text and numbers */

/** One clean line: no control, bidi or zero-width characters, no lone surrogates. */
function cleanText(value: unknown): string {
  if (typeof value !== "string") return "";
  return value
    .slice(0, 600)
    .replace(/\p{Cc}/gu, " ")
    .replace(/\p{Cs}|[\ufffe\uffff]|(?!\u200d)\p{Cf}/gu, "")
    // Stacked combining marks would climb out of their line.
    .replace(/(\p{M}{2})\p{M}+/gu, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function graphemes(text: string): string[] {
  if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
    return Array.from(new Intl.Segmenter("en", { granularity: "grapheme" }).segment(text), (s) => s.segment);
  }
  return Array.from(text);
}

/** Width in em, rounded up: the card cannot measure, and system fonts differ. */
function glyphWidth(glyph: string, mono: boolean): number {
  if (glyph.length > 1 || glyph.charCodeAt(0) > 0x24f) return /^\p{Emoji_Presentation}/u.test(glyph) ? 1.4 : 1.05;
  if (mono) return 0.62;
  if (/[ijl.,:;'|!]/.test(glyph)) return 0.34;
  if (/[ftr\s()[\]/-]/.test(glyph)) return 0.42;
  if (/[MWmw@%]/.test(glyph)) return 0.96;
  if (/[A-Z&#+<>=]/.test(glyph)) return 0.72;
  return 0.6;
}

interface TextMetrics {
  size: number;
  mono?: boolean;
  tracking?: number;
}

function measure(text: string, { size, mono = false, tracking = 0 }: TextMetrics): number {
  return graphemes(text).reduce((sum, glyph) => sum + glyphWidth(glyph, mono) * size + tracking, 0);
}

/** Cuts `text` to `maxWidth` pixels, ending in an ellipsis when something was cut. */
function fitText(text: string, maxWidth: number, metrics: TextMetrics): string {
  if (measure(text, metrics) <= maxWidth) return text;
  const room = maxWidth - measure("…", metrics);
  let used = 0;
  let kept = "";
  for (const glyph of graphemes(text)) {
    used += measure(glyph, metrics);
    if (used > room) break;
    kept += glyph;
  }
  return `${kept.trimEnd()}…`;
}

function clip(text: string, max: number): string {
  const glyphs = graphemes(text);
  return glyphs.length <= max ? text : `${glyphs.slice(0, max - 1).join("").trimEnd()}…`;
}

function safeCount(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.min(Math.floor(value), 999_000_000_000)
    : 0;
}

/** 5,234 / 120k / 1.2M. Rounds down, so 999,999 never reads as 1000k. */
function formatCount(value: number, groupBelow = 100_000): string {
  if (value < groupBelow) return String(value).replace(/\B(?=(\d{3})+$)/g, ",");
  const [divisor, unit] =
    value >= 1e9 ? [1e9, "B"] : value >= 1e6 ? [1e6, "M"] : [1e3, "k"];
  return `${Math.floor((value / divisor) * 10) / 10}${unit}`;
}

function formatPercent(value: number): string {
  if (value > 0 && value < 0.1) return "<0.1%";
  return `${Math.round(value * 10) / 10}%`;
}

function px(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/* ---------------------------------------------------------- normalisation */

const LANGUAGE_COLORS: Record<string, string> = {
  typescript: "#3178c6",
  javascript: "#e3c43c",
  python: "#4b8bbe",
  rust: "#d9825b",
  go: "#00a7c7",
  swift: "#f05138",
  "c#": "#2f9e44",
  "c++": "#e0578a",
  c: "#7d8590",
  vue: "#41b883",
  svelte: "#ff5a1f",
  shell: "#74b83e",
  java: "#b07219",
  kotlin: "#a97bff",
  ruby: "#b3323a",
  zig: "#ec915c",
  html: "#e34c26",
  css: "#7a5bb5",
  "jupyter notebook": "#da5b0b",
};
const FALLBACK_COLORS = ["#8b7ec8", "#4fa3a5", "#c97b84", "#8fa35b", "#7f95b0"];

interface Slice {
  name: string;
  share: number;
  color: string;
}

interface Passport {
  locale: TastePassportLocale;
  handle: string;
  redacted: boolean;
  stars: number;
  curators: number;
  languages: Slice[];
  /** Share of everything outside the listed languages. */
  otherShare: number;
  topics: string[];
  matches: Array<{ login: string; shared: number; score: number | null }>;
  gems: Array<{ fullName: string; language: string; stars: number }>;
  date: string;
}

function list<T>(value: readonly T[] | undefined): T[] {
  return Array.isArray(value) ? value.filter((item) => item !== null && item !== undefined) : [];
}

function uniqueBy<T>(items: T[], key: (item: T) => string): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const id = key(item).toLowerCase();
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

function normalizeLanguages(input: TastePassportLanguageSlice[]): Pick<Passport, "languages" | "otherShare"> {
  const merged = new Map<string, { name: string; count: number; share: number; color?: string }>();
  for (const slice of input) {
    const name = cleanText(slice.name);
    if (!name) continue;
    const count = safeCount(slice.count);
    const share = Number.isFinite(slice.percentage) ? Math.min(100, Math.max(0, slice.percentage)) : 0;
    const known = merged.get(name.toLowerCase());
    if (known) {
      known.count += count;
      known.share += share;
    } else {
      merged.set(name.toLowerCase(), { name, count, share, color: slice.color });
    }
  }
  let slices = [...merged.values()].filter((slice) => slice.count > 0 || slice.share > 0);
  // Percentages and counts cannot be mixed: one missing percentage means counts decide for all.
  const totalCount = slices.reduce((sum, slice) => sum + slice.count, 0);
  if (totalCount > 0 && slices.some((slice) => slice.share === 0)) {
    slices = slices.map((slice) => ({ ...slice, share: (slice.count / totalCount) * 100 }));
  }
  const totalShare = slices.reduce((sum, slice) => sum + slice.share, 0);
  const scale = totalShare > 100 ? 100 / totalShare : 1;
  const languages = slices
    .map((slice, order) => ({ ...slice, share: slice.share * scale, order }))
    .filter((slice) => slice.share > 0)
    .sort((a, b) => b.share - a.share || a.order - b.order)
    .slice(0, 5)
    .map((slice, index) => ({
      name: slice.name,
      share: slice.share,
      color:
        typeof slice.color === "string" && /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(slice.color)
          ? slice.color
          : (LANGUAGE_COLORS[slice.name.toLowerCase()] ?? FALLBACK_COLORS[index]),
    }));
  const listed = languages.reduce((sum, slice) => sum + slice.share, 0);
  // Below 0.05 it is rounding in the caller's percentages, not another language.
  const rest = 100 - listed;
  return { languages, otherShare: languages.length > 0 && rest >= 0.05 ? rest : 0 };
}

function normalizeScore(value: number | undefined): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  return Math.round(Math.min(100, value <= 1 ? value * 100 : value));
}

function normalizeDate(value: string | undefined): string {
  const text = cleanText(value);
  return /^\d{4}-\d{2}-\d{2}T/.test(text) ? text.slice(0, 10) : clip(text, 24);
}

function stripAt(login: unknown): string {
  return cleanText(login).replace(/^[@\s]+/, "");
}

/** The only place raw data is read, so redaction and cleaning cannot be bypassed downstream. */
function normalize(data: TastePassportData, locale?: string): Passport {
  const own = stripAt(data.handle);
  const redacted = data.redactHandle === true;
  const isOwn = (value: string) => redacted && own !== "" && value.toLowerCase() === own.toLowerCase();

  return {
    locale: resolveTastePassportLocale(locale ?? data.locale),
    handle: redacted ? REDACTED_HANDLE : own ? `@${own}` : DEFAULT_HANDLE,
    redacted,
    stars: safeCount(data.totalStars),
    curators: safeCount(data.totalCurators),
    ...normalizeLanguages(list(data.topLanguages)),
    topics: uniqueBy(
      list(data.topTopics).map((topic) => cleanText(topic).replace(/^[#\s]+/, "")),
      (topic) => topic,
    )
      .filter((topic) => !isOwn(topic))
      .slice(0, 6),
    matches: uniqueBy(
      list(data.topCurators).map((curator) => ({
        login: stripAt(curator.login),
        shared: safeCount(curator.sharedStars),
        score: normalizeScore(curator.matchScore),
      })),
      (curator) => curator.login,
    )
      .filter((curator) => !isOwn(curator.login))
      .slice(0, 3),
    gems: uniqueBy(
      list(data.earliestGems).map((gem) => {
        const fullName = cleanText(gem.fullName);
        const slash = fullName.indexOf("/");
        return {
          fullName:
            slash > 0 && isOwn(fullName.slice(0, slash))
              ? `${REDACTED_OWNER}${fullName.slice(slash)}`
              : fullName,
          language: cleanText(gem.language),
          stars: safeCount(gem.stars),
        };
      }),
      (gem) => gem.fullName,
    ).slice(0, 2),
    date: normalizeDate(data.generatedAt),
  };
}

/* -------------------------------------------------------------- archetype */

type Field = "ai" | "systems" | "frontend" | "infra" | "data" | "mobile";

const FIELD_ARCHETYPE: Record<Field, ArchetypeId> = {
  ai: "ai-systems-scout",
  systems: "systems-rust-craftsperson",
  frontend: "frontend-design-engineer",
  infra: "infra-devtools-architect",
  data: "data-research-explorer",
  mobile: "mobile-native-builder",
};

/** How strongly a library written entirely in one language points to a field. */
const LANGUAGE_FIELDS: Record<string, Partial<Record<Field, number>>> = {
  rust: { systems: 1 },
  c: { systems: 1 },
  "c++": { systems: 1 },
  zig: { systems: 1 },
  assembly: { systems: 1 },
  typescript: { frontend: 0.6 },
  javascript: { frontend: 0.6 },
  css: { frontend: 1 },
  scss: { frontend: 1 },
  html: { frontend: 1 },
  vue: { frontend: 1 },
  svelte: { frontend: 1 },
  astro: { frontend: 1 },
  go: { infra: 0.8 },
  shell: { infra: 1 },
  hcl: { infra: 1 },
  nix: { infra: 1 },
  dockerfile: { infra: 1 },
  python: { data: 0.45, ai: 0.4 },
  "jupyter notebook": { data: 1, ai: 0.4 },
  r: { data: 1 },
  julia: { data: 1 },
  swift: { mobile: 1 },
  kotlin: { mobile: 1 },
  dart: { mobile: 1 },
  "objective-c": { mobile: 1 },
};

const TOPIC_FIELDS: Record<Field, ReadonlySet<string>> = {
  ai: new Set("ai llm llms agent agents agentic gpt rag mcp ml inference transformer transformers diffusion pytorch openai claude ollama embeddings chatbot deeplearning".split(" ")),
  systems: new Set("rust systems kernel os compiler compilers embedded wasm webassembly performance simd llvm emulator zig cpp memory runtime".split(" ")),
  frontend: new Set("react vue svelte css ui ux design tailwind tailwindcss frontend nextjs animation components web typography threejs webgl accessibility figma".split(" ")),
  infra: new Set("kubernetes k8s docker devops infra infrastructure terraform cli devtools ci observability cloud serverless monitoring terminal deployment selfhosted automation".split(" ")),
  data: new Set("data dataset datasets analytics research science statistics visualization pandas jupyter notebook bioinformatics math paper papers sql database".split(" ")),
  mobile: new Set("ios android mobile swiftui flutter macos expo compose".split(" ")),
};
const TOPIC_WEIGHT = 0.22;
/** Two-word topics whose single words are too generic, or mean something else. */
const TOPIC_PHRASES: Record<string, Field> = {
  "machine-learning": "ai",
  "deep-learning": "ai",
  "neural-network": "ai",
  "operating-system": "systems",
  "developer-tools": "infra",
  "self-hosted": "infra",
  "react-native": "mobile",
};

function pickArchetype(passport: Passport): ArchetypeId {
  if (passport.languages.length === 0 && passport.topics.length === 0) return "first-light-stargazer";

  const scores: Record<Field, number> = { ai: 0, systems: 0, frontend: 0, infra: 0, data: 0, mobile: 0 };
  const fields = Object.keys(scores) as Field[];
  for (const { name, share } of passport.languages) {
    const weights = Object.entries(LANGUAGE_FIELDS[name.toLowerCase()] ?? {}) as Array<[Field, number]>;
    for (const [field, weight] of weights) scores[field] += (weight * share) / 100;
  }
  for (const topic of passport.topics) {
    const key = topic.toLowerCase().replace(/[\s_]+/g, "-");
    const phrase = TOPIC_PHRASES[key];
    if (phrase) {
      scores[phrase] += TOPIC_WEIGHT;
      continue;
    }
    const words = key.split("-");
    for (const field of fields) {
      if (words.some((word) => TOPIC_FIELDS[field].has(word))) scores[field] += TOPIC_WEIGHT;
    }
  }

  const ranked = [...fields].sort((a, b) => scores[b] - scores[a]);
  const best = scores[ranked[0]];
  // Too faint a lead, or three fields almost level: a generalist.
  if (best < 0.2 || scores[ranked[2]] >= best * 0.7) return "full-stack-polymath";
  return FIELD_ARCHETYPE[ranked[0]];
}

function describeArchetype(passport: Passport): TasteArchetype {
  const id = pickArchetype(passport);
  const [title, subtitle] = ARCHETYPES[id][passport.locale];
  return { id, title, subtitle };
}

/** Names the taste behind the languages and topics. `locale` wins over `data.locale`. */
export function deriveTasteArchetype(data: TastePassportData, locale?: string): TasteArchetype {
  return describeArchetype(normalize(data, locale));
}

/* -------------------------------------------------------------------- SVG */

interface Palette {
  backgroundFrom: string;
  backgroundTo: string;
  ink: string;
  secondary: string;
  muted: string;
  accent: string;
  hairline: string;
  track: string;
  pill: string;
  trail: number;
}

const PALETTES: Record<TastePassportTheme, Palette> = {
  "obsidian-observatory": {
    backgroundFrom: "#090c14",
    backgroundTo: "#111827",
    ink: "#f8fafc",
    secondary: "#cbd5e1",
    muted: "#94a3b8",
    accent: "#f59e0b",
    hairline: "#2b3446",
    track: "#273042",
    pill: "#151d2c",
    trail: 0.15,
  },
  "warm-editorial": {
    backgroundFrom: "#faf7f2",
    backgroundTo: "#f5efe5",
    ink: "#18181b",
    secondary: "#44403c",
    muted: "#6b645b",
    accent: "#b45309",
    hairline: "#d9cfc0",
    track: "#e4dccf",
    pill: "#fffdf9",
    trail: 0.15,
  },
};

const CJK_SANS: Record<TastePassportLocale, string> = {
  "zh-TW": "'PingFang TC', 'Microsoft JhengHei', 'Noto Sans TC', 'Noto Sans CJK TC'",
  "zh-CN": "'PingFang SC', 'Microsoft YaHei', 'Noto Sans SC', 'Noto Sans CJK SC'",
  en: "'PingFang TC', 'Microsoft JhengHei', 'Noto Sans CJK TC'",
  ja: "'Hiragino Sans', 'Yu Gothic', 'Meiryo', 'Noto Sans JP', 'Noto Sans CJK JP'",
  ko: "'Apple SD Gothic Neo', 'Malgun Gothic', 'Noto Sans KR', 'Noto Sans CJK KR'",
};
const CJK_SERIF: Record<TastePassportLocale, string> = {
  "zh-TW": "'Songti TC', 'Noto Serif TC', 'Noto Serif CJK TC'",
  "zh-CN": "'Songti SC', 'Noto Serif SC', 'Noto Serif CJK SC'",
  en: "'Songti TC', 'Noto Serif CJK TC'",
  ja: "'Hiragino Mincho ProN', 'Yu Mincho', 'Noto Serif JP', 'Noto Serif CJK JP'",
  ko: "'Noto Serif KR', 'Noto Serif CJK KR'",
};
const MONO = "ui-monospace, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace";

const LEFT = 64;
const RIGHT = TASTE_PASSPORT_WIDTH - 64;
const CONTENT = RIGHT - LEFT;
/** Star trails turn around this point. */
const POLE = { x: 866, y: 150 };

/** A short fingerprint of what the card shows, in any language. A hidden handle never enters it. */
function serialNumber({ locale: _locale, ...passport }: Passport): string {
  let hash = 0x811c9dc5;
  for (const char of JSON.stringify(passport)) {
    hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 0x01000193) >>> 0;
  }
  const hex = hash.toString(16).toUpperCase().padStart(8, "0");
  return `AST-${hex.slice(0, 4)}-${hex.slice(4)}`;
}

interface TextStyle extends TextMetrics {
  fill: string;
  family?: string;
  weight?: number;
  anchor?: "end";
  maxWidth?: number;
  /** Spreads the glyphs to end exactly this far from `x`. */
  textLength?: number;
}

function textNode(x: number, y: number, value: string, style: TextStyle): string {
  if (!value) return "";
  const { size, fill, family, weight, anchor, tracking, maxWidth, textLength } = style;
  const content = maxWidth === undefined ? value : fitText(value, maxWidth, style);
  const attributes = Object.entries({
    x: px(x),
    y: px(y),
    "font-size": px(size),
    fill,
    "font-family": family,
    "font-weight": weight,
    "letter-spacing": tracking,
    "text-anchor": anchor,
    textLength,
  })
    .filter(([, attribute]) => attribute !== undefined)
    .map(([name, attribute]) => `${name}="${attribute}"`);
  return `<text ${attributes.join(" ")}>${escapeXml(content)}</text>`;
}

function rule(x1: number, y1: number, x2: number, y2: number, stroke: string): string {
  return `<path d="M${x1} ${y1}L${x2} ${y2}" stroke="${stroke}" stroke-width="1" fill="none"/>`;
}

function starTrails(palette: Palette): string {
  const arcs = Array.from({ length: 13 }, (_, i) => {
    const radius = 46 + i * 44;
    const length = 2 * Math.PI * radius;
    const lit = length * (0.12 + ((i * 7) % 5) * 0.045);
    const turn = (i * 137.5) % 360;
    return (
      `<circle cx="${POLE.x}" cy="${POLE.y}" r="${radius}" stroke-dasharray="${px(lit)} ${px(length / 2 - lit)}"` +
      ` transform="rotate(${px(turn)} ${POLE.x} ${POLE.y})"/>`
    );
  }).join("");
  const stars = Array.from({ length: 26 }, (_, i) => {
    const angle = (i * 137.508 * Math.PI) / 180;
    const distance = 92 * Math.sqrt(i + 1);
    const x = POLE.x + Math.cos(angle) * distance;
    const y = POLE.y + Math.sin(angle) * distance;
    if (x < 24 || x > 1176 || y < 24 || y > 651) return "";
    return `<circle cx="${px(x)}" cy="${px(y)}" r="${i % 5 === 0 ? 1.8 : 1.1}"/>`;
  }).join("");
  return (
    `<g clip-path="url(#tp-frame)" opacity="${palette.trail}">` +
    `<g fill="none" stroke="${palette.accent}" stroke-width="1" stroke-linecap="round">${arcs}</g>` +
    `<g fill="${palette.ink}">${stars}</g></g>`
  );
}

function spectrumBar(passport: Passport, palette: Palette): string {
  const y = 312;
  const height = 14;
  let x = LEFT;
  const segments = passport.languages.map(({ share, color }, index) => {
    const width = (CONTENT * share) / 100;
    const isLast = index === passport.languages.length - 1 && passport.otherShare === 0;
    const segment = `<rect x="${px(x)}" y="${y}" width="${px(Math.max(0.5, width - (isLast ? 0 : 2)))}" height="${height}" fill="${color}"/>`;
    x += width;
    return segment;
  });
  return (
    `<rect x="${LEFT}" y="${y}" width="${CONTENT}" height="${height}" rx="${height / 2}" fill="${palette.track}"/>` +
    `<g clip-path="url(#tp-bar)">${segments.join("")}</g>`
  );
}

export function buildTastePassportSvg(data: TastePassportData, theme: TastePassportTheme): string {
  const passport = normalize(data);
  const palette = PALETTES[theme] ?? PALETTES["obsidian-observatory"];
  const copy = CARD_COPY[passport.locale];
  const archetype = describeArchetype(passport);
  const serial = serialNumber(passport);
  const sans = `-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, ${CJK_SANS[passport.locale]}, sans-serif`;
  const serif = `'Iowan Old Style', 'Palatino Linotype', Palatino, Georgia, ${CJK_SERIF[passport.locale]}, ${CJK_SANS[passport.locale]}, serif`;
  const { ink, secondary, muted, accent, hairline } = palette;

  const label = (x: number, y: number, value: string, maxWidth = 480) =>
    textNode(x, y, value, { size: 13, fill: muted, weight: 600, tracking: 1.2, maxWidth });
  const empty = (x: number, y: number, value: string) =>
    textNode(x, y, value, { size: 16, fill: muted, maxWidth: 480 });
  const out: string[] = [];

  // Header
  out.push(
    `<g fill="${accent}"><circle cx="72" cy="58" r="3.4"/><circle cx="66" cy="69" r="2.4"/><circle cx="79" cy="68" r="2.4"/></g>`,
    `<path d="M72 58L66 69L79 68Z" fill="none" stroke="${accent}" stroke-width="0.8" opacity="0.6"/>`,
    textNode(96, 69, "ASTERISM · TASTE PASSPORT", { size: 15, fill: ink, weight: 600, tracking: 3 }),
    textNode(RIGHT, 69, [serial, passport.date].filter(Boolean).join("  ·  "), {
      size: 14,
      fill: muted,
      family: MONO,
      mono: true,
      anchor: "end",
      maxWidth: 480,
    }),
    rule(LEFT, 96, RIGHT, 96, hairline),
  );

  // Archetype
  const titleRoom = 664;
  const titleSize = Math.min(50, (50 * titleRoom) / measure(archetype.title, { size: 50 }));
  out.push(
    textNode(LEFT, 138, passport.handle, { size: 18, fill: accent, weight: 600, maxWidth: titleRoom }),
    textNode(LEFT, 201, archetype.title, { size: titleSize, fill: ink, family: serif, weight: 600 }),
    textNode(LEFT, 238, archetype.subtitle, { size: 18, fill: secondary, maxWidth: titleRoom }),
  );

  // Numbers
  const stat = (x: number, value: number, name: string) => {
    const text = formatCount(value);
    const room = 158;
    const size = Math.min(54, (54 * room) / measure(text, { size: 54 }));
    return (
      rule(x - 22, 128, x - 22, 240, hairline) +
      textNode(x, 197, text, { size, fill: ink, family: serif, weight: 600 }) +
      textNode(x, 233, name, { size: 14, fill: muted, weight: 500, maxWidth: room })
    );
  };
  out.push(stat(782, passport.stars, copy.stars), stat(978, passport.curators, copy.curators));

  // Languages
  out.push(label(LEFT, 294, copy.spectrum), spectrumBar(passport, palette));
  if (passport.otherShare > 0) {
    out.push(
      textNode(RIGHT, 294, `${copy.other} ${formatPercent(passport.otherShare)}`, {
        size: 13,
        fill: muted,
        anchor: "end",
      }),
    );
  }
  if (passport.languages.length === 0) out.push(empty(LEFT, 356, copy.noLanguages));
  let legendX = LEFT;
  for (const { name, share, color } of passport.languages) {
    const percent = formatPercent(share);
    const percentWidth = measure(percent, { size: 15 });
    const shown = fitText(name, 206 - 18 - 8 - percentWidth, { size: 15 });
    // One text node, so the gap follows the name's real width in whatever font is used.
    out.push(
      `<circle cx="${px(legendX + 5)}" cy="350" r="5" fill="${color}"/>`,
      `<text x="${px(legendX + 18)}" y="355" font-size="15" fill="${ink}">${escapeXml(shown)}` +
        `<tspan dx="8" fill="${muted}">${escapeXml(percent)}</tspan></text>`,
    );
    legendX += CONTENT / 5;
  }

  // Topics
  out.push(label(LEFT, 402, copy.topics));
  if (passport.topics.length === 0) out.push(empty(LEFT, 436, copy.noTopics));
  const pillWidth = (text: string) => measure(text, { size: 15 }) + 28;
  const pillsFit = passport.topics.reduce((sum, topic) => sum + pillWidth(topic) + 10, -10) <= CONTENT;
  let pillX = LEFT;
  for (const topic of passport.topics) {
    const shown = pillsFit ? topic : fitText(topic, 140, { size: 15 });
    const width = pillWidth(shown);
    out.push(
      `<rect x="${px(pillX)}" y="416.5" width="${px(width)}" height="32" rx="16" fill="${palette.pill}" stroke="${hairline}"/>`,
      `<text x="${px(pillX + width / 2)}" y="438" font-size="15" fill="${secondary}" text-anchor="middle">${escapeXml(shown)}</text>`,
    );
    pillX += width + 10;
  }

  // Tastemakers and early finds
  out.push(rule(LEFT, 474, RIGHT, 474, hairline), rule(600, 492, 600, 598, hairline));
  const row = (x: number, index: number, name: string, detail: string) => {
    const y = 535 + index * 29;
    const detailWidth = measure(detail, { size: 14 });
    return (
      textNode(x, y, String(index + 1), { size: 14, fill: accent, family: MONO, mono: true }) +
      textNode(x + 24, y, name, { size: 17, fill: ink, weight: 500, maxWidth: 504 - 24 - 16 - detailWidth }) +
      textNode(x + 504, y, detail, { size: 14, fill: muted, anchor: "end" })
    );
  };
  out.push(label(LEFT, 505, copy.matches));
  passport.matches.forEach((curator, index) => {
    const detail = [
      curator.shared > 0 && copy.shared(formatCount(curator.shared)),
      curator.score !== null && copy.match(`${curator.score}%`),
    ];
    out.push(row(LEFT, index, `@${curator.login}`, detail.filter(Boolean).join(" · ")));
  });
  if (passport.matches.length === 0) out.push(empty(LEFT, 535, copy.noMatches));

  const gemX = 632;
  out.push(label(gemX, 505, copy.gems));
  passport.gems.forEach((gem, index) => {
    const detail = [
      fitText(gem.language, 120, { size: 14 }),
      gem.stars > 0 && `★ ${formatCount(gem.stars, 1000)}`,
    ];
    out.push(row(gemX, index, gem.fullName, detail.filter(Boolean).join(" · ")));
  });
  if (passport.gems.length === 0) out.push(empty(gemX, 535, copy.noGems));

  // Machine-readable strip, as on a real passport
  const strip = `P<AST<<${archetype.id}<<${serial}<<${passport.stars}<<${passport.curators}`
    .toUpperCase()
    .replace(/[^A-Z0-9<]/g, "<")
    .padEnd(98, "<");
  out.push(
    textNode(LEFT, 634, strip, { size: 13, fill: muted, family: MONO, mono: true, textLength: CONTENT }),
  );

  const title = `Asterism Taste Passport: ${clip(passport.handle, 60)}`;
  const summary = `${archetype.title}. ${copy.stars} ${formatCount(passport.stars)}. ${copy.curators} ${formatCount(passport.curators)}.`;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${TASTE_PASSPORT_WIDTH}" height="${TASTE_PASSPORT_HEIGHT}" viewBox="0 0 ${TASTE_PASSPORT_WIDTH} ${TASTE_PASSPORT_HEIGHT}" role="img" aria-labelledby="tp-title tp-desc" xml:lang="${passport.locale}" font-family="${sans}">`,
    `<title id="tp-title">${escapeXml(title)}</title>`,
    `<desc id="tp-desc">${escapeXml(summary)}</desc>`,
    `<defs>`,
    `<linearGradient id="tp-bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${palette.backgroundFrom}"/><stop offset="1" stop-color="${palette.backgroundTo}"/></linearGradient>`,
    `<clipPath id="tp-frame"><rect x="24" y="24" width="1152" height="627" rx="14"/></clipPath>`,
    `<clipPath id="tp-bar"><rect x="${LEFT}" y="312" width="${CONTENT}" height="14" rx="7"/></clipPath>`,
    `</defs>`,
    `<rect width="${TASTE_PASSPORT_WIDTH}" height="${TASTE_PASSPORT_HEIGHT}" fill="url(#tp-bg)"/>`,
    starTrails(palette),
    `<rect x="24.5" y="24.5" width="1151" height="626" rx="14" fill="none" stroke="${hairline}"/>`,
    ...out,
    `</svg>`,
  ].join("");
}

/* --------------------------------------------------------------- Markdown */

/** Literal text in GitHub Markdown: no HTML, no formatting, no links, no mentions of new syntax. */
function escapeMarkdown(value: string): string {
  return value
    .replace(/[\\`*_{}[\]()#!|~]/g, "\\$&")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/:\/\//g, ":\\/\\/")
    .replace(/\bwww\./gi, (match) => `${match.slice(0, 3)}\\.`);
}

function githubLink(text: string, path: string): string {
  const label = escapeMarkdown(clip(text, 80));
  // Owner, optionally a repository. Anything else stays plain text.
  return /^[a-z\d][a-z\d-]{0,38}(?:\/[\w.-]{1,100})?$/i.test(path)
    ? `[${label}](https://github.com/${path})`
    : label;
}

export function buildTastePassportMarkdown(data: TastePassportData): string {
  const passport = normalize(data);
  const copy = CARD_COPY[passport.locale];
  const archetype = describeArchetype(passport);
  const handle = passport.redacted
    ? passport.handle
    : passport.handle === DEFAULT_HANDLE
      ? DEFAULT_HANDLE
      : githubLink(passport.handle, passport.handle.slice(1));
  const sections: string[] = [
    "### Asterism · Taste Passport",
    [`**${handle}**`, passport.date && escapeMarkdown(passport.date)].filter(Boolean).join(" · "),
    `> **${escapeMarkdown(archetype.title)}**  \n> ${escapeMarkdown(archetype.subtitle)}`,
    `- **${copy.stars}**: ${formatCount(passport.stars)}\n- **${copy.curators}**: ${formatCount(passport.curators)}`,
  ];
  const section = (title: string, lines: string[]) => {
    if (lines.length > 0) sections.push(`**${title}**`, lines.join("\n"));
  };

  section(
    copy.spectrum,
    [
      ...passport.languages.map(({ name, share }) => ({ name: escapeMarkdown(clip(name, 60)), share })),
      ...(passport.otherShare > 0 ? [{ name: copy.other, share: passport.otherShare }] : []),
    ].map(({ name, share }) => {
      const filled = Math.min(10, Math.max(share > 0 ? 1 : 0, Math.round(share / 10)));
      return `- ${"█".repeat(filled)}${"░".repeat(10 - filled)} ${name} ${escapeMarkdown(formatPercent(share))}`;
    }),
  );
  section(
    copy.topics,
    passport.topics.length > 0
      ? [passport.topics.map((topic) => escapeMarkdown(clip(topic, 60))).join(" · ")]
      : [],
  );
  section(
    copy.matches,
    passport.matches.map((curator) =>
      [
        `- ${githubLink(`@${curator.login}`, curator.login)}`,
        curator.shared > 0 && copy.shared(formatCount(curator.shared)),
        curator.score !== null && copy.match(`${curator.score}%`),
      ]
        .filter(Boolean)
        .join(" · "),
    ),
  );
  section(
    copy.gems,
    passport.gems.map((gem) =>
      [
        `- ${githubLink(gem.fullName, gem.fullName.includes("/") ? gem.fullName : "")}`,
        gem.language && escapeMarkdown(clip(gem.language, 60)),
        gem.stars > 0 && `★ ${formatCount(gem.stars, 1000)}`,
      ]
        .filter(Boolean)
        .join(" · "),
    ),
  );
  return `${sections.join("\n\n")}\n`;
}

/* -------------------------------------------------------------------- PNG */

/** Rasterises a passport SVG in the browser. The default scale of 2 gives 2400x1350. */
export async function renderSvgToPngBlob(svgMarkup: string, scale = 2): Promise<Blob> {
  // Past 8x browsers start to refuse the canvas.
  const factor = Number.isFinite(scale) && scale > 0 ? Math.min(scale, 8) : 2;
  const url = URL.createObjectURL(new Blob([svgMarkup], { type: "image/svg+xml;charset=utf-8" }));
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("The passport SVG could not be loaded as an image."));
      image.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(TASTE_PASSPORT_WIDTH * factor);
    canvas.height = Math.round(TASTE_PASSPORT_HEIGHT * factor);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas 2D is not available.");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("The canvas could not be encoded as PNG."))),
        "image/png",
      );
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}
