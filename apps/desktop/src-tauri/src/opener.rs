//! Opening web links in the user's default browser.
//!
//! The webview never hands a URL to a shell. [`validate_external_open_url`] accepts only plain
//! `http`/`https` URLs to public hosts, and the normalized result goes to `tauri-plugin-opener`'s
//! OS launcher or mobile intent. The webview receives no `opener:*` permissions and the plugin
//! script is disabled.
//!
//! Hosts are checked as written, without a DNS lookup: the browser resolves the name again, so an
//! answer seen here would prove nothing. A public name that points at a private address is left to
//! the browser's own protections.

use std::net::{Ipv4Addr, Ipv6Addr};

use tauri_plugin_opener::OpenerExt;
use url::{Host, Url};

use crate::diagnostics;
use crate::security::is_private_or_metadata_host;

/// Longest URL forwarded to the OS launcher, before and after normalization.
const MAX_URL_LEN: usize = 4096;

/// The Vite dev server (`devUrl` in `tauri.conf.json`), the only local page that may be opened.
const DEV_SERVER_PORT: u16 = 5173;

/// Domain suffixes used inside private networks and never delegated on the public internet.
const PRIVATE_SUFFIXES: &[&str] =
    &["localdomain", "lan", "home", "corp", "intranet", "private", "home.arpa"];

/// Returns the parsed URL if `raw` is safe to hand to the system browser.
///
/// Refuses:
/// - anything that is not written as `http://host` or `https://host` (so no `file:`,
///   `javascript:`, `data:`, custom app schemes, `mailto:`, drive or UNC paths);
/// - whitespace, control and invisible characters and backslashes, which the URL parser would
///   silently strip or rewrite, so the opened link would differ from the one that was shown;
/// - user info, even when empty, and percent-encoded hosts;
/// - loopback, private, link-local and cloud metadata hosts, and names that only resolve inside
///   a private network. Debug builds may open the Vite dev server.
pub fn validate_external_open_url(raw: &str) -> Result<Url, String> {
    validate_for(raw, cfg!(any(debug_assertions, test)))
}

fn validate_for(raw: &str, allow_dev_server: bool) -> Result<Url, String> {
    if raw.is_empty() {
        return Err("Empty URL.".to_string());
    }
    if raw.len() > MAX_URL_LEN {
        return Err("URL is too long.".to_string());
    }
    if raw.chars().any(|c| c.is_control() || c.is_whitespace() || is_invisible(c)) {
        return Err("URL contains whitespace, control or invisible characters.".to_string());
    }
    if raw.contains('\\') {
        return Err("URL contains a backslash.".to_string());
    }
    let url = Url::parse(raw).map_err(|e| format!("Invalid URL: {e}"))?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err("Only http and https links can be opened.".to_string());
    }
    // The parser also accepts `https:host` and `https:///host`, and drops an empty `@`.
    let authority = raw_authority(raw).ok_or("URL has no host.")?;
    if authority.contains('@') || !url.username().is_empty() || url.password().is_some() {
        return Err("URLs with embedded credentials are not allowed.".to_string());
    }
    if authority.contains('%') {
        return Err("URL has an encoded host.".to_string());
    }
    if !is_public_host(&url) && !(allow_dev_server && is_dev_server(&url)) {
        return Err("Links to local or private network addresses are not allowed.".to_string());
    }
    if url.as_str().len() > MAX_URL_LEN {
        return Err("URL is too long.".to_string());
    }
    Ok(url)
}

/// The text between `scheme://` and the path, or `None` if it is missing or empty.
fn raw_authority(raw: &str) -> Option<&str> {
    let (_, rest) = raw.split_once(':')?;
    rest.strip_prefix("//")?.split(['/', '?', '#']).next().filter(|a| !a.is_empty())
}

/// Characters that render as nothing or reorder the text around them. Host names lose them
/// during normalization.
pub(crate) fn is_invisible(c: char) -> bool {
    matches!(c,
        '\u{ad}' | '\u{34f}' | '\u{61c}' | '\u{115f}'..='\u{1160}' | '\u{17b4}'..='\u{17b5}'
        | '\u{180b}'..='\u{180f}' | '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}'
        | '\u{2060}'..='\u{206f}' | '\u{3164}' | '\u{fe00}'..='\u{fe0f}' | '\u{feff}' | '\u{ffa0}'
        | '\u{fff9}'..='\u{fffb}' | '\u{e0000}'..='\u{e0fff}')
}

