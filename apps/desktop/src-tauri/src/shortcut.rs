//! Optional global shortcut that toggles the main window (`desktop_set_global_shortcut`).
//!
//! Nothing is registered at startup: the shortcut exists only after the webview asks for one,
//! and it is not persisted here. `tauri-plugin-global-shortcut` is used from Rust only; the
//! webview is granted none of its permissions.
//!
//! Errors start with a stable code (`shortcut_invalid`, `shortcut_reserved`, `shortcut_in_use`,
//! `shortcut_unavailable`, `shortcut_failed`) followed by `: ` and a readable message.

use std::sync::{Mutex, MutexGuard};

use tauri::{AppHandle, Manager, Runtime, WebviewWindow};
use tauri_plugin_global_shortcut::{GlobalShortcut, ShortcutState};

use crate::tray;
use crate::window_state::MAIN_WINDOW_LABEL;

pub const ERR_INVALID: &str = "shortcut_invalid";
pub const ERR_RESERVED: &str = "shortcut_reserved";
pub const ERR_IN_USE: &str = "shortcut_in_use";
pub const ERR_UNAVAILABLE: &str = "shortcut_unavailable";
pub const ERR_FAILED: &str = "shortcut_failed";

/// Best-effort default global shortcut that wakes the main window and emits
/// [`crate::tray::QUICK_CAPTURE_EVENT`]. Chosen to avoid common editor bindings; if another app
/// already owns it, startup logs a warning and degrades silently.
pub const DEFAULT_QUICK_CAPTURE_SHORTCUT: &str = "CommandOrControl+Alt+Shift+A";

const MAX_SHORTCUT_LEN: usize = 64;

/// The registered shortcut in canonical form. `None` until the webview sets one.
///
/// Held while the OS registration changes, which waits for the main thread, so it must never
/// be locked on the main thread.
#[derive(Default)]
pub struct ShortcutKeeper {
    current: Mutex<Option<String>>,
}

