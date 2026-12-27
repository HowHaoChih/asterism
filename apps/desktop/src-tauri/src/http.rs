//! Native `HttpPort` (reqwest). No browser CORS limits, same security boundary as the
//! localhost Vite bridge (`security.rs`).
//!
//! Redirects are followed manually so every hop can be re-validated: the SSRF guard, the DNS
//! resolution check, the "no http downgrade for authenticated requests" rule, and the
//! "strip credentials as soon as the origin changes" rule are applied on each hop, exactly
//! like the web bridge does.
//!
//! This layer never retries, sleeps, or reacts to rate limits: `Retry-After`, `X-RateLimit-*`
//! and `ETag` reach the core engine exactly as the server sent them, and core decides how long
//! to back off.

use std::collections::BTreeMap;
use std::net::{IpAddr, SocketAddr};
use std::time::Duration;

use reqwest::header::{HeaderMap, HeaderName, HeaderValue, LOCATION};
use serde::{Deserialize, Serialize};

use crate::follow_config::FollowConfigSummary;
use crate::graphql_allowlist::{check_graphql_body, is_allowed_graphql_header};
use crate::security::{self, AuthHint, AuthKind, DnsResolver, EnvMap};

pub const DEFAULT_TIMEOUT_MS: u64 = 45_000;
pub const MIN_TIMEOUT_MS: u64 = 1_000;
pub const MAX_TIMEOUT_MS: u64 = 90_000;
/// Maximum size of a request body everywhere except the two gist writes.
pub const MAX_REQUEST_BODY_BYTES: usize = 2 * 1024 * 1024;
/// Maximum size of a gist write: a synced library of 5,000 annotated stars exceeds 2 MiB.
pub const MAX_GIST_REQUEST_BODY_BYTES: usize = 8 * 1024 * 1024;
/// Maximum size of a response body; mirrors the web bridge (8 MiB).
pub const MAX_RESPONSE_BYTES: usize = security::MAX_RESPONSE_BYTES;
/// Maximum number of redirect hops; mirrors the web bridge.
pub const MAX_REDIRECT_HOPS: usize = security::MAX_REDIRECT_HOPS;

/// Most headers a request may carry. `HeaderMap` panics when it outgrows its fixed capacity.
pub const MAX_REQUEST_HEADERS: usize = 256;

const REDIRECT_STATUSES: &[u16] = &[301, 302, 303, 307, 308];

const GITHUB_STAR_PREFIX: &str = "https://api.github.com/user/starred/";

/// Method overrides would let a POST act as a DELETE and bypass the write allowlists; URL
/// overrides would do the same for the path.
const OVERRIDE_HEADERS: &[&str] = &[
    "x-http-method-override",
    "x-http-method",
    "x-method-override",
    "x-original-url",
    "x-rewrite-url",
];

const INVALID_HEADER: &str = "Invalid request header.";
const AMBIGUOUS_GITHUB_URL: &str =
    "Ambiguous GitHub API URL: ports, traversal and encoded separators are not permitted.";

/// The URL parser rewrites tabs, line breaks, backslashes, default ports and `%2e%2e`, so a
/// request that carries the GitHub token must already be spelled the way it will be sent.
///
/// Mirrors `isPlainGithubApiUrl` in the web bridge.
fn is_plain_github_api_url(raw_url: &str) -> bool {
    let Some(rest) = raw_url.strip_prefix(security::GITHUB_API_ORIGIN) else {
        return false;
    };
    if !(rest.is_empty() || rest.starts_with(['/', '?', '#']))
        || rest.ends_with(|c: char| c.is_whitespace() || c == '\u{feff}')
        || rest.bytes().any(|b| b.is_ascii_control())
    {
        return false;
    }
    let path = rest.split(['?', '#']).next().unwrap_or_default().to_ascii_lowercase();
    !path.contains('\\')
        && !path.split('/').any(|s| matches!(s.replace("%2e", ".").as_str(), "." | ".."))
        && !path.split('%').skip(1).any(is_encoded_separator)
}

/// True when the text after a `%` encodes a slash, backslash or control character at any depth
/// of encoding, or a dot that is encoded more than once. Expects lowercase input.
fn is_encoded_separator(after_percent: &str) -> bool {
    let code = after_percent.trim_start_matches("25").as_bytes();
    let nested = code.len() < after_percent.len();
    match code {
        [b'2', b'f', ..] | [b'5', b'c', ..] | [b'7', b'f', ..] => true,
        [b'0' | b'1', low, ..] => low.is_ascii_hexdigit(),
        [b'2', b'e', ..] => nested,
        _ => false,
    }
}

fn check_github_url_spelling(raw_url: &str, auth_kind: Option<AuthKind>) -> Result<(), String> {
    if auth_kind == Some(AuthKind::Github) && !is_plain_github_api_url(raw_url) {
        return Err(AMBIGUOUS_GITHUB_URL.into());
    }
    Ok(())
}

/// RFC 9110 token name, and a value without control characters (a tab is legal).
fn is_valid_header(name: &str, value: &str) -> bool {
    HeaderName::from_bytes(name.as_bytes()).is_ok()
        && !value.bytes().any(|b| b.is_ascii_control() && b != b'\t')
}

/// PUT / DELETE on the user's own star of one repository.
///
/// Mirrors `isAllowedGithubStarWrite` in the web bridge. The raw string is matched, so
/// queries, encodings and other origins never qualify; `.` and `..` satisfy the charset but
/// are path traversal and are refused explicitly.
pub fn is_allowed_github_star_write(raw_url: &str) -> bool {
    let Some(path) = raw_url.strip_prefix(GITHUB_STAR_PREFIX) else {
        return false;
    };
    let segments: Vec<&str> = path.split('/').collect();
    segments.len() == 2
        && segments.iter().all(|s| {
            !s.is_empty()
                && *s != "."
                && *s != ".."
                && s.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'-'))
        })
}

const GITHUB_FOLLOW_PREFIX: &str = "https://api.github.com/user/following/";
const GITHUB_LOGIN_MAX_LEN: usize = 39;

/// PUT / DELETE on the user's own follow of one account.
///
/// Mirrors `isAllowedGithubFollowWrite` in the web bridge. The raw string is matched against
/// GitHub's username rules, so dots, slashes, queries, ports and encodings never qualify.
pub fn is_allowed_github_follow_write(raw_url: &str) -> bool {
    raw_url.strip_prefix(GITHUB_FOLLOW_PREFIX).is_some_and(|login| {
        (1..=GITHUB_LOGIN_MAX_LEN).contains(&login.len())
            && login.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
            && !login.starts_with('-')
            && !login.ends_with('-')
    })
}

const GITHUB_API_HOST: &str = "api.github.com";
const GITHUB_GRAPHQL_URL: &str = "https://api.github.com/graphql";
const GITHUB_GISTS_URL: &str = "https://api.github.com/gists";
const GITHUB_DEVICE_OAUTH_URLS: [&str; 2] = [
    "https://github.com/login/device/code",
    "https://github.com/login/oauth/access_token",
];

fn is_github_device_oauth_target(url: &url::Url) -> bool {
    url.host_str() == Some("github.com")
        && matches!(url.path(), "/login/device/code" | "/login/oauth/access_token")
}

/// The only gist writes: creating one (POST /gists) and updating one (PATCH /gists/{id}).
///
/// Mirrors `isAllowedGithubGistWrite` in the web bridge. The raw string is matched, so
/// queries, ports, encodings and traversal never qualify.
pub fn is_allowed_github_gist_write(method: &reqwest::Method, raw_url: &str) -> bool {
    if *method == reqwest::Method::POST {
        return raw_url == GITHUB_GISTS_URL;
    }
    *method == reqwest::Method::PATCH
        && raw_url
            .strip_prefix(GITHUB_GISTS_URL)
            .and_then(|rest| rest.strip_prefix('/'))
            .is_some_and(|id| {
                (6..=64).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric())
            })
}

/// The body size limit in bytes; only an allowlisted gist write gets the larger one.
fn max_request_body_bytes(method: &reqwest::Method, raw_url: &str) -> usize {
    if is_allowed_github_gist_write(method, raw_url) {
        MAX_GIST_REQUEST_BODY_BYTES
    } else {
        MAX_REQUEST_BODY_BYTES
    }
}

/// True when a request reaches the GitHub API or asks for the GitHub token.
fn is_github_api_request(raw_url: &str, auth_kind: Option<AuthKind>) -> bool {
    matches!(auth_kind, Some(AuthKind::Github))
        || url::Url::parse(raw_url.trim())
            .ok()
            .and_then(|u| u.host_str().map(|h| h.trim_end_matches('.') == GITHUB_API_HOST))
            .unwrap_or(false)
}

fn is_put_or_delete(method: &reqwest::Method) -> bool {
    *method == reqwest::Method::PUT || *method == reqwest::Method::DELETE
}

