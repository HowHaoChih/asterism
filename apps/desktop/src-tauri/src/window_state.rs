//! Main window geometry persistence (`<app_data_dir>/window-state.json`).
//!
//! Units: everything stored here is in physical pixels of the virtual desktop. Positions come
//! from `outer_position()` and go back through `set_position(Physical…)`; sizes come from
//! `inner_size()` and go back through `set_size(Physical…)`. `available_monitors()` reports
//! work areas in the same physical coordinates, so windows and monitors compare directly and
//! monitors left of or above the primary one legitimately have negative coordinates. Only the
//! minimum size and the title bar margins are logical; they are scaled by the target monitor.
//!
//! Restored geometry is always passed through [`clamp_geometry_to_monitors`] so a window saved on a monitor that has since been unplugged (or a
//! damaged file) can never leave the window invisible or unusably small.

use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{Manager, PhysicalPosition, PhysicalSize, WindowEvent};

use crate::storage::atomic_write;

pub const MAIN_WINDOW_LABEL: &str = "main";
pub(crate) const STATE_FILE: &str = "window-state.json";
/// Minimum size in logical pixels; mirrors `minWidth` / `minHeight` in `tauri.conf.json`.
const MIN_WIDTH: u32 = 960;
const MIN_HEIGHT: u32 = 640;
/// A larger state file is not ours and is ignored without being read in full.
const MAX_STATE_BYTES: u64 = 8 * 1024;
/// Windows parks minimised windows at (-32000, -32000).
const MINIMIZED_COORDINATE: i32 = -32_000;
/// Absolute upper bound for a stored size, whatever the monitors say.
const MAX_DIMENSION: u32 = 16_384;
/// Logical pixels of title bar that must stay on a monitor so the window can be dragged.
const GRAB_WIDTH: f64 = 120.0;
const GRAB_HEIGHT: f64 = 40.0;
/// Tolerance above a monitor's top edge (invisible resize borders report small negatives).
const TOP_SLACK: f64 = 8.0;
const SAVE_DEBOUNCE: Duration = Duration::from_millis(500);

/// Persisted geometry, in physical pixels. `width` and `height` are the normal (not maximised)
/// bounds whenever those are known.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct WindowGeometry {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    #[serde(default)]
    pub maximized: bool,
}

impl WindowGeometry {
    fn right(&self) -> i64 {
        i64::from(self.x) + i64::from(self.width)
    }

    fn bottom(&self) -> i64 {
        i64::from(self.y) + i64::from(self.height)
    }
}

/// The usable (work) area of one monitor, in physical pixels.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct MonitorRect {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub scale_factor: f64,
}

impl MonitorRect {
    fn scaled(&self, logical: f64) -> i64 {
        let scale = if self.scale_factor.is_finite() && (0.5..=8.0).contains(&self.scale_factor) {
            self.scale_factor
        } else {
            1.0
        };
        (logical * scale).round() as i64
    }

    fn right(&self) -> i64 {
        i64::from(self.x) + i64::from(self.width)
    }

    fn bottom(&self) -> i64 {
        i64::from(self.y) + i64::from(self.height)
    }

    fn visible_width(&self, window: &WindowGeometry) -> i64 {
        (window.right().min(self.right()) - i64::from(window.x.max(self.x))).max(0)
    }

    fn overlap_area(&self, window: &WindowGeometry) -> i64 {
        let height = window.bottom().min(self.bottom()) - i64::from(window.y.max(self.y));
        self.visible_width(window) * height.max(0)
    }

    fn title_bar_reachable(&self, window: &WindowGeometry) -> bool {
        let top = i64::from(window.y);
        self.visible_width(window) >= self.scaled(GRAB_WIDTH)
            && top >= i64::from(self.y) - self.scaled(TOP_SLACK)
            && top <= self.bottom() - self.scaled(GRAB_HEIGHT)
    }
}

fn to_coordinate(value: i64) -> i32 {
    value.clamp(i64::from(i32::MIN), i64::from(i32::MAX)) as i32
}