impl ShortcutKeeper {
    fn lock(&self) -> MutexGuard<'_, Option<String>> {
        self.current.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

fn error(code: &str, message: &str) -> String {
    format!("{code}: {message}")
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
struct Mods {
    /// Command on macOS, Ctrl elsewhere.
    primary: bool,
    /// The Control key on macOS, where it is separate from `primary`.
    control: bool,
    alt: bool,
    shift: bool,
}

/// Checks a shortcut and returns its canonical form, such as `CommandOrControl+Shift+A`.
///
/// Accepts modifiers plus exactly one of `A`-`Z`, `0`-`9` or `Space`, in any order and case.
/// Refuses combinations that belong to the system or to every other app: a lone Ctrl or
/// Command (copy, paste, save...), a lone Shift (typing), and the Windows key. Only printable
/// ASCII is accepted, and only spaces may surround a part.
pub fn validate_global_shortcut(raw: &str) -> Result<String, String> {
    validate_for(raw, cfg!(target_os = "macos"))
}

fn validate_for(raw: &str, macos: bool) -> Result<String, String> {
    if raw.len() > MAX_SHORTCUT_LEN {
        return Err(error(ERR_INVALID, "The shortcut is too long."));
    }
    // Before trimming, which would also remove line breaks, tabs, and Unicode spaces.
    if !raw.bytes().all(|b| b == b' ' || b.is_ascii_graphic()) {
        return Err(error(ERR_INVALID, "The shortcut has a character that is not allowed."));
    }
    let mut mods = Mods::default();
    let mut key: Option<String> = None;
    for token in raw.split('+') {
        let token = token.trim().to_ascii_uppercase();
        let slot = match token.as_str() {
            "" => return Err(error(ERR_INVALID, "The shortcut has an empty part.")),
            "COMMANDORCONTROL" | "COMMANDORCTRL" | "CMDORCONTROL" | "CMDORCTRL" => &mut mods.primary,
            "CONTROL" | "CTRL" if macos => &mut mods.control,
            "CONTROL" | "CTRL" => &mut mods.primary,
            "COMMAND" | "CMD" | "SUPER" | "META" | "WIN" | "WINDOWS" if macos => &mut mods.primary,
            "COMMAND" | "CMD" | "SUPER" | "META" | "WIN" | "WINDOWS" => {
                return Err(error(ERR_RESERVED, "The Windows key is reserved by the system."));
            }
            "ALT" | "OPTION" => &mut mods.alt,
            "SHIFT" => &mut mods.shift,
            other => {
                let parsed = parse_key(other).ok_or_else(|| {
                    error(ERR_INVALID, "Use a letter, a digit, or Space with the modifier keys.")
                })?;
                if key.replace(parsed).is_some() {
                    return Err(error(ERR_INVALID, "Use only one key with the modifier keys."));
                }
                continue;
            }
        };
        if std::mem::replace(slot, true) {
            return Err(error(ERR_INVALID, "A modifier key is repeated."));
        }
    }
    let key = key.ok_or_else(|| {
        error(ERR_INVALID, "Add a letter, a digit, or Space to the modifier keys.")
    })?;
    if mods == Mods::default() {
        return Err(error(ERR_INVALID, "Add a modifier key such as Ctrl, Command, or Alt."));
    }
    if is_reserved(mods, &key, macos) {
        return Err(error(
            ERR_RESERVED,
            "This combination is used by the system or by other apps. Add another modifier key.",
        ));
    }

    let mut parts = Vec::new();
    for (on, name) in [
        (mods.primary, "CommandOrControl"),
        (mods.control, "Control"),
        (mods.alt, "Alt"),
        (mods.shift, "Shift"),
    ] {
        if on {
            parts.push(name);
        }
    }
    parts.push(&key);
    Ok(parts.join("+"))
}

/// `A`, `7`, `SPACE`, and the `KeyboardEvent.code` spellings `KEYA` and `DIGIT7`, uppercased.
fn parse_key(token: &str) -> Option<String> {
    if token == "SPACE" {
        return Some("Space".to_string());
    }
    let (name, letters, digits) = if let Some(rest) = token.strip_prefix("KEY") {
        (rest, true, false)
    } else if let Some(rest) = token.strip_prefix("DIGIT") {
        (rest, false, true)
    } else {
        (token, true, true)
    };
    match name.as_bytes() {
        [b] if letters && b.is_ascii_uppercase() || digits && b.is_ascii_digit() => {
            Some(name.to_string())
        }
        _ => None,
    }
}

fn is_reserved(mods: Mods, key: &str, macos: bool) -> bool {
    match (mods.primary, mods.control, mods.alt, mods.shift) {
        // Ctrl+C, Cmd+Q, Ctrl+Space (input method), and plain typing.
        (true, false, false, false) | (false, true, false, false) | (false, false, false, true) => true,
        // The window menu on Windows and most Linux desktops.
        (false, false, true, false) => !macos && key == "Space",
        // Screenshots and log out.
        (true, false, false, true) => macos && matches!(key, "3" | "4" | "5" | "6" | "Q"),
        // Log out without asking.
        (true, false, true, true) => macos && key == "Q",
        // Screenshots to the clipboard.
        (true, true, false, true) => matches!(key, "3" | "4" | "5" | "6"),
        // Lock screen, full screen, dictionary lookup, and the character viewer.
        (true, true, false, false) => matches!(key, "Q" | "F" | "D" | "Space"),
        // Finder search, and showing or hiding the Dock.
        (true, false, true, false) => macos && matches!(key, "Space" | "D"),
        // The previous input source.
        (false, true, true, false) => key == "Space",
        _ => false,
    }
}

/// The shortcut a request asks for: `None` (clear) when it is missing or only spaces. Other
/// invisible text is an error, so that garbage never clears a working shortcut.
fn requested_shortcut(raw: Option<&str>) -> Result<Option<String>, String> {
    raw.filter(|s| s.bytes().any(|b| b != b' ')).map(validate_global_shortcut).transpose()
}

/// OS registration, separated so the swap logic can be tested without real hotkeys.
trait Registrar {
    fn register(&self, shortcut: &str) -> Result<(), String>;
    fn unregister(&self, shortcut: &str) -> Result<(), String>;
}

/// Replaces the registered shortcut. When the new one cannot be registered the previous one
/// is put back, and `current` always describes what is really registered.
fn swap_shortcut(
    registrar: &dyn Registrar,
    current: &mut Option<String>,
    next: Option<String>,
) -> Result<Option<String>, String> {
    if *current == next {
        return Ok(next);
    }
    if let Some(old) = current.as_deref() {
        registrar.unregister(old)?;
    }
    let previous = current.take();
    if let Some(new) = next {
        if let Err(e) = registrar.register(&new) {
            if let Some(old) = previous {
                match registrar.register(&old) {
                    Ok(()) => *current = Some(old),
                    Err(e) => {
                        crate::log_warning(
                            "shortcut",
                            "shortcut_restore_failed",
                            format_args!("could not restore the global shortcut: {e}"),
                        );
                    }
                }
            }
            return Err(e);
        }
        *current = Some(new);
    }
    Ok(current.clone())
}

fn describe_plugin_error(e: &tauri_plugin_global_shortcut::Error) -> String {
    let detail = e.to_string();
    if detail.to_ascii_lowercase().contains("already registered") {
        error(ERR_IN_USE, "Another app already uses this shortcut.")
    } else {
        error(ERR_FAILED, &format!("The system refused the shortcut change ({detail})."))
    }
}

struct PluginRegistrar<'a, R: Runtime>(&'a GlobalShortcut<R>);

impl<R: Runtime> Registrar for PluginRegistrar<'_, R> {
    fn register(&self, shortcut: &str) -> Result<(), String> {
        self.0
            .on_shortcut(shortcut, |app, _shortcut, event| {
                if event.state == ShortcutState::Pressed {
                    toggle_main_window(app);
                }
            })
            .map_err(|e| describe_plugin_error(&e))
    }

