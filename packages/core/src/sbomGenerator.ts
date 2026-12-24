/**
 * Software bill of materials: the direct dependencies of one manifest as CycloneDX 1.5 JSON, SPDX 2.3
 * tag-value text or a Markdown inventory.
 *
 * Pure TypeScript: no DOM, no I/O, no clock, no random numbers. Other tools act on these documents,
 * which drives the rules:
 * - The same input always renders to the same bytes. The serial number is derived from the content, and
 *   SPDX, which requires a creation date, gets the fixed date of reproducible builds.
 * - Only what the manifest says is claimed. A range such as `^1.2.0` is recorded as a constraint and
 *   never as a version, and a package from a path or an unknown server gets no package URL.
 * - Library data is a match by name unless the manifest names the repository, and says so.
 * - Links are `https` addresses that passed a strict check. Text that looks like a credential is
 *   replaced by the rules of every other public export.
 */
import {
  escapeAwesomeInline,
  publicLine,
  redactCredentialShapes,
  shortenPublicLine,
} from "./awesomeExport.ts";
import { resolveAwesomeReadmeLanguage, type AwesomeReadmeLanguage } from "./awesomeReadmeGenerator.ts";
import { SECRET_PLACEHOLDER } from "./gistSync.ts";
import { normalizeSpdxId } from "./graphql.ts";
import type {
  ManifestEcosystem,
  ManifestSection,
  ParsedDependencyItem,
  StackMatchItem,
} from "./stackManifestMatcher.ts";

/* ------------------------------------------------------------------ *
 * Public types
 * ------------------------------------------------------------------ */

export const SBOM_FORMATS = ["cyclonedx", "spdx", "markdown"] as const;
export type SbomFormat = (typeof SBOM_FORMATS)[number];

/** Strongest first: a package listed twice keeps the first of these. */
export const SBOM_SCOPES = ["runtime", "peer", "optional", "development"] as const;
export type SbomScope = (typeof SBOM_SCOPES)[number];

/** Components in one document; the rest are counted, and the document says so. */
export const SBOM_MAX_COMPONENTS = 2000;

/** What the library knows about the repository behind a dependency. */
export interface SbomLibraryMatch {
  /** `owner/name`. */
  fullName: string;
  /** SPDX id or expression. */
  license?: string | null;
  archived?: boolean;
  repositoryUrl?: string | null;
  /** `repository` when the manifest itself names the repository. Default: `name`. */
  matchedBy?: "repository" | "name";
}

/** One dependency as the manifest lists it. A `ParsedDependencyItem` fits. */
export interface SbomDependencyInput {
  name: string;
  /** Version, range or source, as written. */
  versionSpec?: string | null;
  ecosystem?: ManifestEcosystem | null;
  /** Default: `dependencies`. */
  section?: ManifestSection | null;
  library?: SbomLibraryMatch | null;
}

export interface SbomOptions {
  /** Default: `project`. */
  projectName?: string | null;
  projectVersion?: string | null;
  /** Default and upper limit: `SBOM_MAX_COMPONENTS`. */
  maxComponents?: number;
}

export interface SbomLicense {
  /** `id` is on the SPDX list, `name` is not. */
  kind: "id" | "expression" | "name";
  value: string;
}

export interface SbomComponent {
  /** Unique in the document. */
  ref: string;
  spdxId: string;
  name: string;
  ecosystem: ManifestEcosystem;
  scope: SbomScope;
  /** Only an exact version, numbered tag or commit. */
  version: string | null;
  /** The range or source the manifest asks for, when it is not an exact version. */
  constraint: string | null;
  /** Package URL. */
  purl: string | null;
  /** The name the project uses for a renamed npm package. */
  alias: string | null;
  license: SbomLicense | null;
  repositoryUrl: string | null;
  archived: boolean;
  matchedBy: "repository" | "name" | null;
}

export interface SbomSummary {
  /** Components in the document. */
  total: number;
  scopes: Record<SbomScope, number>;
  /** Components with an exact version. */
  pinned: number;
  /** Most frequent first. */
  licenses: Array<{ license: string; count: number }>;
  unknownLicense: number;
  archived: number;
  /** Left out because of the limit. */
  omitted: number;
  /** Entries without a usable name. */
  skipped: number;
  /** Credentials replaced. */
  masked: number;
}

/** Everything the three formats are written from. */
export interface SbomInventory {
  projectName: string;
  projectVersion: string | null;
  /** Derived from the content: the same inventory always has the same one. */
  uuid: string;
  /** By scope, then by name. */
  components: SbomComponent[];
  summary: SbomSummary;
}

/* ------------------------------------------------------------------ *
 * Languages
 * ------------------------------------------------------------------ */

export interface SbomLabels {
  title: string;
  summary: string;
  components: string;
  licenses: string;
  package: string;
  version: string;
  scope: string;
  license: string;
  repository: string;
  count: string;
  pinned: string;
  archived: string;
  unknown: string;
  empty: string;
  notes: string;
  scopes: Record<SbomScope, string>;
  directOnly: string;
  matchedByName: string;
  omitted: (count: number) => string;
  skipped: (count: number) => string;
  masked: (count: number) => string;
}

