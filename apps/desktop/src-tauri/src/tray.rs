//! Native system tray: unread tooltip, quick navigation menu, and
//! close-to-tray behaviour.
//!
//! The tray also owns the "close the window" decision. Closing the main window with the
//! title bar X button hides it instead of quitting, so the app keeps running in the
//! system tray (like Linear, Raycast, or Discord). Only the tray menu's
//! "Quit Asterism" entry, or an OS-level quit, really ends the process.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use serde::Serialize;
use tauri::menu::{Menu, MenuBuilder, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, Runtime, WebviewWindow, WindowEvent};

use crate::notifications::clean;
#[cfg(any(target_os = "macos", test))]
use crate::notifications::MacPermissionNotice;
use crate::window_state::WindowStateKeeper;

#[cfg(any(target_os = "macos", test))]
#[path = "tray_template.rs"]
mod tray_template;

const TRAY_ID: &str = "main-tray";
const MAIN_WINDOW: &str = "main";
/// Tooltip until the webview reports a count.
const STARTUP_TOOLTIP: &str = "Asterism";
const MAX_STATUS_CHARS: usize = 120;
/// Windows keeps 128 UTF-16 units including the terminating NUL. The tray crate cuts longer
/// text without terminating it, so the whole tooltip has to fit. 120 leaves a small margin.
const MAX_TOOLTIP_UTF16: usize = 120;
/// Event sent to the webview when a menu entry needs the UI to do something.
pub const TRAY_ACTION_EVENT: &str = "asterism:tray-action";
/// Event sent to the webview to open Quick Capture (tray menu or global shortcut).
pub const QUICK_CAPTURE_EVENT: &str = "asterism://open-quick-capture";

pub const MENU_SHOW_ID: &str = "show";
pub const MENU_QUICK_CAPTURE_ID: &str = "quick_capture";
pub const MENU_EXPLORE_ID: &str = "nav_explore";
pub const MENU_LIBRARY_ID: &str = "nav_library";
pub const MENU_PEOPLE_ID: &str = "nav_people";
pub const MENU_SYNC_ID: &str = "sync_now";
pub const MENU_QUIT_ID: &str = "quit";
#[cfg(any(target_os = "macos", test))]
const MENU_NOTIFICATIONS_ID: &str = "notifications_permission";

/// The menu as `(id, label)` entries, with a separator between groups.
const MENU_GROUPS: &[&[(&str, &str)]] = &[
    &[(MENU_SHOW_ID, "Show Asterism"), (MENU_QUICK_CAPTURE_ID, "Quick Capture")],
    &[
        (MENU_EXPLORE_ID, "Explore Signals"),
        (MENU_LIBRARY_ID, "My Library"),
        (MENU_PEOPLE_ID, "People & Constellation"),
    ],
    &[(MENU_SYNC_ID, "Sync Stars Now")],
    &[(MENU_QUIT_ID, "Quit Asterism")],
];

/// Whether the tray icon was created successfully. Close-to-tray is only offered
/// when it is, otherwise the user would have no way to bring the window back.
static TRAY_AVAILABLE: AtomicBool = AtomicBool::new(false);

struct TrayDisplay {
    unread: Option<u32>,
    #[cfg(target_os = "macos")]
    menu_locale: &'static str,
    #[cfg(target_os = "macos")]
    tooltip_locale: &'static str,
}

// Serialize updates to the tooltip and menu. Never lock this on the main thread,
// since the native updates wait for that thread.
static TRAY_DISPLAY: Mutex<TrayDisplay> = Mutex::new(TrayDisplay {
    unread: None,
    #[cfg(target_os = "macos")]
    menu_locale: "en",
    #[cfg(target_os = "macos")]
    tooltip_locale: "en",
});

#[cfg(any(target_os = "macos", test))]
fn mac_menu_locale(locale: Option<&str>) -> &'static str {
    match locale {
        Some("zh-TW") => "zh-TW",
        Some("zh-CN") => "zh-CN",
        Some("ja") => "ja",
        Some("ko") => "ko",
        _ => "en",
    }
}