    fn unregister(&self, shortcut: &str) -> Result<(), String> {
        self.0.unregister(shortcut).map_err(|e| describe_plugin_error(&e))
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ToggleAction {
    Show,
    Hide,
    Minimize,
}

/// A window in front goes away, anything else comes to the front. Without a tray the window is
/// minimized rather than hidden, so clearing the shortcut can never strand it.
fn toggle_action(visible: bool, minimized: bool, focused: bool, tray: bool) -> ToggleAction {
    match (visible && !minimized && focused, tray) {
        (false, _) => ToggleAction::Show,
        (true, true) => ToggleAction::Hide,
        (true, false) => ToggleAction::Minimize,
    }
}

/// Whether the window has the user's attention. On Windows `is_focused` is false while the
/// webview, a child window, holds the keyboard focus, so ask for the foreground window instead.
#[cfg(target_os = "windows")]
fn is_in_front<R: Runtime>(window: &WebviewWindow<R>) -> bool {
    // SAFETY: takes no arguments and only returns a handle, which is compared, never used.
    let foreground = unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow() };
    window.hwnd().is_ok_and(|hwnd| hwnd.0 == foreground)
}

#[cfg(not(target_os = "windows"))]
fn is_in_front<R: Runtime>(window: &WebviewWindow<R>) -> bool {
    window.is_focused().unwrap_or(false)
}

fn toggle_main_window<R: Runtime>(app: &AppHandle<R>) {
    let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) else { return };
    let action = toggle_action(
        window.is_visible().unwrap_or(false),
        window.is_minimized().unwrap_or(false),
        is_in_front(&window),
        tray::is_available(),
    );
    let result = match action {
        ToggleAction::Show => {
            tray::show_main_window(app);
            return;
        }
        ToggleAction::Hide => {
            tray::save_window_state(app);
            window.hide()
        }
        ToggleAction::Minimize => window.minimize(),
    };
    if let Err(e) = result {
        crate::log_warning(
            "window",
            "window_hide_failed",
            format_args!("could not put the main window away: {e}"),
        );
    }
}

/// On Linux the hotkey library only works under X11, and reports success when it does nothing.
#[cfg(target_os = "linux")]
fn session_supported() -> bool {
    std::env::var_os("DISPLAY").is_some() && std::env::var_os("WAYLAND_DISPLAY").is_none()
}

#[cfg(not(target_os = "linux"))]
fn session_supported() -> bool {
    true
}

/// Attempts to register the best-effort Quick Capture shortcut. Returns `true` when registered;
/// any failure is logged and never interrupts startup.
fn try_register_quick_capture_with(register: impl FnOnce(&str) -> Result<(), String>, shortcut: &str) -> bool {
    match register(shortcut) {
        Ok(()) => true,
        Err(e) => {
            crate::log_warning(
                "shortcut",
                "quick_capture_shortcut_unavailable",
                format_args!("quick capture global shortcut could not be registered: {e}"),
            );
            false
        }
    }
}

/// Sets up shortcut support and attempts a best-effort registration of
/// [`DEFAULT_QUICK_CAPTURE_SHORTCUT`] for Quick Capture. The plugin is added here and not on the
/// app builder, where a failure to initialize would abort the launch. The user's window-toggle
/// shortcut (`desktop_set_global_shortcut`) remains off until configured.
pub fn init<R: Runtime>(app: &AppHandle<R>) {
    app.manage(ShortcutKeeper::default());
    if !session_supported() {
        crate::log_warning(
            "shortcut",
            "shortcut_unsupported",
            format_args!("global shortcuts unavailable: not an X11 session"),
        );
        return;
    }
    if let Err(e) = app.plugin(tauri_plugin_global_shortcut::Builder::new().build()) {
        crate::log_warning(
            "shortcut",
            "shortcut_init_failed",
            format_args!("global shortcuts unavailable: {e}"),
        );
        return;
    }
    if let Some(plugin) = app.try_state::<GlobalShortcut<R>>() {
        try_register_quick_capture_with(
            |shortcut| {
                plugin
                    .inner()
                    .on_shortcut(shortcut, |app, _shortcut, event| {
                        if event.state == ShortcutState::Pressed {
                            tray::open_quick_capture(app);
                        }
                    })
                    .map_err(|e| describe_plugin_error(&e))
            },
            DEFAULT_QUICK_CAPTURE_SHORTCUT,
        );
    }
}

/// The registered shortcut, if any. Do not call on the main thread (see [`ShortcutKeeper`]).
pub fn current<R: Runtime>(app: &AppHandle<R>) -> Option<String> {
    app.try_state::<ShortcutKeeper>().and_then(|keeper| keeper.lock().clone())
}

/// Sets the global shortcut that toggles the main window, or clears it when `shortcut` is
/// `None` or blank. Returns the registered shortcut in canonical form.
// Async on purpose: the plugin waits for the main thread, where sync commands run.
#[tauri::command]
pub async fn desktop_set_global_shortcut(
    app: AppHandle,
    shortcut: Option<String>,
) -> Result<Option<String>, String> {
    crate::diagnostics::track("shortcut", "shortcut_change_failed", set_shortcut(&app, shortcut.as_deref()))
}

