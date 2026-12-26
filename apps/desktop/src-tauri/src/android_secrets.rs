use crate::secrets::{validate_secret_value, SecretBackend};

pub(crate) trait KeystoreBridge: Send + Sync {
    type Error;

    fn read(&self, key: &str) -> Result<Option<String>, Self::Error>;
    fn write(&self, key: &str, value: &str) -> Result<(), Self::Error>;
    fn delete(&self, key: &str) -> Result<(), Self::Error>;
}

pub(crate) struct AndroidBackend<B>(pub B);

fn validate_android_key(key: &str) -> Result<(), String> {
    // These are the identifiers in useAsterism.ts and KeystorePlugin.kt.
    match key {
        "github_token" | "llm_api_key" => Ok(()),
        _ => Err("invalid Android secret key: identifier is not allowed".into()),
    }
}

impl<B: KeystoreBridge> SecretBackend for AndroidBackend<B> {
    fn get(&self, key: &str) -> Result<String, String> {
        validate_android_key(key)?;
        self.0
            .read(key)
            .map(Option::unwrap_or_default)
            .map_err(|_| "Android Keystore read failed.".into())
    }

    fn set(&self, key: &str, value: &str) -> Result<(), String> {
        validate_android_key(key)?;
        validate_secret_value(value)?;
        if value.is_empty() {
            return self.clear(key);
        }
        self.0
            .write(key, value)
            .map_err(|_| "Android Keystore write failed.".into())
    }

    fn clear(&self, key: &str) -> Result<(), String> {
        validate_android_key(key)?;
        self.0
            .delete(key)
            .map_err(|_| "Android Keystore delete failed.".into())
    }
}

#[cfg(target_os = "android")]
impl KeystoreBridge for tauri::plugin::PluginHandle<tauri::Wry> {
    type Error = tauri::plugin::mobile::PluginInvokeError;

    fn read(&self, key: &str) -> Result<Option<String>, Self::Error> {
        #[derive(serde::Deserialize)]
        struct Response {
            value: Option<String>,
        }

        self.run_mobile_plugin::<Response>("read", serde_json::json!({ "key": key }))
            .map(|response| response.value)
    }

    fn write(&self, key: &str, value: &str) -> Result<(), Self::Error> {
        self.run_mobile_plugin("write", serde_json::json!({ "key": key, "value": value }))
    }

    fn delete(&self, key: &str) -> Result<(), Self::Error> {
        self.run_mobile_plugin("clear", serde_json::json!({ "key": key }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::secrets::{clear_secret, get_secret, set_secret, MAX_SECRET_BYTES};
    use std::{collections::HashMap, sync::Mutex};

    const TOKEN: &str = "canary_0123456789";

    #[derive(Default)]
    struct TestBridge(Mutex<HashMap<String, String>>);

    impl KeystoreBridge for TestBridge {
        type Error = ();

        fn read(&self, key: &str) -> Result<Option<String>, ()> {
            Ok(self.0.lock().unwrap().get(key).cloned())
        }

        fn write(&self, key: &str, value: &str) -> Result<(), ()> {
            self.0.lock().unwrap().insert(key.into(), value.into());
            Ok(())
        }

        fn delete(&self, key: &str) -> Result<(), ()> {
            self.0.lock().unwrap().remove(key);
            Ok(())
        }
    }

    #[test]
    fn stores_overwrites_and_removes_credentials_independently() {
        let backend = AndroidBackend(TestBridge::default());
        assert_eq!(get_secret(&backend, "github_token").unwrap(), "");
        set_secret(&backend, "github_token", &format!("  {TOKEN}\n")).unwrap();
        set_secret(&backend, "llm_api_key", "測試 🔑").unwrap();
        assert_eq!(get_secret(&backend, "github_token").unwrap(), TOKEN);
        assert_eq!(get_secret(&backend, "llm_api_key").unwrap(), "測試 🔑");
        set_secret(&backend, "github_token", "replacement").unwrap();
        assert_eq!(get_secret(&backend, "github_token").unwrap(), "replacement");
        set_secret(&backend, "github_token", " \t").unwrap();
        assert_eq!(get_secret(&backend, "github_token").unwrap(), "");
        clear_secret(&backend, "llm_api_key").unwrap();
        clear_secret(&backend, "llm_api_key").unwrap();
        assert!(backend.0 .0.lock().unwrap().is_empty());
    }

    struct RejectingBridge;

    impl KeystoreBridge for RejectingBridge {
        type Error = &'static str;

        fn read(&self, _: &str) -> Result<Option<String>, Self::Error> {
            Err(TOKEN)
        }

        fn write(&self, _: &str, _: &str) -> Result<(), Self::Error> {
            Err(TOKEN)
        }

        fn delete(&self, _: &str) -> Result<(), Self::Error> {
            Err(TOKEN)
        }
    }

    #[test]
    fn rejects_non_allowlisted_keys_and_invalid_values_before_calling_the_bridge() {
        let backend = AndroidBackend(RejectingBridge);
        for key in [TOKEN, "../etc", "", "GITHUB_TOKEN", "token"] {
            let expected = "invalid Android secret key: identifier is not allowed";
            assert_eq!(backend.get(key).unwrap_err(), expected);
            assert_eq!(backend.set(key, TOKEN).unwrap_err(), expected);
            assert_eq!(backend.clear(key).unwrap_err(), expected);
        }
        assert_eq!(
            backend.set("github_token", &format!("{TOKEN}\0")).unwrap_err(),
            "secret contains a NUL character"
        );
        assert_eq!(
            backend
                .set("llm_api_key", &TOKEN.repeat(MAX_SECRET_BYTES))
                .unwrap_err(),
            "secret exceeds size limit of 8192 bytes"
        );
    }

    #[test]
    fn bridge_errors_are_replaced_with_fixed_messages() {
        let backend = AndroidBackend(RejectingBridge);
        assert_eq!(
            get_secret(&backend, "github_token").unwrap_err(),
            "Android Keystore read failed."
        );
        assert_eq!(
            set_secret(&backend, "github_token", TOKEN).unwrap_err(),
            "Android Keystore write failed."
        );
        assert_eq!(
            clear_secret(&backend, "github_token").unwrap_err(),
            "Android Keystore delete failed."
        );
    }
}
