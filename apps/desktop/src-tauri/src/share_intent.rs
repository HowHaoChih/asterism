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

#[cfg(any(target_os = "android", test))]
#[derive(Default)]
struct PendingShare(Option<SharePayload>);

#[cfg(any(target_os = "android", test))]
impl PendingShare {
    fn store(&mut self, payload: SharePayload) -> bool {
        let payload = payload.sanitized();
        if payload == SharePayload::default() {
            return false;
        }
        // Quick Capture has one draft. Keep the last valid share until it can open.
        self.0 = Some(payload);
        true
    }

    fn take(&mut self) -> Option<SharePayload> {
        self.0.take()
    }
}

#[cfg(target_os = "android")]
pub(crate) mod android {
    use super::*;
    use jni::{
        objects::{JObject, JString},
        JNIEnv,
    };
    use std::sync::{Mutex, OnceLock};

    static APP: OnceLock<AppHandle> = OnceLock::new();
    static PENDING: Mutex<PendingShare> = Mutex::new(PendingShare(None));

    pub(crate) fn init(app: &AppHandle) {
        let _ = APP.set(app.clone());
    }

    #[tauri::command]
    pub(crate) fn take_pending_share_intent() -> Option<SharePayload> {
        PENDING.lock().ok()?.take()
    }

    fn read_string(env: &mut JNIEnv<'_>, value: &JString<'_>) -> Option<String> {
        if value.is_null() {
            return None;
        }
        env.get_string(value).ok().map(Into::into)
    }

    #[no_mangle]
    extern "system" fn Java_dev_asterism_app_MainActivity_receiveShare(
        mut env: JNIEnv<'_>,
        _activity: JObject<'_>,
        subject: JString<'_>,
        text: JString<'_>,
    ) {
        let payload = SharePayload {
            title: read_string(&mut env, &subject),
            text: read_string(&mut env, &text),
            url: None,
        };
        let stored = PENDING
            .lock()
            .is_ok_and(|mut pending| pending.store(payload));
        if stored {
            if let Some(app) = APP.get() {
                // A null event asks the main webview to take the payload. A cold launch
                // can miss this event and still take it after subscribing.
                let _ = app.emit_to("main", EVENT, ());
            }
        }
    }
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

    #[test]
    fn pending_share_keeps_only_the_latest_valid_payload_and_takes_it_once() {
        let mut pending = PendingShare::default();
        assert_eq!(pending.take(), None);
        assert!(pending.store(SharePayload {
            text: Some("older share".into()),
            ..Default::default()
        }));
        assert!(pending.store(SharePayload {
            title: Some("Repository".into()),
            text: Some("https://github.com/a/b\0 javascript:evil".into()),
            ..Default::default()
        }));
        assert!(!pending.store(SharePayload {
            text: Some("file:///private".into()),
            ..Default::default()
        }));
        assert_eq!(
            pending.take(),
            Some(SharePayload {
                title: Some("Repository".into()),
                text: Some("https://github.com/a/b".into()),
                url: None,
            })
        );
        assert_eq!(pending.take(), None);
    }
}
