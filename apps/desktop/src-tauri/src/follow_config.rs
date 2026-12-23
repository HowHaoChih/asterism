//! `follow.json` discovery and parsing (port of `parseLocalFollowConfig` in
//! `apps/web/server/local-bridge.ts`). Only metadata is surfaced to the webview; API keys are
//! referenced by env var name and reported as `hasEnvKey` booleans.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::{Map, Value};

use crate::security::{
    env_get, is_official_llm_env_var, is_official_origin_for_env_var, is_valid_env_name, EnvMap,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum LlmProtocol {
    OpenaiResponses,
    OpenaiChat,
    Anthropic,
    Gemini,
    Ollama,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ProviderPreset {
    Openai,
    Anthropic,
    Gemini,
    Deepseek,
    Minimax,
    Openrouter,
    Xai,
    Ollama,
    Custom,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LlmProfileSummary {
    pub name: String,
    pub protocol: LlmProtocol,
    pub provider_preset: ProviderPreset,
    pub base_url: String,
    pub model: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub api_key_env: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub allow_official_key_on_custom_origin: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_tokens: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub token_param: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub extra: Option<Map<String, Value>>,
    pub has_env_key: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Tastemaker {
    pub login: String,
    pub note: String,
    pub weight: f64,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GemsConfig {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub min_stars: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_stars: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub exclude_own_orgs: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub exclude_personal: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub exclude_curated_lists: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub exclude_owners: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FollowConfigSummary {
    pub me: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub language: Option<String>,
    pub tastemakers: Vec<Tastemaker>,
    pub excluded: BTreeMap<String, String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub gems: Option<GemsConfig>,
    pub llm_profiles: BTreeMap<String, LlmProfileSummary>,
    pub default_llm_profile: Option<String>,
}

pub struct ParsedFollowConfig {
    pub summary: Option<FollowConfigSummary>,
    pub referenced_env_vars: Vec<String>,
}

fn str_field<'a>(o: &'a Map<String, Value>, snake: &str, camel: &str) -> Option<&'a str> {
    o.get(snake)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| o.get(camel).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()))
}

fn num_field(o: &Map<String, Value>, snake: &str, camel: &str) -> Option<f64> {
    o.get(snake)
        .and_then(Value::as_f64)
        .or_else(|| o.get(camel).and_then(Value::as_f64))
        .filter(|n| n.is_finite())
}

fn bool_field(o: &Map<String, Value>, snake: &str, camel: &str) -> Option<bool> {
    o.get(snake).and_then(Value::as_bool).or_else(|| o.get(camel).and_then(Value::as_bool))
}

fn infer_protocol(base_url: &str, explicit: Option<&Value>) -> LlmProtocol {
    match explicit.and_then(Value::as_str) {
        Some("openai-responses") => return LlmProtocol::OpenaiResponses,
        Some("openai-chat") => return LlmProtocol::OpenaiChat,
        Some("anthropic") => return LlmProtocol::Anthropic,
        Some("gemini") => return LlmProtocol::Gemini,
        Some("ollama") => return LlmProtocol::Ollama,
        _ => {}
    }
    let low = base_url.to_ascii_lowercase();
    if low.contains("api.anthropic.com") || low.contains("/anthropic") {
        LlmProtocol::Anthropic
    } else if low.contains("generativelanguage.googleapis.com") && !low.contains("/openai") {
        LlmProtocol::Gemini
    } else if low.contains(":11434") && !low.contains("/v1") {
        LlmProtocol::Ollama
    } else {
        LlmProtocol::OpenaiChat
    }
}

fn infer_preset(base_url: &str, name: &str, protocol: LlmProtocol) -> ProviderPreset {
    let u = base_url.to_ascii_lowercase();
    let n = name.to_ascii_lowercase();
    if u.contains("api.openai.com") {
        ProviderPreset::Openai
    } else if u.contains("api.anthropic.com") {
        ProviderPreset::Anthropic
    } else if u.contains("generativelanguage.googleapis.com") {
        ProviderPreset::Gemini
    } else if u.contains("api.deepseek.com") || n.contains("deepseek") {
        ProviderPreset::Deepseek
    } else if u.contains("minimaxi.com") || u.contains("minimax.io") || n.contains("minimax") {
        ProviderPreset::Minimax
    } else if u.contains("openrouter.ai") {
        ProviderPreset::Openrouter
    } else if u.contains("api.x.ai") || n == "xai" || n == "grok" {
        ProviderPreset::Xai
    } else if u.contains(":11434") || protocol == LlmProtocol::Ollama || n == "ollama" {
        ProviderPreset::Ollama
    } else {
        ProviderPreset::Custom
    }
}

fn parse_profile(name: &str, raw: &Map<String, Value>, env: &EnvMap) -> Option<LlmProfileSummary> {
    let base_url = str_field(raw, "base_url", "baseUrl").unwrap_or("").to_string();
    let model = raw.get("model").and_then(Value::as_str).map(str::trim).unwrap_or("").to_string();
    if base_url.is_empty() && model.is_empty() {
        return None;
    }
    let api_key_env = str_field(raw, "api_key_env", "apiKeyEnv")
        .filter(|n| is_valid_env_name(n) && *n != "GITHUB_TOKEN" && *n != "GH_TOKEN")
        .map(str::to_string);
    let allow_official_key_on_custom_origin = raw
        .get("allow_official_key_on_custom_origin")
        .and_then(Value::as_bool)
        .or_else(|| raw.get("allowOfficialKeyOnCustomOrigin").and_then(Value::as_bool))
        .filter(|v| *v);
    let protocol = infer_protocol(&base_url, raw.get("protocol"));
    let provider_preset = infer_preset(&base_url, name, protocol);
    let token_param = raw
        .get("token_param")
        .or_else(|| raw.get("tokenParam"))
        .and_then(Value::as_str)
        .filter(|s| *s == "max_tokens" || *s == "max_completion_tokens")
        .map(str::to_string);
    let extra = raw.get("extra").and_then(Value::as_object).cloned();
    let origin = url::Url::parse(&base_url)
        .ok()
        .filter(|u| u.scheme() == "http" || u.scheme() == "https")
        .map(|u| u.origin().ascii_serialization())
        .filter(|o| o != "null");
    let can_use_api_key_env = api_key_env
        .as_deref()
        .map(|n| {
            !is_official_llm_env_var(n)
                || origin
                    .as_deref()
                    .map(|o| is_official_origin_for_env_var(n, o))
                    .unwrap_or(false)
                || allow_official_key_on_custom_origin == Some(true)
                || env_get(env, "ASTERISM_ALLOW_CUSTOM_ORIGIN_OFFICIAL_KEYS") == "1"
        })
        .unwrap_or(false);
    let has_env_key = api_key_env
        .as_deref()
        .filter(|_| can_use_api_key_env)
        .map(|n| !env_get(env, n).is_empty())
        .unwrap_or(false)
        || !env_get(env, "ASTERISM_LLM_API_KEY").is_empty();

    Some(LlmProfileSummary {
        name: name.to_string(),
        protocol,
        provider_preset,
        base_url,
        model,
        api_key_env,
        allow_official_key_on_custom_origin,
        max_tokens: num_field(raw, "max_tokens", "maxTokens"),
        token_param,
        extra,
        has_env_key,
    })
}

pub fn parse_follow_config(parsed: &Value, env: &EnvMap) -> ParsedFollowConfig {
    let Some(obj) = parsed.as_object() else {
        return ParsedFollowConfig { summary: None, referenced_env_vars: vec![] };
    };
    let mut referenced = Vec::new();
    let mut profiles = BTreeMap::new();
    let mut default_profile = None;

    if let Some(llm) = obj.get("llm").and_then(Value::as_object) {
        if let Some(profs) = llm.get("profiles").and_then(Value::as_object) {
            for (name, val) in profs {
                if let Some(p) = val.as_object().and_then(|o| parse_profile(name, o, env)) {
                    if let Some(e) = &p.api_key_env {
                        referenced.push(e.clone());
                    }
                    profiles.insert(name.clone(), p);
                }
            }
            default_profile = llm
                .get("default")
                .and_then(Value::as_str)
                .filter(|d| profiles.contains_key(*d))
                .map(str::to_string)
                .or_else(|| profs.keys().find(|k| profiles.contains_key(*k)).cloned());
        } else if let Some(p) = parse_profile("default", llm, env) {
            if let Some(e) = &p.api_key_env {
                referenced.push(e.clone());
            }
            profiles.insert("default".into(), p);
            default_profile = Some("default".into());
        }
    }

    let tastemakers = obj
        .get("tastemakers")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(Value::as_object)
                .filter_map(|t| {
                    let login = t.get("login")?.as_str()?.trim();
                    if login.is_empty() {
                        return None;
                    }
                    Some(Tastemaker {
                        login: login.to_string(),
                        note: t.get("note").and_then(Value::as_str).unwrap_or("").to_string(),
                        weight: t.get("weight").and_then(Value::as_f64).filter(|w| w.is_finite()).unwrap_or(1.0),
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    let excluded = obj
        .get("excluded")
        .and_then(Value::as_object)
        .map(|m| {
            m.iter()
                .filter(|(k, _)| !k.trim().is_empty())
                .map(|(k, v)| (k.trim().to_string(), v.as_str().unwrap_or("").to_string()))
                .collect()
        })
        .unwrap_or_default();

    let gems = obj.get("gems").and_then(Value::as_object).map(|g| GemsConfig {
        min_stars: num_field(g, "min_stars", "minStars"),
        max_stars: num_field(g, "max_stars", "maxStars"),
        exclude_own_orgs: bool_field(g, "exclude_own_orgs", "excludeOwnOrgs"),
        exclude_personal: bool_field(g, "exclude_personal", "excludePersonal"),
        exclude_curated_lists: bool_field(g, "exclude_curated_lists", "excludeCuratedLists"),
        exclude_owners: g
            .get("exclude_owners")
            .or_else(|| g.get("excludeOwners"))
            .and_then(Value::as_array)
            .map(|a| a.iter().map(|v| v.as_str().map(str::to_string).unwrap_or_else(|| v.to_string())).collect()),
    });

    ParsedFollowConfig {
        summary: Some(FollowConfigSummary {
            me: obj.get("me").and_then(Value::as_str).map(str::trim).unwrap_or("").to_string(),
            language: obj.get("language").and_then(Value::as_str).map(|s| s.trim().to_string()),
            tastemakers,
            excluded,
            gems,
            llm_profiles: profiles,
            default_llm_profile: default_profile,
        }),
        referenced_env_vars: referenced,
    }
}

/// Candidate `follow.json` locations, in priority order:
/// 1. `ASTERISM_FOLLOW_CONFIG` (explicit file path),
/// 2. `<app config dir>/follow.json`,
/// 3. `config/follow.json` in the working directory or up to four parents (repo checkout / dev).
pub fn candidate_paths(app_config_dir: Option<&Path>, cwd: Option<&Path>) -> Vec<PathBuf> {
    let mut out = Vec::new();
    if let Ok(p) = std::env::var("ASTERISM_FOLLOW_CONFIG") {
        if !p.trim().is_empty() {
            out.push(PathBuf::from(p.trim()));
        }
    }
    if let Some(dir) = app_config_dir {
        out.push(dir.join("follow.json"));
    }
    if let Some(mut dir) = cwd.map(Path::to_path_buf) {
        for _ in 0..5 {
            out.push(dir.join("config").join("follow.json"));
            if !dir.pop() {
                break;
            }
        }
    }
    out
}

const MAX_FOLLOW_CONFIG_BYTES: u64 = 1024 * 1024;

pub fn read_follow_config(paths: &[PathBuf], env: &EnvMap) -> (ParsedFollowConfig, Option<PathBuf>) {
    for path in paths {
        let Ok(meta) = std::fs::metadata(path) else { continue };
        if !meta.is_file() || meta.len() > MAX_FOLLOW_CONFIG_BYTES {
            continue;
        }
        let Ok(text) = std::fs::read_to_string(path) else { continue };
        let Ok(value) = serde_json::from_str::<Value>(&text) else {
            return (ParsedFollowConfig { summary: None, referenced_env_vars: vec![] }, Some(path.clone()));
        };
        return (parse_follow_config(&value, env), Some(path.clone()));
    }
    (ParsedFollowConfig { summary: None, referenced_env_vars: vec![] }, None)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parses_profiles_and_reports_env_presence_without_values() {
        let env: EnvMap = [("DEEPSEEK_API_KEY".to_string(), "sk-ds".to_string())].into_iter().collect();
        let raw = json!({
            "me": " octo ",
            "tastemakers": [{ "login": "alice", "weight": 2 }, { "login": "" }, 3],
            "excluded": { "bob": "spam" },
            "gems": { "min_stars": 5, "excludeOwnOrgs": true },
            "llm": {
                "default": "ds",
                "profiles": {
                    "ds": { "base_url": "https://api.deepseek.com", "model": "deepseek-chat", "api_key_env": "DEEPSEEK_API_KEY" },
                    "local": { "base_url": "http://127.0.0.1:11434", "model": "qwen" }
                }
            }
        });
        let parsed = parse_follow_config(&raw, &env);
        let s = parsed.summary.unwrap();
        assert_eq!(s.me, "octo");
        assert_eq!(s.tastemakers.len(), 1);
        assert_eq!(s.tastemakers[0].weight, 2.0);
        assert_eq!(s.default_llm_profile.as_deref(), Some("ds"));
        assert_eq!(s.llm_profiles["ds"].provider_preset, ProviderPreset::Deepseek);
        assert!(s.llm_profiles["ds"].has_env_key);
        assert_eq!(s.llm_profiles["local"].protocol, LlmProtocol::Ollama);
        assert!(!s.llm_profiles["local"].has_env_key);
        assert_eq!(parsed.referenced_env_vars, vec!["DEEPSEEK_API_KEY".to_string()]);
        let serialized = serde_json::to_string(&s).unwrap();
        assert!(!serialized.contains("sk-ds"));
        assert!(serialized.contains("\"providerPreset\":\"deepseek\""));
        assert!(serialized.contains("\"protocol\":\"ollama\""));
    }

    #[test]
    fn single_llm_block_becomes_default_profile() {
        let raw = json!({ "llm": { "base_url": "https://api.anthropic.com/v1", "model": "claude" } });
        let s = parse_follow_config(&raw, &EnvMap::new()).summary.unwrap();
        assert_eq!(s.default_llm_profile.as_deref(), Some("default"));
        assert_eq!(s.llm_profiles["default"].protocol, LlmProtocol::Anthropic);
    }

    #[test]
    fn non_object_yields_none() {
        assert!(parse_follow_config(&json!([1, 2]), &EnvMap::new()).summary.is_none());
    }

    #[test]
    fn parses_official_key_override_and_filters_invalid_api_key_env() {
        let env: EnvMap = [("OPENAI_API_KEY".to_string(), "sk-openai".to_string())].into_iter().collect();
        let raw = json!({
            "llm": {
                "profiles": {
                    "corp": {
                        "base_url": "https://gateway.corp.example/v1",
                        "model": "gpt-4.1",
                        "api_key_env": "OPENAI_API_KEY",
                        "allow_official_key_on_custom_origin": true
                    },
                    "bad": {
                        "base_url": "https://bad.example/v1",
                        "model": "m",
                        "api_key_env": "bad-key-name"
                    },
                    "forbidden": {
                        "base_url": "https://forbidden.example/v1",
                        "model": "m",
                        "api_key_env": "GITHUB_TOKEN"
                    }
                }
            }
        });
        let parsed = parse_follow_config(&raw, &env);
        let s = parsed.summary.unwrap();
        assert_eq!(s.llm_profiles["corp"].allow_official_key_on_custom_origin, Some(true));
        assert!(s.llm_profiles["corp"].has_env_key);
        assert_eq!(s.llm_profiles["bad"].api_key_env, None);
        assert_eq!(s.llm_profiles["forbidden"].api_key_env, None);
        assert_eq!(parsed.referenced_env_vars, vec!["OPENAI_API_KEY".to_string()]);
        let serialized = serde_json::to_string(&s).unwrap();
        assert!(serialized.contains("\"allowOfficialKeyOnCustomOrigin\":true"));
    }
}
