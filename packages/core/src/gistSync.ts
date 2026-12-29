/**
 * Zero-secret Private Gist backup + lossless merge sync engine.
 *
 * Guarantees:
 * - Only user-curated assets are serialized (explicit field whitelist).
 * - No API key, PAT, token, env var name or local path ever reaches the wire.
 * - Every gist write is forced to `public: false`.
 * - Two devices merge without losing notes or tags.
 *
 * The module is pure TypeScript: no DOM, no globals beyond JSON/Date.
 */

import { normalizeCurationRules, type CurationRule } from "./curationRules.ts";
import type { HttpResponse } from "./ports.ts";
// Types only: the pack itself loads with its dialog, not at startup.
import type { PreferenceKey, PreferenceSnapshot, PreferenceValue } from "./preferencesPack.ts";
import type { SmartCollection, SmartCollectionCondition } from "./smartCollectionRules.ts";
import { normalizeStarHistory, type StarHistoryPoint } from "./starHistory.ts";
import { HIDDEN_CHARACTERS, mayContainToken, needsFolding, STYLED_CHARACTERS } from "./textScan.ts";

/** Schema version of the sync payload written into the gist. */
export const GIST_SYNC_SCHEMA_VERSION = 1;

/** The one and only file name used inside the private gist. */
export const GIST_SYNC_FILENAME = "asterism-sync-v1.json";

/** Shape of a gist id; the local bridge and the desktop shell refuse any other. */
export const GIST_ID_RE = /^[A-Za-z0-9]{6,64}$/;

/** Maximum accepted size of a remote payload (4 MB of UTF-8). Larger ones are not uploaded either. */
export const GIST_SYNC_MAX_REMOTE_BYTES = 4 * 1024 * 1024;

/** Newest tombstones kept in each of the lists of undone decisions, removed tags and members. */
export const GIST_SYNC_MAX_TOMBSTONES = 2000;

/** Longest gist API response that is parsed: the payload again as an escaped JSON string, plus metadata. */
const MAX_RESPONSE_CHARS = 4 * GIST_SYNC_MAX_REMOTE_BYTES;

/** GitHub serves files over 1 MB only from here. */
const GIST_RAW_HOST = "gist.githubusercontent.com";

/** The only address that ever receives the token or the sync data. Not configurable on purpose. */
export const GIST_SYNC_API_URL = "https://api.github.com/gists";

/**
 * Most rows of the reading queue, and most smart collections, kept in a gist. More than one device
 * holds: the rows that find no room on a device stay in the gist instead of being lost.
 */
export const GIST_SYNC_MAX_COMPANION_ROWS = 200;

/** Longest research goal of a queued project, as in the reading queue itself. */
const MAX_GOAL_NOTE_LENGTH = 200;

/* ------------------------------------------------------------------ *
 * Payload shape (schema v1)
 * ------------------------------------------------------------------ */

export interface GistSyncTastemaker {
  login: string;
  weight: number;
  note: string;
  /** ISO timestamp; used for last-write-wins. */
  addedAt: string;
}

export interface GistSyncTastemakerTombstone {
  login: string;
  /** ISO timestamp of the removal; newer than `addedAt` wins. */
  removedAt: string;
}

export type GistSyncDecisionStatus = "keep" | "skip";

export interface GistSyncDecision {
  repo: string;
  status: GistSyncDecisionStatus;
  decidedAt: string;
  note: string;
  tags: string[];
  reasonCode: string;
}

export interface GistSyncAnnotation {
  repo: string;
  note: string;
  tags: string[];
}

export interface GistSyncPreference {
  id: string;
  label: string;
  kind: "prefer" | "avoid";
  keywords: string[];
  enabled: boolean;
  origin: string;
}

export interface GistSyncTasteMemory {
  summary: string;
  preferences: GistSyncPreference[];
  updatedAt: string;
}

export interface GistSyncCollection {
  id: string;
  name: string;
  repos: string[];
  updatedAt: string;
}

export interface GistSyncUsageStatus {
  repo: string;
  status: string;
  updatedAt: string;
}

export interface GistSyncSmartList {
  id: string;
  name: string;
  query: string;
  updatedAt: string;
}

export interface GistSyncSavedView {
  id: string;
  name: string;
  query: string;
  icon?: string;
  pinned?: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Rows instead of a map, so that a repository name is never used as an object key. */
export interface GistSyncStarHistory {
  /** Lowercased `owner/name`. */
  repo: string;
  points: StarHistoryPoint[];
}

/** Removal of a collection or saved view; wins unless the row changed later. */
export interface GistSyncTombstone {
  id: string;
  removedAt: string;
}

/*
 * Removals inside a row. They are rows as well, not a map: the upload guard reads object keys, so
 * a repository called `secret-scanner` would block every upload. Names are lowercased.
 */

/** An undone decision. */
export interface GistSyncDecisionTombstone {
  repo: string;
  removedAt: string;
}

/** A tag taken off a decision. */
export interface GistSyncTagTombstone {
  repo: string;
  tag: string;
  removedAt: string;
}

/** A repository taken out of a collection. */
export interface GistSyncCollectionMemberTombstone {
  collectionId: string;
  repo: string;
  removedAt: string;
}

export type GistSyncReadingStatus = "queued" | "reading" | "done";

/** A project of the reading queue, with how far the reader got. */
export interface GistSyncReadingItem {
  repo: string;
  status: GistSyncReadingStatus;
  goalNote: string;
  addedAt: string;
  updatedAt: string;
}

/**
 * What the app keeps beside its main state, one browser entry each. Absent when the writing device
 * does not know or did not read the section.
 */
export interface GistSyncCompanions {
  /** In the reader's order. */
  readingQueue?: GistSyncReadingItem[];
  /** Names and rules only; which repositories match is worked out on each device. */
  smartCollections?: SmartCollection[];
  preferences?: PreferenceSnapshot;
}

export interface GistSyncPayload extends GistSyncCompanions {
  schemaVersion: number;
  updatedAt: string;
  device: string;
  tastemakers: GistSyncTastemaker[];
  /** Tombstones make removals lossless across devices. */
  removedTastemakers: GistSyncTastemakerTombstone[];
  excludedTastemakers: string[];
  decisions: GistSyncDecision[];
  decisionAnnotations: GistSyncAnnotation[];
  tasteMemory: GistSyncTasteMemory;
  collections: GistSyncCollection[];
  usageStatus: GistSyncUsageStatus[];
  smartLists: GistSyncSmartList[];
  // Added within schema v1: absent when the writing device does not know the field, which is
  // not the same as an empty list.
  savedViews?: GistSyncSavedView[];
  starHistory?: GistSyncStarHistory[];
  removedCollections?: GistSyncTombstone[];
  removedSavedViews?: GistSyncTombstone[];
  decisionRemovedAt?: GistSyncDecisionTombstone[];
  tagRemovedAt?: GistSyncTagTombstone[];
  collectionMemberRemovedAt?: GistSyncCollectionMemberTombstone[];
  /** In evaluation order, which decides what `stopOnMatch` skips. */
  curationRules?: CurationRule[];
}

/* ------------------------------------------------------------------ *
 * Source state (structurally compatible with AsterismState)
 * ------------------------------------------------------------------ */

export interface GistSyncSourceTastemaker {
  login: string;
  weight?: number;
  note?: string;
  addedAt?: string;
}

export interface GistSyncSourceDecision {
  repo?: string;
  decision?: string;
  status?: string;
  decidedAt?: string;
  note?: string;
  tags?: string[];
  reasonCode?: string;
}

export interface GistSyncSourceAnnotation {
  note?: string;
  tags?: string[];
}

/**
 * The subset of the app state that may be synced. Extra fields (llm config,
 * caches, ...) are ignored on purpose: the builder never walks unknown keys.
 */
export interface GistSyncSource {
  config?: {
    tastemakers?: GistSyncSourceTastemaker[];
    excludedTastemakers?: string[];
  };
  decisions?: Record<string, GistSyncSourceDecision>;
  decisionAnnotations?: Record<string, GistSyncSourceAnnotation>;
  tasteMemory?: {
    summary?: string;
    preferences?: Array<{
      id?: string;
      label?: string;
      kind?: string;
      keywords?: string[];
      enabled?: boolean;
      origin?: string;
    }>;
    updatedAt?: string;
  };
  collections?: unknown[];
  /** Used when `collections` is absent; same rows as in the app state. */
  starCollections?: unknown[];
  usageStatus?: unknown[];
  smartLists?: unknown[];
  savedViews?: unknown[];
  /** `owner/name` -> observations, as in the app state. */
  starHistory?: Record<string, unknown>;
  removedTastemakers?: unknown[];
  removedCollections?: unknown[];
  removedSavedViews?: unknown[];
  /** `{ repo, removedAt }` */
  decisionRemovedAt?: unknown[];
  /** `{ repo, tag, removedAt }` */
  tagRemovedAt?: unknown[];
  /** `{ collectionId, repo, removedAt }` */
  collectionMemberRemovedAt?: unknown[];
  curationRules?: unknown[];
  readingQueue?: unknown[];
  smartCollections?: unknown[];
  preferences?: unknown;
}

/* ------------------------------------------------------------------ *
 * Secret scanning
 * ------------------------------------------------------------------ */

/**
 * Patterns that look like credentials. They are used to redact user text
 * (notes, tags, labels) so that a pasted key can never be uploaded.
 * Each of them needs a marker in `textScan.ts`.
 */
export const SECRET_PATTERNS: RegExp[] = [
  /-----BEGIN [A-Z ]{0,40}PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]{0,40}PRIVATE KEY-----|$)/g,
  /gh[pousr]_[A-Za-z0-9_.-]{16,}/g,
  /github_pat_[A-Za-z0-9_]{20,}/g,
  /sk-ant-[A-Za-z0-9_-]{16,}/g,
  /sk-[A-Za-z0-9]{20,}/g,
  // `sk-proj-...`, `sk-or-v1-...`. The digit keeps slugs such as `sk-learn-extension-toolkit`.
  /(?<![A-Za-z0-9])sk-(?=[A-Za-z_-]{0,200}\d)[A-Za-z0-9_-]{16,}/g,
  /(?<![A-Za-z0-9])(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{10,}/g,
  /(?<![A-Za-z0-9])(?:npm|hf|gsk|dop_v1|r8|lin_api|ntn)_[A-Za-z0-9]{16,}/g,
  /(?<![A-Za-z0-9])(?:xai|pypi|tvly|pplx|nvapi)-[A-Za-z0-9_-]{16,}/g,
  /AIza[0-9A-Za-z_-]{20,}/g,
  /(?<![A-Za-z0-9])ya29\.[0-9A-Za-z_-]{20,}/g,
  /AKIA[0-9A-Z]{12,}/g,
  /(?<![A-Za-z0-9])ASIA[0-9A-Z]{12,}/g,
  /(?<![A-Za-z0-9])SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g,
  /xox[baprs]-[A-Za-z0-9-]{10,}/g,
  /(?<![A-Za-z0-9])xapp-[A-Za-z0-9-]{10,}/g,
  /glpat-[A-Za-z0-9_-]{16,}/g,
  // JSON Web Tokens. The bound keeps a long run of `-eyJ` from being rescanned at every one.
  /(?<![A-Za-z0-9])eyJ[A-Za-z0-9_-]{8,2048}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*)?/g,
  /hooks\.slack\.com\/services\/[^\s)>\]]+/gi,
  /discord(?:app)?\.com\/api\/webhooks\/[^\s)>\]]+/gi,
];

