//! Monochrome constellation mask for the macOS menu bar. AppKit supplies the tint.

use tauri::image::Image;

const MASK: [&[u8; 18]; 18] = [
    b"..................",
    b"..................",
    b"........+.........",
    b"........#.........",
    b".......+#+........",
    b".....+#####.....+.",
    b".......+#+.....+#+",
    b"........#.......+.",
    b"........+.........",
    b"....+.............",
    b"...+#+.......+....",
    b"..+###+......#....",
    b"...+#+......+#+...",
    b"....+......#####..",
    b"............+#+...",
    b".............#....",
    b".............+....",
    b"..................",
];

pub(super) fn icon() -> Image<'static> {
    let rgba = MASK
        .iter()
        .flat_map(|row| row.iter())
        .flat_map(|pixel| {
            [
                0,
                0,
                0,
                match pixel {
                    b'#' => 255,
                    b'+' => 128,
                    _ => 0,
                },
            ]
        })
        .collect();
    Image::new_owned(rgba, 18, 18)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn template_uses_only_black_and_alpha() {
        let icon = icon();
        assert_eq!((icon.width(), icon.height()), (18, 18));
        let (pixels, remainder) = icon.rgba().as_chunks::<4>();
        assert!(remainder.is_empty());
        assert_eq!(pixels.len(), 18 * 18);
        assert!(pixels.iter().all(|pixel| pixel[..3] == [0, 0, 0]));
        for alpha in [0, 128, 255] {
            assert!(pixels.iter().any(|pixel| pixel[3] == alpha));
        }
    }
}