/// GitHub writes and GraphQL queries are sent once, to the validated URL only: a same-origin
/// 307 would otherwise carry the token past the allowlists.
fn never_follows_redirects(method: &reqwest::Method, url: &url::Url) -> bool {
    is_put_or_delete(method)
        || is_allowed_github_gist_write(method, url.as_str())
        || (*method == reqwest::Method::POST && url.as_str() == GITHUB_GRAPHQL_URL)
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeHttpRequest {
    pub url: String,
    pub method: Option<String>,
    pub headers: Option<BTreeMap<String, String>>,
    pub body: Option<String>,
    pub timeout_ms: Option<f64>,
    pub auth: Option<AuthHint>,
}

#[derive(Debug, Clone, Serialize)]
pub struct NativeHttpResponse {
    pub status: u16,
    pub headers: BTreeMap<String, String>,
    pub text: String,
}

/// A fully validated request, ready to be sent. Building it is pure (no I/O), which keeps the
/// security-relevant decisions unit-testable.
#[derive(Debug)]
pub struct PreparedRequest {
    pub url: url::Url,
    pub method: reqwest::Method,
    pub headers: Vec<(String, String)>,
    pub body: Option<String>,
    pub timeout: Duration,
    /// Credential material injected natively (never caller-supplied headers), masked from
    /// echoed response bodies, headers, and error messages.
    pub injected_secrets: Vec<String>,
    /// The credential scope requested by the caller, if any. It restricts which origins may
    /// be reached and forbids an http downgrade while a request is authenticated.
    pub auth_kind: Option<AuthKind>,
}

pub fn clamp_timeout(ms: Option<f64>) -> Duration {
    let ms = match ms {
        Some(v) if v.is_finite() => (v as u64).clamp(MIN_TIMEOUT_MS, MAX_TIMEOUT_MS),
        _ => DEFAULT_TIMEOUT_MS,
    };
    Duration::from_millis(ms)
}

pub fn prepare(
    req: NativeHttpRequest,
    follow: Option<&FollowConfigSummary>,
    env: &EnvMap,
) -> Result<PreparedRequest, String> {
    if req.url.trim().is_empty() {
        return Err("Missing target url.".into());
    }
    let method = match req.method.as_deref() {
        Some("POST") => reqwest::Method::POST,
        Some(m) if m.eq_ignore_ascii_case("PUT") => reqwest::Method::PUT,
        Some(m) if m.eq_ignore_ascii_case("PATCH") => reqwest::Method::PATCH,
        Some(m) if m.eq_ignore_ascii_case("DELETE") => reqwest::Method::DELETE,
        _ => reqwest::Method::GET,
    };
    if is_put_or_delete(&method)
        && !is_allowed_github_star_write(&req.url)
        && !is_allowed_github_follow_write(&req.url)
    {
        return Err(
            "PUT and DELETE are restricted to https://api.github.com/user/starred/{owner}/{repo} and /user/following/{username}.".into(),
        );
    }

    let auth_kind = req.auth.as_ref().map(|a| a.kind);
    let is_gist_write = is_allowed_github_gist_write(&method, &req.url);
    if method == reqwest::Method::PATCH && !is_gist_write {
        return Err("PATCH is restricted to https://api.github.com/gists/{id}.".into());
    }
    // LLM providers need POST; on GitHub it may only create a gist or run a GraphQL query.
    let is_graphql_post = method == reqwest::Method::POST && req.url == GITHUB_GRAPHQL_URL;
    if method == reqwest::Method::POST
        && !is_gist_write
        && !is_graphql_post
        && is_github_api_request(&req.url, auth_kind)
    {
        return Err(
            "POST to GitHub is restricted to https://api.github.com/gists and /graphql.".into(),
        );
    }
    if is_graphql_post {
        check_graphql_body(req.body.as_deref())
            .map_err(|refusal| format!("GitHub GraphQL request refused: {}.", refusal.code()))?;
    }
    let url = security::validate_target(req.url.trim(), auth_kind, env)?;
    check_github_url_spelling(&req.url, auth_kind)?;
    let device_oauth = is_github_device_oauth_target(&url);
    if device_oauth
        && (method != reqwest::Method::POST
            || !GITHUB_DEVICE_OAUTH_URLS.contains(&req.url.as_str())
            || auth_kind.is_some())
    {
        return Err("GitHub device authorization requires an exact HTTPS POST target without auth.".into());
    }

    let mut headers = Vec::new();
    let mut has_caller_auth = false;
    let caller_headers = req.headers.unwrap_or_default();
    if caller_headers.len() > MAX_REQUEST_HEADERS {
        return Err("Too many request headers.".into());
    }
    for (k, v) in caller_headers {
        if !is_valid_header(&k, &v) {
            return Err(INVALID_HEADER.into());
        }
        let lower = k.to_ascii_lowercase();
        if device_oauth && !matches!(lower.as_str(), "accept" | "content-type") {
            continue;
        }
        // CGI-style servers read `X_Method_Override` as `X-Method-Override`.
        let dashed = lower.replace('_', "-");
        if security::STRIPPED_REQUEST_HEADERS.contains(&dashed.as_str())
            || OVERRIDE_HEADERS.contains(&dashed.as_str())
        {
            continue;
        }
        if is_graphql_post && !is_allowed_graphql_header(&k, &v) {
            return Err("GitHub GraphQL requests must be sent as UTF-8 JSON.".into());
        }
        if security::is_auth_header(&lower) {
            // A blank credential header carries no secret, but it would collide with
            // the server-side injection below and turn the injected value into an
            // invalid comma-joined header. Never forward it.
            if v.trim().is_empty() {
                continue;
            }
            has_caller_auth = true;
        }
        headers.push((k, v));
    }

    if method == reqwest::Method::PUT {
        // GitHub requires an explicit zero length on the body-less star and follow requests.
        headers.push(("Content-Length".to_string(), "0".to_string()));
    }

    let injected = security::resolve_injected_auth(&url, req.auth.as_ref(), has_caller_auth, follow, env)
        .map_err(|d| d.message)?;
    let injected_secrets = security::collect_header_secret_values(&injected);
    headers.extend(injected);

    let max_body_bytes = max_request_body_bytes(&method, &req.url);
    let sends_body = method == reqwest::Method::POST || method == reqwest::Method::PATCH;
    let body = if sends_body { req.body } else { None };
    if body.as_ref().map(|b| b.len() > max_body_bytes).unwrap_or(false) {
        return Err("Request body exceeds size limit.".into());
    }

    Ok(PreparedRequest {
        url,
        method,
        headers,
        body,
        timeout: clamp_timeout(req.timeout_ms),
        injected_secrets,
        auth_kind,
    })
}

/// Configures a client for one hop. It never follows redirects on its own: every hop is
/// validated and followed by `execute` so the shared redirect rules apply to each one.
///
/// `addresses` are the ones the SSRF check accepted for the host of `url`. The connection is
/// pinned to them, because a second lookup could return a private address (DNS rebinding).
/// Port 0 stands for the port of the URL.
fn hop_client(url: &url::Url, addresses: &[IpAddr]) -> Result<reqwest::ClientBuilder, String> {
    let builder = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .user_agent(concat!("Asterism-Desktop/", env!("CARGO_PKG_VERSION")));
    #[cfg(mobile)]
    let builder = builder.tls_backend_preconfigured(mobile_tls_config()?);
    Ok(match url.host_str() {
        Some(host) if !addresses.is_empty() => {
            let pinned: Vec<SocketAddr> =
                addresses.iter().map(|ip| SocketAddr::new(*ip, 0)).collect();
            builder.resolve_to_addrs(host, &pinned)
        }
        _ => builder,
    })
}

#[cfg(mobile)]
fn mobile_tls_config() -> Result<rustls::ClientConfig, String> {
    // The default reqwest verifier needs Android JNI initialization. Use WebPKI validation
    // with the bundled public roots and an explicit provider instead.
    let roots = rustls::RootCertStore { roots: webpki_roots::TLS_SERVER_ROOTS.to_vec() };
    // rustls deprecates ring for its lack of post-quantum algorithms. Ring avoids an
    // AWS-LC build on mobile while providing the standard classical TLS suites.
    #[allow(deprecated)]
    let provider = rustls::crypto::ring::default_provider();
    rustls::ClientConfig::builder_with_provider(provider.into())
        .with_safe_default_protocol_versions()
        .map(|builder| builder.with_root_certificates(roots).with_no_client_auth())
        .map_err(|e| format!("Native upstream error: TLS configuration failed: {e}"))
}

/// Decides whether a redirect hop may be followed.
///
/// Pure so the hop budget and the shared redirect rules can be unit tested without any I/O.
pub fn plan_redirect(
    initial_url: &url::Url,
    current_url: &url::Url,
    location: &str,
    has_auth: bool,
    ollama: bool,
    hops: usize,
) -> Result<security::RedirectDecision, String> {
    if hops >= MAX_REDIRECT_HOPS {
        return Err(format!("too many redirects (max {MAX_REDIRECT_HOPS})"));
    }
    let decision =
        security::evaluate_redirect_policy(initial_url, current_url, location, has_auth, ollama);
    if !decision.ok {
        let reason = decision.reason.unwrap_or_else(|| "redirect rejected.".to_string());
        return Err(format!("Blocked redirect target: {reason}"));
    }
    Ok(decision)
}

/// Drops every credential header once a redirect leaves the origin the request started on.
fn strip_auth_headers(headers: &mut Vec<(String, String)>) {
    headers.retain(|(name, _)| !security::is_auth_header(name));
}

fn header_map(headers: &[(String, String)]) -> Result<HeaderMap, String> {
    let mut map = HeaderMap::new();
    for (k, v) in headers {
        let name = HeaderName::from_bytes(k.as_bytes()).map_err(|_| format!("invalid header name: {k}"))?;
        let value = HeaderValue::from_str(v).map_err(|_| format!("invalid header value for {k}"))?;
        map.try_append(name, value).map_err(|_| "Too many request headers.".to_string())?;
    }
    Ok(map)
}

/// Response headers handed to the webview: lowercase names, repeated values joined by a comma.
///
/// Only `Set-Cookie` is withheld and only injected credentials are masked. Values are never
/// parsed or clamped, so a `Retry-After` of any length reaches core intact.
fn response_headers(source: &HeaderMap, secrets: &[String]) -> BTreeMap<String, String> {
    let mut headers = BTreeMap::new();
    for (name, value) in source {
        let low = name.as_str().to_ascii_lowercase();
        if low == "set-cookie" {
            continue;
        }
        if let Ok(v) = value.to_str() {
            let safe = security::redact_secrets(v, secrets);
            headers
                .entry(low)
                .and_modify(|existing: &mut String| {
                    existing.push_str(", ");
                    existing.push_str(&safe);
                })
                .or_insert_with(|| safe);
        }
    }
    headers
}

pub async fn execute(
    prepared: PreparedRequest,
    env: &EnvMap,
    resolver: &DnsResolver,
) -> Result<NativeHttpResponse, String> {
    let secrets = prepared.injected_secrets;
    let initial_url = prepared.url.clone();
    let has_auth = prepared.auth_kind.is_some();
    let ollama = security::is_allowed_ollama_target(&initial_url, env);

    let mut current_url = prepared.url.clone();
    let mut method = prepared.method.clone();
    let mut headers = prepared.headers.clone();
    let mut body = prepared.body.clone();
    let mut hops = 0usize;

    let mut resp = loop {
        // The credential scope only survives on the initial origin; a cross-origin hop is
        // validated as an unauthenticated target (mirrors the web bridge).
        let hop_auth = if current_url.origin() == initial_url.origin() {
            prepared.auth_kind
        } else {
            None
        };
        check_github_url_spelling(current_url.as_str(), hop_auth)?;
        let addresses = security::validate_target_with_dns(&current_url, hop_auth, env, resolver)
            .await
            .map_err(|e| security::redact_secrets(&format!("Native upstream error: {e}"), &secrets))?;

        let client = hop_client(&current_url, &addresses)?
            .build()
            .map_err(|e| format!("http client init failed: {e}"))?;
        let mut builder = client
            .request(method.clone(), current_url.clone())
            .headers(header_map(&headers)?)
            .timeout(prepared.timeout);
        if let Some(payload) = body.clone() {
            builder = builder.body(payload);
        }
        let response = builder
            .send()
            .await
            .map_err(|e| security::redact_secrets(&format!("Native upstream error: {e}"), &secrets))?;

        let status = response.status().as_u16();
        let location = response
            .headers()
            .get(LOCATION)
            .and_then(|v| v.to_str().ok())
            .map(|v| v.to_string());

        let is_redirect = REDIRECT_STATUSES.contains(&status) && location.is_some();
        if !is_redirect {
            break response;
        }

        if is_github_device_oauth_target(&current_url) || never_follows_redirects(&method, &current_url) {
            return Err("Blocked redirect target: GitHub writes never follow redirects.".into());
        }

        hops += 1;

        let location = location.unwrap_or_default();
        let decision = plan_redirect(
            &initial_url,
            &current_url,
            &location,
            has_auth,
            ollama,
            hops - 1,
        )?;
        let next_url = decision.next_url.ok_or_else(|| "redirect rejected.".to_string())?;
        if is_github_device_oauth_target(&next_url) {
            return Err("Blocked redirect to GitHub device authorization.".into());
        }

        if decision.strip_auth {
            strip_auth_headers(&mut headers);
        }

        if matches!(status, 301..=303) && method == reqwest::Method::POST {
            method = reqwest::Method::GET;
            body = None;
            headers.retain(|(name, _)| !name.eq_ignore_ascii_case("content-type"));
        }

        current_url = next_url;
    };

    let status = resp.status().as_u16();
    let headers = response_headers(resp.headers(), &secrets);

    let mut buf: Vec<u8> = Vec::new();
    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| security::redact_secrets(&format!("Native upstream error: {e}"), &secrets))?
    {
        if buf.len() + chunk.len() > MAX_RESPONSE_BYTES {
            return Err("Upstream response exceeds size limit.".into());
        }
        buf.extend_from_slice(&chunk);
    }
    let text = security::redact_secrets(&String::from_utf8_lossy(&buf), &secrets);
    Ok(NativeHttpResponse { status, headers, text })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn env(pairs: &[(&str, &str)]) -> EnvMap {
        pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()
    }

    fn req(url: &str) -> NativeHttpRequest {
        NativeHttpRequest { url: url.into(), method: None, headers: None, body: None, timeout_ms: None, auth: None }
    }

    #[test]
    fn strips_hop_and_browser_headers_and_keeps_etag() {
        let mut r = req("https://api.github.com/users/octo/starred");
        r.headers = Some(
            [
                ("Cookie", "a=b"),
                ("Origin", "http://tauri.localhost"),
                ("If-None-Match", "W/\"etag\""),
                ("anthropic-dangerous-direct-browser-access", "true"),
                ("Accept", "application/vnd.github+json"),
            ]
            .into_iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect(),
        );
        let p = prepare(r, None, &env(&[])).unwrap();
        let names: Vec<_> = p.headers.iter().map(|(k, _)| k.to_ascii_lowercase()).collect();
        assert!(names.contains(&"if-none-match".to_string()));
        assert!(names.contains(&"accept".to_string()));
        assert!(!names.contains(&"cookie".to_string()));
        assert!(!names.contains(&"origin".to_string()));
        assert!(!names.contains(&"anthropic-dangerous-direct-browser-access".to_string()));
    }

    #[test]
    fn github_token_injected_unless_caller_supplies_auth() {
        let e = env(&[("GITHUB_TOKEN", "ghp_env")]);
        let mut r = req("https://api.github.com/user");
        r.auth = Some(AuthHint { kind: AuthKind::Github, env_var: None, header_style: None });
        let p = prepare(r.clone(), None, &e).unwrap();
        assert!(p.headers.iter().any(|(k, v)| k == "Authorization" && v == "Bearer ghp_env"));

        r.headers = Some([("Authorization".to_string(), "Bearer manual".to_string())].into_iter().collect());
        let p = prepare(r, None, &e).unwrap();
        let auths: Vec<_> = p.headers.iter().filter(|(k, _)| k.eq_ignore_ascii_case("authorization")).collect();
        assert_eq!(auths.len(), 1);
        assert_eq!(auths[0].1, "Bearer manual");
    }

    #[test]
    fn blank_caller_auth_header_never_poisons_the_injected_token() {
        let e = env(&[("GITHUB_TOKEN", "ghp_env")]);
        for name in ["Authorization", "authorization", "AUTHORIZATION"] {
            let mut r = req("https://api.github.com/user");
            r.auth = Some(AuthHint { kind: AuthKind::Github, env_var: None, header_style: None });
            r.headers = Some([(name.to_string(), "  ".to_string())].into_iter().collect());
            let p = prepare(r, None, &e).unwrap();
            let auths: Vec<_> =
                p.headers.iter().filter(|(k, _)| k.eq_ignore_ascii_case("authorization")).collect();
            assert_eq!(auths.len(), 1, "{name}");
            assert_eq!(auths[0].1, "Bearer ghp_env", "{name}");
        }
    }

    fn write_req(method: &str, url: &str) -> NativeHttpRequest {
        let mut r = req(url);
        r.method = Some(method.into());
        r.auth = Some(AuthHint { kind: AuthKind::Github, env_var: None, header_style: None });
        if url == GITHUB_GRAPHQL_URL {
            r.body = Some(r#"{"query":"{ viewer { login } }"}"#.into());
        }
        r
    }

    #[test]
    fn star_writes_are_allowed_with_the_github_token_and_no_body() {
        let e = env(&[("GITHUB_TOKEN", "ghp_env")]);
        for method in ["PUT", "DELETE"] {
            let mut r = write_req(method, "https://api.github.com/user/starred/owner/repo.js");
            r.body = Some("ignored".into());
            let p = prepare(r, None, &e).unwrap();
            assert_eq!(p.method.as_str(), method);
            assert!(p.body.is_none());
            assert!(p.headers.iter().any(|(k, v)| k == "Authorization" && v == "Bearer ghp_env"));
        }
    }

    const FOLLOW_URL: &str = "https://api.github.com/user/following/antfu";

    #[test]
    fn device_oauth_uses_the_native_http_path_without_credentials() {
        let env = env(&[("GITHUB_TOKEN", "ghp_env"), ("GH_TOKEN", "gho_env")]);
        for target in GITHUB_DEVICE_OAUTH_URLS {
            let mut request = write_req("POST", target);
            request.auth = None;
            request.headers = Some(BTreeMap::from([
                ("Accept".into(), "application/json".into()),
                ("Content-Type".into(), "application/x-www-form-urlencoded".into()),
                ("Authorization".into(), "Bearer ghp_existing".into()),
                ("Cookie".into(), "private=cookie".into()),
            ]));
            request.body = Some("client_id=public".into());
            let prepared = prepare(request.clone(), None, &env).unwrap();
            assert_eq!(prepared.method, reqwest::Method::POST);
            assert_eq!(prepared.url.as_str(), target);
            assert_eq!(prepared.body.as_deref(), Some("client_id=public"));
            assert_eq!(prepared.headers, [
                ("Accept".into(), "application/json".into()),
                ("Content-Type".into(), "application/x-www-form-urlencoded".into()),
            ]);
            assert!(prepared.injected_secrets.is_empty());

            // The same executor as desktop_http_request checks and pins DNS before sending.
            let resolver: DnsResolver = std::sync::Arc::new(|host| {
                assert_eq!(host, "github.com");
                Box::pin(async { Ok(vec!["127.0.0.1".parse().unwrap()]) })
            });
            let error = tauri::async_runtime::block_on(execute(prepared, &env, &resolver)).unwrap_err();
            assert!(error.contains("resolved to a blocked"));

            request.auth = Some(AuthHint { kind: AuthKind::Github, env_var: None, header_style: None });
            assert!(prepare(request, None, &env).is_err());
            assert!(prepare(req(target), None, &env).is_err());
            let mut query = req(&format!("{target}?x=1"));
            query.method = Some("POST".into());
            assert!(prepare(query, None, &env).is_err());
        }
    }

    #[test]
    fn follow_writes_are_allowed_with_the_github_token_and_no_body() {
        let e = env(&[("GITHUB_TOKEN", "ghp_env")]);
        for method in ["PUT", "DELETE"] {
            let mut r = write_req(method, FOLLOW_URL);
            r.body = Some("ignored".into());
            r.headers = Some([("X-Method-Override".to_string(), "POST".to_string())].into_iter().collect());
            let p = prepare(r, None, &e).unwrap();
            assert_eq!(p.method.as_str(), method);
            assert_eq!(p.url.as_str(), FOLLOW_URL);
            assert!(p.body.is_none());
            assert!(p.headers.iter().any(|(k, v)| k == "Authorization" && v == "Bearer ghp_env"));
            assert!(!p.headers.iter().any(|(k, _)| k.eq_ignore_ascii_case("x-method-override")));
            assert!(never_follows_redirects(&p.method, &p.url));
        }
        for method in ["POST", "PATCH"] {
            assert!(prepare(write_req(method, FOLLOW_URL), None, &e).is_err(), "{method}");
        }
        for login in ["a", "A-1", "a".repeat(39).as_str()] {
            assert!(is_allowed_github_follow_write(&format!("{GITHUB_FOLLOW_PREFIX}{login}")), "{login}");
        }
        assert!(!is_allowed_github_follow_write(&format!("{GITHUB_FOLLOW_PREFIX}{}", "a".repeat(40))));
    }

    #[test]
    fn put_and_delete_are_refused_everywhere_else() {
        let e = env(&[("GITHUB_TOKEN", "ghp_env")]);
        for url in [
            "https://api.github.com/repos/owner/repo",
            "https://api.github.com/user/starred",
            "https://api.github.com/user/starred/owner",
            "https://api.github.com/user/starred/owner/",
            "https://api.github.com/user/starred/owner/repo/",
            "https://api.github.com/user/starred/owner/repo/extra",
            "https://api.github.com/user/starred/owner/repo?x=1",
            "https://api.github.com/user/starred/owner/repo#x",
            "https://api.github.com/user/starred/../repos",
            "https://api.github.com/user/starred/owner/..",
            "https://api.github.com/user/starred/./repo",
            "https://api.github.com/user/starred/../../repos/owner/repo",
            "https://api.github.com/user/starred/%2e%2e/repo",
            "https://api.github.com/user/starred/owner/repo\n",
            "https://api.github.com/user/following",
            "https://api.github.com/user/following/",
            "https://api.github.com/user/following/a/b",
            "https://api.github.com/user/following/antfu/",
            "https://api.github.com/user/following/.",
            "https://api.github.com/user/following/..",
            "https://api.github.com/user/following/../starred",
            "https://api.github.com/user/following/%2e%2e",
            "https://api.github.com/user/following/an.tfu",
            "https://api.github.com/user/following/an_tfu",
            "https://api.github.com/user/following/an tfu",
            "https://api.github.com/user/following/antfu ",
            " https://api.github.com/user/following/antfu",
            "https://api.github.com/user/following/antfu\n",
            "https://api.github.com/user/following/-antfu",
            "https://api.github.com/user/following/antfu-",
            "https://api.github.com/user/following/antfu?x=1",
            "https://api.github.com/user/following/antfu#x",
            "https://api.github.com/users/antfu/following/someone",
            "http://api.github.com/user/following/antfu",
            "https://api.github.com:444/user/following/antfu",
            "https://api.github.com./user/following/antfu",
            "https://api.github.com.evil.example/user/following/antfu",
            "https://x@api.github.com/user/following/antfu",
            "https://example.com/user/following/antfu",
            "http://api.github.com/user/starred/owner/repo",
            "https://api.github.com:444/user/starred/owner/repo",
            "https://api.github.com.evil.example/user/starred/owner/repo",
            "https://x@api.github.com/user/starred/owner/repo",
            "https://example.com/user/starred/owner/repo",
        ] {
            for method in ["PUT", "DELETE", "delete"] {
                let err = prepare(write_req(method, url), None, &e).expect_err(url);
                assert!(err.contains("PUT and DELETE are restricted"), "{method} {url}: {err}");
            }
        }
    }

    #[test]
    fn method_override_headers_are_stripped() {
        for (method, url) in [("POST", GIST_CREATE_URL), ("PATCH", GIST_UPDATE_URL)] {
            for name in ["X-HTTP-Method-Override", "x-http-method", "X-Method-Override"] {
                let mut r = write_req(method, url);
                r.headers = Some([(name.to_string(), "DELETE".to_string())].into_iter().collect());
                let p = prepare(r, None, &env(&[])).unwrap();
                assert!(p.headers.is_empty(), "{method} {name}");
            }
        }
    }

    const GIST_CREATE_URL: &str = "https://api.github.com/gists";
    const GIST_UPDATE_URL: &str = "https://api.github.com/gists/aa5a315d61ae9438b18d";

    #[test]
    fn gist_writes_are_allowed_with_body_and_github_token() {
        let e = env(&[("GITHUB_TOKEN", "ghp_env")]);
        for (method, url) in [("POST", GIST_CREATE_URL), ("PATCH", GIST_UPDATE_URL)] {
            let mut r = write_req(method, url);
            r.body = Some("{}".into());
            let p = prepare(r, None, &e).unwrap();
            assert_eq!(p.method.as_str(), method);
            assert_eq!(p.body.as_deref(), Some("{}"));
            assert!(p.headers.iter().any(|(k, v)| k == "Authorization" && v == "Bearer ghp_env"));
            assert!(never_follows_redirects(&p.method, &p.url));
        }
    }

    #[test]
    fn github_post_and_patch_are_refused_everywhere_else() {
        let e = env(&[("GITHUB_TOKEN", "ghp_env")]);
        let long_id = format!("https://api.github.com/gists/{}", "a".repeat(65));
        let shared = [
            "https://api.github.com/repos/owner/repo",
            "https://api.github.com/repos/owner/repo/issues",
            "https://api.github.com/user/repos",
            "https://api.github.com/user/starred/owner/repo",
            "https://api.github.com/gists/",
            "https://api.github.com/gists?x=1",
            "https://api.github.com/gists#x",
            "https://api.github.com/gists\n",
            " https://api.github.com/gists",
            "https://api.github.com/gists/abc12",
            long_id.as_str(),
            "https://api.github.com/gists/..",
            "https://api.github.com/gists/../user/repos",
            "https://api.github.com/gists/%2e%2e/user",
            "https://api.github.com/gists/abc-123",
            "https://api.github.com/gists/abc123/",
            "https://api.github.com/gists/abc123/comments",
            "https://api.github.com/gists/abc123?x=1",
            "https://api.github.com/gists/abc123#x",
            "https://api.github.com/gists/abc123\n",
            "http://api.github.com/gists/abc123",
            "https://api.github.com:444/gists/abc123",
            "https://x@api.github.com/gists/abc123",
            "https://api.github.com./gists/abc123",
            "https://api.github.com.evil.example/gists/abc123",
            "https://example.com/gists/abc123",
        ];
        for url in shared {
            for method in ["POST", "PATCH", "patch"] {
                let err = prepare(write_req(method, url), None, &e).expect_err(url);
                assert!(err.contains("restricted to https://api.github.com/gists"), "{method} {url}: {err}");
            }
        }
        // Each method only fits its own endpoint.
        assert!(prepare(write_req("POST", GIST_UPDATE_URL), None, &e).is_err());
        assert!(prepare(write_req("PATCH", GIST_CREATE_URL), None, &e).is_err());
        // Without an auth hint the GitHub host is still restricted, and PATCH stays gist-only.
        for (method, url) in [
            ("POST", "https://api.github.com/repos/owner/repo"),
            ("POST", "https://API.GITHUB.COM/user/repos"),
            ("PATCH", "https://example.com/gists/abc123"),
        ] {
            let mut r = write_req(method, url);
            r.auth = None;
            assert!(prepare(r, None, &e).is_err(), "{method} {url}");
        }
    }

    #[test]
    fn graphql_and_llm_posts_still_work() {
        let p = prepare(write_req("POST", GITHUB_GRAPHQL_URL), None, &env(&[])).unwrap();
        assert!(never_follows_redirects(&p.method, &p.url));
        let mut r = req("https://api.openai.com/v1/responses");
        r.method = Some("POST".into());
        r.body = Some("{}".into());
        let p = prepare(r, None, &env(&[])).unwrap();
        assert!(!never_follows_redirects(&p.method, &p.url));
    }

    #[test]
    fn graphql_bodies_and_headers_are_checked_before_sending() {
        let send = |body: Option<&str>, auth: bool| {
            let mut r = write_req("POST", GITHUB_GRAPHQL_URL);
            r.body = body.map(Into::into);
            if !auth {
                r.auth = None;
            }
            prepare(r, None, &token_env())
        };
        let allowed = r#"{"query":"mutation { createUserList(input: {}) { list { id } } }"}"#;
        assert_eq!(send(Some(allowed), true).unwrap().body.as_deref(), Some(allowed));
        for (body, code) in [
            (Some(r#"{"query":"mutation { createUserList: deleteRepository }"}"#), "mutation_not_allowed"),
            (Some(r#"{"query":"subscription { x }"}"#), "subscription"),
            (Some("{}"), "missing_query"),
            (None, "invalid_json"),
        ] {
            for auth in [true, false] {
                let err = send(body, auth).unwrap_err();
                assert_eq!(err, format!("GitHub GraphQL request refused: {code}."), "{body:?}");
            }
        }
        for (name, value) in [("Content-Type", "application/x-www-form-urlencoded"), ("content_encoding", "gzip")] {
            let r = with_header(write_req("POST", GITHUB_GRAPHQL_URL), name, value);
            assert!(prepare(r, None, &token_env()).unwrap_err().contains("UTF-8 JSON"), "{name}");
        }
        let r = with_header(write_req("POST", GITHUB_GRAPHQL_URL), "Content-Type", "application/json");
        assert!(prepare(r, None, &token_env()).is_ok());
    }

    #[test]
    fn no_auth_hint_means_no_env_secret() {
        let e = env(&[("GITHUB_TOKEN", "ghp_env"), ("OPENAI_API_KEY", "sk")]);
        let p = prepare(req("https://example.com/feed"), None, &e).unwrap();
        assert!(p.headers.is_empty());
    }

    #[test]
    fn rejects_ssrf_targets_before_any_io() {
        assert!(prepare(req("http://169.254.169.254/latest"), None, &env(&[])).is_err());
        assert!(prepare(req("file:///C:/Windows/win.ini"), None, &env(&[])).is_err());
        assert!(prepare(req(""), None, &env(&[])).is_err());
    }

    #[test]
    fn get_drops_body_and_timeouts_are_clamped() {
        let mut r = req("https://api.openai.com/v1/models");
        r.body = Some("x".into());
        r.timeout_ms = Some(10.0);
        let p = prepare(r, None, &env(&[])).unwrap();
        assert!(p.body.is_none());
        assert_eq!(p.timeout, Duration::from_millis(MIN_TIMEOUT_MS));
        assert_eq!(clamp_timeout(Some(1e12)), Duration::from_millis(MAX_TIMEOUT_MS));
        assert_eq!(clamp_timeout(Some(f64::NAN)), Duration::from_millis(DEFAULT_TIMEOUT_MS));
    }

    #[test]
    fn oversized_body_rejected() {
        let mut r = req("https://api.openai.com/v1/responses");
        r.method = Some("POST".into());
        r.body = Some("x".repeat(MAX_REQUEST_BODY_BYTES + 1));
        assert!(prepare(r, None, &env(&[])).is_err());
    }

    #[test]
    fn prepare_records_injected_secrets_for_redaction() {
        let e = env(&[("OPENAI_API_KEY", "sk-openai-secret-1234")]);
        let mut r = req("https://api.openai.com/v1/responses");
        r.auth = Some(AuthHint { kind: AuthKind::Llm, env_var: Some("OPENAI_API_KEY".into()), header_style: None });
        let p = prepare(r, None, &e).unwrap();
        assert!(p.injected_secrets.iter().any(|s| s == "Bearer sk-openai-secret-1234"));
        assert!(p.injected_secrets.iter().any(|s| s == "sk-openai-secret-1234"));
        assert_eq!(
            security::redact_secrets("echo sk-openai-secret-1234", &p.injected_secrets),
            format!("echo {}", security::SECRET_REDACTION_PLACEHOLDER)
        );

        // Caller-supplied auth is never treated as an injected secret.
        let mut manual = req("https://api.github.com/user");
        manual.headers = Some([("Authorization".to_string(), "Bearer manual-token-1234".to_string())].into_iter().collect());
        let p = prepare(manual, None, &env(&[])).unwrap();
        assert!(p.injected_secrets.is_empty());
    }

    #[test]
    fn limits_match_the_web_bridge() {
        assert_eq!(MAX_RESPONSE_BYTES, 8 * 1024 * 1024);
        assert_eq!(MAX_REDIRECT_HOPS, 3);
    }

    #[test]
    fn redirect_hops_are_capped_at_three() {
        let initial = url::Url::parse("https://example.com/start").unwrap();
        let mut current = initial.clone();
        // Three hops are allowed, the fourth is refused.
        for hop in 0..3 {
            let next = format!("https://example.com/hop{hop}");
            let decision =
                plan_redirect(&initial, &current, &next, false, false, hop).expect("hop allowed");
            current = decision.next_url.unwrap();
        }
        let err = plan_redirect(
            &initial,
            &current,
            "https://example.com/too-far",
            false,
            false,
            MAX_REDIRECT_HOPS,
        )
        .expect_err("fourth hop refused");
        assert!(err.contains("too many redirects"), "{err}");
    }

    #[test]
    fn authenticated_requests_may_not_downgrade_to_http() {
        let initial = url::Url::parse("https://api.openai.com/v1").unwrap();
        let err = plan_redirect(
            &initial,
            &initial,
            "http://evil.example.com/",
            true,
            false,
            0,
        )
        .expect_err("downgrade refused");
        assert!(err.contains("non-https"), "{err}");
        // The local Ollama endpoint is allowed to stay on http.
        let ollama = url::Url::parse("http://127.0.0.1:11434/api/chat").unwrap();
        assert!(plan_redirect(&ollama, &ollama, "http://127.0.0.1:11434/other", true, true, 0).is_ok());
    }

    #[test]
    fn auth_headers_are_dropped_when_the_origin_changes() {
        let mut headers = vec![
            ("Authorization".to_string(), "Bearer secret-token".to_string()),
            ("Accept".to_string(), "application/json".to_string()),
        ];
        strip_auth_headers(&mut headers);
        assert_eq!(headers.len(), 1);
        assert_eq!(headers[0].0, "Accept");
    }

    // --- Red-team suite, mirroring `apps/web/tests/bridge-security-fuzz.test.ts` ---

    const API: &str = "https://api.github.com";
    const SECRET: &str = "ghp_NATIVEPROXYSECRET0123456789";
    const ALL_METHODS: &[&str] = &["GET", "POST", "PUT", "PATCH", "DELETE"];

    fn token_env() -> EnvMap {
        env(&[("GITHUB_TOKEN", SECRET)])
    }

    /// Refused before anything is sent, with every method, and without echoing the token.
    fn assert_url_refused(url: &str) {
        for method in ALL_METHODS {
            let err = prepare(write_req(method, url), None, &token_env())
                .expect_err(&format!("{method} {url:?}"));
            assert!(!err.contains(SECRET), "{method} {url:?}: {err}");
        }
    }

    /// Refused by the spelling check itself: the parsed URL alone looks like the GitHub API.
    fn assert_url_ambiguous(url: &str) {
        assert!(
            security::validate_target(url.trim(), Some(AuthKind::Github), &token_env()).is_ok(),
            "{url:?} should only be caught by the raw spelling check"
        );
        assert_url_refused(url);
        let err = prepare(write_req("GET", url), None, &token_env()).unwrap_err();
        assert_eq!(err, AMBIGUOUS_GITHUB_URL, "{url:?}");
    }

    /// Forwarded with the injected token as the only credential.
    fn assert_forwarded(method: &str, url: &str) -> PreparedRequest {
        let p = prepare(write_req(method, url), None, &token_env())
            .unwrap_or_else(|e| panic!("{method} {url}: {e}"));
        assert_eq!(p.method.as_str(), method, "{url}");
        assert_eq!(p.url.origin().ascii_serialization(), API, "{url}");
        let auths: Vec<_> = p.headers.iter().filter(|(k, _)| security::is_auth_header(k)).collect();
        assert_eq!(auths, [&("Authorization".to_string(), format!("Bearer {SECRET}"))], "{url}");
        p
    }

    fn with_header(mut r: NativeHttpRequest, name: &str, value: &str) -> NativeHttpRequest {
        r.headers = Some(BTreeMap::from([(name.to_string(), value.to_string())]));
        r
    }

    fn assert_header_stripped(name: &str) {
        for (method, url) in [
            ("GET", "https://api.github.com/user"),
            ("POST", GITHUB_GRAPHQL_URL),
            ("POST", GIST_CREATE_URL),
            ("PATCH", GIST_UPDATE_URL),
            ("DELETE", FOLLOW_URL),
        ] {
            let p = prepare(with_header(write_req(method, url), name, "DELETE"), None, &token_env())
                .unwrap_or_else(|e| panic!("{method} {name}: {e}"));
            let expected = [("Authorization".to_string(), format!("Bearer {SECRET}"))];
            assert_eq!(p.headers, expected, "{method} {name}");
        }
    }

    fn assert_header_refused(name: &str, value: &str) {
        for r in [write_req("GET", "https://api.github.com/user"), req("https://example.com/feed")] {
            let err = prepare(with_header(r, name, value), None, &token_env())
                .expect_err(&format!("{name:?}: {value:?}"));
            // Neither the token nor the attacker's bytes are echoed.
            assert_eq!(err, INVALID_HEADER, "{name:?}: {value:?}");
        }
    }

    #[test]
    fn redteam_explicit_default_port_is_refused() {
        for path in ["", "/", "/user", "/graphql", "/gists", "/user/starred/a/b", "/user/following/antfu"] {
            assert_url_ambiguous(&format!("{API}:443{path}"));
        }
        assert_url_ambiguous("https://api.github.com:0443/user");
    }

    #[test]
    fn redteam_empty_port_is_refused() {
        assert_url_ambiguous("https://api.github.com:/user");
        assert_url_ambiguous("https://api.github.com:");
    }

    #[test]
    fn redteam_other_ports_are_refused() {
        for port in ["80", "8443", "444", "22", "0", "65535", "99999", "-1", "443x"] {
            assert_url_refused(&format!("{API}:{port}/user"));
        }
    }

    #[test]
    fn redteam_userinfo_is_refused() {
        for url in [
            "https://user@api.github.com/user",
            "https://user:pass@api.github.com/user",
            "https://:pass@api.github.com/user",
            "https://api.github.com@evil.example/user",
            "https://api.github.com:pass@evil.example/user",
            "https://api.github.com%40evil.example/user",
        ] {
            assert_url_refused(url);
        }
    }

    #[test]
    fn redteam_empty_userinfo_is_refused() {
        // The parser drops an empty userinfo, so only the raw spelling reveals it.
        assert_url_ambiguous("https://@api.github.com/user");
        assert_url_ambiguous("https://:@api.github.com/user");
    }

    #[test]
    fn redteam_backslashes_in_the_path_are_refused() {
        for path in ["\\user", "/user\\", "/users\\x", "/users/a\\..\\user", "\\users\\x", "/\\evil.example/"] {
            assert_url_ambiguous(&format!("{API}{path}"));
        }
    }

    #[test]
    fn redteam_backslashes_in_the_authority_are_refused() {
        assert_url_ambiguous("https:\\\\api.github.com\\user");
        assert_url_ambiguous("https:/\\api.github.com/user");
        assert_url_ambiguous("https://api.github.com\\@evil.example/user");
        assert_url_refused("https://evil.example\\@api.github.com/user");
    }

    #[test]
    fn redteam_crlf_in_the_url_is_refused() {
        for url in [
            "https://api.github.com/user\r\nX-Evil: 1",
            "https://api.github.com/user HTTP/1.1\r\nHost: evil.example",
            "https://api.git\nhub.com/user",
            "https://api.github.com/us\rer",
            "ht\ntps://api.github.com/user",
            "https://api.github.com/user?q=a\nb",
            "https://api.github.com/user#a\rb",
        ] {
            assert_url_ambiguous(url);
        }
    }

    #[test]
    fn redteam_tabs_in_the_url_are_refused() {
        assert_url_ambiguous("https://api.github.com/us\ter");
        assert_url_ambiguous("https://api.github.com/.\t./user");
        assert_url_ambiguous("https://api.\tgithub.com/user");
        assert_url_ambiguous("https://api.github.com/user?q=\t");
    }

    #[test]
    fn redteam_every_ascii_control_character_is_refused_anywhere() {
        for c in (0u8..0x20).chain([0x7f]).map(char::from) {
            for url in [
                format!("{API}/us{c}er"),
                format!("{API}/user{c}"),
                format!("{API}/user?q=a{c}b"),
                format!("{c}{API}/user"),
            ] {
                assert_url_refused(&url);
            }
        }
    }

    #[test]
    fn redteam_surrounding_whitespace_is_refused() {
        for url in [
            " https://api.github.com/user",
            "https://api.github.com/user ",
            "\thttps://api.github.com/user",
            "https://api.github.com/user\n",
            "https://api.github.com/user\u{a0}",
            "\u{3000}https://api.github.com/user",
        ] {
            assert_url_ambiguous(url);
        }
        assert_url_ambiguous("https://api.github.com/user\u{feff}");
    }

    #[test]
    fn redteam_raw_dot_segments_are_refused() {
        for path in ["/users/../user", "/users/./x", "/users/x/..", "/users/x/.", "/..", "/.", "/../../user", "/users/..?x=1", "/users/..#x"] {
            assert_url_ambiguous(&format!("{API}{path}"));
        }
    }

    #[test]
    fn redteam_encoded_dot_segments_are_refused() {
        for path in [
            "/users/%2e%2e/user",
            "/users/%2E%2E/user",
            "/users/%2E%2e/user",
            "/users/.%2e/user",
            "/users/%2E./user",
            "/users/%2e/x",
            "/users/x/%2e%2e",
            "/users/x/%2e%2e?per_page=1",
        ] {
            assert_url_ambiguous(&format!("{API}{path}"));
        }
    }

    #[test]
    fn redteam_encoded_slashes_are_refused() {
        for path in ["/users/a%2fb", "/users/a%2Fb", "/users/%2e%2e%2fuser", "/users/..%2Fuser", "/%2f%2fevil.example"] {
            assert_url_ambiguous(&format!("{API}{path}"));
        }
    }

    #[test]
    fn redteam_encoded_backslashes_are_refused() {
        for path in ["/users/a%5cb", "/users/a%5Cb", "/users/..%5c..%5Cuser"] {
            assert_url_ambiguous(&format!("{API}{path}"));
        }
    }

    #[test]
    fn redteam_multiply_encoded_separators_are_refused() {
        for path in [
            "/users/a%252fb",
            "/users/a%252Fb",
            "/users/a%255cb",
            "/users/%252e%252e/user",
            "/users/%252E/user",
            "/users/a%25252fb",
            "/users/a%2525252Eb",
            "/users/a%250d%250ab",
        ] {
            assert_url_ambiguous(&format!("{API}{path}"));
        }
    }

    #[test]
    fn redteam_encoded_control_characters_are_refused() {
        for path in ["/users/%00", "/users/x%0d%0aX-Evil:1", "/users/x%0D%0A", "/users/%09", "/users/%1f", "/users/%7F"] {
            assert_url_ambiguous(&format!("{API}{path}"));
        }
    }

    #[test]
    fn redteam_non_canonical_scheme_and_host_spellings_are_refused() {
        for url in [
            "HTTPS://api.github.com/user",
            "https://API.GitHub.com/user",
            "https:api.github.com/user",
            "https:/api.github.com/user",
            "https:///api.github.com/user",
            "https://api%2egithub.com/user",
            "https://api。github.com/user",
        ] {
            assert_url_ambiguous(url);
        }
    }

    #[test]
    fn redteam_lookalike_and_internal_hosts_are_refused() {
        for url in [
            "https://api.github.com.evil.example/user",
            "https://api.github.com./user",
            "https://api.github.com。evil.example/user",
            "https://evil.example#api.github.com",
            "https://evil.example?https://api.github.com/user",
            "https://evil.example/api.github.com/user",
            "http://api.github.com/user",
            "//api.github.com/user",
            "file:///etc/passwd",
            "ftp://api.github.com/user",
            "https://127.0.0.1/user",
            "https://2130706433/user",
            "https://[::ffff:169.254.169.254]/latest/meta-data",
            "http://169.254.169.254/latest/meta-data",
            "http://localhost:11434/api/tags",
        ] {
            assert_url_refused(url);
        }
    }

    #[test]
    fn redteam_random_url_mixtures_only_reach_one_spelling_of_the_api() {
        let parts = [
            "https:", "//", "/", "\\", "@", ":", "443", "api.github.com", ".evil.example", "#", "?", "..", ".",
            "%2e", "%2F", "%5c", "%25", "2f", " ", "\n", "\t", "user",
        ];
        let mut seed: u64 = 7;
        let mut next = |n: usize| {
            seed = seed * 48_271 % 2_147_483_647;
            seed as usize % n
        };
        let mut accepted = 0;
        for i in 0..20_000 {
            let mut url = if i % 2 == 0 { String::new() } else { API.to_string() };
            for _ in 0..=next(6) {
                url.push_str(parts[next(parts.len())]);
            }
            let Ok(p) = prepare(write_req("GET", &url), None, &token_env()) else { continue };
            accepted += 1;
            assert_eq!(p.url.origin().ascii_serialization(), API, "{url:?}");
            let rest = url.strip_prefix(API).unwrap_or_else(|| panic!("{url:?}"));
            assert!(rest.is_empty() || rest.starts_with(['/', '?', '#']), "{url:?}");
            assert!(!url.contains(['\n', '\t']), "{url:?}");
            let path = rest.split(['?', '#']).next().unwrap().to_lowercase();
            assert!(!["\\", "%2f", "%5c", "%252f", "%252e"].iter().any(|bad| path.contains(bad)), "{url:?}");
            // What is sent is what was written: the parser had no traversal to resolve.
            let sent = p.url.path().to_lowercase();
            assert_eq!(sent, if path.is_empty() { "/".into() } else { path.replace(' ', "%20") }, "{url:?}");
        }
        assert!(accepted > 100, "the generator must also produce valid URLs: {accepted}");
    }

    #[test]
    fn redteam_ambiguous_write_urls_are_refused_with_and_without_auth() {
        for (method, path) in [
            ("PUT", ":443/user/starred/a/b"),
            ("PUT", "/user/starred/a/b/../../../../repos/a/b"),
            ("PUT", "/user/starred/a/%2e%2e"),
            ("PUT", "/user/starred/a%2fb/c"),
            ("PUT", "//user/starred/a/b"),
            ("DELETE", "/user/starred/a/b?_method=PUT"),
            ("DELETE", "/user/following/a%252fb"),
            ("DELETE", "/user/following/a\\b"),
            ("DELETE", "/gists/aa5a315d61ae9438b18d"),
            ("PATCH", "/gists/aa5a315d61ae9438b18d/%2e%2e"),
            ("PATCH", ":443/gists/aa5a315d61ae9438b18d"),
            ("POST", ":443/graphql"),
            ("POST", ":443/gists"),
            ("POST", "/graphql/"),
            ("POST", "/graphql?x=1"),
            ("POST", "/GraphQL"),
            ("POST", "/x/../graphql"),
            ("POST", "/graphql\t"),
        ] {
            let url = format!("{API}{path}");
            let mut r = write_req(method, &url);
            assert!(prepare(r.clone(), None, &token_env()).is_err(), "{method} {url:?}");
            r.auth = None;
            assert!(prepare(r, None, &token_env()).is_err(), "{method} {url:?} without auth");
        }
    }

    #[test]
    fn redteam_method_override_headers_are_stripped_in_any_spelling() {
        for name in [
            "x-http-method-override", "X-HTTP-Method-Override", "X-HTTP-METHOD", "x-mEtHoD-oVeRrIdE",
            "x_http_method_override", "X_HTTP_Method_Override", "x_http_method", "X_METHOD_OVERRIDE",
            "x_method_override", "x-http_method-override",
        ] {
            assert_header_stripped(name);
        }
    }

    #[test]
    fn redteam_url_override_headers_are_stripped_in_any_spelling() {
        for name in [
            "x-original-url", "X-Original-URL", "x_original_url", "X_Original-URL",
            "x-rewrite-url", "X-REWRITE-URL", "x_rewrite_url", "X_Rewrite_Url",
        ] {
            assert_header_stripped(name);
        }
    }

    #[test]
    fn redteam_hop_headers_are_stripped_in_underscore_spelling() {
        for name in ["Host", "Cookie", "Connection", "Content_Length", "content-length", "Transfer_Encoding", "ACCEPT_ENCODING"] {
            assert_header_stripped(name);
        }
    }

    #[test]
    fn redteam_header_values_with_line_breaks_or_nul_are_refused() {
        for value in ["1\r\nX-HTTP-Method-Override: DELETE", "1\nHost: evil.example", "1\rx", "1\0", "\n", "1\r\n"] {
            assert_header_refused("X-A", value);
            assert_header_refused("Authorization", value);
            // A header that would be dropped anyway is still a malformed request.
            assert_header_refused("Cookie", value);
        }
    }

    #[test]
    fn redteam_header_values_with_other_control_characters_are_refused() {
        for c in (0u8..0x20).chain([0x7f]).filter(|b| *b != b'\t').map(char::from) {
            assert_header_refused("X-A", &format!("a{c}b"));
        }
    }

    #[test]
    fn redteam_malformed_header_names_are_refused() {
        for name in [
            "", " ", "X A", "X-A:", "X-HTTP-Method-Override ", " X-A", "X-A\r\nX-HTTP-Method-Override", "X-A\n",
            "X-A\0", "X-A\t", "X(A)", "X/A", "X-É", "Ｘ-A",
        ] {
            assert_header_refused(name, "1");
        }
    }

    #[test]
    fn ordinary_headers_are_still_forwarded_unchanged() {
        for (name, value) in [
            ("Accept", "application/vnd.github.star+json"),
            ("If-None-Match", "W/\"etag\""),
            ("X-GitHub-Api-Version", "2022-11-28"),
            ("X_Custom", "a\tb"),
        ] {
            let p = prepare(with_header(write_req("GET", "https://api.github.com/user"), name, value), None, &token_env())
                .unwrap_or_else(|e| panic!("{name}: {e}"));
            assert!(p.headers.contains(&(name.to_string(), value.to_string())), "{name}");
            assert!(header_map(&p.headers).is_ok(), "{name}");
        }
    }

    #[test]
    fn legitimate_github_reads_are_still_forwarded() {
        for path in [
            "",
            "/",
            "/user",
            "/rate_limit",
            "/users/antfu/starred?per_page=100&sort=created&direction=desc",
            "/repos/a/b/readme",
            "/repos/a/.github/contents/docs/..readme.md",
            "/repos/a/b.js/releases?per_page=1",
            "/repos/a/b/contents/my%20file.md",
            "/repos/a/b/contents/100%25.md",
            "/repos/a/b/contents/%E6%98%9F.md",
            "/repos/a/b/contents/a%2eb.md",
            "/repos/a/b/compare/v1...v2",
        ] {
            let url = format!("{API}{path}");
            let p = assert_forwarded("GET", &url);
            assert_eq!(p.url.as_str(), if path.is_empty() { format!("{API}/") } else { url });
        }
    }

    #[test]
    fn encoded_separators_stay_legal_in_the_query() {
        for query in [
            "/search/repositories?q=a%2Fb+stars%3A%3E10&sort=stars",
            "/users/antfu/starred?after=..%2F",
            "/search/code?q=a%5Cb%252f",
            "/search/code?q=user@example.com:443/../x",
            "?q=%2e%2e/",
        ] {
            assert_forwarded("GET", &format!("{API}{query}"));
        }
    }

    #[test]
    fn all_allowlisted_github_writes_are_still_forwarded() {
        for (method, path) in [
            ("PUT", "/user/starred/owner/repo.js"),
            ("DELETE", "/user/starred/owner/.github"),
            ("PUT", "/user/following/antfu"),
            ("DELETE", "/user/following/A-1"),
            ("POST", "/graphql"),
            ("POST", "/gists"),
            ("PATCH", "/gists/aa5a315d61ae9438b18d"),
        ] {
            let url = format!("{API}{path}");
            let p = assert_forwarded(method, &url);
            assert_eq!(p.url.as_str(), url);
            assert!(never_follows_redirects(&p.method, &p.url), "{method} {url}");
        }
    }

    #[test]
    fn the_github_spelling_rules_do_not_affect_other_targets() {
        for url in ["https://example.com:443/a%2Fb", "https://example.com/a/../b", "https://example.com:8443/feed"] {
            assert!(prepare(req(url), None, &token_env()).unwrap().headers.is_empty(), "{url}");
        }
        let mut r = req("https://api.openai.com/v1/models/a%2Fb");
        r.auth = Some(AuthHint { kind: AuthKind::Llm, env_var: Some("OPENAI_API_KEY".into()), header_style: None });
        assert!(prepare(r, None, &env(&[("OPENAI_API_KEY", "sk-openai-secret-1234")])).is_ok());
    }

    #[tokio::test]
    async fn redteam_an_authenticated_hop_to_an_ambiguous_url_is_refused_before_dns() {
        let resolver: DnsResolver = std::sync::Arc::new(|_: &str| panic!("must be refused before DNS"));
        let mut prepared = assert_forwarded("GET", "https://api.github.com/user");
        // The state `execute` is in after a same-origin redirect to this location.
        prepared.url = prepared.url.join("/repos/a%2f..%2fb").unwrap();
        let err = execute(prepared, &token_env(), &resolver).await.unwrap_err();
        assert!(err.contains(AMBIGUOUS_GITHUB_URL), "{err}");
        assert!(!err.contains(SECRET), "{err}");
    }

    // --- Request body limits ---

    const MIB: usize = 1024 * 1024;

    fn prepare_body(method: &str, url: &str, len: usize) -> Result<PreparedRequest, String> {
        let mut r = write_req(method, url);
        r.body = Some("x".repeat(len));
        prepare(r, None, &token_env())
    }

    fn assert_too_large(result: Result<PreparedRequest, String>) {
        assert_eq!(result.unwrap_err(), "Request body exceeds size limit.");
    }

    #[test]
    fn gist_create_accepts_a_3_mb_body() {
        let p = prepare_body("POST", GIST_CREATE_URL, 3 * MIB).unwrap();
        assert_eq!(p.body.unwrap().len(), 3 * MIB);
    }

    #[test]
    fn gist_update_accepts_a_3_mb_body() {
        let p = prepare_body("PATCH", GIST_UPDATE_URL, 3 * MIB).unwrap();
        assert_eq!(p.body.unwrap().len(), 3 * MIB);
    }

    #[test]
    fn gist_writes_accept_exactly_8_mb_and_refuse_one_byte_more() {
        for (method, url) in [("POST", GIST_CREATE_URL), ("PATCH", GIST_UPDATE_URL)] {
            assert!(prepare_body(method, url, 8 * MIB).is_ok(), "{method}");
            assert_too_large(prepare_body(method, url, 8 * MIB + 1));
        }
    }

    #[test]
    fn gist_limit_counts_utf8_bytes_not_characters() {
        let mut r = write_req("POST", GIST_CREATE_URL);
        r.body = Some("\u{661f}".repeat(3 * MIB)); // 3 Mi characters, 9 MiB
        assert_too_large(prepare(r, None, &token_env()));
    }

    #[test]
    fn llm_posts_refuse_a_3_mb_body() {
        let mut r = req("https://api.openai.com/v1/responses");
        r.method = Some("POST".into());
        r.body = Some("x".repeat(3 * MIB));
        assert_too_large(prepare(r, None, &env(&[])));
    }

    #[test]
    fn other_posts_accept_exactly_2_mb_and_refuse_one_byte_more() {
        for (len, ok) in [(2 * MIB, true), (2 * MIB + 1, false)] {
            let mut r = req("https://api.openai.com/v1/responses");
            r.method = Some("POST".into());
            r.body = Some("x".repeat(len));
            assert_eq!(prepare(r, None, &env(&[])).is_ok(), ok, "{len}");
        }
    }

    #[test]
    fn graphql_refuses_a_3_mb_body() {
        let mut r = write_req("POST", GITHUB_GRAPHQL_URL);
        let query = r#"{"query":"{ viewer { login } }","variables":{"x":""#;
        r.body = Some(format!("{query}{}\"}}}}", "x".repeat(3 * MIB)));
        assert_too_large(prepare(r, None, &token_env()));
    }

    #[test]
    fn gist_lookalikes_on_other_hosts_keep_the_2_mb_limit() {
        for url in [
            "https://example.com/gists",
            "https://api.github.com.evil.example/gists",
            "https://example.com/?u=https://api.github.com/gists",
        ] {
            let mut r = req(url);
            r.method = Some("POST".into());
            r.body = Some("x".repeat(3 * MIB));
            assert_too_large(prepare(r, None, &env(&[])));
        }
    }

    #[test]
    fn only_the_two_exact_gist_writes_get_the_larger_limit() {
        use reqwest::Method;
        assert_eq!(max_request_body_bytes(&Method::POST, GIST_CREATE_URL), 8 * MIB);
        assert_eq!(max_request_body_bytes(&Method::PATCH, GIST_UPDATE_URL), 8 * MIB);
        for (method, url) in [
            (Method::GET, GIST_CREATE_URL),
            (Method::PUT, GIST_UPDATE_URL),
            (Method::POST, GIST_UPDATE_URL),
            (Method::PATCH, GIST_CREATE_URL),
            (Method::POST, "https://api.github.com/gists?x=1"),
            (Method::POST, "https://api.github.com:443/gists"),
            (Method::PATCH, "https://api.github.com/gists/aa5a315d61ae9438b18d/comments"),
            (Method::POST, GITHUB_GRAPHQL_URL),
        ] {
            assert_eq!(max_request_body_bytes(&method, url), 2 * MIB, "{method} {url}");
        }
    }

    // --- Response header forwarding ---

    fn forwarded(pairs: &[(&'static str, &str)], secrets: &[String]) -> BTreeMap<String, String> {
        let mut map = HeaderMap::new();
        for (name, value) in pairs {
            map.append(*name, HeaderValue::from_str(value).unwrap());
        }
        response_headers(&map, secrets)
    }

    #[test]
    fn retry_after_60_is_forwarded_unchanged() {
        assert_eq!(forwarded(&[("retry-after", "60")], &[])["retry-after"], "60");
    }

    #[test]
    fn retry_after_is_never_clamped_or_reformatted() {
        for value in ["0", "31", "120", "3600", "86400", "1.5", "Wed, 21 Oct 2026 07:28:00 GMT"] {
            assert_eq!(forwarded(&[("retry-after", value)], &[])["retry-after"], value);
        }
    }

    #[test]
    fn rate_limit_headers_are_forwarded_unchanged() {
        let h = forwarded(
            &[
                ("x-ratelimit-limit", "5000"),
                ("x-ratelimit-remaining", "0"),
                ("x-ratelimit-reset", "1798000000"),
                ("x-ratelimit-resource", "core"),
            ],
            &[],
        );
        assert_eq!(h["x-ratelimit-limit"], "5000");
        assert_eq!(h["x-ratelimit-remaining"], "0");
        assert_eq!(h["x-ratelimit-reset"], "1798000000");
        assert_eq!(h["x-ratelimit-resource"], "core");
    }

    #[test]
    fn etags_keep_their_quotes_and_weak_prefix() {
        for etag in ["W/\"0123abcdef\"", "\"strong\"", "\"\""] {
            assert_eq!(forwarded(&[("etag", etag)], &[])["etag"], etag);
        }
    }

    #[test]
    fn cookies_are_withheld_and_injected_secrets_masked() {
        let h = forwarded(
            &[("set-cookie", "a=b"), ("x-echo", SECRET), ("retry-after", "60"), ("etag", "\"e\"")],
            &[SECRET.to_string()],
        );
        assert!(!h.contains_key("set-cookie"));
        assert_eq!(h["x-echo"], security::SECRET_REDACTION_PLACEHOLDER);
        assert_eq!((h["retry-after"].as_str(), h["etag"].as_str()), ("60", "\"e\""));
    }

    #[test]
    fn repeated_headers_are_joined_in_order() {
        assert_eq!(forwarded(&[("link", "<a>"), ("link", "<b>")], &[])["link"], "<a>, <b>");
    }

    #[test]
    fn timeouts_stay_within_two_minutes_and_match_the_web_bridge() {
        assert_eq!((MIN_TIMEOUT_MS, DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS), (1_000, 45_000, 90_000));
        for ms in [None, Some(-1.0), Some(0.0), Some(60_000.0), Some(f64::MAX), Some(f64::INFINITY)] {
            let timeout = clamp_timeout(ms);
            assert!(timeout >= Duration::from_secs(1) && timeout <= Duration::from_secs(120), "{ms:?}");
        }
        assert_eq!(clamp_timeout(Some(60_000.0)), Duration::from_secs(60));
    }

    /// Runs `execute` against a loopback server that answers every connection with `response`,
    /// and reports how many requests it received.
    async fn execute_against(response: &'static str) -> (NativeHttpResponse, usize) {
        use std::io::{Read, Write};
        use std::sync::atomic::{AtomicUsize, Ordering};

        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let count = std::sync::Arc::new(AtomicUsize::new(0));
        let seen = count.clone();
        // Ends with the test process.
        std::thread::spawn(move || {
            for mut socket in listener.incoming().flatten() {
                seen.fetch_add(1, Ordering::SeqCst);
                let _ = socket.read(&mut [0u8; 4096]);
                let _ = socket.write_all(response.as_bytes());
            }
        });
        // Only the configured Ollama origin may be a loopback address.
        let e = env(&[("OLLAMA_HOST", base.as_str())]);
        let prepared = prepare(req(&format!("{base}/x")), None, &e).unwrap();
        let resolver: DnsResolver = std::sync::Arc::new(|_: &str| panic!("no DNS for loopback"));
        let res = execute(prepared, &e, &resolver).await.unwrap();
        (res, count.load(Ordering::SeqCst))
    }

    #[tokio::test]
    async fn a_throttled_response_is_returned_at_once_with_all_its_headers() {
        let started = std::time::Instant::now();
        let (res, requests) = execute_against(
            "HTTP/1.1 429 Too Many Requests\r\nRetry-After: 60\r\nX-RateLimit-Remaining: 0\r\n\
             X-RateLimit-Reset: 1798000000\r\nETag: W/\"abc\"\r\nContent-Length: 4\r\n\
             Connection: close\r\n\r\nslow",
        )
        .await;
        assert_eq!((res.status, res.text.as_str()), (429, "slow"));
        assert_eq!(res.headers["retry-after"], "60");
        assert_eq!(res.headers["x-ratelimit-remaining"], "0");
        assert_eq!(res.headers["x-ratelimit-reset"], "1798000000");
        assert_eq!(res.headers["etag"], "W/\"abc\"");
        assert_eq!(requests, 1, "the native layer never retries");
        assert!(started.elapsed() < Duration::from_secs(30), "the native layer never waits");
    }

    #[tokio::test]
    async fn a_not_modified_response_keeps_its_etag() {
        let (res, _) = execute_against(
            "HTTP/1.1 304 Not Modified\r\nETag: \"v2\"\r\nX-RateLimit-Remaining: 42\r\n\
             Connection: close\r\n\r\n",
        )
        .await;
        assert_eq!((res.status, res.text.as_str()), (304, ""));
        assert_eq!(res.headers["etag"], "\"v2\"");
        assert_eq!(res.headers["x-ratelimit-remaining"], "42");
    }

    // --- Hostile input and connection pinning ---

    #[test]
    fn too_many_headers_are_refused_instead_of_overflowing_the_header_map() {
        let with_headers = |count: usize| {
            let mut r = req("https://example.com/");
            r.headers = Some((0..count).map(|i| (format!("x-h{i}"), "v".to_string())).collect());
            prepare(r, None, &env(&[]))
        };
        assert_eq!(with_headers(MAX_REQUEST_HEADERS).unwrap().headers.len(), MAX_REQUEST_HEADERS);
        assert_eq!(with_headers(MAX_REQUEST_HEADERS + 1).unwrap_err(), "Too many request headers.");
        assert_eq!(with_headers(40_000).unwrap_err(), "Too many request headers.");
    }

    #[test]
    fn the_header_map_reports_overflow_as_an_error() {
        let headers: Vec<_> = (0..40_000).map(|i| (format!("x-h{i}"), "v".to_string())).collect();
        assert_eq!(header_map(&headers).unwrap_err(), "Too many request headers.");
    }

    #[test]
    fn hostile_timeouts_are_clamped() {
        for ms in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY, -1.0, 0.0, f64::MAX, f64::MIN_POSITIVE] {
            let timeout = clamp_timeout(Some(ms)).as_millis() as u64;
            assert!((MIN_TIMEOUT_MS..=MAX_TIMEOUT_MS).contains(&timeout), "{ms} gave {timeout}");
        }
    }

    #[tokio::test]
    async fn a_hop_connects_to_the_validated_address_without_a_second_lookup() {
        use std::io::{Read, Write};

        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        // `.invalid` never resolves, so only the pinned address can answer.
        let target = format!("http://Rebind.invalid:{}/", listener.local_addr().unwrap().port());
        let target = url::Url::parse(&target).unwrap();
        std::thread::spawn(move || {
            if let Ok((mut socket, _)) = listener.accept() {
                let _ = socket.read(&mut [0u8; 4096]);
                let _ = socket.write_all(b"HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n");
            }
        });
        let client = |addresses: &[IpAddr]| hop_client(&target, addresses).unwrap().no_proxy().build().unwrap();
        assert!(client(&[]).get(target.clone()).send().await.is_err());
        let res = client(&[IpAddr::from([127, 0, 0, 1])]).get(target.clone()).send().await.unwrap();
        assert_eq!(res.status().as_u16(), 204);
    }
}
