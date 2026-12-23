//! Network security boundary for the native `HttpPort`.
//!
//! Mirrors `apps/web/server/local-bridge.ts` so the desktop shell enforces the same rules as
//! the localhost Vite bridge:
//! - only `http:` / `https:` targets, no credentials embedded in URLs;
//! - private, link-local, CGNAT, cloud-metadata, and loopback hosts are refused, except the
//!   local Ollama endpoint (`:11434` or `OLLAMA_HOST`);
//! - GitHub tokens are only ever injected for `https://api.github.com`;
//! - LLM keys are only read from allowlisted env vars and only injected for origins that a
//!   built-in preset or a `follow.json` profile binds to that env var;
//! - official provider keys are pinned to their official origins unless explicitly opted in,
//!   generic `ASTERISM_*` keys are confined to user-configured origins, and credentials echoed
//!   back by an upstream provider are redacted before leaving the native port.
//!
//! All functions take the environment as an explicit map so they can be unit tested.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::future::Future;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::pin::Pin;
use std::sync::Arc;

use url::{Host, Url};

use crate::follow_config::{FollowConfigSummary, ProviderPreset};

pub type EnvMap = HashMap<String, String>;

pub const GITHUB_API_ORIGIN: &str = "https://api.github.com";
pub const DEFAULT_OLLAMA_BASE: &str = "http://127.0.0.1:11434";
pub const SECRET_REDACTION_PLACEHOLDER: &str = "[REDACTED]";
const MIN_REDACTABLE_SECRET_LENGTH: usize = 8;

/// Official origins each known provider key may be injected into by default.
pub const OFFICIAL_LLM_ENV_ORIGINS: &[(&str, &[&str])] = &[
    ("OPENAI_API_KEY", &["https://api.openai.com"]),
    ("ANTHROPIC_API_KEY", &["https://api.anthropic.com"]),
    ("GEMINI_API_KEY", &["https://generativelanguage.googleapis.com"]),
    ("GOOGLE_API_KEY", &["https://generativelanguage.googleapis.com"]),
    ("DEEPSEEK_API_KEY", &["https://api.deepseek.com"]),
    ("MINIMAX_API_KEY", &["https://api.minimaxi.com", "https://api.minimax.io"]),
    ("OPENROUTER_API_KEY", &["https://openrouter.ai"]),
    ("XAI_API_KEY", &["https://api.x.ai"]),
    ("GROQ_API_KEY", &["https://api.groq.com"]),
];

pub const KNOWN_LLM_ENV_VARS: &[&str] = &[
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
];

const BUILTIN_LLM_ENDPOINTS: &[(&str, &[&str])] = &[
    ("https://api.openai.com/v1", &["OPENAI_API_KEY"]),
    ("https://api.anthropic.com/v1", &["ANTHROPIC_API_KEY"]),
    (
        "https://generativelanguage.googleapis.com/v1beta",
        &["GEMINI_API_KEY", "GOOGLE_API_KEY"],
    ),
    ("https://api.deepseek.com", &["DEEPSEEK_API_KEY"]),
    ("https://api.minimaxi.com/v1", &["MINIMAX_API_KEY"]),
    ("https://api.minimax.io/v1", &["MINIMAX_API_KEY"]),
    ("https://openrouter.ai/api/v1", &["OPENROUTER_API_KEY"]),
    ("https://api.x.ai/v1", &["XAI_API_KEY"]),
    ("https://api.groq.com/openai/v1", &["GROQ_API_KEY"]),
];

/// Snapshot of the process environment restricted to the variables Asterism may read.
pub fn read_env_allowlist(extra: &[String]) -> EnvMap {
    let mut names: BTreeSet<String> = KNOWN_LLM_ENV_VARS.iter().map(|s| s.to_string()).collect();
    names.insert("GITHUB_TOKEN".into());
    names.insert("GH_TOKEN".into());
    names.insert("OLLAMA_HOST".into());
    names.insert("ASTERISM_ALLOW_CUSTOM_ORIGIN_OFFICIAL_KEYS".into());
    for name in extra {
        if is_valid_env_name(name) {
            names.insert(name.clone());
        }
    }
    names
        .into_iter()
        .filter_map(|name| {
            std::env::var(&name)
                .ok()
                .map(|v| v.trim().to_string())
                .filter(|v| !v.is_empty())
                .map(|v| (name, v))
        })
        .collect()
}

pub fn env_get<'a>(env: &'a EnvMap, name: &str) -> &'a str {
    env.get(name).map(|s| s.trim()).unwrap_or("")
}

/// Resolves the GitHub token from the environment.
///
/// `GITHUB_TOKEN` wins over `GH_TOKEN`, and a blank or whitespace-only value counts
/// as absent: a stale empty variable must never shadow a usable `GH_TOKEN`. The web
/// bridge resolves the token the same way (see `apps/web/server/local-bridge.ts`).
pub fn github_token(env: &EnvMap) -> &str {
    let primary = env_get(env, "GITHUB_TOKEN");
    if !primary.is_empty() {
        return primary;
    }
    env_get(env, "GH_TOKEN")
}

pub fn is_valid_env_name(name: &str) -> bool {
    let mut chars = name.chars();
    let Some(first) = chars.next() else { return false };
    name.len() <= 64
        && first.is_ascii_uppercase()
        && chars.all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_')
}

/// Generic user-owned gateway credentials (`ASTERISM_*`), distinct from known provider keys.
pub fn is_generic_asterism_env_var(name: &str) -> bool {
    let Some(rest) = name.strip_prefix("ASTERISM_") else { return false };
    is_valid_env_name(name)
        && !rest.is_empty()
        && rest.chars().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_')
}

pub fn is_official_llm_env_var(name: &str) -> bool {
    OFFICIAL_LLM_ENV_ORIGINS.iter().any(|(var, _)| *var == name)
}

pub fn official_origins_for_env_var(name: &str) -> Option<&'static [&'static str]> {
    OFFICIAL_LLM_ENV_ORIGINS
        .iter()
        .find(|(var, _)| *var == name)
        .map(|(_, origins)| *origins)
}

pub fn is_official_origin_for_env_var(env_var: &str, origin: &str) -> bool {
    official_origins_for_env_var(env_var)
        .map(|origins| origins.contains(&origin))
        .unwrap_or(false)
}

fn is_loopback_host(host: &str) -> bool {
    let h = host.trim_start_matches('[').trim_end_matches(']').to_ascii_lowercase();
    h == "127.0.0.1" || h == "localhost" || h == "::1"
}

/// Resolves the Ollama base URL from `OLLAMA_HOST`, accepting loopback hosts only.
pub fn ollama_base_url(env: &EnvMap) -> String {
    let raw = env_get(env, "OLLAMA_HOST");
    if raw.is_empty() {
        return DEFAULT_OLLAMA_BASE.into();
    }
    let normalized = if let Some(rest) = raw.strip_prefix("0.0.0.0") {
        format!("127.0.0.1{rest}")
    } else {
        raw.to_string()
    };
    let lower = normalized.to_ascii_lowercase();
    let with_scheme = if lower.starts_with("http://") || lower.starts_with("https://") {
        normalized
    } else {
        format!("http://{normalized}")
    };
    if let Ok(mut u) = Url::parse(&with_scheme) {
        if u.host_str() == Some("0.0.0.0") {
            let _ = u.set_host(Some("127.0.0.1"));
        }
        if u.host_str().map(is_loopback_host).unwrap_or(false) {
            return u.origin().ascii_serialization();
        }
    }
    DEFAULT_OLLAMA_BASE.into()
}

pub fn is_allowed_ollama_target(target: &Url, env: &EnvMap) -> bool {
    let Some(host) = target.host_str() else {
        return false;
    };
    if !is_loopback_host(host) {
        return false;
    }
    if target.port_or_known_default() == Some(11434) {
        return true;
    }
    match Url::parse(&ollama_base_url(env)) {
        Ok(base) => base.origin() == target.origin(),
        Err(_) => false,
    }
}

/// Addresses that are not public web hosts: everything IANA lists as not globally reachable,
/// plus the host endpoints that cloud providers put on other addresses.
fn is_private_v4(ip: Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    a == 0
        || a == 10
        || a == 127
        || (a == 169 && b == 254)
        || (a == 172 && (16..=31).contains(&b))
        || (a == 192 && b == 168)
        || (a == 100 && (64..=127).contains(&b))
        || (a, b, c) == (192, 0, 0) // protocol assignments, including Oracle Cloud metadata
        || (a, b, c) == (192, 0, 2) // TEST-NET-1
        || (a, b, c) == (198, 51, 100) // TEST-NET-2
        || (a, b, c) == (203, 0, 113) // TEST-NET-3
        || (a, b, c) == (192, 88, 99) // retired 6to4 relays
        || is_benchmarking_v4(ip)
        || ip == Ipv4Addr::new(168, 63, 129, 16) // Azure host endpoint
        || a >= 224 // multicast, reserved, and broadcast
}

/// `198.18.0.0/15` (RFC 2544).
fn is_benchmarking_v4(ip: Ipv4Addr) -> bool {
    let [a, b, _, _] = ip.octets();
    a == 198 && (18..=19).contains(&b)
}

/// Rebuilds an IPv4 address from the two IPv6 segments that carry it.
fn embedded_ipv4(high: u16, low: u16) -> Ipv4Addr {
    let ([a, b], [c, d]) = (high.to_be_bytes(), low.to_be_bytes());
    Ipv4Addr::new(a, b, c, d)
}