/**
 * Secrets recognized by what surrounds them. Only the gist uses these. The name is redacted
 * together with the value; a placeholder never matches again.
 */
const LABELLED_SECRET_PATTERNS: readonly RegExp[] = [
  // password=..., OPENAI_API_KEY: "..."
  /(?<![\w-])[\w-]{0,40}?(?:passw(?:or)?d|passphrase|(?:api|access|private|auth)[_-]?key)["']?\s{0,4}[:=]\s{0,4}(?!["']?\[redacted-)(?:"[^"\r\n]{4,}"|'[^'\r\n]{4,}'|[^\s"',;]{6,})/gi,
  /(?:密碼|密码|金鑰|密钥|パスワード|비밀번호)\s{0,4}[:=]\s{0,4}(?!["']?\[redacted-)[^\s,;]{6,}/g,
  // Everyday words, so the value has to look like a key: `token: optional` stays.
  /(?<![\w-])[\w-]{0,40}?(?:token|secret|authorization)["']?\s{0,4}[:=]\s{0,4}["']?(?:(?:bearer|basic|token)\s{1,4})?(?=[^\s"',;]{0,200}\d|[^\s"',;]{20})(?!\[redacted-)[^\s"',;]{8,}/gi,
  /(?<![A-Za-z0-9])bearer\s{1,8}(?=[A-Za-z0-9._~+/=-]{0,200}\d|[A-Za-z0-9._~+/=-]{20})[A-Za-z0-9._~+/=-]{8,}/gi,
  /(?<![A-Za-z0-9])basic\s{1,8}(?=[A-Za-z0-9+/]{0,200}[\d=])[A-Za-z0-9+/]{16,}={0,2}/gi,
  // https://user:password@host
  /:\/\/[^\s/@]{1,256}@/g,
  // An AWS secret key. Lowercase hex (a commit hash) does not match.
  /(?<![A-Za-z0-9+/])(?=[a-z0-9+/]{0,39}[A-Z])(?=[A-Z0-9+/]{0,39}[a-z])(?=[A-Za-z+/]{0,39}\d)[A-Za-z0-9+/]{40}(?![A-Za-z0-9+/])/g,
];

/** Absolute paths of this computer, which usually contain the user's name. */
const LOCAL_PATH_PATTERNS: readonly RegExp[] = [
  // C:\Users\First Last\x: a space belongs to the path when a backslash still follows.
  /(?<![A-Za-z0-9])[A-Za-z]:\\+(?:[^\\/:*?"<>|\r\n]{1,128}\\+)*[^\s\\/:*?"<>|]*/g,
  /(?<![A-Za-z0-9])(?:file:\/{2,3})?[A-Za-z]:\/(?!\/)[^\s"'<>|]+/gi,
  /(?<![\\\w])\\\\[\w.$-]+\\[^\s"'<>|]+/g,
  /(?<![\w.:/~-])(?:file:\/\/)?(?:\/mnt\/[a-z]|\/[a-z])?\/(?:Users|home|root|Volumes)\/[^\s"'<>|]+/g,
  /(?<![\w./~-])~\/[\w.][^\s"'<>|]*/g,
];

/** Placeholder written in place of a detected secret. */
export const SECRET_PLACEHOLDER = "[redacted-secret]";

const PATH_PLACEHOLDER = "[redacted-path]";

const HIDDEN_RE = new RegExp(`[${HIDDEN_CHARACTERS}]`, "u");
const STYLED_RE = new RegExp(`[${STYLED_CHARACTERS}]`, "u");

interface FoldedText {
  text: string;
  /** Position in the original text of each folded code unit; absent when nothing changed. */
  starts?: number[];
}

/** The text as a reader sees it: hidden characters gone, styled letters plain. */
function fold(original: string): FoldedText {
  if (!needsFolding(original)) return { text: original };
  const parts: string[] = [];
  const starts: number[] = [];
  let at = 0;
  for (const char of original) {
    if (!HIDDEN_RE.test(char)) {
      const plain = STYLED_RE.test(char) ? char.normalize("NFKC") : char;
      parts.push(plain);
      for (let i = 0; i < plain.length; i++) starts.push(at);
    }
    at += char.length;
  }
  return { text: parts.join(""), starts };
}

/**
 * A cheap test that every pattern above implies: a long enough run, or the punctuation the
 * labelled secrets and paths need. It spares most tags, statuses and keys the full list.
 */
const TELLTALE_RE = /[:=@\\]|~\/|\/(?:Users|home|root|Volumes)\/|-----BEGIN|bearer|basic/i;
/** The lookbehind changes no result; it saves a new attempt at every letter of a word. */
const LONG_RUN_RE = /(?<![A-Za-z0-9_.+/=-])[A-Za-z0-9_.+/=-]{15}/;
const mayMatch = (text: string): boolean => TELLTALE_RE.test(text) || LONG_RUN_RE.test(text);

/**
 * False only for text that no redaction rule can change, neither here nor in `awesomeExport.ts`.
 * Hidden and styled characters count as a maybe, because the rules look through them.
 */
export function mayContainSecret(text: string): boolean {
  return mayMatch(text) || needsFolding(text);
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

type Redaction = readonly [patterns: readonly RegExp[], placeholder: string];

/** Replaces matches found in the folded text; everything around them stays as written. */
function redact(
  original: string,
  redactions: readonly Redaction[],
): { text: string; redactions: number } {
  if (ISO_DATE_RE.test(original)) return { text: original, redactions: 0 };
  const { text, starts } = fold(original);
  // Almost no text holds a token, and one look shows it.
  const hasMarker = mayContainToken(text);
  if (!hasMarker && (redactions === TOKENS_ONLY || !mayMatch(text))) return { text: original, redactions: 0 };
  const spans: Array<{ from: number; to: number; placeholder: string }> = [];
  for (const [patterns, placeholder] of redactions) {
    if (patterns === SECRET_PATTERNS && !hasMarker) continue;
    for (const pattern of patterns) {
      // Most patterns do not match, and `matchAll` copies the pattern before it finds that out.
      if (text.search(pattern) < 0) continue;
      for (const match of text.matchAll(pattern)) {
        if (match[0]) spans.push({ from: match.index, to: match.index + match[0].length, placeholder });
      }
    }
  }
  if (spans.length === 0) return { text: original, redactions: 0 };

  // Overlapping matches become one, so that no pattern leaves the tail of a longer token.
  spans.sort((a, b) => a.from - b.from);
  const merged: typeof spans = [];
  for (const span of spans) {
    const last = merged[merged.length - 1];
    if (last && span.from < last.to) {
      last.to = Math.max(last.to, span.to);
      if (span.placeholder === SECRET_PLACEHOLDER) last.placeholder = SECRET_PLACEHOLDER;
    } else merged.push({ ...span });
  }

  let out = "";
  let done = 0;
  for (const { from, to, placeholder } of merged) {
    const start = starts ? starts[from] : from;
    const last = starts ? starts[to - 1] : to - 1;
    out += original.slice(done, start) + placeholder;
    done = last + (original.codePointAt(last)! > 0xffff ? 2 : 1);
  }
  return { text: out + original.slice(done), redactions: merged.length };
}

const TOKENS_ONLY: readonly Redaction[] = [[SECRET_PATTERNS, SECRET_PLACEHOLDER]];
const PRIVATE_TEXT: readonly Redaction[] = [
  [SECRET_PATTERNS, SECRET_PLACEHOLDER],
  [LABELLED_SECRET_PATTERNS, SECRET_PLACEHOLDER],
  [LOCAL_PATH_PATTERNS, PATH_PLACEHOLDER],
];

/**
 * Replaces anything that looks like a credential with a placeholder, also when invisible
 * characters split it. Returns the sanitized text plus the number of redactions.
 */
export function redactSecrets(text: string): { text: string; redactions: number } {
  return redact(text, TOKENS_ONLY);
}

/** True when the text contains something that looks like a credential. */
export function containsSecret(text: string): boolean {
  return redactSecrets(text).redactions > 0;
}

/** Everything the gist must not contain: tokens, labelled secrets and local paths. */
function redactPrivateText(text: string): string {
  let current = text;
  // Removing one match can expose another. The upload guard applies the same rules, so text
  // that is not stable here would block every upload.
  for (let pass = 0; pass < 4; pass++) {
    const { text: next, redactions } = redact(current, PRIVATE_TEXT);
    if (redactions === 0) return next;
    current = next;
  }
  return SECRET_PLACEHOLDER;
}

const SECRET_KEY_RE =
  /api[_-]?key|access[_-]?key|private[_-]?key|secret|token|passw|authorization|credential|(?:^|[^a-z])pat$/i;

/**
 * Deep scan of any JSON-serializable value for credential-looking strings and local paths.
 * Returns the JSON paths that matched (never the values).
 */
export function scanForSecrets(value: unknown, path = "$"): string[] {
  const hits: string[] = [];
  const seen = new Set<object>();
  // The same names and tags occur in many rows.
  const clean = new Set<string>();
  const isPrivate = (text: string): boolean => {
    if (clean.has(text)) return false;
    if (redact(text, PRIVATE_TEXT).redactions > 0) return true;
    clean.add(text);
    return false;
  };
  const visit = (node: unknown, at: string): void => {
    if (typeof node === "string") {
      if (isPrivate(node)) hits.push(at);
      return;
    }
    if (!node || typeof node !== "object" || seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node)) {
      node.forEach((item, index) => visit(item, `${at}[${index}]`));
      return;
    }
    for (const [key, child] of Object.entries(node)) {
      if (isPrivate(key)) hits.push(`${at}.${SECRET_PLACEHOLDER}`);
      else if (SECRET_KEY_RE.test(fold(key).text)) hits.push(`${at}.${key}`);
      else visit(child, `${at}.${key}`);
    }
  };
  visit(value, path);
  return hits;
}

/* ------------------------------------------------------------------ *
 * Small helpers
 * ------------------------------------------------------------------ */

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function asBool(value: unknown, fallback = false): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    out.push(trimmed);
  }
  return out;
}

function uniqueSorted(values: string[]): string[] {
  return Array.from(new Set(values)).sort();
}

/**
 * For rows without a usable date. Stamping them with the current time would let an old copy
 * win against a real edit on the other device.
 */
const UNKNOWN_DATE = new Date(0).toISOString();

/** Never returns the input itself: an unparseable "date" may hold anything. */
function toIso(value: unknown, fallback = UNKNOWN_DATE): string {
  const parsed = Date.parse(asString(value));
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : fallback;
}

function compare(a: string, b: string): number {
  // Code units rather than localeCompare, which is slow and depends on the machine.
  return a < b ? -1 : a > b ? 1 : 0;
}

/** UTF-8 size without building the encoded copy. */
function utf8Bytes(text: string): number {
  let bytes = text.length;
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    // Both halves of a surrogate pair count 2, together the 4 bytes they take.
    if (unit >= 0x80) bytes += unit < 0x800 || (unit >= 0xd800 && unit <= 0xdfff) ? 1 : 2;
  }
  return bytes;
}

function timeOf(value: string | undefined): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Picks the newer of two ISO timestamps (ties keep `a`). */
function newest(a: string, b: string): string {
  return timeOf(b) > timeOf(a) ? b : a;
}

/** Sanitizes user text: trims and strips credentials and local paths. */
function cleanText(value: unknown): string {
  const raw = asString(value).trim();
  return raw ? redactPrivateText(raw) : "";
}

function cleanTexts(value: unknown): string[] {
  return uniqueSorted(asStringArray(value).map(cleanText));
}

/* Identifiers are dropped rather than redacted: two redacted ones would become the same row. */

const RESERVED_KEYS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);

function cleanId(value: unknown): string {
  const id = asString(value).trim();
  return id && !RESERVED_KEYS.has(id) && cleanText(id) === id ? id : "";
}

function cleanRepo(value: unknown): string {
  const repo = asString(value).trim();
  if (!/^[\w.-]{1,100}\/[\w.-]{1,100}$/.test(repo) || /(?:^|\/)\.{1,2}(?:\/|$)/.test(repo)) return "";
  return cleanText(repo) === repo ? repo : "";
}

function cleanLogin(value: unknown): string {
  const login = asString(value).trim();
  // `constructor` is a possible GitHub login, and logins are never used as object keys here.
  if (!/^[A-Za-z0-9_-]{1,64}(?:\[bot\])?$/.test(login) || login === "__proto__") return "";
  return cleanText(login) === login ? login : "";
}

function asRows(value: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (row): row is Record<string, unknown> =>
      Boolean(row) && typeof row === "object" && !Array.isArray(row),
  );
}

/* ------------------------------------------------------------------ *
 * Payload builder
 * ------------------------------------------------------------------ */

export interface BuildGistSyncPayloadOptions {
  /** Timestamp used for the payload envelope; defaults to now. */
  now?: string;
  /** Free-form device label (e.g. "windows-desktop"). */
  device?: string;
}

/**
 * Builds the strictly whitelisted sync payload from the local state.
 *
 * Only curated user assets are copied; llm credentials, tokens and local
 * paths are structurally unreachable because every field is picked by name.
 */
export function buildGistSyncPayload(
  state: GistSyncSource,
  options: BuildGistSyncPayloadOptions = {},
): GistSyncPayload {
  const config = state.config ?? {};
  const byRepo = (value: unknown) =>
    Object.entries((value ?? {}) as Record<string, object | null | undefined>).map(
      ([repo, row]) => ({ ...row, repo }),
    );
  return cleanPayload(
    {
      device: options.device,
      tastemakers: config.tastemakers,
      removedTastemakers: state.removedTastemakers,
      excludedTastemakers: config.excludedTastemakers,
      decisions: byRepo(state.decisions),
      decisionAnnotations: byRepo(state.decisionAnnotations),
      tasteMemory: state.tasteMemory,
      collections: state.collections ?? state.starCollections,
      usageStatus: state.usageStatus,
      smartLists: state.smartLists,
      savedViews: state.savedViews,
      starHistory: state.starHistory
        ? Object.entries(state.starHistory).map(([repo, points]) => ({ repo, points }))
        : undefined,
      removedCollections: state.removedCollections,
      removedSavedViews: state.removedSavedViews,
      decisionRemovedAt: state.decisionRemovedAt,
      tagRemovedAt: state.tagRemovedAt,
      collectionMemberRemovedAt: state.collectionMemberRemovedAt,
      curationRules: state.curationRules,
      readingQueue: state.readingQueue,
      smartCollections: state.smartCollections,
      preferences: state.preferences,
    },
    toIso(options.now, new Date().toISOString()),
  );
}

/**
 * Copies the known fields of payload-shaped data and drops rows that are not usable. Shared by
 * the builder, the upload and the download, so all three follow the same rules.
 */
function cleanPayload(
  raw: Record<string, unknown>,
  updatedAt: string,
  date: (value: unknown) => string = toIso,
): GistSyncPayload {
  const seenLogins = new Set<string>();
  const tastemakers: GistSyncTastemaker[] = [];
  for (const row of asRows(raw.tastemakers)) {
    const login = cleanLogin(row.login);
    if (!login || seenLogins.has(login.toLowerCase())) continue;
    seenLogins.add(login.toLowerCase());
    tastemakers.push({
      login,
      weight: Math.min(1000, Math.max(0, asNumber(row.weight, 0))),
      note: cleanText(row.note),
      addedAt: date(row.addedAt),
    });
  }

  const decisions: GistSyncDecision[] = [];
  for (const row of asRows(raw.decisions)) {
    const repo = cleanRepo(row.repo);
    if (!repo) continue;
    decisions.push({
      repo,
      status: row.decision === "skip" || row.status === "skip" ? "skip" : "keep",
      decidedAt: date(row.decidedAt),
      note: cleanText(row.note),
      tags: cleanTexts(row.tags),
      reasonCode: cleanText(row.reasonCode),
    });
  }

  const decisionAnnotations: GistSyncAnnotation[] = [];
  for (const row of asRows(raw.decisionAnnotations)) {
    const repo = cleanRepo(row.repo);
    if (repo) decisionAnnotations.push({ repo, note: cleanText(row.note), tags: cleanTexts(row.tags) });
  }

  const memory = asRows([raw.tasteMemory])[0] ?? {};
  const preferences: GistSyncPreference[] = [];
  for (const row of asRows(memory.preferences)) {
    const id = cleanId(row.id);
    const label = cleanText(row.label);
    if (!id && !label) continue;
    preferences.push({
      id,
      label,
      kind: row.kind === "avoid" ? "avoid" : "prefer",
      keywords: cleanTexts(row.keywords),
      enabled: asBool(row.enabled, true),
      origin: cleanText(row.origin),
    });
  }

  const collections: GistSyncCollection[] = [];
  for (const row of asRows(raw.collections)) {
    const id = cleanId(row.id);
    if (!id) continue;
    const members = [row.repos, row.repoFullNames, row.items].find(Array.isArray) ?? [];
    collections.push({
      id,
      name: cleanText(row.name),
      repos: unionIgnoringCase(
        members
          .map((entry: unknown) =>
            cleanRepo(entry && typeof entry === "object" ? (entry as { repo?: unknown }).repo : entry),
          )
          .filter(Boolean),
      ),
      updatedAt: date(row.updatedAt ?? row.createdAt),
    });
  }

  const usageStatus: GistSyncUsageStatus[] = [];
  for (const row of asRows(raw.usageStatus)) {
    const repo = cleanRepo(row.repo);
    if (repo) usageStatus.push({ repo, status: cleanText(row.status), updatedAt: date(row.updatedAt) });
  }

  const smartLists: GistSyncSmartList[] = [];
  for (const row of asRows(raw.smartLists)) {
    const id = cleanId(row.id);
    if (!id) continue;
    smartLists.push({
      id,
      name: cleanText(row.name),
      query: cleanText(row.query),
      updatedAt: date(row.updatedAt),
    });
  }

  const tombstones = (value: unknown): GistSyncTombstone[] =>
    asRows(value)
      .map((row) => ({ id: cleanId(row.id), removedAt: date(row.removedAt) }))
      .filter((tomb) => tomb.id && timeOf(tomb.removedAt) > 0)
      .sort(byId);

  const payload: GistSyncPayload = {
    schemaVersion: GIST_SYNC_SCHEMA_VERSION,
    updatedAt,
    device: cleanText(raw.device),
    // Sorted like every other list, so the same data always gives the same file.
    tastemakers: tastemakers.sort(byLogin),
    removedTastemakers: asRows(raw.removedTastemakers)
      .map((row) => ({ login: cleanLogin(row.login), removedAt: date(row.removedAt) }))
      .filter((tomb) => tomb.login && timeOf(tomb.removedAt) > 0)
      .sort(byLogin),
    excludedTastemakers: uniqueSorted(
      asStringArray(raw.excludedTastemakers).map(cleanLogin).filter(Boolean),
    ),
    decisions: decisions.sort(byRepoName),
    decisionAnnotations: decisionAnnotations.sort(byRepoName),
    tasteMemory: {
      summary: cleanText(memory.summary),
      preferences,
      updatedAt: date(memory.updatedAt),
    },
    collections: collections.sort(byId),
    usageStatus: usageStatus.sort(byRepoName),
    smartLists: smartLists.sort(byId),
  };

  if (Array.isArray(raw.savedViews)) {
    payload.savedViews = [];
    for (const row of asRows(raw.savedViews)) {
      const id = cleanId(row.id);
      const name = cleanText(row.name);
      const query = cleanText(row.query);
      if (!id || !name || !query) continue;
      const icon = cleanText(row.icon);
      payload.savedViews.push({
        id,
        name,
        query,
        ...(icon && { icon }),
        ...(row.pinned === true && { pinned: true }),
        createdAt: date(row.createdAt ?? row.updatedAt),
        updatedAt: date(row.updatedAt ?? row.createdAt),
      });
    }
  }
  if (Array.isArray(raw.starHistory)) payload.starHistory = cleanStarHistory(asRows(raw.starHistory));
  if (Array.isArray(raw.removedCollections)) {
    payload.removedCollections = tombstones(raw.removedCollections);
  }
  if (Array.isArray(raw.removedSavedViews)) {
    payload.removedSavedViews = tombstones(raw.removedSavedViews);
  }
  if (Array.isArray(raw.decisionRemovedAt)) {
    payload.decisionRemovedAt = newestRemovals(
      latestRemovals(cleanDecisionRemovals(raw.decisionRemovedAt, date), repoKeyOf),
    );
  }
  if (Array.isArray(raw.tagRemovedAt)) {
    payload.tagRemovedAt = newestRemovals(
      latestRemovals(cleanTagRemovals(raw.tagRemovedAt, date), tagRemovalKey),
    );
  }
  if (Array.isArray(raw.collectionMemberRemovedAt)) {
    payload.collectionMemberRemovedAt = newestRemovals(
      latestRemovals(cleanMemberRemovals(raw.collectionMemberRemovedAt, date), memberRemovalKey),
    );
  }
  if (Array.isArray(raw.curationRules)) {
    // Dropped rather than redacted: a rule with a changed condition matches other repositories.
    payload.curationRules = normalizeCurationRules(raw.curationRules).filter(
      (rule) => scanForSecrets(rule).length === 0,
    );
  }
  if (Array.isArray(raw.readingQueue)) payload.readingQueue = cleanReadingQueue(raw.readingQueue, date);
  if (Array.isArray(raw.smartCollections)) {
    const smart = new Map<string, SmartCollection>();
    for (const row of raw.smartCollections) {
      const collection = cleanSmartCollection(row);
      if (!collection || smart.has(collection.id)) continue;
      // Dropped rather than redacted, for the same reason as a curation rule.
      if (scanForSecrets(collection).length > 0) continue;
      smart.set(collection.id, collection);
      if (smart.size === GIST_SYNC_MAX_COMPANION_ROWS) break;
    }
    payload.smartCollections = [...smart.values()];
  }
  const appPreferences = asRows([raw.preferences])[0];
  if (appPreferences) payload.preferences = cleanPreferences(appPreferences);
  return payload;
}

/** The type makes a new condition fail the type check until it is listed here. */
const SMART_CONDITIONS: Record<SmartCollectionCondition, "words" | "number" | "flag"> = {
  topicsAny: "words",
  topicsAll: "words",
  languagesIn: "words",
  languagesExclude: "words",
  licenseGroups: "words",
  archived: "flag",
  minStars: "number",
  maxStars: "number",
  pushedWithinDays: "number",
  hasNote: "flag",
  kept: "flag",
  tagsAny: "words",
  listsAny: "words",
};
const MAX_SMART_WORDS = 30;
const MAX_SMART_WORD_LENGTH = 100;
/** In characters, each up to two code units long. */
const MAX_SMART_NAME_LENGTH = 60;

/**
 * Known conditions with values of the right kind, in a fixed order. A collection with anything else
 * is dropped as a whole, because without one condition it matches other repositories. The full check
 * in `smartCollectionRules.ts` needs the license tables, which load with the features that show
 * smart collections; whoever stores a downloaded collection runs it.
 */
function cleanSmartCollection(row: unknown): SmartCollection | null {
  const { id, name, rules } = asRows([row])[0] ?? {};
  const conditions = asRows([rules])[0];
  if (typeof id !== "string" || !/^[\w-]{1,64}$/.test(id) || !conditions) return null;
  if (typeof name !== "string" || !name.trim() || name.length > 2 * MAX_SMART_NAME_LENGTH) return null;
  const fits = (kind: "words" | "number" | "flag", value: unknown) =>
    kind === "flag"
      ? typeof value === "boolean"
      : kind === "number"
        ? typeof value === "number" && Number.isFinite(value)
        : Array.isArray(value) &&
          value.length <= MAX_SMART_WORDS &&
          value.every((word) => typeof word === "string" && word.length <= MAX_SMART_WORD_LENGTH);
  const cleaned: Record<string, unknown> = {};
  for (const [condition, kind] of Object.entries(SMART_CONDITIONS)) {
    const value = conditions[condition];
    if (value === undefined) continue;
    if (!fits(kind, value)) return null;
    cleaned[condition] = value;
  }
  const known = Object.keys(cleaned).length;
  if (known === 0 || known !== Object.keys(conditions).length) return null;
  return { id, name: name.trim(), rules: cleaned as SmartCollection["rules"] };
}

const READING_STATUSES: readonly unknown[] = ["queued", "reading", "done"];

/** One row per project, in the given order. */
function cleanReadingQueue(value: unknown, date: ReadDate): GistSyncReadingItem[] {
  const rows = new Map<string, GistSyncReadingItem>();
  for (const row of asRows(value)) {
    if (rows.size === GIST_SYNC_MAX_COMPANION_ROWS) break;
    const repo = cleanRepo(row.repo);
    if (!repo || rows.has(repo.toLowerCase())) continue;
    rows.set(repo.toLowerCase(), {
      repo,
      status: READING_STATUSES.includes(row.status) ? (row.status as GistSyncReadingStatus) : "queued",
      goalNote: shorten(cleanText(row.goalNote)),
      addedAt: date(row.addedAt),
      updatedAt: date(row.updatedAt ?? row.addedAt),
    });
  }
  return [...rows.values()];
}

const shorten = (note: string): string =>
  note.length <= MAX_GOAL_NOTE_LENGTH
    ? note
    : Array.from(note).slice(0, MAX_GOAL_NOTE_LENGTH).join("").trimEnd();

const isFlag = (value: unknown): boolean => typeof value === "boolean";
const isCount = (value: unknown): boolean =>
  Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 1000;
/** One of a few fixed words, such as `zh-TW` or `comfortable`: too short for a key or a token. */
const isWord = (value: unknown): boolean => typeof value === "string" && /^[A-Za-z-]{2,16}$/.test(value);

/**
 * Every preference that may leave the device; the type makes sure that none is missing. The
 * Preferences Pack checks the exact values where they are read and applied.
 */
const SYNCED_PREFERENCES: Record<PreferenceKey, (value: unknown) => boolean> = {
  "general.language": isWord,
  "appearance.theme": isWord,
  "appearance.accent": isWord,
  "appearance.readingSize": isWord,
  "appearance.motion": isWord,
  "lists.density": isWord,
  "goals.newStars": isCount,
  "goals.notesWritten": isCount,
  "goals.queueReviews": isCount,
  "checklist.collapsed": isFlag,
  "checklist.dismissed": isFlag,
};
const PREFERENCES = Object.entries(SYNCED_PREFERENCES) as Array<
  [PreferenceKey, (value: unknown) => boolean]
>;

function cleanPreferences(source: Record<string, unknown>): PreferenceSnapshot {
  return Object.fromEntries(
    PREFERENCES.filter(([key, accepts]) => Object.hasOwn(source, key) && accepts(source[key])).map(
      ([key]) => [key, source[key]],
    ),
  );
}

/* ------------------------------------------------------------------ *
 * Removals inside a row
 * ------------------------------------------------------------------ */

type ReadDate = (value: unknown) => string;

/** Lowercasing can create or hide a token pattern, so both spellings are checked. */
function lowercased(value: unknown, clean: (value: unknown) => string): string {
  return clean(clean(value).toLowerCase());
}

/** Empty when unusable. Unlike the tag itself, a tombstone is dropped rather than redacted. */
function cleanTagName(value: unknown): string {
  const tag = asString(value).trim();
  return tag !== "__proto__" && cleanText(tag) === tag ? tag : "";
}

function cleanDecisionRemovals(value: unknown, date: ReadDate): GistSyncDecisionTombstone[] {
  return asRows(value)
    .map((row) => ({ repo: lowercased(row.repo, cleanRepo), removedAt: date(row.removedAt) }))
    .filter((tomb) => tomb.repo && timeOf(tomb.removedAt) > 0);
}

function cleanTagRemovals(value: unknown, date: ReadDate): GistSyncTagTombstone[] {
  return asRows(value)
    .map((row) => ({
      repo: lowercased(row.repo, cleanRepo),
      tag: lowercased(row.tag, cleanTagName),
      removedAt: date(row.removedAt),
    }))
    .filter((tomb) => tomb.repo && tomb.tag && timeOf(tomb.removedAt) > 0);
}

function cleanMemberRemovals(value: unknown, date: ReadDate): GistSyncCollectionMemberTombstone[] {
  return asRows(value)
    .map((row) => ({
      collectionId: cleanId(row.collectionId),
      repo: lowercased(row.repo, cleanRepo),
      removedAt: date(row.removedAt),
    }))
    .filter((tomb) => tomb.collectionId && tomb.repo && timeOf(tomb.removedAt) > 0);
}

// A repository name contains no line break, so two different pairs never share a key.
const tagKey = (repo: string, tag: string) => `${repo.toLowerCase()}\n${tag.toLowerCase()}`;
const memberKey = (collectionId: string, repo: string) => `${collectionId}\n${repo.toLowerCase()}`;
const tagRemovalKey = (tomb: GistSyncTagTombstone) => tagKey(tomb.repo, tomb.tag);
const memberRemovalKey = (tomb: GistSyncCollectionMemberTombstone) =>
  memberKey(tomb.collectionId, tomb.repo);

/** The latest removal of each item. */
function latestRemovals<T extends { removedAt: string }>(
  tombstones: readonly T[],
  keyOf: (tomb: T) => string,
): Map<string, T> {
  const latest = new Map<string, T>();
  for (const tomb of tombstones) {
    const known = latest.get(keyOf(tomb));
    if (!known || timeOf(tomb.removedAt) > timeOf(known.removedAt)) latest.set(keyOf(tomb), tomb);
  }
  return latest;
}

/** The newest ones up to the limit, sorted by key. Equal dates are cut off by key as well. */
function newestRemovals<T extends { removedAt: string }>(latest: ReadonlyMap<string, T>): T[] {
  let rows = [...latest].sort(([a], [b]) => compare(a, b));
  if (rows.length > GIST_SYNC_MAX_TOMBSTONES) {
    rows = rows
      .sort(([, a], [, b]) => timeOf(b.removedAt) - timeOf(a.removedAt))
      .slice(0, GIST_SYNC_MAX_TOMBSTONES)
      .sort(([a], [b]) => compare(a, b));
  }
  return rows.map(([, tomb]) => tomb);
}

/**
 * The removals that are still in force: one is obsolete once a row changed after it contains the
 * item again. `present` lists every item of both devices with the date of its row.
 *
 * Obsolete ones go before the list is cut to its limit, and only what is left is applied.
 * Otherwise merging the same payload again could free a place and give another result.
 */
function removalsInForce<T extends { removedAt: string }>(
  tombstones: readonly T[],
  keyOf: (tomb: T) => string,
  present: Iterable<readonly [key: string, changedAt: string]>,
): T[] {
  const latest = latestRemovals(tombstones, keyOf);
  if (latest.size === 0) return [];
  for (const [key, changedAt] of present) {
    const tomb = latest.get(key);
    if (tomb && timeOf(changedAt) > timeOf(tomb.removedAt)) latest.delete(key);
  }
  return newestRemovals(latest);
}

function byId(a: { id: string }, b: { id: string }): number {
  return compare(a.id, b.id);
}

function byLogin(a: { login: string }, b: { login: string }): number {
  return compare(a.login, b.login);
}

function byRepoName(a: { repo: string }, b: { repo: string }): number {
  return compare(a.repo, b.repo);
}

/** Sorted; of names that differ only by case, the first given is kept. */
function unionIgnoringCase(...lists: ReadonlyArray<readonly string[] | undefined>): string[] {
  const byKey = new Map<string, string>();
  for (const name of lists.flatMap((list) => list ?? [])) {
    const key = name.toLowerCase();
    if (!byKey.has(key)) byKey.set(key, name);
  }
  return [...byKey.values()].sort(compare);
}

/**
 * One row per repository with the observations of all given rows. Two devices may have seen
 * different counts on the same day; the higher one is kept so that both get the same result.
 */
function cleanStarHistory(rows: ReadonlyArray<{ repo?: unknown; points?: unknown }>): GistSyncStarHistory[] {
  const days = new Map<string, Map<string, number>>();
  for (const row of rows) {
    const repo = cleanRepo(row.repo).toLowerCase();
    if (!repo) continue;
    const known = days.get(repo) ?? new Map<string, number>();
    days.set(repo, known);
    for (const point of normalizeStarHistory({ [repo]: row.points })[repo] ?? []) {
      known.set(point.d, Math.max(point.s, known.get(point.d) ?? 0));
    }
  }
  const history = normalizeStarHistory(
    Object.fromEntries(
      Array.from(days, ([repo, points]) => [repo, Array.from(points, ([d, s]) => ({ d, s }))]),
    ),
  );
  return Object.entries(history)
    .map(([repo, points]) => ({ repo, points }))
    .sort(byRepoName);
}

/* ------------------------------------------------------------------ *
 * Merge engine
 * ------------------------------------------------------------------ */

export interface GistSyncDiff {
  /** Decisions present in the remote copy but missing locally. */
  addedDecisions: number;
  /** Notes whose content changed because the remote copy was newer. */
  updatedNotes: number;
  /** Decisions where the tag union added at least one new tag. */
  mergedTags: number;
  /** Tastemakers present remotely but missing locally. */
  addedTastemakers: number;
  /** Decisions whose keep/skip status changed because the remote copy was newer. */
  updatedDecisions: number;
  /** Collections present remotely but missing locally. */
  addedCollections: number;
  /** Smart lists present remotely but missing locally. */
  addedSmartLists: number;
  /** Annotations present remotely but missing locally. */
  addedAnnotations: number;
  /** Saved views present remotely but missing locally. */
  addedSavedViews?: number;
}

export interface GistSyncMergeResult {
  payload: GistSyncPayload;
  diff: GistSyncDiff;
}

/** Merges rows by key; `onMerge` sees the row before and after a remote row was merged in. */
function mergeRows<T>(
  local: readonly T[] | undefined,
  remote: readonly T[] | undefined,
  keyOf: (row: T) => string,
  combine: (local: T, remote: T) => T,
  onMerge?: (before: T, after: T) => void,
): Map<string, T> {
  const rows = new Map<string, T>();
  for (const row of local ?? []) {
    const known = rows.get(keyOf(row));
    rows.set(keyOf(row), known ? combine(known, row) : row);
  }
  for (const row of remote ?? []) {
    const known = rows.get(keyOf(row));
    const next = known ? combine(known, row) : row;
    if (known) onMerge?.(known, next);
    rows.set(keyOf(row), next);
  }
  return rows;
}

/** [newer, older]; a tie counts for the local row. */
function rank<T>(local: T, remote: T, dateOf: (row: T) => string): [T, T] {
  return timeOf(dateOf(remote)) > timeOf(dateOf(local)) ? [remote, local] : [local, remote];
}

function newestRow<T extends { updatedAt: string }>(local: T, remote: T): T {
  return rank(local, remote, (row) => row.updatedAt)[0];
}

const repoKeyOf = (row: { repo: string }) => row.repo.toLowerCase();
const loginKeyOf = (row: { login: string }) => row.login.toLowerCase();
const idOf = (row: { id: string }) => row.id;

/** Preserves legacy smart lists when merging replicas, including clients with no smart-list UI. */
export function mergeGistSmartLists(local: GistSyncSmartList[], remote: GistSyncSmartList[]): GistSyncSmartList[] {
  return [...mergeRows(local, remote, idOf, newestRow).values()].sort(byId);
}

function countAdded<T>(
  local: readonly T[] | undefined,
  merged: ReadonlyMap<string, T>,
  keyOf: (row: T) => string,
): number {
  const known = new Set((local ?? []).map(keyOf));
  let added = 0;
  for (const key of merged.keys()) if (!known.has(key)) added += 1;
  return added;
}

/** Undefined when neither device knows the field. */
function mergeTombstones(
  local: GistSyncTombstone[] | undefined,
  remote: GistSyncTombstone[] | undefined,
): GistSyncTombstone[] | undefined {
  if (!local && !remote) return undefined;
  const latest = mergeRows(local, remote, idOf, (a, b) => rank(a, b, (t) => t.removedAt)[0]);
  return [...latest.values()].sort(byId);
}

/** A removal wins when it is not older than the last change of the row. */
function applyTombstones(
  rows: Map<string, { updatedAt: string }>,
  tombstones: readonly GistSyncTombstone[] | undefined,
): void {
  for (const { id, removedAt } of tombstones ?? []) {
    const row = rows.get(id);
    if (row && timeOf(removedAt) >= timeOf(row.updatedAt)) rows.delete(id);
  }
}

/**
 * The app allows each view name once. The same view created on both devices becomes one;
 * a different view with the same name gets a number instead of being dropped.
 */
function withUniqueNames(views: Iterable<GistSyncSavedView>): GistSyncSavedView[] {
  const keyOf = (name: string) => name.normalize("NFKC").toLowerCase();
  const all = [...views];
  const queries = new Map<string, string>();
  const reserved = new Set(all.map((view) => keyOf(view.name)));
  const out: GistSyncSavedView[] = [];
  for (const view of all) {
    const taken = queries.get(keyOf(view.name));
    if (taken === undefined) {
      queries.set(keyOf(view.name), view.query);
      out.push(view);
      continue;
    }
    if (taken === view.query) continue;
    const base = Array.from(view.name).slice(0, 72).join("");
    let n = 2;
    while (reserved.has(keyOf(`${base} (${n})`))) n += 1;
    const name = `${base} (${n})`;
    reserved.add(keyOf(name));
    queries.set(keyOf(name), view.query);
    out.push({ ...view, name });
  }
  return out;
}

/**
 * One text that holds both notes, the preferred one first. A note that already contains the other
 * one stays as it is, so merging again on another device adds nothing.
 */
export function joinGistNotes(preferred: string, other: string): string {
  const [first, second] = [preferred.trim(), other.trim()];
  if (!second || first.includes(second)) return first;
  if (!first || second.includes(first)) return second;
  return `${first}\n\n---\n\n${second}`;
}

export interface MergeGistCompanionsOptions {
  /**
   * What this device and the gist had in common after the last sync. It tells an edit or a removal
   * from a row the other side has never had. Without it, nothing counts as removed.
   */
  base?: GistSyncCompanions;
  /** `gist` takes the remote version wherever both have a row. Local rows still stay. */
  prefer?: "gist";
}

/** Rows of both sides in the local order, then what only the gist has. */
function mergeThreeWay<T>(
  local: readonly T[] | undefined,
  remote: readonly T[] | undefined,
  base: readonly T[] | undefined,
  keyOf: (row: T) => string,
  /** What makes two versions the same, without their dates. */
  versionOf: (row: T) => string,
  /** Both sides changed the row since the last sync, or there was none. */
  resolve: (local: T, remote: T) => T,
  prefer: "gist" | undefined,
): T[] | undefined {
  // A device that does not know the section says nothing about its rows.
  if (!local || !remote) return (local ?? remote)?.slice();
  const theirs = new Map(remote.map((row) => [keyOf(row), row]));
  const known = new Map(base?.map((row) => [keyOf(row), versionOf(row)]));
  const isKnown = (row: T) => known.get(keyOf(row)) === versionOf(row);
  const out: T[] = [];
  for (const mine of local) {
    const other = theirs.get(keyOf(mine));
    theirs.delete(keyOf(mine));
    if (!other) {
      // Unchanged here and gone there: removed on another device.
      if (!isKnown(mine)) out.push(mine);
    } else if (versionOf(mine) === versionOf(other)) out.push(mine);
    else if (isKnown(mine)) out.push(other);
    else if (isKnown(other) && prefer !== "gist") out.push(mine);
    else out.push(resolve(mine, other));
  }
  // A whole section gone at once looks like cleared storage; the gist is then the backup.
  const restore = prefer === "gist" || (local.length === 0 && remote.length > 1);
  for (const row of theirs.values()) if (restore || !isKnown(row)) out.push(row);
  return out;
}

const readingVersion = (row: GistSyncReadingItem) => `${row.status}\n${row.goalNote}`;

function mergeReadingItems(
  local: GistSyncReadingItem,
  remote: GistSyncReadingItem,
  prefer: "gist" | undefined,
): GistSyncReadingItem {
  const [winner, loser] = prefer === "gist" ? [remote, local] : rank(local, remote, (row) => row.updatedAt);
  if (prefer === "gist") return { ...winner, repo: local.repo, goalNote: winner.goalNote || loser.goalNote };
  const both = joinGistNotes(winner.goalNote, loser.goalNote).replace(/\s+/g, " ");
  return {
    ...winner,
    repo: local.repo,
    // Two goals that do not fit together: the one written here stays.
    goalNote: both.length <= MAX_GOAL_NOTE_LENGTH ? both : local.goalNote,
  };
}

/**
 * Merges the sections kept beside the main state. A research goal that both sides wrote keeps both
 * texts; for a rule or a preference changed on both sides, the local one stays.
 */
export function mergeGistCompanions(
  local: GistSyncCompanions,
  remote: GistSyncCompanions,
  { base, prefer }: MergeGistCompanionsOptions = {},
): GistSyncCompanions {
  const readingQueue = mergeThreeWay(
    local.readingQueue,
    remote.readingQueue,
    base?.readingQueue,
    (row) => row.repo.toLowerCase(),
    readingVersion,
    (mine, theirs) => mergeReadingItems(mine, theirs, prefer),
    prefer,
  );
  const smartCollections = mergeThreeWay(
    local.smartCollections,
    remote.smartCollections,
    base?.smartCollections,
    idOf,
    (row) => JSON.stringify([row.name, row.rules]),
    (mine, theirs) => (prefer === "gist" ? theirs : mine),
    prefer,
  );
  const rowsOf = (values: PreferenceSnapshot | undefined) =>
    values && (Object.entries(values) as Array<[PreferenceKey, PreferenceValue]>);
  const preferences = mergeThreeWay(
    rowsOf(local.preferences),
    rowsOf(remote.preferences),
    rowsOf(base?.preferences),
    ([key]) => key,
    ([, value]) => String(value),
    (mine, theirs) => (prefer === "gist" ? theirs : mine),
    prefer,
  );
  return {
    ...(readingQueue && { readingQueue }),
    ...(smartCollections && { smartCollections }),
    ...(preferences && { preferences: cleanPreferences(Object.fromEntries(preferences)) }),
  };
}

/**
 * Merges two payloads without losing user content.
 *
 * Rules (names of repositories and people match ignoring case, in the local spelling):
 * - decisions: last-write-wins per repo (newest `decidedAt`), but a note
 *   that only exists on one side is never dropped.
 * - tags: union of both sides; tags are never overwritten.
 * - decisionRemovedAt / tagRemovedAt / collectionMemberRemovedAt: an undone decision, a removed
 *   tag and a removed collection member stay away unless the decision or collection that
 *   contains them changed after the removal; the tombstone is then dropped. Tags and members have
 *   no date of their own, so any later edit of their row counts. Annotations have no date at
 *   all, and their tags are therefore never removed.
 * - annotations: they carry no date, so a local note is never replaced.
 * - tastemakers: last-write-wins per login; a removal tombstone or an exclusion
 *   removes the tastemaker on both sides unless they were added again later.
 * - collections / usageStatus / smartLists / savedViews: last-write-wins per id
 *   (repo); collections also unite their repositories. Tombstones remove a
 *   collection or view that was not changed later.
 * - tasteMemory: the newer memory decides; keywords are united.
 * - starHistory: union of all observations.
 * - curationRules: they carry no date, so of two rules with the same id the local one stays.
 *   Remote rules with a new id follow the local ones, up to `MAX_CURATION_RULES`.
 * - readingQueue / smartCollections / preferences: see `mergeGistCompanions`.
 */
export function mergeGistSyncPayload(
  localPayload: GistSyncPayload,
  remotePayload: GistSyncPayload,
  companions?: MergeGistCompanionsOptions,
): GistSyncMergeResult {
  let updatedNotes = 0;
  let mergedTags = 0;
  let updatedDecisions = 0;
  const countChanges = (
    before: { note: string; tags: string[] },
    after: { note: string; tags: string[] },
  ) => {
    if (after.note !== before.note) updatedNotes += 1;
    if (after.tags.length !== (before.tags ?? []).length) mergedTags += 1;
  };

  // --- undone decisions and removed tags -------------------------------
  const allDecisions = [...(localPayload.decisions ?? []), ...(remotePayload.decisions ?? [])];
  const decisionRemovedAt = removalsInForce(
    cleanDecisionRemovals(
      [...(localPayload.decisionRemovedAt ?? []), ...(remotePayload.decisionRemovedAt ?? [])],
      toIso,
    ),
    repoKeyOf,
    allDecisions.map((row) => [repoKeyOf(row), row.decidedAt] as const),
  );
  const undone = new Set(decisionRemovedAt.map(repoKeyOf));
  const tagRemovedAt = removalsInForce(
    cleanTagRemovals(
      [...(localPayload.tagRemovedAt ?? []), ...(remotePayload.tagRemovedAt ?? [])],
      toIso,
    ),
    tagRemovalKey,
    allDecisions
      .filter((row) => !undone.has(repoKeyOf(row)))
      .flatMap((row) => (row.tags ?? []).map((tag) => [tagKey(row.repo, tag), row.decidedAt] as const)),
  );
  const removedTags = new Set(tagRemovedAt.map(tagRemovalKey));
  const withoutRemoved = (rows: GistSyncDecision[] | undefined): GistSyncDecision[] =>
    (rows ?? [])
      .filter((row) => !undone.has(repoKeyOf(row)))
      .map((row) =>
        removedTags.size === 0
          ? row
          : { ...row, tags: (row.tags ?? []).filter((tag) => !removedTags.has(tagKey(row.repo, tag))) },
      );

  const decisions = mergeRows(
    withoutRemoved(localPayload.decisions),
    withoutRemoved(remotePayload.decisions),
    repoKeyOf,
    (local, remote): GistSyncDecision => {
      const [winner, loser] = rank(local, remote, (row) => row.decidedAt);
      return {
        repo: local.repo,
        status: winner.status,
        decidedAt: winner.decidedAt,
        // A note present on only one side survives; when both exist the newer wins.
        note: winner.note || loser.note,
        tags: uniqueSorted([...(local.tags ?? []), ...(remote.tags ?? [])]),
        // The reason belongs to one status and must not explain the other.
        reasonCode:
          winner.reasonCode || (winner.status === loser.status ? loser.reasonCode : ""),
      };
    },
    (before, after) => {
      countChanges(before, after);
      if (after.status !== before.status) updatedDecisions += 1;
    },
  );

  const annotations = mergeRows(
    localPayload.decisionAnnotations,
    remotePayload.decisionAnnotations,
    repoKeyOf,
    (local, remote): GistSyncAnnotation => ({
      repo: local.repo,
      note: local.note || remote.note,
      tags: uniqueSorted([...(local.tags ?? []), ...(remote.tags ?? [])]),
    }),
    countChanges,
  );

  // --- tastemakers ---------------------------------------------------
  const removedLogins = mergeRows(
    localPayload.removedTastemakers,
    remotePayload.removedTastemakers,
    loginKeyOf,
    (local, remote) => rank(local, remote, (tomb) => tomb.removedAt)[0],
  );
  const tastemakers = mergeRows(
    localPayload.tastemakers,
    remotePayload.tastemakers,
    loginKeyOf,
    (local, remote): GistSyncTastemaker => {
      const [winner, loser] = rank(local, remote, (row) => row.addedAt);
      return {
        login: local.login,
        weight: winner.weight,
        note: winner.note || loser.note,
        addedAt: winner.addedAt,
      };
    },
  );
  for (const [key, { removedAt }] of removedLogins) {
    const entry = tastemakers.get(key);
    if (entry && timeOf(removedAt) >= timeOf(entry.addedAt)) tastemakers.delete(key);
  }
  // An exclusion has no date of its own, but it is not newer than the payload that contains it.
  const excluded = new Map<string, { login: string; at: number }>();
  for (const { excludedTastemakers, updatedAt } of [localPayload, remotePayload]) {
    for (const login of excludedTastemakers ?? []) {
      const known = excluded.get(login.toLowerCase());
      excluded.set(login.toLowerCase(), {
        login: known?.login ?? login,
        at: Math.max(known?.at ?? 0, timeOf(updatedAt)),
      });
    }
  }
  for (const [key, { at }] of excluded) {
    const entry = tastemakers.get(key);
    if (!entry) continue;
    if (timeOf(entry.addedAt) > at) excluded.delete(key);
    else tastemakers.delete(key);
  }

  // --- lists ---------------------------------------------------------
  const collections = mergeRows(
    localPayload.collections,
    remotePayload.collections,
    idOf,
    (local, remote): GistSyncCollection => {
      const [winner, loser] = rank(local, remote, (row) => row.updatedAt);
      return {
        id: local.id,
        name: winner.name || loser.name,
        repos: unionIgnoringCase(local.repos, remote.repos),
        updatedAt: winner.updatedAt,
      };
    },
  );
  const removedCollections = mergeTombstones(
    localPayload.removedCollections,
    remotePayload.removedCollections,
  );
  applyTombstones(collections, removedCollections);
  const collectionMemberRemovedAt = removalsInForce(
    cleanMemberRemovals(
      [
        ...(localPayload.collectionMemberRemovedAt ?? []),
        ...(remotePayload.collectionMemberRemovedAt ?? []),
      ],
      toIso,
    ),
    memberRemovalKey,
    [...(localPayload.collections ?? []), ...(remotePayload.collections ?? [])]
      .filter((row) => collections.has(row.id))
      .flatMap((row) =>
        (row.repos ?? []).map((repo) => [memberKey(row.id, repo), row.updatedAt] as const),
      ),
  );
  const removedMembers = new Set(collectionMemberRemovedAt.map(memberRemovalKey));
  if (removedMembers.size > 0) {
    for (const [id, row] of collections) {
      const repos = (row.repos ?? []).filter((repo) => !removedMembers.has(memberKey(id, repo)));
      collections.set(id, { ...row, repos });
    }
  }

  const usageStatus = mergeRows(
    localPayload.usageStatus,
    remotePayload.usageStatus,
    repoKeyOf,
    newestRow,
  );
  const smartLists = mergeGistSmartLists(localPayload.smartLists, remotePayload.smartLists);
  const knownSmartLists = new Set((localPayload.smartLists ?? []).map(idOf));

  const savedViewRows = mergeRows(
    localPayload.savedViews,
    remotePayload.savedViews,
    idOf,
    newestRow,
  );
  const removedSavedViews = mergeTombstones(
    localPayload.removedSavedViews,
    remotePayload.removedSavedViews,
  );
  applyTombstones(savedViewRows, removedSavedViews);
  const savedViews = withUniqueNames(savedViewRows.values());

  // --- taste memory --------------------------------------------------
  const [newerMemory, olderMemory] = rank(
    localPayload.tasteMemory,
    remotePayload.tasteMemory,
    (memory) => memory?.updatedAt,
  );
  const remoteMemoryIsNewer = newerMemory !== localPayload.tasteMemory;
  const preferences = mergeRows(
    localPayload.tasteMemory?.preferences,
    remotePayload.tasteMemory?.preferences,
    // Without an id the label identifies the row; a shared empty key would drop all but one.
    (pref) => (pref.id ? `id:${pref.id}` : `label:${pref.label.toLowerCase()}`),
    (local, remote): GistSyncPreference => {
      const [winner, loser] = remoteMemoryIsNewer ? [remote, local] : [local, remote];
      return {
        id: local.id,
        label: winner.label || loser.label,
        kind: winner.kind,
        keywords: uniqueSorted([...(local.keywords ?? []), ...(remote.keywords ?? [])]),
        enabled: winner.enabled,
        origin: local.origin,
      };
    },
  );

  const payload: GistSyncPayload = {
    schemaVersion: GIST_SYNC_SCHEMA_VERSION,
    updatedAt: newest(localPayload.updatedAt ?? "", remotePayload.updatedAt ?? ""),
    device: localPayload.device || remotePayload.device || "",
    tastemakers: [...tastemakers.values()].sort((a, b) => compare(a.login, b.login)),
    removedTastemakers: [...removedLogins.values()].sort((a, b) => compare(a.login, b.login)),
    excludedTastemakers: Array.from(excluded.values(), ({ login }) => login).sort(compare),
    decisions: [...decisions.values()].sort(byRepoName),
    decisionAnnotations: [...annotations.values()].sort(byRepoName),
    tasteMemory: {
      summary: newerMemory?.summary || olderMemory?.summary || "",
      preferences: [...preferences.values()],
      updatedAt: newerMemory?.updatedAt ?? "",
    },
    collections: [...collections.values()].sort(byId),
    usageStatus: [...usageStatus.values()].sort(byRepoName),
    smartLists,
  };
  if (localPayload.savedViews || remotePayload.savedViews) payload.savedViews = savedViews;
  if (localPayload.starHistory || remotePayload.starHistory) {
    payload.starHistory = cleanStarHistory([
      ...(localPayload.starHistory ?? []),
      ...(remotePayload.starHistory ?? []),
    ]);
  }
  if (removedCollections) payload.removedCollections = removedCollections;
  if (removedSavedViews) payload.removedSavedViews = removedSavedViews;
  if (localPayload.decisionRemovedAt || remotePayload.decisionRemovedAt) {
    payload.decisionRemovedAt = decisionRemovedAt;
  }
  if (localPayload.tagRemovedAt || remotePayload.tagRemovedAt) payload.tagRemovedAt = tagRemovedAt;
  if (localPayload.collectionMemberRemovedAt || remotePayload.collectionMemberRemovedAt) {
    payload.collectionMemberRemovedAt = collectionMemberRemovedAt;
  }
  if (localPayload.curationRules || remotePayload.curationRules) {
    // Keeps the first rule of each id.
    payload.curationRules = normalizeCurationRules([
      ...(localPayload.curationRules ?? []),
      ...(remotePayload.curationRules ?? []),
    ]);
  }

  Object.assign(payload, mergeGistCompanions(localPayload, remotePayload, companions));

  const knownViews = new Set((localPayload.savedViews ?? []).map(idOf));
  return {
    payload,
    diff: {
      addedDecisions: countAdded(localPayload.decisions, decisions, repoKeyOf),
      updatedNotes,
      mergedTags,
      addedTastemakers: countAdded(localPayload.tastemakers, tastemakers, loginKeyOf),
      updatedDecisions,
      addedCollections: countAdded(localPayload.collections, collections, idOf),
      addedSmartLists: smartLists.filter((list) => !knownSmartLists.has(idOf(list))).length,
      addedAnnotations: countAdded(localPayload.decisionAnnotations, annotations, repoKeyOf),
      addedSavedViews: savedViews.filter((view) => !knownViews.has(view.id)).length,
    },
  };
}

/* ------------------------------------------------------------------ *
 * Validation of remote payloads
 * ------------------------------------------------------------------ */

export type GistSyncValidationError =
  | "not_object"
  | "unsupported_schema"
  | "invalid_decisions"
  | "invalid_tastemakers"
  | "invalid_taste_memory"
  | "too_large";

export interface GistSyncValidationResult {
  ok: boolean;
  error?: GistSyncValidationError;
  payload?: GistSyncPayload;
}

/** A device clock may be off by this much; a later date is not believed. */
const MAX_CLOCK_SKEW_MS = 24 * 60 * 60 * 1000;

/**
 * Strict schema validation of a remote payload. A broken structure is
 * rejected so a corrupted gist can never destroy the local state.
 *
 * The result is a copy of the known fields only. Rows with unusable names and
 * keys such as `__proto__` are gone, and a date from the future, which would
 * win every later merge, is replaced by the upload time.
 */
export function validateGistSyncPayload(raw: unknown): GistSyncValidationResult {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "not_object" };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.schemaVersion !== GIST_SYNC_SCHEMA_VERSION) {
    return { ok: false, error: "unsupported_schema" };
  }
  if (!Array.isArray(obj.decisions)) return { ok: false, error: "invalid_decisions" };
  if (!Array.isArray(obj.tastemakers)) return { ok: false, error: "invalid_tastemakers" };
  for (const decision of obj.decisions as unknown[]) {
    if (!decision || typeof decision !== "object") return { ok: false, error: "invalid_decisions" };
    const d = decision as Record<string, unknown>;
    if (typeof d.repo !== "string" || !d.repo) {
      return { ok: false, error: "invalid_decisions" };
    }
    if (d.status !== "keep" && d.status !== "skip") {
      return { ok: false, error: "invalid_decisions" };
    }
    if (typeof d.decidedAt !== "string") return { ok: false, error: "invalid_decisions" };
  }
  if (!obj.tasteMemory || typeof obj.tasteMemory !== "object" || Array.isArray(obj.tasteMemory)) {
    return { ok: false, error: "invalid_taste_memory" };
  }
  const latest = Date.now() + MAX_CLOCK_SKEW_MS;
  const uploadedAt = toIso(obj.updatedAt);
  const updatedAt = timeOf(uploadedAt) <= latest ? uploadedAt : UNKNOWN_DATE;
  return {
    ok: true,
    payload: cleanPayload(obj, updatedAt, (value) => {
      const iso = toIso(value);
      return timeOf(iso) <= latest ? iso : updatedAt;
    }),
  };
}

/* ------------------------------------------------------------------ *
 * GitHub Gist client
 * ------------------------------------------------------------------ */

/**
 * Minimal HTTP port used by the gist client. `HttpPort` from ./ports.ts is
 * structurally compatible (it only narrows the method union).
 */
export interface GistSyncHttpPort {
  request(req: {
    url: string;
    method?: "GET" | "POST" | "PATCH";
    headers?: Record<string, string>;
    body?: string;
    timeoutMs?: number;
    signal?: AbortSignal;
  }): Promise<HttpResponse>;
}

export const GIST_SYNC_ERROR_CODES = {
  /** The token lacks the `gist` scope. */
  missingScope: "gist_sync.missing_scope",
  /** The gist does not exist (or is not visible to this token). */
  notFound: "gist_sync.not_found",
  /** GitHub throttled the request. */
  rateLimit: "gist_sync.rate_limit",
  /** The request never reached GitHub. */
  networkError: "gist_sync.network_error",
  /** The token was rejected (401). */
  unauthorized: "gist_sync.unauthorized",
  /** The remote payload was malformed or exceeded the size limit. */
  invalidPayload: "gist_sync.invalid_payload",
  /** The payload still contained something secret-looking; upload refused. */
  secretDetected: "gist_sync.secret_detected",
  /** The gist is public, or GitHub did not say that it is private. Nothing was written to it. */
  publicGist: "gist_sync.public_gist",
  wrongOwner: "gist_sync.wrong_owner",
} as const;

export type GistSyncErrorCode = (typeof GIST_SYNC_ERROR_CODES)[keyof typeof GIST_SYNC_ERROR_CODES];

export interface GistSyncError {
  code: GistSyncErrorCode;
  message: string;
  status?: number;
}

export interface GistSyncPushOptions {
  ownerId?: number;
  /** Existing gist id; when omitted a new private gist is created. */
  gistId?: string;
  /** GitHub token with the `gist` scope. Never stored in the payload. */
  token?: string;
  /** Description shown in the gist list. */
  description?: string;
  /**
   * Set when `pullFromPrivateGist` has just read this gist, which proves that it is private.
   * Otherwise the push asks GitHub first.
   */
  knownPrivate?: boolean;
}

export interface GistSyncPushResult {
  ownerId?: number;
  ok: boolean;
  gistId?: string;
  url?: string;
  /** Previous revision reported by GitHub after the write, when available. */
  previousVersion?: string;
  error?: GistSyncError;
}

export interface GistSyncPullOptions {
  ownerId?: number;
  gistId: string;
  token?: string;
  /** A validator from a successful pull of this private gist with the same credentials. */
  etag?: string;
}

export interface DiscoveredPrivateSyncGist {
  id: string;
  description: string;
  updatedAt: string;
  createdAt: string;
  filename: string;
}

const GIST_DISCOVERY_MAX_PAGES = 10;

/**
 * Whether GitHub said that the token cannot use gists. Only OAuth and classic tokens have scopes, so
 * a missing header says nothing. Neither does an empty one, unless the token is known to have scopes.
 */
function lacksGistScope(token: string | undefined, header: string | undefined): boolean {
  if (header === undefined) return false;
  const scopes = header.split(",").map((scope) => scope.trim()).filter(Boolean);
  if (scopes.length === 0) return /^(?:gh[op]_|[0-9a-f]{40}$)/.test(token ?? "");
  return !scopes.includes("gist");
}

export type GistAccountResult = { ok: true; id: string } | { ok: false; error: GistSyncError };

/** The account behind a credential, by the number that stays when its login changes. */
export async function readGistAccount(
  http: GistSyncHttpPort,
  options: { token?: string; signal?: AbortSignal } = {},
): Promise<GistAccountResult> {
  let response: HttpResponse;
  try {
    options.signal?.throwIfAborted();
    response = await http.request({
      url: "https://api.github.com/user", method: "GET",
      headers: { ...authHeaders(options.token), "if-none-match": '"asterism-fresh"' },
      timeoutMs: 15_000, signal: options.signal,
    });
    options.signal?.throwIfAborted();
  } catch {
    return failure(GIST_SYNC_ERROR_CODES.networkError, "Could not reach GitHub.");
  }
  const text = asString(response.text);
  const error = httpError(asNumber(response.status), lowerCaseHeaders(response.headers), text, "reading");
  if (error) return { ok: false, error };
  const id = parseObject(text)?.id;
  return typeof id === "number" && Number.isSafeInteger(id) && id > 0
    ? { ok: true, id: String(id) }
    : failure(invalidPayload, "GitHub did not say which account this is.", response.status);
}

function hasNextGistPage(link: string | undefined): boolean {
  for (const [, params] of (link ?? "").matchAll(/<[^<>]*>([^<]*)/g)) {
    const rel = /;\s*rel\s*=\s*(?:"([^"]*)"|([^\s;,"]+))/i.exec(params);
    if ((rel?.[1] ?? rel?.[2] ?? "").toLowerCase().split(/\s+/).includes("next")) return true;
  }
  return false;
}

