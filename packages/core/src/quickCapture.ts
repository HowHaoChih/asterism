/**
 * Quick Capture: finds the GitHub repositories in any pasted text.
 *
 * Accepts lists, Markdown, tables, chat messages and terminal output: full links, links without a
 * scheme, SSH remotes, plain `owner/repo` names, and links to an issue, pull request, discussion or
 * file, which all stand for their repository. Pure and deterministic: it reads a string and returns
 * data, without a request, a clock or the DOM.
 *
 * Three rules keep the result trustworthy:
 * - A link counts only on the exact host `github.com`. The address in the result is always rebuilt
 *   from the validated owner and name, never copied from the text.
 * - A plain `owner/repo` is certain where a list puts it: alone, first on its line, or with an issue
 *   number or version. In the middle of a sentence it may be "and/or", so it is marked uncertain and
 *   the caller has to ask.
 * - Text handed back for display is masked first, so a pasted token never reaches the screen or a note.
 *
 * Every pattern starts only at the beginning of a word and has a bounded length, so the time grows
 * with the length of the text and not faster.
 */
import { redactSecrets, SECRET_PLACEHOLDER } from "./gistSync.ts";

/** Longer text is cut at the end of a line. */
export const QUICK_CAPTURE_MAX_CHARS = 500_000;
/** Repositories returned from one paste; further ones are only counted. */
export const QUICK_CAPTURE_MAX_REPOS = 500;
/** Links returned as skipped; further ones are only counted. */
export const QUICK_CAPTURE_MAX_SKIPPED = 50;
export const QUICK_CAPTURE_MAX_SNIPPET_LENGTH = 160;
export const QUICK_CAPTURE_MAX_ITEM_NOTE_LENGTH = 500;
export const QUICK_CAPTURE_MAX_ITEM_TAGS = 8;
export const QUICK_CAPTURE_MAX_TAG_LENGTH = 48;

/** How the text named the repository. */
export type QuickCaptureSource = "link" | "ssh" | "name";

/** The page of the repository that a link pointed to. */
export interface QuickCaptureReference {
  kind: "issue" | "pull" | "discussion";
  number: number;
}

export interface QuickCaptureCandidate {
  /** Lower-case `owner/repo`; GitHub names ignore the case. */
  key: string;
  /** `owner/repo` as the text spells it. */
  fullName: string;
  owner: string;
  repo: string;
  /** Always `https://github.com/owner/repo`. */
  url: string;
  source: QuickCaptureSource;
  /** False for a plain name inside a sentence, which may be no repository at all. */
  certain: boolean;
  reference?: QuickCaptureReference;
  /** The first line that names it, counted from 1. */
  line: number;
  /** How many lines name it. */
  mentions: number;
  /** That first line, masked and shortened around the name. */
  snippet: string;
  /** What a list entry says after the name, masked. Empty when there is nothing. */
  note: string;
  /** `#tags` of the list entry, without the sign. */
  tags: string[];
}

export type QuickCaptureSkipReason =
  /** On GitHub, but a page such as settings, a profile or a gist. */
  | "not_repository"
  | "other_host"
  | "unsupported_link"
  | "invalid_name";

export interface QuickCaptureSkipped {
  line: number;
  /** The link, masked and shortened. */
  text: string;
  reason: QuickCaptureSkipReason;
}

export interface QuickCaptureStats {
  /** Lines with any text. */
  lines: number;
  /** Returned repositories. */
  repos: number;
  /** Of those, how many are uncertain. */
  uncertain: number;
  /** Further lines that name a returned repository again. */
  repeated: number;
  /** Repositories beyond the limit. */
  leftOut: number;
  /** Links that lead to no repository, including the ones beyond the limit of the list. */
  skipped: number;
  /** Returned texts in which something that looks like a credential was masked. */
  masked: number;
}

export interface QuickCaptureParseResult {
  /** In the order of the text. */
  candidates: QuickCaptureCandidate[];
  skipped: QuickCaptureSkipped[];
  stats: QuickCaptureStats;
  /** True when the text was longer than {@link QUICK_CAPTURE_MAX_CHARS}. */
  truncated: boolean;
}

export interface QuickCaptureParseOptions {
  maxRepos?: number;
}

/* -------------------------------------------------------------------------- */
/* Names                                                                      */
/* -------------------------------------------------------------------------- */

const OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const REPO_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;