/// Addresses that carry an IPv4 address are judged by it: IPv4-mapped (`::ffff:a.b.c.d`),
/// IPv4-compatible (`::a.b.c.d`), IPv4-translated (`::ffff:0:a.b.c.d`), NAT64 (`64:ff9b::/96`),
/// 6to4 (`2002::/16`), and ISATAP. Of the rest, only global unicast (`2000::/3`) without its
/// special-purpose blocks is public, so loopback, link-local, unique-local, multicast, and
/// ranges that are not assigned yet are all refused.
fn is_private_v6(ip: Ipv6Addr) -> bool {
    let s = ip.segments();
    match s {
        [0, 0, 0, 0, 0, 0, 0, 0 | 1] => return true, // unspecified, loopback
        [0, 0, 0, 0, 0, 0 | 0xffff, high, low]
        | [0, 0, 0, 0, 0xffff, 0, high, low]
        | [0x64, 0xff9b, 0, 0, 0, 0, high, low]
        | [0x2002, high, low, ..] => {
            if is_private_v4(embedded_ipv4(high, low)) {
                return true;
            }
            // A public 6to4 prefix can still carry an ISATAP interface id, checked below.
            if s[0] != 0x2002 {
                return false;
            }
        }
        _ => {}
    }
    if let [.., 0 | 0x200, 0x5efe, high, low] = s {
        if is_private_v4(embedded_ipv4(high, low)) {
            return true; // ISATAP tunnel to a private host
        }
    }
    (s[0] & 0xe000) != 0x2000
        || (s[0] == 0x2001 && s[1] < 0x200) // protocol assignments: Teredo, benchmarking, ORCHID
        || (s[0] == 0x2001 && s[1] == 0xdb8) // documentation
        || (s[0] == 0x3fff && s[1] < 0x1000) // documentation
}

/// True for every address [`is_blocked_ip`] refuses and for internal hostnames.
pub fn is_private_or_metadata_host(host: &Host<&str>) -> bool {
    match host {
        Host::Ipv4(ip) => is_private_v4(*ip),
        Host::Ipv6(ip) => is_private_v6(*ip),
        Host::Domain(d) => {
            let h = d.to_ascii_lowercase();
            let h = h.trim_end_matches('.');
            h.is_empty()
                || h == "localhost"
                || h.ends_with(".localhost")
                || h == "localdomain"
                || h.ends_with(".localdomain")
                || h == "ip6-localhost"
                || h == "ip6-loopback"
                || h.ends_with(".local")
                || h.ends_with(".internal")
                || h == "metadata"
                || h == "instance-data"
        }
    }
}

/// Maximum size of a response body the native HTTP port accepts (mirrors the web bridge).
pub const MAX_RESPONSE_BYTES: usize = 8 * 1024 * 1024;

/// Maximum number of redirect hops the native HTTP port follows (mirrors the web bridge).
pub const MAX_REDIRECT_HOPS: usize = 3;

/// True when an address must never be reached by an outbound request.
pub fn is_blocked_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_private_v4(v4),
        IpAddr::V6(v6) => is_private_v6(v6),
    }
}

/// True when a hostname must not be reached because it resolves to `ip`.
///
/// `198.18.0.0/15` is refused when written in a URL, but accepted as a DNS answer: proxy tools
/// such as Clash and Surge ("fake-ip" mode) answer every lookup with an address from it and
/// route the connection by hostname, so refusing it would cut those users off completely.
fn is_blocked_dns_answer(ip: IpAddr) -> bool {
    !matches!(ip, IpAddr::V4(v4) if is_benchmarking_v4(v4)) && is_blocked_ip(ip)
}

/// Boxed future produced by a [`DnsResolver`].
pub type DnsFuture = Pin<Box<dyn Future<Output = Result<Vec<IpAddr>, String>> + Send>>;

/// Resolver mapping a hostname to the addresses an outbound request would actually reach.
///
/// Injectable so the shared cross-runtime vectors can prove the desktop shell and the web
/// bridge reject exactly the same hostnames.
pub type DnsResolver = Arc<dyn Fn(&str) -> DnsFuture + Send + Sync>;

/// Resolver backed by the operating system resolver.
pub fn system_dns_resolver() -> DnsResolver {
    Arc::new(|host: &str| {
        let host = host.to_string();
        Box::pin(async move {
            tokio::net::lookup_host((host.as_str(), 0u16))
                .await
                .map(|addrs| addrs.map(|addr| addr.ip()).collect())
                .map_err(|err| err.to_string())
        })
    })
}

/// Outcome of a single redirect hop; mirrors `evaluateRedirectPolicy` in the web bridge.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RedirectDecision {
    /// True when the hop may be followed.
    pub ok: bool,
    /// Machine-readable reason for a rejected hop.
    pub reason: Option<String>,
    /// Status the caller should answer with when the hop is rejected.
    pub status: Option<u16>,
    /// True when the hop leaves the initial origin and auth headers must be dropped.
    pub strip_auth: bool,
    /// True when the hop stays on the initial origin.
    pub same_origin: bool,
    /// The absolute redirect target (only set when `ok` is true).
    pub next_url: Option<Url>,
}

/// Applies the shared redirect rules:
/// - the `Location` header must resolve to an absolute URL;
/// - an authenticated request may never downgrade to `http:` (local Ollama excepted);
/// - credentials are stripped as soon as the hop leaves the initial origin.
pub fn evaluate_redirect_policy(
    initial_url: &Url,
    current_url: &Url,
    location: &str,
    has_auth: bool,
    ollama: bool,
) -> RedirectDecision {
    let next = match current_url.join(location) {
        Ok(url) => url,
        Err(_) => {
            return RedirectDecision {
                ok: false,
                reason: Some("invalid redirect Location header.".into()),
                status: Some(502),
                strip_auth: false,
                same_origin: false,
                next_url: None,
            }
        }
    };
    let same_origin =
        next.origin() == current_url.origin() && current_url.origin() == initial_url.origin();
    if has_auth && !ollama && next.scheme() != "https" {
        return RedirectDecision {
            ok: false,
            reason: Some("authenticated requests cannot downgrade to non-https.".into()),
            status: Some(403),
            strip_auth: !same_origin,
            same_origin,
            next_url: None,
        };
    }
    RedirectDecision {
        ok: true,
        reason: None,
        status: None,
        strip_auth: !same_origin,
        same_origin,
        next_url: Some(next),
    }
}

/// Validates an outbound target *and* the addresses its hostname resolves to.
///
/// The web bridge performs the same two steps, so a hostname that resolves to a private,
/// loopback, CGNAT, or cloud-metadata address is refused on both runtimes (DNS rebinding
/// defence). Returns those addresses so the caller can connect to exactly them; the list is
/// empty when there was nothing to resolve (IP literals and local Ollama).
pub async fn validate_target_with_dns(
    parsed: &Url,
    auth: Option<AuthKind>,
    env: &EnvMap,
    resolver: &DnsResolver,
) -> Result<Vec<IpAddr>, String> {
    validate_parsed_target(parsed, auth, env)?;
    if is_allowed_ollama_target(parsed, env) {
        return Ok(Vec::new());
    }
    let Some(host) = parsed.host() else {
        return Err("Target URL has no host.".into());
    };
    match host {
        Host::Ipv4(_) | Host::Ipv6(_) => Ok(Vec::new()),
        Host::Domain(domain) => {
            let name = domain.trim_end_matches('.').to_ascii_lowercase();
            let addresses = resolver(&name)
                .await
                .map_err(|err| format!("DNS resolution failed for '{name}': {err}"))?;
            if addresses.is_empty() {
                return Err(format!("DNS resolution returned no addresses for '{name}'."));
            }
            for address in &addresses {
                if is_blocked_dns_answer(*address) {
                    return Err(format!(
                        "Target host '{name}' resolved to a blocked private, loopback, or metadata IP address."
                    ));
                }
            }
            Ok(addresses)
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AuthKind {
    Github,
    Llm,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize)]
pub enum HeaderStyle {
    #[serde(rename = "bearer")]
    Bearer,
    #[serde(rename = "x-api-key")]
    XApiKey,
    #[serde(rename = "x-goog-api-key")]
    XGoogApiKey,
}

#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthHint {
    pub kind: AuthKind,
    pub env_var: Option<String>,
    pub header_style: Option<HeaderStyle>,
}

/// Validates an outbound target URL (SSRF guard). Used for the initial request and for every
/// redirect hop.
pub fn validate_target(raw: &str, auth: Option<AuthKind>, env: &EnvMap) -> Result<Url, String> {
    let parsed = Url::parse(raw).map_err(|_| "Invalid target URL.".to_string())?;
    validate_parsed_target(&parsed, auth, env)?;
    Ok(parsed)
}

pub fn validate_parsed_target(
    parsed: &Url,
    auth: Option<AuthKind>,
    env: &EnvMap,
) -> Result<(), String> {
    let scheme = parsed.scheme();
    if scheme != "http" && scheme != "https" {
        return Err("Only http and https URLs are permitted.".into());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("Credentials embedded in URL are not permitted.".into());
    }
    let Some(host) = parsed.host() else {
        return Err("Target URL has no host.".into());
    };

    if auth == Some(AuthKind::Github) {
        if parsed.origin().ascii_serialization() != GITHUB_API_ORIGIN {
            return Err("GitHub auth proxy is restricted to https://api.github.com.".into());
        }
        return Ok(());
    }

    if is_allowed_ollama_target(parsed, env) {
        return Ok(());
    }

    if auth == Some(AuthKind::Llm) && scheme != "https" {
        return Err("LLM auth proxy requires an https target (local Ollama excepted).".into());
    }

    if is_private_or_metadata_host(&host) {
        return Err("Target host is a blocked private, loopback, or metadata address.".into());
    }
    Ok(())
}

fn preset_default_env_vars(preset: ProviderPreset) -> &'static [&'static str] {
    match preset {
        ProviderPreset::Openai => &["OPENAI_API_KEY"],
        ProviderPreset::Anthropic => &["ANTHROPIC_API_KEY"],
        ProviderPreset::Gemini => &["GEMINI_API_KEY", "GOOGLE_API_KEY"],
        ProviderPreset::Deepseek => &["DEEPSEEK_API_KEY"],
        ProviderPreset::Minimax => &["MINIMAX_API_KEY"],
        ProviderPreset::Openrouter => &["OPENROUTER_API_KEY"],
        ProviderPreset::Xai => &["XAI_API_KEY"],
        ProviderPreset::Ollama | ProviderPreset::Custom => &["ASTERISM_LLM_API_KEY"],
    }
}

