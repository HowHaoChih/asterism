/**
 * Portable curation bundle engine (`asterism.pack.v1`).
 *
 * A "bundle" is what a curator shares when they want other people to adopt the
 * same picks: one JSON document (machine readable) or one Markdown document
 * (paste it into a README, a Discussion or a blog post).
 *
 * The module is pure TypeScript: no DOM, no I/O, no network. Every entry point
 * is a total function that never throws, because the input is attacker
 * controlled - somebody else's bundle.
 *
 * Two rules drive the whole design:
 * - Nothing private leaves. Only an explicit field whitelist is exported, and
 *   every public text is scanned for credential shapes before it is written.
 * - Nothing hostile is imported. The parser rejects unknown schemas, caps the
 *   payload size, validates every `owner/repo`, and reads own properties only,
 *   so a `__proto__` payload cannot reach `Object.prototype`.
 */

/** The only schema this module reads or writes. */
export const COLLECTION_BUNDLE_SCHEMA = "asterism.pack.v1";

/** Largest accepted payload: 2 MiB of UTF-8. Bigger bundles are refused. */
export const MAX_BUNDLE_BYTES = 2 * 1024 * 1024;

/** Largest number of repositories one bundle may carry. */
export const MAX_BUNDLE_ITEMS = 500;

/** What a masked credential looks like in an exported bundle. */
export const COLLECTION_BUNDLE_REDACTED = "[REDACTED]";

/** One repository inside a bundle. Only these fields are ever exported. */
export interface CollectionBundleItem {
  /** `owner/repo`. */
  fullName: string;
  description?: string;
  language?: string;
  topics?: string[];
  /** A public recommendation note. */
  curatorPitch?: string;
}

/** The shareable document. */
export interface CollectionBundleV1 {
  schema: "asterism.pack.v1";
  title: string;
  summary?: string;
  /** Omitted when the curator wants to stay anonymous. */
  curatorHandle?: string;
  /** ISO 8601 timestamp. */
  createdAt: string;
  items: CollectionBundleItem[];
}

/** What an import tells the reader before anything is written. */
export interface CollectionBundlePreview {
  ok: true;
  bundle: CollectionBundleV1;
  stats: {
    /** Valid, de-duplicated repositories carried by the bundle. */
    totalValid: number;
    newCount: number;
    alreadyOwnedCount: number;
    /** Entries left out: malformed, or beyond `MAX_BUNDLE_ITEMS`. */
    droppedInvalidCount: number;
    /** Entries that repeated an earlier repository, case-insensitively. */
    duplicateCount: number;
  };
  newItems: CollectionBundleItem[];
  alreadyOwnedItems: CollectionBundleItem[];
}

/** Why an import was refused. */
export interface CollectionBundleError {
  ok: false;
  code: "too_large" | "invalid_json" | "unsupported_schema" | "empty_items" | "invalid_structure";
  message: string;
}

/** Input of {@link buildCollectionBundle}. */
export interface BuildCollectionBundleInput {
  title: string;
  summary?: string;
  /** The curator's login, published only when `includeCuratorHandle` allows it. */
  curatorHandle?: string;
  /** Default: true. Set to false to publish an anonymous bundle. */
  includeCuratorHandle?: boolean;
  /** ISO 8601 timestamp. Default: now. */
  createdAt?: string;
  items: readonly CollectionBundleItem[];
}

/* ------------------------------------------------------------------ *
 * Limits
 * ------------------------------------------------------------------ */

const MAX_TITLE_LENGTH = 120;
const MAX_SUMMARY_LENGTH = 500;
const MAX_DESCRIPTION_LENGTH = 300;
const MAX_LANGUAGE_LENGTH = 50;
const MAX_TOPIC_LENGTH = 50;
const MAX_TOPICS = 10;
const MAX_PITCH_LENGTH = 280;
const MAX_HANDLE_LENGTH = 39;

/* ------------------------------------------------------------------ *
 * Credential redaction
 * ------------------------------------------------------------------ */

/**
 * Token shapes that must never reach a shared document. The lookbehind keeps
 * `sk-` from firing inside an ordinary word, and every pattern is long enough
 * that a false positive costs one word while a miss costs a credential.
 */