/** First path segments that GitHub keeps for its own pages. */
const RESERVED_OWNERS: ReadonlySet<string> = new Set(
  (
    "about account advisories api apps blog business careers codespaces collections contact copilot " +
    "customer-stories dashboard edu enterprise enterprises events explore features gist gists home " +
    "images issues join login logout marketplace mentions new newsroom notifications orgs " +
    "organizations password_reset premium-support pricing pulls readme resources search security " +
    "session sessions settings signup site solutions sponsors stars team topics trending " +
    "trust-center user-attachments users watching why-github"
  ).split(" "),
);

/** Folders and media types: as a plain name, `src/index.ts` is a path and `image/png` a type. */
const PATH_ROOTS: ReadonlySet<string> = new Set(
  (
    "app application apps assets audio bin build components config dist docs e2e etc examples font " +
    "home image lib model multipart node_modules opt packages pages public scripts src static " +
    "styles test tests text tmp usr utils var video views"
  ).split(" "),
);

/** Files that no repository is named after. `next.js` or `serde.rs` could be one. */
const FILE_NAME = /\.(?:tsx?|jsx|json|ya?ml|toml|lock|mdx?|txt|html?|css|scss|png|jpe?g|gif|svg|webp|pdf|csv|log|exe|dll)$/i;

/** Everyday pairs with a slash. */
const WORD_PAIRS: ReadonlySet<string> = new Set(
  (
    "a/b and/or audio/video backend/frontend before/after ci/cd client/server dark/light either/or " +
    "enable/disable frontend/backend get/set he/him he/she her/him his/her i/o in/out input/output " +
    "km/h light/dark n/a on/off open/close or/and pass/fail read/write request/response she/he " +
    "she/her start/stop tcp/ip tcp/udp they/them true/false ui/ux up/down w/o win/lose yes/no"
  ).split(" "),
);

