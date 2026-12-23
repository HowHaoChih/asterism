/**
 * Release impact advisor: turns raw release notes into "upgrade now, test first, or skip".
 *
 * Pure and deterministic, with no I/O. The notes are untrusted input: they are cut at
 * MAX_BODY_LENGTH, and every pattern below stops at a line end or at the next delimiter of its
 * own kind, so the whole analysis stays linear. No text in the report can start an HTML tag.
 */
import { parseSemverTag, type ParsedSemver } from "./releaseRadar.ts";

export type ReleaseImpactLevel = "critical_security" | "breaking" | "notable_feature" | "maintenance";
export type ReleaseHighlightCategory =
  | "security"
  | "breaking"
  | "deprecation"
  | "performance"
  | "feature"
  | "fix";

export interface ReleaseImpactInput {
  repoFullName: string;
  tagName: string;
  previousTagName?: string | null;
  title?: string | null;
  body?: string | null;
  publishedAt?: string | null;
  prerelease?: boolean;
}

export interface ReleaseHighlightItem {
  category: ReleaseHighlightCategory;
  /** Plain text without Markdown marks or HTML, at most 220 characters. */
  text: string;
}

export interface ReleaseImpactReport {
  repoFullName: string;
  tagName: string;
  semverJump: "major" | "minor" | "patch" | "prerelease" | "unknown";
  impactLevel: ReleaseImpactLevel;
  /** Unique CVE and GHSA ids, in order of appearance. */
  advisories: string[];
  /** The counts cover every item found, also those beyond the highlight limit. */
  breakingCount: number;
  securityCount: number;
  deprecationCount: number;
  /** Most severe first, at most 12. */
  highlights: ReleaseHighlightItem[];
  /** At most 5. */
  migrationHints: string[];
}

const MAX_BODY_LENGTH = 100_000;
const MAX_NAME_LENGTH = 200;
const MAX_ITEM_LENGTH = 2_000;
const MAX_TEXT_LENGTH = 220;
const MAX_HIGHLIGHTS = 12;
const MAX_MIGRATION_HINTS = 5;

const SEVERITY: readonly ReleaseHighlightCategory[] = [
  "security",
  "breaking",
  "deprecation",
  "performance",
  "feature",
  "fix",
];

// ---------------------------------------------------------------------------
// Text hygiene
// ---------------------------------------------------------------------------

/** C0/C1 controls except tab and newline, plus invisible and bidirectional formatting characters. */
const CONTROL =
  /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]/g;