const LABELS: Readonly<Record<AwesomeReadmeLanguage, SbomLabels>> = {
  "zh-TW": {
    title: "軟體物料清單",
    summary: "摘要",
    components: "元件",
    licenses: "授權",
    package: "套件",
    version: "版本",
    scope: "用途",
    license: "授權",
    repository: "儲存庫",
    count: "數量",
    pinned: "版本已固定",
    archived: "已封存",
    unknown: "未知",
    empty: "沒有可列出的依賴。",
    notes: "說明",
    scopes: { runtime: "執行", peer: "同儕", optional: "選用", development: "開發" },
    directOnly: "只包含依賴檔直接列出的套件，不含間接依賴。",
    matchedByName: "授權與儲存庫取自我的清單，多半以套件名稱比對，採用前請再確認。",
    omitted: (count) => `超過數量上限，另有 ${count} 個元件未列出。`,
    skipped: (count) => `略過 ${count} 筆沒有可用名稱的項目。`,
    masked: (count) => `已遮蔽 ${count} 處疑似憑證的內容。`,
  },
  "zh-CN": {
    title: "软件物料清单",
    summary: "摘要",
    components: "组件",
    licenses: "许可证",
    package: "包",
    version: "版本",
    scope: "用途",
    license: "许可证",
    repository: "仓库",
    count: "数量",
    pinned: "版本已固定",
    archived: "已归档",
    unknown: "未知",
    empty: "没有可列出的依赖。",
    notes: "说明",
    scopes: { runtime: "运行", peer: "同级", optional: "可选", development: "开发" },
    directOnly: "只包含依赖文件直接列出的包，不含间接依赖。",
    matchedByName: "许可证与仓库取自我的清单，多半按包名比对，采用前请再确认。",
    omitted: (count) => `超过数量上限，另有 ${count} 个组件未列出。`,
    skipped: (count) => `跳过 ${count} 条没有可用名称的条目。`,
    masked: (count) => `已遮蔽 ${count} 处疑似凭证的内容。`,
  },
  en: {
    title: "Software bill of materials",
    summary: "Summary",
    components: "Components",
    licenses: "Licenses",
    package: "Package",
    version: "Version",
    scope: "Scope",
    license: "License",
    repository: "Repository",
    count: "Count",
    pinned: "Exact versions",
    archived: "Archived",
    unknown: "Unknown",
    empty: "There are no dependencies to list.",
    notes: "Notes",
    scopes: { runtime: "Runtime", peer: "Peer", optional: "Optional", development: "Development" },
    directOnly: "Lists only what the manifest names directly, without transitive dependencies.",
    matchedByName:
      "Licenses and repositories come from your library, mostly matched by package name. Check them before you rely on them.",
    omitted: (count) =>
      `${count} more ${count === 1 ? "component is" : "components are"} left out because of the size limit.`,
    skipped: (count) => `${count} ${count === 1 ? "entry" : "entries"} without a usable name skipped.`,
    masked: (count) => `${count} suspected ${count === 1 ? "credential" : "credentials"} masked.`,
  },
  ja: {
    title: "ソフトウェア部品表",
    summary: "概要",
    components: "コンポーネント",
    licenses: "ライセンス",
    package: "パッケージ",
    version: "バージョン",
    scope: "用途",
    license: "ライセンス",
    repository: "リポジトリ",
    count: "件数",
    pinned: "固定バージョン",
    archived: "アーカイブ済み",
    unknown: "不明",
    empty: "一覧にできる依存関係はありません。",
    notes: "注記",
    scopes: { runtime: "実行時", peer: "ピア", optional: "任意", development: "開発" },
    directOnly: "マニフェストが直接挙げたパッケージだけを含み、間接的な依存関係は含みません。",
    matchedByName:
      "ライセンスとリポジトリはマイリストの情報で、多くはパッケージ名による照合です。利用前に確認してください。",
    omitted: (count) => `上限を超えたため、ほかに ${count} 件のコンポーネントを省略しました。`,
    skipped: (count) => `使える名前のない項目を ${count} 件スキップしました。`,
    masked: (count) => `認証情報と思われる箇所を ${count} 件伏せました。`,
  },
  ko: {
    title: "소프트웨어 자재 명세서",
    summary: "요약",
    components: "구성 요소",
    licenses: "라이선스",
    package: "패키지",
    version: "버전",
    scope: "용도",
    license: "라이선스",
    repository: "저장소",
    count: "개수",
    pinned: "고정 버전",
    archived: "보관됨",
    unknown: "알 수 없음",
    empty: "나열할 의존성이 없습니다.",
    notes: "참고",
    scopes: { runtime: "런타임", peer: "피어", optional: "선택", development: "개발" },
    directOnly: "매니페스트에 직접 적힌 패키지만 포함하며 간접 의존성은 포함하지 않습니다.",
    matchedByName:
      "라이선스와 저장소는 내 목록의 정보이며 대부분 패키지 이름으로 대조했습니다. 사용하기 전에 확인하세요.",
    omitted: (count) => `개수 제한 때문에 구성 요소 ${count}개를 생략했습니다.`,
    skipped: (count) => `사용할 수 있는 이름이 없는 항목 ${count}개를 건너뛰었습니다.`,
    masked: (count) => `자격 증명으로 보이는 내용 ${count}곳을 가렸습니다.`,
  },
};

/** The text of the Markdown inventory, in one language. Unknown tags become English. */
export function sbomLabels(locale?: string | null): SbomLabels {
  return LABELS[resolveAwesomeReadmeLanguage(locale)];
}

