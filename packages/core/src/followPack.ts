/**
 * Tastemaker follow pack engine (`asterism.followpack.v1`).
 *
 * A "follow pack" is the shareable form of Asterism's core promise: "follow the
 * people whose taste you trust". A curator picks a list of GitHub accounts, the
 * list is packed into one small document, and the document is shared - as JSON,
 * as an OPML 2.0 subscription file for any feed reader, or as a clean Markdown
 * directory for a README or a Discussion.
 *
 * The module is pure TypeScript: no DOM, no I/O, no network, no dependency. Every
 * entry point is a total function that never throws, because one half of the
 * traffic is somebody else's pack.
 *
 * Two rules drive the whole design:
 * - Nothing private leaves. The author's handle is opt-in, only a field
 *   whitelist is exported, and every public text is scanned for credential
 *   shapes before it is written.
 * - Nothing hostile is imported. The parser refuses unknown schemas, caps the
 *   payload size, validates every login against GitHub's own rules, and reads
 *   own properties only, so a `__proto__` payload cannot reach
 *   `Object.prototype`.
 */

/** The only schema this module reads or writes. */
export const FOLLOW_PACK_SCHEMA = "asterism.followpack.v1";

/** Largest accepted payload: 2 MiB of UTF-8. Bigger packs are refused. */
export const MAX_FOLLOW_PACK_BYTES = 2 * 1024 * 1024;

/** Largest number of tastemakers one pack may carry. */
export const MAX_FOLLOW_PACK_CURATORS = 500;

/** What a masked credential looks like in an exported pack. */
export const FOLLOW_PACK_REDACTED = "[REDACTED]";

/** One tastemaker inside a pack. Only these fields are ever exported. */
export interface FollowPackCurator {
  /** The GitHub login. Validated against GitHub's own username rules. */
  login: string;
  /** The public display name, when it differs from the login. */
  displayName?: string;
  /** What this person is worth following for. */
  focusAreas?: string[];
  /** A short public recommendation. */
  pitch?: string;
}

/** The shareable document. */
export interface FollowPackV1 {
  schema: "asterism.followpack.v1";
  title: string;
  summary?: string;
  /** Omitted unless the curator explicitly publishes their handle. */
  authorHandle?: string;
  /** ISO 8601 timestamp. */
  createdAt: string;
  curators: FollowPackCurator[];
}

/** What an import tells the reader before anything is written. */
export interface FollowPackPreview {
  ok: true;
  pack: FollowPackV1;
  stats: {
    /** Valid, de-duplicated tastemakers carried by the pack. */
    totalValid: number;
    /** Tastemakers the reader does not follow yet. */
    newCurators: number;
    /** Tastemakers the reader already follows. */
    alreadyFollowing: number;
    /** Entries left out: malformed, or beyond `MAX_FOLLOW_PACK_CURATORS`. */
    droppedInvalidCount: number;
    /** Entries that repeated an earlier tastemaker, case-insensitively. */
    duplicateCount: number;
  };
  /** The tastemakers an apply would add. */
  newCurators: FollowPackCurator[];
  /** The tastemakers an apply would not change. */
  alreadyFollowing: FollowPackCurator[];
}

/** Why an import was refused. */
export interface FollowPackError {
  ok: false;
  code:
    | "too_large"
    | "invalid_json"
    | "unsupported_schema"
    | "empty_curators"
    | "invalid_structure";
  message: string;
}

/** Input of {@link buildFollowPack}. */
export interface BuildFollowPackInput {
  title: string;
  summary?: string;
  /** The curator's login, published only when `includeAuthorHandle` allows it. */
  authorHandle?: string;
  /** Default: false. A pack is anonymous unless the curator says otherwise. */
  includeAuthorHandle?: boolean;
  /** ISO 8601 timestamp. Default: now. */
  createdAt?: string;
  curators: readonly FollowPackCurator[];
}