const SECRET_PATTERNS: readonly RegExp[] = [
  /gh[pousr]_[A-Za-z0-9]{16,}/g,
  /github_pat_[A-Za-z0-9_]{20,}/g,
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{12,}/g,
  /AIza[0-9A-Za-z_-]{20,}/g,
  /AKIA[0-9A-Z]{12,}/g,
  /(?<![A-Za-z0-9])Bearer\s+[A-Za-z0-9._~+/=-]{10,}/gi,
];

/** Replaces every known credential shape with {@link COLLECTION_BUNDLE_REDACTED}. */
export function redactCollectionBundleSecrets(text: string): string {
  let out = text;
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, COLLECTION_BUNDLE_REDACTED);
  return out;
}

/* ------------------------------------------------------------------ *
 * Text sanitation
 * ------------------------------------------------------------------ */

/**
 * Control characters, zero-width characters and bidi overrides. They hide a
 * token or reorder a line, so they never survive into a shared document.
 */
const INVISIBLE_CHARS =
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]/g;

/** The same set, without the global flag: `.test()` on a global regex keeps state. */
const INVISIBLE_CHARS_TEST =
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]/;

/**
 * Turns any value into safe public text: credential shapes masked, invisible
 * characters dropped, newlines folded to spaces, length capped.
 */
export function sanitizeCollectionBundleText(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return "";
  // Redact first, drop invisibles second, redact again: stripping a zero-width
  // character can glue two halves of a token back together.
  let text = redactCollectionBundleSecrets(value);
  text = text.replace(INVISIBLE_CHARS, "");
  text = redactCollectionBundleSecrets(text);
  text = text.replace(/\s+/g, " ").trim();
  if (text.length === 0) return "";
  if (text.length <= maxLength) return text;
  const chars = Array.from(text);
  if (chars.length <= maxLength) return text;
  return `${chars.slice(0, Math.max(1, maxLength - 1)).join("").trimEnd()}…`;
}

/** A login, or nothing. Anything that is not a GitHub-shaped handle is dropped. */
function sanitizeHandle(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = redactCollectionBundleSecrets(value).replace(INVISIBLE_CHARS, "").trim();
  if (text.length === 0 || text.length > MAX_HANDLE_LENGTH) return undefined;
  return /^[A-Za-z0-9](?:[A-Za-z0-9-]*)$/.test(text) ? text : undefined;
}

/* ------------------------------------------------------------------ *
 * Repository names
 * ------------------------------------------------------------------ */

/** GitHub owners: letters, digits and dashes, never leading or trailing. */
const OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;

/** Repository names: no leading dot (that would hide `.git`), no spaces. */
const REPO_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$/;

/**
 * Whether a string is a usable `owner/repo`. Path traversal, reserved names,
 * whitespace and control characters are all refused.
 */
export function isValidRepoFullName(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > 140) return false;
  if (value !== value.trim()) return false;
  if (INVISIBLE_CHARS_TEST.test(value)) return false;
  const slash = value.indexOf("/");
  if (slash <= 0 || slash !== value.lastIndexOf("/")) return false;
  const owner = value.slice(0, slash);
  const repo = value.slice(slash + 1);
  if (!OWNER_PATTERN.test(owner)) return false;
  if (!REPO_PATTERN.test(repo)) return false;
  if (repo === "." || repo === ".." || repo.includes("..")) return false;
  return true;
}

/* ------------------------------------------------------------------ *
 * Items
 * ------------------------------------------------------------------ */

/** Keys that must never be read from, or written to, a bundle item. */
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/** Private fields a curator may have locally; they are never exported. */
const PRIVATE_FIELDS = [
  "note",
  "notes",
  "privateNote",
  "private",
  "memo",
  "stars",
  "stargazers",
  "url",
  "htmlUrl",
  "owner",
  "repo",
  "collections",
  "savedAt",
  "tags",
  "watchers",
  "fork",
];

/**
 * Removes any private field that somehow reached the item. The export only ever
 * sets whitelisted keys, so this is a belt-and-braces guarantee that a private
 * note can never leave the machine.
 */