#[cfg(any(target_os = "macos", test))]
fn mac_menu_label(locale: &str, id: &str, fallback: &'static str) -> &'static str {
    match (locale, id) {
        ("zh-TW", MENU_SHOW_ID) => "顯示 Asterism",
        ("zh-TW", MENU_QUICK_CAPTURE_ID) => "快速捕捉",
        ("zh-TW", MENU_EXPLORE_ID) => "探索訊號",
        ("zh-TW", MENU_LIBRARY_ID) => "我的清單",
        ("zh-TW", MENU_PEOPLE_ID) => "人物與星圖",
        ("zh-TW", MENU_SYNC_ID) => "立即同步星標",
        ("zh-TW", MENU_NOTIFICATIONS_ID) => "允許通知…",
        ("zh-TW", MENU_QUIT_ID) => "結束 Asterism",
        ("zh-CN", MENU_SHOW_ID) => "显示 Asterism",
        ("zh-CN", MENU_QUICK_CAPTURE_ID) => "快速捕捉",
        ("zh-CN", MENU_EXPLORE_ID) => "探索信号",
        ("zh-CN", MENU_LIBRARY_ID) => "我的列表",
        ("zh-CN", MENU_PEOPLE_ID) => "人物与星图",
        ("zh-CN", MENU_SYNC_ID) => "立即同步星标",
        ("zh-CN", MENU_NOTIFICATIONS_ID) => "允许通知…",
        ("zh-CN", MENU_QUIT_ID) => "退出 Asterism",
        ("ja", MENU_SHOW_ID) => "Asterism を表示",
        ("ja", MENU_QUICK_CAPTURE_ID) => "クイックキャプチャ",
        ("ja", MENU_EXPLORE_ID) => "シグナルを探索",
        ("ja", MENU_LIBRARY_ID) => "マイライブラリ",
        ("ja", MENU_PEOPLE_ID) => "人物と星図",
        ("ja", MENU_SYNC_ID) => "スターを今すぐ同期",
        ("ja", MENU_NOTIFICATIONS_ID) => "通知を許可…",
        ("ja", MENU_QUIT_ID) => "Asterism を終了",
        ("ko", MENU_SHOW_ID) => "Asterism 보기",
        ("ko", MENU_QUICK_CAPTURE_ID) => "빠른 캡처",
        ("ko", MENU_EXPLORE_ID) => "신호 탐색",
        ("ko", MENU_LIBRARY_ID) => "내 라이브러리",
        ("ko", MENU_PEOPLE_ID) => "사람 및 별자리",
        ("ko", MENU_SYNC_ID) => "지금 스타 동기화",
        ("ko", MENU_NOTIFICATIONS_ID) => "알림 허용…",
        ("ko", MENU_QUIT_ID) => "Asterism 종료",
        (_, MENU_NOTIFICATIONS_ID) => "Allow Notifications…",
        _ => fallback,
    }
}

/// The `(title, message, button)` of the answer to a click on the notifications entry.
#[cfg(any(target_os = "macos", test))]
fn mac_permission_copy(
    locale: &str,
    notice: MacPermissionNotice,
) -> (&'static str, &'static str, &'static str) {
    use MacPermissionNotice::{Allowed, Denied, PromptPending, Unavailable};
    let (title, message) = match (locale, notice) {
        ("zh-TW", Allowed) => ("通知已允許", "可在「系統設定 → 通知 → Asterism」調整顯示方式。"),
        ("zh-TW", Denied) => (
            "通知已關閉",
            "請在「系統設定 → 通知 → Asterism」開啟通知，再選一次「允許通知」確認。",
        ),
        ("zh-TW", PromptPending) => (
            "macOS 正在等你決定",
            "請在螢幕右上角或通知中心回應 Asterism 的通知要求。",
        ),
        ("zh-TW", Unavailable) => (
            "無法確認通知權限",
            "請重新開啟 Asterism 後再選「允許通知」，或查看「系統設定 → 通知」。",
        ),
        ("zh-CN", Allowed) => ("通知已允许", "可在「系统设置 → 通知 → Asterism」中调整显示方式。"),
        ("zh-CN", Denied) => (
            "通知已关闭",
            "请在「系统设置 → 通知 → Asterism」中开启通知，再选一次「允许通知」确认。",
        ),
        ("zh-CN", PromptPending) => (
            "macOS 正在等你决定",
            "请在屏幕右上角或通知中心回应 Asterism 的通知请求。",
        ),
        ("zh-CN", Unavailable) => (
            "无法确认通知权限",
            "请重新打开 Asterism 后再选「允许通知」，或查看「系统设置 → 通知」。",
        ),
        ("ja", Allowed) => (
            "通知は許可されています",
            "表示方法は「システム設定 → 通知 → Asterism」で変更できます。",
        ),
        ("ja", Denied) => (
            "通知はオフです",
            "「システム設定 → 通知 → Asterism」で通知を許可し、もう一度「通知を許可」を選んで確認してください。",
        ),
        ("ja", PromptPending) => (
            "macOS が回答を待っています",
            "画面右上または通知センターで、Asterism の通知の確認に回答してください。",
        ),
        ("ja", Unavailable) => (
            "通知の許可を確認できません",
            "Asterism を開き直してもう一度「通知を許可」を選ぶか、「システム設定 → 通知」を確認してください。",
        ),
        ("ko", Allowed) => (
            "알림이 허용되어 있습니다",
            "표시 방식은 ‘시스템 설정 → 알림 → Asterism’에서 바꿀 수 있습니다.",
        ),
        ("ko", Denied) => (
            "알림이 꺼져 있습니다",
            "‘시스템 설정 → 알림 → Asterism’에서 알림을 허용한 뒤 ‘알림 허용’을 다시 선택해 확인하세요.",
        ),
        ("ko", PromptPending) => (
            "macOS가 응답을 기다리고 있습니다",
            "화면 오른쪽 위나 알림 센터에서 Asterism 알림 요청에 응답하세요.",
        ),
        ("ko", Unavailable) => (
            "알림 권한을 확인할 수 없습니다",
            "Asterism을 다시 연 뒤 ‘알림 허용’을 선택하거나 ‘시스템 설정 → 알림’을 확인하세요.",
        ),
        (_, Allowed) => (
            "Notifications are allowed",
            "Change how they appear in System Settings → Notifications → Asterism.",
        ),
        (_, Denied) => (
            "Notifications are off",
            "Turn them on in System Settings → Notifications → Asterism, then choose Allow Notifications again to check.",
        ),
        (_, PromptPending) => (
            "macOS is waiting for your answer",
            "Respond to the Asterism request at the top right of the screen or in Notification Center.",
        ),
        (_, Unavailable) => (
            "Could not check notification permission",
            "Reopen Asterism and choose Allow Notifications again, or check System Settings → Notifications.",
        ),
    };
    let button = match locale {
        "zh-TW" | "zh-CN" => "好",
        "ko" => "확인",
        _ => "OK",
    };
    (title, message, button)
}

/// Keeps at most one permission dialog on screen.
#[cfg(any(target_os = "macos", test))]
pub(crate) struct NoticeSlot {
    shown: Option<MacPermissionNotice>,
    /// The latest answer that differs from the open dialog.
    waiting: Option<MacPermissionNotice>,
    /// The order of the latest answer. The tasks that deliver answers can overtake each other.
    latest: u64,
    /// What the last dialog said that the user closed.
    closed: Option<MacPermissionNotice>,
}

#[cfg(any(target_os = "macos", test))]
impl NoticeSlot {
    pub(crate) const fn new() -> Self {
        Self { shown: None, waiting: None, latest: 0, closed: None }
    }

    /// Takes the answer to a click, `None` when it needs no dialog. True when it can be shown now.
    /// An answer that is older than the latest one is dropped.
    pub(crate) fn offer(&mut self, order: u64, answer: Option<MacPermissionNotice>) -> bool {
        if order <= self.latest {
            return false;
        }
        self.latest = order;
        if self.shown.is_some() {
            self.waiting = answer.filter(|notice| self.shown != Some(*notice));
            return false;
        }
        self.shown = answer;
        answer.is_some()
    }

    /// Takes the answer of the check after a closed dialog. It needs no dialog when it only
    /// repeats what the user has just read.
    pub(crate) fn offer_recheck(&mut self, order: u64, answer: Option<MacPermissionNotice>) -> bool {
        let repeats = self.shown.is_none() && answer.is_some() && answer == self.closed;
        // A repeated answer still counts as the latest one, so that no older one follows it.
        self.offer(order, answer.filter(|_| !repeats))
    }

    /// Frees the slot. True when another answer waited. It may be out of date by now, so the
    /// permission has to be checked again.
    pub(crate) fn close(&mut self) -> bool {
        self.closed = self.shown.take();
        self.waiting.take().is_some()
    }
}

/// Answers a click on the notifications entry with a system dialog. It has no parent window, so
/// the main window stays as it is, also while hidden. While a dialog is open, a different answer
/// waits for it to close and is then checked again. Must not run on the main thread.
#[cfg(target_os = "macos")]
pub(crate) fn show_permission_notice<R: Runtime>(
    app: &AppHandle<R>,
    recheck: bool,
    order: u64,
    answer: Option<MacPermissionNotice>,
) {
    use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};

    static SLOT: Mutex<NoticeSlot> = Mutex::new(NoticeSlot::new());
    let slot = || SLOT.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let show = if recheck {
        slot().offer_recheck(order, answer)
    } else {
        slot().offer(order, answer)
    };
    let Some(notice) = answer.filter(|_| show) else { return };
    let locale = TRAY_DISPLAY.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).menu_locale;
    let (title, message, button) = mac_permission_copy(locale, notice);
    let handle = app.clone();
    app.dialog()
        .message(message)
        .title(title)
        .buttons(MessageDialogButtons::OkCustom(button.to_string()))
        .show(move |_| {
            let check_again = slot().close();
            if check_again {
                crate::notifications::recheck_macos_permission(handle);
            }
        });
}