/** What a reader has to know about this inventory, most important first. */
export function sbomNotes(inventory: SbomInventory, locale?: string | null): string[] {
  const labels = sbomLabels(locale);
  const { omitted, skipped, masked } = inventory.summary;
  return [
    labels.directOnly,
    ...(inventory.components.some(({ matchedBy }) => matchedBy) ? [labels.matchedByName] : []),
    ...(omitted > 0 ? [labels.omitted(omitted)] : []),
    ...(skipped > 0 ? [labels.skipped(skipped)] : []),
    ...(masked > 0 ? [labels.masked(masked)] : []),
  ];
}

/* ------------------------------------------------------------------ *
 * Text
 * ------------------------------------------------------------------ */

const MAX_NAME_LENGTH = 300;
const MAX_CONSTRAINT_LENGTH = 200;
const MAX_LICENSE_LENGTH = 100;
const MAX_PROJECT_LENGTH = 120;

/** Code units rather than `localeCompare`, which depends on the machine. */
function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * A package name on one line. Only known token formats are masked: a long name is not a secret, and
 * a missing component would be worse than an odd one.
 */
function cleanName(value: unknown): string {
  if (typeof value !== "string") return "";
  const line = value.replace(/[\s\p{Cc}]+/gu, " ").replace(/\p{C}/gu, "").trim();
  return line.length > MAX_NAME_LENGTH ? "" : redactCredentialShapes(line);
}

const ABSOLUTE_PATH = /^((?:file|link|portal|patch):(?:\/\/)?)?(?:\/|~[\\/]|[a-z]:[\\/]|\\\\).*$/is;

