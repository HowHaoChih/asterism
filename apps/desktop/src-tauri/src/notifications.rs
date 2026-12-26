//! Native new-signal notifications (`desktop_notify_signals`).
//!
//! Signal text comes from remote repositories, so it is sanitized here. The webview gets
//! this one command only; no notification plugin permission is granted to it.

use tauri::AppHandle;
use tauri_plugin_notification::NotificationExt;

const MAX_TITLE_CHARS: usize = 80;
const MAX_BODY_CHARS: usize = 240;

/// Drops control and bidirectional-override characters, turns line breaks and tabs into
/// spaces, trims, and truncates to `max` characters (the last one being `…`).
pub(crate) fn clean(text: &str, max: usize) -> String {
    let filtered: String = text
        .chars()
        .filter_map(|c| match c {
            '\n' | '\r' | '\t' | '\u{2028}' | '\u{2029}' => Some(' '),
            '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}' => None,
            c if c.is_control() => None,
            c => Some(c),
        })
        .collect();
    let trimmed = filtered.trim();
    if trimmed.chars().count() <= max {
        return trimmed.to_string();
    }
    let mut cut: String = trimmed.chars().take(max - 1).collect();
    cut.push('…');
    cut
}

/// Returns the cleaned `(title, body)`, or an error when the title ends up blank.
pub fn sanitize_notification_payload(title: &str, body: &str) -> Result<(String, String), String> {
    let title = clean(title, MAX_TITLE_CHARS);
    if title.is_empty() {
        return Err("Notification title must not be blank.".to_string());
    }
    Ok((title, clean(body, MAX_BODY_CHARS)))
}

/// Shows a native notification. The OS may still suppress delivery.
#[cfg(not(target_os = "android"))]
#[tauri::command]
pub async fn desktop_notify_signals(app: AppHandle, title: String, body: String) -> Result<bool, String> {
    let (title, body) = sanitize_notification_payload(&title, &body)?;
    show(&app, title, body)?;
    Ok(true)
}

#[cfg(any(target_os = "android", test))]
mod android_permission {
    use tauri::plugin::PermissionState;

    #[derive(Debug, PartialEq, Eq, serde::Serialize)]
    #[serde(tag = "status", rename_all = "kebab-case")]
    pub enum Status {
        Sent,
        PermissionDenied,
        PermissionUnavailable,
    }

    pub(super) fn check<E>(
        requested: &mut bool,
        current: impl FnOnce() -> Result<PermissionState, E>,
        request: impl FnOnce() -> Result<PermissionState, E>,
    ) -> Result<(), Status> {
        if current().map_err(|_| Status::PermissionUnavailable)? == PermissionState::Granted {
            return Ok(());
        }
        // The plugin's Android check reports effective OS availability, so both a fresh
        // install and a previous refusal can report Denied. Avoid retrying every signal.
        if !*requested {
            *requested = true;
            if request().map_err(|_| Status::PermissionUnavailable)? == PermissionState::Granted {
                return Ok(());
            }
        }
        Err(Status::PermissionDenied)
    }
}

#[cfg(target_os = "android")]
#[tauri::command]
pub async fn desktop_notify_signals(
    app: AppHandle,
    title: String,
    body: String,
) -> Result<android_permission::Status, String> {
    use android_permission::{check, Status};

    static REQUESTED: tokio::sync::Mutex<bool> = tokio::sync::Mutex::const_new(false);
    let (title, body) = sanitize_notification_payload(&title, &body)?;
    let mut requested = REQUESTED.lock().await;
    // The plugin waits synchronously for Android's permission callback.
    tauri::async_runtime::spawn_blocking(move || {
        let notification = app.notification();
        let permission = check(
            &mut requested,
            || notification.permission_state(),
            || notification.request_permission(),
        );
        drop(requested);
        if let Err(status) = permission {
            return Ok(status);
        }
        show(&app, title, body)?;
        Ok(Status::Sent)
    })
    .await
    .unwrap_or(Ok(Status::PermissionUnavailable))
}

fn show(app: &AppHandle, title: String, body: String) -> Result<(), String> {
    let mut notification = app.notification().builder().title(title);
    if !body.is_empty() {
        notification = notification.body(body);
    }
    notification.show().map_err(|e| {
        // The error can quote the notification, so only the fact is recorded.
        crate::diagnostics::record_error(
            "notifications",
            "notification_failed",
            "The system refused a notification.",
        );
        format!("show notification failed: {e}")
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn android_requests_once_and_rechecks_current_permission_before_every_send() {
        use android_permission::{check, Status};
        use tauri::plugin::PermissionState::{Denied, Granted};

        let mut requested = false;
        let denied = || Ok::<_, ()>(Denied);
        let granted = || Ok::<_, ()>(Granted);
        let no_request = || panic!("unexpected notification permission request");
        assert_eq!(check(&mut requested, granted, no_request), Ok(()));
        assert_eq!(
            check(&mut requested, denied, denied),
            Err(Status::PermissionDenied)
        );
        assert_eq!(
            check(&mut requested, denied, no_request),
            Err(Status::PermissionDenied)
        );
        assert_eq!(check(&mut requested, granted, no_request), Ok(()));
        assert_eq!(check(&mut false, denied, granted), Ok(()));
        assert_eq!(
            check(&mut false, || Err::<_, ()>(()), no_request),
            Err(Status::PermissionUnavailable)
        );
        assert_eq!(
            check(&mut false, denied, || Err(())),
            Err(Status::PermissionUnavailable)
        );
        assert_eq!(
            serde_json::to_value(Status::PermissionDenied).unwrap(),
            serde_json::json!({ "status": "permission-denied" })
        );
        assert_eq!(
            serde_json::to_value(Status::Sent).unwrap(),
            serde_json::json!({ "status": "sent" })
        );
    }

    #[test]
    fn keeps_ordinary_text() {
        assert_eq!(
            sanitize_notification_payload("3 new signals", "alice starred 星群/asterism"),
            Ok((
                "3 new signals".to_string(),
                "alice starred 星群/asterism".to_string()
            ))
        );
        assert_eq!(
            sanitize_notification_payload("  padded  ", ""),
            Ok(("padded".to_string(), String::new()))
        );
    }

    #[test]
    fn truncates_by_characters_at_the_limits() {
        let exact_title = "星".repeat(MAX_TITLE_CHARS);
        let exact_body = "b".repeat(MAX_BODY_CHARS);
        assert_eq!(
            sanitize_notification_payload(&exact_title, &exact_body),
            Ok((exact_title.clone(), exact_body.clone()))
        );

        let (title, body) =
            sanitize_notification_payload(&format!("{exact_title}星"), &format!("{exact_body}b")).unwrap();
        assert_eq!(title.chars().count(), MAX_TITLE_CHARS);
        assert_eq!(body.chars().count(), MAX_BODY_CHARS);
        assert!(title.ends_with('…') && body.ends_with('…'));
    }

    #[test]
    fn strips_control_characters() {
        assert_eq!(
            sanitize_notification_payload("a\u{0}b\u{1b}c\u{7f}\u{9f}\u{202e}d", "line one\nline\ttwo\u{7}"),
            Ok(("abcd".to_string(), "line one line two".to_string()))
        );
    }

    #[test]
    fn rejects_blank_titles() {
        for blank in ["", "   ", "\n\t\r", "\u{0}\u{1b}", "\u{3000}", "\u{202e}"] {
            assert!(sanitize_notification_payload(blank, "body").is_err(), "{blank:?}");
        }
    }
}