/// LLM env vars the app may ever read: the known list plus `api_key_env` names from
/// `follow.json` (GitHub tokens are never usable as LLM keys).
pub fn allowed_llm_env_vars(follow: Option<&FollowConfigSummary>) -> BTreeSet<String> {
    let mut set: BTreeSet<String> = KNOWN_LLM_ENV_VARS.iter().map(|s| s.to_string()).collect();
    for name in referenced_env_vars(follow) {
        if is_valid_env_name(&name) && name != "GITHUB_TOKEN" && name != "GH_TOKEN" {
            set.insert(name);
        }
    }
    set
}

pub fn referenced_env_vars(follow: Option<&FollowConfigSummary>) -> Vec<String> {
    follow
        .map(|f| {
            f.llm_profiles
                .values()
                .filter_map(|p| p.api_key_env.clone())
                .filter(|s| !s.trim().is_empty())
                .collect()
        })
        .unwrap_or_default()
}

fn origin_of(base_url: &str) -> Option<String> {
    let parsed = Url::parse(base_url).ok()?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return None;
    }
    let origin = parsed.origin().ascii_serialization();
    if origin == "null" {
        None
    } else {
        Some(origin)
    }
}

/// Origins declared by the user in `follow.json` LLM profiles. Generic `ASTERISM_*` keys may
/// only be injected into these explicitly configured origins (the local Ollama fallback is
/// still permitted by the built-in allowlist entries).
pub fn collect_configured_llm_origins(follow: Option<&FollowConfigSummary>) -> BTreeSet<String> {
    follow
        .map(|f| {
            f.llm_profiles
                .values()
                .filter_map(|profile| origin_of(&profile.base_url))
                .collect()
        })
        .unwrap_or_default()
}

fn is_official_key_allowed_for_origin(
    env_var: &str,
    origin: &str,
    allow_on_custom_origin: bool,
    env: &EnvMap,
) -> bool {
    if !is_official_llm_env_var(env_var) {
        return true;
    }
    if is_official_origin_for_env_var(env_var, origin) {
        return true;
    }
    if allow_on_custom_origin || env_get(env, "ASTERISM_ALLOW_CUSTOM_ORIGIN_OFFICIAL_KEYS") == "1" {
        return true;
    }
    false
}

fn has_explicit_official_key_override(
    follow: Option<&FollowConfigSummary>,
    origin: &str,
    env_var: &str,
    env: &EnvMap,
) -> bool {
    if env_get(env, "ASTERISM_ALLOW_CUSTOM_ORIGIN_OFFICIAL_KEYS") == "1" {
        return true;
    }
    let Some(f) = follow else { return false };
    for profile in f.llm_profiles.values() {
        if profile.allow_official_key_on_custom_origin != Some(true) {
            continue;
        }
        if origin_of(&profile.base_url).as_deref() != Some(origin) {
            continue;
        }
        let configured = profile.api_key_env.as_deref().map(str::trim).unwrap_or("");
        if configured == env_var
            || (configured == "GEMINI_API_KEY" && env_var == "GOOGLE_API_KEY")
            || (configured == "GOOGLE_API_KEY" && env_var == "GEMINI_API_KEY")
        {
            return true;
        }
    }
    false
}

/// Origin → env vars that may be injected for that origin.
pub fn allowed_llm_origins(
    follow: Option<&FollowConfigSummary>,
    env: &EnvMap,
) -> BTreeMap<String, BTreeSet<String>> {
    let mut map: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
    let mut add = |base: &str, vars: &[&str], allow_official_on_custom: bool| {
        let Some(origin) = origin_of(base) else { return };
        let set = map.entry(origin.clone()).or_default();
        for raw in vars {
            let name = raw.trim();
            if name.is_empty()
                || !is_valid_env_name(name)
                || name == "GITHUB_TOKEN"
                || name == "GH_TOKEN"
            {
                continue;
            }
            if !is_official_key_allowed_for_origin(name, &origin, allow_official_on_custom, env) {
                continue;
            }
            set.insert(name.to_string());
            if name == "GEMINI_API_KEY" {
                set.insert("GOOGLE_API_KEY".into());
            }
            if name == "GOOGLE_API_KEY" {
                set.insert("GEMINI_API_KEY".into());
            }
        }
        set.insert("ASTERISM_LLM_API_KEY".into());
    };

    for (base, vars) in BUILTIN_LLM_ENDPOINTS {
        add(base, vars, false);
    }
    let ollama = ollama_base_url(env);
    add(&ollama, &["ASTERISM_LLM_API_KEY"], false);
    add("http://127.0.0.1:11434", &["ASTERISM_LLM_API_KEY"], false);
    add("http://localhost:11434", &["ASTERISM_LLM_API_KEY"], false);
    add("http://[::1]:11434", &["ASTERISM_LLM_API_KEY"], false);

    if let Some(f) = follow {
        for profile in f.llm_profiles.values() {
            let allow_custom = profile.allow_official_key_on_custom_origin == Some(true);
            match profile.api_key_env.as_deref().map(str::trim) {
                Some(name) if !name.is_empty() => add(&profile.base_url, &[name], allow_custom),
                _ => add(
                    &profile.base_url,
                    preset_default_env_vars(profile.provider_preset),
                    allow_custom,
                ),
            }
        }
    }
    map
}

#[derive(Debug, PartialEq, Eq)]
pub struct AuthDenied {
    pub message: String,
}

/// Resolves the credential headers to inject natively. Returns an empty list when the caller
/// already supplied a manual key or no matching secret exists.
pub fn resolve_injected_auth(
    target: &Url,
    auth: Option<&AuthHint>,
    has_caller_auth: bool,
    follow: Option<&FollowConfigSummary>,
    env: &EnvMap,
) -> Result<Vec<(String, String)>, AuthDenied> {
    let Some(auth) = auth else { return Ok(vec![]) };
    if has_caller_auth {
        return Ok(vec![]);
    }
    let deny = |m: String| Err(AuthDenied { message: m });

    match auth.kind {
        AuthKind::Github => {
            if target.origin().ascii_serialization() != GITHUB_API_ORIGIN {
                return deny(
                    "GitHub credential injection is restricted to https://api.github.com.".into(),
                );
            }
            let token = github_token(env);
            if token.is_empty() {
                return Ok(vec![]);
            }
            Ok(vec![("Authorization".into(), format!("Bearer {token}"))])
        }
        AuthKind::Llm => {
            let requested = auth
                .env_var
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("ASTERISM_LLM_API_KEY")
                .to_string();
            let is_generic_asterism = is_generic_asterism_env_var(&requested);
            // Not echoed: it may be a key that was pasted into the wrong field.
            if !is_valid_env_name(&requested) {
                return deny("The API key environment variable name is not valid.".into());
            }
            if requested == "GITHUB_TOKEN" || requested == "GH_TOKEN" {
                return deny(format!("Environment variable '{requested}' is not permitted."));
            }
            if !allowed_llm_env_vars(follow).contains(&requested) && !is_generic_asterism {
                return deny(format!("Environment variable '{requested}' is not permitted."));
            }
            let target_origin = target.origin().ascii_serialization();
            if is_official_llm_env_var(&requested)
                && !is_official_origin_for_env_var(&requested, &target_origin)
                && !has_explicit_official_key_override(follow, &target_origin, &requested, env)
            {
                return deny(format!(
                    "Official provider key '{requested}' cannot be injected into non-official origin '{target_origin}'."
                ));
            }
            let origins = allowed_llm_origins(follow, env);
            let for_origin = origins.get(&target_origin).or_else(|| {
                if is_allowed_ollama_target(target, env) {
                    Url::parse(&ollama_base_url(env))
                        .ok()
                        .and_then(|u| origins.get(&u.origin().ascii_serialization()))
                } else {
                    None
                }
            });
            let Some(for_origin) = for_origin else {
                return deny(format!(
                    "LLM credential injection is not permitted for target origin '{target_origin}' (no matching configured LLM base_url for '{requested}')."
                ));
            };
            if !for_origin.contains(&requested) {
                // Generic ASTERISM_* keys are not bound to a specific origin by the allowlist,
                // so non-fallback generic keys may only be used for origins the user explicitly
                // configured in follow.json. The ASTERISM_LLM_API_KEY fallback key remains
                // available on built-in allowed origins (including local Ollama).
                let is_generic_fallback_key = requested == "ASTERISM_LLM_API_KEY";
                let is_configured_origin =
                    collect_configured_llm_origins(follow).contains(&target_origin);
                if !is_generic_asterism || (!is_generic_fallback_key && !is_configured_origin) {
                    return deny(format!(
                        "LLM credential injection is not permitted for target origin '{target_origin}' (no matching configured LLM base_url for '{requested}')."
                    ));
                }
            }

            let mut secret = env_get(env, &requested).to_string();
            if secret.is_empty() && requested == "GEMINI_API_KEY" {
                secret = env_get(env, "GOOGLE_API_KEY").to_string();
            } else if secret.is_empty() && requested == "GOOGLE_API_KEY" {
                secret = env_get(env, "GEMINI_API_KEY").to_string();
            }
            if secret.is_empty() {
                secret = env_get(env, "ASTERISM_LLM_API_KEY").to_string();
            }
            if secret.is_empty() {
                return Ok(vec![]);
            }
            Ok(match auth.header_style.unwrap_or(HeaderStyle::Bearer) {
                HeaderStyle::XApiKey => vec![("x-api-key".into(), secret)],
                HeaderStyle::XGoogApiKey => vec![("x-goog-api-key".into(), secret)],
                HeaderStyle::Bearer => vec![("Authorization".into(), format!("Bearer {secret}"))],
            })
        }
    }
}