/** A version, range or source that is safe to publish. */
function cleanSpec(value: unknown): { text: string; masked: boolean } {
  if (typeof value !== "string") return { text: "", masked: false };
  let masked = false;
  let text = value.trim();
  if (text.includes("://")) {
    // `git@` is the user name of every Git host; anything else may be a password.
    text = text.replace(/:\/\/([^\s/@]+)@/g, (_, user: string) => {
      if (user !== "git") masked = true;
      return "://";
    });
    // The query of a download address may be a signature.
    text = text.replace(/\?[^#\s]*/g, "");
  }
  // An absolute path tells the reader's user name and nothing about the package.
  text = text.replace(ABSOLUTE_PATH, (_, scheme?: string) => `${scheme ?? "file:"}[local-path]`);
  // A commit looks like an opaque key, but pins the source.
  const commit = /[#@][0-9a-f]{40}$/.exec(text)?.[0] ?? "";
  const line = publicLine(text.slice(0, text.length - commit.length));
  // The matcher writes its own placeholder.
  if (line.includes(SECRET_PLACEHOLDER) || line.includes("[redacted]")) masked = true;
  return { text: shortenPublicLine(line, MAX_CONSTRAINT_LENGTH) + commit, masked };
}

/** Accepts nothing that could need escaping, so the result is safe in every format. */
function safeHttpsUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 500) return null;
  const url = value.trim();
  if (!/^https:\/\/(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[\w.~-]+)*\/?$/i.test(url)) return null;
  if (/\/\.{1,2}(?:\/|$)/.test(url)) return null;
  return redactCredentialShapes(url) === url ? url : null;
}

/* ------------------------------------------------------------------ *
 * Licenses
 * ------------------------------------------------------------------ */

/** The ids GitHub detects and other common ones. CycloneDX rejects an `id` that is not on the SPDX list. */
const SPDX_IDS = new Map(
  (
    "0BSD AFL-2.1 AFL-3.0 AGPL-3.0 AGPL-3.0-only AGPL-3.0-or-later Apache-1.1 Apache-2.0 APSL-2.0 " +
    "Artistic-1.0-Perl Artistic-2.0 Beerware BlueOak-1.0.0 BSD-2-Clause BSD-2-Clause-Patent BSD-3-Clause " +
    "BSD-3-Clause-Clear BSD-4-Clause BSL-1.0 BUSL-1.1 CC-BY-3.0 CC-BY-4.0 CC-BY-SA-3.0 CC-BY-SA-4.0 CC0-1.0 " +
    "CDDL-1.0 CECILL-2.1 CERN-OHL-P-2.0 CERN-OHL-S-2.0 CERN-OHL-W-2.0 CPL-1.0 curl ECL-2.0 Elastic-2.0 EPL-1.0 " +
    "EPL-2.0 EUPL-1.1 EUPL-1.2 GFDL-1.3 GPL-2.0 GPL-2.0-only GPL-2.0-or-later GPL-3.0 GPL-3.0-only " +
    "GPL-3.0-or-later HPND IPL-1.0 ISC LGPL-2.0 LGPL-2.1 LGPL-2.1-only LGPL-2.1-or-later LGPL-3.0 LGPL-3.0-only " +
    "LGPL-3.0-or-later LPPL-1.3c MIT MIT-0 MPL-1.1 MPL-2.0 MS-PL MS-RL MulanPSL-2.0 NCSA ODbL-1.0 OFL-1.1 " +
    "OpenSSL OSL-3.0 PHP-3.01 PolyForm-Noncommercial-1.0.0 PolyForm-Small-Business-1.0.0 PostgreSQL PSF-2.0 " +
    "Python-2.0 Ruby SISSL SSPL-1.0 Unlicense UPL-1.0 Vim W3C WTFPL X11 Zlib ZPL-2.1"
  )
    .split(" ")
    .map((id) => [id.toLowerCase(), id] as const),
);

function toLicense(value: unknown): SbomLicense | null {
  const text = shortenPublicLine(publicLine(normalizeSpdxId(value)), MAX_LICENSE_LENGTH);
  if (!text || /^(?:other|unknown)$/i.test(text) || text.includes(SECRET_PLACEHOLDER)) return null;
  const parts = text.split(/\s+(AND|OR)\s+/i);
  const ids = parts.map((part, index) =>
    index % 2 === 1 ? part.toUpperCase() : SPDX_IDS.get(part.toLowerCase()),
  );
  if (ids.includes(undefined)) return { kind: "name", value: text };
  return { kind: ids.length === 1 ? "id" : "expression", value: ids.join(" ") };
}

/* ------------------------------------------------------------------ *
 * Packages
 * ------------------------------------------------------------------ */

const ECOSYSTEMS: readonly ManifestEcosystem[] = ["npm", "cargo", "python", "go", "unknown"];

const SCOPE_OF: Readonly<Record<ManifestSection, SbomScope>> = {
  dependencies: "runtime",
  peerDependencies: "peer",
  optionalDependencies: "optional",
  devDependencies: "development",
};

const SEMVER = String.raw`\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?`;

/** How each ecosystem writes one exact version. A bare number is a range for Cargo. */
const EXACT_VERSION: Readonly<Record<ManifestEcosystem, RegExp | null>> = {
  npm: new RegExp(`^[=v\\s]*(${SEMVER})$`),
  cargo: new RegExp(`^=\\s*(${SEMVER})$`),
  python: /^(?:={2,3}\s*)?(\d[\w.!+-]*)$/,
  go: /^(v\d+\.\d+\.\d+[\w.+-]*)$/,
  unknown: null,
};

const PACKAGE_NAME: Readonly<Record<ManifestEcosystem, RegExp | null>> = {
  npm: /^(?:@[\w.~-]+\/)?[\w.~-]+$/,
  cargo: /^[\w-]+$/,
  python: /^[a-z0-9](?:[\w.-]*[a-z0-9])?$/i,
  go: /^[\w.~+-]+(?:\/[\w.~+-]+)*$/,
  unknown: null,
};

const PURL_TYPE = { npm: "npm", cargo: "cargo", python: "pypi", go: "golang" } as const;

/** `github:o/r#ref`, the Git and web addresses of GitHub, and `.git@ref` as pip writes it. */
const GITHUB_SOURCE =
  /^(?:github:|(?:git\+)?(?:https?|ssh|git):\/\/(?:[^\s/@]*@)?github\.com[/:]|git@github\.com:)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?(?:[#@](.*))?$/i;
/** npm reads a bare `owner/repo` as GitHub. */
const GITHUB_SHORTHAND = /^([\w-][\w.-]*)\/([\w.-]+?)(?:#(.*))?$/;
/** A path, another package of the same workspace, or another server. */
const OTHER_SOURCE = /^(?:(?:\.{0,2}|~)[\\/]|(?:file|link|portal|patch|workspace|git|ssh|https?)[:@+])|:\/\//i;

const encodePurl = (part: string) =>
  encodeURIComponent(part).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

function toPurl(type: string, path: string, version: string | null): string {
  return `pkg:${type}/${path.split("/").map(encodePurl).join("/")}${version ? `@${encodePurl(version)}` : ""}`;
}

function packagePurl(ecosystem: ManifestEcosystem, name: string, version: string | null): string | null {
  if (ecosystem === "unknown" || !PACKAGE_NAME[ecosystem]!.test(name)) return null;
  // The package URL rules fold the case of all of these but Cargo.
  let path = ecosystem === "cargo" ? name : name.toLowerCase();
  if (ecosystem === "python") path = path.replace(/_/g, "-");
  return toPurl(PURL_TYPE[ecosystem], path, version);
}

interface PackageSource {
  name: string;
  alias: string | null;
  version: string | null;
  purl: string | null;
  constraint: string | null;
  /** `owner/name` when the manifest points at GitHub. */
  github: string | null;
  /** True when a package registry decides what the name means. */
  registry: boolean;
}

/** Reads where a dependency comes from; `spec` is already clean. */
function readSource(ecosystem: ManifestEcosystem, listed: string, spec: string): PackageSource {
  let name = listed;
  let alias: string | null = null;
  let wanted = spec;
  if (ecosystem === "npm") {
    const renamed = /^npm:(@?[^@\s]+)(?:@(.*))?$/.exec(spec);
    if (renamed && renamed[1] !== listed) {
      [name, alias, wanted] = [renamed[1], listed, renamed[2] ?? ""];
    }
  }

  const repo =
    GITHUB_SOURCE.exec(wanted) ?? (ecosystem === "npm" && !alias ? GITHUB_SHORTHAND.exec(wanted) : null);
  if (repo && !/^\.+$/.test(repo[1]) && !/^\.+$/.test(repo[2])) {
    const github = `${repo[1]}/${repo[2]}`;
    // A commit or a numbered tag. Anything else may be a branch, which moves.
    const ref = /^(?:[0-9a-f]{7,40}|v?\d[\w.-]*)$/.exec(repo[3] ?? "")?.[0] ?? null;
    return {
      name,
      alias,
      version: ref,
      purl: toPurl("github", github.toLowerCase(), ref),
      constraint: wanted,
      github,
      registry: false,
    };
  }

  const registry = !OTHER_SOURCE.test(wanted);
  const version = (registry && EXACT_VERSION[ecosystem]?.exec(wanted)?.[1]) || null;
  return {
    name,
    alias,
    version,
    purl: registry ? packagePurl(ecosystem, name, version) : null,
    constraint: version ? null : wanted || null,
    github: null,
    registry,
  };
}

/** Two spellings of one package share a key. */
function packageKey(ecosystem: ManifestEcosystem, { name, alias, version }: PackageSource): string {
  let key = name;
  if (ecosystem !== "go") key = key.toLowerCase();
  if (ecosystem === "python") key = key.replace(/[-_.]+/g, "-");
  if (ecosystem === "cargo") key = key.replace(/_/g, "-");
  // An alias exists to use two versions of a package side by side.
  return JSON.stringify([ecosystem, key, alias && version]);
}

type Draft = Omit<SbomComponent, "ref" | "spdxId">;

/** Library data that fits the source: a local package does not become a project of the same name. */
function usableLibrary(
  library: SbomLibraryMatch | null | undefined,
  source: PackageSource,
): Pick<Draft, "license" | "repositoryUrl" | "archived" | "matchedBy"> {
  const none = { license: null, repositoryUrl: null, archived: false, matchedBy: null };
  if (!library || typeof library !== "object" || typeof library.fullName !== "string") return none;
  let matchedBy = library.matchedBy === "repository" ? ("repository" as const) : ("name" as const);
  if (source.github) {
    if (source.github.toLowerCase() !== library.fullName.trim().toLowerCase()) return none;
    matchedBy = "repository";
  } else if (matchedBy === "name" && (!source.registry || source.alias)) return none;
  return {
    license: toLicense(library.license),
    repositoryUrl: safeHttpsUrl(library.repositoryUrl),
    archived: library.archived === true,
    matchedBy,
  };
}

/* ------------------------------------------------------------------ *
 * Inventory
 * ------------------------------------------------------------------ */

/** 128 bits of the text as a UUID of version 8, which is meant for custom schemes. Not cryptographic. */
function stableUuid(text: string): string {
  const lanes = [0x9e3779b9, 0x243f6a88, 0xb7e15162, 0x6a09e667];
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    for (let lane = 0; lane < 4; lane++) {
      lanes[lane] = Math.imul(lanes[lane] ^ (code + lane), 0x01000193 + (lane << 9));
      lanes[lane] ^= lanes[lane] >>> 15;
    }
  }
  const hex = lanes
    .map((_, lane) => {
      // Every lane depends on its neighbor, so that short texts differ everywhere.
      const mixed = Math.imul(lanes[lane] ^ Math.imul(lanes[(lane + 1) % 4], 0x85ebca6b), 0xc2b2ae35);
      return ((mixed ^ (mixed >>> 16)) >>> 0).toString(16).padStart(8, "0");
    })
    .join("");
  const variant = ((parseInt(hex[16], 16) & 3) | 8).toString(16);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `8${hex.slice(13, 16)}`,
    `${variant}${hex.slice(17, 20)}`,
    hex.slice(20),
  ].join("-");
}

/** Hands out each name once; a repeated one gets a number. */
function createUniqueNames(taken: string): (name: string) => string {
  const used = new Set([taken]);
  return (name) => {
    let unique = name;
    for (let n = 2; used.has(unique); n++) unique = `${name}-${n}`;
    used.add(unique);
    return unique;
  };
}

const PROJECT_REF = "project";
const PROJECT_SPDX_ID = "SPDXRef-Project";

const scopeRank = (scope: SbomScope) => SBOM_SCOPES.indexOf(scope);

/** Cleans, merges and sorts the dependencies. Never throws; unusable entries are counted. */
export function buildSbomInventory(
  dependencies: readonly SbomDependencyInput[] | null | undefined,
  options: SbomOptions = {},
): SbomInventory {
  const merged = new Map<string, Draft>();
  let skipped = 0;
  let masked = 0;
  for (const item of Array.isArray(dependencies) ? (dependencies as readonly SbomDependencyInput[]) : []) {
    const name = cleanName(item?.name);
    if (!name) {
      skipped++;
      continue;
    }
    if (name.includes(SECRET_PLACEHOLDER)) masked++;
    const spec = cleanSpec(item.versionSpec);
    if (spec.masked) masked++;
    const ecosystem = ECOSYSTEMS.find((known) => known === item.ecosystem) ?? "unknown";
    const source = readSource(ecosystem, name, spec.text);
    const draft: Draft = {
      name: source.name,
      ecosystem,
      scope: (item.section && SCOPE_OF[item.section]) || "runtime",
      version: source.version,
      constraint: source.constraint,
      purl: source.purl,
      alias: source.alias,
      ...usableLibrary(item.library, source),
    };
    const key = packageKey(ecosystem, source);
    const known = merged.get(key);
    if (!known) {
      merged.set(key, draft);
      continue;
    }
    // The same package in two sections: the one that matters most at runtime decides.
    const [first, second] = scopeRank(draft.scope) < scopeRank(known.scope) ? [draft, known] : [known, draft];
    const { license, repositoryUrl, archived, matchedBy } = first.matchedBy ? first : second;
    merged.set(key, { ...first, license, repositoryUrl, archived, matchedBy });
  }

  const limit = Number.isFinite(options.maxComponents)
    ? Math.min(SBOM_MAX_COMPONENTS, Math.max(0, Math.floor(options.maxComponents!)))
    : SBOM_MAX_COMPONENTS;
  const uniqueRef = createUniqueNames(PROJECT_REF);
  const uniqueSpdxId = createUniqueNames(PROJECT_SPDX_ID);
  const components = [...merged.values()]
    .sort(
      (a, b) =>
        scopeRank(a.scope) - scopeRank(b.scope) ||
        compare(a.name.toLowerCase(), b.name.toLowerCase()) ||
        compare(a.name, b.name) ||
        compare(a.ecosystem, b.ecosystem) ||
        compare(a.version ?? "", b.version ?? ""),
    )
    .slice(0, limit)
    .map((draft): SbomComponent => ({
      ref: uniqueRef(draft.purl ?? `${draft.ecosystem}:${draft.name}`),
      spdxId: uniqueSpdxId(
        `SPDXRef-${`${draft.ecosystem}-${draft.name}`.replace(/[^A-Za-z0-9.]+/g, "-").replace(/-+$/, "")}`,
      ),
      ...draft,
    }));

  const scopes: Record<SbomScope, number> = { runtime: 0, peer: 0, optional: 0, development: 0 };
  const licenses = new Map<string, number>();
  for (const { scope, license } of components) {
    scopes[scope]++;
    if (license) licenses.set(license.value, (licenses.get(license.value) ?? 0) + 1);
  }

  const project = publicLine(options.projectName);
  if (project.includes(SECRET_PLACEHOLDER)) masked++;
  const projectName = shortenPublicLine(project, MAX_PROJECT_LENGTH) || "project";
  const projectVersion = publicLine(options.projectVersion);
  const inventory: Omit<SbomInventory, "uuid"> = {
    projectName,
    projectVersion: /^[\w.+-]{1,64}$/.test(projectVersion) ? projectVersion : null,
    components,
    summary: {
      total: components.length,
      scopes,
      pinned: components.filter(({ version }) => version).length,
      licenses: [...licenses]
        .map(([license, count]) => ({ license, count }))
        .sort((a, b) => b.count - a.count || compare(a.license, b.license)),
      unknownLicense: components.filter(({ license }) => !license).length,
      archived: components.filter(({ archived }) => archived).length,
      omitted: merged.size - components.length,
      skipped,
      masked,
    },
  };
  return { ...inventory, uuid: stableUuid(JSON.stringify(inventory)) };
}

/* ------------------------------------------------------------------ *
 * CycloneDX 1.5
 * ------------------------------------------------------------------ */

const CYCLONEDX_SCOPE: Readonly<Record<SbomScope, "required" | "optional" | "excluded">> = {
  runtime: "required",
  peer: "required",
  optional: "optional",
  // The specification's word for test and other purposes that never run in production.
  development: "excluded",
};

function cycloneDxLicenses({ kind, value }: SbomLicense) {
  return [kind === "expression" ? { expression: value } : { license: { [kind]: value } }];
}

/** The inventory as a CycloneDX 1.5 document. */
export function formatSbomCycloneDx(inventory: SbomInventory): string {
  const { projectName, projectVersion, components, summary, uuid } = inventory;
  const document = {
    $schema: "http://cyclonedx.org/schema/bom-1.5.schema.json",
    bomFormat: "CycloneDX",
    specVersion: "1.5",
    serialNumber: `urn:uuid:${uuid}`,
    version: 1,
    metadata: {
      // A manifest describes the project before it is built.
      lifecycles: [{ phase: "pre-build" }],
      tools: { components: [{ type: "application", name: "Asterism" }] },
      component: {
        type: "application",
        "bom-ref": PROJECT_REF,
        name: projectName,
        ...(projectVersion && { version: projectVersion }),
      },
      ...(summary.omitted > 0 && {
        properties: [{ name: "asterism:omitted-components", value: String(summary.omitted) }],
      }),
    },
    components: components.map((component) => {
      const { constraint, alias, matchedBy, archived, license, repositoryUrl, version, purl } = component;
      const properties = [
        { name: "asterism:scope", value: component.scope },
        ...(constraint ? [{ name: "asterism:version-constraint", value: constraint }] : []),
        ...(alias ? [{ name: "asterism:alias", value: alias }] : []),
        ...(matchedBy ? [{ name: "asterism:library-match", value: matchedBy }] : []),
        ...(archived ? [{ name: "asterism:repository-archived", value: "true" }] : []),
      ];
      return {
        type: "library",
        "bom-ref": component.ref,
        name: component.name,
        ...(version && { version }),
        scope: CYCLONEDX_SCOPE[component.scope],
        ...(license && { licenses: cycloneDxLicenses(license) }),
        ...(purl && { purl }),
        ...(repositoryUrl && { externalReferences: [{ type: "vcs", url: repositoryUrl }] }),
        properties,
      };
    }),
    // A component without an entry of its own has unknown dependencies, which is the case for all of them.
    dependencies: [{ ref: PROJECT_REF, dependsOn: components.map(({ ref }) => ref) }],
    compositions: [{ aggregate: "incomplete", dependencies: [PROJECT_REF] }],
  };
  return `${JSON.stringify(document, null, 2)}\n`;
}

/* ------------------------------------------------------------------ *
 * SPDX 2.3
 * ------------------------------------------------------------------ */

/** SPDX requires a date. This one is the convention of reproducible builds for "not recorded". */
const SPDX_CREATED = "1970-01-01T00:00:00Z";

const spdxText = (text: string) => `<text>${text.replace(/<(?=\/?text>)/gi, "&lt;")}</text>`;

function spdxRelationship({ scope, spdxId }: SbomComponent): string {
  switch (scope) {
    case "runtime":
      return `${PROJECT_SPDX_ID} DEPENDS_ON ${spdxId}`;
    case "peer":
      return `${spdxId} PROVIDED_DEPENDENCY_OF ${PROJECT_SPDX_ID}`;
    case "optional":
      return `${spdxId} OPTIONAL_DEPENDENCY_OF ${PROJECT_SPDX_ID}`;
    default:
      return `${spdxId} DEV_DEPENDENCY_OF ${PROJECT_SPDX_ID}`;
  }
}

function spdxPackage(component: SbomComponent): string[] {
  const { version, constraint, alias, license, repositoryUrl, purl, matchedBy, archived } = component;
  const comments = [
    constraint && `Requested as ${constraint}.`,
    alias && `Used under the name ${alias}.`,
    matchedBy && `License and repository from a library match by ${matchedBy}.`,
    license?.kind === "name" && `The library reports the license ${license.value}.`,
    archived && "The repository is archived.",
  ].filter(Boolean);
  return [
    `PackageName: ${component.name}`,
    `SPDXID: ${component.spdxId}`,
    ...(version ? [`PackageVersion: ${version}`] : []),
    "PackageDownloadLocation: NOASSERTION",
    "FilesAnalyzed: false",
    ...(repositoryUrl ? [`PackageHomePage: ${repositoryUrl}`] : []),
    "PackageLicenseConcluded: NOASSERTION",
    `PackageLicenseDeclared: ${license && license.kind !== "name" ? license.value : "NOASSERTION"}`,
    "PackageCopyrightText: NOASSERTION",
    ...(purl ? [`ExternalRef: PACKAGE-MANAGER purl ${purl}`] : []),
    ...(comments.length > 0 ? [`PackageComment: ${spdxText(comments.join(" "))}`] : []),
    "",
  ];
}

/** File names and the SPDX namespace only take plain letters. */
function slug(text: string): string {
  const plain = text.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  return plain.slice(0, 60).replace(/^-+|-+$/g, "") || "project";
}

/** The inventory as an SPDX 2.3 tag-value document. */
export function formatSbomSpdx(inventory: SbomInventory): string {
  const { projectName, projectVersion, components, summary, uuid } = inventory;
  const comment = [
    "The creation date is not recorded; the fixed date keeps the document reproducible.",
    "Lists the direct dependencies of one manifest.",
    ...(summary.omitted > 0 ? [`Components left out because of the size limit: ${summary.omitted}.`] : []),
  ].join(" ");
  return [
    "SPDXVersion: SPDX-2.3",
    "DataLicense: CC0-1.0",
    "SPDXID: SPDXRef-DOCUMENT",
    `DocumentName: ${projectName}`,
    `DocumentNamespace: https://spdx.org/spdxdocs/${slug(projectName)}-${uuid}`,
    "Creator: Tool: Asterism",
    `Created: ${SPDX_CREATED}`,
    `CreatorComment: ${spdxText(comment)}`,
    "",
    `PackageName: ${projectName}`,
    `SPDXID: ${PROJECT_SPDX_ID}`,
    ...(projectVersion ? [`PackageVersion: ${projectVersion}`] : []),
    "PackageDownloadLocation: NOASSERTION",
    "FilesAnalyzed: false",
    "PackageLicenseConcluded: NOASSERTION",
    "PackageLicenseDeclared: NOASSERTION",
    "PackageCopyrightText: NOASSERTION",
    "PrimaryPackagePurpose: APPLICATION",
    "",
    ...components.flatMap(spdxPackage),
    `Relationship: SPDXRef-DOCUMENT DESCRIBES ${PROJECT_SPDX_ID}`,
    ...components.map((component) => `Relationship: ${spdxRelationship(component)}`),
    "",
  ].join("\n");
}

/* ------------------------------------------------------------------ *
 * Markdown
 * ------------------------------------------------------------------ */

/** A code span in a table cell. It also keeps `@scope` from mentioning a GitHub user. */
const code = (text: string) => `\`${text.replace(/`/g, "'").replace(/\|/g, "\\|")}\``;

