/**
 * Safe parser for one typed GitHub repository, used by the reading queue.
 *
 * Security posture: strict allow-list.
 *   - Only `http` / `https` URLs on `github.com` (or `www.github.com`) are accepted.
 *   - `javascript:`, `data:`, `file:`, `ftp:`, `ssh://` and every other scheme are rejected.
 *   - Look-alike hosts (`github.com.evil.com`, `evilgithub.com`, `127.0.0.1`, `localhost`) are rejected.
 *   - Owner / repo segments must satisfy GitHub's own naming rules, no `..` traversal.
 */

export interface ParsedGitHubRepo {
  fullName: string;
  owner: string;
  repo: string;
  normalizedUrl: string;
  sourceInput: string;
}

/** GitHub login rule: alphanumeric, single hyphens allowed, max 39 chars. */
const OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;

/** GitHub repository rule: letters, digits, dot, underscore, hyphen; max 100 chars. */
const REPO_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;

const ALLOWED_HOSTS = new Set(["github.com", "www.github.com"]);

/**
 * GitHub top-level routes that are never a repository owner.
 * Blocked so that `github.com/settings/profile` is not captured as a repo.
 */
const RESERVED_OWNER_PATHS = new Set([
  "about",
  "account",
  "admin",
  "api",
  "blog",
  "business",
  "careers",
  "collections",
  "contact",
  "dashboard",
  "developer",
  "edu",
  "enterprise",
  "events",
  "features",
  "gist",
  "home",
  "issues",
  "join",
  "login",
  "logout",
  "marketplace",
  "new",
  "notifications",
  "orgs",
  "organizations",
  "premium",
  "pricing",
  "pull",
  "reads",
  "search",
  "security",
  "session",
  "settings",
  "signup",
  "sponsors",
  "stars",
  "topics",
  "trending",
  "users",
  "watch",
  "wiki",
]);

const MARKDOWN_LINK_PATTERN = /^\[[^\]]*\]\(\s*([^)\s]+)\s*\)$/;
const SSH_SCP_PATTERN = /^git@github\.com:(.+)$/i;

function decodeSegment(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

function isReservedOwner(owner: string): boolean {
  return RESERVED_OWNER_PATHS.has(owner.toLowerCase());
}

function isValidOwner(owner: string): boolean {
  if (!owner || owner.length > 39) return false;
  if (!OWNER_PATTERN.test(owner)) return false;
  if (owner.includes("--")) return false;
  if (owner.includes("..")) return false;
  return !isReservedOwner(owner);
}

function isValidRepo(repo: string): boolean {
  if (!repo || repo.length > 100) return false;
  if (!REPO_PATTERN.test(repo)) return false;
  if (repo === "." || repo === "..") return false;
  if (repo.includes("..")) return false;
  return true;
}

function stripGitSuffix(repo: string): string {
  return repo.toLowerCase().endsWith(".git") ? repo.slice(0, -4) : repo;
}

function buildRepo(
  owner: string,
  repo: string,
  sourceInput: string,
): ParsedGitHubRepo | null {
  const cleanOwner = owner.trim();
  const cleanRepo = stripGitSuffix(repo.trim());
  if (!isValidOwner(cleanOwner) || !isValidRepo(cleanRepo)) {
    return null;
  }
  return {
    fullName: `${cleanOwner}/${cleanRepo}`,
    owner: cleanOwner,
    repo: cleanRepo,
    normalizedUrl: `https://github.com/${cleanOwner}/${cleanRepo}`,
    sourceInput,
  };
}

function parsePathSegments(
  segments: string[],
  sourceInput: string,
): ParsedGitHubRepo | null {
  if (segments.length < 2) return null;
  const owner = decodeSegment(segments[0]);
  const repo = decodeSegment(segments[1]);
  if (owner === null || repo === null) return null;
  return buildRepo(owner, repo, sourceInput);
}

function parseAbsoluteUrl(input: string, sourceInput: string): ParsedGitHubRepo | null {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return null;
  }

  const protocol = url.protocol.toLowerCase();
  if (protocol !== "http:" && protocol !== "https:") {
    return null;
  }

  const host = url.hostname.toLowerCase();
  if (!ALLOWED_HOSTS.has(host)) {
    return null;
  }

  // Reject embedded credentials and non-default ports: strict allow-list.
  if (url.username || url.password || url.port) {
    return null;
  }

  const segments = url.pathname.split("/").filter((segment) => segment.length > 0);
  return parsePathSegments(segments, sourceInput);
}

function parseSshRemote(path: string, sourceInput: string): ParsedGitHubRepo | null {
  const segments = path
    .split("/")
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);
  return parsePathSegments(segments, sourceInput);
}

function parseBarePath(input: string, sourceInput: string): ParsedGitHubRepo | null {
  const segments = input.split("/").filter((segment) => segment.length > 0);
  if (segments.length !== 2) return null;
  const owner = decodeSegment(segments[0]);
  const repo = decodeSegment(segments[1]);
  if (owner === null || repo === null) return null;
  return buildRepo(owner, repo, sourceInput);
}

function parseSingleInput(raw: string, sourceInput?: string): ParsedGitHubRepo | null {
  const input = raw.trim();
  const source = (sourceInput ?? raw).trim();
  if (!input) return null;

  // Markdown link: [label](https://github.com/owner/repo)
  const markdown = MARKDOWN_LINK_PATTERN.exec(input);
  if (markdown) {
    return parseSingleInput(markdown[1], source);
  }

  // scp-like SSH remote: git@github.com:owner/repo(.git)
  const ssh = SSH_SCP_PATTERN.exec(input);
  if (ssh) {
    return parseSshRemote(ssh[1], source);
  }

  if (input.includes("://")) {
    return parseAbsoluteUrl(input, source);
  }

  // Scheme-relative URLs (`//github.com/owner/repo`) are not an accepted shape.
  if (input.startsWith("//")) {
    return null;
  }

  // Any other explicit scheme (`javascript:`, `data:`, `file:`, `ssh:`, ...).
  const schemeMatch = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(input);
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase();
    if (scheme === "http" || scheme === "https") {
      return parseAbsoluteUrl(input, source);
    }
    return null;
  }

  return parseBarePath(input, source);
}

/**
 * Parse a single GitHub repository input.
 * Returns `null` when the input cannot be understood (empty, unsafe or malformed).
 */
export function parseGitHubRepoInput(raw: string): ParsedGitHubRepo | null {
  return typeof raw === "string" ? parseSingleInput(raw) : null;
}