/* ------------------------------------------------------------------ *
 * Limits
 * ------------------------------------------------------------------ */

const MAX_TITLE_LENGTH = 120;
const MAX_SUMMARY_LENGTH = 500;
const MAX_DISPLAY_NAME_LENGTH = 80;
const MAX_PITCH_LENGTH = 240;
const MAX_FOCUS_AREAS = 8;
const MAX_FOCUS_AREA_LENGTH = 40;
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

/** Replaces every known credential shape with {@link FOLLOW_PACK_REDACTED}. */
export function redactFollowPackSecrets(text: string): string {
  let out = text;
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, FOLLOW_PACK_REDACTED);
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
export function sanitizeFollowPackText(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return "";
  // Redact first, drop invisibles second, redact again: stripping a zero-width
  // character can glue two halves of a token back together.
  let text = redactFollowPackSecrets(value);
  text = text.replace(INVISIBLE_CHARS, "");
  text = redactFollowPackSecrets(text);
  text = text.replace(/\s+/g, " ").trim();
  if (text.length === 0) return "";
  if (text.length <= maxLength) return text;
  const chars = Array.from(text);
  if (chars.length <= maxLength) return text;
  return `${chars.slice(0, Math.max(1, maxLength - 1)).join("").trimEnd()}…`;
}

/* ------------------------------------------------------------------ *
 * Logins
 * ------------------------------------------------------------------ */

/**
 * GitHub usernames: letters, digits and single hyphens, never leading or
 * trailing, at most 39 characters. The double hyphen is refused because
 * GitHub refuses it too.
 */
const LOGIN_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;

/**
 * GitHub paths that are site features, never accounts. A pack that carries
 * one of them would build a link that lands on the site, not on a person.
 */
const RESERVED_LOGINS: ReadonlySet<string> = new Set([
  "about",
  "account",
  "admin",
  "api",
  "apps",
  "blog",
  "careers",
  "codespaces",
  "collections",
  "contact",
  "customer-stories",
  "dashboard",
  "developer",
  "discussions",
  "downloads",
  "enterprise",
  "events",
  "explore",
  "features",
  "gist",
  "help",
  "home",
  "issues",
  "jobs",
  "join",
  "login",
  "logout",
  "marketplace",
  "new",
  "news",
  "notifications",
  "open-source",
  "organizations",
  "orgs",
  "pages",
  "pricing",
  "pulls",
  "readme",
  "search",
  "security",
  "session",
  "sessions",
  "settings",
  "site",
  "sponsors",
  "stars",
  "team",
  "teams",
  "topics",
  "trending",
  "users",
  "watching",
]);

/** Whether a string is a usable GitHub login. */
export function isValidFollowPackLogin(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (value.length === 0 || value.length > MAX_HANDLE_LENGTH) return false;
  if (value !== value.trim()) return false;
  if (INVISIBLE_CHARS_TEST.test(value)) return false;
  if (value.includes("--")) return false;
  if (!LOGIN_PATTERN.test(value)) return false;
  return !RESERVED_LOGINS.has(value.toLowerCase());
}

/* ------------------------------------------------------------------ *
 * Curators
 * ------------------------------------------------------------------ */

/** Keys that must never be read from, or written to, a pack entry. */
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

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

/** Normalizes one entry of unknown shape into a safe curator record. */
function normalizeCurator(raw: unknown): FollowPackCurator | null {
  if (!isPlainObject(raw)) return null;
  const login = ownValue(raw, "login");
  if (!isValidFollowPackLogin(login)) return null;
  const curator: FollowPackCurator = { login };
  const displayName = sanitizeFollowPackText(
    ownValue(raw, "displayName"),
    MAX_DISPLAY_NAME_LENGTH,
  );
  if (displayName) curator.displayName = displayName;
  const pitch = sanitizeFollowPackText(ownValue(raw, "pitch"), MAX_PITCH_LENGTH);
  if (pitch) curator.pitch = pitch;
  const areas = ownValue(raw, "focusAreas");
  if (Array.isArray(areas)) {
    const seen = new Set<string>();
    const clean: string[] = [];
    for (const area of areas) {
      if (clean.length >= MAX_FOCUS_AREAS) break;
      const text = sanitizeFollowPackText(area, MAX_FOCUS_AREA_LENGTH);
      if (!text) continue;
      const key = text.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      clean.push(text);
    }
    if (clean.length > 0) curator.focusAreas = clean;
  }
  return curator;
}