function markdownTable(head: readonly string[], rows: ReadonlyArray<readonly string[]>): string[] {
  const line = (cells: readonly string[]) => `| ${cells.join(" | ")} |`;
  return [line(head), line(head.map(() => "---")), ...rows.map(line), ""];
}

/** The inventory as a Markdown document with headings in the reader's language. */
export function formatSbomMarkdown(inventory: SbomInventory, locale?: string | null): string {
  const labels = sbomLabels(locale);
  const { projectName, projectVersion, components, summary } = inventory;
  const repository = ({ repositoryUrl, archived }: SbomComponent) => {
    const link = repositoryUrl
      ? `[${escapeAwesomeInline(repositoryUrl.replace(/^https:\/\/(?:github\.com\/)?|\/$/g, ""))}](${repositoryUrl})`
      : "—";
    return archived ? `${link} (${labels.archived})` : link;
  };
  const name = ({ name, alias }: SbomComponent) => (alias ? `${code(alias)} → ${code(name)}` : code(name));
  const version = (component: SbomComponent) => component.version ?? component.constraint;

  return [
    `# ${labels.title} — ${code(projectVersion ? `${projectName} ${projectVersion}` : projectName)}`,
    "",
    `## ${labels.summary}`,
    "",
    ...markdownTable(
      [labels.summary, labels.count],
      [
        [labels.components, String(summary.total)],
        ...SBOM_SCOPES.filter((scope) => summary.scopes[scope] > 0).map((scope) => [
          labels.scopes[scope],
          String(summary.scopes[scope]),
        ]),
        [labels.pinned, String(summary.pinned)],
        [labels.archived, String(summary.archived)],
      ],
    ),
    ...(components.length === 0
      ? [labels.empty, ""]
      : [
          `## ${labels.licenses}`,
          "",
          ...markdownTable(
            [labels.license, labels.count],
            [
              ...summary.licenses.map(({ license, count }) => [escapeAwesomeInline(license), String(count)]),
              ...(summary.unknownLicense > 0 ? [[labels.unknown, String(summary.unknownLicense)]] : []),
            ],
          ),
          `## ${labels.components}`,
          "",
          ...markdownTable(
            [labels.package, labels.version, labels.scope, labels.license, labels.repository],
            components.map((component) => [
              name(component),
              version(component) ? code(version(component)!) : "—",
              labels.scopes[component.scope],
              component.license ? escapeAwesomeInline(component.license.value) : labels.unknown,
              repository(component),
            ]),
          ),
        ]),
    `## ${labels.notes}`,
    "",
    ...sbomNotes(inventory, locale).map((note) => `- ${note}`),
    "",
  ].join("\n");
}