/** Lists only private Gists containing Asterism's sync file using a bounded set of API pages. */
export async function discoverPrivateSyncGists(options: {
  ownerId?: number;
  token?: string;
  /** A trusted app port may inject local GitHub credentials when no token is passed. */
  http?: GistSyncHttpPort;
  /** Alternate transport, which may supply authentication itself. */
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}): Promise<DiscoveredPrivateSyncGist[]> {
  const token = options.token?.trim();
  if (!token && !options.http && !options.fetchImpl) {
    throw toError(GIST_SYNC_ERROR_CODES.unauthorized, "A GitHub token is required.");
  }
  const headers = authHeaders(token);
  const candidates = new Map<string, DiscoveredPrivateSyncGist>();
  for (let page = 1; page <= GIST_DISCOVERY_MAX_PAGES; page++) {
    // Read the continuation flag only. Never send credentials to a URL from a response header.
    const base = GIST_SYNC_API_URL + "?per_page=100";
    const url = page === 1 ? base : base + "&page=" + page;
    let response: HttpResponse;
    try {
      options.signal?.throwIfAborted();
      if (options.http) {
        response = await options.http.request({
          url, method: "GET", headers, timeoutMs: 15_000, signal: options.signal,
        });
      } else {
        const fetcher = options.fetchImpl ?? globalThis.fetch;
        const raw = await fetcher(url, { method: "GET", headers, signal: options.signal, redirect: "error" });
        response = {
          status: raw.status,
          headers: Object.fromEntries(raw.headers.entries()),
          text: await raw.text(),
        };
      }
      options.signal?.throwIfAborted();
    } catch {
      throw toError(GIST_SYNC_ERROR_CODES.networkError, "Could not reach GitHub while searching private Gists.");
    }
    const received = lowerCaseHeaders(response.headers);
    const error = httpError(response.status, received, response.text, "reading");
    if (error) throw error;
    if (lacksGistScope(token, received["x-oauth-scopes"])) {
      throw toError(GIST_SYNC_ERROR_CODES.missingScope, "GitHub did not grant the 'gist' scope.");
    }
    const rows = parseObject(response.text);
    if (!Array.isArray(rows)) {
      throw toError(invalidPayload, "GitHub returned an invalid Gist list.", response.status);
    }
    for (const row of rows) {
      if (!row || typeof row !== "object" || row.public !== false) continue;
      if (options.ownerId !== undefined && row.owner?.id !== options.ownerId) continue;
      const id = asString(row.id);
      if (!/^[A-Za-z0-9-]{1,64}$/.test(id) || candidates.has(id)) continue;
      const file = row.files?.[GIST_SYNC_FILENAME];
      if (!file || typeof file !== "object") continue;
      candidates.set(id, {
        id,
        description: asString(row.description),
        updatedAt: asString(row.updated_at),
        createdAt: asString(row.created_at),
        filename: GIST_SYNC_FILENAME,
      });
    }
    if (!hasNextGistPage(received.link)) {
      return [...candidates.values()].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    }
  }
  throw toError(invalidPayload, "GitHub Gist discovery reached its page limit before the search was complete.");
}