/** Closes a sentence or a Markdown span and is never the end of a name. */
const TRAILING_PUNCTUATION = /[.,;:!?*~'"`]+$/;

interface RepoName {
  owner: string;
  repo: string;
}

function toRepoName(rawOwner: string, rawRepo: string): RepoName | null {
  let owner: string;
  let repo: string;
  try {
    owner = decodeURIComponent(rawOwner);
    // `repo@v1.2` and `repo:branch` name a version of the repository.
    repo = decodeURIComponent(rawRepo).replace(/(?<=.)[@:].*$/s, "");
  } catch {
    return null;
  }
  repo = repo.replace(TRAILING_PUNCTUATION, "").replace(/\.git$/i, "").replace(TRAILING_PUNCTUATION, "");
  if (!OWNER_PATTERN.test(owner) || !REPO_PATTERN.test(repo) || repo.includes("..")) return null;
  return { owner, repo };
}

/** Whether a plain `owner/repo` reads like something else. */
function isEverydaySlash({ owner, repo }: RepoName): boolean {
  const first = owner.toLowerCase();
  return (
    (/^\d+$/.test(owner) && /^[\d.-]+$/.test(repo)) ||
    RESERVED_OWNERS.has(first) ||
    PATH_ROOTS.has(first) ||
    FILE_NAME.test(repo) ||
    WORD_PAIRS.has(`${first}/${repo.toLowerCase()}`)
  );
}

/* -------------------------------------------------------------------------- */
/* Finding references in a line                                               */
/* -------------------------------------------------------------------------- */

/**
 * What a link may consist of. CJK text and punctuation end it, because they follow links without a
 * space; other letters stay in, so that a look-alike name fails instead of being cut short.
 */
const LINK_CHAR = String.raw`[^\s<>"'` + "`" + String.raw`(){}\[\]|\\^,;«»\u2000-\u206f\u3000-\u303f\uff00-\uffef\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]`;
/** Letters that can pass for ASCII ones, directly before or after a name. */
const LOOKALIKE = String.raw`[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}]`;

const LINK_PATTERN = new RegExp(
  [
    // Scripts and embedded documents, together with any link inside them.
    String.raw`(?<![a-z0-9])(?<payload>(?:javascript|vbscript|data):\S+)`,
    String.raw`(?<![a-z0-9+.-])(?<scheme>[a-z][a-z0-9+.-]{0,15}):\/\/(?<rest>${LINK_CHAR}+)`,
    String.raw`(?<![\w.+-])[\w-]{1,64}@(?<sshHost>[\w.-]{1,253}):(?<sshPath>${LINK_CHAR}+)`,
    String.raw`(?<![\w.@/:~%-])(?<!${LOOKALIKE})(?<host>(?:[a-z0-9-]{1,63}\.){1,6}[a-z]{2,24})(?::\d{1,5})?\/(?<path>${LINK_CHAR}*)`,
  ].join("|"),
  "giu",
);

const NAME_PATTERN = new RegExp(
  // An underscore may open Markdown emphasis, but inside a word it is part of another name.
  String.raw`(?<![a-z0-9./@:#%+~=&?$\\-]|\w_)(?<!${LOOKALIKE})(?<owner>[a-z0-9][a-z0-9-]{0,38})\/(?<repo>[\w.-]{1,100})` +
    String.raw`(?:#(?<number>\d{1,9})|(?<version>@[\w.-]{1,64}))?(?![\w.\\-]|\/[\w.]|${LOOKALIKE})`,
  "giu",
);

/** Bullet, number, checkbox, quote and opening marks in front of a list entry. */
const ENTRY_MARKER =
  /^[\s>|]*(?:[-*+–—]\s+|[•·◦‣▪]\s*|\d{1,4}(?:[.)]\s+|、\s*))?(?:\[[ xX]\]\s*)?(?:\$\s+)?(?:gh repo clone\s+)?[*_~`"'“「『(<[!]*/;
/** Marks that close around a name. */
const CLOSING_MARKS = /^[*_~`"'”」』)\]>]*/;
/** What follows a plain name when the name is the subject of its line. */
const AFTER_ENTRY_NAME = /^(?:\s*(?:[-–—:：|,，(（]|#\p{L}|$)|\t| {2})/u;

const SCHEMES: ReadonlySet<string> = new Set(["http", "https", "git", "ssh", "git+ssh", "git+https", "git+http"]);
const REFERENCE_KINDS: Readonly<Record<string, QuickCaptureReference["kind"]>> = {
  issues: "issue",
  pull: "pull",
  discussions: "discussion",
};

interface Found extends RepoName {
  source: QuickCaptureSource;
  certain: boolean;
  reference?: QuickCaptureReference;
  /** The part of the line that belongs to it, with the label of a Markdown link. */
  start: number;
  end: number;
}

type LinkTarget = (RepoName & { reference?: QuickCaptureReference }) | QuickCaptureSkipReason;

/** Reads what follows the host of a link. */
function readPath(path: string): LinkTarget {
  const segments = path
    .slice(0, 1_000)
    .replace(/[?#].*$/s, "")
    .split("/")
    .filter(Boolean);
  if (segments.length === 0 || RESERVED_OWNERS.has(segments[0].toLowerCase())) return "not_repository";
  // Punctuation alone, as in `github.com/acme/.`, is the end of a sentence about a profile.
  if (segments.length === 1 || segments[1].replace(TRAILING_PUNCTUATION, "") === "") return "not_repository";
  const name = toRepoName(segments[0], segments[1]);
  if (!name) return "invalid_name";
  const kind = Object.hasOwn(REFERENCE_KINDS, segments[2] ?? "") ? REFERENCE_KINDS[segments[2]] : undefined;
  const number = Number(/^\d{1,9}/.exec(segments[3] ?? "")?.[0]);
  return kind && number > 0 ? { ...name, reference: { kind, number } } : name;
}

function readHost(host: string, path: string, ssh = false): LinkTarget {
  const name = host.toLowerCase();
  if (name === "github.com" || name === "www.github.com" || (ssh && name === "ssh.github.com")) {
    return readPath(path);
  }
  return name.endsWith(".github.com") ? "not_repository" : "other_host";
}

function readLink(groups: Record<string, string | undefined>): LinkTarget | null {
  if (groups.payload !== undefined) return "unsupported_link";
  if (groups.sshHost !== undefined) {
    // `me@example.com:hello` is no remote.
    return groups.sshPath!.includes("/") ? readHost(groups.sshHost, groups.sshPath!, true) : null;
  }
  if (groups.scheme === undefined) return readHost(groups.host!, groups.path!);

  const scheme = groups.scheme.toLowerCase();
  const rest = groups.rest!;
  const end = rest.search(/[/?#]/);
  const authority = end < 0 ? rest.replace(TRAILING_PUNCTUATION, "") : rest.slice(0, end);
  // Credentials in a clone address are dropped; what follows the last `@` is the real host.
  const host = authority.slice(authority.lastIndexOf("@") + 1).replace(/:(?:22|80|443)$/, "");
  if (!SCHEMES.has(scheme)) return "unsupported_link";
  return readHost(host, end < 0 ? "" : rest.slice(end), scheme.endsWith("ssh"));
}

/** Grows a link to the whole `[label](link "title")` around it. */
function markdownSpan(line: string, from: number, to: number): { start: number; end: number } {
  const opening = /\]\(\s{0,3}<?$/.exec(line.slice(Math.max(0, from - 6), from));
  if (!opening) return { start: from, end: to };
  const first = Math.max(0, from - 400);
  const label = line.slice(first, from - opening[0].length).lastIndexOf("[");
  const closing = /^>?(?:\s{1,3}["'(][^"')]{0,200}["')])?\s{0,3}\)/.exec(line.slice(to, to + 220));
  return {
    start: label >= 0 ? first + label : from,
    end: closing ? to + closing[0].length : to,
  };
}

const HAS_WORD = /[\p{L}\p{N}]/u;

/** Without the closing underscore of `_emphasis_`; any other one belongs to the name. */
function withoutEmphasis<T extends RepoName>(name: T, line: string, start: number): T {
  const repo = line[start - 1] === "_" ? name.repo.replace(/(?<=.)_+$/, "") : name.repo;
  return repo === name.repo ? name : { ...name, repo };
}

interface LineReferences {
  found: Found[];
  skipped: Array<{ text: string; reason: QuickCaptureSkipReason }>;
  /** Where the content of a list entry starts. */
  entryStart: number;
}

function readLine(line: string): LineReferences {
  const found: Found[] = [];
  const skipped: LineReferences["skipped"] = [];
  const entryStart = ENTRY_MARKER.exec(line)?.[0].length ?? 0;

  // The line without its links, at the same positions, so that no part of a link is read as a name.
  let plain = "";
  let done = 0;
  const blank = (start: number, end: number) => {
    if (end <= done) return;
    plain += line.slice(done, Math.max(done, start)) + " ".repeat(end - Math.max(done, start));
    done = end;
  };
  for (const match of line.matchAll(LINK_PATTERN)) {
    const target = readLink(match.groups!);
    if (target === null) continue;
    const span = markdownSpan(line, match.index, match.index + match[0].length);
    if (typeof target === "string") {
      blank(match.index, span.end);
      // Badges and screenshots of a README were never meant as repositories.
      if (line[span.start - 1] !== "!") skipped.push({ text: match[0], reason: target });
      continue;
    }
    blank(span.start, span.end);
    const source = match.groups!.sshHost !== undefined || /ssh$/i.test(match.groups!.scheme ?? "") ? "ssh" : "link";
    found.push({ ...withoutEmphasis(target, line, match.index), ...span, source, certain: true });
  }
  plain += line.slice(done);

  const names: Found[] = [];
  let onlyNames = true;
  let checked = entryStart;
  for (const match of plain.matchAll(NAME_PATTERN)) {
    const { owner, repo, number, version } = match.groups!;
    const start = match.index;
    const read = toRepoName(owner, repo);
    const name = read && withoutEmphasis(read, plain, start);
    if (!name || isEverydaySlash(name)) continue;
    const end = start + match[0].length;
    const reference: QuickCaptureReference | undefined =
      Number(number) > 0 ? { kind: "issue", number: Number(number) } : undefined;
    onlyNames &&= !HAS_WORD.test(plain.slice(checked, start));
    checked = end;
    const certain =
      reference !== undefined ||
      /^@(?:v?\d|[0-9a-f]{7,40}$)/i.test(version ?? "") ||
      (start <= entryStart && AFTER_ENTRY_NAME.test(plain.slice(end).replace(CLOSING_MARKS, "")));
    names.push({ ...name, source: "name", certain, reference, start, end });
  }
  // A line with nothing but names is a list.
  if (onlyNames && !HAS_WORD.test(plain.slice(checked))) for (const name of names) name.certain = true;

  found.push(...names);
  found.sort((a, b) => a.start - b.start);
  return { found, skipped, entryStart };
}

/* -------------------------------------------------------------------------- */
/* Text for display                                                           */
/* -------------------------------------------------------------------------- */

const LABELLED_SECRET =
  /((?:passw(?:or)?d|passphrase|pwd|secret|(?:api|access|private|auth)[_-]?key|密碼|密码|金鑰|密钥|パスワード|비밀번호)["']?\s{0,4}[:=：＝]\s{0,4})(?!https?:|\[redacted-)[^\s"'/]{4,200}(?![^\s"'])/gi;

/** Replaces credentials in pasted text with a placeholder: known tokens, link logins and passwords. */
export function redactQuickCaptureText(text: string): string {
  return redactSecrets(text)
    .text.replace(/:\/\/(?!git@)[^\s/@]{1,256}@/g, `://${SECRET_PLACEHOLDER}@`)
    .replace(LABELLED_SECRET, `$1${SECRET_PLACEHOLDER}`);
}

/** Never cuts through a character that takes two code units. */
function shorten(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength - 1).replace(/[\ud800-\udbff]$/, "").trimEnd()}…`;
}

const evenSpace = (text: string): string => text.replace(/\s+/g, " ").trim();

/** Lines longer than this are masked and shown in part only. */
const WINDOW_CHARS = 2_000;

/** The line around a reference, cut between words so that no half of a token escapes the mask. */
function windowAround(line: string, start: number, end: number): string {
  if (line.length <= WINDOW_CHARS) return line;
  const from = Math.max(0, start - WINDOW_CHARS / 2);
  const to = Math.min(line.length, end + WINDOW_CHARS / 2);
  const before = from === 0 ? line.slice(0, start) : line.slice(from, start).replace(/^\S*/, "");
  const after = to === line.length ? line.slice(end) : line.slice(end, to).replace(/\S*$/, "");
  return before + line.slice(start, end) + after;
}

/** Shortens a masked line so that the name stays in view. */
function snippetAround(masked: string, name: string): string {
  const text = evenSpace(masked);
  if (text.length <= QUICK_CAPTURE_MAX_SNIPPET_LENGTH) return text;
  const at = Math.max(0, text.toLowerCase().indexOf(name.toLowerCase()));
  const from = Math.max(0, Math.min(at - 40, text.length - QUICK_CAPTURE_MAX_SNIPPET_LENGTH));
  if (from === 0) return shorten(text, QUICK_CAPTURE_MAX_SNIPPET_LENGTH);
  const tail = text.slice(from + 1).replace(/^[\udc00-\udfff]/, "").trimStart();
  return `…${shorten(tail, QUICK_CAPTURE_MAX_SNIPPET_LENGTH - 1)}`;
}

const HASHTAG = /(?<![\p{L}\p{N}_#&/])#(\p{L}[\p{L}\p{N}_-]*)/gu;

function addTag(tags: string[], raw: string): void {
  const tag = raw.replace(/-+$/, "");
  if (tag.length > QUICK_CAPTURE_MAX_TAG_LENGTH || tags.length >= QUICK_CAPTURE_MAX_ITEM_TAGS) return;
  if (!tags.some((known) => known.toLowerCase() === tag.toLowerCase())) tags.push(tag);
}

/** The words and `#tags` after the name of a list entry. */
function readEntryText(masked: string): { note: string; tags: string[] } {
  const tags: string[] = [];
  let text = masked
    .replace(CLOSING_MARKS, "")
    .replace(/^\s*[-–—:：|,，]*\s*/, "")
    .replace(HASHTAG, (_, tag: string) => {
      addTag(tags, tag);
      return " ";
    });
  text = evenSpace(text).replace(/[\s|]+$/, "");
  text = /^[(（]([^()（）]*)[)）]$/.exec(text)?.[1].trim() ?? text;
  return { note: HAS_WORD.test(text) ? shorten(text, QUICK_CAPTURE_MAX_ITEM_NOTE_LENGTH) : "", tags };
}

/* -------------------------------------------------------------------------- */
/* Parser                                                                     */
/* -------------------------------------------------------------------------- */

/** Characters nobody sees: they would split a name, or show it in another order. */
const HIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u00ad\u061c\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;
/** Joiners belong in emoji and some scripts, but not between ASCII characters. */
const ASCII_JOINER = /(?<=[\w./-])[\u200c\u200d]+(?=[\w./-])/g;
const PRIVATE_KEY = /-----BEGIN [A-Z ]{0,40}PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]{0,40}PRIVATE KEY-----|$)/g;
const LINE_BREAK = /\r\n|[\r\n\u2028\u2029]/;

function prepare(raw: string): { text: string; truncated: boolean } {
  let text = raw;
  const truncated = raw.length > QUICK_CAPTURE_MAX_CHARS;
  if (truncated) {
    text = raw.slice(0, QUICK_CAPTURE_MAX_CHARS);
    // The last line is cut off, and half a name would be another repository.
    const cut = Math.max(text.lastIndexOf("\n"), text.lastIndexOf("\r"));
    text = cut > 0 ? text.slice(0, cut) : text.replace(/\S*$/, "");
  }
  text = text.replace(HIDDEN, "").replace(ASCII_JOINER, "");
  if (text.includes("-----BEGIN ")) {
    // A key spans lines, and its Base64 is full of slashes. The line numbers have to stay.
    text = text.replace(PRIVATE_KEY, (key) => SECRET_PLACEHOLDER + "\n".repeat(key.split(LINE_BREAK).length - 1));
  }
  return { text, truncated };
}

/** Finds every GitHub repository in a pasted text. Never throws; anything but a string is empty. */
export function parseQuickCaptureText(
  raw: string,
  options: QuickCaptureParseOptions = {},
): QuickCaptureParseResult {
  const { maxRepos } = options;
  const limit =
    typeof maxRepos === "number" && maxRepos >= 1 ? Math.floor(maxRepos) : QUICK_CAPTURE_MAX_REPOS;
  const { text, truncated } = prepare(typeof raw === "string" ? raw : "");

  const byKey = new Map<string, QuickCaptureCandidate>();
  const beyond = new Set<string>();
  const skipped: QuickCaptureSkipped[] = [];
  const stats: QuickCaptureStats = {
    lines: 0,
    repos: 0,
    uncertain: 0,
    repeated: 0,
    leftOut: 0,
    skipped: 0,
    masked: 0,
  };
  const mask = (value: string): string => {
    const masked = redactQuickCaptureText(value);
    if (masked !== value) stats.masked += 1;
    return masked;
  };

  text.split(LINE_BREAK).forEach((line, index) => {
    if (line.trim() === "") return;
    stats.lines += 1;
    // Every form of a reference has a slash.
    if (!line.includes("/")) return;
    const { found, skipped: ignored, entryStart } = readLine(line);

    for (const { text: link, reason } of ignored) {
      stats.skipped += 1;
      if (skipped.length >= QUICK_CAPTURE_MAX_SKIPPED) continue;
      // Cut before masking only where the mask still sees more than is shown.
      const shown = shorten(mask(link.slice(0, WINDOW_CHARS)), QUICK_CAPTURE_MAX_SNIPPET_LENGTH);
      skipped.push({ line: index + 1, text: shown, reason });
    }

    const inLine = new Set<string>();
    const isEntry = new Set(found.map(({ owner, repo }) => `${owner}/${repo}`.toLowerCase())).size === 1;
    for (const { owner, repo, source, certain, reference, start, end } of found) {
      const fullName = `${owner}/${repo}`;
      const key = fullName.toLowerCase();
      const known = byKey.get(key);
      const repeated = inLine.has(key);
      inLine.add(key);
      if (!known && byKey.size >= limit) {
        beyond.add(key);
        continue;
      }
      // An uncertain name in the same line as its own link adds nothing.
      if (repeated && (!certain || known?.certain)) continue;

      let note = "";
      let tags: string[] = [];
      if (isEntry && certain && start <= entryStart) {
        // Behind every link of the line, as they all lead to this repository.
        const from = found[found.length - 1].end;
        const after = line.slice(from, from + WINDOW_CHARS);
        const whole = from + after.length === line.length ? after : after.replace(/\S*$/, "");
        ({ note, tags } = readEntryText(redactQuickCaptureText(whole)));
      }

      if (known) {
        if (!repeated) known.mentions += 1;
        if (certain && !known.certain) Object.assign(known, { fullName, owner, repo, source, certain });
        known.url = `https://github.com/${known.fullName}`;
        known.reference ??= reference;
        known.note ||= note;
        for (const tag of tags) addTag(known.tags, tag);
        continue;
      }
      byKey.set(key, {
        key,
        fullName,
        owner,
        repo,
        url: `https://github.com/${fullName}`,
        source,
        certain,
        ...(reference && { reference }),
        line: index + 1,
        mentions: 1,
        snippet: snippetAround(mask(windowAround(line, start, end)), fullName),
        note,
        tags,
      });
    }
  });

  const candidates = [...byKey.values()];
  stats.repos = candidates.length;
  stats.leftOut = beyond.size;
  for (const { certain, mentions } of candidates) {
    if (!certain) stats.uncertain += 1;
    stats.repeated += mentions - 1;
  }
  return { candidates, skipped, stats, truncated };
}