interface NormalizeOutcome {
  curators: FollowPackCurator[];
  invalidCount: number;
  duplicateCount: number;
  overflowCount: number;
}

/**
 * Normalizes, de-duplicates (case-insensitively) and caps a list of entries.
 * The first occurrence of a login wins, so the export order is stable.
 */
function normalizeCurators(input: readonly unknown[], limit: number): NormalizeOutcome {
  const curators: FollowPackCurator[] = [];
  const seen = new Set<string>();
  let invalidCount = 0;
  let duplicateCount = 0;
  let overflowCount = 0;
  for (const raw of input) {
    const curator = normalizeCurator(raw);
    if (!curator) {
      invalidCount += 1;
      continue;
    }
    const key = curator.login.toLowerCase();
    if (seen.has(key)) {
      duplicateCount += 1;
      continue;
    }
    seen.add(key);
    if (curators.length >= limit) {
      overflowCount += 1;
      continue;
    }
    curators.push(curator);
  }
  return { curators, invalidCount, duplicateCount, overflowCount };
}

/* ------------------------------------------------------------------ *
 * Packs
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
 * Builds a shareable pack: fields are whitelisted, text is sanitized, logins
 * are de-duplicated and capped, and credentials are masked.
 */
export function buildFollowPack(input: BuildFollowPackInput): FollowPackV1 {
  const source = (input ?? {}) as BuildFollowPackInput;
  const title = sanitizeFollowPackText(source.title, MAX_TITLE_LENGTH) || "Untitled Follow Pack";
  const summary = sanitizeFollowPackText(source.summary, MAX_SUMMARY_LENGTH);
  const handle = source.authorHandle;
  const includeHandle = source.includeAuthorHandle === true;
  const createdAt = normalizeTimestamp(source.createdAt);
  const rawCurators = Array.isArray(source.curators) ? source.curators : [];
  const { curators } = normalizeCurators(rawCurators, MAX_FOLLOW_PACK_CURATORS);
  return {
    schema: FOLLOW_PACK_SCHEMA,
    title,
    ...(summary ? { summary } : {}),
    ...(includeHandle && isValidFollowPackLogin(handle) ? { authorHandle: handle } : {}),
    createdAt,
    curators,
  };
}

/** Re-sanitizes an existing pack, so a serializer can never leak a secret. */
function normalizePack(pack: FollowPackV1): FollowPackV1 {
  const source = (pack ?? {}) as FollowPackV1;
  return buildFollowPack({
    title: source.title,
    summary: source.summary,
    authorHandle: source.authorHandle,
    includeAuthorHandle: source.authorHandle !== undefined,
    createdAt: source.createdAt,
    curators: Array.isArray(source.curators) ? source.curators : [],
  });
}

/* ------------------------------------------------------------------ *
 * Serialization
 * ------------------------------------------------------------------ */

