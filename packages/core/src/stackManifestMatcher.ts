/**
 * stackManifestMatcher.ts
 *
 * 技術棧清單（package.json／Cargo.toml／pyproject.toml／go.mod）
 * 與星標館藏的純本機智慧對照引擎。
 *
 * 特性：
 *  - 零外部依賴、純本機、零網路傳輸；所有解析與比對都在記憶體內完成。
 *  - 確定性：同一輸入永遠得到同一輸出（不依賴時間、亂數或環境變數）。
 *  - 零 eval、零動態 RegExp：所有比對使用字串切分與 Map 查找，時間複雜度線性，無 ReDoS 風險。
 *  - 大檔安全截斷（預設 512 KiB），格式損壞一律以 parseError 回報而不拋例外。
 *  - 內建 zh-TW / zh-CN / en / ja / ko 五語系摘要（未知語系退回 en）。
 *
 * 免責聲明：輸出僅供工程篩選參考，專案封存（archived）判定以來源標記為準。
 */

export const MAX_MANIFEST_BYTES = 512 * 1024;

export type ManifestEcosystem = "npm" | "cargo" | "python" | "go" | "unknown";

/** 依賴所屬區段。Rust／Python／Go 的細分區段會對映到下列四類之一。 */
export type ManifestSection =
  | "dependencies"
  | "devDependencies"
  | "optionalDependencies"
  | "peerDependencies";

export interface ParsedDependencyItem {
  /** 原始套件名（如 @vitejs/plugin-react, serde, fastapi, github.com/gin-gonic/gin） */
  name: string;
  /** 正規化比對鍵（去除 scope / 底線轉連字號 / 小寫） */
  normalizedKey: string;
  versionSpec: string | null;
  section: ManifestSection;
  ecosystem: ManifestEcosystem;
  /** 例如 go.mod 的 github.com/owner/repo → "owner/repo" */
  inferredGitHubFullName?: string | null;
}

export interface StackStarredRepoInput {
  /** owner/repo */
  fullName: string;
  language?: string | null;
  topics?: readonly string[];
  description?: string | null;
  stars?: number | null;
  archived?: boolean;
}

export type StackMatchConfidence = "exact_github" | "exact_name" | "scoped_name" | "normalized_name";

export interface StackMatchItem {
  dependency: ParsedDependencyItem;
  repoFullName: string;
  matchConfidence: StackMatchConfidence;
  archived: boolean;
}

export interface StackManifestReport {
  locale: "zh-TW" | "zh-CN" | "en" | "ja" | "ko";
  ecosystem: ManifestEcosystem;
  totalDependencies: number;
  matchedInLibrary: StackMatchItem[];
  untrackedDependencies: ParsedDependencyItem[];
  /** 特別警示：專案正在使用已封存（archived）之開源套件！ */
  archivedInStack: StackMatchItem[];
  /** 0..100 整數 */
  coveragePercent: number;
  truncated: boolean;
  parseError: string | null;
  summaryText: string;
}

export interface StackManifestOptions {
  /** zh-TW / zh-CN / en / ja / ko，未知 fallback en */
  locale?: string;
  /** 如 'package.json' / 'Cargo.toml' / 'pyproject.toml' / 'go.mod' */
  filenameHint?: string;
  /** 預設 MAX_MANIFEST_BYTES */
  maxBytes?: number;
}

// ---------------------------------------------------------------------------
// 常數
// ---------------------------------------------------------------------------

const SUPPORTED_LOCALES = ["zh-TW", "zh-CN", "en", "ja", "ko"] as const;
type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];

const NPM_SECTIONS: readonly ManifestSection[] = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
];

/** 不可被當成依賴名稱的原型污染鍵。 */
const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);