/// A view the tray can open. Serialized as the view id the web app uses.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum TrayView {
    Explore,
    Library,
    People,
}

/// The decision behind the tray menu entries.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TrayAction {
    /// Bring the main window back to the foreground.
    Show,
    /// Show the main window and open Quick Capture.
    QuickCapture,
    /// Show the main window and open a view.
    Navigate(TrayView),
    /// Show the main window and start a star sync.
    Sync,
    /// Really quit the app.
    Quit,
}

/// Payload of [`TRAY_ACTION_EVENT`]: `{"kind":"navigate","view":"explore"}` or
/// `{"kind":"sync"}`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum TrayActionPayload {
    Navigate { view: TrayView },
    Sync,
}

/// Thread-safe state that separates "the user closed the window" from "the user asked
/// to quit". Set once, when the quit path starts, and never cleared.
#[derive(Debug, Default)]
pub struct AppQuittingState {
    quitting: AtomicBool,
}

impl AppQuittingState {
    pub fn new() -> Self {
        Self { quitting: AtomicBool::new(false) }
    }

    /// True once a real quit has been requested.
    pub fn is_quitting(&self) -> bool {
        self.quitting.load(Ordering::SeqCst)
    }

    /// Marks the app as quitting, so window closes are no longer absorbed by the tray.
    pub fn begin_quit(&self) {
        self.quitting.store(true, Ordering::SeqCst);
    }
}

/// Whether closing the main window should hide it to the tray instead of quitting.
///
/// The window is only absorbed when a tray icon exists (otherwise the app would
/// become unreachable) and when no real quit is in progress.
pub fn should_hide_to_tray(tray_available: bool, is_quitting: bool) -> bool {
    tray_available && !is_quitting
}

/// Maps a tray menu id to the action it triggers. Unknown ids map to `None`.
pub fn resolve_tray_action(menu_id: &str) -> Option<TrayAction> {
    match menu_id {
        MENU_SHOW_ID => Some(TrayAction::Show),
        MENU_QUICK_CAPTURE_ID => Some(TrayAction::QuickCapture),
        MENU_EXPLORE_ID => Some(TrayAction::Navigate(TrayView::Explore)),
        MENU_LIBRARY_ID => Some(TrayAction::Navigate(TrayView::Library)),
        MENU_PEOPLE_ID => Some(TrayAction::Navigate(TrayView::People)),
        MENU_SYNC_ID => Some(TrayAction::Sync),
        MENU_QUIT_ID => Some(TrayAction::Quit),
        _ => None,
    }
}

/// The event payload for an action, or `None` when Rust handles the action alone or emits a
/// dedicated event (such as [`QUICK_CAPTURE_EVENT`]).
pub fn tray_action_payload(action: TrayAction) -> Option<TrayActionPayload> {
    match action {
        TrayAction::Navigate(view) => Some(TrayActionPayload::Navigate { view }),
        TrayAction::Sync => Some(TrayActionPayload::Sync),
        TrayAction::Show | TrayAction::QuickCapture | TrayAction::Quit => None,
    }
}

/// Cuts `text` to `max` UTF-16 units, ending in `…` when something was dropped. Cuts between
/// characters only, and leaves no dangling space or emoji joiner before the `…`.
fn fit_utf16(text: String, max: usize) -> String {
    if text.encode_utf16().count() <= max {
        return text;
    }
    let mut used = 1; // the ellipsis
    let mut cut: String = text
        .chars()
        .take_while(|c| {
            used += c.len_utf16();
            used <= max
        })
        .collect();
    cut.truncate(cut.trim_end_matches([' ', '\u{200D}']).len());
    cut.push('…');
    cut
}

/// Builds the tray tooltip from the unread count and an optional status line:
/// `Asterism · 12 unread signals`, `Asterism · 12 unread signals — <status>`,
/// `Asterism — <status>`, or `Asterism — All caught up`.
///
/// The status can carry remote text, so control and bidi-override characters are removed and
/// it is capped at 120 characters. The result always fits the Windows tooltip buffer.
pub fn format_tray_tooltip(unread: u32, status: Option<&str>) -> String {
    format_localized_tooltip(unread, status, "en")
}