/** The canonical JSON form: two-space indent, one trailing newline. */
export function serializeFollowPackJson(pack: FollowPackV1): string {
  return `${JSON.stringify(normalizePack(pack), null, 2)}\n`;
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

/** The public page of a tastemaker. Built from a validated login, never from input. */
function curatorUrl(login: string): string {
  return `https://github.com/${login}`;
}

/**
 * The Markdown form: a title, an optional summary, an author line and one list
 * entry per tastemaker. Ready to paste into a README or a Discussion.
 */
export function serializeFollowPackMarkdown(pack: FollowPackV1): string {
  const safe = normalizePack(pack);
  const lines: string[] = [];
  lines.push(`# ${neutralizeDangerousSchemes(escapeMarkdownInline(safe.title))}`);
  lines.push("");
  if (safe.summary) {
    lines.push(neutralizeDangerousSchemes(escapeMarkdownInline(safe.summary)));
    lines.push("");
  }
  const meta: string[] = [];
  if (safe.authorHandle) meta.push(`Shared by @${escapeMarkdownInline(safe.authorHandle)}`);
  meta.push(`${safe.curators.length} ${safe.curators.length === 1 ? "tastemaker" : "tastemakers"}`);
  meta.push(safe.createdAt.slice(0, 10));
  lines.push(meta.join(" · "));
  lines.push("");
  for (const curator of safe.curators) {
    const showName =
      curator.displayName && curator.displayName.toLowerCase() !== curator.login.toLowerCase();
    const label = showName
      ? `[${escapeMarkdownInline(curator.login)}](${curatorUrl(curator.login)}) (${neutralizeDangerousSchemes(
          escapeMarkdownInline(curator.displayName as string),
        )})`
      : `[${escapeMarkdownInline(curator.login)}](${curatorUrl(curator.login)})`;
    const pitch = curator.pitch
      ? ` - ${neutralizeDangerousSchemes(escapeMarkdownInline(curator.pitch))}`
      : "";
    lines.push(`- ${label}${pitch}`);
    if (curator.focusAreas && curator.focusAreas.length > 0) {
      const areas = curator.focusAreas
        .map((area) => neutralizeDangerousSchemes(escapeMarkdownInline(area)))
        .join(", ");
      lines.push(`  Focus: ${areas}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

/* ------------------------------------------------------------------ *
 * OPML
 * ------------------------------------------------------------------ */

const XML_DECLARATION = '<?xml version="1.0" encoding="UTF-8"?>';

const XML_ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;",
};

/** Text for element content and attribute values alike. */
function escapeXml(text: string): string {
  return text
    .replace(INVISIBLE_CHARS, "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replace(/[&<>"']/g, (char) => XML_ENTITIES[char]);
}

/**
 * OPML 2.0 with the public GitHub activity feed of every tastemaker, so the
 * pack can be subscribed to in any feed reader.
 */
export function serializeFollowPackOpml(pack: FollowPackV1): string {
  const safe = normalizePack(pack);
  const title = escapeXml(safe.title);
  const outlines = safe.curators.map((curator) => {
    const label = curator.displayName
      ? `${curator.displayName} (@${curator.login})`
      : curator.login;
    const text = escapeXml(label);
    const about = curator.pitch ? escapeXml(curator.pitch) : "";
    const home = curatorUrl(curator.login);
    return (
      `      <outline type="rss" text="${text}" title="${text}"` +
      `${about && ` description="${about}"`} xmlUrl="${home}.atom" htmlUrl="${home}"/>`
    );
  });
  const lines = [
    XML_DECLARATION,
    '<opml version="2.0">',
    "  <head>",
    `    <title>${title}</title>`,
    `    <dateCreated>${escapeXml(safe.createdAt)}</dateCreated>`,
    "  </head>",
    "  <body>",
    // The body needs at least one outline even without tastemakers; readers
    // show an empty body as a broken folder.
    `    <outline text="${title}" title="${title}">`,
    ...outlines,
    "    </outline>",
    "  </body>",
    "</opml>",
  ];
  return `${lines.join("\n")}\n`;
}

/* ------------------------------------------------------------------ *
 * Import
 * ------------------------------------------------------------------ */

/** UTF-8 size of a string, without allocating a buffer twice. */
function utf8ByteLength(text: string): number {
  // One UTF-16 code unit is at least one byte, so the cheap check is safe.
  if (text.length > MAX_FOLLOW_PACK_BYTES) return text.length;
  return new TextEncoder().encode(text).length;
}

/** The lowercase logins the reader already follows. */
function toOwnedSet(value: ReadonlySet<string> | readonly string[] | undefined): Set<string> {
  const set = new Set<string>();
  if (!value) return set;
  const values: readonly unknown[] =
    value instanceof Set ? [...value] : Array.isArray(value) ? value : [];
  for (const entry of values) {
    if (typeof entry !== "string") continue;
    const text = entry.trim().toLowerCase();
    if (text) set.add(text);
  }
  return set;
}

function failure(code: FollowPackError["code"], message: string): FollowPackError {
  return { ok: false, code, message };
}

/**
 * Parses somebody else's pack and tells the reader what would happen if they
 * imported it. Never throws: every failure comes back as a typed error.
 */
export function parseAndPreviewFollowPack(
  rawJson: string,
  existingCurators?: ReadonlySet<string> | readonly string[],
): FollowPackPreview | FollowPackError {
  try {
    if (typeof rawJson !== "string") {
      return failure("invalid_json", "Follow pack payload must be a string.");
    }
    if (utf8ByteLength(rawJson) > MAX_FOLLOW_PACK_BYTES) {
      return failure(
        "too_large",
        `Follow pack payload exceeds the ${MAX_FOLLOW_PACK_BYTES} byte limit.`,
      );
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      return failure("invalid_json", "Follow pack payload is not valid JSON.");
    }
    if (!isPlainObject(parsed)) {
      return failure("invalid_structure", "Follow pack payload must be a JSON object.");
    }
    const schema = ownValue(parsed, "schema");
    if (typeof schema !== "string") {
      return failure("invalid_structure", "Follow pack payload has no schema field.");
    }
    if (schema !== FOLLOW_PACK_SCHEMA) {
      return failure("unsupported_schema", `Unsupported follow pack schema: ${schema}.`);
    }
    const rawCurators = ownValue(parsed, "curators");
    if (!Array.isArray(rawCurators)) {
      return failure("invalid_structure", "Follow pack curators must be an array.");
    }
    if (rawCurators.length === 0) {
      return failure("empty_curators", "Follow pack carries no tastemaker.");
    }
    const { curators, invalidCount, duplicateCount, overflowCount } = normalizeCurators(
      rawCurators,
      MAX_FOLLOW_PACK_CURATORS,
    );
    if (curators.length === 0) {
      return failure("empty_curators", "Follow pack carries no valid tastemaker.");
    }
    const title = sanitizeFollowPackText(ownValue(parsed, "title"), MAX_TITLE_LENGTH);
    const summary = sanitizeFollowPackText(ownValue(parsed, "summary"), MAX_SUMMARY_LENGTH);
    const authorHandle = ownValue(parsed, "authorHandle");
    const pack: FollowPackV1 = {
      schema: FOLLOW_PACK_SCHEMA,
      title: title || "Untitled Follow Pack",
      ...(summary ? { summary } : {}),
      ...(isValidFollowPackLogin(authorHandle) ? { authorHandle: authorHandle as string } : {}),
      createdAt: normalizeTimestamp(ownValue(parsed, "createdAt")),
      curators,
    };
    const owned = toOwnedSet(existingCurators);
    const newCurators: FollowPackCurator[] = [];
    const alreadyFollowing: FollowPackCurator[] = [];
    for (const curator of curators) {
      if (owned.has(curator.login.toLowerCase())) alreadyFollowing.push(curator);
      else newCurators.push(curator);
    }
    return {
      ok: true,
      pack,
      stats: {
        totalValid: curators.length,
        newCurators: newCurators.length,
        alreadyFollowing: alreadyFollowing.length,
        droppedInvalidCount: invalidCount + overflowCount,
        duplicateCount,
      },
      newCurators,
      alreadyFollowing,
    };
  } catch {
    return failure("invalid_structure", "Follow pack payload could not be read.");
  }
}