/// Makes a stored geometry safe to apply. `monitors[0]` must be the primary monitor.
/// `min_w` and `min_h` are logical pixels, scaled by the target monitor's scale factor.
///
/// - Size is kept between the minimum window size and the target monitor's work area (the
///   minimum wins on monitors smaller than it).
/// - A position whose title bar can be grabbed on any monitor is kept, negative or not.
/// - A partly visible window that cannot be grabbed is pulled inside the monitor it overlaps.
/// - A window on no monitor at all is centred on the primary one.
pub fn clamp_geometry_to_monitors(
    saved: &WindowGeometry,
    monitors: &[MonitorRect],
    min_w: u32,
    min_h: u32,
) -> WindowGeometry {
    let mut next = WindowGeometry {
        width: saved.width.min(MAX_DIMENSION),
        height: saved.height.min(MAX_DIMENSION),
        ..*saved
    };

    let Some(primary) = monitors.first() else {
        next.width = next.width.max(min_w);
        next.height = next.height.max(min_h);
        next.x = 0;
        next.y = 0;
        return next;
    };

    let mut target = primary;
    let mut best = 0;
    for monitor in monitors {
        let area = monitor.overlap_area(&next);
        if area > best {
            best = area;
            target = monitor;
        }
    }

    let min_w = target.scaled(f64::from(min_w)) as u32;
    let min_h = target.scaled(f64::from(min_h)) as u32;
    next.width = next.width.clamp(min_w, target.width.max(min_w));
    next.height = next.height.clamp(min_h, target.height.max(min_h));

    if monitors.iter().any(|m| m.title_bar_reachable(&next)) {
        return next;
    }

    let free_w = i64::from(target.width.saturating_sub(next.width));
    let free_h = i64::from(target.height.saturating_sub(next.height));
    let (left, top) = (i64::from(target.x), i64::from(target.y));
    let (x, y) = if best > 0 {
        (i64::from(next.x).clamp(left, left + free_w), i64::from(next.y).clamp(top, top + free_h))
    } else {
        (left + free_w / 2, top + free_h / 2)
    };
    next.x = to_coordinate(x);
    next.y = to_coordinate(y);
    next
}

/// What the windowing system currently reports for the window.
#[derive(Debug, Clone, Copy, Default)]
pub struct WindowSnapshot {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub maximized: bool,
    pub minimized: bool,
    pub fullscreen: bool,
}

impl WindowSnapshot {
    /// Whether the reported bounds are real ones worth remembering. The parking position is
    /// checked as well because move events can arrive before the minimised flag is set.
    fn has_usable_bounds(&self) -> bool {
        !self.minimized
            && !self.fullscreen
            && self.width > 0
            && self.height > 0
            && self.x > MINIMIZED_COORDINATE
            && self.y > MINIMIZED_COORDINATE
    }
}

/// Folds a snapshot into the remembered state. Minimised and full-screen windows are ignored,
/// and a maximised window keeps the last normal bounds so un-maximising restores them.
pub fn merge_snapshot(previous: Option<WindowGeometry>, snap: WindowSnapshot) -> Option<WindowGeometry> {
    if !snap.has_usable_bounds() {
        return previous;
    }
    if snap.maximized {
        if let Some(previous) = previous {
            return Some(WindowGeometry { maximized: true, ..previous });
        }
    }
    Some(WindowGeometry {
        width: snap.width,
        height: snap.height,
        x: snap.x,
        y: snap.y,
        maximized: snap.maximized,
    })
}

/// Reads the stored geometry. A missing, unreadable, oversized, or malformed file
/// yields `None`.
pub fn load_window_state(dir: &Path) -> Option<WindowGeometry> {
    let mut bytes = Vec::new();
    let file = File::open(dir.join(STATE_FILE)).ok()?;
    file.take(MAX_STATE_BYTES + 1).read_to_end(&mut bytes).ok()?;
    if bytes.len() as u64 > MAX_STATE_BYTES {
        return None;
    }
    serde_json::from_slice(&bytes).ok()
}

/// Atomically writes the geometry (temp file, fsync, rename).
pub fn save_window_state(dir: &Path, state: &WindowGeometry) -> std::io::Result<()> {
    let bytes = serde_json::to_vec(state).map_err(std::io::Error::other)?;
    atomic_write(&dir.join(STATE_FILE), &bytes)
}