export type GistSyncPullResult =
  | { ok: true; payload: GistSyncPayload; etag?: string; version?: string; notModified?: false; error?: never }
  | { ok: true; notModified: true; etag: string; payload?: never; version?: never; error?: never }
  | { ok: false; error: GistSyncError; payload?: never; etag?: never; notModified?: never };

function authHeaders(token?: string): Record<string, string> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
  };
  if (token && token.trim()) headers.authorization = `Bearer ${token.trim()}`;
  return headers;
}

function lowerCaseHeaders(headers: HttpResponse["headers"]): Record<string, string> {
  return Object.fromEntries(Object.entries(headers ?? {}).map(([key, value]) => [key.toLowerCase(), value]));
}

function isRateLimited(status: number, headers: Record<string, string>, body: string): boolean {
  if (status === 429) return true;
  if (status !== 403) return false;
  const remaining = headers["x-ratelimit-remaining"];
  if (remaining !== undefined && Number(remaining) <= 0) return true;
  return /rate limit|abuse detection|secondary rate/i.test(body);
}

function toError(code: GistSyncErrorCode, message: string, status?: number): GistSyncError {
  return status === undefined ? { code, message } : { code, message, status };
}

function failure(
  code: GistSyncErrorCode,
  message: string,
  status?: number,
): { ok: false; error: GistSyncError } {
  return { ok: false, error: toError(code, message, status) };
}