fn format_localized_tooltip(unread: u32, status: Option<&str>, locale: &str) -> String {
    let status = clean(status.unwrap_or_default(), MAX_STATUS_CHARS);
    let (caught_up, count) = match locale {
        "zh-TW" => ("訊號已讀完", format!("{unread} 則未讀訊號")),
        "zh-CN" => ("信号已读完", format!("{unread} 条未读信号")),
        "ja" => ("すべて既読", format!("未読シグナル {unread} 件")),
        "ko" => ("모두 읽음", format!("읽지 않은 신호 {unread}건")),
        _ if unread == 1 => ("All caught up", "1 unread signal".to_string()),
        _ => ("All caught up", format!("{unread} unread signals")),
    };
    let tooltip = match (unread, status.is_empty()) {
        (0, true) => format!("Asterism — {caught_up}"),
        (0, false) => format!("Asterism — {status}"),
        (_, true) => format!("Asterism · {count}"),
        (_, false) => format!("Asterism · {count} — {status}"),
    };
    fit_utf16(tooltip, MAX_TOOLTIP_UTF16)
}

/// The window calls needed to bring it back, so the sequence can be tested without a window.
trait Restorable {
    type Error: std::fmt::Display;
    fn unminimize(&self) -> Result<(), Self::Error>;
    fn show(&self) -> Result<(), Self::Error>;
    fn focus(&self) -> Result<(), Self::Error>;
}

impl<R: Runtime> Restorable for WebviewWindow<R> {
    type Error = tauri::Error;
    fn unminimize(&self) -> tauri::Result<()> {
        WebviewWindow::unminimize(self)
    }
    fn show(&self) -> tauri::Result<()> {
        WebviewWindow::show(self)
    }
    fn focus(&self) -> tauri::Result<()> {
        self.set_focus()
    }
}

/// Restores, shows, and focuses a window. Every step runs even when an earlier one failed: a
/// window that cannot be unminimized must still be shown. Returns the failures.
fn restore_window<W: Restorable>(window: &W) -> Vec<String> {
    [
        ("restore", window.unminimize()),
        ("show", window.show()),
        ("focus", window.focus()),
    ]
    .into_iter()
    .filter_map(|(step, result)| result.err().map(|e| format!("could not {step} the main window: {e}")))
    .collect()
}

/// Shows, restores, and focuses the main window.
pub fn show_main_window<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
        for failure in restore_window(&window) {
            crate::log_warning("window", "window_show_failed", format_args!("{failure}"));
        }
    }
}

/// Platforms with a left-click menu restore the window through the Show menu item.
fn opens_main_window(event: &TrayIconEvent, menu_on_left_click: bool) -> bool {
    !menu_on_left_click
        && matches!(
            event,
            TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. }
                | TrayIconEvent::DoubleClick { button: MouseButton::Left, .. }
        )
}

/// Writes the current window geometry out before the window is hidden or the app exits.
pub(crate) fn save_window_state<R: Runtime>(app: &AppHandle<R>) {
    if let Some(keeper) = app.try_state::<WindowStateKeeper>() {
        keeper.flush();
    }
}

/// Shows, restores, and focuses the main window, then emits [`QUICK_CAPTURE_EVENT`].
pub fn open_quick_capture<R: Runtime>(app: &AppHandle<R>) {
    show_main_window(app);
    if let Err(e) = app.emit(QUICK_CAPTURE_EVENT, ()) {
        crate::log_warning(
            "tray",
            "quick_capture_event_failed",
            format_args!("could not send the quick capture event: {e}"),
        );
    }
}

/// Handles a tray menu selection.
fn run_tray_action<R: Runtime>(app: &AppHandle<R>, action: TrayAction) {
    match action {
        TrayAction::QuickCapture => {
            open_quick_capture(app);
        }
        TrayAction::Show | TrayAction::Navigate(_) | TrayAction::Sync => {
            show_main_window(app);
            if let Some(payload) = tray_action_payload(action) {
                if let Err(e) = app.emit(TRAY_ACTION_EVENT, payload) {
                    crate::log_warning(
                        "tray",
                        "tray_action_failed",
                        format_args!("could not send the tray action: {e}"),
                    );
                }
            }
        }
        TrayAction::Quit => {
            // Mark the quit first: a window close that arrives during the quit must
            // not be absorbed by the tray.
            if let Some(state) = app.try_state::<AppQuittingState>() {
                state.begin_quit();
            }
            save_window_state(app);
            // "exit" emits "RunEvent::Exit", which flushes the window geometry again.
            app.exit(0);
        }
    }
}

/// Window event hook.
///
/// "CloseRequested" is intercepted: the window is hidden and the close is prevented,
/// so the app stays alive in the system tray. Every other event is ignored here.
pub fn on_window_event<R: Runtime>(window: &tauri::Window<R>, event: &WindowEvent) {
    if window.label() != MAIN_WINDOW {
        return;
    }
    let WindowEvent::CloseRequested { api, .. } = event else {
        return;
    };
    let app = window.app_handle();
    let quitting = app
        .try_state::<AppQuittingState>()
        .map(|state| state.is_quitting())
        .unwrap_or(false);
    if !should_hide_to_tray(TRAY_AVAILABLE.load(Ordering::SeqCst), quitting) {
        // No tray (or a real quit): let the window close normally.
        return;
    }
    save_window_state(app);
    api.prevent_close();
    if let Err(e) = window.hide() {
        crate::log_warning(
            "window",
            "window_hide_failed",
            format_args!("could not hide the main window: {e}"),
        );
    }
}

/// Updates the tooltip from the window badge count. A tooltip that already shows this count
/// is left alone, so the badge never wipes the status set by `desktop_set_tray_summary`.
/// A no-op when the tray could not be created.
pub fn set_unread<R: Runtime>(app: &AppHandle<R>, unread: u32) {
    let Some(tray) = app.tray_by_id(TRAY_ID) else { return };
    let mut shown = TRAY_DISPLAY.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if shown.unread == Some(unread) {
        return;
    }
    #[cfg(target_os = "macos")]
    let tooltip = format_localized_tooltip(unread, None, shown.tooltip_locale);
    #[cfg(not(target_os = "macos"))]
    let tooltip = format_tray_tooltip(unread, None);
    match tray.set_tooltip(Some(tooltip)) {
        Ok(()) => shown.unread = Some(unread),
        Err(e) => {
            crate::log_warning(
                "tray",
                "tray_tooltip_failed",
                format_args!("could not update the tray tooltip: {e}"),
            );
        }
    }
}