/// Managed state that remembers the latest geometry and writes it out.
pub struct WindowStateKeeper {
    dir: PathBuf,
    current: Mutex<Option<WindowGeometry>>,
    /// Bumped on every change; a delayed sample is only taken if no newer change arrived.
    generation: AtomicU64,
}

impl WindowStateKeeper {
    pub fn new(dir: PathBuf, initial: Option<WindowGeometry>) -> Self {
        Self { dir, current: Mutex::new(initial), generation: AtomicU64::new(0) }
    }

    fn lock(&self) -> MutexGuard<'_, Option<WindowGeometry>> {
        self.current.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Announces a change that will be sampled later, superseding any earlier announcement.
    pub fn touch(&self) -> u64 {
        self.generation.fetch_add(1, Ordering::SeqCst) + 1
    }

    pub fn is_latest(&self, generation: u64) -> bool {
        self.generation.load(Ordering::SeqCst) == generation
    }

    /// Records a snapshot. Pending delayed samples are superseded by it.
    pub fn observe(&self, snap: WindowSnapshot) {
        let mut current = self.lock();
        *current = merge_snapshot(*current, snap);
        self.touch();
    }

    /// Writes the latest geometry. The lock is held so writers never share the temp file.
    pub fn flush(&self) {
        let current = self.lock();
        if let Some(state) = current.as_ref() {
            if let Err(err) = save_window_state(&self.dir, state) {
                crate::log_warning(
                    "window",
                    "window_state_save_failed",
                    format_args!("could not save window state: {err}"),
                );
            }
        }
    }
}

fn snapshot<R: tauri::Runtime>(window: &tauri::Window<R>) -> Option<WindowSnapshot> {
    let position = window.outer_position().ok()?;
    let size = window.inner_size().ok()?;
    Some(WindowSnapshot {
        x: position.x,
        y: position.y,
        width: size.width,
        height: size.height,
        maximized: window.is_maximized().unwrap_or(false),
        minimized: window.is_minimized().unwrap_or(false),
        fullscreen: window.is_fullscreen().unwrap_or(false),
    })
}

fn monitor_rects(window: &tauri::WebviewWindow) -> Vec<MonitorRect> {
    let to_area = |m: &tauri::Monitor| {
        let area = m.work_area();
        MonitorRect {
            x: area.position.x,
            y: area.position.y,
            width: area.size.width,
            height: area.size.height,
            scale_factor: m.scale_factor(),
        }
    };
    let mut monitors: Vec<MonitorRect> =
        window.available_monitors().unwrap_or_default().iter().map(to_area).collect();
    if let Ok(Some(primary)) = window.primary_monitor() {
        let primary = to_area(&primary);
        monitors.retain(|m| *m != primary);
        monitors.insert(0, primary);
    }
    monitors
}

/// Samples the window and writes the result out. A hidden window is skipped: it was saved when
/// it was hidden, and some platforms report no position for it.
fn save_visible<R: tauri::Runtime>(window: &tauri::Window<R>, keeper: &WindowStateKeeper) {
    if window.is_visible().unwrap_or(false) {
        if let Some(snap) = snapshot(window) {
            keeper.observe(snap);
        }
    }
    keeper.flush();
}

/// Stores the current bounds as the ones Windows returns to when the window is un-maximised.
/// Maximising a hidden window only sets its style, so without this Windows would go back to the
/// bounds the window was created with.
#[cfg(target_os = "windows")]
fn remember_normal_bounds(window: &tauri::WebviewWindow) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetWindowPlacement, SetWindowPlacement, SW_HIDE, WINDOWPLACEMENT,
    };

    let Ok(hwnd) = window.hwnd() else { return };
    // SAFETY: `hwnd` belongs to a live window of this process, and `placement` is a plain C
    // struct whose `length` is set as both calls require.
    unsafe {
        let mut placement: WINDOWPLACEMENT = std::mem::zeroed();
        placement.length = std::mem::size_of::<WINDOWPLACEMENT>() as u32;
        if GetWindowPlacement(hwnd.0, &mut placement) != 0 {
            placement.showCmd = SW_HIDE as u32;
            SetWindowPlacement(hwnd.0, &placement);
        }
    }
}

