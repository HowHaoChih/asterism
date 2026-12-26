//! Native `SecretPort` backed by platform-specific credential stores.
//!
//! Only manually entered secrets (e.g. the Settings "GitHub token" / "LLM API key" fields)
//! live here. Environment-variable secrets are never returned to the webview; the native
//! HTTP command injects them server-side (see `security.rs`).
//!
//! Error messages never contain a secret, a part of one, or the rejected key name: a token
//! pasted into the wrong argument must not show up in a log.

#[cfg(desktop)]
pub const SERVICE: &str = "dev.asterism.desktop";

const MAX_KEY_BYTES: usize = 64;
pub const MAX_SECRET_BYTES: usize = 8 * 1024;

/// Secret keys are short identifiers chosen by the app (`github_token`, `llm_api_key`, ...).
pub fn validate_secret_key(key: &str) -> Result<(), String> {
    if key.is_empty() {
        return Err("invalid secret key: it is empty".into());
    }
    if key.len() > MAX_KEY_BYTES {
        return Err(format!("invalid secret key: it is longer than {MAX_KEY_BYTES} bytes"));
    }
    let allowed = |b: u8| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'_' | b'-' | b'.');
    if !key.bytes().all(allowed) {
        return Err("invalid secret key: only a-z, 0-9, '_', '-' and '.' are allowed".into());
    }
    Ok(())
}

/// Checks a trimmed secret. A NUL byte would cut the value short in C-string based stores.
pub(crate) fn validate_secret_value(value: &str) -> Result<(), String> {
    if value.len() > MAX_SECRET_BYTES {
        return Err(format!("secret exceeds size limit of {MAX_SECRET_BYTES} bytes"));
    }
    if value.contains('\0') {
        return Err("secret contains a NUL character".into());
    }
    Ok(())
}

/// Describes a credential store error in fixed words. The error itself is never printed: it can
/// carry the stored bytes (`BadEncoding`), credential details (`Ambiguous`), or any text the
/// platform chose.
#[cfg(desktop)]
fn describe_keyring_error(action: &str, error: &keyring::Error) -> String {
    use keyring::Error;
    let reason = match error {
        Error::NoStorageAccess(_) => "the credential store is locked or not accessible",
        Error::PlatformFailure(_) => "the credential store reported an error",
        Error::NoEntry => "there is no such entry",
        Error::BadEncoding(_) => "the stored value is not valid text",
        Error::TooLong(..) => "the value is too long for this system's credential store",
        Error::Invalid(..) => "the credential store did not accept the entry",
        Error::Ambiguous(_) => "several stored entries match",
        _ => "unknown error",
    };
    format!("keychain {action} failed: {reason}")
}

pub trait SecretBackend: Send + Sync {
    fn get(&self, key: &str) -> Result<String, String>;
    fn set(&self, key: &str, value: &str) -> Result<(), String>;
    fn clear(&self, key: &str) -> Result<(), String>;
}

#[cfg(desktop)]
pub const STORE_KIND: &str = "os-keychain";
#[cfg(desktop)]
pub(crate) fn platform_backend() -> Box<dyn SecretBackend> {
    Box::new(KeyringBackend)
}

#[cfg(desktop)]
pub struct KeyringBackend;

#[cfg(desktop)]
impl KeyringBackend {
    fn entry(key: &str) -> Result<keyring::Entry, String> {
        keyring::Entry::new(SERVICE, key).map_err(|e| describe_keyring_error("access", &e))
    }
}

#[cfg(desktop)]
impl SecretBackend for KeyringBackend {
    fn get(&self, key: &str) -> Result<String, String> {
        match Self::entry(key)?.get_password() {
            Ok(v) => Ok(v),
            Err(keyring::Error::NoEntry) => Ok(String::new()),
            Err(e) => Err(describe_keyring_error("read", &e)),
        }
    }

