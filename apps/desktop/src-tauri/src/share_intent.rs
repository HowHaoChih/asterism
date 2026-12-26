//! Normalization and delivery of operating-system share payloads.
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

const MAX_SHARE_LENGTH: usize = 16_000;
const EVENT: &str = "asterism://share-intent";

#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
pub struct SharePayload {
    pub title: Option<String>,
    pub text: Option<String>,
    pub url: Option<String>,
}

fn sanitize(value: Option<String>) -> Option<String> {
    let input = value?;
    let cleaned: String = input
        .chars()
        .take(MAX_SHARE_LENGTH)
        .filter(|c| !c.is_control() || *c == '\n' || *c == '\t' || *c == '\r')
        .collect();
    let mut result = String::new();
    for part in cleaned.split_inclusive(char::is_whitespace) {
        let lower = part.to_ascii_lowercase();
        if !["javascript:", "data:", "file:", "vbscript:"]
            .iter()
            .any(|scheme| lower.contains(scheme))
        {
            result.push_str(part);
        }
    }
    let result = result.trim().to_owned();
    if result.is_empty() {
        None
    } else {
        Some(result)
    }
}

impl SharePayload {
    pub fn sanitized(self) -> Self {
        Self {
            title: sanitize(self.title),
            text: sanitize(self.text),
            url: sanitize(self.url),
        }
    }
}

pub fn emit_share_intent(app: &AppHandle, payload: SharePayload) -> tauri::Result<()> {
    app.emit(EVENT, payload.sanitized())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cleans_payload() {
        let payload = SharePayload {
            title: None,
            text: Some("hello\0 javascript:alert(1) https://github.com/a/b".into()),
            url: Some("file:///tmp/x".into()),
        }
        .sanitized();
        assert_eq!(
            payload.text.as_deref(),
            Some("hello https://github.com/a/b")
        );
        assert_eq!(payload.url, None);
    }
    #[test]
    fn limits_length() {
        assert_eq!(
            sanitize(Some("x".repeat(MAX_SHARE_LENGTH + 1))).map(|s| s.len()),
            Some(MAX_SHARE_LENGTH)
        );
    }
}
