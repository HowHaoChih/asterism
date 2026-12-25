//! Native system tray: unread tooltip, quick navigation menu, left-click show, and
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
use crate::window_state::WindowStateKeeper;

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

/// The unread count the tooltip currently shows. Held while the tooltip is written so
/// concurrent commands cannot interleave; never lock it on the main thread, which the
/// tooltip update waits for.
static SHOWN_UNREAD: Mutex<Option<u32>> = Mutex::new(None);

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
    let status = clean(status.unwrap_or_default(), MAX_STATUS_CHARS);
    let count = match unread {
        0 => None,
        1 => Some("1 unread signal".to_string()),
        n => Some(format!("{n} unread signals")),
    };
    let tooltip = match (count, status.is_empty()) {
        (None, true) => "Asterism — All caught up".to_string(),
        (None, false) => format!("Asterism — {status}"),
        (Some(count), true) => format!("Asterism · {count}"),
        (Some(count), false) => format!("Asterism · {count} — {status}"),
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

/// Whether a tray icon event brings the window back: a released left click or a left double
/// click. The right button opens the menu.
fn opens_main_window(event: &TrayIconEvent) -> bool {
    matches!(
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
    let mut shown = SHOWN_UNREAD.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if *shown == Some(unread) {
        return;
    }
    match tray.set_tooltip(Some(format_tray_tooltip(unread, None))) {
        Ok(()) => *shown = Some(unread),
        Err(e) => {
            crate::log_warning(
                "tray",
                "tray_tooltip_failed",
                format_args!("could not update the tray tooltip: {e}"),
            );
        }
    }
}

/// Sets the tray tooltip to the unread count plus an optional status line. Succeeds without
/// doing anything when there is no tray.
#[tauri::command]
pub async fn desktop_set_tray_summary(
    app: AppHandle,
    unread_count: u32,
    status_text: Option<String>,
) -> Result<(), String> {
    let Some(tray) = app.tray_by_id(TRAY_ID) else { return Ok(()) };
    let mut shown = SHOWN_UNREAD.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let result = tray
        .set_tooltip(Some(format_tray_tooltip(unread_count, status_text.as_deref())))
        .map_err(|e| format!("set tray tooltip failed: {e}"));
    crate::diagnostics::track("tray", "tray_tooltip_failed", result)?;
    *shown = Some(unread_count);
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

fn build_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let mut menu = MenuBuilder::new(app);
    for (index, group) in MENU_GROUPS.iter().enumerate() {
        if index > 0 {
            menu = menu.separator();
        }
        for (id, label) in *group {
            // A single "&" marks a mnemonic, so a literal one has to be doubled.
            let text = label.replace('&', "&&");
            menu = menu.item(&MenuItem::with_id(app, *id, text, true, None::<&str>)?);
        }
    }
    menu.build()
}

fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let menu = build_menu(app)?;
    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip(STARTUP_TOOLTIP)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| {
            if let Some(action) = resolve_tray_action(event.id().as_ref()) {
                run_tray_action(app, action);
            }
        })
        .on_tray_icon_event(|tray, event| {
            if opens_main_window(&event) {
                show_main_window(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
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
        assert!(opens_main_window(&click(MouseButton::Left, MouseButtonState::Up)));
        assert!(!opens_main_window(&click(MouseButton::Left, MouseButtonState::Down)));
        assert!(opens_main_window(&double_click(MouseButton::Left)));
    }

    #[test]
    fn other_buttons_and_hovering_do_not_open_the_window() {
        for button in [MouseButton::Right, MouseButton::Middle] {
            assert!(!opens_main_window(&click(button, MouseButtonState::Up)));
            assert!(!opens_main_window(&double_click(button)));
        }
        assert!(!opens_main_window(&TrayIconEvent::Enter {
            id: TRAY_ID.into(),
            position: Default::default(),
            rect: Default::default(),
        }));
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