function stripPrivateFields(item: CollectionBundleItem): CollectionBundleItem {
  for (const key of PRIVATE_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(item, key)) {
      delete (item as unknown as Record<string, unknown>)[key];
    }
  }
  return item;
}

/** Reads an own property only, so an inherited or polluted value is ignored. */
function ownValue(source: Record<string, unknown>, key: string): unknown {
  if (FORBIDDEN_KEYS.has(key)) return undefined;
  if (!Object.prototype.hasOwnProperty.call(source, key)) return undefined;
  return source[key];
}

/** A plain data object: not an array, not null, and not an exotic prototype. */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** Normalizes one entry of unknown shape into a safe bundle item. */
function normalizeItem(raw: unknown): CollectionBundleItem | null {
  if (!isPlainObject(raw)) return null;
  const fullName = ownValue(raw, "fullName");
  if (!isValidRepoFullName(fullName)) return null;
  const item: CollectionBundleItem = { fullName };
  const description = sanitizeCollectionBundleText(ownValue(raw, "description"), MAX_DESCRIPTION_LENGTH);
  if (description) item.description = description;
  const language = sanitizeCollectionBundleText(ownValue(raw, "language"), MAX_LANGUAGE_LENGTH);
  if (language) item.language = language;
  const pitch = sanitizeCollectionBundleText(ownValue(raw, "curatorPitch"), MAX_PITCH_LENGTH);
  if (pitch) item.curatorPitch = pitch;
  const topics = ownValue(raw, "topics");
  if (Array.isArray(topics)) {
    const seen = new Set<string>();
    const clean: string[] = [];
    for (const topic of topics) {
      if (clean.length >= MAX_TOPICS) break;
      const text = sanitizeCollectionBundleText(topic, MAX_TOPIC_LENGTH);
      if (!text) continue;
      const key = text.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      clean.push(text);
    }
    if (clean.length > 0) item.topics = clean;
  }
  return stripPrivateFields(item);
}

interface NormalizeOutcome {
  items: CollectionBundleItem[];
  invalidCount: number;
  duplicateCount: number;
  overflowCount: number;
}

/**
 * Normalizes, de-duplicates (case-insensitively) and caps a list of entries.
 * The first occurrence of a repository wins, so the export order is stable.
 */
function normalizeItems(input: readonly unknown[], limit: number): NormalizeOutcome {
  const items: CollectionBundleItem[] = [];
  const seen = new Set<string>();
  let invalidCount = 0;
  let duplicateCount = 0;
  let overflowCount = 0;
  for (const raw of input) {
    const item = normalizeItem(raw);
    if (!item) {
      invalidCount += 1;
      continue;
    }
    const key = item.fullName.toLowerCase();
    if (seen.has(key)) {
      duplicateCount += 1;
      continue;
    }
    seen.add(key);
    if (items.length >= limit) {
      overflowCount += 1;
      continue;
    }
    items.push(item);
  }
  return { items, invalidCount, duplicateCount, overflowCount };
}

/* ------------------------------------------------------------------ *
 * Bundles
 * ------------------------------------------------------------------ */

/** An ISO 8601 timestamp, or the current one. */
function normalizeTimestamp(value: unknown): string {
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) return new Date(parsed).toISOString();
  }
  return new Date().toISOString();
}

/**
 * Builds a shareable bundle: fields are whitelisted, text is sanitized,
 * repositories are de-duplicated and capped, and credentials are masked.
 */
export function buildCollectionBundle(input: BuildCollectionBundleInput): CollectionBundleV1 {
  const source = (input ?? {}) as BuildCollectionBundleInput;
  const title = sanitizeCollectionBundleText(source.title, MAX_TITLE_LENGTH) || "Untitled Collection";
  const summary = sanitizeCollectionBundleText(source.summary, MAX_SUMMARY_LENGTH);
  const handle = sanitizeHandle(source.curatorHandle);
  const includeHandle = source.includeCuratorHandle !== false;
  const createdAt = normalizeTimestamp(source.createdAt);
  const rawItems = Array.isArray(source.items) ? source.items : [];
  const { items } = normalizeItems(rawItems, MAX_BUNDLE_ITEMS);
  return {
    schema: COLLECTION_BUNDLE_SCHEMA,
    title,
    ...(summary ? { summary } : {}),
    ...(includeHandle && handle ? { curatorHandle: handle } : {}),
    createdAt,
    items,
  };
}