/** Python／npm 共用的 PEP 503 風格正規化：底線、連字號、句點皆視為同一分隔符。 */
function pep503Key(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^@[^/]+\//, "")
    .replace(/[-_.]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * 正規化比對鍵：去除 scope、底線轉連字號、轉小寫。
 * 含 "/" 者視為 Go module 路徑，保留其點號與斜線結構。
 */
export function normalizeManifestKey(raw: string): string {
  let name = raw.trim().toLowerCase();
  if (!name) return "";
  name = name.replace(/^@[^/]+\//, "");
  name = name.replace(/_/g, "-");
  if (name.includes("/")) return name.replace(/-+/g, "-");
  return name.replace(/[-.]+/g, "-").replace(/^-+|-+$/g, "");
}

function resolveLocale(input?: string | null): SupportedLocale {
  if (typeof input !== "string") return "en";
  const low = input.trim().toLowerCase().replace(/_/g, "-");
  if (!low) return "en";
  if (low === "zh-tw" || low === "zh-hant" || low === "zh-hant-tw" || low === "zh-hk" || low === "zh-mo") {
    return "zh-TW";
  }
  if (low === "zh-cn" || low === "zh-hans" || low === "zh-sg" || low === "zh") return "zh-CN";
  if (low === "en" || low.startsWith("en-")) return "en";
  if (low === "ja" || low === "jp" || low.startsWith("ja-")) return "ja";
  if (low === "ko" || low.startsWith("ko-")) return "ko";
  return "en";
}

// ---------------------------------------------------------------------------
// 通用工具
// ---------------------------------------------------------------------------

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 依 UTF-8 位元組數安全截斷，不切開 surrogate pair。 */
function truncateByBytes(content: string, maxBytes: number): { text: string; truncated: boolean } {
  if (maxBytes <= 0) return { text: "", truncated: content.length > 0 };
  let bytes = 0;
  let cut = content.length;
  for (let i = 0; i < content.length; ) {
    const code = content.codePointAt(i) as number;
    const size = code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
    if (bytes + size > maxBytes) {
      cut = i;
      break;
    }
    bytes += size;
    i += size;
  }
  if (cut >= content.length) return { text: content, truncated: false };
  return { text: content.slice(0, cut), truncated: true };
}

function resolveMaxBytes(input?: number): number {
  if (typeof input !== "number" || !Number.isFinite(input) || input <= 0) return MAX_MANIFEST_BYTES;
  return Math.floor(input);
}

/** 移除 TOML 行尾註解（忽略引號內的 #）。 */
function stripTomlComment(line: string): string {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === "#" && !inSingle && !inDouble) return line.slice(0, i);
  }
  return line;
}

/** 移除 Go 行尾 // 註解（忽略引號內的 //）。 */
function stripGoComment(line: string): string {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === "/" && line[i + 1] === "/" && !inSingle && !inDouble) return line.slice(0, i);
  }
  return line;
}

/** 去除包覆引號。 */
function unquote(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2) {
    const first = trimmed[0];
    const last = trimmed[trimmed.length - 1];
    if ((first === '"' || first === "'") && first === last) return trimmed.slice(1, -1);
  }
  return trimmed;
}