    fn set(&self, key: &str, value: &str) -> Result<(), String> {
        Self::entry(key)?
            .set_password(value)
            .map_err(|e| describe_keyring_error("write", &e))
    }

    fn clear(&self, key: &str) -> Result<(), String> {
        match Self::entry(key)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(describe_keyring_error("delete", &e)),
        }
    }
}

#[cfg(target_os = "android")]
pub const STORE_KIND: &str = "android-keystore";
#[cfg(target_os = "ios")]
pub const STORE_KIND: &str = "memory-only";
#[cfg(target_os = "ios")]
pub(crate) fn platform_backend() -> Box<dyn SecretBackend> {
    Box::new(MobileFallbackSecretBackend::default())
}

/// Keeps credentials in process memory on iOS and in Android tests without a JVM.
#[cfg(any(target_os = "ios", all(target_os = "android", test)))]
#[derive(Default)]
pub struct MobileFallbackSecretBackend {
    values: std::sync::Mutex<std::collections::HashMap<String, String>>,
}

#[cfg(any(target_os = "ios", all(target_os = "android", test)))]
impl SecretBackend for MobileFallbackSecretBackend {
    fn get(&self, key: &str) -> Result<String, String> {
        let values = self.values.lock().map_err(|_| "Mobile secret store is unavailable.")?;
        Ok(values.get(key).cloned().unwrap_or_default())
    }

    fn set(&self, key: &str, value: &str) -> Result<(), String> {
        let mut values = self.values.lock().map_err(|_| "Mobile secret store is unavailable.")?;
        values.insert(key.to_string(), value.to_string());
        Ok(())
    }

    fn clear(&self, key: &str) -> Result<(), String> {
        let mut values = self.values.lock().map_err(|_| "Mobile secret store is unavailable.")?;
        values.remove(key);
        Ok(())
    }
}

/// Port semantics shared with `BrowserSecretPort`: values are trimmed, and saving an empty
/// value clears the entry.
pub fn get_secret(backend: &dyn SecretBackend, key: &str) -> Result<String, String> {
    validate_secret_key(key)?;
    backend.get(key)
}

pub fn set_secret(backend: &dyn SecretBackend, key: &str, value: &str) -> Result<(), String> {
    validate_secret_key(key)?;
    let trimmed = value.trim();
    validate_secret_value(trimmed)?;
    if trimmed.is_empty() {
        backend.clear(key)
    } else {
        backend.set(key, trimmed)
    }
}