fn is_dev_server(url: &Url) -> bool {
    url.scheme() == "http"
        && url.host() == Some(Host::Ipv4(Ipv4Addr::LOCALHOST))
        && url.port() == Some(DEV_SERVER_PORT)
}

/// Stricter than the HTTP port's rules: the browser sends the user's cookies, and on Windows
/// possibly their network login, so anything that is not clearly public is refused.
fn is_public_host(url: &Url) -> bool {
    let Some(host) = url.host() else { return false };
    if is_private_or_metadata_host(&host) {
        return false;
    }
    match host {
        Host::Ipv4(ip) => is_public_v4(ip),
        Host::Ipv6(ip) => is_public_v6(ip),
        Host::Domain(name) => is_public_name(name),
    }
}

/// Special ranges that [`is_private_or_metadata_host`] does not cover.
fn is_public_v4(ip: Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    !(ip.is_documentation()
        || (a, b, c) == (192, 0, 0) // protocol assignments, including a cloud metadata address
        || (a == 198 && (18..=19).contains(&b)) // benchmarking
        || ip == Ipv4Addr::new(168, 63, 129, 16)) // Azure's host endpoint
}

/// Global unicast only, without the ranges that embed an IPv4 address or are not routed.
fn is_public_v6(ip: Ipv6Addr) -> bool {
    let s = ip.segments();
    (s[0] & 0xe000) == 0x2000
        && s[0] != 0x2002 // 6to4
        && !(s[0] == 0x2001 && (s[1] == 0 || s[1] == 0xdb8)) // Teredo, documentation
}

/// A name with at least two labels, outside the private-network suffixes. Single labels such as
/// `router` resolve through the local network's search domain or NetBIOS.
fn is_public_name(name: &str) -> bool {
    let name = name.strip_suffix('.').unwrap_or(name);
    name.contains('.')
        && !name.split('.').any(str::is_empty)
        && !PRIVATE_SUFFIXES.iter().any(|suffix| {
            name.strip_suffix(suffix).is_some_and(|rest| rest.is_empty() || rest.ends_with('.'))
        })
}