fn set_shortcut(app: &AppHandle, shortcut: Option<&str>) -> Result<Option<String>, String> {
    let next = requested_shortcut(shortcut)?;
    let unavailable = || error(ERR_UNAVAILABLE, "Global shortcuts are not available on this system.");
    let Some(plugin) = app.try_state::<GlobalShortcut<tauri::Wry>>() else {
        // Nothing can be registered, so clearing has already succeeded.
        return if next.is_none() { Ok(None) } else { Err(unavailable()) };
    };
    let keeper = app.try_state::<ShortcutKeeper>().ok_or_else(unavailable)?;
    let mut current = keeper.lock();
    swap_shortcut(&PluginRegistrar(plugin.inner()), &mut current, next)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    fn win(raw: &str) -> Result<String, String> {
        validate_for(raw, false)
    }

    fn mac(raw: &str) -> Result<String, String> {
        validate_for(raw, true)
    }

    fn assert_code(result: Result<String, String>, code: &str, raw: &str) {
        let err = result.expect_err(raw);
        assert!(err.starts_with(&format!("{code}: ")), "{raw:?} gave {err}");
    }

    #[test]
    fn accepts_modifier_combinations() {
        for raw in [
            "CommandOrControl+Shift+A",
            "Alt+Shift+A",
            "Alt+7",
            "CommandOrControl+Alt+K",
            "CommandOrControl+Shift+Space",
            "CommandOrControl+Alt+Shift+0",
        ] {
            assert_eq!(win(raw).as_deref(), Ok(raw));
            assert_eq!(mac(raw).as_deref(), Ok(raw));
        }
    }

    #[test]
    fn normalizes_case_whitespace_order_and_aliases() {
        for raw in [
            "ctrl+shift+a",
            " CTRL + SHIFT + A ",
            "Shift+Control+a",
            "a+shift+cmdorctrl",
            "CommandOrControl+Shift+KeyA",
        ] {
            assert_eq!(win(raw).as_deref(), Ok("CommandOrControl+Shift+A"), "{raw}");
        }
        assert_eq!(win("option+shift+digit7").as_deref(), Ok("Alt+Shift+7"));
        assert_eq!(win("ALT+SHIFT+SPACE").as_deref(), Ok("Alt+Shift+Space"));
    }

    #[test]
    fn canonical_form_is_stable_and_understood_by_the_plugin() {
        use tauri_plugin_global_shortcut::Shortcut;

        for raw in ["ctrl+shift+a", "alt+shift+9", "alt+shift+space", DEFAULT_QUICK_CAPTURE_SHORTCUT] {
            let canonical = validate_global_shortcut(raw).unwrap();
            assert_eq!(validate_global_shortcut(&canonical).as_ref(), Ok(&canonical));
            assert!(canonical.parse::<Shortcut>().is_ok(), "{canonical}");
        }
        assert!(mac("cmd+ctrl+shift+z").unwrap().parse::<Shortcut>().is_ok());
    }

    #[test]
    fn default_quick_capture_shortcut_is_valid_and_degrades_gracefully() {
        assert_eq!(win(DEFAULT_QUICK_CAPTURE_SHORTCUT).as_deref(), Ok(DEFAULT_QUICK_CAPTURE_SHORTCUT));
        assert_eq!(mac(DEFAULT_QUICK_CAPTURE_SHORTCUT).as_deref(), Ok(DEFAULT_QUICK_CAPTURE_SHORTCUT));
        assert!(try_register_quick_capture_with(|_| Ok(()), DEFAULT_QUICK_CAPTURE_SHORTCUT));
        // A busy or unsupported hotkey must never panic or abort startup.
        assert!(!try_register_quick_capture_with(
            |_| Err(error(ERR_IN_USE, "already registered")),
            DEFAULT_QUICK_CAPTURE_SHORTCUT
        ));
    }

    #[test]
    fn control_and_command_are_separate_on_macos_only() {
        assert_eq!(mac("Cmd+Ctrl+Z").as_deref(), Ok("CommandOrControl+Control+Z"));
        assert_eq!(mac("Super+Shift+Z").as_deref(), Ok("CommandOrControl+Shift+Z"));
        assert_code(win("Ctrl+CommandOrControl+Z"), ERR_INVALID, "same key twice");
    }

    #[test]
    fn rejects_keys_without_a_modifier() {
        for raw in ["A", "z", "7", "Space", "KeyA"] {
            assert_code(win(raw), ERR_INVALID, raw);
            assert_code(mac(raw), ERR_INVALID, raw);
        }
    }

    #[test]
    fn rejects_shift_as_the_only_modifier() {
        for raw in ["Shift+A", "shift+1", "Shift+Space"] {
            assert_code(win(raw), ERR_RESERVED, raw);
        }
    }

    #[test]
    fn rejects_modifiers_without_a_key() {
        for raw in ["Ctrl", "Ctrl+Shift", "Alt+Shift"] {
            assert_code(win(raw), ERR_INVALID, raw);
        }
    }

    #[test]
    fn rejects_common_app_shortcuts() {
        for raw in ["Ctrl+C", "ctrl + v", "CommandOrControl+X", "Ctrl+Z", "Ctrl+S", "Ctrl+1", "Ctrl+Space"] {
            assert_code(win(raw), ERR_RESERVED, raw);
            assert_code(mac(raw), ERR_RESERVED, raw);
        }
        assert_code(mac("Cmd+Q"), ERR_RESERVED, "Cmd+Q");
    }

    #[test]
    fn rejects_system_keys() {
        for raw in [
            "Alt+F4",
            "Ctrl+Alt+Delete",
            "Ctrl+Alt+Del",
            "Alt+Tab",
            "Ctrl+Shift+Escape",
            "Ctrl+Shift+Enter",
            "Ctrl+Shift+F12",
            "Ctrl+Shift+PrintScreen",
            "Ctrl+Shift+MediaPlay",
        ] {
            assert_code(win(raw), ERR_INVALID, raw);
            assert_code(mac(raw), ERR_INVALID, raw);
        }
    }

    #[test]
    fn rejects_the_windows_key_outside_macos() {
        for raw in ["Win+Shift+A", "Super+L", "Meta+Alt+A", "Cmd+Shift+A"] {
            assert_code(win(raw), ERR_RESERVED, raw);
        }
    }

    #[test]
    fn rejects_combinations_the_desktop_owns() {
        assert_code(win("Alt+Space"), ERR_RESERVED, "window menu");
        assert!(mac("Alt+Space").is_ok());
        for raw in ["Cmd+Shift+3", "Cmd+Shift+4", "Cmd+Shift+Q", "Cmd+Ctrl+Q", "Cmd+Alt+Space", "Ctrl+Alt+Space"] {
            assert_code(mac(raw), ERR_RESERVED, raw);
        }
        assert!(win("Ctrl+Shift+3").is_ok());
        // The previous input source on macOS, free elsewhere.
        assert!(win("Ctrl+Alt+Space").is_ok());
        assert_eq!(validate_global_shortcut("Ctrl+Alt+Space").is_ok(), !cfg!(target_os = "macos"));
    }

    #[test]
    fn rejects_malformed_input() {
        for raw in [
            "", " ", "+", "Ctrl+", "+A", "Ctrl++A", "Ctrl+Shift+A+B", "Ctrl+Shift+AB", "Ctrl Shift A",
            "Ctrl+Ctrl+A", "Alt+Shift+é", "Alt+Shift+Ａ", "Alt+Shift+\0", "Alt+Shift+Key", "Alt+Shift+Key7",
            "Alt+Shift+DigitA",
        ] {
            assert_code(win(raw), ERR_INVALID, raw);
        }
        assert_code(win(&format!("Ctrl+Shift+{}A", " ".repeat(100))), ERR_INVALID, "long");
    }

    #[test]
    fn errors_do_not_echo_the_input() {
        assert!(!win("Ctrl+<script>").unwrap_err().contains("script"));
    }

    const KEYS: [&str; 37] = [
        "A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L", "M", "N", "O", "P", "Q", "R", "S",
        "T", "U", "V", "W", "X", "Y", "Z", "0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "Space",
    ];

    /// Every combination of `mods` with every key, in the given order.
    fn combinations(mods: &[&str]) -> Vec<String> {
        let mut all = Vec::new();
        for bits in 0..1usize << mods.len() {
            for key in KEYS {
                let chosen = mods.iter().enumerate().filter(|(i, _)| bits >> i & 1 == 1);
                all.push(chosen.map(|(_, m)| *m).chain([key]).collect::<Vec<_>>().join("+"));
            }
        }
        all
    }

    #[test]
    fn rejects_control_characters_around_a_valid_shortcut() {
        for raw in [
            "Ctrl+Shift+A\n",
            "\r\nCtrl+Shift+A",
            "Ctrl+\tShift+A",
            "Ctrl+Shift\u{b}+A",
            "Ctrl+Shift+A\u{c}",
            "Ctrl+Shift+A\0",
            "\u{1b}Ctrl+Shift+A",
            "Ctrl+Shift+\u{7f}A",
            "Ctrl+Shift+A\u{85}",
        ] {
            assert_code(win(raw), ERR_INVALID, raw);
            assert_code(mac(raw), ERR_INVALID, raw);
        }
    }

    #[test]
    fn rejects_every_control_character() {
        for c in (0..=0x1fu8).chain([0x7f]).map(char::from) {
            for raw in [format!("{c}Ctrl+Shift+A"), format!("Ctrl{c}+Shift+A"), format!("Ctrl+Shift+A{c}")] {
                assert_code(win(&raw), ERR_INVALID, &raw);
                assert_code(mac(&raw), ERR_INVALID, &raw);
            }
        }
    }

    #[test]
    fn rejects_unicode_spaces_and_invisible_characters() {
        for raw in [
            "Ctrl+Shift+A\u{a0}",
            "Ctrl+\u{3000}Shift+A",
            "\u{2003}Ctrl+Shift+A",
            "Ctrl+Shift+\u{200b}A",
            "\u{feff}Ctrl+Shift+A",
            "Ctrl+Shift+\u{202e}A",
        ] {
            assert_code(win(raw), ERR_INVALID, raw);
            assert_code(mac(raw), ERR_INVALID, raw);
        }
    }

    #[test]
    fn rejects_letters_that_only_look_or_fold_like_ascii() {
        for raw in [
            "Ctrl+Shift+\u{212a}",
            "Ctrl+\u{17f}hift+A",
            "Ctrl+Shift+\u{410}",
            "Ctrl+Shift+\u{ff21}",
            "Ctrl+Shift+\u{661}",
            "Ctrl\u{ff0b}Shift\u{ff0b}A",
        ] {
            assert_code(win(raw), ERR_INVALID, raw);
            assert_code(mac(raw), ERR_INVALID, raw);
        }
    }

    #[test]
    fn rejects_repeated_modifiers() {
        for raw in [
            "Ctrl+Ctrl+A",
            "ctrl+CTRL+Shift+A",
            "Alt+Alt+A",
            "Shift+Shift+A",
            "Shift+Ctrl+Shift+A",
            "Ctrl+A+Ctrl",
        ] {
            assert_code(win(raw), ERR_INVALID, raw);
            assert_code(mac(raw), ERR_INVALID, raw);
        }
    }

    #[test]
    fn rejects_modifiers_repeated_through_aliases() {
        for raw in ["Ctrl+Control+A", "CmdOrCtrl+CommandOrControl+A", "Alt+Option+A"] {
            assert_code(win(raw), ERR_INVALID, raw);
            assert_code(mac(raw), ERR_INVALID, raw);
        }
        assert_code(win("Ctrl+CmdOrCtrl+Shift+A"), ERR_INVALID, "one key on Windows");
        for raw in ["Cmd+Super+A", "Meta+Command+A", "Cmd+CmdOrCtrl+Shift+A"] {
            assert_code(mac(raw), ERR_INVALID, raw);
        }
    }

    #[test]
    fn rejects_every_modifier_without_a_key() {
        for raw in [
            "Shift",
            "Alt",
            "Control",
            "CommandOrControl",
            "Ctrl+Alt",
            "Ctrl+Alt+Shift",
            "Ctrl+Shift+",
        ] {
            assert_code(win(raw), ERR_INVALID, raw);
            assert_code(mac(raw), ERR_INVALID, raw);
        }
    }

    #[test]
    fn rejects_every_key_without_a_modifier() {
        for key in KEYS {
            assert_code(win(key), ERR_INVALID, key);
            assert_code(mac(&key.to_lowercase()), ERR_INVALID, key);
        }
    }

    #[test]
    fn rejects_typing_and_editing_keys_alone() {
        for raw in [
            "Enter",
            "Return",
            "Tab",
            "Escape",
            "Esc",
            "Backspace",
            "Delete",
            "Up",
            "ArrowLeft",
            "Home",
            "F1",
            "F12",
            "CapsLock",
            "-",
            ",",
            "`",
        ] {
            assert_code(win(raw), ERR_INVALID, raw);
            assert_code(mac(raw), ERR_INVALID, raw);
        }
    }

    #[test]
    fn rejects_every_key_with_only_shift_or_only_ctrl() {
        for key in KEYS {
            for modifier in ["Shift", "Ctrl", "Control", "CommandOrControl", "CmdOrCtrl"] {
                let raw = format!("{modifier}+{key}");
                assert_code(win(&raw), ERR_RESERVED, &raw);
                assert_code(mac(&raw), ERR_RESERVED, &raw);
            }
            let raw = format!("Cmd+{key}");
            assert_code(mac(&raw), ERR_RESERVED, &raw);
        }
    }

    #[test]
    fn rejects_clipboard_undo_close_and_quit_in_any_spelling() {
        for raw in [
            "Ctrl+C",
            "ctrl+v",
            "CTRL + X",
            "Control+Z",
            "a+ctrl",
            "Ctrl+W",
            "Ctrl+Q",
            "CommandOrControl+Q",
            "CommandOrControl+W",
            "cmdorctrl+keyq",
            "KeyC+Ctrl",
            "Ctrl+Digit0",
        ] {
            assert_code(win(raw), ERR_RESERVED, raw);
            assert_code(mac(raw), ERR_RESERVED, raw);
        }
    }

    #[test]
    fn rejects_window_closing_and_switching_keys() {
        for raw in [
            "Alt+F4",
            "alt + f4",
            "F4+Alt",
            "Ctrl+F4",
            "Alt+Tab",
            "Alt+Shift+Tab",
            "Ctrl+Alt+Tab",
            "Alt+Escape",
            "Ctrl+Escape",
            "Ctrl+Alt+End",
        ] {
            assert_code(win(raw), ERR_INVALID, raw);
            assert_code(mac(raw), ERR_INVALID, raw);
        }
    }

    #[test]
    fn rejects_every_spelling_of_the_windows_key() {
        for name in ["Win", "WINDOWS", "Super", "meta", "Cmd", "Command"] {
            for raw in [format!("{name}+A"), format!("Ctrl+{name}+A"), format!("A+Shift+{name}")] {
                assert_code(win(&raw), ERR_RESERVED, &raw);
            }
        }
    }

    #[test]
    fn rejects_macos_session_and_screenshot_shortcuts() {
        for raw in [
            "Cmd+Alt+Shift+Q",
            "Cmd+Ctrl+Shift+3",
            "Cmd+Ctrl+Shift+4",
            "Cmd+Ctrl+Shift+5",
            "Cmd+Ctrl+D",
            "Cmd+Alt+D",
            "Ctrl+Alt+Space",
        ] {
            assert_code(mac(raw), ERR_RESERVED, raw);
        }
        // The same keys mean nothing special elsewhere.
        for raw in ["Ctrl+Alt+Shift+Q", "Ctrl+Alt+D", "Ctrl+Alt+Space"] {
            assert!(win(raw).is_ok(), "{raw}");
        }
    }

    #[test]
    fn rejects_more_than_one_key() {
        for raw in [
            "Ctrl+Shift+A+A",
            "Ctrl+A+Shift+B",
            "A+B",
            "Ctrl+Alt+1+2",
            "Ctrl+Shift+Space+A",
        ] {
            assert_code(win(raw), ERR_INVALID, raw);
            assert_code(mac(raw), ERR_INVALID, raw);
        }
    }

    #[test]
    fn rejects_empty_parts_and_other_separators() {
        for raw in [
            "++",
            "+++",
            "Ctrl+ +A",
            "+Ctrl+Shift+A",
            "Ctrl+Shift+A+",
            "Ctrl-Shift-A",
            "Ctrl,Shift,A",
            "Ctrl Shift+A",
            "C trl+Shift+A",
        ] {
            assert_code(win(raw), ERR_INVALID, raw);
            assert_code(mac(raw), ERR_INVALID, raw);
        }
    }

    #[test]
    fn rejects_malformed_key_codes() {
        for raw in [
            "Ctrl+Shift+KeyAA",
            "Ctrl+Shift+KeyKeyA",
            "Ctrl+Shift+Digit",
            "Ctrl+Shift+Digit10",
            "Ctrl+Shift+Numpad1",
            "Ctrl+Shift+Key A",
            "Ctrl+Shift+KeySpace",
            "Ctrl+Shift+10",
            "Ctrl+Shift+0x41",
        ] {
            assert_code(win(raw), ERR_INVALID, raw);
            assert_code(mac(raw), ERR_INVALID, raw);
        }
    }

    #[test]
    fn limits_the_length_in_bytes() {
        let shortcut = "Ctrl+Shift+A";
        let padded = |len: usize| format!("{}{shortcut}", " ".repeat(len - shortcut.len()));
        assert_eq!(win(&padded(MAX_SHORTCUT_LEN)).as_deref(), Ok("CommandOrControl+Shift+A"));
        assert_code(win(&padded(MAX_SHORTCUT_LEN + 1)), ERR_INVALID, "one byte over");
        assert_code(win(&"Ctrl+".repeat(100_000)), ERR_INVALID, "huge");
    }

    #[test]
    fn every_order_of_the_parts_gives_the_same_canonical_form() {
        let parts = ["ctrl", "ALT", "Shift", "k"];
        let mut orders = 0;
        for a in 0..4 {
            for b in 0..4 {
                for c in 0..4 {
                    for d in 0..4 {
                        if (1 << a | 1 << b | 1 << c | 1 << d) != 0b1111 {
                            continue;
                        }
                        orders += 1;
                        let raw = [parts[a], parts[b], parts[c], parts[d]].join(" + ");
                        assert_eq!(win(&raw).as_deref(), Ok("CommandOrControl+Alt+Shift+K"), "{raw}");
                        assert_eq!(mac(&raw).as_deref(), Ok("Control+Alt+Shift+K"), "{raw}");
                    }
                }
            }
        }
        assert_eq!(orders, 24);
    }

    #[test]
    fn every_accepted_combination_is_canonical_in_any_case() {
        for raw in combinations(&["CommandOrControl", "Control", "Alt", "Shift"]) {
            for macos in [false, true] {
                let Ok(canonical) = validate_for(&raw, macos) else { continue };
                for spelling in [canonical.clone(), raw.to_lowercase(), raw.to_uppercase(), raw.replace('+', "  +  ")] {
                    assert_eq!(validate_for(&spelling, macos).as_deref(), Ok(canonical.as_str()), "{spelling}");
                }
            }
        }
    }

    #[test]
    fn every_accepted_combination_is_a_distinct_plugin_shortcut() {
        use tauri_plugin_global_shortcut::Shortcut;

        let accepted: Vec<String> = combinations(&["CommandOrControl", "Alt", "Shift"])
            .iter()
            .filter_map(|raw| validate_global_shortcut(raw).ok())
            .collect();
        let ids: std::collections::HashSet<u32> =
            accepted.iter().map(|s| s.parse::<Shortcut>().expect(s).id()).collect();
        assert!(!accepted.is_empty());
        assert_eq!(ids.len(), accepted.len());
    }

    #[test]
    fn only_a_missing_or_blank_request_clears_the_shortcut() {
        for raw in [None, Some(""), Some("   ")] {
            assert_eq!(requested_shortcut(raw), Ok(None), "{raw:?}");
        }
        assert_eq!(requested_shortcut(Some("shift+alt+a")), Ok(Some("Alt+Shift+A".into())));
        for raw in ["\n", "\t \r\n", "\0", "\u{a0}", "\u{3000}", "\u{200b}", "+"] {
            let err = requested_shortcut(Some(raw)).expect_err(raw);
            assert!(err.starts_with("shortcut_invalid: "), "{raw:?} gave {err}");
        }
    }

    #[test]
    fn no_error_echoes_the_input_or_spans_lines() {
        for raw in ["Ctrl+EVIL", "EVIL+Shift+A", "EVIL", "Ctrl+Shift+A+EVIL", "EVIL\nEVIL"] {
            let err = win(raw).unwrap_err();
            assert!(!err.contains("EVIL") && !err.contains('\n'), "{raw:?} gave {err}");
        }
    }

    /// Records calls and refuses to register the shortcuts in `taken`.
    #[derive(Default)]
    struct FakeRegistrar {
        taken: Vec<&'static str>,
        stuck: bool,
        calls: RefCell<Vec<String>>,
    }

    impl Registrar for FakeRegistrar {
        fn register(&self, shortcut: &str) -> Result<(), String> {
            self.calls.borrow_mut().push(format!("+{shortcut}"));
            if self.taken.contains(&shortcut) { Err("taken".into()) } else { Ok(()) }
        }
        fn unregister(&self, shortcut: &str) -> Result<(), String> {
            self.calls.borrow_mut().push(format!("-{shortcut}"));
            if self.stuck { Err("stuck".into()) } else { Ok(()) }
        }
    }

    #[test]
    fn swapping_unregisters_the_old_shortcut_first() {
        let fake = FakeRegistrar::default();
        let mut current = None;
        assert_eq!(swap_shortcut(&fake, &mut current, Some("A".into())), Ok(Some("A".into())));
        assert_eq!(swap_shortcut(&fake, &mut current, Some("B".into())), Ok(Some("B".into())));
        assert_eq!(current.as_deref(), Some("B"));
        assert_eq!(*fake.calls.borrow(), ["+A", "-A", "+B"]);
    }

    #[test]
    fn setting_the_same_shortcut_again_does_nothing() {
        let fake = FakeRegistrar::default();
        let mut current = Some("A".to_string());
        assert_eq!(swap_shortcut(&fake, &mut current, Some("A".into())), Ok(Some("A".into())));
        assert!(fake.calls.borrow().is_empty());
    }

    #[test]
    fn clearing_unregisters_and_is_idempotent() {
        let fake = FakeRegistrar::default();
        let mut current = Some("A".to_string());
        assert_eq!(swap_shortcut(&fake, &mut current, None), Ok(None));
        assert_eq!(swap_shortcut(&fake, &mut current, None), Ok(None));
        assert_eq!(current, None);
        assert_eq!(*fake.calls.borrow(), ["-A"]);
    }

    #[test]
    fn a_refused_shortcut_restores_the_previous_one() {
        let fake = FakeRegistrar { taken: vec!["B"], ..Default::default() };
        let mut current = Some("A".to_string());
        assert_eq!(swap_shortcut(&fake, &mut current, Some("B".into())), Err("taken".into()));
        assert_eq!(current.as_deref(), Some("A"));
        assert_eq!(*fake.calls.borrow(), ["-A", "+B", "+A"]);
    }

    #[test]
    fn a_failed_restore_reports_no_shortcut() {
        let fake = FakeRegistrar { taken: vec!["A", "B"], ..Default::default() };
        let mut current = Some("A".to_string());
        assert!(swap_shortcut(&fake, &mut current, Some("B".into())).is_err());
        assert_eq!(current, None);
    }

    #[test]
    fn a_failed_unregister_keeps_the_old_shortcut() {
        let fake = FakeRegistrar { stuck: true, ..Default::default() };
        let mut current = Some("A".to_string());
        assert!(swap_shortcut(&fake, &mut current, Some("B".into())).is_err());
        assert_eq!(current.as_deref(), Some("A"));
        assert_eq!(*fake.calls.borrow(), ["-A"]);
    }

    #[test]
    fn plugin_errors_get_a_code() {
        use tauri_plugin_global_shortcut::Error;

        let taken = describe_plugin_error(&Error::GlobalHotkey("HotKey already registered: x".into()));
        assert!(taken.starts_with("shortcut_in_use: "), "{taken}");
        let other = describe_plugin_error(&Error::GlobalHotkey("access denied".into()));
        assert!(other.starts_with("shortcut_failed: ") && other.contains("access denied"), "{other}");
    }

    #[test]
    fn toggles_only_a_window_that_is_in_front() {
        assert_eq!(toggle_action(true, false, true, true), ToggleAction::Hide);
        assert_eq!(toggle_action(true, false, false, true), ToggleAction::Show);
        assert_eq!(toggle_action(false, false, true, true), ToggleAction::Show);
        assert_eq!(toggle_action(true, true, true, true), ToggleAction::Show);
    }

    #[test]
    fn minimizes_when_there_is_no_tray() {
        assert_eq!(toggle_action(true, false, true, false), ToggleAction::Minimize);
        assert_eq!(toggle_action(false, false, false, false), ToggleAction::Show);
    }
}