/** 括號是否在字串之外達成平衡。 */
function isBalancedOutsideStrings(text: string): boolean {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{" || ch === "[" || ch === "(") depth++;
    else if (ch === "}" || ch === "]" || ch === ")") depth--;
  }
  return depth <= 0 && !inString;
}

/** 從 text[start]（必須是 '{'）掃描到對應的 '}'，回傳結束索引；找不到回傳 -1。 */
function scanBalancedObject(text: string, start: number): number {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * 金鑰外觀的 token（GitHub、OpenAI、Google Cloud、Slack、AWS）不得出現在輸出中。
 * 版本字串不可能合法含有這些樣式，因此直接遮蔽而非原樣回顯。
 */
const CREDENTIAL_PATTERN =
  /(?:gh[pousr]_[A-Za-z0-9]{16,}|sk-(?:live|test)?-?[A-Za-z0-9]{16,}|AIza[A-Za-z0-9_-]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16})/g;

function redactCredentials(value: string | null): string | null {
  if (value === null || value === "") return value;
  return value.replace(CREDENTIAL_PATTERN, "[redacted]");
}

function makeDependency(
  name: string,
  versionSpec: string | null,
  section: ManifestSection,
  ecosystem: ManifestEcosystem,
  inferredGitHubFullName: string | null = null,
): ParsedDependencyItem {
  return {
    name,
    normalizedKey: normalizeManifestKey(name),
    versionSpec: redactCredentials(versionSpec),
    section,
    ecosystem,
    inferredGitHubFullName,
  };
}

// ---------------------------------------------------------------------------
// 生態系偵測
// ---------------------------------------------------------------------------

function basenameOf(value: string): string {
  const cleaned = value.trim().replace(/\\/g, "/");
  const slash = cleaned.lastIndexOf("/");
  return slash >= 0 ? cleaned.slice(slash + 1) : cleaned;
}

/** 由檔名或內容偵測 manifest 生態系；無法判定時回傳 "unknown"。 */
export function detectManifestEcosystem(content: string, filenameHint?: string): ManifestEcosystem {
  if (typeof filenameHint === "string") {
    const base = basenameOf(filenameHint).toLowerCase();
    if (base === "package.json") return "npm";
    if (base === "cargo.toml") return "cargo";
    if (base === "pyproject.toml") return "python";
    if (base === "go.mod") return "go";
  }
  if (typeof content !== "string" || content.trim() === "") return "unknown";
  const text = content;
  const trimmed = text.trimStart();
  if (trimmed.startsWith("{")) return "npm";
  if (/^\s*module\s+\S+/m.test(text)) return "go";
  if (/^\s*\[(package|workspace|dependencies|dev-dependencies|build-dependencies)\]/m.test(text)) {
    return "cargo";
  }
  if (/^\s*\[(project|tool|build-system)[.\]]/m.test(text)) return "python";
  if (/^\s*require\s*\(/m.test(text)) return "go";
  return "unknown";
}

// ---------------------------------------------------------------------------
// npm / package.json
// ---------------------------------------------------------------------------

function describeJsonError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const match = /position\s+(\d+)/i.exec(message);
  const position = match ? match[1] : "unknown";
  return `package.json is not valid JSON (error near position ${position})`;
}

function extractNpmSections(data: Record<string, unknown>): ParsedDependencyItem[] {
  const deps: ParsedDependencyItem[] = [];
  for (const section of NPM_SECTIONS) {
    const bucket = data[section];
    if (!isPlainObject(bucket)) continue;
    for (const key of Object.keys(bucket)) {
      if (FORBIDDEN_KEYS.has(key)) continue;
      const raw = bucket[key];
      const versionSpec = typeof raw === "string" ? raw : null;
      deps.push(makeDependency(key, versionSpec, section, "npm"));
    }
  }
  return deps;
}

/** 截斷後的 JSON 仍可能保有完整區段；掃出它們並重新組成合法 JSON。 */
function salvageTruncatedNpm(text: string): { deps: ParsedDependencyItem[]; recovered: boolean } {
  const parts: string[] = [];
  for (const section of NPM_SECTIONS) {
    const needle = `"${section}"`;
    let from = 0;
    for (;;) {
      const at = text.indexOf(needle, from);
      if (at < 0) break;
      from = at + needle.length;
      let i = at + needle.length;
      while (i < text.length && /\s/.test(text[i])) i++;
      if (text[i] !== ":") continue;
      i++;
      while (i < text.length && /\s/.test(text[i])) i++;
      if (text[i] !== "{") continue;
      const end = scanBalancedObject(text, i);
      if (end < 0) continue;
      const raw = text.slice(i, end + 1);
      parts.push(`"${section}":${raw}`);
      break;
    }
  }
  if (parts.length === 0) return { deps: [], recovered: false };
  try {
    const parsed = JSON.parse(`{${parts.join(",")}}`) as Record<string, unknown>;
    return { deps: extractNpmSections(parsed), recovered: true };
  } catch {
    return { deps: [], recovered: false };
  }
}

function parseNpm(
  content: string,
  truncated: boolean,
): { deps: ParsedDependencyItem[]; parseError: string | null } {
  let data: unknown;
  try {
    data = JSON.parse(content);
  } catch (error) {
    if (truncated) {
      const salvaged = salvageTruncatedNpm(content);
      if (salvaged.recovered) return { deps: salvaged.deps, parseError: null };
    }
    return { deps: [], parseError: describeJsonError(error) };
  }
  if (!isPlainObject(data)) {
    return { deps: [], parseError: "package.json must contain a JSON object at the top level" };
  }
  return { deps: extractNpmSections(data), parseError: null };
}

// ---------------------------------------------------------------------------
// Cargo.toml
// ---------------------------------------------------------------------------

const CARGO_TABLE_SECTIONS: Readonly<Record<string, ManifestSection>> = {
  dependencies: "dependencies",
  "dev-dependencies": "devDependencies",
  "build-dependencies": "dependencies",
  "workspace.dependencies": "dependencies",
};

/** 取得 inline table 內的 version 值。 */
function extractInlineVersion(value: string): string | null {
  if (!value.startsWith("{")) return null;
  const match = /\bversion\s*=\s*("([^"]*)"|'([^']*)')/.exec(value);
  if (!match) return null;
  return match[2] ?? match[3] ?? null;
}

function parseCargo(content: string): ParsedDependencyItem[] {
  const deps: ParsedDependencyItem[] = [];
  const lines = content.split(/\r?\n/);
  let section: ManifestSection | null = null;
  let pendingName: string | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = stripTomlComment(lines[i]).trim();
    if (!line) continue;

    if (line.startsWith("[")) {
      const close = line.indexOf("]");
      if (close < 0) continue;
      const header = line.slice(1, close).trim();
      const lastSegment = header.slice(header.lastIndexOf(".") + 1);
      pendingName = null;
      if (lastSegment === "dependencies" || lastSegment === "dev-dependencies" || lastSegment === "build-dependencies") {
        section =
          lastSegment === "dev-dependencies"
            ? "devDependencies"
            : "dependencies";
        continue;
      }
      // [dependencies.foo] 舊式寫法
      const parent = header.slice(0, header.lastIndexOf(".")).trim();
      const parentSection = CARGO_TABLE_SECTIONS[parent];
      if (parentSection && lastSegment) {
        section = parentSection;
        pendingName = unquote(lastSegment);
        continue;
      }
      section = null;
      continue;
    }

    if (!section) continue;
    const eq = line.indexOf("=");
    if (eq < 0) continue;
    const key = unquote(line.slice(0, eq).trim());
    let value = line.slice(eq + 1).trim();

    if (value.startsWith("{") && !isBalancedOutsideStrings(value)) {
      let acc = value;
      let j = i + 1;
      while (j < lines.length && !isBalancedOutsideStrings(acc)) {
        acc += " " + stripTomlComment(lines[j]).trim();
        j++;
      }
      value = acc;
      i = j - 1;
    }

    if (pendingName) {
      if (key === "version") {
        deps.push(makeDependency(pendingName, unquote(value), section, "cargo"));
      }
      continue;
    }

    if (!key) continue;
    const versionSpec = value.startsWith("{") ? extractInlineVersion(value) : unquote(value);
    deps.push(makeDependency(key, versionSpec, section, "cargo"));
  }

  return deps;
}