const { invalidPayload } = GIST_SYNC_ERROR_CODES;

/** Null for a success status. Only failures worth retrying become `networkError`. */
function httpError(
  status: number,
  headers: Record<string, string>,
  body: string,
  action: "reading" | "writing",
): GistSyncError | null {
  if (status >= 200 && status < 300) return null;
  if (status === 401) {
    return toError(
      GIST_SYNC_ERROR_CODES.unauthorized,
      "GitHub rejected the token (401). Check that the token is valid.",
      status,
    );
  }
  if (isRateLimited(status, headers, body)) {
    return toError(
      GIST_SYNC_ERROR_CODES.rateLimit,
      "GitHub rate limit reached. Try again later.",
      status,
    );
  }
  if (status === 403) {
    return toError(
      GIST_SYNC_ERROR_CODES.missingScope,
      "GitHub denied access. The token is probably missing the 'gist' scope; re-authorize with gist access.",
      status,
    );
  }
  if (status === 404 || status === 410) {
    return toError(
      GIST_SYNC_ERROR_CODES.notFound,
      "Gist not found. It may have been deleted or the token cannot see it.",
      status,
    );
  }
  if (status >= 400 && status < 500 && status !== 408) {
    return toError(
      invalidPayload,
      `GitHub refused the request (HTTP ${status}) while ${action} the gist. Trying again will not help.`,
      status,
    );
  }
  return toError(
    GIST_SYNC_ERROR_CODES.networkError,
    `GitHub returned HTTP ${status} while ${action} the gist.`,
    status,
  );
}

