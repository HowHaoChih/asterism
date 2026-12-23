import dns from "node:dns";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import { isIP, type LookupFunction } from "node:net";
import path from "node:path";
import { pipeline, Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";
import { checkGraphqlBody, isAllowedGraphqlHeader } from "./graphql-allowlist.ts";

const KNOWN_LLM_ENV_VARS = [
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "DEEPSEEK_API_KEY",
  "MINIMAX_API_KEY",
  "OPENROUTER_API_KEY",
  "XAI_API_KEY",
  "GROQ_API_KEY",
  "ASTERISM_LLM_API_KEY",
] as const;

export const OFFICIAL_LLM_ENV_ORIGINS: Readonly<Record<string, readonly string[]>> = {
  OPENAI_API_KEY: ["https://api.openai.com"],
  ANTHROPIC_API_KEY: ["https://api.anthropic.com"],
  GEMINI_API_KEY: ["https://generativelanguage.googleapis.com"],
  GOOGLE_API_KEY: ["https://generativelanguage.googleapis.com"],
  DEEPSEEK_API_KEY: ["https://api.deepseek.com"],
  MINIMAX_API_KEY: ["https://api.minimaxi.com", "https://api.minimax.io"],
  OPENROUTER_API_KEY: ["https://openrouter.ai"],
  XAI_API_KEY: ["https://api.x.ai"],
  GROQ_API_KEY: ["https://api.groq.com"],
};

const VALID_ENV_VAR_RE = /^[A-Z][A-Z0-9_]*$/;
const GENERIC_ASTERISM_ENV_RE = /^ASTERISM_[A-Z0-9_]+$/;
const FORBIDDEN_LLM_ENV_VARS = new Set(["GITHUB_TOKEN", "GH_TOKEN"]);

const MAX_PROXY_BODY_BYTES = 2 * 1024 * 1024;
/** Only for creating or updating a gist: a large library with notes takes 2.3 to 4 MB. */
const MAX_GIST_BODY_BYTES = 8 * 1024 * 1024;
export const MAX_PROXY_RESPONSE_BYTES = 8 * 1024 * 1024;
export const MAX_REDIRECT_HOPS = 3;
/** Most headers a proxied request may carry; the desktop shell has the same limit. */
export const MAX_REQUEST_HEADERS = 256;
const OLLAMA_TAGS_TIMEOUT_MS = 800;

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const SENSITIVE_AUTH_HEADERS = new Set([
  "authorization",
  "x-api-key",
  "x-goog-api-key",
  "proxy-authorization",
  "cookie",
]);

type EnvMap = Record<string, string | undefined>;

export interface DnsLookupAddress {
  address: string;
  family: number;
}

export type DnsLookupFn = (
  hostname: string,
  options: { all: true },
) => Promise<DnsLookupAddress[]>;

const defaultDnsLookup: DnsLookupFn = async (hostname, options) =>
  dns.promises.lookup(hostname, options);

const BUILTIN_LLM_ENDPOINTS: ReadonlyArray<{ baseUrl: string; envVars: readonly string[] }> = [
  { baseUrl: "https://api.openai.com/v1", envVars: ["OPENAI_API_KEY"] },
  { baseUrl: "https://api.anthropic.com/v1", envVars: ["ANTHROPIC_API_KEY"] },
  {
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    envVars: ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
  },
  { baseUrl: "https://api.deepseek.com", envVars: ["DEEPSEEK_API_KEY"] },
  { baseUrl: "https://api.minimaxi.com/v1", envVars: ["MINIMAX_API_KEY"] },
  { baseUrl: "https://api.minimax.io/v1", envVars: ["MINIMAX_API_KEY"] },
  { baseUrl: "https://openrouter.ai/api/v1", envVars: ["OPENROUTER_API_KEY"] },
  { baseUrl: "https://api.x.ai/v1", envVars: ["XAI_API_KEY"] },
  { baseUrl: "https://api.groq.com/openai/v1", envVars: ["GROQ_API_KEY"] },
];

const PRESET_DEFAULT_ENV_VARS: Record<LocalLlmProfileSummary["providerPreset"], readonly string[]> = {
  openai: ["OPENAI_API_KEY"],
  anthropic: ["ANTHROPIC_API_KEY"],
  gemini: ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
  deepseek: ["DEEPSEEK_API_KEY"],
  minimax: ["MINIMAX_API_KEY"],
  openrouter: ["OPENROUTER_API_KEY"],
  xai: ["XAI_API_KEY"],
  ollama: ["ASTERISM_LLM_API_KEY"],
  custom: ["ASTERISM_LLM_API_KEY"],
};

export interface LocalLlmProfileSummary {
  name: string;
  protocol: "openai-responses" | "openai-chat" | "anthropic" | "gemini" | "ollama";
  providerPreset:
    | "openai"
    | "anthropic"
    | "gemini"
    | "deepseek"
    | "minimax"
    | "openrouter"
    | "xai"
    | "ollama"
    | "custom";
  baseUrl: string;
  model: string;
  apiKeyEnv?: string;
  allowOfficialKeyOnCustomOrigin?: boolean;
  maxTokens?: number;
  tokenParam?: "max_tokens" | "max_completion_tokens";
  extra?: Record<string, unknown>;
  hasEnvKey: boolean;
}

export interface LocalFollowConfigSummary {
  me: string;
  language?: string;
  tastemakers: Array<{ login: string; note: string; weight: number }>;
  excluded: Record<string, string>;
  gems?: {
    minStars?: number;
    maxStars?: number;
    excludeOwnOrgs?: boolean;
    excludePersonal?: boolean;
    excludeCuratedLists?: boolean;
    excludeOwners?: string[];
  };
  llmProfiles: Record<string, LocalLlmProfileSummary>;
  defaultLlmProfile: string | null;
}

export interface LocalBootstrapPayload {
  available: true;
  detectedEnvVars: string[];
  hasGithubToken: boolean;
  followConfig: LocalFollowConfigSummary | null;
  ollamaModels: string[];
}

export interface LocalBridgeOptions {
  env?: EnvMap;
  /** Replaces the network, for tests. Without it, proxied requests use `fetchPinned`. */
  fetchImpl?: typeof fetch;
  dnsLookup?: DnsLookupFn;
  followConfigPath?: string;
  getFollowConfig?: (env: EnvMap) => {
    summary: LocalFollowConfigSummary | null;
    referencedEnvVars: string[];
  };
  maxResponseBytes?: number;
  maxRedirects?: number;
}

type ProxyMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

interface ProxyRequestBody {
  url: string;
  method?: ProxyMethod;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  auth?: {
    kind: "github" | "llm";
    envVar?: string;
    headerStyle?: "bearer" | "x-api-key" | "x-goog-api-key";
  };
}

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(THIS_DIR, "../../..");
const FOLLOW_CONFIG_PATH = path.join(REPO_ROOT, "config", "follow.json");

/**
 * Resolves the GitHub token from the process environment.
 *
 * `GITHUB_TOKEN` wins over `GH_TOKEN`, and a blank or whitespace-only value counts as
 * absent: a stale empty variable must never shadow a usable `GH_TOKEN`. The desktop
 * shell resolves the token the same way (see `security.rs`), so both runtimes behave
 * identically.
 */
export function resolveGithubToken(env: EnvMap = process.env): string {
  const primary = (env.GITHUB_TOKEN ?? "").trim();
  if (primary) return primary;
  return (env.GH_TOKEN ?? "").trim();
}

export function isValidEnvVarName(name: string): boolean {
  return name.length > 0 && name.length <= 64 && VALID_ENV_VAR_RE.test(name);
}

export function isOfficialLlmEnvVar(name: string): boolean {
  return Object.prototype.hasOwnProperty.call(OFFICIAL_LLM_ENV_ORIGINS, name);
}

export function isOfficialOriginForEnvVar(envVar: string, origin: string): boolean {
  const allowedOrigins = OFFICIAL_LLM_ENV_ORIGINS[envVar];
  return Boolean(allowedOrigins && allowedOrigins.includes(origin));
}

export function normalizeHostname(hostname: string): string {
  return hostname
    .trim()
    .replace(/^\[|\]$/g, "")
    .toLowerCase()
    .replace(/\.+$/, "");
}

function isAllowedHostHeader(host: string | undefined): boolean {
  if (!host) return false;
  return /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host.trim());
}

function isAllowedOriginHeader(origin: string | undefined): boolean {
  if (!origin) return true; // same-origin GET or curl/local tool without Origin
  return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(origin.trim());
}

function isAllowedSecFetchSite(secFetchSite: string | undefined): boolean {
  if (!secFetchSite) return true;
  const val = secFetchSite.trim().toLowerCase();
  return val === "same-origin" || val === "none";
}

