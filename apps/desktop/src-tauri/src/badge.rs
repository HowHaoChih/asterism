//! Window title carrying the unread signal count (`desktop_set_window_badge`).

const APP_TITLE: &str = "Asterism";
/// Larger counts are shown as `999+`.
const MAX_SHOWN: u32 = 999;

/// `Asterism` when there is nothing unread, otherwise `Asterism (N new)`.
pub fn format_window_title(count: u32) -> String {
    match count {
        0 => APP_TITLE.to_string(),
        n if n > MAX_SHOWN => format!("{APP_TITLE} ({MAX_SHOWN}+ new)"),
        n => format!("{APP_TITLE} ({n} new)"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_the_window_title() {
        assert_eq!(format_window_title(0), "Asterism");
        assert_eq!(format_window_title(1), "Asterism (1 new)");
        assert_eq!(format_window_title(5), "Asterism (5 new)");
        assert_eq!(format_window_title(999), "Asterism (999 new)");
        assert_eq!(format_window_title(u32::MAX), "Asterism (999+ new)");
    }
}