/// Applies the stored geometry to the main window and starts tracking it. Without a stored
/// geometry the default bounds are remembered, so maximising first does not lose them.
pub fn restore(app: &tauri::App, dir: PathBuf) {
    let saved = load_window_state(&dir);
    let window = app.get_webview_window(MAIN_WINDOW_LABEL);
    let mut initial = None;
    if let (Some(window), Some(saved)) = (window.as_ref(), saved) {
        let monitors = monitor_rects(window);
        let next = clamp_geometry_to_monitors(&saved, &monitors, MIN_WIDTH, MIN_HEIGHT);
        // Position first: moving to a monitor with another DPI may rescale the size.
        if !monitors.is_empty() {
            let _ = window.set_position(PhysicalPosition::new(next.x, next.y));
        }
        let _ = window.set_size(PhysicalSize::new(next.width, next.height));
        if next.maximized {
            #[cfg(target_os = "windows")]
            remember_normal_bounds(window);
            let _ = window.maximize();
        }
        initial = Some(next);
    } else if let Some(snap) = window.as_ref().and_then(|w| snapshot(&w.as_ref().window())) {
        initial = merge_snapshot(None, snap);
    }
    app.manage(WindowStateKeeper::new(dir, initial));
}

/// Saves the geometry when the app is asked to exit.
pub fn save_on_exit(app: &tauri::AppHandle) {
    let Some(keeper) = app.try_state::<WindowStateKeeper>() else { return };
    match app.get_webview_window(MAIN_WINDOW_LABEL) {
        Some(window) => save_visible(&window.as_ref().window(), &keeper),
        None => keeper.flush(),
    }
}