const CODE_SPAN = /(?<!`)(`{1,3})(?!`)([^`\n]+)\1(?!`)/g;
const TAG_START = /<(?=[A-Za-z/!?])/g;
const AUTOLINK = /<(https?:\/\/[^\s<>]*)>/g;
/** Elements whose content is never prose. */
const OPAQUE_TAG = /<(\/?)(script|style|iframe|object|svg|template|noscript)\b[^<>]*>/gi;
const HEADING_TAG = /<h([1-6])(?:\s[^<>]*)?>/gi;
const SUMMARY_TAG = /<summary(?:\s[^<>]*)?>/gi;
const LIST_ITEM_TAG = /<li(?:\s[^<>]*)?>/gi;
const BLOCK_TAG = /<\/?(?:br|p|div|li|ul|ol|tr|table|h[1-6]|details|summary|blockquote|hr)(?:[\s/][^<>]*)?>/gi;
const HTML_TAG = /<\/?[A-Za-z][\w-]*(?=[\s/>])(?:(?:"[^"<]*"|'[^'<]*'|[^"'<>])*>|[^<>]*>)/g;

/** Cuts by UTF-16 length without splitting a surrogate pair. */
function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  const last = text.charCodeAt(max - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 1 : max);
}

function removeComments(text: string): string {
  let out = "";
  let from = 0;
  for (;;) {
    const start = text.indexOf("<!--", from);
    if (start < 0) return out + text.slice(from);
    out += `${text.slice(from, start)} `;
    const end = text.indexOf("-->", start + 4);
    // GitHub hides everything after a comment that is never closed.
    if (end < 0) return out;
    from = end + 3;
  }
}

/** Drops <script>…</script> and the like. An element that is never closed loses only its tag. */
function removeOpaqueElements(text: string): string {
  let out = "";
  let from = 0;
  let open: { name: string; start: number } | null = null;
  for (const m of text.matchAll(OPAQUE_TAG)) {
    const name = m[2].toLowerCase();
    if (!m[1]) {
      open ??= { name, start: m.index };
    } else if (open?.name === name) {
      out += `${text.slice(from, open.start)} `;
      from = m.index + m[0].length;
      open = null;
    }
  }
  return out + text.slice(from);
}

/** Untrusted notes as Markdown lines: no comment, no control character, no HTML tag. */
function normalizeNotes(raw: string): string {
  let text = cut(raw, MAX_BODY_LENGTH).replace(/\r\n?/g, "\n").replace(CONTROL, "");
  // A tag inside `code` is what the sentence is about, so it stays readable.
  text = text.replace(CODE_SPAN, (_, ticks: string, code: string) => {
    return ticks + code.replace(/<([A-Za-z/!?][^<>]*)>/g, "‹$1›").replace(TAG_START, "‹") + ticks;
  });
  text = removeOpaqueElements(removeComments(text));
  return text
    .replace(AUTOLINK, "$1")
    .replace(HEADING_TAG, (_, level: string) => `\n${"#".repeat(Number(level))} `)
    .replace(SUMMARY_TAG, "\n###### ")
    .replace(LIST_ITEM_TAG, "\n- ")
    .replace(BLOCK_TAG, "\n")
    .replace(HTML_TAG, "");
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  "#39": "'",
  nbsp: " ",
};

/** One Markdown fragment as one plain line. */
function cleanInline(raw: string): string {
  return cut(raw, MAX_ITEM_LENGTH)
    .replace(/!\[[^\[\]]*\](?:\([^()]*\)|\[[^\[\]]*\])/g, " ")
    .replace(/\[([^\[\]]*)\](?:\([^()]*(?:\([^()]*\)[^()]*)*\)|\[[^\[\]]*\])/g, "$1")
    .replace(/https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(?:pull|issues)\/(\d+)[^\s)\]]*/g, "#$1")
    .replace(/\\([!-/:-@[-`{-~])/g, "$1")
    .replace(/\*{2,}|~~|`+/g, "")
    .replace(/(^|[\s(])__([^_]+)__(?=$|[\s.,:;!?)])/g, "$1$2")
    .replace(/(^|[\s(])([*_])([^\s*_][^*_]*)\2(?=$|[\s.,:;!?)])/g, "$1$3")
    .replace(/(^|\s):[a-z0-9_+-]{1,40}:(?=\s|$)/g, "$1")
    .replace(/&(amp|lt|gt|quot|apos|#39|nbsp);/g, (_, name: string) => ENTITIES[name])
    .replace(TAG_START, "‹")
    .replace(/\s+/g, " ")
    .replace(/^(?:[\p{Extended_Pictographic}\u{1f3fb}-\u{1f3ff}\ufe0f\s]|\[[ xX]\] )+/u, "")
    // Generated notes: "Fix it by @user in #12", "abc1234: Fix it", "#12 abc1234 Thanks @user! - Fix it".
    .replace(/ by @[\w[\]-]+ in (#\d+)$/, " ($1)")
    .replace(/^(?:#\d+ )?(?:[0-9a-f]{7,40} )?Thanks @[^!]{1,200}! - /, "")
    .replace(/^[0-9a-f]{7,40}(?:: | - )/, "")
    .trim();
}

function truncate(text: string): string {
  if (text.length <= MAX_TEXT_LENGTH) return text;
  const head = cut(text, MAX_TEXT_LENGTH - 1);
  const space = head.lastIndexOf(" ");
  return `${(space > MAX_TEXT_LENGTH * 0.6 ? head.slice(0, space) : head).trimEnd()}…`;
}

function cleanName(value: unknown): string {
  if (typeof value !== "string") return "";
  const text = cut(value, MAX_NAME_LENGTH).replace(CONTROL, "");
  return text.replace(TAG_START, "‹").replace(/\s+/g, " ").trim();
}

// ---------------------------------------------------------------------------
// Signals
// ---------------------------------------------------------------------------

const ADVISORY = /\b(?:CVE-\d{4}-\d{4,19}|GHSA(?:-[0-9a-z]{4}){3})(?![\w-])/gi;

function findAdvisories(text: string): string[] {
  const ids = new Set<string>();
  for (const [id] of text.matchAll(ADVISORY)) {
    ids.add(/^cve/i.test(id) ? id.toUpperCase() : `GHSA${id.slice(4).toLowerCase()}`);
  }
  return [...ids];
}

/** "No breaking changes", "non-breaking" and friends must not raise the alarm. */
const NEGATED: readonly RegExp[] = [
  /\b(?:no|not|without|zero|0|never|nor|(?:is|are|does|do|should|will)n['’]t)\s+(?:[\w-]+\s+){0,3}?(?:breaking(?:[\s_-]+changes?)?|vulnerabilit(?:y|ies)|deprecat(?:ed|ions?)|security\s+(?:fix(?:es)?|issues?|patch(?:es)?|impact)|migrations?|incompatib\w+)/gi,
  /\bnon-?\s?breaking\b/gi,
  /(?:沒有|没有|無|无|不含|並無|并无)(?:任何|已知)?的?(?:破壞性|破坏性|不相容|不兼容|安全漏洞|漏洞)(?:變更|变更|更改|改動|改动)?/g,
  /(?:破壊的変更|脆弱性)は?(?:なし|ありません)|(?:호환성을 깨는 변경|취약점)(?:은|이)? ?없(?:음|습니다)/g,
];

const withoutNegations = (text: string): string =>
  NEGATED.reduce((rest, pattern) => rest.replace(pattern, " "), text);

/** "No breaking changes this time." under "## Breaking changes" lists nothing. */
const NEGATED_STATEMENT = /^(?:no|zero|there|this (?:release|version|update))\b|^(?:沒有|没有|無|无|並無|并无|本版)/i;

const CONVENTIONAL = /^(\w{1,20})(?:\(([^()]{0,80})\))?(!)?:\s/;

const SECURITY_CERTAIN =
  /\bvulnerabilit(?:y|ies)\b|\bsecurity[\s-]+(?:fix(?:es)?|patch(?:es)?|issues?|advisor(?:y|ies)|releases?|updates?|holes?|flaws?|bugs?|risks?)\b|^\W*security\s*[:\]]|安全(?:性)?(?:漏洞|修復|修复|修補|修补|更新|公告)|漏洞|脆弱性|セキュリティ(?:修正|更新|アップデート)|취약점|보안 (?:수정|패치|업데이트)/i;
/** Names of attacks. In "Add an XSS lint rule" they describe a feature, not a hole. */
const SECURITY_ATTACK =
  /\b(?:XSS|SSRF|CSRF|XXE|ReDoS|cross-site (?:scripting|request forgery)|prototype pollution|(?:path|directory) traversal|(?:sql|command|code|header) injection|(?:remote|arbitrary) code execution|denial[\s-]of[\s-]service|privilege escalation|open redirect|auth(?:entication|orization)? bypass)\b/i;
const SECURITY_ACRONYM = /\bRCE\b/;
const ADDITION = /^(?:add(?:s|ed)?|new|introduc\w+|support\w*|implement\w*|document\w*)\b/i;
const REPAIR = /\b(?:fix\w*|patch\w*|prevent\w*|mitigat\w*|resolv\w*|clos(?:e|es|ed)|address\w*|block\w*|harden\w*|against)\b/i;

const BREAKING =
  /\bbreaking[\s_-]+changes?\b|^\W*breaking\b\s*(?:[:\])]|[-–—]\s)|[[(]breaking[\])]|\bbackwards?[\s-]+incompatib\w+|\bnot backwards?[\s-]+compatible|\bincompatible (?:change|api|with (?:previous|older|earlier))|\b(?:drop(?:s|ped)?|remov(?:e|es|ed|ing|al of)) (?:\w+ )?(?:support|deprecated)\b|\b(?:now requires?|requires? at least|minimum (?:supported|required)) |破壞性(?:變更|更新|改動)|破坏性(?:变更|更新|更改|改动)|不(?:向[下後后])?相容|不(?:向[下后])?兼容|破壊的(?:な)?変更|後方互換性(?:のない|がない|を失)|호환성을 깨|호환되지 않/i;
/** In "Fix a leak when nodes are removed" this is the circumstance, not the change. */
const PASSIVE_REMOVAL =
  /\bno longer (?:supports?|supported|available|exported|accepts?|accepted|provided|included)\b|\b(?:has|have|was|were|is|are) (?:now |been |now been )?removed\b/i;
const REMOVAL = /^(?:\w{1,20}(?:\([^()]{0,80}\))?: )?(?:remov(?:e|es|ed)|drop(?:s|ped)?)\b/i;
/** A removal readers can notice: something named as code, or part of the public surface. */
const PUBLIC_SURFACE =
  /[\w$]\(\)|(?:^|\s)--[a-z]|\b(?:api|apis|option|options|flag|flags|method|methods|function|functions|export|exports|parameter|parameters|prop|props|endpoint|endpoints|command|commands|config|configuration|setting|settings|hook|hooks|plugin|compatibility|legacy)\b/i;
const INTERNAL_REMOVAL =
  /\b(?:unused|unnecessary|unneeded|redundant|duplicate[ds]?|dead code|internal|internally|obsolete comments?|typos?|tests?|stale)\b/i;

const DEPRECATION =
  /\bdeprecat(?:e|es|ed|ing|ion|ions)\b|\bwill be removed\b|\bscheduled for removal\b|\bend[\s-]of[\s-]life\b|棄用|弃用|已廢棄|已废弃|非推奨|廃止予定|지원 중단|사용 중단/i;
const PERFORMANCE =
  /^perf\b|\bperformance\b|\b(?:faster|speed(?:s|ed)?[\s-]?ups?|optimi[sz](?:e|es|ed|ing|ations?))\b|\b(?:reduc|lower|decreas)\w* (?:\w+ ){0,2}(?:memory|latency|cpu|allocations?|bundle size)\b|效能|性能|提速|パフォーマンス|高速化|성능/i;
const FEATURE =
  /^(?:feat(?:ure)?\b|add(?:s|ed)?\b|introduc(?:e|es|ed|ing)\b|support(?:s|ed)?\b|implement(?:s|ed)?\b|allow(?:s|ed)?\b|enabl(?:e|es|ed)\b|new\b|新增|新功能|支援|支持|追加|추가)|\bnew (?:feature|option|api|command|hook)s?\b/i;
const FIX =
  /^(?:(?:hot|bug)?fix(?:es|ed)?\b|resolv(?:e|es|ed)\b|correct(?:s|ed)?\b|prevent(?:s|ed)?\b|patch(?:es|ed)?\b|修復|修复|修正|수정)|\b(?:bug ?fix(?:es)?|fix(?:es|ed) (?:an?|the) )/i;

const QUIET_TYPES = /^(?:docs?|tests?|ci|style)$/i;

/** What a single line says about itself. `text` is clean; `raw` still has its link targets. */
function classifyLine(text: string, raw: string): ReleaseHighlightCategory | null {
  if (findAdvisories(raw).length > 0) return "security";
  const said = withoutNegations(text);
  const [, type = "", scope = "", bang] = CONVENTIONAL.exec(said) ?? [];
  if (bang) return "breaking";
  if (QUIET_TYPES.test(type)) return null;
  if (SECURITY_CERTAIN.test(said) || /^(?:security|sec)$/i.test(type) || /^security$/i.test(scope)) {
    return "security";
  }
  if (SECURITY_ATTACK.test(said) || SECURITY_ACRONYM.test(said)) {
    const addition = /^feat/i.test(type) || ADDITION.test(said);
    if (!addition || REPAIR.test(said)) return "security";
  }
  if (BREAKING.test(said)) return "breaking";
  if (PASSIVE_REMOVAL.test(said) && !/^\W*(?:\w+fix|fix)/i.test(said)) return "breaking";
  if (REMOVAL.test(said) && PUBLIC_SURFACE.test(said) && !INTERNAL_REMOVAL.test(said)) return "breaking";
  if (DEPRECATION.test(said)) return "deprecation";
  if (PERFORMANCE.test(said)) return "performance";
  if (FEATURE.test(said)) return "feature";
  if (FIX.test(said)) return "fix";
  return null;
}

const MIGRATION_HEADING =
  /\bmigrat(?:e|ing|ion)\b|\bupgrad(?:e|ing)\b|\bhow to update\b|遷移|迁移|升級|升级|移行|アップグレード|마이그레이션|업그레이드/i;

/** What a heading says about the items below it. */
function classifyHeading(text: string): { category: ReleaseHighlightCategory | null; migration: boolean } {
  const said = withoutNegations(text);
  const fix = /\b(?:bug ?)?fix(?:es|ed)?\b|\bbugs?\b|\bpatch changes\b|修復|修复|修正|수정/i.test(said);
  let category: ReleaseHighlightCategory | null = null;
  // Under "Security and bug fixes" each line has to speak for itself.
  if (/\bsecurity\b|\bvulnerabilit|\badvisor(?:y|ies)\b|安全|漏洞|セキュリティ|脆弱性|보안|취약점/i.test(said)) {
    category = fix && /\bbugs?|\band\b|&|,|與|和|及|と/i.test(said) ? "fix" : "security";
  } else if (
    BREAKING.test(said) ||
    /\bbreaking\b|\bincompatib|\bmajor changes\b|^remov(?:ed|als?)\b|^已?移除|^削除/i.test(said)
  ) {
    category = "breaking";
  } else if (DEPRECATION.test(said)) category = "deprecation";
  else if (/\bperf\b/i.test(said) || PERFORMANCE.test(said)) category = "performance";
  else if (
    /\bfeat(?:ure)?s?\b|^added\b|^new$|\bwhat['’]?s new\b|\benhancements?\b|\bminor changes\b|新功能|新增|新機能|追加|새로운 기능|추가/i.test(said)
  ) {
    category = "feature";
  } else if (fix) category = "fix";
  return { category, migration: MIGRATION_HEADING.test(said) };
}

const MIGRATION_CERTAIN =
  /\b(?:migration|upgrade|upgrading) (?:guide|steps?|notes?|path|instructions?|docs?|documentation)\b|\bmigrat(?:e|ing) (?:to|from|your|away|existing)\b|\bcodemods?\b|\baction required\b|\b(?:before|when|after|to) upgrad(?:e|ing)\b|\buse \S+(?: \S+)? instead\b|\breplace \S+(?: \S+)? with\b|\byou (?:must|need to|will need to|have to)\b|(?:遷移|迁移|升級|升级)(?:指南|步驟|步骤|說明|说明|方式)|(?:移行|アップグレード)(?:ガイド|手順|方法)|(?:마이그레이션|업그레이드) (?:가이드|방법|절차)/i;

function isMigrationHint(text: string, category: ReleaseHighlightCategory | null): boolean {
  const said = withoutNegations(text);
  if (MIGRATION_CERTAIN.test(said)) return true;
  // "Fix migration rollback" is about the product's own migrations, not about upgrading it.
  if (category === "fix" || category === "feature" || category === "performance") return false;
  return /\bmigrat(?:e|ions?)\b|遷移|迁移|移行|마이그레이션/i.test(said);
}

// ---------------------------------------------------------------------------
// Structure
// ---------------------------------------------------------------------------

interface NoteItem {
  text: string;
  category: ReleaseHighlightCategory | null;
  migration: boolean;
}

interface Section {
  level: number;
  category: ReleaseHighlightCategory | null;
  migration: boolean;
}

/** The pending block: one bullet, table row or paragraph, collected line by line. */
interface Block {
  kind: "bullet" | "row" | "paragraph";
  indent: number;
  lines: string[];
}

const HEADING = /^ {0,3}(#{1,6})[ \t]+(.*)$/;
const BULLET = /^(?:[-*+•]|\d{1,4}[.)])[ \t]+/;
const FENCE = /^(`{3,}|~{3,})/;
const TABLE_RULE = /^\|?[ \t]*:?-{2,}[-|: \t]*$/;
const RULE = /^(?:[-*_=][ \t]*){3,}$/;
const EMPTY_ITEM = /^[^\p{L}\p{N}]*(?:none|n\/a|nothing|nil|no|tbd|無|无|なし|없음)?[^\p{L}\p{N}]*$/iu;
const BOILERPLATE = /^(?:full changelog\b|updated dependencies\b|compare: )/i;
const NOT_CHANGES = /\b(?:contributors?|thanks|credits|acknowledge?ments?|sponsors|checksums?|assets|downloads?)\b/i;
/** Level of "**Label**" and "Label:" lines, below every real heading. */
const LABEL_LEVEL = 7;