/// Opens a validated web URL in the default browser.
pub fn open_external(app: &tauri::AppHandle, raw: &str) -> Result<(), String> {
    let url = validate_external_open_url(raw)?;
    app.opener().open_url(url.as_str(), None::<&str>)
        .map_err(|e| {
            // The error can quote the link, so only the fact is recorded.
            diagnostics::record_error("opener", "link_open_failed", "The system could not open a link.");
            format!("open external URL failed: {e}")
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_http_and_https_links() {
        for raw in [
            "https://github.com/the-shop/mitnc",
            "http://127.0.0.1:5173",
            "HTTPS://github.com/antfu",
            "https://github.com/search?q=a&type=repositories#readme",
        ] {
            assert!(validate_external_open_url(raw).is_ok(), "{raw}");
        }
    }

    #[test]
    fn normalizes_characters_the_launcher_should_not_see_raw() {
        let url = validate_external_open_url("https://example.com/a\"b<c>").unwrap();
        assert_eq!(url.as_str(), "https://example.com/a%22b%3Cc%3E");
    }

    #[test]
    fn rejects_unsafe_or_malformed_links() {
        for raw in [
            "",
            "   ",
            "file:///C:/Windows/win.ini",
            "javascript:alert(1)",
            "custom-app://open",
            "data:text/html,<script>alert(1)</script>",
            "cmd:calc",
            "mailto:someone@example.com",
            "ftp://example.com/file",
            "tauri://localhost",
            r"C:\Windows\System32\calc.exe",
            r"\\server\share\file.exe",
            "github.com/antfu",
            "//github.com/antfu",
            "https://",
            "https://exa mple.com",
            " https://github.com",
            "https://github.com\n",
            "https://git\thub.com",
            "https://github.com/\r\ncalc",
            "https://github.com/\0",
            "https://github.com/\u{7f}",
            "https://user:pass@github.com",
            "https://github.com@evil.example",
        ] {
            assert!(validate_external_open_url(raw).is_err(), "{raw:?}");
        }
        let long = format!("https://example.com/{}", "a".repeat(MAX_URL_LEN));
        assert!(validate_external_open_url(&long).is_err());
    }

    /// Checks the reason too, so that a payload cannot pass because of an unrelated rule.
    #[track_caller]
    fn assert_refused(reason: &str, payloads: &[&str]) {
        for raw in payloads {
            for dev in [false, true] {
                let err = validate_for(raw, dev).expect_err(raw);
                assert!(err.contains(reason), "{raw:?} gave {err}");
            }
        }
    }

    #[track_caller]
    fn assert_opens_unchanged(links: &[&str]) {
        for raw in links {
            assert_eq!(validate_for(raw, false).as_ref().map(Url::as_str), Ok(*raw));
        }
    }

    #[test]
    fn opens_github_pages() {
        assert_opens_unchanged(&[
            "https://github.com/HowHaoChih/asterism",
            "https://github.com/tauri-apps/tauri/issues/1?q=is%3Aopen#issuecomment-1",
            "https://gist.github.com/octocat/1",
            "https://github.com/orgs/community/discussions",
        ]);
    }

    #[test]
    fn opens_release_and_download_pages() {
        assert_opens_unchanged(&[
            "https://github.com/HowHaoChih/asterism/releases/latest",
            "https://github.com/tauri-apps/tauri/releases/tag/tauri-v2.0.0",
            "https://github.com/o/r/releases/download/v1.0.0/app_1.0.0_x64-setup.exe",
        ]);
    }

    #[test]
    fn opens_documentation_and_project_homepages() {
        assert_opens_unchanged(&[
            "https://docs.rs/url/latest/url/",
            "https://v2.tauri.app/start/",
            "https://developer.mozilla.org/en-US/docs/Web/API/URL",
            "http://example.com/",
            "https://example.com:8443/docs",
        ]);
    }

    #[test]
    fn keeps_encoded_text_and_at_signs_after_the_host() {
        assert_opens_unchanged(&[
            "https://github.com/o/r/issues/new?body=line%201%0D%0Aline%202",
            "https://www.npmjs.com/package/@tauri-apps/api",
            "https://example.com/?next=http://127.0.0.1/",
            "https://example.com/#user:pass@host",
            "https://zh.wikipedia.org/wiki/%E6%98%9F",
        ]);
    }

    #[test]
    fn opens_international_domain_names_as_punycode() {
        let url = validate_for("https://例え.jp/星", false).unwrap();
        assert_eq!(url.as_str(), "https://xn--r8jz45g.jp/%E6%98%9F");
    }

    #[test]
    fn opens_public_addresses_next_to_private_ranges() {
        assert_opens_unchanged(&[
            "https://1.1.1.1/",
            "https://9.255.255.255/",
            "https://11.0.0.1/",
            "https://172.15.0.1/",
            "https://172.32.0.1/",
            "https://192.167.0.1/",
            "https://192.169.0.1/",
            "https://169.253.0.1/",
            "https://[2606:4700:4700::1111]/",
        ]);
    }

    #[test]
    fn opens_public_names_that_resemble_private_ones() {
        assert_opens_unchanged(&[
            "https://localhost.example.com/",
            "https://mylan.com/",
            "https://home.example/",
            "https://10.example.com/",
            "https://internal.example.org/",
        ]);
    }

    #[test]
    fn refuses_script_schemes() {
        assert_refused(
            "Only http and https",
            &[
                "javascript:alert(1)",
                "JaVaScRiPt:alert(1)",
                "javascript://github.com/%0Aalert(1)",
                "vbscript:msgbox(1)",
                "data:text/html;base64,PHNjcmlwdD4=",
                "view-source:https://github.com",
            ],
        );
    }

    #[test]
    fn refuses_file_and_network_share_schemes() {
        assert_refused(
            "Only http and https",
            &[
                "file:///C:/Windows/win.ini",
                "file://server/share/run.exe",
                "FILE:///etc/passwd",
                "smb://server/share",
                "ftp://example.com/file",
                "sftp://example.com/file",
                "dav://example.com/",
            ],
        );
    }

    #[test]
    fn refuses_browser_internal_schemes() {
        assert_refused(
            "Only http and https",
            &[
                "blob:https://github.com/0000",
                "about:blank",
                "chrome://settings",
                "edge://settings",
                "tauri://localhost",
                "asset://localhost/x",
                "res://ieframe.dll/x",
            ],
        );
    }

    #[test]
    fn refuses_schemes_that_start_other_apps() {
        assert_refused(
            "Only http and https",
            &[
                "ms-settings:privacy",
                "shell:startup",
                "mailto:a@example.com",
                "tel:123",
                "ssh://example.com",
                "steam://run/1",
                "microsoft-edge:https://github.com",
            ],
        );
    }

    #[test]
    fn refuses_schemes_that_only_resemble_https() {
        assert_refused(
            "Only http and https",
            &[
                "httpss://github.com",
                "https+x://github.com",
                "xhttps://github.com",
                "ws://github.com",
                "wss://github.com",
            ],
        );
    }

    #[test]
    fn refuses_drive_paths_with_forward_slashes() {
        assert_refused(
            "Only http and https",
            &[
                "C:/Windows/System32/calc.exe",
                "c:calc.exe",
                "Z:/x",
            ],
        );
    }

    #[test]
    fn refuses_backslashes_anywhere() {
        assert_refused(
            "backslash",
            &[
                r"C:\Windows\System32\calc.exe",
                r"\\server\share\run.exe",
                r"\\?\C:\Windows",
                r"https:\\evil.example",
                r"https://github.com\@evil.example",
                r"https://github.com/a\..\b",
                r"https://github.com/?q=\",
            ],
        );
    }

    #[test]
    fn refuses_every_control_character_in_every_position() {
        for c in (0..=0x1fu8).chain([0x7f]).map(char::from).chain(['\u{80}', '\u{85}', '\u{9f}']) {
            assert_refused(
                "whitespace, control",
                &[
                    &format!("{c}https://github.com/"),
                    &format!("ht{c}tps://github.com/"),
                    &format!("https://git{c}hub.com/"),
                    &format!("https://github.com/a{c}b"),
                    &format!("https://github.com/{c}"),
                ],
            );
        }
    }

    #[test]
    fn refuses_spaces_around_and_inside() {
        assert_refused(
            "whitespace, control",
            &[
                " https://github.com",
                "https://github.com ",
                "https://github.com/a b",
                "\u{a0}https://github.com",
                "https://github.com\u{3000}",
                "https://github.com/\u{2028}",
            ],
        );
    }

    #[test]
    fn refuses_invisible_and_reordering_characters() {
        assert_refused(
            "whitespace, control",
            &[
                "https://git\u{ad}hub.com",
                "https://git\u{200b}hub.com",
                "https://github.com\u{2060}.evil.example",
                "\u{feff}https://github.com",
                "https://github.com/\u{202e}gpj.exe",
                "https://github.com/\u{2066}x",
                "https://github.com/\u{e0041}",
            ],
        );
    }

    #[test]
    fn refuses_user_info() {
        assert_refused(
            "embedded credentials",
            &[
                "https://user:pass@github.com",
                "https://user@github.com",
                "https://github.com@evil.example",
                "https://:pass@github.com",
                "https://github.com:443@evil.example/",
                "https://github.com%2f@evil.example/",
            ],
        );
    }

    #[test]
    fn refuses_empty_user_info() {
        assert_refused(
            "embedded credentials",
            &[
                "https://@github.com",
                "https://:@github.com",
                "https://@@github.com",
            ],
        );
    }

    #[test]
    fn refuses_urls_without_a_plain_authority() {
        assert_refused(
            "no host",
            &[
                "https:github.com",
                "https:/github.com",
                "https:///github.com",
                "http:////evil.example",
            ],
        );
    }

    #[test]
    fn refuses_text_that_is_not_a_url() {
        for raw in [
            "github.com",
            "//github.com",
            "/etc/passwd",
            "../x",
            "-flag",
            "/select,C:",
            "https://",
            "http://?x",
            "https://[::1",
            "https://github.com:99999/",
        ] {
            assert!(validate_for(raw, true).is_err(), "{raw:?}");
        }
    }

    #[test]
    fn refuses_percent_encoded_hosts() {
        assert_refused(
            "encoded host",
            &[
                "https://%6c%6f%63alhost/",
                "https://127.0.0%2e1/",
                "https://git%68ub.com/",
            ],
        );
    }

    #[test]
    fn refuses_loopback_and_unspecified_hosts() {
        assert_refused(
            "local or private",
            &[
                "http://127.0.0.1",
                "https://127.0.0.1:8443/",
                "http://127.255.255.254",
                "http://localhost",
                "http://LOCALHOST:3000",
                "http://localhost.",
                "http://app.localhost",
                "http://tauri.localhost",
                "http://localhost.localdomain",
                "http://0.0.0.0:5173",
                "http://[::1]",
                "http://[::]",
            ],
        );
    }

    #[test]
    fn refuses_private_ipv4_ranges() {
        assert_refused(
            "local or private",
            &[
                "http://10.0.0.1",
                "http://10.255.255.255",
                "http://172.16.0.1",
                "http://172.31.255.255",
                "http://192.168.1.1",
                "http://100.64.0.1",
                "http://169.254.1.1",
                "http://224.0.0.1",
                "http://255.255.255.255",
            ],
        );
    }

    #[test]
    fn refuses_cloud_metadata_hosts() {
        assert_refused(
            "local or private",
            &[
                "http://169.254.169.254/latest/meta-data/",
                "http://metadata.google.internal/",
                "http://metadata/",
                "http://instance-data/",
                "http://100.100.100.200/",
                "http://192.0.0.192/",
                "http://168.63.129.16/",
                "http://[fd00:ec2::254]/",
            ],
        );
    }

    #[test]
    fn refuses_other_spellings_of_local_ipv4_addresses() {
        assert_refused(
            "local or private",
            &[
                "http://2130706433/",
                "http://0x7f000001/",
                "http://0x7f.1/",
                "http://0177.0.0.1/",
                "http://127.1/",
                "http://127.0.0.1./",
                "http://2852039166/",
                "http://１２７.０.０.１/",
                "http://①②⑦.⓪.⓪.①/",
                "http://127。0。0。1/",
                "http://ｌｏｃａｌｈｏｓｔ/",
            ],
        );
    }

    #[test]
    fn refuses_local_ipv6_addresses() {
        assert_refused(
            "local or private",
            &[
                "http://[fe80::1]/",
                "http://[fec0::1]/",
                "http://[fc00::1]/",
                "http://[fd12:3456::1]/",
                "http://[ff02::1]/",
                "http://[2001:db8::1]/",
            ],
        );
    }

    #[test]
    fn refuses_ipv6_addresses_that_carry_an_ipv4_address() {
        assert_refused(
            "local or private",
            &[
                "http://[::ffff:127.0.0.1]/",
                "http://[::ffff:a9fe:a9fe]/",
                "http://[::127.0.0.1]/",
                "http://[::ffff:0:127.0.0.1]/",
                "http://[64:ff9b::10.0.0.1]/",
                "http://[64:ff9b:1::a00:1]/",
                "http://[2002:7f00:1::]/",
                "http://[2001:0:7f00:1::]/",
            ],
        );
    }

    #[test]
    fn refuses_names_that_only_exist_on_a_private_network() {
        assert_refused(
            "local or private",
            &[
                "http://router/",
                "https://intranet/",
                "http://fileserver./",
                "http://nas.local/",
                "http://nas.lan/",
                "http://wiki.corp/",
                "http://pc.home/",
                "http://nas.home.arpa/",
                "http://db.internal/",
                "http://a..example.com/",
            ],
        );
    }

    #[test]
    fn opens_only_the_exact_dev_server_and_only_in_debug_builds() {
        assert!(validate_for("http://127.0.0.1:5173/", true).is_ok());
        assert!(validate_for("http://127.0.0.1:5173/", false).is_err());
        assert_refused(
            "local or private",
            &[
                "https://127.0.0.1:5173/",
                "http://127.0.0.1:5174/",
                "http://127.0.0.1:11434/",
                "http://127.0.0.2:5173/",
                "http://localhost:5173/",
                "http://[::1]:5173/",
            ],
        );
    }

    #[test]
    fn limits_the_length_before_and_after_normalization() {
        let base = "https://example.com/";
        let fits = format!("{base}{}", "a".repeat(MAX_URL_LEN - base.len()));
        assert_opens_unchanged(&[&fits]);
        assert_refused("too long", &[&format!("{fits}a")]);
        // Short as typed, but each character becomes nine bytes when encoded.
        let grows = format!("{base}{}", "星".repeat(1000));
        assert!(grows.len() < MAX_URL_LEN);
        assert_refused("too long", &[&grows]);
    }

    #[test]
    fn escapes_quotes_and_angle_brackets_for_the_launcher() {
        let url = validate_for("https://example.com/\"&calc&\"?a=\"<b>\"#\"<c>`", false).unwrap();
        assert!(!url.as_str().contains(['"', '<', '>', '`']), "{url}");
    }

    #[test]
    fn errors_do_not_echo_the_url() {
        for raw in ["secret-scheme:x", "https://secret:x@github.com", "http://secret.local/", "https://secret%/"] {
            assert!(!validate_for(raw, true).unwrap_err().contains("secret"), "{raw}");
        }
    }
}