type SendResult =
  | { ok: true; status: number; text: string; etag?: string }
  | { ok: false; error: GistSyncError };

/** Only accept a single entity tag. A wildcard or a list could validate another representation. */
export function isGistSyncETag(value: unknown): value is string {
  return typeof value === "string" && value.length <= 1024 && /^(?:W\/)?"[\x21\x23-\x7e]*"$/.test(value);
}

/**
 * True for the addresses this module may call with a token: the list of gists and a single gist.
 * The raw text is matched, so other hosts, ports, credentials, queries and traversal never qualify.
 */
export function isGistApiUrl(url: string): boolean {
  return /^https:\/\/api\.github\.com\/gists(?:\/[A-Za-z0-9-]{1,64})?$/.test(url);
}

/** Sends one request; every failure, including a malformed response object, becomes an error value. */
async function send(
  http: GistSyncHttpPort,
  req: Parameters<GistSyncHttpPort["request"]>[0],
  action: "reading" | "writing",
): Promise<SendResult> {
  // The last look before the network: a token or a body for any other address is a bug.
  if ((req.headers || req.body) && !isGistApiUrl(req.url)) {
    return failure(GIST_SYNC_ERROR_CODES.networkError, "Refused: not the GitHub gist API.");
  }
  try {
    const response = await http.request(req);
    const headers = lowerCaseHeaders(response.headers);
    if (response.status === 304 && req.method === "GET" && isGistSyncETag(req.headers?.["if-none-match"])) {
      return { ok: true, status: 304, text: "" };
    }
    const text = asString(response.text);
    const error = httpError(asNumber(response.status), headers, text, action);
    return error ? { ok: false, error } : {
      ok: true, status: response.status, text, etag: isGistSyncETag(headers.etag) ? headers.etag : undefined,
    };
  } catch {
    // Transport errors can quote caller credentials or the upload body.
    return failure(GIST_SYNC_ERROR_CODES.networkError, "Could not reach GitHub.");
  }
}