pub fn clear_secret(backend: &dyn SecretBackend, key: &str) -> Result<(), String> {
    validate_secret_key(key)?;
    backend.clear(key)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;
    use std::sync::Mutex;

    #[derive(Default)]
    struct MemBackend(Mutex<HashMap<String, String>>);

    impl SecretBackend for MemBackend {
        fn get(&self, key: &str) -> Result<String, String> {
            Ok(self.0.lock().unwrap().get(key).cloned().unwrap_or_default())
        }
        fn set(&self, key: &str, value: &str) -> Result<(), String> {
            self.0.lock().unwrap().insert(key.into(), value.into());
            Ok(())
        }
        fn clear(&self, key: &str) -> Result<(), String> {
            self.0.lock().unwrap().remove(key);
            Ok(())
        }
    }

    #[test]
    fn set_trims_and_empty_clears() {
        let b = MemBackend::default();
        set_secret(&b, "github_token", "  ghp_x \n").unwrap();
        assert_eq!(get_secret(&b, "github_token").unwrap(), "ghp_x");
        set_secret(&b, "github_token", "   ").unwrap();
        assert_eq!(get_secret(&b, "github_token").unwrap(), "");
        set_secret(&b, "llm_api_key", "k").unwrap();
        clear_secret(&b, "llm_api_key").unwrap();
        assert_eq!(get_secret(&b, "llm_api_key").unwrap(), "");
    }

    #[test]
    fn rejects_bad_keys_and_oversized_values() {
        let b = MemBackend::default();
        for bad in ["", "GITHUB_TOKEN", "../etc", "a b", &"x".repeat(65)] {
            assert!(get_secret(&b, bad).is_err(), "expected reject: {bad}");
        }
        assert!(set_secret(&b, "k", &"v".repeat(MAX_SECRET_BYTES + 1)).is_err());
    }

    const TOKEN: &str = "ghp_S3cretTokenValue1234567890";

    /// Fails the test when `message` holds any 6-character piece of `secret`.
    fn assert_no_leak(message: &str, secret: &str) {
        let chars: Vec<char> = secret.chars().collect();
        for piece in chars.windows(6) {
            let piece: String = piece.iter().collect();
            assert!(!message.contains(&piece), "{message:?} leaks {piece:?}");
        }
    }

    /// Fails on every call, to prove that validation runs before the store is touched.
    struct UntouchableBackend;

    impl SecretBackend for UntouchableBackend {
        fn get(&self, _: &str) -> Result<String, String> {
            panic!("the store was read")
        }
        fn set(&self, _: &str, _: &str) -> Result<(), String> {
            panic!("the store was written")
        }
        fn clear(&self, _: &str) -> Result<(), String> {
            panic!("the store was cleared")
        }
    }

    /// Runs all three operations with `key` and returns their errors.
    fn key_errors(key: &str) -> [String; 3] {
        let b = UntouchableBackend;
        [
            get_secret(&b, key).unwrap_err(),
            set_secret(&b, key, TOKEN).unwrap_err(),
            clear_secret(&b, key).unwrap_err(),
        ]
    }

    #[test]
    fn accepts_the_keys_the_app_uses() {
        for key in ["github_token", "llm_api_key", "a", "0", "a.b-c_d9"] {
            assert_eq!(validate_secret_key(key), Ok(()), "{key}");
        }
    }

    #[test]
    fn an_empty_key_is_refused_everywhere() {
        assert_eq!(key_errors(""), ["invalid secret key: it is empty"; 3]);
    }

    #[test]
    fn the_key_limit_is_64_bytes() {
        assert_eq!(validate_secret_key(&"k".repeat(64)), Ok(()));
        for length in [65, 100_000] {
            for error in key_errors(&"k".repeat(length)) {
                assert_eq!(error, "invalid secret key: it is longer than 64 bytes");
            }
        }
    }

    #[test]
    fn keys_with_nul_or_control_characters_are_refused() {
        for key in ["\0", "github_token\0", "github\0token", "a\nb", "a\rb", "a\tb", "a\u{7f}"] {
            for error in key_errors(key) {
                assert!(error.contains("are allowed"), "{key:?}: {error}");
            }
        }
    }

    #[test]
    fn keys_with_other_characters_are_refused() {
        for key in [" ", " a", "a ", "A", "a/b", r"a\b", "a:b", "金鑰", "ｋey", "a\u{202e}b", "🔑"] {
            assert!(validate_secret_key(key).is_err(), "{key:?}");
        }
    }

    #[test]
    fn a_token_passed_as_the_key_is_not_echoed() {
        for key in [TOKEN.to_string(), TOKEN.repeat(10), format!("{TOKEN}\0")] {
            for error in key_errors(&key) {
                assert_no_leak(&error, TOKEN);
            }
        }
    }

    #[test]
    fn the_value_limit_is_exact_and_ignores_outer_whitespace() {
        let b = MemBackend::default();
        let exact = "v".repeat(MAX_SECRET_BYTES);
        set_secret(&b, "k", &format!("  {exact}\r\n")).unwrap();
        assert_eq!(get_secret(&b, "k").unwrap(), exact);
        let error = set_secret(&UntouchableBackend, "k", &format!("{exact}v")).unwrap_err();
        assert_eq!(error, "secret exceeds size limit of 8192 bytes");
    }

    #[test]
    fn the_value_limit_counts_bytes_not_characters() {
        let wide = "星".repeat(MAX_SECRET_BYTES / 3 + 1);
        assert!(wide.chars().count() < MAX_SECRET_BYTES);
        assert!(set_secret(&UntouchableBackend, "k", &wide).is_err());
    }

    #[test]
    fn values_with_a_nul_are_refused() {
        for value in ["\0".to_string(), format!("{TOKEN}\0"), format!("\0{TOKEN}"), format!("{TOKEN}\0x")] {
            let error = set_secret(&UntouchableBackend, "k", &value).unwrap_err();
            assert_eq!(error, "secret contains a NUL character");
        }
    }

    #[test]
    fn a_refused_value_keeps_the_stored_one() {
        let b = MemBackend::default();
        set_secret(&b, "k", TOKEN).unwrap();
        assert!(set_secret(&b, "k", "bad\0value").is_err());
        assert!(set_secret(&b, "k", &"v".repeat(MAX_SECRET_BYTES + 1)).is_err());
        assert_eq!(get_secret(&b, "k").unwrap(), TOKEN);
    }

    #[test]
    fn oversized_values_are_not_echoed() {
        let error = set_secret(&UntouchableBackend, "k", &TOKEN.repeat(1000)).unwrap_err();
        assert_no_leak(&error, TOKEN);
    }

    #[test]
    fn blank_values_clear_the_entry() {
        for blank in ["", " ", "\r\n\t", "\u{3000}"] {
            let b = MemBackend::default();
            set_secret(&b, "k", TOKEN).unwrap();
            set_secret(&b, "k", blank).unwrap();
            assert!(b.0.lock().unwrap().is_empty(), "{blank:?}");
        }
    }

    #[test]
    fn unicode_values_are_stored_unchanged() {
        let b = MemBackend::default();
        set_secret(&b, "k", "密碼 🔑 e\u{301}").unwrap();
        assert_eq!(get_secret(&b, "k").unwrap(), "密碼 🔑 e\u{301}");
    }

    #[test]
    fn keys_do_not_share_values() {
        let b = MemBackend::default();
        set_secret(&b, "a", "1").unwrap();
        set_secret(&b, "a.b", "2").unwrap();
        clear_secret(&b, "a").unwrap();
        assert_eq!(get_secret(&b, "a").unwrap(), "");
        assert_eq!(get_secret(&b, "a.b").unwrap(), "2");
    }

    #[cfg(desktop)]
    #[test]
    fn undecodable_stored_bytes_are_not_printed() {
        let error = keyring::Error::BadEncoding(TOKEN.as_bytes().to_vec());
        let message = describe_keyring_error("read", &error);
        assert_eq!(message, "keychain read failed: the stored value is not valid text");
        // The bytes must not appear as a number list either.
        assert!(!message.contains(&TOKEN.as_bytes()[0].to_string()));
    }

    #[cfg(desktop)]
    #[test]
    fn text_inside_store_errors_is_not_printed() {
        use keyring::Error;
        for error in [
            Error::PlatformFailure(TOKEN.into()),
            Error::NoStorageAccess(TOKEN.into()),
            Error::TooLong(TOKEN.into(), 2560),
            Error::Invalid(TOKEN.into(), TOKEN.into()),
        ] {
            assert_no_leak(&describe_keyring_error("write", &error), TOKEN);
        }
    }

    #[cfg(desktop)]
    #[test]
    fn store_errors_say_what_failed_and_why() {
        use keyring::Error;
        assert_eq!(
            describe_keyring_error("write", &Error::TooLong("password".into(), 2560)),
            "keychain write failed: the value is too long for this system's credential store"
        );
        assert_eq!(
            describe_keyring_error("read", &Error::NoStorageAccess("locked".into())),
            "keychain read failed: the credential store is locked or not accessible"
        );
        assert_eq!(
            describe_keyring_error("delete", &Error::Ambiguous(Vec::new())),
            "keychain delete failed: several stored entries match"
        );
    }
}