// ---------------------------------------------------------------------------
// pyproject.toml
// ---------------------------------------------------------------------------

const PYTHON_OPERATOR = /(===|==|!=|~=|<=|>=|<|>|\^|~|=)/;

/** 解析 PEP 508 需求字串，例如 "uvicorn[standard]>=0.20 ; python_version>'3.9'"。 */
export function parsePythonRequirement(spec: string): { name: string; versionSpec: string | null } | null {
  let text = spec.trim();
  if (!text) return null;

  const semi = text.indexOf(";");
  if (semi >= 0) text = text.slice(0, semi).trim();

  const bracket = text.indexOf("[");
  if (bracket >= 0) {
    const close = text.indexOf("]", bracket);
    if (close >= 0) text = (text.slice(0, bracket) + text.slice(close + 1)).trim();
  }

  const at = text.indexOf("@");
  if (at > 0) {
    const name = text.slice(0, at).trim();
    const reference = text.slice(at + 1).trim();
    return name ? { name, versionSpec: reference || null } : null;
  }

  const opMatch = PYTHON_OPERATOR.exec(text);
  if (opMatch && opMatch.index > 0) {
    const name = text.slice(0, opMatch.index).trim();
    const rest = text.slice(opMatch.index).trim();
    if (!name) return null;
    return { name, versionSpec: rest || null };
  }

  return { name: text.trim(), versionSpec: null };
}