const severityOf = (category: ReleaseHighlightCategory): number => SEVERITY.indexOf(category);

function moreSevere(
  a: ReleaseHighlightCategory | null,
  b: ReleaseHighlightCategory | null,
): ReleaseHighlightCategory | null {
  if (!a || !b) return a ?? b;
  return severityOf(a) <= severityOf(b) ? a : b;
}

const isSevere = (category: ReleaseHighlightCategory | null): boolean =>
  category !== null && severityOf(category) <= severityOf("deprecation");

function readItems(notes: string): NoteItem[] {
  const items: NoteItem[] = [];
  const sections: Section[] = [];
  let muted = false;
  let fence: string | null = null;
  let block: Block | null = null;
  /** The last bullet that can lend its category to the bullets nested under it. */
  let parent: { indent: number; category: ReleaseHighlightCategory | null } | null = null;
  /** "### Renamed foo" inside "## Breaking": one item together with its first paragraph. */
  let topic: string | null = null;
  let topicDone = false;

  const section = (): Section => sections.at(-1) ?? { level: 0, category: null, migration: false };

  const push = (raw: string, inherited: ReleaseHighlightCategory | null, indent: number | null): void => {
    const text = cleanInline(raw);
    if (EMPTY_ITEM.test(text) || BOILERPLATE.test(text)) return;
    const own = classifyLine(text, raw);
    if (muted && own !== "security") return;
    if (!own && NEGATED_STATEMENT.test(text) && withoutNegations(text) !== text) return;
    const category = moreSevere(own, inherited);
    if (indent !== null) parent = { indent, category };
    items.push({ text, category, migration: section().migration || isMigrationHint(text, category) });
  };

  const flushTopic = (): void => {
    if (topic !== null) push(topic, section().category, null);
    topic = null;
  };

  const openSection = (level: number, raw: string): void => {
    flushTopic();
    topicDone = false;
    parent = null;
    const text = cleanInline(raw).replace(/:$/, "");
    const said = classifyHeading(text);
    while (section().level >= level && sections.length > 0) sections.pop();
    const outer = section();
    muted = said.category === null && !said.migration && NOT_CHANGES.test(text);
    if (level < LABEL_LEVEL && isSevere(outer.category) && !said.category && !said.migration && !muted) {
      topic = raw;
    }
    sections.push({
      level,
      category: muted ? null : (said.category ?? outer.category),
      migration: !muted && (said.migration || (said.category === null && outer.migration)),
    });
  };

  const flush = (): void => {
    if (!block) return;
    const { kind, indent, lines } = block;
    block = null;
    // Joining stops early: only the first MAX_ITEM_LENGTH characters are read anyway.
    let raw = "";
    for (const line of lines) {
      if (raw.length > MAX_ITEM_LENGTH) break;
      raw += raw ? ` ${line}` : line;
    }
    if (kind === "paragraph") {
      if (topicDone) return;
      if (topic !== null) {
        const merged = `${topic} — ${raw}`;
        topic = null;
        topicDone = true;
        push(merged, section().category, null);
        return;
      }
      const label = /^(?:\*\*|__)([^*_]{1,80})(?:\*\*:?|__:?)$/.exec(raw)?.[1] ?? /^([^.!?]{1,80}):$/.exec(raw)?.[1];
      if (label !== undefined) {
        const said = classifyHeading(cleanInline(label));
        // "This affects:" introduces the list below it and changes nothing.
        if (said.category || said.migration || raw.startsWith("**")) openSection(LABEL_LEVEL, label);
        return;
      }
      if (/:$/.test(raw) && raw.length < 300 && !classifyLine(cleanInline(raw), raw)) return;
      push(raw, section().category, null);
      return;
    }
    if (topicDone) return;
    // The bullets under "### core" are changes of their own, so the heading is only a scope.
    topic = null;
    let inherited = section().category;
    if (kind === "bullet" && parent && indent > parent.indent) {
      inherited = moreSevere(parent.category, inherited);
    } else {
      parent = null;
    }
    if (kind === "bullet" && /:(?:\*\*|__)?$/.test(raw) && raw.length < 80) {
      const { category } = classifyHeading(cleanInline(raw));
      if (category) {
        parent = { indent, category };
        return;
      }
    }
    const nested = parent;
    push(raw, inherited, kind === "bullet" ? indent : null);
    // A sibling nested under the same bullet keeps that parent.
    if (nested) parent = nested;
  };

  for (const line of notes.split("\n")) {
    const trimmed = line.trim().replace(/^(?:>[ \t]?)+/, "");
    const mark = FENCE.exec(trimmed)?.[1];
    if (fence !== null) {
      if (mark && mark[0] === fence[0] && mark.length >= fence.length && trimmed === mark) fence = null;
      continue;
    }
    if (mark) {
      flush();
      fence = mark;
      continue;
    }
    if (!trimmed) {
      flush();
      continue;
    }
    const heading = HEADING.exec(line.length === trimmed.length ? line : trimmed);
    if (heading) {
      flush();
      openSection(heading[1].length, heading[2].replace(/[ \t]#+[ \t]*$/, ""));
      continue;
    }
    if (trimmed.includes("|") && TABLE_RULE.test(trimmed)) {
      // The row above the rule holds the column names.
      if (block?.kind === "row") block = null;
      continue;
    }
    if (RULE.test(trimmed)) {
      const above: Block | null = block;
      if (above?.kind === "paragraph" && above.lines.length === 1 && /^[=-]+$/.test(trimmed)) {
        const title = above.lines[0];
        block = null;
        openSection(trimmed[0] === "=" ? 1 : 2, title);
      } else {
        flush();
      }
      continue;
    }
    const bullet = BULLET.exec(trimmed);
    if (bullet) {
      flush();
      block = {
        kind: "bullet",
        indent: line.length - line.trimStart().length,
        lines: [trimmed.slice(bullet[0].length)],
      };
      continue;
    }
    if (trimmed.startsWith("|")) {
      flush();
      const cells = trimmed.split("|").map((cell) => cell.trim());
      block = { kind: "row", indent: 0, lines: [cells.filter(Boolean).join(" · ")] };
      continue;
    }
    // "BREAKING CHANGE: …" starts a statement of its own, even in the middle of a paragraph.
    if (block && block.kind !== "row" && !/^BREAKING[ -]CHANGES?:/.test(trimmed)) {
      block.lines.push(trimmed);
    } else {
      flush();
      block = { kind: "paragraph", indent: 0, lines: [trimmed] };
    }
  }
  flush();
  flushTopic();
  return items;
}

// ---------------------------------------------------------------------------
// Verdict
// ---------------------------------------------------------------------------

type SemverJump = ReleaseImpactReport["semverJump"];

/** "unknown" when there is nothing comparable, or when the version did not move forward. */
function jumpBetween(current: ParsedSemver | null, previous: ParsedSemver | null): SemverJump {
  if (!current || !previous) return "unknown";
  if (current.packageName && previous.packageName && current.packageName !== previous.packageName) {
    return "unknown";
  }
  if (current.major !== previous.major) return current.major > previous.major ? "major" : "unknown";
  if (current.minor !== previous.minor) return current.minor > previous.minor ? "minor" : "unknown";
  if (current.patch !== previous.patch) return current.patch > previous.patch ? "patch" : "unknown";
  if (previous.prerelease.length === 0) return "unknown";
  // 2.0.0-rc.1 -> 2.0.0 delivers the whole 2.0.0 release.
  if (current.patch) return "patch";
  return current.minor ? "minor" : "major";
}

export function analyzeReleaseImpact(input: ReleaseImpactInput): ReleaseImpactReport {
  const tagName = cleanName(input.tagName);
  const current = parseSemverTag(tagName);
  const previous = input.previousTagName ? parseSemverTag(cleanName(input.previousTagName)) : null;
  const versionStep = jumpBetween(current, previous);
  const isPrerelease = input.prerelease === true || (current?.prerelease.length ?? 0) > 0;

  const title = typeof input.title === "string" ? normalizeNotes(cut(input.title, MAX_ITEM_LENGTH)) : "";
  const notes = typeof input.body === "string" ? normalizeNotes(input.body) : "";
  const advisories = findAdvisories(`${title}\n${notes}`);
  const items = readItems(notes);

  // The same change is often listed twice, under a summary and under its section.
  const found = new Map<string, ReleaseHighlightItem>();
  const hints = new Map<string, string>();
  for (const item of items) {
    const text = truncate(item.text);
    const key = text.toLowerCase();
    if (item.migration && !hints.has(key)) hints.set(key, text);
    if (!item.category) continue;
    const known = found.get(key);
    if (known) known.category = moreSevere(known.category, item.category) ?? item.category;
    else found.set(key, { category: item.category, text });
  }

  // A title such as "Security release" counts only when the notes do not say it themselves.
  const titleText = cleanInline(title);
  const titleCategory = titleText ? classifyLine(titleText, title) : null;
  if (titleCategory && isSevere(titleCategory)) {
    const covered = [...found.values()].some((item) => item.category === titleCategory);
    if (!covered) {
      const text = truncate(titleText);
      found.set(text.toLowerCase(), { category: titleCategory, text });
    }
  }

  // Array.prototype.sort is stable, so items of one category keep the order of the notes.
  const all = [...found.values()].sort((a, b) => severityOf(a.category) - severityOf(b.category));
  const count = (category: ReleaseHighlightCategory): number =>
    all.filter((item) => item.category === category).length;
  const breakingCount = count("breaking");
  const securityCount = count("security");
  const deprecationCount = count("deprecation");

  // A new major version may break callers by definition, also when the notes forget to say so.
  const isMajorVersion =
    versionStep === "major" ||
    (!previous && !isPrerelease && current !== null && current.major >= 1 && !current.minor && !current.patch);

  let impactLevel: ReleaseImpactLevel = "maintenance";
  if (securityCount > 0 || advisories.length > 0) impactLevel = "critical_security";
  else if (breakingCount > 0 || isMajorVersion) impactLevel = "breaking";
  else if (versionStep === "minor" || all.some((item) => item.category !== "fix")) {
    impactLevel = "notable_feature";
  }

  return {
    repoFullName: cleanName(input.repoFullName),
    tagName,
    semverJump: isPrerelease ? "prerelease" : versionStep,
    impactLevel,
    advisories,
    breakingCount,
    securityCount,
    deprecationCount,
    highlights: all.slice(0, MAX_HIGHLIGHTS),
    migrationHints: [...hints.values()].slice(0, MAX_MIGRATION_HINTS),
  };
}