/* ------------------------------------------------------------------ *
 * Documents
 * ------------------------------------------------------------------ */

/** The inventory in one format. The language only matters to Markdown. */
export function formatSbom(inventory: SbomInventory, format: SbomFormat, locale?: string | null): string {
  switch (format) {
    case "cyclonedx":
      return formatSbomCycloneDx(inventory);
    case "spdx":
      return formatSbomSpdx(inventory);
    default:
      return formatSbomMarkdown(inventory, locale);
  }
}

/** A name every file system takes, with the ending the tools of each format look for. */
export function sbomFilename(inventory: SbomInventory, format: SbomFormat): string {
  const ending = { cyclonedx: "cdx.json", spdx: "spdx", markdown: "md" }[format];
  return `sbom-${slug(inventory.projectName)}.${ending}`;
}

/* ------------------------------------------------------------------ *
 * Manifest and library
 * ------------------------------------------------------------------ */

/** The project's own name and version, where its manifest states them as plain text. */
export function readManifestProject(
  content: string,
  ecosystem: ManifestEcosystem,
): { name: string | null; version: string | null } {
  const project: { name: string | null; version: string | null } = { name: null, version: null };
  if (typeof content !== "string") return project;
  if (ecosystem === "npm") {
    try {
      const data = JSON.parse(content) as Record<string, unknown> | null;
      if (typeof data?.name === "string") project.name = data.name;
      if (typeof data?.version === "string") project.version = data.version;
    } catch {
      // The matcher already told the reader.
    }
    return project;
  }
  if (ecosystem === "go") {
    project.name = /^[ \t]*module[ \t]+"?([^\s"]+)/m.exec(content)?.[1] ?? null;
    return project;
  }
  let table = "";
  for (const line of content.split(/\r?\n/)) {
    const header = /^\s*\[+([^[\]]+)\]/.exec(line);
    if (header) {
      table = header[1].trim();
      continue;
    }
    if (table !== (ecosystem === "cargo" ? "package" : "project") && table !== "tool.poetry") continue;
    const [, key, , value] = /^\s*(name|version)\s*=\s*(["'])(.*?)\2/.exec(line) ?? [];
    if (key === "name" || key === "version") project[key] ??= value;
  }
  return project;
}

/** The library data a bill of materials uses. */
export interface SbomLibraryRepo {
  fullName: string;
  license?: string | null;
  archived?: boolean;
}

/**
 * Joins a matcher report with the library.
 *
 * The matcher also suggests a project that only shares the last part of a scoped name, such as
 * `vuejs/core` for `@babel/core`. That helps a reader, but would put a wrong license into the
 * document, so it only counts when the scope is the owner.
 */
export function sbomDependenciesFromReport(
  report: {
    matchedInLibrary: ReadonlyArray<Pick<StackMatchItem, "dependency" | "repoFullName" | "matchConfidence">>;
    untrackedDependencies: readonly ParsedDependencyItem[];
  },
  library: readonly SbomLibraryRepo[],
): SbomDependencyInput[] {
  const byName = new Map(library.map((repo) => [repo.fullName.toLowerCase(), repo]));
  return [
    ...report.matchedInLibrary.map(({ dependency, repoFullName, matchConfidence }): SbomDependencyInput => {
      const repo = byName.get(repoFullName.toLowerCase());
      const scope = /^@([^/]+)\//.exec(dependency.name)?.[1];
      const sameOwner = !scope || scope.toLowerCase() === repoFullName.split("/")[0].toLowerCase();
      if (!repo || !sameOwner) return dependency;
      return {
        ...dependency,
        library: {
          fullName: repo.fullName,
          license: repo.license,
          archived: repo.archived,
          repositoryUrl: `https://github.com/${repo.fullName}`,
          matchedBy: matchConfidence === "exact_github" ? "repository" : "name",
        },
      };
    }),
    ...report.untrackedDependencies,
  ];
}