function parsePyproject(content: string): ParsedDependencyItem[] {
  const deps: ParsedDependencyItem[] = [];
  const lines = content.split(/\r?\n/);
  let table = "";

  for (let i = 0; i < lines.length; i++) {
    const line = stripTomlComment(lines[i]).trim();
    if (!line) continue;

    if (line.startsWith("[")) {
      const close = line.indexOf("]");
      if (close < 0) continue;
      table = line.slice(1, close).trim();
      continue;
    }

    const eq = line.indexOf("=");
    if (eq < 0) continue;
    const key = unquote(line.slice(0, eq).trim());
    let value = line.slice(eq + 1).trim();

    const isArray = value.startsWith("[");
    if (isArray && !isBalancedOutsideStrings(value)) {
      let acc = value;
      let j = i + 1;
      while (j < lines.length && !isBalancedOutsideStrings(acc)) {
        acc += " " + stripTomlComment(lines[j]).trim();
        j++;
      }
      value = acc;
      i = j - 1;
    }

    // [project] dependencies = [...] / [project.optional-dependencies] group = [...]
    if (table === "project" || table === "project.optional-dependencies") {
      if (table === "project" && key !== "dependencies") continue;
      if (!isArray) continue;
      for (const item of parseTomlStringArray(value)) {
        const parsed = parsePythonRequirement(item);
        if (!parsed) continue;
        if (parsed.name.toLowerCase() === "python") continue;
        const section: ManifestSection =
          table === "project.optional-dependencies" ? "optionalDependencies" : "dependencies";
        deps.push(makeDependency(parsed.name, parsed.versionSpec, section, "python"));
      }
      continue;
    }

    // [tool.poetry.dependencies] / dev-dependencies / group.<g>.dependencies
    if (
      table === "tool.poetry.dependencies" ||
      table === "tool.poetry.dev-dependencies" ||
      table === "tool.poetry.group.dev.dependencies" ||
      /^tool\.poetry\.group\.[^.]+\.dependencies$/.test(table) ||
      /^tool\.poetry\.group\.[^.]+\.dev-dependencies$/.test(table)
    ) {
      const isDev = table !== "tool.poetry.dependencies";
      const section: ManifestSection = isDev ? "devDependencies" : "dependencies";
      if (!key) continue;
      if (key.toLowerCase() === "python") continue;
      let versionSpec: string | null = null;
      if (value.startsWith("{")) {
        versionSpec = extractInlineVersion(value);
        if (versionSpec === null) {
          const inlineMatch = /\bgit\s*=\s*"([^"]+)"/.exec(value);
          versionSpec = inlineMatch ? inlineMatch[1] : null;
        }
      } else if (value.startsWith("[")) {
        versionSpec = null;
      } else {
        versionSpec = unquote(value);
      }
      deps.push(makeDependency(key, versionSpec, section, "python"));
      continue;
    }

  }

  return deps;
}