/** Re-sanitizes an existing bundle, so a serializer can never leak a secret. */
function normalizeBundle(bundle: CollectionBundleV1): CollectionBundleV1 {
  const source = (bundle ?? {}) as CollectionBundleV1;
  return buildCollectionBundle({
    title: source.title,
    summary: source.summary,
    curatorHandle: source.curatorHandle,
    includeCuratorHandle: source.curatorHandle !== undefined,
    createdAt: source.createdAt,
    items: Array.isArray(source.items) ? source.items : [],
  });
}

/* ------------------------------------------------------------------ *
 * Serialization
 * ------------------------------------------------------------------ */

/** The canonical JSON form: two-space indent, one trailing newline. */
export function serializeCollectionBundleJson(bundle: CollectionBundleV1): string {
  return `${JSON.stringify(normalizeBundle(bundle), null, 2)}\n`;
}

/**
 * Escapes text for a Markdown paragraph: HTML first, then the Markdown
 * characters that could open a link, an image, a list or a heading.
 */
function escapeMarkdownInline(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/([\\`*\[\]_~|])/g, "\\$1")
    .replace(/^(\s*)(#{1,6}\s)/gm, "$1\\$2")
    .replace(/^(\s*)([-+*]\s)/gm, "$1\\$2")
    .replace(/^(\s*)(\d+)([.)])/gm, "$1$2\\$3")
    .replace(/^(\s*)>/gm, "$1\\>")
    // The redaction marker is our own text, not user text: keep it readable.
    .replace(/\\\[REDACTED\\\]/g, "[REDACTED]");
}

/**
 * Neutralizes a dangerous URL scheme. The colon becomes an HTML entity, so the
 * text still reads like `javascript:` but no link parser can pick it up.
 */
function neutralizeDangerousSchemes(text: string): string {
  return text.replace(/\b(javascript|data|vbscript|file):/gi, "$1&#58;");
}

/** The public page of a repository. Built from a validated name, never from input. */
function repoUrl(fullName: string): string {
  return `https://github.com/${fullName}`;
}

/**
 * The Markdown form: a title, an optional summary, a curator line and one list
 * entry per repository. Ready to paste into a README or a Discussion.
 */
export function serializeCollectionBundleMarkdown(bundle: CollectionBundleV1): string {
  const safe = normalizeBundle(bundle);
  const lines: string[] = [];
  lines.push(`# ${neutralizeDangerousSchemes(escapeMarkdownInline(safe.title))}`);
  lines.push("");
  if (safe.summary) {
    lines.push(neutralizeDangerousSchemes(escapeMarkdownInline(safe.summary)));
    lines.push("");
  }
  const meta: string[] = [];
  if (safe.curatorHandle) meta.push(`Curated by @${escapeMarkdownInline(safe.curatorHandle)}`);
  meta.push(`${safe.items.length} ${safe.items.length === 1 ? "repository" : "repositories"}`);
  meta.push(safe.createdAt.slice(0, 10));
  lines.push(meta.join(" · "));
  lines.push("");
  for (const item of safe.items) {
    lines.push(
      `- [${escapeMarkdownInline(item.fullName)}](${repoUrl(item.fullName)})${
        item.description ? ` - ${neutralizeDangerousSchemes(escapeMarkdownInline(item.description))}` : ""
      }`,
    );
    if (item.curatorPitch) {
      lines.push(`  > ${neutralizeDangerousSchemes(escapeMarkdownInline(item.curatorPitch))}`);
    }
    if (item.topics && item.topics.length > 0) {
      const topics = item.topics.map((topic) => escapeMarkdownInline(topic)).join(", ");
      lines.push(`  Topics: ${topics}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

/* ------------------------------------------------------------------ *
 * Import
 * ------------------------------------------------------------------ */

/** UTF-8 size of a string, without allocating a buffer twice. */
function utf8ByteLength(text: string): number {
  // One UTF-16 code unit is at least one byte, so the cheap check is safe.
  if (text.length > MAX_BUNDLE_BYTES) return text.length;
  return new TextEncoder().encode(text).length;
}

/** The lowercase names the reader already owns. */
function toOwnedSet(value: ReadonlySet<string> | readonly string[] | undefined): Set<string> {
  const set = new Set<string>();
  if (!value) return set;
  const values: readonly unknown[] = value instanceof Set ? [...value] : Array.isArray(value) ? value : [];
  for (const entry of values) {
    if (typeof entry !== "string") continue;
    const text = entry.trim().toLowerCase();
    if (text) set.add(text);
  }
  return set;
}

function failure(code: CollectionBundleError["code"], message: string): CollectionBundleError {
  return { ok: false, code, message };
}

/**
 * Parses somebody else's bundle and tells the reader what would happen if they
 * imported it. Never throws: every failure comes back as a typed error.
 */
export function parseAndPreviewCollectionBundle(
  rawJson: string,
  existingFullNames?: ReadonlySet<string> | readonly string[],
): CollectionBundlePreview | CollectionBundleError {
  try {
    if (typeof rawJson !== "string") {
      return failure("invalid_json", "Bundle payload must be a string.");
    }
    if (utf8ByteLength(rawJson) > MAX_BUNDLE_BYTES) {
      return failure(
        "too_large",
        `Bundle payload exceeds the ${MAX_BUNDLE_BYTES} byte limit.`,
      );
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      return failure("invalid_json", "Bundle payload is not valid JSON.");
    }
    if (!isPlainObject(parsed)) {
      return failure("invalid_structure", "Bundle payload must be a JSON object.");
    }
    const schema = ownValue(parsed, "schema");
    if (typeof schema !== "string") {
      return failure("invalid_structure", "Bundle payload has no schema field.");
    }
    if (schema !== COLLECTION_BUNDLE_SCHEMA) {
      return failure("unsupported_schema", `Unsupported bundle schema: ${schema}.`);
    }
    const rawItems = ownValue(parsed, "items");
    if (!Array.isArray(rawItems)) {
      return failure("invalid_structure", "Bundle items must be an array.");
    }
    if (rawItems.length === 0) {
      return failure("empty_items", "Bundle carries no repository.");
    }
    const { items, invalidCount, duplicateCount, overflowCount } = normalizeItems(
      rawItems,
      MAX_BUNDLE_ITEMS,
    );
    if (items.length === 0) {
      return failure("empty_items", "Bundle carries no valid repository.");
    }
    const title = sanitizeCollectionBundleText(ownValue(parsed, "title"), MAX_TITLE_LENGTH);
    const summary = sanitizeCollectionBundleText(ownValue(parsed, "summary"), MAX_SUMMARY_LENGTH);
    const handle = sanitizeHandle(ownValue(parsed, "curatorHandle"));
    const bundle: CollectionBundleV1 = {
      schema: COLLECTION_BUNDLE_SCHEMA,
      title: title || "Untitled Collection",
      ...(summary ? { summary } : {}),
      ...(handle ? { curatorHandle: handle } : {}),
      createdAt: normalizeTimestamp(ownValue(parsed, "createdAt")),
      items,
    };
    const owned = toOwnedSet(existingFullNames);
    const newItems: CollectionBundleItem[] = [];
    const alreadyOwnedItems: CollectionBundleItem[] = [];
    for (const item of items) {
      if (owned.has(item.fullName.toLowerCase())) alreadyOwnedItems.push(item);
      else newItems.push(item);
    }
    return {
      ok: true,
      bundle,
      stats: {
        totalValid: items.length,
        newCount: newItems.length,
        alreadyOwnedCount: alreadyOwnedItems.length,
        droppedInvalidCount: invalidCount + overflowCount,
        duplicateCount,
      },
      newItems,
      alreadyOwnedItems,
    };
  } catch {
    return failure("invalid_structure", "Bundle payload could not be read.");
  }
}