pub const STRIPPED_REQUEST_HEADERS: &[&str] = &[
    "host",
    "origin",
    "referer",
    "cookie",
    "connection",
    "content-length",
    "transfer-encoding",
    "accept-encoding",
    "anthropic-dangerous-direct-browser-access",
];

pub fn is_auth_header(name: &str) -> bool {
    let low = name.to_ascii_lowercase();
    low == "authorization" || low == "x-api-key" || low == "x-goog-api-key"
}

/// Masks every occurrence of the given credential values in a string so an upstream provider
/// echoing a key back (for example in an error payload) never reaches the webview.
pub fn redact_secrets(text: &str, secrets: &[String]) -> String {
    let mut out = text.to_string();
    for raw in secrets {
        let secret = raw.trim();
        if secret.len() < MIN_REDACTABLE_SECRET_LENGTH {
            continue;
        }
        out = out.replace(secret, SECRET_REDACTION_PLACEHOLDER);
    }
    out
}

/// Extracts credential material carried by injected auth headers: both the full header value
/// and the token behind a `Bearer ` prefix.
pub fn collect_header_secret_values(headers: &[(String, String)]) -> Vec<String> {
    let mut secrets = Vec::new();
    for (key, value) in headers {
        let low = key.to_ascii_lowercase();
        if low != "authorization" && low != "x-api-key" && low != "x-goog-api-key" {
            continue;
        }
        let raw = value.trim();
        if raw.is_empty() {
            continue;
        }
        secrets.push(raw.to_string());
        if raw.get(..6).map(|p| p.eq_ignore_ascii_case("bearer")).unwrap_or(false) {
            let token = raw.get(6..).unwrap_or("").trim();
            if !token.is_empty() {
                secrets.push(token.to_string());
            }
        }
    }
    secrets
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::follow_config::parse_follow_config;

    fn env(pairs: &[(&str, &str)]) -> EnvMap {
        pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()
    }

    fn url(s: &str) -> Url {
        Url::parse(s).unwrap()
    }

    #[test]
    fn rejects_non_http_schemes_and_embedded_credentials() {
        let e = env(&[]);
        assert!(validate_target("file:///etc/passwd", None, &e).is_err());
        assert!(validate_target("ftp://example.com/x", None, &e).is_err());
        assert!(validate_target("javascript:alert(1)", None, &e).is_err());
        assert!(validate_target("https://user:pw@example.com/", None, &e).is_err());
        assert!(validate_target("not a url", None, &e).is_err());
    }

    #[test]
    fn blocks_private_metadata_and_loopback_targets() {
        let e = env(&[]);
        for bad in [
            "http://10.0.0.5/",
            "http://172.16.1.1/",
            "http://172.31.255.255/",
            "http://192.168.1.10/",
            "http://169.254.169.254/latest/meta-data",
            "http://100.100.100.200/",
            "http://127.0.0.1:8080/",
            "http://0.0.0.0/",
            "http://localhost:3000/",
            "http://foo.localhost/",
            "http://printer.local/",
            "http://metadata.google.internal/",
            "http://[::1]:8080/",
            "http://[fe80::1]/",
            "http://[fd00::1]/",
            "http://[::ffff:127.0.0.1]/",
            "http://2130706433/", // decimal form of 127.0.0.1, normalised by the URL parser
        ] {
            assert!(validate_target(bad, None, &e).is_err(), "expected block: {bad}");
        }
    }

    #[test]
    fn allows_public_https_and_local_ollama() {
        let e = env(&[]);
        assert!(validate_target("https://api.openai.com/v1/responses", None, &e).is_ok());
        assert!(validate_target("https://172.32.0.1/", None, &e).is_ok());
        assert!(validate_target("http://127.0.0.1:11434/api/tags", None, &e).is_ok());
        assert!(validate_target("http://localhost:11434/api/chat", Some(AuthKind::Llm), &e).is_ok());
        let custom = env(&[("OLLAMA_HOST", "127.0.0.1:9999")]);
        assert!(validate_target("http://127.0.0.1:9999/api/tags", None, &custom).is_ok());
        assert!(validate_target("http://127.0.0.1:9999/api/tags", None, &e).is_err());
    }

    #[test]
    fn ollama_host_must_be_loopback() {
        assert_eq!(ollama_base_url(&env(&[("OLLAMA_HOST", "0.0.0.0:11500")])), "http://127.0.0.1:11500");
        assert_eq!(ollama_base_url(&env(&[("OLLAMA_HOST", "http://10.0.0.2:11434")])), DEFAULT_OLLAMA_BASE);
        assert_eq!(ollama_base_url(&env(&[])), DEFAULT_OLLAMA_BASE);
    }

    #[test]
    fn llm_auth_requires_https() {
        let e = env(&[]);
        assert!(validate_target("http://api.example.com/v1", Some(AuthKind::Llm), &e).is_err());
    }

    #[test]
    fn github_auth_only_targets_api_github_com() {
        let e = env(&[]);
        assert!(validate_target("https://api.github.com/user", Some(AuthKind::Github), &e).is_ok());
        assert!(validate_target("http://api.github.com/user", Some(AuthKind::Github), &e).is_err());
        assert!(validate_target("https://evil.example/user", Some(AuthKind::Github), &e).is_err());
        assert!(validate_target("https://api.github.com.evil.example/", Some(AuthKind::Github), &e).is_err());
    }

    #[test]
    fn github_token_injected_only_for_api_github_com() {
        let e = env(&[("GITHUB_TOKEN", "ghp_secret")]);
        let hint = AuthHint { kind: AuthKind::Github, env_var: None, header_style: None };
        let ok = resolve_injected_auth(&url("https://api.github.com/user"), Some(&hint), false, None, &e).unwrap();
        assert_eq!(ok, vec![("Authorization".to_string(), "Bearer ghp_secret".to_string())]);
        let denied = resolve_injected_auth(&url("https://evil.example/x"), Some(&hint), false, None, &e);
        assert!(denied.is_err());
        // Caller-supplied header wins; nothing is injected.
        let none = resolve_injected_auth(&url("https://api.github.com/user"), Some(&hint), true, None, &e).unwrap();
        assert!(none.is_empty());
        // GH_TOKEN fallback.
        let gh = env(&[("GH_TOKEN", "gho_x")]);
        let ok = resolve_injected_auth(&url("https://api.github.com/user"), Some(&hint), false, None, &gh).unwrap();
        assert_eq!(ok[0].1, "Bearer gho_x");

        // A blank GITHUB_TOKEN must not shadow a usable GH_TOKEN.
        let blank = env(&[("GITHUB_TOKEN", "   "), ("GH_TOKEN", "gho_x")]);
        let ok = resolve_injected_auth(&url("https://api.github.com/user"), Some(&hint), false, None, &blank).unwrap();
        assert_eq!(ok[0].1, "Bearer gho_x");

        // GITHUB_TOKEN wins over GH_TOKEN.
        let both = env(&[("GITHUB_TOKEN", "ghp_x"), ("GH_TOKEN", "gho_x")]);
        let ok = resolve_injected_auth(&url("https://api.github.com/user"), Some(&hint), false, None, &both).unwrap();
        assert_eq!(ok[0].1, "Bearer ghp_x");
    }

    #[test]
    fn github_token_resolution_matches_the_web_bridge() {
        assert_eq!(github_token(&env(&[("GITHUB_TOKEN", "  ghp_x  ")])), "ghp_x");
        assert_eq!(github_token(&env(&[("GITHUB_TOKEN", "ghp_x"), ("GH_TOKEN", "gho_x")])), "ghp_x");
        assert_eq!(github_token(&env(&[("GITHUB_TOKEN", ""), ("GH_TOKEN", "gho_x")])), "gho_x");
        assert_eq!(github_token(&env(&[("GITHUB_TOKEN", "   "), ("GH_TOKEN", "gho_x")])), "gho_x");
        assert_eq!(github_token(&env(&[("GITHUB_TOKEN", "  ")])), "");
        assert_eq!(github_token(&env(&[])), "");
    }

    #[test]
    fn llm_key_bound_to_matching_origin() {
        let e = env(&[("OPENAI_API_KEY", "sk-openai"), ("ANTHROPIC_API_KEY", "sk-ant")]);
        let hint = AuthHint { kind: AuthKind::Llm, env_var: Some("OPENAI_API_KEY".into()), header_style: None };
        let ok = resolve_injected_auth(&url("https://api.openai.com/v1/responses"), Some(&hint), false, None, &e).unwrap();
        assert_eq!(ok, vec![("Authorization".to_string(), "Bearer sk-openai".to_string())]);

        // Same key must not leak to a different provider or arbitrary domain.
        assert!(resolve_injected_auth(&url("https://api.anthropic.com/v1/messages"), Some(&hint), false, None, &e).is_err());
        assert!(resolve_injected_auth(&url("https://attacker.example/v1"), Some(&hint), false, None, &e).is_err());

        let ant = AuthHint { kind: AuthKind::Llm, env_var: Some("ANTHROPIC_API_KEY".into()), header_style: Some(HeaderStyle::XApiKey) };
        let ok = resolve_injected_auth(&url("https://api.anthropic.com/v1/messages"), Some(&ant), false, None, &e).unwrap();
        assert_eq!(ok, vec![("x-api-key".to_string(), "sk-ant".to_string())]);
    }

    #[test]
    fn llm_rejects_non_allowlisted_env_vars() {
        let e = env(&[("GITHUB_TOKEN", "ghp"), ("PATH", "/usr/bin")]);
        for name in ["GITHUB_TOKEN", "PATH", "AWS_SECRET_ACCESS_KEY"] {
            let hint = AuthHint { kind: AuthKind::Llm, env_var: Some(name.into()), header_style: None };
            assert!(resolve_injected_auth(&url("https://api.openai.com/v1"), Some(&hint), false, None, &e).is_err());
        }
    }

    #[test]
    fn follow_json_profiles_extend_origin_allowlist() {
        let raw = serde_json::json!({
            "llm": { "profiles": { "corp": { "base_url": "https://llm.corp.example/v1", "model": "m", "api_key_env": "CORP_LLM_KEY" } } }
        });
        let e = env(&[("CORP_LLM_KEY", "corp-secret")]);
        let follow = parse_follow_config(&raw, &e).summary.unwrap();
        let hint = AuthHint { kind: AuthKind::Llm, env_var: Some("CORP_LLM_KEY".into()), header_style: None };
        let ok = resolve_injected_auth(&url("https://llm.corp.example/v1/chat/completions"), Some(&hint), false, Some(&follow), &e).unwrap();
        assert_eq!(ok[0].1, "Bearer corp-secret");
        assert!(resolve_injected_auth(&url("https://api.openai.com/v1"), Some(&hint), false, Some(&follow), &e).is_err());
    }

    #[test]
    fn gemini_google_aliases_and_header_styles() {
        let e = env(&[("GOOGLE_API_KEY", "g-key")]);
        let hint = AuthHint { kind: AuthKind::Llm, env_var: Some("GEMINI_API_KEY".into()), header_style: Some(HeaderStyle::XGoogApiKey) };
        let ok = resolve_injected_auth(&url("https://generativelanguage.googleapis.com/v1beta/models"), Some(&hint), false, None, &e).unwrap();
        assert_eq!(ok, vec![("x-goog-api-key".to_string(), "g-key".to_string())]);
    }

    #[test]
    fn missing_secret_injects_nothing() {
        let hint = AuthHint { kind: AuthKind::Llm, env_var: Some("OPENAI_API_KEY".into()), header_style: None };
        let ok = resolve_injected_auth(&url("https://api.openai.com/v1"), Some(&hint), false, None, &env(&[])).unwrap();
        assert!(ok.is_empty());
    }

    #[test]
    fn official_provider_keys_only_target_official_origins() {
        let e = env(&[("OPENAI_API_KEY", "sk-openai-test-1234")]);
        let hint = AuthHint { kind: AuthKind::Llm, env_var: Some("OPENAI_API_KEY".into()), header_style: None };
        for ok_url in [
            "https://api.openai.com/v1/responses",
            "https://API.OpenAI.com/v1/responses",
            "https://api.openai.com:443/v1/responses",
            "https://api.openai.com/",
        ] {
            assert!(
                resolve_injected_auth(&url(ok_url), Some(&hint), false, None, &e).is_ok(),
                "expected official origin allowed: {ok_url}"
            );
        }
        for bad_url in [
            "https://api.openai.com.evil.example/v1/responses",
            "https://evil.api.openai.com/v1/responses",
            "https://api.openai.com:8443/v1/responses",
            "https://proxy.third-party.example/v1/chat/completions",
        ] {
            let denied = resolve_injected_auth(&url(bad_url), Some(&hint), false, None, &e);
            assert!(denied.is_err(), "expected official origin blocked: {bad_url}");
            if let Err(err) = denied {
                assert!(err.message.contains("Official provider key"), "{}", err.message);
            }
        }

        // A custom follow.json profile binding an official key is not enough by itself.
        let raw = serde_json::json!({
            "llm": { "profiles": { "thirdParty": {
                "base_url": "https://proxy.third-party.example/v1",
                "model": "gpt-4.1",
                "api_key_env": "OPENAI_API_KEY"
            } } }
        });
        let follow = parse_follow_config(&raw, &e).summary.unwrap();
        assert!(resolve_injected_auth(
            &url("https://proxy.third-party.example/v1/chat/completions"),
            Some(&hint),
            false,
            Some(&follow),
            &e,
        )
        .is_err());
    }

    #[test]
    fn custom_profile_can_explicitly_opt_in_official_key_override() {
        let e = env(&[("OPENAI_API_KEY", "sk-corp-12345678")]);
        let hint = AuthHint { kind: AuthKind::Llm, env_var: Some("OPENAI_API_KEY".into()), header_style: None };
        let raw = serde_json::json!({
            "llm": {
                "base_url": "https://gateway.corp.example/v1",
                "model": "gpt-4.1",
                "api_key_env": "OPENAI_API_KEY",
                "allow_official_key_on_custom_origin": true
            }
        });
        let follow = parse_follow_config(&raw, &e).summary.unwrap();
        let ok = resolve_injected_auth(
            &url("https://gateway.corp.example/v1/chat/completions"),
            Some(&hint),
            false,
            Some(&follow),
            &e,
        )
        .unwrap();
        assert_eq!(ok[0].1, "Bearer sk-corp-12345678");
        assert!(resolve_injected_auth(
            &url("https://other.corp.example/v1/chat/completions"),
            Some(&hint),
            false,
            Some(&follow),
            &e,
        )
        .is_err());

        // Process-wide env override matches the web bridge as well.
        let raw_no_flag = serde_json::json!({
            "llm": {
                "base_url": "https://gateway.corp.example/v1",
                "model": "gpt-4.1",
                "api_key_env": "OPENAI_API_KEY"
            }
        });
        let follow_no_flag = parse_follow_config(&raw_no_flag, &e).summary.unwrap();
        let env_with_override = env(&[
            ("OPENAI_API_KEY", "sk-corp-12345678"),
            ("ASTERISM_ALLOW_CUSTOM_ORIGIN_OFFICIAL_KEYS", "1"),
        ]);
        assert!(resolve_injected_auth(
            &url("https://gateway.corp.example/v1/chat/completions"),
            Some(&hint),
            false,
            Some(&follow_no_flag),
            &env_with_override,
        )
        .is_ok());
    }

    #[test]
    fn generic_asterism_keys_only_reach_configured_origins() {
        let e = env(&[("ASTERISM_GATEWAY_KEY", "sk-gateway-secret-1234")]);
        let hint = AuthHint { kind: AuthKind::Llm, env_var: Some("ASTERISM_GATEWAY_KEY".into()), header_style: None };
        // Unconfigured official origin is denied even though the key is a generic ASTERISM_* var.
        assert!(resolve_injected_auth(&url("https://api.openai.com/v1/chat/completions"), Some(&hint), false, None, &e).is_err());

        let raw = serde_json::json!({
            "llm": { "profiles": { "gateway": {
                "base_url": "https://gateway.example.com/v1",
                "model": "m",
                "api_key_env": "ASTERISM_GATEWAY_KEY"
            } } }
        });
        let follow = parse_follow_config(&raw, &e).summary.unwrap();
        let ok = resolve_injected_auth(
            &url("https://gateway.example.com/v1/chat/completions"),
            Some(&hint),
            false,
            Some(&follow),
            &e,
        )
        .unwrap();
        assert_eq!(ok[0].1, "Bearer sk-gateway-secret-1234");
        // Still not allowed on a different official origin.
        assert!(resolve_injected_auth(
            &url("https://api.anthropic.com/v1/messages"),
            Some(&hint),
            false,
            Some(&follow),
            &e,
        )
        .is_err());

        // Generic fallback key is denied on unconfigured custom origins but works for local Ollama.
        let fallback_env = env(&[("ASTERISM_LLM_API_KEY", "sk-fallback-1234")]);
        let fallback = AuthHint { kind: AuthKind::Llm, env_var: Some("ASTERISM_LLM_API_KEY".into()), header_style: None };
        assert!(resolve_injected_auth(
            &url("https://unconfigured.example.com/v1/chat"),
            Some(&fallback),
            false,
            None,
            &fallback_env,
        )
        .is_err());
        let ollama = resolve_injected_auth(
            &url("http://127.0.0.1:11434/api/chat"),
            Some(&fallback),
            false,
            None,
            &fallback_env,
        )
        .unwrap();
        assert_eq!(ollama[0].1, "Bearer sk-fallback-1234");
    }

    #[test]
    fn redacts_injected_credentials_echoed_by_upstream() {
        let secrets = vec!["sk-openai-secret-1234".to_string()];
        assert_eq!(
            redact_secrets("Invalid key sk-openai-secret-1234 provided", &secrets),
            "Invalid key [REDACTED] provided"
        );
        let bearer = vec!["Bearer sk-openai-secret-1234".to_string(), "sk-openai-secret-1234".to_string()];
        assert_eq!(redact_secrets("Bearer sk-openai-secret-1234", &bearer), SECRET_REDACTION_PLACEHOLDER);
        // Values shorter than the redaction threshold are left untouched.
        assert_eq!(redact_secrets("short abc", &["abc".to_string()]), "short abc");

        let headers = vec![
            ("Authorization".to_string(), "Bearer sk-openai-secret-1234".to_string()),
            ("x-api-key".to_string(), "ant-key-12345678".to_string()),
            ("Content-Type".to_string(), "application/json".to_string()),
        ];
        let collected = collect_header_secret_values(&headers);
        assert!(collected.contains(&"Bearer sk-openai-secret-1234".to_string()));
        assert!(collected.contains(&"sk-openai-secret-1234".to_string()));
        assert!(collected.contains(&"ant-key-12345678".to_string()));
        assert!(!collected.contains(&"application/json".to_string()));
    }

    #[test]
    fn redaction_terminates_when_the_secret_is_part_of_the_placeholder() {
        // The web bridge used to loop forever for secrets that are a substring of the
        // placeholder; the native port must terminate as well.
        let secrets = vec!["REDACTED".to_string()];
        assert_eq!(
            redact_secrets("value REDACTED here", &secrets),
            "value [REDACTED] here"
        );
    }

    // ---------------------------------------------------------------------
    // Shared cross-runtime vectors (shared/security-vectors.json)
    // ---------------------------------------------------------------------

    const SHARED_VECTORS: &str = include_str!("../../../../shared/security-vectors.json");

    #[derive(Debug, serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct VectorLimits {
        max_response_bytes: usize,
        max_redirect_hops: usize,
    }

    #[derive(Debug, serde::Deserialize)]
    struct TargetVector {
        id: String,
        url: String,
        auth: String,
        #[serde(default)]
        dns: Vec<String>,
        expect: String,
    }

    #[derive(Debug, serde::Deserialize)]
    struct RedirectVector {
        id: String,
        initial: String,
        location: String,
        auth: String,
        #[serde(default)]
        ollama: bool,
        expect: String,
        #[serde(default)]
        strip_auth: Option<bool>,
    }

    #[derive(Debug, serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct VectorFile {
        limits: VectorLimits,
        targets: Vec<TargetVector>,
        redirects: Vec<RedirectVector>,
    }

    fn shared_vectors() -> VectorFile {
        serde_json::from_str(SHARED_VECTORS).expect("shared security vectors must parse")
    }

    fn fake_resolver(addresses: Vec<IpAddr>) -> DnsResolver {
        Arc::new(move |_host: &str| {
            let addresses = addresses.clone();
            Box::pin(async move { Ok(addresses) })
        })
    }

    fn auth_kind(name: &str) -> Option<AuthKind> {
        match name {
            "github" => Some(AuthKind::Github),
            "llm" => Some(AuthKind::Llm),
            _ => None,
        }
    }

    // ---------------------------------------------------------------------
    // Tauri CSP allowlist (apps/desktop/src-tauri/tauri.conf.json)
    // ---------------------------------------------------------------------

    const TAURI_CONFIG: &str = include_str!("../tauri.conf.json");

    /// Returns the source list of a single CSP directive (e.g. `img-src`).
    fn csp_sources(csp: &str, directive: &str) -> Vec<String> {
        let mut out = Vec::new();
        for part in csp.split(';') {
            let tokens: Vec<&str> = part.split_whitespace().collect();
            let Some((name, sources)) = tokens.split_first() else {
                continue;
            };
            if *name != directive {
                continue;
            }
            out.extend(sources.iter().map(|s| s.to_string()));
        }
        out
    }

    fn tauri_csp() -> String {
        let config: serde_json::Value =
            serde_json::from_str(TAURI_CONFIG).expect("tauri.conf.json must parse as JSON");
        config["app"]["security"]["csp"]
            .as_str()
            .expect("app.security.csp must be a string")
            .to_string()
    }

    #[test]
    fn csp_img_src_allows_the_real_github_avatar_hosts() {
        let sources = csp_sources(&tauri_csp(), "img-src");
        assert!(
            sources.iter().any(|s| s == "https://github.com"),
            "img-src must allow https://github.com (avatar endpoint before the 302 redirect): {sources:?}"
        );
        assert!(
            sources
                .iter()
                .any(|s| s == "https://avatars.githubusercontent.com"),
            "img-src must allow https://avatars.githubusercontent.com (avatar CDN after the 302 redirect): {sources:?}"
        );
        // No wildcard and no insecure plaintext scheme in img-src.
        assert!(
            !sources.iter().any(|s| s == "*"),
            "img-src must not contain a wildcard source: {sources:?}"
        );
        assert!(
            !sources.iter().any(|s| s == "http:" || s == "http://"),
            "img-src must not allow plaintext http sources: {sources:?}"
        );
    }

    #[test]
    fn csp_connect_src_stays_local_only() {
        let sources = csp_sources(&tauri_csp(), "connect-src");
        assert!(
            !sources.iter().any(|s| s == "https:" || s == "https://"),
            "connect-src must not allow arbitrary https fetches: {sources:?}"
        );
        assert!(
            !sources.iter().any(|s| s == "*"),
            "connect-src must not contain a wildcard source: {sources:?}"
        );
        for required in ["'self'", "ipc:", "http://ipc.localhost"] {
            assert!(
                sources.iter().any(|s| s == required),
                "connect-src must keep {required}: {sources:?}"
            );
        }
    }

    #[test]
    fn csp_keeps_the_other_security_directives_locked_down() {
        let csp = tauri_csp();
        let default_src = csp_sources(&csp, "default-src");
        assert_eq!(default_src, vec!["'self'".to_string()]);
        let script_src = csp_sources(&csp, "script-src");
        assert_eq!(script_src, vec!["'self'".to_string()]);
        let object_src = csp_sources(&csp, "object-src");
        assert_eq!(object_src, vec!["'none'".to_string()]);
    }

    #[test]
    fn shared_limits_match_the_web_bridge() {
        let vectors = shared_vectors();
        assert_eq!(vectors.limits.max_response_bytes, MAX_RESPONSE_BYTES);
        assert_eq!(vectors.limits.max_redirect_hops, MAX_REDIRECT_HOPS);
    }

    #[tokio::test]
    async fn shared_target_vectors_are_enforced() {
        let vectors = shared_vectors();
        let env = env(&[]);
        for target in &vectors.targets {
            let addresses: Vec<IpAddr> =
                target.dns.iter().filter_map(|a| a.parse::<IpAddr>().ok()).collect();
            let resolver = fake_resolver(addresses);
            let allowed = match Url::parse(&target.url) {
                Ok(url) => {
                    validate_target_with_dns(&url, auth_kind(&target.auth), &env, &resolver)
                        .await
                        .is_ok()
                }
                Err(_) => false,
            };
            let expected = target.expect == "allow";
            assert_eq!(
                allowed, expected,
                "shared vector '{}' mismatch for {}",
                target.id, target.url
            );
        }
    }

    #[test]
    fn shared_redirect_vectors_are_enforced() {
        let vectors = shared_vectors();
        for redirect in &vectors.redirects {
            let initial = Url::parse(&redirect.initial).expect("initial url");
            let has_auth = auth_kind(&redirect.auth).is_some();
            let decision = evaluate_redirect_policy(
                &initial,
                &initial,
                &redirect.location,
                has_auth,
                redirect.ollama,
            );
            let expected = redirect.expect == "allow";
            assert_eq!(
                decision.ok, expected,
                "shared redirect vector '{}' mismatch",
                redirect.id
            );
            if let Some(strip) = redirect.strip_auth {
                assert_eq!(
                    decision.strip_auth, strip,
                    "shared redirect vector '{}' strip mismatch",
                    redirect.id
                );
            }
        }
    }

    // ---------------------------------------------------------------------
    // Red team: SSRF address ranges, notations, and hostnames
    // ---------------------------------------------------------------------

    /// Checks hosts through both entry points that matter: a URL and, for IP addresses, a DNS
    /// answer.
    #[track_caller]
    fn assert_hosts_refused(hosts: &[&str]) {
        for host in hosts {
            for scheme in ["http", "https"] {
                let target = format!("{scheme}://{host}/");
                let err = validate_target(&target, None, &env(&[])).expect_err(&target);
                assert!(err.contains("blocked private"), "{target} gave {err}");
            }
            if let Ok(ip) = host.trim_matches(['[', ']']).parse::<IpAddr>() {
                assert!(is_blocked_ip(ip), "{ip}");
            }
        }
    }

    #[track_caller]
    fn assert_hosts_reachable(hosts: &[&str]) {
        for host in hosts {
            let target = format!("https://{host}/");
            assert!(validate_target(&target, None, &env(&[])).is_ok(), "{target}");
        }
    }

    async fn resolve_to(answers: &[&str]) -> Result<Vec<IpAddr>, String> {
        let resolver = fake_resolver(answers.iter().map(|a| a.parse().unwrap()).collect());
        validate_target_with_dns(&url("https://host.example/"), None, &env(&[]), &resolver).await
    }

    #[test]
    fn redteam_every_ipv4_range_matches_the_special_purpose_registry() {
        // (network, prefix length), written independently of the implementation.
        const SPECIAL: &[([u8; 4], u32)] = &[
            ([0, 0, 0, 0], 8),
            ([10, 0, 0, 0], 8),
            ([100, 64, 0, 0], 10),
            ([127, 0, 0, 0], 8),
            ([169, 254, 0, 0], 16),
            ([172, 16, 0, 0], 12),
            ([192, 0, 0, 0], 24),
            ([192, 0, 2, 0], 24),
            ([192, 88, 99, 0], 24),
            ([192, 168, 0, 0], 16),
            ([198, 18, 0, 0], 15),
            ([198, 51, 100, 0], 24),
            ([203, 0, 113, 0], 24),
            ([224, 0, 0, 0], 4),
            ([240, 0, 0, 0], 4),
        ];
        for prefix in 0..=u16::MAX {
            let [a, b] = prefix.to_be_bytes();
            // Every /24 where the registry splits a /16, both ends of it elsewhere.
            let split = SPECIAL.iter().any(|(net, len)| *len > 16 && net[..2] == [a, b]);
            for c in (0..=255).step_by(if split { 1 } else { 255 }) {
                for d in [0, 255] {
                    let ip = Ipv4Addr::new(a, b, c, d);
                    let special = SPECIAL.iter().any(|(net, len)| {
                        (u32::from(ip) ^ u32::from_be_bytes(*net)) >> (32 - len) == 0
                    });
                    assert_eq!(is_private_v4(ip), special, "{ip}");
                }
            }
        }
    }

    #[test]
    fn redteam_this_network() {
        assert_hosts_refused(&["0.0.0.0", "0.0.0.1", "0.255.255.255"]);
        assert_hosts_reachable(&["1.0.0.0"]);
    }

    #[test]
    fn redteam_rfc1918_ten() {
        assert_hosts_refused(&["10.0.0.0", "10.255.255.255"]);
        assert_hosts_reachable(&["9.255.255.255", "11.0.0.0"]);
    }

    #[test]
    fn redteam_rfc1918_172() {
        assert_hosts_refused(&["172.16.0.0", "172.31.255.255"]);
        assert_hosts_reachable(&["172.15.255.255", "172.32.0.0"]);
    }

    #[test]
    fn redteam_rfc1918_192() {
        assert_hosts_refused(&["192.168.0.0", "192.168.255.255"]);
        assert_hosts_reachable(&["192.167.255.255", "192.169.0.0"]);
    }

    #[test]
    fn redteam_rfc6598_cgnat() {
        assert_hosts_refused(&["100.64.0.0", "100.127.255.255"]);
        assert_hosts_reachable(&["100.63.255.255", "100.128.0.0"]);
    }

    #[test]
    fn redteam_ipv4_loopback() {
        assert_hosts_refused(&["127.0.0.0", "127.0.0.2", "127.255.255.255"]);
        assert_hosts_reachable(&["126.255.255.255", "128.0.0.0"]);
    }

    #[test]
    fn redteam_ipv4_link_local() {
        assert_hosts_refused(&["169.254.0.0", "169.254.170.2", "169.254.255.255"]);
        assert_hosts_reachable(&["169.253.255.255", "169.255.0.0"]);
    }

    #[test]
    fn redteam_test_net_1() {
        assert_hosts_refused(&["192.0.2.0", "192.0.2.255"]);
        assert_hosts_reachable(&["192.0.1.255", "192.0.3.0"]);
    }

    #[test]
    fn redteam_test_net_2() {
        assert_hosts_refused(&["198.51.100.0", "198.51.100.255"]);
        assert_hosts_reachable(&["198.51.99.255", "198.51.101.0"]);
    }

    #[test]
    fn redteam_test_net_3() {
        assert_hosts_refused(&["203.0.113.0", "203.0.113.255"]);
        assert_hosts_reachable(&["203.0.112.255", "203.0.114.0"]);
    }

    #[test]
    fn redteam_benchmarking() {
        assert_hosts_refused(&["198.18.0.0", "198.19.255.255"]);
        assert_hosts_reachable(&["198.17.255.255", "198.20.0.0"]);
    }

    #[test]
    fn redteam_ipv4_protocol_assignments_and_6to4_relays() {
        assert_hosts_refused(&["192.0.0.0", "192.0.0.171", "192.88.99.1"]);
        assert_hosts_reachable(&["191.255.255.255", "192.88.98.255", "192.88.100.0"]);
    }

    #[test]
    fn redteam_ipv4_multicast() {
        assert_hosts_refused(&["224.0.0.0", "239.255.255.255"]);
        assert_hosts_reachable(&["223.255.255.255"]);
    }

    #[test]
    fn redteam_ipv4_reserved_and_broadcast() {
        assert_hosts_refused(&["240.0.0.0", "255.255.255.254", "255.255.255.255"]);
    }

    #[test]
    fn redteam_cloud_metadata_addresses() {
        assert_hosts_refused(&[
            "169.254.169.254",       // AWS, Azure, Google Cloud, and others
            "169.254.169.253",       // AWS DNS
            "[fd00:ec2::254]",       // AWS over IPv6
            "[fd20:ce::254]",        // Google Cloud over IPv6
            "100.100.100.200",       // Alibaba Cloud
            "192.0.0.192",           // Oracle Cloud
            "168.63.129.16",         // Azure host endpoint
            "[::ffff:168.63.129.16]",
        ]);
        assert_hosts_reachable(&["168.63.129.15", "168.63.129.17"]);
    }

    #[test]
    fn redteam_cloud_metadata_names() {
        assert_hosts_refused(&[
            "metadata.google.internal",
            "METADATA.Google.Internal",
            "metadata.google.internal.",
            "metadata",
            "metadata.",
            "instance-data",
            "instance-data.ec2.internal",
        ]);
    }

    #[test]
    fn redteam_ipv6_unspecified_and_loopback() {
        assert_hosts_refused(&["[::]", "[::1]", "[0:0:0:0:0:0:0:1]", "[0000::0001]"]);
    }

    #[test]
    fn redteam_ipv6_link_local() {
        assert_hosts_refused(&["[fe80::]", "[fe80::1]", "[febf:ffff::1]"]);
    }

    #[test]
    fn redteam_ipv6_site_local() {
        assert_hosts_refused(&["[fec0::1]", "[feff:ffff::1]"]);
    }

    #[test]
    fn redteam_ipv6_unique_local() {
        assert_hosts_refused(&["[fc00::]", "[fcff::1]", "[fd00::1]", "[fdff:ffff::1]"]);
    }

    #[test]
    fn redteam_ipv6_multicast() {
        assert_hosts_refused(&["[ff00::]", "[ff02::1]", "[ffff:ffff::1]"]);
    }

    #[test]
    fn redteam_ipv6_documentation() {
        assert_hosts_refused(&["[2001:db8::1]", "[2001:db8:ffff::1]", "[3fff::1]", "[3fff:fff::1]"]);
        assert_hosts_reachable(&["[2001:db7::1]", "[2001:db9::1]", "[3fff:1000::1]"]);
    }

    #[test]
    fn redteam_ipv6_protocol_assignments() {
        // Benchmarking, ORCHID, ORCHIDv2, and the last address of 2001::/23.
        assert_hosts_refused(&["[2001:2::1]", "[2001:10::1]", "[2001:20::1]", "[2001:1ff:ffff::1]"]);
        assert_hosts_reachable(&["[2001:200::1]"]);
    }

    #[test]
    fn redteam_ipv6_outside_global_unicast() {
        // Discard-only, segment routing, and unassigned space.
        assert_hosts_refused(&["[100::1]", "[5f00::1]", "[1fff:ffff::1]", "[4000::1]", "[::1:0:0:1]"]);
    }

    #[test]
    fn redteam_public_ipv6_stays_reachable() {
        assert_hosts_reachable(&[
            "[2606:4700:4700::1111]",
            "[2001:4860:4860::8888]",
            "[2a00:1450:4001:80b::200e]",
            "[2400:cb00::1]",
            "[2620:fe::fe]",
        ]);
    }

    #[test]
    fn redteam_ipv4_mapped_ipv6() {
        assert_hosts_refused(&[
            "[::ffff:127.0.0.1]",
            "[::ffff:169.254.169.254]",
            "[::ffff:10.0.0.1]",
            "[::ffff:198.18.0.1]",
            "[::FFFF:7F00:1]",
            "[0:0:0:0:0:ffff:c0a8:0101]",
        ]);
        assert_hosts_reachable(&["[::ffff:8.8.8.8]"]);
    }

    #[test]
    fn redteam_ipv4_compatible_ipv6() {
        assert_hosts_refused(&["[::127.0.0.1]", "[::169.254.169.254]", "[::a00:1]", "[::2]"]);
    }

    #[test]
    fn redteam_ipv4_translated_ipv6() {
        assert_hosts_refused(&["[::ffff:0:127.0.0.1]", "[::ffff:0:a9fe:a9fe]"]);
        assert_hosts_reachable(&["[::ffff:0:8.8.8.8]"]);
    }

    #[test]
    fn redteam_6to4() {
        assert_hosts_refused(&[
            "[2002:7f00:0001::]",
            "[2002:7f00:1::1]",
            "[2002:a9fe:a9fe::]",
            "[2002:a00:1::1]",
            "[2002:c0a8:101:1::1]",
        ]);
        assert_hosts_reachable(&["[2002:808:808::1]"]);
    }

    #[test]
    fn redteam_nat64() {
        assert_hosts_refused(&[
            "[64:ff9b::127.0.0.1]",
            "[64:ff9b::a9fe:a9fe]",
            "[64:ff9b::10.0.0.1]",
            "[64:ff9b:1::8.8.8.8]", // local-use prefix, RFC 8215
        ]);
        // An IPv6-only network reaches every IPv4 site through this prefix.
        assert_hosts_reachable(&["[64:ff9b::140.82.121.6]"]);
    }

    #[test]
    fn redteam_teredo() {
        assert_hosts_refused(&[
            "[2001:0000::]",
            "[2001::1]",
            "[2001:0:4136:e378:8000:63bf:80ff:fffe]",
        ]);
    }

    #[test]
    fn redteam_isatap() {
        assert_hosts_refused(&[
            "[2606:4700::5efe:10.0.0.1]",
            "[2606:4700::200:5efe:192.168.0.1]",
            "[2002:808:808::5efe:127.0.0.1]",
        ]);
        assert_hosts_reachable(&["[2606:4700::5efe:8.8.8.8]"]);
    }

    #[test]
    fn redteam_embedded_ipv4_follows_the_ipv4_rules_for_every_slash_16() {
        for prefix in 0..=u16::MAX {
            let [a, b] = prefix.to_be_bytes();
            let expected = is_private_v4(Ipv4Addr::new(a, b, 7, 9));
            let low = 0x0709;
            for segments in [
                [0, 0, 0, 0, 0, 0xffff, prefix, low],
                [0, 0, 0, 0, 0, 0, prefix, low],
                [0, 0, 0, 0, 0xffff, 0, prefix, low],
                [0x64, 0xff9b, 0, 0, 0, 0, prefix, low],
                [0x2002, prefix, low, 0, 0, 0, 0, 1],
            ] {
                let ip = Ipv6Addr::from(segments);
                assert_eq!(is_private_v6(ip), expected, "{ip}");
            }
        }
    }

    #[test]
    fn redteam_octal_notation() {
        assert_hosts_refused(&["0177.0.0.1", "0177.0.0.01", "017700000001", "012.0.0.1", "0251.0376.0251.0376"]);
    }

    #[test]
    fn redteam_hexadecimal_notation() {
        assert_hosts_refused(&["0x7f.0.0.1", "0x7f000001", "0X7F.1", "0xa9fea9fe", "0xA.0x0.0x0.0x1"]);
    }

    #[test]
    fn redteam_decimal_notation() {
        assert_hosts_refused(&["2130706433", "2852039166", "167772161", "3232235777", "0"]);
        assert_hosts_reachable(&["134744072"]); // 8.8.8.8
    }

    #[test]
    fn redteam_shortened_and_mixed_notation() {
        assert_hosts_refused(&["127.1", "127.0.1", "10.1", "192.168.257", "0x7f.0.0.01", "169.0xfe.43518"]);
    }

    #[test]
    fn redteam_ipv4_with_a_trailing_dot() {
        assert_hosts_refused(&["127.0.0.1.", "169.254.169.254.", "0x7f.1.", "2130706433."]);
    }

    #[test]
    fn redteam_unicode_and_percent_encoded_addresses() {
        assert_hosts_refused(&[
            "１２７.0.0.1",
            "①②⑦.⓪.⓪.①",
            "127。0。0。1",
            "%31%32%37.0.0.1",
            "127.0.0.1%2e",
            "ｌｏｃａｌｈｏｓｔ",
            "loc%61lhost",
        ]);
    }

    #[test]
    fn redteam_malformed_addresses_never_parse() {
        for host in ["256.0.0.1", "127.0.0.1.1", "4294967296", "0x100000000", "[::1%25eth0]", "[::1", "[:::1]"] {
            let target = format!("http://{host}/");
            assert_eq!(validate_target(&target, None, &env(&[])).unwrap_err(), "Invalid target URL.", "{target}");
        }
    }

    #[test]
    fn redteam_localhost_spellings() {
        assert_hosts_refused(&[
            "localhost",
            "LOCALHOST",
            "LocalHost.",
            "localhost.",
            "localhost..",
            "a.b.localhost.",
            "localhost.localdomain",
            "localhost.localdomain.",
            "localdomain",
            "ip6-localhost",
            "ip6-loopback",
        ]);
    }

    #[test]
    fn redteam_internal_suffixes_and_empty_names() {
        assert_hosts_refused(&["Printer.LOCAL.", "db.internal.", "x.y.internal", ".", ".."]);
        // Only whole labels count.
        assert_hosts_reachable(&["notlocalhost", "mylocal.example", "internal.example.com", "local.dev"]);
    }

    #[test]
    fn redteam_the_ollama_exception_is_loopback_only() {
        for host in ["10.0.0.1", "0.0.0.0", "127.0.0.2", "169.254.169.254", "[::]", "[fd00::1]", "localhost."] {
            for auth in [None, Some(AuthKind::Llm)] {
                let target = format!("http://{host}:11434/api/tags");
                assert!(validate_target(&target, auth, &env(&[])).is_err(), "{target}");
            }
        }
        assert!(validate_target("http://[::1]:11434/api/tags", None, &env(&[])).is_ok());
    }

    #[test]
    fn redteam_ollama_host_cannot_open_other_hosts() {
        for value in [
            "169.254.169.254",
            "http://169.254.169.254:80",
            "0.0.0.0.evil.example",
            "0.0.0.0@evil.example",
            "127.0.0.1@169.254.169.254",
            "http://localhost@10.0.0.1",
            "localhost.evil.example:11434",
            "file:///etc/passwd",
            "[fd00:ec2::254]:80",
            "\u{0}",
            "http://",
        ] {
            assert_eq!(ollama_base_url(&env(&[("OLLAMA_HOST", value)])), DEFAULT_OLLAMA_BASE, "{value:?}");
        }
    }

    #[tokio::test]
    async fn redteam_dns_answers_in_special_ranges_are_refused() {
        for answer in [
            "127.0.0.1",
            "10.0.0.1",
            "100.64.0.1",
            "169.254.169.254",
            "168.63.129.16",
            "192.0.0.192",
            "192.0.2.1",
            "203.0.113.1",
            "224.0.0.1",
            "::1",
            "fe80::1",
            "fd00:ec2::254",
            "::ffff:10.0.0.1",
            "::ffff:198.18.0.1",
            "2002:7f00:1::",
            "64:ff9b::7f00:1",
            "2001::1",
        ] {
            // A public address next to it must not help.
            let err = resolve_to(&["93.184.216.34", answer]).await.expect_err(answer);
            assert!(err.contains("resolved to a blocked"), "{answer} gave {err}");
        }
    }

    #[tokio::test]
    async fn dns_validation_returns_the_addresses_to_connect_to() {
        let expected: Vec<IpAddr> = vec!["93.184.216.34".parse().unwrap(), "2606:4700::1111".parse().unwrap()];
        assert_eq!(resolve_to(&["93.184.216.34", "2606:4700::1111"]).await, Ok(expected));
    }

    #[tokio::test]
    async fn dns_answers_from_fake_ip_proxies_are_accepted() {
        assert!(resolve_to(&["198.18.0.5"]).await.is_ok());
        assert!(resolve_to(&["198.18.0.5", "10.0.0.1"]).await.is_err());
        assert_hosts_refused(&["198.18.0.5"]);
    }

    #[tokio::test]
    async fn dns_failures_are_errors() {
        let failing: DnsResolver = Arc::new(|_: &str| Box::pin(async { Err("no such host".to_string()) }));
        let result = validate_target_with_dns(&url("https://a.example/"), None, &env(&[]), &failing).await;
        assert!(result.unwrap_err().contains("DNS resolution failed"));
        assert!(resolve_to(&[]).await.is_err());
    }

    #[test]
    fn redteam_hostile_url_text_is_an_error_not_a_panic() {
        let long = format!("http://{}/", "a".repeat(4 * 1024 * 1024));
        let e = env(&[]);
        for raw in ["", " ", "\0", "http://", "http://\u{0}/", "http://\u{202e}/", "http://[", "://", "\u{feff}", "http://xn--/"] {
            assert!(validate_target(raw, None, &e).is_err(), "{raw:?}");
        }
        let _ = validate_target(&long, None, &e); // only has to return
    }

    #[test]
    fn a_key_pasted_as_the_env_var_name_is_not_echoed() {
        for pasted in ["sk-proj-Secret1234567890", "ghp_abcdefSECRET", "鍵", "A B"] {
            let hint = AuthHint { kind: AuthKind::Llm, env_var: Some(pasted.into()), header_style: None };
            let err = resolve_injected_auth(&url("https://api.openai.com/v1"), Some(&hint), false, None, &env(&[]))
                .unwrap_err();
            assert!(!err.message.contains(pasted), "{}", err.message);
        }
    }

    #[test]
    fn redaction_handles_multibyte_text_around_a_bearer_prefix() {
        for value in ["é", "Beare\u{e9}r token-12345678", "鍵鍵鍵鍵", "bearer", "BEARER   "] {
            let headers = vec![("Authorization".to_string(), value.to_string())];
            assert_eq!(collect_header_secret_values(&headers).first().map(String::as_str), Some(value.trim()));
        }
    }
}