function validateLocalRequest(req: IncomingMessage): { ok: true } | { ok: false; reason: string } {
  const host = typeof req.headers.host === "string" ? req.headers.host : undefined;
  if (!isAllowedHostHeader(host)) {
    return { ok: false, reason: "Forbidden Host header: local bridge accepts localhost only." };
  }
  const origin = typeof req.headers.origin === "string" ? req.headers.origin : undefined;
  if (!isAllowedOriginHeader(origin)) {
    return { ok: false, reason: "Forbidden Origin header: cross-origin requests are blocked." };
  }
  const secFetchSite =
    typeof req.headers["sec-fetch-site"] === "string" ? req.headers["sec-fetch-site"] : undefined;
  if (!isAllowedSecFetchSite(secFetchSite)) {
    return { ok: false, reason: "Forbidden cross-site request." };
  }
  return { ok: true };
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.end(body);
}

function getOllamaBaseUrl(env: EnvMap = process.env): string {
  const raw = (env.OLLAMA_HOST ?? env.OLLAMA_BASE_URL ?? "").trim();
  if (!raw) return "http://127.0.0.1:11434";
  try {
    const normalized = raw.replace(/^0\.0\.0\.0(?=:|$)/, "127.0.0.1");
    const withScheme = /^https?:\/\//i.test(normalized) ? normalized : `http://${normalized}`;
    const u = new URL(withScheme);
    if (u.hostname === "0.0.0.0") {
      u.hostname = "127.0.0.1";
    }
    if (
      u.hostname === "127.0.0.1" ||
      u.hostname === "localhost" ||
      u.hostname === "[::1]" ||
      u.hostname === "::1"
    ) {
      return `${u.protocol}//${u.host}`;
    }
  } catch {
    // fallback to default
  }
  return "http://127.0.0.1:11434";
}

function isAllowedOllamaTarget(parsed: URL, env: EnvMap = process.env): boolean {
  const host = parsed.hostname.toLowerCase();
  const isLoopback = host === "127.0.0.1" || host === "localhost" || host === "[::1]" || host === "::1";
  if (!isLoopback) return false;
  const effectivePort = parsed.port || (parsed.protocol === "https:" ? "443" : "80");
  if (effectivePort === "11434") return true;
  try {
    const ollamaOrigin = new URL(getOllamaBaseUrl(env)).origin;
    return parsed.origin === ollamaOrigin;
  } catch {
    return false;
  }
}

function parseIpv4Parts(ip: string): [number, number, number, number] | null {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!match) return null;
  const a = Number(match[1]);
  const b = Number(match[2]);
  const c = Number(match[3]);
  const d = Number(match[4]);
  if (a > 255 || b > 255 || c > 255 || d > 255) return null;
  return [a, b, c, d];
}

/** `198.18.0.0/15` (RFC 2544). */
function isBenchmarkingIpv4(a: number, b: number): boolean {
  return a === 198 && (b === 18 || b === 19);
}

/**
 * Addresses that are not public web hosts: everything IANA lists as not globally reachable,
 * plus the host endpoints that cloud providers put on other addresses.
 */
function isBlockedIpv4Parts(a: number, b: number, c: number, d: number): boolean {
  if (a === 0 || a === 10 || a === 127) return true; // unspecified, RFC1918, loopback
  if (a === 169 && b === 254) return true; // link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
  if (a === 192 && b === 168) return true; // RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT / Alibaba metadata
  if (a === 192 && b === 0 && c === 0) return true; // protocol assignments / Oracle Cloud metadata
  if (a === 192 && b === 0 && c === 2) return true; // TEST-NET-1
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a === 192 && b === 88 && c === 99) return true; // retired 6to4 relays
  if (isBenchmarkingIpv4(a, b)) return true;
  if (a === 168 && b === 63 && c === 129 && d === 16) return true; // Azure host endpoint
  if (a >= 224) return true; // multicast / reserved / broadcast
  return false;
}

/** Applies the IPv4 rules to an IPv4 address carried by two IPv6 groups. */
function isBlockedEmbeddedIpv4(high: number, low: number): boolean {
  return isBlockedIpv4Parts(high >> 8, high & 0xff, low >> 8, low & 0xff);
}

/**
 * Addresses that carry an IPv4 address are judged by it: IPv4-mapped (`::ffff:a.b.c.d`),
 * IPv4-compatible (`::a.b.c.d`), IPv4-translated (`::ffff:0:a.b.c.d`), NAT64 (`64:ff9b::/96`),
 * 6to4 (`2002::/16`) and ISATAP. Of the rest, only global unicast (`2000::/3`) without its
 * special-purpose blocks is public, so loopback, link-local, site-local, unique-local,
 * multicast and ranges that are not assigned yet are all refused.
 */
function isBlockedIpv6Groups(groups: number[]): boolean {
  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups;
  const zeroUpTo4 = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0;
  if (zeroUpTo4 && g4 === 0 && g5 === 0 && g6 === 0 && g7 <= 1) return true; // :: and ::1
  if (
    (zeroUpTo4 && g4 === 0 && (g5 === 0 || g5 === 0xffff)) ||
    (zeroUpTo4 && g4 === 0xffff && g5 === 0) ||
    (g0 === 0x64 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0)
  ) {
    return isBlockedEmbeddedIpv4(g6, g7);
  }
  if (g0 === 0x2002 && isBlockedEmbeddedIpv4(g1, g2)) return true;
  // ISATAP tunnel to a private host; a public 6to4 prefix can carry one too.
  if ((g4 === 0 || g4 === 0x200) && g5 === 0x5efe && isBlockedEmbeddedIpv4(g6, g7)) return true;
  return (
    (g0 & 0xe000) !== 0x2000 ||
    (g0 === 0x2001 && g1 < 0x200) || // protocol assignments: Teredo, benchmarking, ORCHID
    (g0 === 0x2001 && g1 === 0xdb8) || // documentation
    (g0 === 0x3fff && g1 < 0x1000) // documentation
  );
}