/// Window event hook: debounced save on move/resize, immediate save on close.
///
/// Moves and resizes are sampled only once they settle. Windows reports the move to the
/// maximised or minimised position before the matching flag is set, so an immediate sample
/// would replace the normal bounds.
pub fn on_window_event(window: &tauri::Window, event: &WindowEvent) {
    if window.label() != MAIN_WINDOW_LABEL {
        return;
    }
    let Some(keeper) = window.try_state::<WindowStateKeeper>() else { return };
    match event {
        WindowEvent::CloseRequested { .. } => save_visible(window, &keeper),
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
            let generation = keeper.touch();
            let window = window.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(SAVE_DEBOUNCE).await;
                if let Some(keeper) = window.try_state::<WindowStateKeeper>() {
                    if keeper.is_latest(generation) {
                        save_visible(&window, &keeper);
                    }
                }
            });
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    const PRIMARY: MonitorRect = monitor(0, 0, 1920, 1040, 1.0);
    const RIGHT: MonitorRect = monitor(1920, 0, 2560, 1400, 1.0);
    const LEFT: MonitorRect = monitor(-1920, 0, 1920, 1040, 1.0);
    const ABOVE: MonitorRect = monitor(0, -1080, 1920, 1040, 1.0);

    const fn monitor(x: i32, y: i32, width: u32, height: u32, scale_factor: f64) -> MonitorRect {
        MonitorRect { x, y, width, height, scale_factor }
    }

    const fn geometry(x: i32, y: i32, width: u32, height: u32) -> WindowGeometry {
        WindowGeometry { x, y, width, height, maximized: false }
    }

    fn clamp(saved: WindowGeometry, monitors: &[MonitorRect]) -> WindowGeometry {
        clamp_geometry_to_monitors(&saved, monitors, MIN_WIDTH, MIN_HEIGHT)
    }

    fn snap(x: i32, y: i32, width: u32, height: u32) -> WindowSnapshot {
        WindowSnapshot { x, y, width, height, ..Default::default() }
    }

    fn load_text(text: &str) -> Option<WindowGeometry> {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join(STATE_FILE), text).unwrap();
        load_window_state(dir.path())
    }

    // --- Clamping: position ---

    #[test]
    fn keeps_a_visible_window_on_a_single_monitor() {
        let saved = geometry(100, 80, 1360, 880);
        assert_eq!(clamp(saved, &[PRIMARY]), saved);
    }

    #[test]
    fn keeps_a_window_on_the_right_monitor() {
        let saved = geometry(2200, 100, 1600, 900);
        assert_eq!(clamp(saved, &[PRIMARY, RIGHT]), saved);
    }

    #[test]
    fn keeps_negative_coordinates_on_a_left_monitor() {
        let saved = geometry(-1800, 60, 1360, 880);
        assert_eq!(clamp(saved, &[PRIMARY, LEFT]), saved);
    }

    #[test]
    fn keeps_negative_coordinates_on_a_monitor_above() {
        let saved = geometry(200, -1000, 1360, 880);
        assert_eq!(clamp(saved, &[PRIMARY, ABOVE]), saved);
    }

    #[test]
    fn keeps_a_window_spanning_two_monitors() {
        let saved = geometry(-600, 60, 1360, 880);
        assert_eq!(clamp(saved, &[PRIMARY, LEFT]), saved);
    }

    #[test]
    fn keeps_the_small_negative_offset_of_invisible_borders() {
        let saved = geometry(-7, -7, 1360, 880);
        assert_eq!(clamp(saved, &[PRIMARY]), saved);
    }

    #[test]
    fn recentres_when_the_right_monitor_is_unplugged() {
        let next = clamp(geometry(2560, 200, 1600, 900), &[PRIMARY]);
        assert_eq!(next, geometry(160, 70, 1600, 900));
    }

    #[test]
    fn recentres_when_the_left_monitor_is_unplugged() {
        let next = clamp(geometry(-1800, 60, 1600, 900), &[PRIMARY]);
        assert_eq!(next, geometry(160, 70, 1600, 900));
    }

    #[test]
    fn recentring_uses_the_primary_work_area_origin() {
        // A 60px taskbar on the left and a 40px menu bar on top.
        let primary = monitor(60, 40, 1860, 1040, 1.0);
        let next = clamp(geometry(9000, 9000, 1000, 700), &[primary, RIGHT]);
        assert_eq!(next, geometry(490, 210, 1000, 700));
    }

    #[test]
    fn recentring_keeps_the_maximized_flag() {
        let saved = WindowGeometry { maximized: true, ..geometry(2560, 0, 1600, 900) };
        let next = clamp(saved, &[PRIMARY]);
        assert_eq!(next, WindowGeometry { maximized: true, ..geometry(160, 70, 1600, 900) });
    }

    #[test]
    fn a_stored_parking_position_is_recentred() {
        let next = clamp(geometry(-32_000, -32_000, 1360, 880), &[PRIMARY, LEFT]);
        assert_eq!(next, geometry(280, 80, 1360, 880));
    }

    #[test]
    fn pulls_back_a_window_with_only_a_sliver_visible() {
        let next = clamp(geometry(1900, 100, 1000, 700), &[PRIMARY]);
        assert_eq!(next, geometry(920, 100, 1000, 700));
    }

    #[test]
    fn pulls_back_a_title_bar_above_the_top_edge() {
        let next = clamp(geometry(100, -300, 1000, 700), &[PRIMARY]);
        assert_eq!(next, geometry(100, 0, 1000, 700));
    }

    #[test]
    fn pulls_back_a_title_bar_below_the_work_area() {
        let next = clamp(geometry(100, 1030, 1000, 700), &[PRIMARY]);
        assert_eq!(next, geometry(100, 340, 1000, 700));
    }

    // --- Clamping: size ---

    #[test]
    fn grows_a_tiny_window_to_the_minimum() {
        assert_eq!(clamp(geometry(10, 10, 3, 0), &[PRIMARY]), geometry(10, 10, 960, 640));
    }

    #[test]
    fn honours_the_minimum_passed_by_the_caller() {
        let next = clamp_geometry_to_monitors(&geometry(10, 10, 1, 1), &[PRIMARY], 500, 400);
        assert_eq!(next, geometry(10, 10, 500, 400));
    }

    #[test]
    fn shrinks_an_oversized_window_to_the_work_area() {
        assert_eq!(clamp(geometry(0, 0, 5000, 4000), &[PRIMARY]), geometry(0, 0, 1920, 1040));
    }

    #[test]
    fn size_is_limited_by_the_monitor_the_window_is_on() {
        let next = clamp(geometry(1920, 0, 5000, 4000), &[PRIMARY, RIGHT]);
        assert_eq!(next, geometry(1920, 0, 2560, 1400));
    }

    #[test]
    fn extreme_values_do_not_overflow() {
        for (x, y) in [(i32::MIN, i32::MAX), (i32::MAX, i32::MIN), (i32::MAX, i32::MAX)] {
            let next = clamp(geometry(x, y, u32::MAX, u32::MAX), &[PRIMARY]);
            assert_eq!(next, geometry(0, 0, 1920, 1040));
        }
    }

    #[test]
    fn minimum_size_follows_the_scale_factor() {
        let hidpi = monitor(0, 0, 2880, 1700, 1.5);
        assert_eq!(clamp(geometry(0, 0, 100, 100), &[hidpi]), geometry(0, 0, 1440, 960));
    }

    #[test]
    fn an_invalid_scale_factor_counts_as_one() {
        for scale in [0.0, -2.0, f64::NAN, f64::INFINITY] {
            let odd = monitor(0, 0, 1920, 1040, scale);
            assert_eq!(clamp(geometry(0, 0, 1, 1), &[odd]), geometry(0, 0, 960, 640));
        }
    }

    #[test]
    fn minimum_size_wins_on_a_smaller_monitor() {
        let small = monitor(0, 0, 800, 560, 1.0);
        assert_eq!(clamp(geometry(0, 0, 1360, 880), &[small]), geometry(0, 0, 960, 640));
    }

    #[test]
    fn works_without_monitor_information() {
        assert_eq!(clamp(geometry(5000, -5000, 1, 1), &[]), geometry(0, 0, 960, 640));
    }

    #[test]
    fn clamping_twice_changes_nothing() {
        for saved in [geometry(2560, 200, 9000, 10), geometry(1900, 1030, 1000, 700)] {
            let once = clamp(saved, &[PRIMARY, LEFT]);
            assert_eq!(clamp(once, &[PRIMARY, LEFT]), once);
        }
    }

    #[test]
    fn minimum_size_matches_the_tauri_config() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let window = &config["app"]["windows"][0];
        assert_eq!(window["label"], MAIN_WINDOW_LABEL);
        assert_eq!(window["minWidth"], MIN_WIDTH);
        assert_eq!(window["minHeight"], MIN_HEIGHT);
    }

    // --- Snapshots ---

    #[test]
    fn a_minimised_snapshot_keeps_the_previous_bounds() {
        let normal = geometry(40, 50, 1200, 800);
        let minimised = WindowSnapshot { minimized: true, ..snap(10, 10, 1000, 700) };
        assert_eq!(merge_snapshot(Some(normal), minimised), Some(normal));
    }

    #[test]
    fn the_windows_parking_position_is_ignored_without_the_minimised_flag() {
        let normal = geometry(40, 50, 1200, 800);
        let parked = snap(-32_000, -32_000, 160, 28);
        assert_eq!(merge_snapshot(Some(normal), parked), Some(normal));
        assert_eq!(merge_snapshot(None, parked), None);
        let maximised = WindowSnapshot { maximized: true, ..parked };
        assert_eq!(merge_snapshot(Some(normal), maximised), Some(normal));
    }

    #[test]
    fn full_screen_and_empty_snapshots_are_ignored() {
        let normal = geometry(40, 50, 1200, 800);
        let full = WindowSnapshot { fullscreen: true, ..snap(0, 0, 1920, 1080) };
        for ignored in [full, snap(0, 0, 0, 700), snap(0, 0, 1000, 0)] {
            assert_eq!(merge_snapshot(Some(normal), ignored), Some(normal));
        }
    }

    #[test]
    fn a_maximised_snapshot_keeps_the_normal_bounds() {
        let normal = geometry(40, 50, 1200, 800);
        let max = WindowSnapshot { maximized: true, ..snap(-8, -8, 1936, 1056) };
        let expected = WindowGeometry { maximized: true, ..normal };
        assert_eq!(merge_snapshot(Some(normal), max), Some(expected));
    }

    #[test]
    fn a_normal_snapshot_replaces_the_previous_bounds() {
        let previous = WindowGeometry { maximized: true, ..geometry(40, 50, 1200, 800) };
        let next = merge_snapshot(Some(previous), snap(-1500, 2, 1000, 700));
        assert_eq!(next, Some(geometry(-1500, 2, 1000, 700)));
    }

    // --- File ---

    #[test]
    fn a_missing_file_loads_as_none() {
        assert_eq!(load_window_state(tempfile::tempdir().unwrap().path()), None);
    }

    #[test]
    fn malformed_files_load_as_none() {
        for bad in [
            "",
            "{not json",
            "[]",
            r#"{"width":"wide"}"#,
            r#"{"width":1200}"#,
            r#"{"x":1,"y":2,"width":-1,"height":700}"#,
            r#"{"x":99999999999,"y":2,"width":1000,"height":700}"#,
        ] {
            assert_eq!(load_text(bad), None, "{bad}");
        }
    }

    #[test]
    fn a_file_without_the_maximized_field_still_loads() {
        let loaded = load_text(r#"{"width":1200,"height":800,"x":-1500,"y":20}"#);
        assert_eq!(loaded, Some(geometry(-1500, 20, 1200, 800)));
    }

    #[test]
    fn files_over_the_size_limit_are_ignored() {
        let json = serde_json::to_string(&geometry(1, 2, 1000, 700)).unwrap();
        let limit = MAX_STATE_BYTES as usize;
        assert_eq!(load_text(&format!("{json:<limit$}")), Some(geometry(1, 2, 1000, 700)));
        let over = limit + 1;
        assert_eq!(load_text(&format!("{json:<over$}")), None);
    }

    #[test]
    fn save_and_load_roundtrip_without_leftovers() {
        let dir = tempfile::tempdir().unwrap();
        let nested = dir.path().join("not-yet-created");
        let second = WindowGeometry { maximized: true, ..geometry(5, 6, 1300, 820) };
        save_window_state(&nested, &geometry(-1500, 20, 1200, 800)).unwrap();
        save_window_state(&nested, &second).unwrap();
        assert_eq!(load_window_state(&nested), Some(second));
        let names: Vec<_> = fs::read_dir(&nested)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(names, vec![STATE_FILE.to_string()]);
    }

    #[test]
    fn saving_leaves_other_documents_alone() {
        let dir = tempfile::tempdir().unwrap();
        let user_data = dir.path().join("state.json");
        fs::write(&user_data, "user data").unwrap();
        save_window_state(dir.path(), &geometry(1, 2, 1000, 700)).unwrap();
        assert_eq!(fs::read_to_string(user_data).unwrap(), "user data");
    }

    // --- Keeper ---

    #[test]
    fn keeper_supersedes_pending_samples() {
        let dir = tempfile::tempdir().unwrap();
        let keeper = WindowStateKeeper::new(dir.path().to_path_buf(), None);
        let stale = keeper.touch();
        let latest = keeper.touch();
        assert!(!keeper.is_latest(stale));
        assert!(keeper.is_latest(latest));
        // An immediate save on close makes the pending sample redundant.
        keeper.observe(snap(2, 0, 1000, 700));
        assert!(!keeper.is_latest(latest));
        keeper.flush();
        assert_eq!(load_window_state(dir.path()).map(|g| g.x), Some(2));
    }

    #[test]
    fn keeper_never_writes_the_parking_position() {
        let dir = tempfile::tempdir().unwrap();
        let normal = geometry(40, 50, 1200, 800);
        let keeper = WindowStateKeeper::new(dir.path().to_path_buf(), Some(normal));
        keeper.observe(snap(-32_000, -32_000, 160, 28));
        keeper.flush();
        assert_eq!(load_window_state(dir.path()), Some(normal));
    }

    #[test]
    fn keeper_writes_nothing_before_the_first_usable_snapshot() {
        let dir = tempfile::tempdir().unwrap();
        let keeper = WindowStateKeeper::new(dir.path().to_path_buf(), None);
        keeper.flush();
        assert!(!dir.path().join(STATE_FILE).exists());
    }
}
