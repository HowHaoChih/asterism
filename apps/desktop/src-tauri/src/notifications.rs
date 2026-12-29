//! Native new-signal notifications (`desktop_notify_signals`).
//!
//! Signal text comes from remote repositories, so it is sanitized here. The webview gets
//! this one command only; no notification plugin permission is granted to it.

#[cfg(not(target_os = "macos"))]
use {tauri::AppHandle, tauri_plugin_notification::NotificationExt};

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
#[cfg(not(any(target_os = "android", target_os = "macos")))]
#[tauri::command]
pub async fn desktop_notify_signals(app: AppHandle, title: String, body: String) -> Result<bool, String> {
    let (title, body) = sanitize_notification_payload(&title, &body)?;
    show(&app, title, body)?;
    Ok(true)
}

#[cfg(any(target_os = "macos", test))]
#[derive(Debug, PartialEq, Eq, serde::Serialize)]
#[serde(tag = "status", rename_all = "kebab-case")]
pub enum MacNotificationStatus {
    /// UserNotifications accepted the request. Focus and system preferences control presentation.
    Scheduled,
    PermissionNotDetermined,
    PermissionDenied,
    PermissionUnavailable,
    PermissionGranted,
    OutcomeUnknown,
}

#[cfg(any(target_os = "macos", test))]
fn mac_notification_status(result: std::ffi::c_int) -> MacNotificationStatus {
    match result {
        0 => MacNotificationStatus::Scheduled,
        1 => MacNotificationStatus::PermissionNotDetermined,
        2 => MacNotificationStatus::PermissionDenied,
        3 => MacNotificationStatus::PermissionUnavailable,
        4 => MacNotificationStatus::PermissionGranted,
        _ => MacNotificationStatus::OutcomeUnknown,
    }
}

/// What the menu entry tells the user after a click.
#[cfg(any(target_os = "macos", test))]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum MacPermissionNotice {
    Allowed,
    Denied,
    /// The system prompt of an earlier click still waits for an answer.
    PromptPending,
    Unavailable,
}

/// The click was overtaken by a newer one, which gives the answer.
#[cfg(target_os = "macos")]
const MAC_CLICK_SUPERSEDED: std::ffi::c_int = 7;

/// `None` when the user just answered the system prompt, which needs no second dialog.
#[cfg(any(target_os = "macos", test))]
fn mac_permission_notice(result: std::ffi::c_int) -> Option<MacPermissionNotice> {
    match result {
        2 => Some(MacPermissionNotice::Denied),
        4 => Some(MacPermissionNotice::Allowed),
        5 => None,
        6 => Some(MacPermissionNotice::PromptPending),
        _ => Some(MacPermissionNotice::Unavailable),
    }
}

#[cfg(target_os = "macos")]
mod macos {
    use super::{mac_notification_status, MacNotificationStatus};
    use std::ffi::{c_char, c_int, c_void, CString};
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::Duration;
    use tokio::sync::oneshot;

    /// The order of the answers, counted from 1, and the status.
    pub(super) type Answer = (u64, c_int);
    static ANSWERS: AtomicU64 = AtomicU64::new(0);

    extern "C" {
        pub(super) fn asterism_macos_init_notifications();
        fn asterism_macos_request_notification_permission(
            context: *mut c_void,
            completion: extern "C" fn(*mut c_void, c_int),
        );
        fn asterism_macos_recheck_notification_permission(
            context: *mut c_void,
            completion: extern "C" fn(*mut c_void, c_int),
        );
        fn asterism_macos_schedule_notification(
            title: *const c_char,
            body: *const c_char,
            context: *mut c_void,
            completion: extern "C" fn(*mut c_void, c_int),
        );
    }

    pub(super) extern "C" fn complete(context: *mut c_void, status: c_int) {
        // SAFETY: the bridge calls this exactly once with the boxed sender passed to it.
        let sender = unsafe { Box::from_raw(context.cast::<oneshot::Sender<Answer>>()) };
        let _ = sender.send((ANSWERS.fetch_add(1, Ordering::SeqCst) + 1, status));
    }

    pub(super) async fn check_or_schedule(payload: Option<(CString, CString)>) -> MacNotificationStatus {
        let (title, body) = payload.as_ref().map_or((std::ptr::null(), std::ptr::null()), |(title, body)| {
            (title.as_ptr(), body.as_ptr())
        });
        let (sender, done) = oneshot::channel::<Answer>();
        // SAFETY: the bridge copies both strings synchronously and returns ownership of the
        // context through complete, regardless of whether the receiver is still waiting.
        unsafe {
            asterism_macos_schedule_notification(
                title,
                body,
                Box::into_raw(Box::new(sender)).cast(),
                complete,
            );
        }
        match tokio::time::timeout(Duration::from_secs(10), done).await {
            Ok(Ok((_, status))) => mac_notification_status(status),
            _ => MacNotificationStatus::OutcomeUnknown,
        }
    }

    /// Answers a menu click, or rechecks after a dialog without asking for permission. Returns the
    /// place of the answer in the order in which the main queue gave them, and the result.
    pub(super) async fn menu_permission(recheck: bool) -> (u64, c_int) {
        let start = if recheck {
            asterism_macos_recheck_notification_permission
        } else {
            asterism_macos_request_notification_permission
        };
        let (sender, done) = oneshot::channel::<Answer>();
        // SAFETY: the bridge passes ownership of the sender back through complete.
        unsafe { start(Box::into_raw(Box::new(sender)).cast(), complete) }
        // The user can leave the system prompt open. Wait for an answer before refreshing.
        done.await.unwrap_or((0, -1))
    }
}

#[cfg(target_os = "macos")]
pub(crate) fn init_macos() {
    // SAFETY: Tauri calls desktop setup on the main thread. This only registers a delegate.
    unsafe { macos::asterism_macos_init_notifications() }
}