/** 從 TOML 陣列文字取出所有字串項目。 */
function parseTomlStringArray(text: string): string[] {
  const out: string[] = [];
  const trimmed = text.trim();
  const start = trimmed.indexOf("[");
  const end = trimmed.lastIndexOf("]");
  if (start < 0 || end <= start) return out;
  const body = trimmed.slice(start + 1, end);
  let current = "";
  let inString = false;
  let quote = "";
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (inString) {
      if (ch === "\\") {
        current += ch + (body[i + 1] ?? "");
        i++;
        continue;
      }
      if (ch === quote) {
        inString = false;
        out.push(current);
        current = "";
        continue;
      }
      current += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inString = true;
      quote = ch;
      current = "";
      continue;
    }
    if (ch === ",") {
      if (current.trim()) out.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

// ---------------------------------------------------------------------------
// go.mod
// ---------------------------------------------------------------------------

function githubFullNameFromModule(modulePath: string): string | null {
  const lower = modulePath.toLowerCase();
  if (!lower.startsWith("github.com/")) return null;
  const rest = modulePath.slice("github.com/".length);
  const segments = rest.split("/");
  if (segments.length < 2) return null;
  const owner = segments[0];
  const repo = segments[1].replace(/\.git$/i, "");
  if (!owner || !repo) return null;
  return `${owner}/${repo}`;
}

function parseGoMod(content: string): ParsedDependencyItem[] {
  const deps: ParsedDependencyItem[] = [];
  const lines = content.split(/\r?\n/);
  let inRequireBlock = false;

  for (const rawLine of lines) {
    const line = stripGoComment(rawLine).trim();
    if (!line) continue;

    if (inRequireBlock) {
      if (line === ")" || line.startsWith(")")) {
        inRequireBlock = false;
        continue;
      }
      const tokens = line.split(/\s+/);
      if (tokens.length >= 2 && tokens[0]) {
        deps.push(
          makeDependency(tokens[0], tokens[1], "dependencies", "go", githubFullNameFromModule(tokens[0])),
        );
      }
      continue;
    }

    if (!line.startsWith("require")) continue;
    const rest = line.slice("require".length).trim();
    if (rest.startsWith("(")) {
      inRequireBlock = true;
      continue;
    }
    const tokens = rest.split(/\s+/);
    if (tokens.length >= 2 && tokens[0]) {
      deps.push(
        makeDependency(tokens[0], tokens[1], "dependencies", "go", githubFullNameFromModule(tokens[0])),
      );
    }
  }

  return deps;
}

// ---------------------------------------------------------------------------
// 對外解析 API
// ---------------------------------------------------------------------------

export function parseStackManifest(
  content: string,
  options?: Pick<StackManifestOptions, "filenameHint" | "maxBytes">,
): {
  ecosystem: ManifestEcosystem;
  dependencies: ParsedDependencyItem[];
  truncated: boolean;
  parseError: string | null;
} {
  const source = typeof content === "string" ? content : "";
  const maxBytes = resolveMaxBytes(options?.maxBytes);
  const { text, truncated } = truncateByBytes(source, maxBytes);
  const ecosystem = detectManifestEcosystem(text, options?.filenameHint);

  if (ecosystem === "npm") {
    const { deps, parseError } = parseNpm(text, truncated);
    return { ecosystem, dependencies: deps, truncated, parseError };
  }
  if (ecosystem === "cargo") {
    return { ecosystem, dependencies: parseCargo(text), truncated, parseError: null };
  }
  if (ecosystem === "python") {
    return { ecosystem, dependencies: parsePyproject(text), truncated, parseError: null };
  }
  if (ecosystem === "go") {
    return { ecosystem, dependencies: parseGoMod(text), truncated, parseError: null };
  }
  return { ecosystem, dependencies: [], truncated, parseError: null };
}

// ---------------------------------------------------------------------------
// 星標館藏索引與比對
// ---------------------------------------------------------------------------

interface RepoEntry {
  fullName: string;
  name: string;
  archived: boolean;
  stars: number;
}

const CONFIDENCE_RANK: Readonly<Record<StackMatchConfidence, number>> = {
  exact_github: 4,
  exact_name: 3,
  scoped_name: 2,
  normalized_name: 1,
};

function buildLibraryIndex(starredRepos: readonly StackStarredRepoInput[]): {
  byFullName: Map<string, RepoEntry>;
  byName: Map<string, RepoEntry>;
  byNormalizedName: Map<string, RepoEntry>;
} {
  const byFullName = new Map<string, RepoEntry>();
  const byName = new Map<string, RepoEntry>();
  const byNormalizedName = new Map<string, RepoEntry>();

  const keepBetter = (map: Map<string, RepoEntry>, key: string, entry: RepoEntry) => {
    const existing = map.get(key);
    if (!existing || entry.stars > existing.stars || (entry.stars === existing.stars && entry.fullName < existing.fullName)) {
      map.set(key, entry);
    }
  };

  for (const repo of starredRepos ?? []) {
    if (!repo || typeof repo.fullName !== "string") continue;
    const fullName = repo.fullName.trim();
    if (!fullName) continue;
    const slash = fullName.indexOf("/");
    const name = slash >= 0 ? fullName.slice(slash + 1) : fullName;
    if (!name) continue;
    const entry: RepoEntry = {
      fullName,
      name,
      archived: repo.archived === true,
      stars: typeof repo.stars === "number" && Number.isFinite(repo.stars) ? repo.stars : 0,
    };
    keepBetter(byFullName, fullName.toLowerCase(), entry);
    keepBetter(byName, name.toLowerCase(), entry);
    keepBetter(byNormalizedName, pep503Key(name), entry);
  }

  return { byFullName, byName, byNormalizedName };
}

function betterMatch(
  current: { confidence: StackMatchConfidence; entry: RepoEntry } | null,
  candidate: { confidence: StackMatchConfidence; entry: RepoEntry },
): { confidence: StackMatchConfidence; entry: RepoEntry } {
  if (!current) return candidate;
  const currentRank = CONFIDENCE_RANK[current.confidence];
  const candidateRank = CONFIDENCE_RANK[candidate.confidence];
  if (candidateRank !== currentRank) return candidateRank > currentRank ? candidate : current;
  if (candidate.entry.stars !== current.entry.stars) {
    return candidate.entry.stars > current.entry.stars ? candidate : current;
  }
  return candidate.entry.fullName < current.entry.fullName ? candidate : current;
}

function findMatch(
  dependency: ParsedDependencyItem,
  index: {
    byFullName: Map<string, RepoEntry>;
    byName: Map<string, RepoEntry>;
    byNormalizedName: Map<string, RepoEntry>;
  },
): { confidence: StackMatchConfidence; entry: RepoEntry } | null {
  let best: { confidence: StackMatchConfidence; entry: RepoEntry } | null = null;

  if (dependency.inferredGitHubFullName) {
    const hit = index.byFullName.get(dependency.inferredGitHubFullName.toLowerCase());
    if (hit) best = betterMatch(best, { confidence: "exact_github", entry: hit });
  }

  const raw = dependency.name.trim();
  const lower = raw.toLowerCase();

  if (raw.startsWith("@")) {
    const slash = raw.indexOf("/");
    if (slash > 0) {
      const scope = raw.slice(1, slash);
      const pkg = raw.slice(slash + 1);
      const scopedFull = index.byFullName.get(`${scope}/${pkg}`.toLowerCase());
      if (scopedFull) best = betterMatch(best, { confidence: "scoped_name", entry: scopedFull });
      const scopedName = index.byName.get(pkg.toLowerCase());
      if (scopedName) best = betterMatch(best, { confidence: "scoped_name", entry: scopedName });
    }
  } else {
    const exact = index.byName.get(lower);
    if (exact) best = betterMatch(best, { confidence: "exact_name", entry: exact });

    const normalized = index.byNormalizedName.get(pep503Key(raw));
    if (normalized) best = betterMatch(best, { confidence: "normalized_name", entry: normalized });
  }

  return best;
}

// ---------------------------------------------------------------------------
// 摘要文案
// ---------------------------------------------------------------------------

interface SummaryCopy {
  ecosystemLabel: Readonly<Record<ManifestEcosystem, string>>;
  headline: (ecosystem: string, total: number, matched: number, coverage: number, untracked: number) => string;
  archived: (count: number) => string;
  truncatedNote: string;
  errorNote: string;
  emptyNote: string;
}

const COPY: Readonly<Record<SupportedLocale, SummaryCopy>> = {
  "zh-TW": {
    ecosystemLabel: {
      npm: "npm",
      cargo: "Cargo",
      python: "Python",
      go: "Go",
      unknown: "未知格式",
    },
    headline: (eco, total, matched, coverage, untracked) =>
      `偵測到 ${eco} 技術棧，共 ${total} 個依賴套件；其中 ${matched} 個已在你的星標館藏中（覆蓋率 ${coverage}%），${untracked} 個尚未追蹤。`,
    archived: (count) => `注意：${count} 個已封存（archived）的專案仍被依賴中，建議優先檢視與替換。`,
    truncatedNote: "檔案超過安全大小上限，已截斷後解析，結果可能不完整。",
    errorNote: "解析時發生格式錯誤，已盡可能還原可用的依賴清單。",
    emptyNote: "檔案內沒有可解析的依賴套件。",
  },
  "zh-CN": {
    ecosystemLabel: {
      npm: "npm",
      cargo: "Cargo",
      python: "Python",
      go: "Go",
      unknown: "未知格式",
    },
    headline: (eco, total, matched, coverage, untracked) =>
      `检测到 ${eco} 技术栈，共 ${total} 个依赖包；其中 ${matched} 个已在你的收藏库中（覆盖率 ${coverage}%），${untracked} 个尚未追踪。`,
    archived: (count) => `注意：${count} 个已归档（archived）的项目仍被依赖，建议优先查看与替换。`,
    truncatedNote: "文件超过安全大小上限，已截断后解析，结果可能不完整。",
    errorNote: "解析时发生格式错误，已尽可能还原可用的依赖清单。",
    emptyNote: "文件中没有可解析的依赖包。",
  },
  en: {
    ecosystemLabel: {
      npm: "npm",
      cargo: "Cargo",
      python: "Python",
      go: "Go",
      unknown: "unknown",
    },
    headline: (eco, total, matched, coverage, untracked) =>
      `Detected a ${eco} stack with ${total} dependencies; ${matched} are already tracked in your starred library (${coverage}% coverage) and ${untracked} are not tracked yet.`,
    archived: (count) =>
      `Warning: ${count} archived repositories are still used by this stack; review and plan a replacement first.`,
    truncatedNote: "The file exceeded the safe size limit and was truncated before parsing, so the result may be incomplete.",
    errorNote: "The manifest could not be parsed cleanly; the usable dependency list was recovered where possible.",
    emptyNote: "No dependencies could be parsed from this file.",
  },
  ja: {
    ecosystemLabel: {
      npm: "npm",
      cargo: "Cargo",
      python: "Python",
      go: "Go",
      unknown: "不明な形式",
    },
    headline: (eco, total, matched, coverage, untracked) =>
      `${eco} スタックを検出しました。依存パッケージは ${total} 件で、${matched} 件はスター済みライブラリに含まれます（カバレッジ ${coverage}%）、${untracked} 件はまだ追跡されていません。`,
    archived: (count) =>
      `警告：アーカイブ済み（archived）のリポジトリ ${count} 件がまだ使用されています。優先して確認と置き換えを検討してください。`,
    truncatedNote: "ファイルが安全なサイズ上限を超えたため切り詰めながら解析しました。結果は不完全な可能性があります。",
    errorNote: "マニフェストの解析で形式エラーが発生しました。可能な限り依存リストを復元しています。",
    emptyNote: "このファイルから依存パッケージを解析できませんでした。",
  },
  ko: {
    ecosystemLabel: {
      npm: "npm",
      cargo: "Cargo",
      python: "Python",
      go: "Go",
      unknown: "알 수 없는 형식",
    },
    headline: (eco, total, matched, coverage, untracked) =>
      `${eco} 스택을 감지했습니다. 의존성은 총 ${total}개이며, ${matched}개는 즐겨찾기한 라이브러리에 포함됩니다(커버리지 ${coverage}%), ${untracked}개는 아직 추적되지 않았습니다.`,
    archived: (count) =>
      `경고: 보관(archived)된 저장소 ${count}개가 아직 사용 중입니다. 우선 검토하고 대체 계획을 세우세요.`,
    truncatedNote: "파일이 안전한 크기 제한을 초과해 잘라서 파싱했으므로 결과가 불완전할 수 있습니다.",
    errorNote: "매니페스트 파싱 중 형식 오류가 발생했으며 가능한 의존성 목록을 복원했습니다.",
    emptyNote: "이 파일에서 의존성을 파싱할 수 없습니다.",
  },
};

// ---------------------------------------------------------------------------
// 對外比對 API
// ---------------------------------------------------------------------------

export function matchManifestAgainstLibrary(
  content: string,
  starredRepos: readonly StackStarredRepoInput[],
  options?: StackManifestOptions,
): StackManifestReport {
  const locale = resolveLocale(options?.locale);
  const parsed = parseStackManifest(content, {
    filenameHint: options?.filenameHint,
    maxBytes: options?.maxBytes,
  });

  const index = buildLibraryIndex(Array.isArray(starredRepos) ? starredRepos : []);
  const matchedInLibrary: StackMatchItem[] = [];
  const untrackedDependencies: ParsedDependencyItem[] = [];

  for (const dependency of parsed.dependencies) {
    const hit = findMatch(dependency, index);
    if (!hit) {
      untrackedDependencies.push(dependency);
      continue;
    }
    matchedInLibrary.push({
      dependency,
      repoFullName: hit.entry.fullName,
      matchConfidence: hit.confidence,
      archived: hit.entry.archived,
    });
  }

  const archivedInStack = matchedInLibrary.filter((item) => item.archived);
  const total = parsed.dependencies.length;
  const matchedCount = matchedInLibrary.length;
  const rawCoverage = total === 0 ? 0 : Math.round((matchedCount / total) * 100);
  const coveragePercent = Number.isFinite(rawCoverage)
    ? Math.min(100, Math.max(0, Math.round(rawCoverage)))
    : 0;

  const copy = COPY[locale];
  const parts: string[] = [];
  if (total === 0) {
    parts.push(copy.emptyNote);
  } else {
    parts.push(
      copy.headline(
        copy.ecosystemLabel[parsed.ecosystem],
        total,
        matchedCount,
        coveragePercent,
        untrackedDependencies.length,
      ),
    );
  }
  if (archivedInStack.length > 0) parts.push(copy.archived(archivedInStack.length));
  if (parsed.truncated) parts.push(copy.truncatedNote);
  if (parsed.parseError) parts.push(copy.errorNote);

  return {
    locale,
    ecosystem: parsed.ecosystem,
    totalDependencies: total,
    matchedInLibrary,
    untrackedDependencies,
    archivedInStack,
    coveragePercent,
    truncated: parsed.truncated,
    parseError: parsed.parseError,
    summaryText: parts.join(" "),
  };
}