/// Sets the tray tooltip and, on macOS, synchronizes the menu with the webview locale.
/// Succeeds without doing anything when there is no tray.
#[tauri::command]
pub async fn desktop_set_tray_summary(
    app: AppHandle,
    unread_count: u32,
    status_text: Option<String>,
    locale: Option<String>,
) -> Result<(), String> {
    let Some(tray) = app.tray_by_id(TRAY_ID) else { return Ok(()) };
    let mut shown = TRAY_DISPLAY.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    #[cfg(target_os = "macos")]
    if let Some(locale) = locale.as_deref() {
        let locale = mac_menu_locale(Some(locale));
        shown.tooltip_locale = locale;
        if shown.menu_locale != locale {
            let result = build_menu(&app, locale)
                .and_then(|menu| tray.set_menu(Some(menu)))
                .map_err(|e| format!("set tray menu locale failed: {e}"));
            if crate::diagnostics::track("tray", "tray_menu_locale_failed", result).is_ok() {
                shown.menu_locale = locale;
            }
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = locale;
    #[cfg(target_os = "macos")]
    let tooltip = format_localized_tooltip(unread_count, status_text.as_deref(), shown.tooltip_locale);
    #[cfg(not(target_os = "macos"))]
    let tooltip = format_tray_tooltip(unread_count, status_text.as_deref());
    let result = tray
        .set_tooltip(Some(tooltip))
        .map_err(|e| format!("set tray tooltip failed: {e}"));
    crate::diagnostics::track("tray", "tray_tooltip_failed", result)?;
    shown.unread = Some(unread_count);
    Ok(())
}

/// "libappindicator" panics when its shared library is missing, and release builds abort
/// on panic, so look for it before asking for a tray.
#[cfg(target_os = "linux")]
fn tray_library_available() -> bool {
    [
        "libayatana-appindicator3.so.1",
        "libappindicator3.so.1",
        "libayatana-appindicator3.so",
        "libappindicator3.so",
    ]
    .iter()
    // SAFETY: loading these system libraries runs only their normal initializers, the
    // same ones the tray itself would run.
    .any(|&name| unsafe { libloading::Library::new(name) }.is_ok())
}

#[cfg(not(target_os = "linux"))]
fn tray_library_available() -> bool {
    true
}

fn build_menu<R: Runtime>(app: &AppHandle<R>, locale: &str) -> tauri::Result<Menu<R>> {
    #[cfg(not(target_os = "macos"))]
    let _ = locale;
    let mut menu = MenuBuilder::new(app);
    for (index, group) in MENU_GROUPS.iter().enumerate() {
        if index > 0 {
            menu = menu.separator();
        }
        for (id, label) in *group {
            #[cfg(target_os = "macos")]
            let label = mac_menu_label(locale, id, label);
            // A single "&" marks a mnemonic, so a literal one has to be doubled.
            let text = label.replace('&', "&&");
            menu = menu.item(&MenuItem::with_id(app, *id, text, true, None::<&str>)?);
            #[cfg(target_os = "macos")]
            if *id == MENU_SYNC_ID {
                menu = menu.item(&MenuItem::with_id(
                    app,
                    MENU_NOTIFICATIONS_ID,
                    mac_menu_label(locale, MENU_NOTIFICATIONS_ID, ""),
                    true,
                    None::<&str>,
                )?);
            }
        }
    }
    menu.build()
}

fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let menu = build_menu(app, "en")?;
    let menu_on_left_click = cfg!(target_os = "macos");
    let builder = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip(STARTUP_TOOLTIP)
        .menu(&menu)
        .show_menu_on_left_click(menu_on_left_click)
        .on_menu_event(|app, event| {
            #[cfg(target_os = "macos")]
            if event.id().as_ref() == MENU_NOTIFICATIONS_ID {
                crate::notifications::request_macos_permission(app.clone());
                return;
            }
            if let Some(action) = resolve_tray_action(event.id().as_ref()) {
                run_tray_action(app, action);
            }
        })
        .on_tray_icon_event(move |tray, event| {
            if opens_main_window(&event, menu_on_left_click) {
                show_main_window(tray.app_handle());
            }
        });
    #[cfg(target_os = "macos")]
    let builder = builder.icon_templated(tray_template::icon());
    #[cfg(not(target_os = "macos"))]
    let builder = match app.default_window_icon() {
        Some(icon) => builder.icon(icon.clone()),
        None => builder,
    };
    builder.build(app)?;
    Ok(())
}

/// Creates the tray. Returns whether the tray icon is available. Environments without
/// tray support only get a warning.
pub fn init<R: Runtime>(app: &AppHandle<R>) -> bool {
    if !tray_library_available() {
        crate::log_warning(
            "tray",
            "tray_library_missing",
            format_args!("system tray unavailable: no appindicator library found"),
        );
        TRAY_AVAILABLE.store(false, Ordering::SeqCst);
        return false;
    }
    match build(app) {
        Ok(()) => {
            TRAY_AVAILABLE.store(true, Ordering::SeqCst);
            true
        }
        Err(e) => {
            crate::log_warning("tray", "tray_init_failed", format_args!("system tray unavailable: {e}"));
            TRAY_AVAILABLE.store(false, Ordering::SeqCst);
            false
        }
    }
}

/// Whether the tray icon is up. Close-to-tray is offered only then.
pub fn is_available() -> bool {
    TRAY_AVAILABLE.load(Ordering::SeqCst)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tooltip_says_all_caught_up_without_unread_signals() {
        assert_eq!(format_tray_tooltip(0, None), "Asterism — All caught up");
    }

    #[test]
    fn tooltip_counts_unread_signals() {
        assert_eq!(format_tray_tooltip(1, None), "Asterism · 1 unread signal");
        assert_eq!(format_tray_tooltip(12, None), "Asterism · 12 unread signals");
        assert_eq!(format_tray_tooltip(u32::MAX, None), "Asterism · 4294967295 unread signals");
    }

    #[test]
    fn mac_tooltip_localizes_count_and_empty_state() {
        for (locale, empty, count) in [
            ("en", "All caught up", "12 unread signals"),
            ("zh-TW", "訊號已讀完", "12 則未讀訊號"),
            ("zh-CN", "信号已读完", "12 条未读信号"),
            ("ja", "すべて既読", "未読シグナル 12 件"),
            ("ko", "모두 읽음", "읽지 않은 신호 12건"),
        ] {
            assert_eq!(format_localized_tooltip(0, None, locale), format!("Asterism — {empty}"));
            assert_eq!(format_localized_tooltip(12, None, locale), format!("Asterism · {count}"));
        }
    }

    #[test]
    fn tooltip_appends_the_status() {
        assert_eq!(format_tray_tooltip(0, Some("Syncing 星群")), "Asterism — Syncing 星群");
        assert_eq!(
            format_tray_tooltip(3, Some("  synced 09:41 ")),
            "Asterism · 3 unread signals — synced 09:41"
        );
    }

    #[test]
    fn tooltip_treats_a_blank_status_as_missing() {
        for blank in ["", "   ", "\r\n\t", "\u{0}\u{1b}", "\u{202e}"] {
            assert_eq!(format_tray_tooltip(0, Some(blank)), "Asterism — All caught up", "{blank:?}");
            assert_eq!(format_tray_tooltip(2, Some(blank)), "Asterism · 2 unread signals", "{blank:?}");
        }
    }

    #[test]
    fn tooltip_strips_control_and_bidi_characters() {
        assert_eq!(
            format_tray_tooltip(0, Some("a\u{0}b\u{1b}c\u{7f}\u{202e}d\ne")),
            "Asterism — abcd e"
        );
    }

    #[test]
    fn tooltip_caps_the_status_at_120_characters() {
        // "Asterism — " is 11 units, so ask the status limit directly too.
        let exact = "x".repeat(MAX_STATUS_CHARS);
        assert_eq!(clean(&exact, MAX_STATUS_CHARS), exact);
        let cut = clean(&format!("{exact}x"), MAX_STATUS_CHARS);
        assert_eq!(cut.chars().count(), MAX_STATUS_CHARS);
        assert!(cut.ends_with('…'));
    }

    #[test]
    fn tooltip_always_fits_the_windows_buffer() {
        for status in ["x".repeat(500), "星".repeat(500), "🌟".repeat(500)] {
            for unread in [0, 1, 12, u32::MAX] {
                let tooltip = format_tray_tooltip(unread, Some(&status));
                let units = tooltip.encode_utf16().count();
                // One unit may stay unused when a surrogate pair does not fit.
                assert!((MAX_TOOLTIP_UTF16 - 1..=MAX_TOOLTIP_UTF16).contains(&units), "{units}");
                assert!(tooltip.starts_with("Asterism ") && tooltip.ends_with('…'));
            }
        }
    }

    #[test]
    fn fit_utf16_keeps_text_at_the_limit() {
        assert_eq!(fit_utf16("abcd".to_string(), 4), "abcd");
        assert_eq!(fit_utf16("abcde".to_string(), 4), "abc…");
        // A surrogate pair is dropped whole, never split.
        assert_eq!(fit_utf16("ab🌟cd".to_string(), 4), "ab…");
    }

    #[test]
    fn tooltip_stays_within_120_utf16_units_at_every_length() {
        // Every length around the limit, with a one-unit shift so pairs land on both sides.
        for unit in ["x", "星", "한", "🌟", "👩‍🚀", "e\u{301}", "\r\n", "\u{0}", "星\u{0}🌟\n"] {
            for lead in ["", "a"] {
                for count in 0..=130 {
                    let status = format!("{lead}{}", unit.repeat(count));
                    for unread in [0, 1, u32::MAX] {
                        let tooltip = format_tray_tooltip(unread, Some(&status));
                        assert!(tooltip.encode_utf16().count() <= 120, "{tooltip:?}");
                        assert!(!tooltip.chars().any(char::is_control), "{tooltip:?}");
                    }
                }
            }
        }
    }

    #[test]
    fn tooltip_drops_control_characters_before_measuring() {
        let noisy = format!("{}done", "\u{0}".repeat(100_000));
        assert_eq!(format_tray_tooltip(0, Some(&noisy)), "Asterism — done");
    }

    #[test]
    fn tooltip_that_fits_exactly_is_not_cut() {
        let prefix = "Asterism — ".encode_utf16().count();
        let exact = "x".repeat(MAX_TOOLTIP_UTF16 - prefix);
        assert_eq!(format_tray_tooltip(0, Some(&exact)), format!("Asterism — {exact}"));
        let cut = format_tray_tooltip(0, Some(&format!("{exact}x")));
        assert_eq!(cut.encode_utf16().count(), MAX_TOOLTIP_UTF16);
        assert!(cut.ends_with("x…"));
    }

    #[test]
    fn fit_utf16_leaves_nothing_dangling_before_the_ellipsis() {
        // The cut falls right after the joiner of "👩‍🚀".
        assert_eq!(fit_utf16("a👩‍🚀bc".to_string(), 5), "a👩…");
        assert_eq!(fit_utf16("abc def".to_string(), 5), "abc…");
    }

    /// Records the calls and fails the ones listed in `failing`.
    #[derive(Default)]
    struct FakeWindow {
        failing: Vec<&'static str>,
        calls: std::cell::RefCell<Vec<&'static str>>,
    }

    impl FakeWindow {
        fn call(&self, name: &'static str) -> Result<(), String> {
            self.calls.borrow_mut().push(name);
            if self.failing.contains(&name) {
                Err("refused".to_string())
            } else {
                Ok(())
            }
        }
    }

    impl Restorable for FakeWindow {
        type Error = String;
        fn unminimize(&self) -> Result<(), String> {
            self.call("unminimize")
        }
        fn show(&self) -> Result<(), String> {
            self.call("show")
        }
        fn focus(&self) -> Result<(), String> {
            self.call("focus")
        }
    }

    #[test]
    fn restoring_unminimizes_then_shows_then_focuses() {
        let window = FakeWindow::default();
        assert!(restore_window(&window).is_empty());
        assert_eq!(*window.calls.borrow(), ["unminimize", "show", "focus"]);
    }

    #[test]
    fn a_failed_restore_step_does_not_stop_the_others() {
        for (failing, message) in [
            ("unminimize", "could not restore the main window: refused"),
            ("show", "could not show the main window: refused"),
            ("focus", "could not focus the main window: refused"),
        ] {
            let window = FakeWindow { failing: vec![failing], ..Default::default() };
            assert_eq!(restore_window(&window), [message]);
            assert_eq!(*window.calls.borrow(), ["unminimize", "show", "focus"], "{failing}");
        }
    }

    #[test]
    fn every_restore_failure_is_reported() {
        let window = FakeWindow { failing: vec!["unminimize", "show", "focus"], ..Default::default() };
        assert_eq!(restore_window(&window).len(), 3);
    }

    fn click(button: MouseButton, button_state: MouseButtonState) -> TrayIconEvent {
        TrayIconEvent::Click {
            id: TRAY_ID.into(),
            position: Default::default(),
            rect: Default::default(),
            button,
            button_state,
        }
    }

    fn double_click(button: MouseButton) -> TrayIconEvent {
        TrayIconEvent::DoubleClick {
            id: TRAY_ID.into(),
            position: Default::default(),
            rect: Default::default(),
            button,
        }
    }

    #[test]
    fn a_left_click_opens_the_window_once_on_release() {
        assert!(opens_main_window(&click(MouseButton::Left, MouseButtonState::Up), false));
        assert!(!opens_main_window(&click(MouseButton::Left, MouseButtonState::Down), false));
        assert!(opens_main_window(&double_click(MouseButton::Left), false));
    }

    #[test]
    fn a_left_click_menu_does_not_also_restore_the_window() {
        assert!(!opens_main_window(&click(MouseButton::Left, MouseButtonState::Up), true));
        assert!(!opens_main_window(&double_click(MouseButton::Left), true));
    }

    #[test]
    fn other_buttons_and_hovering_do_not_open_the_window() {
        for button in [MouseButton::Right, MouseButton::Middle] {
            assert!(!opens_main_window(&click(button, MouseButtonState::Up), false));
            assert!(!opens_main_window(&double_click(button), false));
        }
        assert!(!opens_main_window(
            &TrayIconEvent::Enter {
                id: TRAY_ID.into(),
                position: Default::default(),
                rect: Default::default(),
            },
            false
        ));
    }

    #[test]
    fn menu_lists_the_entries_in_order() {
        let expected: &[&[(&str, &str)]] = &[
            &[("show", "Show Asterism"), ("quick_capture", "Quick Capture")],
            &[
                ("nav_explore", "Explore Signals"),
                ("nav_library", "My Library"),
                ("nav_people", "People & Constellation"),
            ],
            &[("sync_now", "Sync Stars Now")],
            &[("quit", "Quit Asterism")],
        ];
        assert_eq!(MENU_GROUPS, expected);
    }

    #[test]
    fn mac_menu_covers_all_five_locales_without_changing_action_ids() {
        for (locale, show) in [
            ("en", "Show Asterism"),
            ("zh-TW", "顯示 Asterism"),
            ("zh-CN", "显示 Asterism"),
            ("ja", "Asterism を表示"),
            ("ko", "Asterism 보기"),
        ] {
            assert_eq!(mac_menu_locale(Some(locale)), locale);
            assert_eq!(mac_menu_label(locale, MENU_SHOW_ID, "Show Asterism"), show);
            for &(id, english) in MENU_GROUPS.iter().copied().flatten() {
                let label = mac_menu_label(locale, id, english);
                assert_eq!(label == english, locale == "en", "{locale}: {id}");
                assert!(resolve_tray_action(id).is_some());
            }
            assert!(!mac_menu_label(locale, MENU_NOTIFICATIONS_ID, "").is_empty());
        }
        for locale in [None, Some(""), Some("fr")] {
            assert_eq!(mac_menu_locale(locale), "en");
        }
    }

    #[test]
    fn mac_permission_notices_name_the_next_step_in_all_five_locales() {
        use MacPermissionNotice::{Allowed, Denied, PromptPending, Unavailable};

        for (locale, settings) in [
            ("en", "System Settings → Notifications"),
            ("zh-TW", "系統設定 → 通知"),
            ("zh-CN", "系统设置 → 通知"),
            ("ja", "システム設定 → 通知"),
            ("ko", "시스템 설정 → 알림"),
        ] {
            let entry = mac_menu_label(locale, MENU_NOTIFICATIONS_ID, "").trim_end_matches('…');
            let mut titles = Vec::new();
            for notice in [Allowed, Denied, PromptPending, Unavailable] {
                let (title, message, button) = mac_permission_copy(locale, notice);
                assert!(!titles.contains(&title), "{locale}: {title}");
                titles.push(title);
                assert!(message.contains("Asterism") && !button.is_empty(), "{locale}: {message}");
                assert_eq!(message.contains(settings), notice != PromptPending, "{locale}: {message}");
                // The entry to choose again is named exactly as in the menu.
                assert_eq!(
                    message.contains(entry),
                    matches!(notice, Denied | Unavailable),
                    "{locale}: {message}"
                );
                if locale != "en" {
                    assert_ne!(title, mac_permission_copy("en", notice).0);
                }
            }
        }
    }

    #[test]
    fn only_one_permission_dialog_is_open_at_a_time() {
        use MacPermissionNotice::{Allowed, Denied, PromptPending};

        let mut slot = NoticeSlot::new();
        assert!(!slot.offer(1, None));
        assert!(slot.offer(2, Some(Denied)));
        // The same answer adds nothing.
        assert!(!slot.offer(3, Some(Denied)));
        assert!(!slot.close());

        // Another answer must not cover the open dialog. The latest one waits.
        assert!(slot.offer(4, Some(PromptPending)));
        assert!(!slot.offer(5, Some(Denied)));
        assert!(!slot.offer(6, Some(Allowed)));
        assert_eq!(slot.waiting, Some(Allowed));
        assert!(slot.close());

        // An answer that no longer applies does not wait: the open dialog says the same again,
        // or the user has just answered the system prompt.
        for (order, latest) in [(7, Some(PromptPending)), (10, None)] {
            assert!(slot.offer(order, Some(PromptPending)));
            assert!(!slot.offer(order + 1, Some(Denied)));
            assert!(!slot.offer(order + 2, latest));
            assert!(!slot.close());
        }
        assert!(slot.offer(13, Some(Denied)));
    }

    #[test]
    fn a_late_recheck_does_not_replace_a_newer_answer() {
        use MacPermissionNotice::{Allowed, Denied};

        let mut slot = NoticeSlot::new();
        assert!(slot.offer(1, Some(Denied)));
        assert!(!slot.offer(2, Some(Allowed)));
        assert!(slot.close());
        // The recheck gets answer 3, but a newer click is answered and its dialog closed before
        // the recheck gets here.
        assert!(slot.offer(4, Some(Denied)));
        assert!(!slot.close());
        assert!(!slot.offer(3, Some(Allowed)));

        // Nor does it take the place of an answer that waits for the open dialog.
        assert!(slot.offer(6, Some(Denied)));
        assert!(!slot.offer(7, Some(Allowed)));
        assert!(!slot.offer(5, None));
        assert!(slot.close());
        // The next click still gets its dialog.
        assert!(slot.offer(8, Some(Denied)));
    }

    #[test]
    fn a_recheck_speaks_only_when_it_differs_from_what_the_user_read_last() {
        use MacPermissionNotice::{Allowed, Denied, PromptPending, Unavailable};

        for (closed, waiting) in [
            (Denied, Allowed),
            (Allowed, Denied),
            (PromptPending, Unavailable),
            (Unavailable, PromptPending),
        ] {
            // Undecided and unreadable permissions arrive as `Unavailable`, or as
            // `PromptPending` while the system prompt is open.
            for now in [Allowed, Denied, PromptPending, Unavailable] {
                // Nothing waited, so closing the dialog checks nothing.
                let mut slot = NoticeSlot::new();
                assert!(slot.offer(1, Some(closed)));
                assert!(!slot.close());

                assert!(slot.offer(2, Some(closed)));
                assert!(!slot.offer(3, Some(waiting)));
                assert!(slot.close());
                assert_eq!(slot.offer_recheck(5, Some(now)), now != closed);
                // Closing the result starts no further check.
                assert!(!slot.close());
                // Even a silent recheck is the latest answer.
                assert!(!slot.offer(4, Some(waiting)), "{closed:?}, {now:?}");
                assert!(slot.offer(6, Some(closed)));
            }
        }

        // The user has read a newer dialog before the recheck gets here.
        let mut slot = NoticeSlot::new();
        assert!(slot.offer(1, Some(Denied)));
        assert!(!slot.offer(2, Some(Allowed)));
        assert!(slot.close());
        assert!(slot.offer(3, Some(Allowed)));
        assert!(!slot.close());
        assert!(slot.offer_recheck(4, Some(Denied)));
    }

    #[test]
    fn every_menu_entry_resolves_to_its_own_action() {
        let mut seen = Vec::new();
        for (id, _) in MENU_GROUPS.iter().copied().flatten() {
            let action = resolve_tray_action(id).unwrap_or_else(|| panic!("{id} does nothing"));
            assert!(!seen.contains(&action), "{id} repeats {action:?}");
            seen.push(action);
        }
    }

    #[test]
    fn resolves_the_tray_menu_actions() {
        for (id, action) in [
            ("show", TrayAction::Show),
            ("quick_capture", TrayAction::QuickCapture),
            ("nav_explore", TrayAction::Navigate(TrayView::Explore)),
            ("nav_library", TrayAction::Navigate(TrayView::Library)),
            ("nav_people", TrayAction::Navigate(TrayView::People)),
            ("sync_now", TrayAction::Sync),
            ("quit", TrayAction::Quit),
        ] {
            assert_eq!(resolve_tray_action(id), Some(action), "{id}");
        }
    }

    #[test]
    fn ignores_unknown_menu_ids() {
        for id in ["", " ", "something-else", "tray-show", "SHOW", "quit ", "nav_", "nav_settings"] {
            assert_eq!(resolve_tray_action(id), None, "{id:?}");
        }
    }

    #[test]
    fn event_payloads_match_the_documented_json() {
        use serde_json::json;

        assert_eq!(TRAY_ACTION_EVENT, "asterism:tray-action");
        for (id, expected) in [
            ("nav_explore", json!({ "kind": "navigate", "view": "explore" })),
            ("nav_library", json!({ "kind": "navigate", "view": "library" })),
            ("nav_people", json!({ "kind": "navigate", "view": "people" })),
            ("sync_now", json!({ "kind": "sync" })),
        ] {
            let payload = resolve_tray_action(id).and_then(tray_action_payload);
            assert_eq!(serde_json::to_value(payload).unwrap(), expected, "{id}");
        }
    }

    #[test]
    fn show_quick_capture_and_quit_send_no_tray_action_payload() {
        assert_eq!(QUICK_CAPTURE_EVENT, "asterism://open-quick-capture");
        assert_eq!(tray_action_payload(TrayAction::Show), None);
        assert_eq!(tray_action_payload(TrayAction::QuickCapture), None);
        assert_eq!(tray_action_payload(TrayAction::Quit), None);
    }

    #[test]
    fn hides_to_the_tray_only_with_a_tray_and_no_quit() {
        assert!(should_hide_to_tray(true, false));
        // No tray: the window must close for real, or the app becomes unreachable.
        assert!(!should_hide_to_tray(false, false));
        // A real quit in progress: the window must not be absorbed.
        assert!(!should_hide_to_tray(true, true));
        assert!(!should_hide_to_tray(false, true));
    }

    #[test]
    fn quitting_state_is_sticky() {
        let state = AppQuittingState::new();
        assert!(!state.is_quitting());
        state.begin_quit();
        assert!(state.is_quitting());
        // Reading it again must not clear it.
        assert!(state.is_quitting());
    }

    #[test]
    fn the_quitting_state_is_thread_safe() {
        use std::sync::Arc;
        use std::thread;

        let state = Arc::new(AppQuittingState::new());
        let mut handles = Vec::new();
        for _ in 0..8 {
            let state = Arc::clone(&state);
            handles.push(thread::spawn(move || {
                for _ in 0..1000 {
                    state.begin_quit();
                }
            }));
        }
        for handle in handles {
            handle.join().unwrap();
        }
        assert!(state.is_quitting());
    }
}