#[cfg(target_os = "macos")]
pub(crate) fn request_macos_permission<R: tauri::Runtime>(app: tauri::AppHandle<R>) {
    answer_permission_menu(app, false);
}

/// Reads the permission again, without asking for it, after a dialog closed.
#[cfg(target_os = "macos")]
pub(crate) fn recheck_macos_permission<R: tauri::Runtime>(app: tauri::AppHandle<R>) {
    answer_permission_menu(app, true);
}

#[cfg(target_os = "macos")]
fn answer_permission_menu<R: tauri::Runtime>(app: tauri::AppHandle<R>, recheck: bool) {
    use tauri::Emitter;
    tauri::async_runtime::spawn(async move {
        let (order, result) = macos::menu_permission(recheck).await;
        if result == MAC_CLICK_SUPERSEDED {
            return;
        }
        let _ = app.emit("asterism:notification-permission-changed", ());
        crate::tray::show_permission_notice(&app, recheck, order, mac_permission_notice(result));
    });
}

#[cfg(target_os = "macos")]
#[tauri::command]
pub async fn desktop_notify_signals(
    title: String,
    body: String,
    check_permission: Option<bool>,
) -> Result<MacNotificationStatus, String> {
    if check_permission == Some(true) {
        return Ok(macos::check_or_schedule(None).await);
    }
    let (title, body) = sanitize_notification_payload(&title, &body)?;
    let (Ok(title), Ok(body)) = (std::ffi::CString::new(title), std::ffi::CString::new(body)) else {
        return Err("Invalid notification payload.".into());
    };
    Ok(macos::check_or_schedule(Some((title, body))).await)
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

#[cfg(not(target_os = "macos"))]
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

    #[cfg(target_os = "macos")]
    #[test]
    fn mac_bridge_reports_each_permission_path_to_the_menu() {
        use std::process::Command;

        let dir = tempfile::tempdir().unwrap();
        let binary = dir.path().join("macos_notification_bridge");
        let source = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/macos_notification_bridge.m");
        let compiled = Command::new("xcrun")
            .args(["--sdk", "macosx", "clang", "-fobjc-arc", "-fobjc-exceptions", "-fblocks"])
            .args(["-framework", "Foundation", "-framework", "UserNotifications", source, "-o"])
            .arg(&binary)
            .output()
            .unwrap();
        assert!(compiled.status.success(), "{}", String::from_utf8_lossy(&compiled.stderr));
        let run = Command::new(&binary).output().unwrap();
        assert!(run.status.success(), "{}", String::from_utf8_lossy(&run.stderr));
    }

    #[test]
    fn mac_results_distinguish_scheduling_from_each_permission_outcome() {
        for (result, status) in [
            (0, "scheduled"),
            (1, "permission-not-determined"),
            (2, "permission-denied"),
            (3, "permission-unavailable"),
            (4, "permission-granted"),
            (-1, "outcome-unknown"),
        ] {
            assert_eq!(
                serde_json::to_value(mac_notification_status(result)).unwrap(),
                serde_json::json!({ "status": status })
            );
        }
    }

    #[test]
    fn every_menu_click_gets_a_notice_unless_the_prompt_was_just_answered() {
        for (result, notice) in [
            (2, Some(MacPermissionNotice::Denied)),
            (3, Some(MacPermissionNotice::Unavailable)),
            (4, Some(MacPermissionNotice::Allowed)),
            (5, None),
            (6, Some(MacPermissionNotice::PromptPending)),
            (-1, Some(MacPermissionNotice::Unavailable)),
        ] {
            assert_eq!(mac_permission_notice(result), notice, "{result}");
        }
    }

    /// The main queue gives the answers in one order, and the waiting tasks deliver them in
    /// another. Uses the real completion callback, which numbers the answers.
    #[cfg(target_os = "macos")]
    #[test]
    fn answers_delivered_out_of_order_do_not_bring_back_an_older_permission() {
        use tokio::sync::oneshot;
        use MacPermissionNotice::{Allowed, Denied};

        let click = || {
            let (sender, done) = oneshot::channel::<macos::Answer>();
            (Box::into_raw(Box::new(sender)).cast::<std::ffi::c_void>(), done)
        };
        let deliver = |done: oneshot::Receiver<macos::Answer>| {
            let (order, result) = tauri::async_runtime::block_on(done).unwrap();
            (order, mac_permission_notice(result))
        };
        let mut slot = crate::tray::NoticeSlot::new();

        // Refused, then allowed while that dialog is open.
        let (first, first_done) = click();
        macos::complete(first, 2);
        let (order, answer) = deliver(first_done);
        assert!(slot.offer(order, answer));
        let (second, second_done) = click();
        macos::complete(second, 4);
        let (order, answer) = deliver(second_done);
        assert!(!slot.offer(order, answer));
        // Another click reads "allowed", but its task is held up. The dialog closes, and the
        // check after it reads "refused" again and is delivered first.
        let (late, late_done) = click();
        macos::complete(late, 4);
        assert!(slot.close());
        let (check, check_done) = click();
        macos::complete(check, 2);
        let (order, answer) = deliver(check_done);
        assert_eq!(answer, Some(Denied));
        assert!(!slot.offer_recheck(order, answer), "the user has just read this");
        let (order, answer) = deliver(late_done);
        assert_eq!(answer, Some(Allowed));
        assert!(!slot.offer(order, answer), "an older answer came back");
        // The next click is answered, also when it repeats the closed dialog.
        let (next, next_done) = click();
        macos::complete(next, 2);
        let (order, answer) = deliver(next_done);
        assert!(slot.offer(order, answer));
        assert!(!slot.close());
    }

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