function parseIpv6Groups(rawIp: string): number[] | null {
  let ip = rawIp.trim().replace(/^\[|\]$/g, "").toLowerCase();
  const zoneIdx = ip.indexOf("%");
  if (zoneIdx !== -1) {
    ip = ip.slice(0, zoneIdx);
  }
  if (!ip || !ip.includes(":")) return null;

  // Handle embedded dotted-quad IPv4 suffix (e.g. ::ffff:169.254.169.254)
  if (ip.includes(".")) {
    const lastColon = ip.lastIndexOf(":");
    if (lastColon === -1) return null;
    const ipv4Part = parseIpv4Parts(ip.slice(lastColon + 1));
    if (!ipv4Part) return null;
    const hi = ((ipv4Part[0] << 8) | ipv4Part[1]).toString(16);
    const lo = ((ipv4Part[2] << 8) | ipv4Part[3]).toString(16);
    ip = `${ip.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const halves = ip.split("::");
  if (halves.length > 2) return null;

  const parseSegment = (segment: string): number[] | null => {
    if (!segment) return [];
    const parts = segment.split(":");
    const nums: number[] = [];
    for (const part of parts) {
      if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
      nums.push(parseInt(part, 16));
    }
    return nums;
  };

  const left = parseSegment(halves[0]);
  if (!left) return null;

  if (halves.length === 1) {
    return left.length === 8 ? left : null;
  }

  const right = parseSegment(halves[1]);
  if (!right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;

  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

export function isBlockedIpAddress(rawIp: string): boolean {
  let clean = rawIp.trim().replace(/^\[|\]$/g, "").toLowerCase();
  const zoneIdx = clean.indexOf("%");
  if (zoneIdx !== -1) {
    clean = clean.slice(0, zoneIdx);
  }
  if (!clean) return true;

  const ipv4 = parseIpv4Parts(clean);
  if (ipv4) {
    return isBlockedIpv4Parts(ipv4[0], ipv4[1], ipv4[2], ipv4[3]);
  }

  if (clean.includes(":")) {
    const groups = parseIpv6Groups(clean);
    return !groups || isBlockedIpv6Groups(groups); // malformed IPv6 fails closed
  }

  // Non-IP strings fail closed when passed to an IP checker
  return true;
}

/**
 * True when a hostname must not be reached because it resolves to `address`.
 *
 * `198.18.0.0/15` is refused when written in a URL, but accepted as a DNS answer: proxy tools
 * such as Clash and Surge ("fake-ip" mode) answer every lookup with an address from it and
 * route the connection by hostname, so refusing it would cut those users off completely.
 */
function isBlockedDnsAnswer(address: string): boolean {
  if (isIP(address) === 0) return true;
  const ipv4 = parseIpv4Parts(address);
  if (ipv4 && isBenchmarkingIpv4(ipv4[0], ipv4[1])) return false;
  return isBlockedIpAddress(address);
}

function isPrivateOrMetadataHost(hostname: string): boolean {
  const h = normalizeHostname(hostname);
  if (
    !h ||
    h === "localhost" ||
    h.endsWith(".localhost") ||
    h === "localdomain" ||
    h.endsWith(".localdomain") ||
    h === "ip6-localhost" ||
    h === "ip6-loopback" ||
    h.endsWith(".local") ||
    h.endsWith(".internal") ||
    h === "metadata.google.internal" ||
    h === "metadata" ||
    h === "instance-data"
  ) {
    return true;
  }

  if (isIP(h) !== 0 || parseIpv4Parts(h) !== null || h.includes(":")) {
    return isBlockedIpAddress(h);
  }

  return false;
}

/**
 * The URL parser rewrites tabs, line breaks, backslashes, default ports and `%2e%2e`, so a
 * request that carries the GitHub token must already be spelled the way it will be sent.
 */
function isPlainGithubApiUrl(rawUrl: string): boolean {
  if (!/^https:\/\/api\.github\.com(?:[/?#]|$)/.test(rawUrl)) return false;
  if (rawUrl !== rawUrl.trim() || /[\u0000-\u001f\u007f]/.test(rawUrl)) return false;
  const pathPart = rawUrl.split(/[?#]/, 1)[0];
  if (pathPart.includes("\\")) return false;
  if (/\/(?:\.|%2e){1,2}(?:\/|$)/i.test(pathPart)) return false;
  // Encoded separators and control characters, at any depth of encoding.
  return !/%(?:25)*(?:2f|5c|[01][0-9a-f]|7f)|%(?:25)+2e/i.test(pathPart);
}

export function validateProxyTarget(
  rawUrl: string,
  authKind?: "github" | "llm",
  options: { allowOllama?: boolean; env?: EnvMap } = {},
): { ok: true; url: URL } | { ok: false; reason: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: "Invalid target URL." };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, reason: "Only http and https URLs are permitted." };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, reason: "Credentials embedded in URL are not permitted." };
  }

  if (authKind === "github") {
    if (parsed.protocol !== "https:" || parsed.origin !== "https://api.github.com") {
      return { ok: false, reason: "GitHub auth proxy is restricted to https://api.github.com." };
    }
    if (!isPlainGithubApiUrl(rawUrl)) {
      return { ok: false, reason: "Ambiguous GitHub API URL: ports, traversal and encoded separators are not permitted." };
    }
    return { ok: true, url: parsed };
  }

  const allowOllama = options.allowOllama ?? true;
  if (allowOllama && isAllowedOllamaTarget(parsed, options.env)) {
    return { ok: true, url: parsed };
  }

  if (authKind === "llm" && parsed.protocol !== "https:") {
    return { ok: false, reason: "LLM auth proxy requires an https target (local Ollama excepted)." };
  }

  if (isPrivateOrMetadataHost(parsed.hostname)) {
    return { ok: false, reason: "Target host is a blocked private, loopback, or metadata address." };
  }

  return { ok: true, url: parsed };
}

const GITHUB_STAR_URL_RE =
  /^https:\/\/api\.github\.com\/user\/starred\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/**
 * PUT / DELETE on the user's own star of one repository.
 *
 * The raw string is matched (no query, no encoding tricks) and must also survive URL
 * parsing unchanged, because `.` and `..` satisfy the charset but are resolved as path
 * traversal (`/user/starred/../x`).
 */
export function isAllowedGithubStarWrite(rawUrl: string): boolean {
  if (!GITHUB_STAR_URL_RE.test(rawUrl)) return false;
  try {
    return new URL(rawUrl).href === rawUrl;
  } catch {
    return false;
  }
}

const GITHUB_FOLLOW_URL_RE =
  /^https:\/\/api\.github\.com\/user\/following\/[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;

/**
 * PUT / DELETE on the user's own follow of one account.
 *
 * The raw string is matched against GitHub's username rules, so dots, slashes, queries,
 * ports and encodings never qualify.
 */
export function isAllowedGithubFollowWrite(rawUrl: string): boolean {
  return GITHUB_FOLLOW_URL_RE.test(rawUrl);
}

const GITHUB_API_HOST = "api.github.com";
const GITHUB_GRAPHQL_URL = "https://api.github.com/graphql";
const GITHUB_GISTS_URL = "https://api.github.com/gists";
const GITHUB_GIST_URL_RE = /^https:\/\/api\.github\.com\/gists\/[A-Za-z0-9]{6,64}$/;

/**
 * The only gist writes: creating one (POST /gists) and updating one (PATCH /gists/{id}).
 * The raw string is matched, so queries, ports, encodings and traversal never qualify.
 */
export function isAllowedGithubGistWrite(method: string, rawUrl: string): boolean {
  if (method === "POST") return rawUrl === GITHUB_GISTS_URL;
  return method === "PATCH" && GITHUB_GIST_URL_RE.test(rawUrl);
}

/** True when a request reaches the GitHub API or asks for the GitHub token. */
function isGithubApiRequest(rawUrl: string, authKind: string | undefined): boolean {
  if (authKind === "github") return true;
  try {
    return new URL(rawUrl.trim()).hostname.replace(/\.+$/, "") === GITHUB_API_HOST;
  } catch {
    return false; // rejected by target validation
  }
}

/**
 * Outcome of a single redirect hop.
 *
 * `stripAuth` mirrors the bridge behaviour: credentials are dropped as soon as the hop
 * leaves the origin the request started on, so a redirect can never leak a token to a
 * third-party host.
 */
export interface RedirectPolicyDecision {
  ok: boolean;
  /** Machine-readable reason for a rejected hop. */
  reason?: string;
  /** HTTP status the bridge should answer with when the hop is rejected. */
  status?: 403 | 502;
  /** True when the hop leaves the initial origin and auth headers must be dropped. */
  stripAuth: boolean;
  /** True when the hop stays on the initial origin. */
  sameOrigin: boolean;
  /** The absolute redirect target (only set when `ok` is true). */
  nextUrl?: URL;
}

/**
 * Pure redirect policy shared by the bridge and the desktop shell.
 *
 * Rules:
 * - the `Location` header must resolve to an absolute URL;
 * - an authenticated request may never downgrade to `http:` (local Ollama excepted);
 * - credentials are stripped as soon as the hop leaves the initial origin.
 */
export function evaluateRedirectPolicy(params: {
  initialUrl: URL;
  currentUrl: URL;
  location: string;
  /** True when the request carries (or asked to inject) credentials. */
  hasAuth: boolean;
  /** True when the initial target was the local Ollama endpoint. */
  ollama: boolean;
}): RedirectPolicyDecision {
  let nextUrl: URL;
  try {
    nextUrl = new URL(params.location, params.currentUrl);
  } catch {
    return {
      ok: false,
      reason: "invalid redirect Location header.",
      status: 502,
      stripAuth: false,
      sameOrigin: false,
    };
  }

  const sameOrigin =
    nextUrl.origin === params.currentUrl.origin &&
    params.currentUrl.origin === params.initialUrl.origin;

  if (params.hasAuth && !params.ollama && nextUrl.protocol !== "https:") {
    return {
      ok: false,
      reason: "authenticated requests cannot downgrade to non-https.",
      status: 403,
      stripAuth: !sameOrigin,
      sameOrigin,
    };
  }

  return { ok: true, stripAuth: !sameOrigin, sameOrigin, nextUrl };
}

/**
 * Validates a target and everything its hostname resolves to.
 *
 * `addresses` are the accepted DNS answers, so the caller can connect to exactly those. It is
 * empty when there was nothing to resolve (IP literals and local Ollama).
 */
export async function validateProxyTargetWithDns(
  rawUrl: string,
  options: {
    authKind?: "github" | "llm";
    allowOllama?: boolean;
    dnsLookup?: DnsLookupFn;
    env?: EnvMap;
  } = {},
): Promise<
  { ok: true; url: URL; addresses: string[] } | { ok: false; status: 403 | 502; reason: string }
> {
  const staticCheck = validateProxyTarget(rawUrl, options.authKind, {
    allowOllama: options.allowOllama,
    env: options.env,
  });
  if (!staticCheck.ok) {
    return { ok: false, status: 403, reason: staticCheck.reason };
  }

  const parsed = staticCheck.url;
  const allowOllama = options.allowOllama ?? true;
  if (allowOllama && isAllowedOllamaTarget(parsed, options.env)) {
    return { ok: true, url: parsed, addresses: [] };
  }

  const normalizedHost = normalizeHostname(parsed.hostname);
  if (isIP(normalizedHost) !== 0 || parseIpv4Parts(normalizedHost) !== null || normalizedHost.includes(":")) {
    if (isBlockedIpAddress(normalizedHost)) {
      return {
        ok: false,
        status: 403,
        reason: "Target IP address is a blocked private, loopback, or metadata address.",
      };
    }
    return { ok: true, url: parsed, addresses: [] };
  }

  const dnsLookup = options.dnsLookup ?? defaultDnsLookup;
  let records: DnsLookupAddress[];
  try {
    records = await dnsLookup(normalizedHost, { all: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "DNS lookup failed";
    return { ok: false, status: 502, reason: `DNS resolution failed for '${normalizedHost}': ${msg}` };
  }

  if (!Array.isArray(records) || records.length === 0) {
    return {
      ok: false,
      status: 502,
      reason: `DNS resolution returned no addresses for '${normalizedHost}'.`,
    };
  }

  for (const record of records) {
    if (!record || typeof record.address !== "string" || isBlockedDnsAnswer(record.address)) {
      return {
        ok: false,
        status: 403,
        reason: `Target host '${normalizedHost}' resolved to a blocked private, loopback, or metadata IP address.`,
      };
    }
  }

  return { ok: true, url: parsed, addresses: records.map((record) => record.address) };
}

/** Hop-by-hop headers that `fetch` refuses to send as well. */
const UNSENDABLE_HEADERS = ["expect", "keep-alive", "transfer-encoding", "upgrade"];

/**
 * `fetch` for one hop, connected to addresses that already passed the SSRF check. A second
 * lookup could return a private address (DNS rebinding), so the hostname is not resolved again.
 * It is still what the `Host` header, SNI and the certificate check use. Redirects are never
 * followed.
 *
 * With an empty `addresses` (IP literals and local Ollama) the host is connected to as written.
 * When Node is told to use the proxy from the environment, that proxy resolves the hostname.
 */
export async function fetchPinned(
  target: string,
  init: Pick<RequestInit, "method" | "headers"> & { body?: string; signal?: AbortSignal },
  addresses: readonly string[],
): Promise<Response> {
  const url = new URL(target);
  const transport = url.protocol === "https:" ? https : http;
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const { proxyEnv } = (transport.globalAgent as https.Agent).options;

  const headers = new Headers(init.headers);
  const unsendable = UNSENDABLE_HEADERS.find((name) => headers.has(name));
  if (unsendable) throw new TypeError(`Header '${unsendable}' cannot be sent.`);
  if (!headers.has("accept")) headers.set("accept", "*/*");
  if (!headers.has("user-agent")) headers.set("user-agent", "node"); // GitHub requires one
  headers.set("accept-encoding", "gzip, br");

  const pinned = addresses.map((address) => ({ address, family: isIP(address) }));
  const lookup: LookupFunction = (host, options, callback) => {
    if (host !== hostname && proxyEnv) {
      dns.lookup(host, options, callback); // the proxy itself
    } else if (host !== hostname || pinned.length === 0) {
      callback(new Error(`Refused to resolve '${host}'.`), "", 0);
    } else if (options.all) {
      callback(null, pinned);
    } else {
      callback(null, pinned[0].address, pinned[0].family);
    }
  };

  return new Promise((resolve, reject) => {
    const request = transport.request(
      url,
      {
        method: init.method,
        headers: Object.fromEntries(headers),
        // A connection of its own, so no socket is shared with other code.
        agent: new transport.Agent({ proxyEnv }),
        lookup: pinned.length > 0 ? lookup : undefined,
        ...(isIP(hostname) === 0 && { servername: normalizeHostname(hostname) }),
        signal: init.signal,
      },
      (message) => {
        try {
          resolve(toFetchResponse(message));
        } catch (err) {
          message.destroy();
          reject(err);
        }
      },
    );
    request.on("error", reject);
    request.end(init.body);
  });
}

function toFetchResponse(message: IncomingMessage): Response {
  const status = message.statusCode ?? 0;
  const headers = new Headers();
  for (let i = 0; i + 1 < message.rawHeaders.length; i += 2) {
    headers.append(message.rawHeaders[i], message.rawHeaders[i + 1]);
  }
  if (status === 204 || status === 205 || status === 304) {
    message.resume();
    return new Response(null, { status, headers });
  }
  const encoding = (headers.get("content-encoding") ?? "").trim().toLowerCase();
  const decoder =
    encoding === "gzip" || encoding === "x-gzip"
      ? zlib.createGunzip({ finishFlush: zlib.constants.Z_SYNC_FLUSH })
      : encoding === "br"
        ? zlib.createBrotliDecompress({ finishFlush: zlib.constants.BROTLI_OPERATION_FLUSH })
        : null;
  // Lenient about the end of the data, like `fetch`: servers send empty and cut-off bodies.
  // A failure on either side destroys both streams, so the reader of the body sees it.
  const body = decoder ? pipeline(message, decoder, () => {}) : message;
  return new Response(Readable.toWeb(body) as ReadableStream<Uint8Array>, { status, headers });
}

function inferProtocol(
  baseUrl: string,
  explicit?: unknown,
): LocalLlmProfileSummary["protocol"] {
  if (
    explicit === "openai-responses" ||
    explicit === "openai-chat" ||
    explicit === "anthropic" ||
    explicit === "gemini" ||
    explicit === "ollama"
  ) {
    return explicit;
  }
  const low = baseUrl.toLowerCase();
  if (low.includes("api.anthropic.com") || low.includes("/anthropic")) return "anthropic";
  if (low.includes("generativelanguage.googleapis.com") && !low.includes("/openai")) return "gemini";
  if (low.includes(":11434") && !low.includes("/v1")) return "ollama";
  return "openai-chat";
}

function inferPreset(
  baseUrl: string,
  profileName: string,
  protocol: LocalLlmProfileSummary["protocol"],
): LocalLlmProfileSummary["providerPreset"] {
  const lowUrl = baseUrl.toLowerCase();
  const lowName = profileName.toLowerCase();
  if (lowUrl.includes("api.openai.com")) return "openai";
  if (lowUrl.includes("api.anthropic.com")) return "anthropic";
  if (lowUrl.includes("generativelanguage.googleapis.com")) return "gemini";
  if (lowUrl.includes("api.deepseek.com") || lowName.includes("deepseek")) return "deepseek";
  if (lowUrl.includes("minimaxi.com") || lowUrl.includes("minimax.io") || lowName.includes("minimax")) {
    return "minimax";
  }
  if (lowUrl.includes("openrouter.ai")) return "openrouter";
  if (lowUrl.includes("api.x.ai") || lowName === "xai" || lowName === "grok") return "xai";
  if (lowUrl.includes(":11434") || protocol === "ollama" || lowName === "ollama") return "ollama";
  return "custom";
}

function tryGetOrigin(baseUrl: string): string | null {
  try {
    const parsed = new URL(baseUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.origin && parsed.origin !== "null" ? parsed.origin : null;
  } catch {
    return null;
  }
}

function parseSingleProfile(
  name: string,
  raw: Record<string, unknown>,
  env: EnvMap = process.env,
): LocalLlmProfileSummary | null {
  const baseUrl =
    typeof raw.base_url === "string"
      ? raw.base_url.trim()
      : typeof raw.baseUrl === "string"
        ? raw.baseUrl.trim()
        : "";
  const model = typeof raw.model === "string" ? raw.model.trim() : "";
  if (!baseUrl && !model) return null;

  const rawApiKeyEnv =
    typeof raw.api_key_env === "string" && raw.api_key_env.trim()
      ? raw.api_key_env.trim()
      : typeof raw.apiKeyEnv === "string" && raw.apiKeyEnv.trim()
        ? raw.apiKeyEnv.trim()
        : undefined;

  const apiKeyEnv =
    rawApiKeyEnv && isValidEnvVarName(rawApiKeyEnv) && !FORBIDDEN_LLM_ENV_VARS.has(rawApiKeyEnv)
      ? rawApiKeyEnv
      : undefined;

  const allowOfficialKeyOnCustomOrigin =
    raw.allow_official_key_on_custom_origin === true || raw.allowOfficialKeyOnCustomOrigin === true
      ? true
      : undefined;

  const protocol = inferProtocol(baseUrl, raw.protocol);
  const providerPreset = inferPreset(baseUrl, name, protocol);
  const maxTokens =
    typeof raw.max_tokens === "number" && Number.isFinite(raw.max_tokens)
      ? raw.max_tokens
      : typeof raw.maxTokens === "number" && Number.isFinite(raw.maxTokens)
        ? raw.maxTokens
        : undefined;

  const rawTokenParam = raw.token_param ?? raw.tokenParam;
  const tokenParam =
    rawTokenParam === "max_completion_tokens" || rawTokenParam === "max_tokens"
      ? rawTokenParam
      : undefined;

  const extra =
    raw.extra && typeof raw.extra === "object" && !Array.isArray(raw.extra)
      ? (raw.extra as Record<string, unknown>)
      : undefined;

  const origin = tryGetOrigin(baseUrl);
  const canUseApiKeyEnv = Boolean(
    apiKeyEnv &&
      (!isOfficialLlmEnvVar(apiKeyEnv) ||
        (origin && isOfficialOriginForEnvVar(apiKeyEnv, origin)) ||
        allowOfficialKeyOnCustomOrigin ||
        env.ASTERISM_ALLOW_CUSTOM_ORIGIN_OFFICIAL_KEYS === "1"),
  );

  const hasEnvKey = Boolean(
    (canUseApiKeyEnv && apiKeyEnv && env[apiKeyEnv]?.trim()) || env.ASTERISM_LLM_API_KEY?.trim(),
  );

  const summary: LocalLlmProfileSummary = {
    name,
    protocol,
    providerPreset,
    baseUrl,
    model,
    apiKeyEnv,
    maxTokens,
    tokenParam,
    extra,
    hasEnvKey,
  };
  if (allowOfficialKeyOnCustomOrigin) {
    summary.allowOfficialKeyOnCustomOrigin = true;
  }
  return summary;
}

export function parseLocalFollowConfig(
  parsed: unknown,
  env: EnvMap = process.env,
): {
  summary: LocalFollowConfigSummary | null;
  referencedEnvVars: string[];
} {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { summary: null, referencedEnvVars: [] };
  }
  try {
    const obj = parsed as Record<string, unknown>;
    const referencedEnvVars: string[] = [];
    const llmProfiles: Record<string, LocalLlmProfileSummary> = {};
    let defaultLlmProfile: string | null = null;

    const llmRaw = obj.llm;
    if (llmRaw && typeof llmRaw === "object" && !Array.isArray(llmRaw)) {
      const llmObj = llmRaw as Record<string, unknown>;
      if (llmObj.profiles && typeof llmObj.profiles === "object" && !Array.isArray(llmObj.profiles)) {
        const profilesObj = llmObj.profiles as Record<string, unknown>;
        for (const [profileName, profileVal] of Object.entries(profilesObj)) {
          if (profileVal && typeof profileVal === "object" && !Array.isArray(profileVal)) {
            const prof = parseSingleProfile(profileName, profileVal as Record<string, unknown>, env);
            if (prof) {
              llmProfiles[profileName] = prof;
              if (prof.apiKeyEnv) referencedEnvVars.push(prof.apiKeyEnv);
            }
          }
        }
        if (typeof llmObj.default === "string" && llmProfiles[llmObj.default]) {
          defaultLlmProfile = llmObj.default;
        } else {
          defaultLlmProfile = Object.keys(llmProfiles)[0] ?? null;
        }
      } else {
        const single = parseSingleProfile("default", llmObj, env);
        if (single) {
          llmProfiles.default = single;
          defaultLlmProfile = "default";
          if (single.apiKeyEnv) referencedEnvVars.push(single.apiKeyEnv);
        }
      }
    }

    const tastemakers = Array.isArray(obj.tastemakers)
      ? obj.tastemakers
          .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === "object"))
          .filter((t) => typeof t.login === "string" && t.login.trim().length > 0)
          .map((t) => ({
            login: String(t.login).trim(),
            note: typeof t.note === "string" ? t.note : "",
            weight: typeof t.weight === "number" && Number.isFinite(t.weight) ? t.weight : 1.0,
          }))
      : [];

    const excluded: Record<string, string> = {};
    if (obj.excluded && typeof obj.excluded === "object" && !Array.isArray(obj.excluded)) {
      for (const [k, v] of Object.entries(obj.excluded as Record<string, unknown>)) {
        if (typeof k === "string" && k.trim()) {
          excluded[k.trim()] = typeof v === "string" ? v : "";
        }
      }
    }

    let gems: LocalFollowConfigSummary["gems"];
    if (obj.gems && typeof obj.gems === "object" && !Array.isArray(obj.gems)) {
      const g = obj.gems as Record<string, unknown>;
      gems = {
        minStars:
          typeof g.min_stars === "number"
            ? g.min_stars
            : typeof g.minStars === "number"
              ? g.minStars
              : undefined,
        maxStars:
          typeof g.max_stars === "number"
            ? g.max_stars
            : typeof g.maxStars === "number"
              ? g.maxStars
              : undefined,
        excludeOwnOrgs:
          typeof g.exclude_own_orgs === "boolean"
            ? g.exclude_own_orgs
            : typeof g.excludeOwnOrgs === "boolean"
              ? g.excludeOwnOrgs
              : undefined,
        excludePersonal:
          typeof g.exclude_personal === "boolean"
            ? g.exclude_personal
            : typeof g.excludePersonal === "boolean"
              ? g.excludePersonal
              : undefined,
        excludeCuratedLists:
          typeof g.exclude_curated_lists === "boolean"
            ? g.exclude_curated_lists
            : typeof g.excludeCuratedLists === "boolean"
              ? g.excludeCuratedLists
              : undefined,
        excludeOwners: Array.isArray(g.exclude_owners)
          ? g.exclude_owners.map(String)
          : Array.isArray(g.excludeOwners)
            ? g.excludeOwners.map(String)
            : undefined,
      };
    }

    return {
      summary: {
        me: typeof obj.me === "string" ? obj.me.trim() : "",
        language: typeof obj.language === "string" ? obj.language.trim() : undefined,
        tastemakers,
        excluded,
        gems,
        llmProfiles,
        defaultLlmProfile,
      },
      referencedEnvVars,
    };
  } catch {
    return { summary: null, referencedEnvVars: [] };
  }
}

interface FollowConfigCacheEntry {
  filePath: string;
  mtimeMs: number;
  size: number;
  rawParsed: unknown;
}

let followConfigCache: FollowConfigCacheEntry | null = null;

export function clearFollowConfigCache(): void {
  followConfigCache = null;
}

export function readLocalFollowConfig(
  env: EnvMap = process.env,
  filePath: string = FOLLOW_CONFIG_PATH,
): {
  summary: LocalFollowConfigSummary | null;
  referencedEnvVars: string[];
} {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(filePath);
  } catch {
    if (followConfigCache?.filePath === filePath) {
      followConfigCache = null;
    }
    return { summary: null, referencedEnvVars: [] };
  }

  if (
    followConfigCache &&
    followConfigCache.filePath === filePath &&
    followConfigCache.mtimeMs === stat.mtimeMs &&
    followConfigCache.size === stat.size
  ) {
    return parseLocalFollowConfig(followConfigCache.rawParsed, env);
  }

  try {
    const rawText = fs.readFileSync(filePath, "utf-8");
    const rawParsed = JSON.parse(rawText);
    followConfigCache = {
      filePath,
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      rawParsed,
    };
    return parseLocalFollowConfig(rawParsed, env);
  } catch {
    if (followConfigCache?.filePath === filePath) {
      followConfigCache = null;
    }
    return { summary: null, referencedEnvVars: [] };
  }
}

function getAllowedLlmEnvVarSet(extraReferenced: string[]): Set<string> {
  const set = new Set<string>(KNOWN_LLM_ENV_VARS);
  for (const name of extraReferenced) {
    if (isValidEnvVarName(name) && !FORBIDDEN_LLM_ENV_VARS.has(name)) {
      set.add(name);
    }
  }
  return set;
}

function isOfficialKeyAllowedForOrigin(
  envVar: string,
  origin: string,
  allowOnCustomOrigin: boolean,
  env: EnvMap,
): boolean {
  if (!isOfficialLlmEnvVar(envVar)) return true;
  if (isOfficialOriginForEnvVar(envVar, origin)) return true;
  if (allowOnCustomOrigin || env.ASTERISM_ALLOW_CUSTOM_ORIGIN_OFFICIAL_KEYS === "1") return true;
  return false;
}

function hasExplicitOfficialKeyOverride(
  followConfig: LocalFollowConfigSummary | null,
  origin: string,
  envVar: string,
  env: EnvMap,
): boolean {
  if (env.ASTERISM_ALLOW_CUSTOM_ORIGIN_OFFICIAL_KEYS === "1") return true;
  if (!followConfig?.llmProfiles) return false;
  for (const profile of Object.values(followConfig.llmProfiles)) {
    if (!profile.allowOfficialKeyOnCustomOrigin) continue;
    if (tryGetOrigin(profile.baseUrl) !== origin) continue;
    const configured = profile.apiKeyEnv?.trim();
    if (
      configured === envVar ||
      (configured === "GEMINI_API_KEY" && envVar === "GOOGLE_API_KEY") ||
      (configured === "GOOGLE_API_KEY" && envVar === "GEMINI_API_KEY")
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Builds the whitelist of LLM target origins (scheme + host + port) mapped to the
 * environment variables that may be injected for that origin. Only origins derived
 * from built-in provider presets, local Ollama, or configured config/follow.json LLM
 * profiles are trusted with server-side secrets. Official provider keys are bound to
 * their official origins by default and will not be bound to custom third-party origins
 * unless explicitly opted in.
 */
/**
 * Origins declared by the user in config/follow.json LLM profiles.
 *
 * Generic ASTERISM_* keys (user-owned gateway credentials) are only injected into
 * these explicitly configured origins. Built-in official provider origins must not
 * receive arbitrary ASTERISM_* environment variables, otherwise any ASTERISM_-prefixed
 * secret in the process environment could be exfiltrated to a third-party provider.
 */
export function collectConfiguredLlmOrigins(
  followConfig: LocalFollowConfigSummary | null,
): Set<string> {
  const origins = new Set<string>();
  if (!followConfig?.llmProfiles) return origins;
  for (const profile of Object.values(followConfig.llmProfiles)) {
    const origin = tryGetOrigin(profile.baseUrl);
    if (origin) origins.add(origin);
  }
  return origins;
}

export function collectAllowedLlmOrigins(
  followConfig: LocalFollowConfigSummary | null,
  env: EnvMap = process.env,
): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();

  const addOrigin = (
    baseUrl: string,
    envVars: readonly string[],
    allowOfficialOnCustom = false,
  ): void => {
    const origin = tryGetOrigin(baseUrl);
    if (!origin) return;
    let set = map.get(origin);
    if (!set) {
      set = new Set<string>();
      map.set(origin, set);
    }
    for (const rawName of envVars) {
      const name = rawName.trim();
      if (!name || !isValidEnvVarName(name) || FORBIDDEN_LLM_ENV_VARS.has(name)) continue;
      if (!isOfficialKeyAllowedForOrigin(name, origin, allowOfficialOnCustom, env)) {
        continue;
      }
      set.add(name);
      if (name === "GEMINI_API_KEY") set.add("GOOGLE_API_KEY");
      if (name === "GOOGLE_API_KEY") set.add("GEMINI_API_KEY");
    }
    set.add("ASTERISM_LLM_API_KEY");
  };

  for (const endpoint of BUILTIN_LLM_ENDPOINTS) {
    addOrigin(endpoint.baseUrl, endpoint.envVars);
  }

  addOrigin(getOllamaBaseUrl(env), ["ASTERISM_LLM_API_KEY"]);
  addOrigin("http://127.0.0.1:11434", ["ASTERISM_LLM_API_KEY"]);
  addOrigin("http://localhost:11434", ["ASTERISM_LLM_API_KEY"]);
  addOrigin("http://[::1]:11434", ["ASTERISM_LLM_API_KEY"]);

  if (followConfig?.llmProfiles) {
    for (const profile of Object.values(followConfig.llmProfiles)) {
      const envVars: string[] = [];
      if (typeof profile.apiKeyEnv === "string" && profile.apiKeyEnv.trim()) {
        envVars.push(profile.apiKeyEnv.trim());
      } else {
        envVars.push(...(PRESET_DEFAULT_ENV_VARS[profile.providerPreset] ?? ["ASTERISM_LLM_API_KEY"]));
      }
      addOrigin(profile.baseUrl, envVars, Boolean(profile.allowOfficialKeyOnCustomOrigin));
    }
  }

  return map;
}

export type ProxyAuthResolution =
  | { ok: true; headers: Record<string, string> }
  | { ok: false; status: number; error: string };

/**
 * Resolves server-side auth headers to inject for a proxied request.
 * Enforces that GitHub tokens only go to https://api.github.com, official LLM keys
 * only go to their official origins by default, and custom LLM origins only receive
 * generic ASTERISM_* keys or explicitly bound non-official env vars.
 */
export function resolveInjectedAuthHeaders(params: {
  target: URL;
  auth: ProxyRequestBody["auth"];
  hasCallerAuth: boolean;
  followConfig: LocalFollowConfigSummary | null;
  env?: EnvMap;
}): ProxyAuthResolution {
  const { target, auth, hasCallerAuth, followConfig } = params;
  const env = params.env ?? process.env;
  if (!auth || hasCallerAuth) {
    return { ok: true, headers: {} };
  }

  if (auth.kind === "github") {
    if (target.protocol !== "https:" || target.origin !== "https://api.github.com") {
      return {
        ok: false,
        status: 403,
        error: "GitHub credential injection is restricted to https://api.github.com.",
      };
    }
    const ghToken = resolveGithubToken(env);
    if (!ghToken) return { ok: true, headers: {} };
    return { ok: true, headers: { Authorization: `Bearer ${ghToken}` } };
  }

  if (auth.kind === "llm") {
    const requestedEnv = auth.envVar?.trim() || "ASTERISM_LLM_API_KEY";
    // Unknown names are not echoed: they may be a key that was pasted into the wrong field.
    if (!isValidEnvVarName(requestedEnv)) {
      return {
        ok: false,
        status: 403,
        error: "The API key environment variable name is not valid.",
      };
    }
    if (FORBIDDEN_LLM_ENV_VARS.has(requestedEnv)) {
      return {
        ok: false,
        status: 403,
        error: `Environment variable '${requestedEnv}' is not permitted.`,
      };
    }

    const referencedEnvVars = followConfig?.llmProfiles
      ? Object.values(followConfig.llmProfiles)
          .map((p) => p.apiKeyEnv)
          .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
      : [];
    const allowed = getAllowedLlmEnvVarSet(referencedEnvVars);
    const isGenericAsterismEnv = GENERIC_ASTERISM_ENV_RE.test(requestedEnv);

    if (!allowed.has(requestedEnv) && !isGenericAsterismEnv) {
      return {
        ok: false,
        status: 403,
        error: "The requested API key environment variable is not permitted.",
      };
    }

    if (
      isOfficialLlmEnvVar(requestedEnv) &&
      !isOfficialOriginForEnvVar(requestedEnv, target.origin) &&
      !hasExplicitOfficialKeyOverride(followConfig, target.origin, requestedEnv, env)
    ) {
      return {
        ok: false,
        status: 403,
        error: `Official provider key '${requestedEnv}' cannot be injected into non-official origin '${target.origin}'.`,
      };
    }

    const allowedOrigins = collectAllowedLlmOrigins(followConfig, env);
    const allowedEnvVarsForOrigin =
      allowedOrigins.get(target.origin) ??
      (isAllowedOllamaTarget(target, env)
        ? allowedOrigins.get(new URL(getOllamaBaseUrl(env)).origin)
        : undefined);

    if (!allowedEnvVarsForOrigin) {
      return {
        ok: false,
        status: 403,
        error: `LLM credential injection is not permitted for target origin '${target.origin}' (no matching configured LLM base_url for '${requestedEnv}').`,
      };
    }

    if (!allowedEnvVarsForOrigin.has(requestedEnv)) {
      // Generic ASTERISM_* keys are not bound to a specific origin by the allowlist,
      // so they may only be used for origins the user explicitly configured in
      // config/follow.json. Otherwise any ASTERISM_-prefixed secret in the process
      // environment could be relayed to a third-party provider origin.
      const isGenericFallbackKey = requestedEnv === "ASTERISM_LLM_API_KEY";
      const isConfiguredOrigin = collectConfiguredLlmOrigins(followConfig).has(target.origin);
      if (!isGenericAsterismEnv || (!isGenericFallbackKey && !isConfiguredOrigin)) {
        return {
          ok: false,
          status: 403,
          error: `LLM credential injection is not permitted for target origin '${target.origin}' (no matching configured LLM base_url for '${requestedEnv}').`,
        };
      }
    }

    let secret = (env[requestedEnv] ?? "").trim();
    if (!secret && requestedEnv === "GEMINI_API_KEY") {
      secret = (env.GOOGLE_API_KEY ?? "").trim();
    } else if (!secret && requestedEnv === "GOOGLE_API_KEY") {
      secret = (env.GEMINI_API_KEY ?? "").trim();
    }
    if (!secret) {
      secret = (env.ASTERISM_LLM_API_KEY ?? "").trim();
    }
    if (!secret) return { ok: true, headers: {} };
    const style = auth.headerStyle ?? "bearer";
    if (style === "x-api-key") {
      return { ok: true, headers: { "x-api-key": secret } };
    }
    if (style === "x-goog-api-key") {
      return { ok: true, headers: { "x-goog-api-key": secret } };
    }
    return { ok: true, headers: { Authorization: `Bearer ${secret}` } };
  }

  return { ok: true, headers: {} };
}

async function discoverOllamaModels(
  env: EnvMap = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<string[]> {
  const baseUrl = getOllamaBaseUrl(env);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), OLLAMA_TAGS_TIMEOUT_MS);
  try {
    const res = await fetchImpl(`${baseUrl}/api/tags`, {
      method: "GET",
      redirect: "manual",
      signal: controller.signal,
    });
    if (!res.ok) return [];
    // Whatever listens on the port is not necessarily Ollama, so the size is not trusted.
    const text = await readResponseTextWithLimit(res, MAX_PROXY_RESPONSE_BYTES, controller);
    const data = JSON.parse(text) as { models?: Array<{ name?: string; model?: string }> };
    if (!Array.isArray(data?.models)) return [];
    const names = data.models
      .map((m) => (typeof m?.name === "string" ? m.name : typeof m?.model === "string" ? m.model : ""))
      .filter(Boolean);
    return Array.from(new Set(names));
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

const BODY_TOO_LARGE = "Request body exceeds size limit.";

/**
 * The target is part of the body, so the general limit can only be checked after parsing. Until
 * then nothing is sent anywhere, and never more than the gist limit is kept in memory.
 */
async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    // Read to the end without storing it: leaving the loop would destroy the socket, and the
    // caller could see a connection reset instead of the error.
    if (total > MAX_GIST_BODY_BYTES) chunks.length = 0;
    else chunks.push(buf);
  }
  if (total > MAX_GIST_BODY_BYTES) throw new Error(BODY_TOO_LARGE);
  const raw = Buffer.concat(chunks).toString("utf-8");
  if (total <= MAX_PROXY_BODY_BYTES) return raw ? JSON.parse(raw) : {};
  let parsed: ProxyRequestBody | null = null;
  try {
    parsed = JSON.parse(raw) as ProxyRequestBody | null;
  } catch {
    // Reported as too large below.
  }
  const { method, url } = parsed ?? {};
  if (
    typeof method !== "string" ||
    typeof url !== "string" ||
    !isAllowedGithubGistWrite(method.toUpperCase(), url)
  ) {
    throw new Error(BODY_TOO_LARGE);
  }
  return parsed;
}

class ResponseSizeLimitError extends Error {
  constructor(maxBytes: number) {
    super(`Upstream response exceeds size limit (${maxBytes} bytes).`);
    this.name = "ResponseSizeLimitError";
  }
}

async function readResponseTextWithLimit(
  upstream: Response,
  maxBytes: number,
  controller: AbortController,
): Promise<string> {
  const contentLengthHeader = upstream.headers.get("content-length");
  if (contentLengthHeader !== null) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      controller.abort();
      void upstream.body?.cancel().catch(() => {});
      throw new ResponseSizeLimitError(maxBytes);
    }
  }

  if (upstream.body) {
    const reader = upstream.body.getReader();
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          controller.abort();
          await reader.cancel().catch(() => {});
          throw new ResponseSizeLimitError(maxBytes);
        }
        chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
      }
    } finally {
      reader.releaseLock();
    }
    return Buffer.concat(chunks, totalBytes).toString("utf-8");
  }

  const text = await upstream.text();
  if (Buffer.byteLength(text, "utf-8") > maxBytes) {
    throw new ResponseSizeLimitError(maxBytes);
  }
  return text;
}

function stripAuthHeaders(headers: Record<string, string>): void {
  for (const key of Object.keys(headers)) {
    if (SENSITIVE_AUTH_HEADERS.has(key.toLowerCase())) {
      delete headers[key];
    }
  }
}

/**
 * Placeholder used to mask a credential value that would otherwise be echoed back
 * to the browser (for example when an upstream provider repeats the API key inside
 * an error message).
 */
export const SECRET_REDACTION_PLACEHOLDER = "[REDACTED]";

/** Minimum credential length worth redacting; shorter values are too generic to mask. */
const MIN_REDACTABLE_SECRET_LENGTH = 8;

/**
 * Masks every occurrence of the given credential values in a string.
 * Exported so the redaction behaviour can be unit tested in isolation.
 */
export function redactSecrets(text: string, secrets: Iterable<string>): string {
  let out = text;
  for (const raw of secrets) {
    const secret = raw.trim();
    if (!secret || secret.length < MIN_REDACTABLE_SECRET_LENGTH) continue;
    // split/join replaces every occurrence in a single pass. The previous
    // `while (out.includes(secret))` loop never terminated when the secret was a
    // substring of the placeholder (e.g. "REDACTED"), because every replacement
    // re-introduced the secret.
    out = out.split(secret).join(SECRET_REDACTION_PLACEHOLDER);
  }
  return out;
}

/**
 * Extracts the credential material carried by auth headers so it can be redacted
 * from relayed responses. Both the full header value and the token behind a
 * "Bearer " prefix are returned.
 */
export function collectHeaderSecretValues(headers: Record<string, string>): string[] {
  const secrets: string[] = [];
  for (const [key, value] of Object.entries(headers)) {
    const lower = key.toLowerCase();
    if (lower !== "authorization" && lower !== "x-api-key" && lower !== "x-goog-api-key") continue;
    const raw = (value ?? "").trim();
    if (!raw) continue;
    secrets.push(raw);
    const bearer = /^Bearer\s+(.+)$/i.exec(raw);
    if (bearer?.[1]?.trim()) secrets.push(bearer[1].trim());
  }
  return secrets;
}

function stripHeaderCaseInsensitive(headers: Record<string, string>, targetLower: string): void {
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === targetLower) {
      delete headers[key];
    }
  }
}

const STRIPPED_REQUEST_HEADERS = new Set([
  "host",
  "origin",
  "referer",
  "cookie",
  "connection",
  "content-length",
  "transfer-encoding",
  "accept-encoding",
  "anthropic-dangerous-direct-browser-access",
  // Method overrides would let a POST act as a DELETE and bypass the write allowlists.
  "x-http-method-override",
  "x-http-method",
  "x-method-override",
  // URL overrides would do the same for the path.
  "x-original-url",
  "x-rewrite-url",
]);

const HEADER_NAME_RE = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

function resolveFollowConfigLoader(
  options: LocalBridgeOptions,
): (env: EnvMap) => { summary: LocalFollowConfigSummary | null; referencedEnvVars: string[] } {
  if (options.getFollowConfig) {
    return options.getFollowConfig;
  }
  const configPath = options.followConfigPath ?? FOLLOW_CONFIG_PATH;
  return (env) => readLocalFollowConfig(env, configPath);
}

async function handleBootstrap(res: ServerResponse, options: LocalBridgeOptions): Promise<void> {
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? fetch;
  const loadFollowConfig = resolveFollowConfigLoader(options);

  const { summary: followConfig, referencedEnvVars } = loadFollowConfig(env);
  const allowedLlmEnvVars = getAllowedLlmEnvVarSet(referencedEnvVars);

  const detectedEnvVars = Array.from(allowedLlmEnvVars).filter((envName) =>
    Boolean(env[envName]?.trim()),
  );
  const hasGithubToken = Boolean(resolveGithubToken(env));
  const ollamaModels = await discoverOllamaModels(env, fetchImpl);

  const payload: LocalBootstrapPayload = {
    available: true,
    detectedEnvVars,
    hasGithubToken,
    followConfig,
    ollamaModels,
  };
  sendJson(res, 200, payload);
}

async function handleProxy(
  req: IncomingMessage,
  res: ServerResponse,
  options: LocalBridgeOptions,
): Promise<void> {
  const env = options.env ?? process.env;
  const send: typeof fetchPinned = options.fetchImpl ?? fetchPinned;
  const dnsLookup = options.dnsLookup ?? defaultDnsLookup;
  const loadFollowConfig = resolveFollowConfigLoader(options);
  const maxResponseBytes = options.maxResponseBytes ?? MAX_PROXY_RESPONSE_BYTES;
  const maxRedirects = options.maxRedirects ?? MAX_REDIRECT_HOPS;

  let body: ProxyRequestBody;
  try {
    const parsed = await readJsonBody(req);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      sendJson(res, 400, { error: "Proxy payload must be a JSON object." });
      return;
    }
    body = parsed as ProxyRequestBody;
  } catch (err) {
    sendJson(res, 400, { error: err instanceof Error ? err.message : "Invalid JSON body." });
    return;
  }

  if (typeof body.url !== "string" || !body.url.trim()) {
    sendJson(res, 400, { error: "Missing target url." });
    return;
  }

  if (body.auth?.envVar !== undefined && typeof body.auth.envVar !== "string") {
    sendJson(res, 400, { error: "auth.envVar must be a string." });
    return;
  }

  const requestedMethod = typeof body.method === "string" ? body.method.toUpperCase() : "";
  const isPutOrDelete = requestedMethod === "PUT" || requestedMethod === "DELETE";
  if (
    isPutOrDelete &&
    !isAllowedGithubStarWrite(body.url) &&
    !isAllowedGithubFollowWrite(body.url)
  ) {
    sendJson(res, 403, {
      error:
        "PUT and DELETE are restricted to https://api.github.com/user/starred/{owner}/{repo} and /user/following/{username}.",
    });
    return;
  }

  const isGistWrite = isAllowedGithubGistWrite(requestedMethod, body.url);
  const isGraphqlPost = requestedMethod === "POST" && body.url === GITHUB_GRAPHQL_URL;
  if (requestedMethod === "PATCH" && !isGistWrite) {
    sendJson(res, 403, {
      error: "PATCH is restricted to https://api.github.com/gists/{id}.",
    });
    return;
  }
  // LLM providers need POST; on GitHub it may only create a gist or run a GraphQL query.
  if (
    requestedMethod === "POST" &&
    !isGistWrite &&
    !isGraphqlPost &&
    isGithubApiRequest(body.url, body.auth?.kind)
  ) {
    sendJson(res, 403, {
      error: "POST to GitHub is restricted to https://api.github.com/gists and /graphql.",
    });
    return;
  }
  if (isGraphqlPost) {
    const refusal = checkGraphqlBody(body.body);
    if (refusal) {
      sendJson(res, 403, { error: `GitHub GraphQL request refused: ${refusal}.` });
      return;
    }
  }

  const targetCheck = await validateProxyTargetWithDns(body.url, {
    authKind: body.auth?.kind,
    allowOllama: true,
    dnsLookup,
    env,
  });
  if (!targetCheck.ok) {
    sendJson(res, targetCheck.status, { error: targetCheck.reason });
    return;
  }

  let currentMethod: ProxyMethod = isPutOrDelete || requestedMethod === "PATCH"
    ? (requestedMethod as "PUT" | "PATCH" | "DELETE")
    : body.method === "POST"
      ? "POST"
      : "GET";
  const outHeaders: Record<string, string> = {};
  let hasCallerAuth = false;

  if (body.headers && typeof body.headers === "object") {
    if (Object.keys(body.headers).length > MAX_REQUEST_HEADERS) {
      sendJson(res, 400, { error: "Too many request headers." });
      return;
    }
    for (const [k, v] of Object.entries(body.headers)) {
      if (typeof v !== "string") continue;
      if (!HEADER_NAME_RE.test(k) || /[\r\n\0]/.test(v)) {
        sendJson(res, 400, { error: "Invalid request header." });
        return;
      }
      const lower = k.toLowerCase();
      // CGI-style servers read `X_Method_Override` as `X-Method-Override`.
      if (STRIPPED_REQUEST_HEADERS.has(lower.replace(/_/g, "-"))) continue;
      if (isGraphqlPost && !isAllowedGraphqlHeader(k, v)) {
        sendJson(res, 403, { error: "GitHub GraphQL requests must be sent as UTF-8 JSON." });
        return;
      }
      if (lower === "authorization" || lower === "x-api-key" || lower === "x-goog-api-key") {
        // A blank credential header carries no secret, but it would collide with the
        // server-side injection below (same header name, different casing) and turn
        // the injected value into an invalid comma-joined header. Drop it.
        if (!v.trim()) continue;
        hasCallerAuth = true;
      }
      outHeaders[k] = v;
    }
  }

  // Server-side secret injection (never exposed to browser)
  const injectedSecrets: string[] = [];
  if (body.auth && !hasCallerAuth) {
    const { summary: followConfig } =
      body.auth.kind === "llm" ? loadFollowConfig(env) : { summary: null };
    const authResult = resolveInjectedAuthHeaders({
      target: targetCheck.url,
      auth: body.auth,
      hasCallerAuth,
      followConfig,
      env,
    });
    if (!authResult.ok) {
      sendJson(res, authResult.status, { error: authResult.error });
      return;
    }
    for (const [key, value] of Object.entries(authResult.headers)) {
      // Replace any caller-side variant of the same header (e.g. "authorization"
      // vs "Authorization") so the upstream sees exactly one credential.
      stripHeaderCaseInsensitive(outHeaders, key.toLowerCase());
      outHeaders[key] = value;
    }
    injectedSecrets.push(...collectHeaderSecretValues(authResult.headers));
  }

  const timeoutMs =
    typeof body.timeoutMs === "number" && Number.isFinite(body.timeoutMs)
      ? Math.max(1000, Math.min(90_000, body.timeoutMs))
      : 45_000;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const initialIsOllama = isAllowedOllamaTarget(targetCheck.url, env);
    let currentUrl = targetCheck.url;
    let currentAddresses = targetCheck.addresses;
    const sendsBody = () => currentMethod === "POST" || currentMethod === "PATCH";
    let currentBody: string | undefined = sendsBody() ? body.body : undefined;
    let upstream: Response | null = null;

    for (let hop = 0; ; hop++) {
      const hopInit = {
        method: currentMethod,
        headers: outHeaders,
        body: sendsBody() ? currentBody : undefined,
        redirect: "manual" as const,
        signal: controller.signal,
      };
      const response = await send(currentUrl.toString(), hopInit, currentAddresses);

      const location = response.headers.get("location");
      if (REDIRECT_STATUSES.has(response.status) && location) {
        void response.body?.cancel().catch(() => {});

        // A same-origin 307 would otherwise carry the token past the allowlists.
        if (isPutOrDelete || isGistWrite || isGraphqlPost) {
          sendJson(res, 403, { error: "Blocked redirect target: GitHub writes never follow redirects." });
          return;
        }

        if (hop >= maxRedirects) {
          sendJson(res, 502, {
            error: `Local bridge upstream error: exceeded maximum redirect hops (${maxRedirects}).`,
          });
          return;
        }

        const policy = evaluateRedirectPolicy({
          initialUrl: targetCheck.url,
          currentUrl,
          location,
          hasAuth: Boolean(body.auth?.kind),
          ollama: initialIsOllama,
        });
        if (!policy.ok) {
          const reason = policy.reason ?? "redirect rejected.";
          sendJson(
            res,
            policy.status ?? 403,
            policy.status === 502
              ? { error: `Local bridge upstream error: ${reason}` }
              : { error: `Blocked redirect target: ${reason}` },
          );
          return;
        }
        const nextUrl = policy.nextUrl as URL;

        if (policy.stripAuth) {
          stripAuthHeaders(outHeaders);
        }

        const redirectCheck = await validateProxyTargetWithDns(nextUrl.toString(), {
          authKind: policy.sameOrigin ? body.auth?.kind : undefined,
          allowOllama: initialIsOllama,
          dnsLookup,
          env,
        });
        if (!redirectCheck.ok) {
          sendJson(res, redirectCheck.status, {
            error: `Blocked redirect target: ${redirectCheck.reason}`,
          });
          return;
        }

        if (
          (response.status === 301 || response.status === 302 || response.status === 303) &&
          currentMethod === "POST"
        ) {
          currentMethod = "GET";
          currentBody = undefined;
          stripHeaderCaseInsensitive(outHeaders, "content-type");
        }

        currentUrl = redirectCheck.url;
        currentAddresses = redirectCheck.addresses;
        continue;
      }

      upstream = response;
      break;
    }

    const respHeaders: Record<string, string> = {};
    upstream.headers.forEach((v, k) => {
      const low = k.toLowerCase();
      if (low === "set-cookie") return;
      respHeaders[low] = v;
    });

    const rawText = await readResponseTextWithLimit(upstream, maxResponseBytes, controller);
    // An upstream provider may echo the injected credential back (for example in an
    // error payload). Redact it so the secret never reaches the browser or a log.
    const text = redactSecrets(rawText, injectedSecrets);
    for (const key of Object.keys(respHeaders)) {
      respHeaders[key] = redactSecrets(respHeaders[key], injectedSecrets);
    }
    sendJson(res, 200, {
      status: upstream.status,
      headers: respHeaders,
      text,
    });
  } catch (err) {
    if (err instanceof ResponseSizeLimitError) {
      sendJson(res, 502, { error: err.message });
      return;
    }
    const msg = err instanceof Error ? err.message : "Upstream request failed";
    const safeMsg = redactSecrets(msg, injectedSecrets);
    sendJson(res, 502, { error: `Local bridge upstream error: ${safeMsg}` });
  } finally {
    clearTimeout(timer);
  }
}

export function createLocalBridgeMiddleware(
  options: LocalBridgeOptions = {},
): (req: IncomingMessage, res: ServerResponse, next: () => void) => void {
  return (req, res, next) => {
    const urlPath = (req.url ?? "").split("?")[0];
    if (urlPath !== "/api/local/bootstrap" && urlPath !== "/api/local/proxy") {
      next();
      return;
    }

    const check = validateLocalRequest(req);
    if (!check.ok) {
      sendJson(res, 403, { error: check.reason });
      return;
    }

    if (urlPath === "/api/local/bootstrap") {
      if (req.method !== "GET") {
        sendJson(res, 405, { error: "Method Not Allowed" });
        return;
      }
      void handleBootstrap(res, options).catch((err) => {
        sendJson(res, 500, { error: err instanceof Error ? err.message : "Bootstrap error" });
      });
      return;
    }

    if (urlPath === "/api/local/proxy") {
      if (req.method !== "POST") {
        sendJson(res, 405, { error: "Method Not Allowed" });
        return;
      }
      void handleProxy(req, res, options).catch((err) => {
        sendJson(res, 500, { error: err instanceof Error ? err.message : "Proxy error" });
      });
      return;
    }

    next();
  };
}

function attachBridgeMiddleware(
  middlewares: {
    use: (fn: (req: IncomingMessage, res: ServerResponse, next: () => void) => void) => void;
  },
  options: LocalBridgeOptions = {},
): void {
  middlewares.use(createLocalBridgeMiddleware(options));
}

export function localBridgePlugin(options: LocalBridgeOptions = {}): Plugin {
  return {
    name: "asterism-local-bridge",
    configureServer(server) {
      attachBridgeMiddleware(server.middlewares, options);
    },
    configurePreviewServer(server) {
      attachBridgeMiddleware(server.middlewares, options);
    },
  };
}
