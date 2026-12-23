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

/// Shows a native notification. `true` means it was handed to the OS; the OS may still
/// suppress it (Do Not Disturb, notifications turned off for the app).
#[tauri::command]
pub async fn desktop_notify_signals(app: AppHandle, title: String, body: String) -> Result<bool, String> {
    let (title, body) = sanitize_notification_payload(&title, &body)?;
    let mut notification = app.notification().builder().title(title);
    if !body.is_empty() {
        notification = notification.body(body);
    }
    notification
        .show()
        .map_err(|e| {
            // The error can quote the notification, so only the fact is recorded.
            crate::diagnostics::record_error(
                "notifications",
                "notification_failed",
                "The system refused a notification.",
            );
            format!("show notification failed: {e}")
        })?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_ordinary_text() {
        assert_eq!(
            sanitize_notification_payload("3 new signals", "alice starred 星群/asterism"),
            Ok(("3 new signals".to_string(), "alice starred 星群/asterism".to_string()))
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