/** Null when the id could change which endpoint is called; an empty one would list all gists. */
function gistUrl(gistId: string): string | null {
  if (!/^[A-Za-z0-9-]{1,64}$/.test(gistId)) return null;
  return `${GIST_SYNC_API_URL}/${gistId}`;
}

/**
 * The gist id in what a user pastes: the id itself, or the address of a gist on github.com with or
 * without the owner, a revision or a file anchor. Null for everything else, also for other hosts.
 */
export function parseGistReference(input: string): string | null {
  const text = input.trim();
  if (GIST_ID_RE.test(text)) return text;
  let url: URL;
  try {
    url = new URL(/^gist\.github\.com\//i.test(text) ? `https://${text}` : text);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.port || url.username || url.password) return null;
  const parts = url.pathname.split("/").filter(Boolean);
  let id: string | undefined;
  if (url.hostname === "api.github.com") id = parts[0] === "gists" ? parts[1] : undefined;
  else if (url.hostname === "gist.github.com") {
    // Alone, a word can also be the name of a user. Ids consist of hexadecimal digits.
    id = /^[0-9a-f]{6,64}(?:\.git)?$/i.test(parts[0] ?? "") ? parts[0] : parts[1];
  }
  id = id?.replace(/\.git$/, "");
  return id && GIST_ID_RE.test(id) ? id : null;
}

const MALFORMED_ID = "The gist id is malformed.";
const TOO_LARGE = `The remote payload exceeds ${GIST_SYNC_MAX_REMOTE_BYTES} bytes; refused.`;

function parseObject(text: string): Record<string, unknown> | null {
  try {
    // Editors on Windows may add a byte order mark.
    const value: unknown = JSON.parse(text.replace(/^\ufeff/, ""));
    return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function gistRevision(gist: Record<string, unknown>, index: number): string | undefined {
  const history = Array.isArray(gist.history) ? gist.history : [];
  const version = asString(asRows([history[index]])[0]?.version);
  return /^[a-f0-9]{1,64}$/i.test(version) ? version : undefined;
}

type ReadGistResult =
  | { ok: true; gist: Record<string, unknown>; status: number; etag?: string; notModified?: false }
  | { ok: true; notModified: true; etag: string }
  | { ok: false; error: GistSyncError };

/** Reads a gist and refuses it unless GitHub says that it is private. */
async function readPrivateGist(
  http: GistSyncHttpPort,
  url: string,
  token: string | undefined,
  etag?: string,
  ownerId?: number,
): Promise<ReadGistResult> {
  const headers = authHeaders(token);
  const validator = isGistSyncETag(etag) ? etag : undefined;
  if (validator) headers["if-none-match"] = validator;
  const received = await send(http, { url, method: "GET", headers, timeoutMs: 15_000 }, "reading");
  if (!received.ok) return received;
  const { status } = received;
  if (status === 304 && validator) return { ok: true, notModified: true, etag: validator };
  if (received.text.length > MAX_RESPONSE_CHARS) return failure(invalidPayload, TOO_LARGE, status);
  const gist = parseObject(received.text);
  if (!gist) return failure(invalidPayload, "The gist response was not valid JSON.", status);
  if (ownerId !== undefined && asRows([gist.owner])[0]?.id !== ownerId) {
    return failure(GIST_SYNC_ERROR_CODES.wrongOwner, "GitHub did not confirm that this account owns the Gist.", status);
  }
  if (gist.public !== false) {
    // Its id would be stored, and the next upload would publish the user's notes.
    return failure(
      GIST_SYNC_ERROR_CODES.publicGist,
      gist.public === true
        ? "This gist is public. Only private gists can be synced."
        : "GitHub did not say whether this gist is private or public; refused.",
      status,
    );
  }
  return { ok: true, gist, status, etag: received.etag };
}

/**
 * Uploads the payload to a **private** gist. `public: false` is always sent;
 * there is no code path that can create a public gist. GitHub ignores that field when it updates a
 * gist, so an existing one must be known to be private before anything is written to it.
 */
export async function pushToPrivateGist(
  http: GistSyncHttpPort,
  payload: GistSyncPayload,
  options: GistSyncPushOptions = {},
): Promise<GistSyncPushResult> {
  const secretPaths = scanForSecrets(payload);
  if (secretPaths.length > 0) {
    const shown = secretPaths.slice(0, 5).join(", ") + (secretPaths.length > 5 ? ", ..." : "");
    return failure(
      GIST_SYNC_ERROR_CODES.secretDetected,
      `Refusing to upload: payload still contains credential-like values or local paths at ${shown}`,
    );
  }

  const url = options.gistId ? gistUrl(options.gistId) : GIST_SYNC_API_URL;
  if (!url) return failure(GIST_SYNC_ERROR_CODES.notFound, MALFORMED_ID);

  // Copied field by field, so that nothing a caller added to the object is uploaded. Compact,
  // because GitHub and the desktop bridge limit the size.
  const content = JSON.stringify(
    cleanPayload(payload as unknown as Record<string, unknown>, toIso(payload.updatedAt)),
  );
  if (utf8Bytes(content) > GIST_SYNC_MAX_REMOTE_BYTES) {
    return failure(
      invalidPayload,
      `The sync data exceeds ${GIST_SYNC_MAX_REMOTE_BYTES} bytes and could not be downloaded again; not uploaded.`,
    );
  }
  const description = cleanText(options.description ?? "Asterism private sync");
  // The token in use is known exactly, so it is found even when its format is not.
  const token = options.token?.trim() ?? "";
  if (token.length >= 16 && fold(content + description).text.includes(token)) {
    return failure(
      GIST_SYNC_ERROR_CODES.secretDetected,
      "Refusing to upload: the data contains the GitHub token in use.",
    );
  }

  if (options.gistId && !options.knownPrivate) {
    const target = await readPrivateGist(http, url, options.token, undefined, options.ownerId);
    if (!target.ok) return target;
  }

  const sent = await send(
    http,
    {
      url,
      method: options.gistId ? "PATCH" : "POST",
      timeoutMs: 15_000,
      headers: authHeaders(options.token),
      body: JSON.stringify({
        description,
        public: false,
        files: { [GIST_SYNC_FILENAME]: { content } },
      }),
    },
    "writing",
  );
  if (!sent.ok) return sent;

  // An update without a parseable body still means the write succeeded.
  const gist = parseObject(sent.text) ?? {};
  const gistId = asString(gist.id) || options.gistId;
  if (!gistId) {
    return failure(invalidPayload, "GitHub did not return the id of the new gist.", sent.status);
  }
  if (gist.public === true) {
    // Made public between the check and the upload.
    return failure(
      GIST_SYNC_ERROR_CODES.publicGist,
      `Gist ${gistId} is public, so the uploaded data is visible to everyone. Delete it and sync to a new private gist.`,
      sent.status,
    );
  }
  if (options.ownerId !== undefined && (
    asRows([gist.owner])[0]?.id !== options.ownerId || gist.public !== false ||
    asString(gist.id) !== gistId || (options.gistId !== undefined && gistId !== options.gistId)
  )) {
    return failure(GIST_SYNC_ERROR_CODES.wrongOwner, "GitHub did not confirm the owner of the written Gist.", sent.status);
  }
  const htmlUrl = asString(gist.html_url);
  const previousVersion = gistRevision(gist, 1);
  return { ok: true, gistId, ownerId: options.ownerId, url: htmlUrl || undefined, ...(previousVersion && { previousVersion }) };
}

/** The download address of a file GitHub truncated, or null if it is not GitHub's. */
function rawFileUrl(value: unknown): string | null {
  try {
    const url = new URL(asString(value));
    const trusted =
      url.protocol === "https:" && url.host === GIST_RAW_HOST && !url.username && !url.password;
    return trusted ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * Downloads the private gist payload and validates it strictly.
 * Malformed or oversized payloads are rejected, never applied.
 */
export async function pullFromPrivateGist(
  http: GistSyncHttpPort,
  options: GistSyncPullOptions,
): Promise<GistSyncPullResult> {
  const url = gistUrl(options.gistId);
  if (!url) return failure(GIST_SYNC_ERROR_CODES.notFound, MALFORMED_ID);
  const received = await readPrivateGist(http, url, options.token, options.etag, options.ownerId);
  if (!received.ok) return received;
  if (received.notModified) return received;
  const { gist, status, etag } = received;
  if (options.ownerId !== undefined && gist.id !== options.gistId) {
    return failure(GIST_SYNC_ERROR_CODES.wrongOwner, "GitHub returned a different Gist.", status);
  }

  const files = asRows([gist.files])[0] ?? {};
  const file = asRows([files[GIST_SYNC_FILENAME]])[0];
  if (!file || (typeof file.content !== "string" && file.truncated !== true)) {
    return failure(invalidPayload, `The gist does not contain ${GIST_SYNC_FILENAME}.`, status);
  }
  if (asNumber(file.size) > GIST_SYNC_MAX_REMOTE_BYTES) {
    return failure(invalidPayload, TOO_LARGE, status);
  }

  let content = asString(file.content);
  if (file.truncated === true) {
    const rawUrl = rawFileUrl(file.raw_url);
    if (!rawUrl) {
      return failure(
        invalidPayload,
        "GitHub truncated the sync file and gave no usable download address.",
        status,
      );
    }
    // The address itself grants access; the token is not for this host.
    const full = await send(http, { url: rawUrl, method: "GET", timeoutMs: 15_000 }, "reading");
    if (!full.ok) return full;
    content = full.text;
  }
  if (utf8Bytes(content) > GIST_SYNC_MAX_REMOTE_BYTES) {
    return failure(invalidPayload, TOO_LARGE, status);
  }

  const remote = parseObject(content);
  if (!remote) return failure(invalidPayload, "The remote sync file was not valid JSON.", status);
  const validation = validateGistSyncPayload(remote);
  if (!validation.ok || !validation.payload) {
    const isNewer =
      validation.error === "unsupported_schema" &&
      asNumber(remote.schemaVersion) > GIST_SYNC_SCHEMA_VERSION;
    return failure(
      invalidPayload,
      isNewer
        ? "The remote sync file was written by a newer version of Asterism (unsupported_schema). Update this device first."
        : `The remote sync file failed schema validation (${validation.error ?? "unknown"}).`,
      status,
    );
  }
  const version = gistRevision(gist, 0);
  return { ok: true, payload: validation.payload, ...(etag && { etag }), ...(version && { version }) };
}
