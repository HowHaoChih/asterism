#![cfg(target_os = "android")]

use tauri::{
    plugin::{Builder, PluginHandle, TauriPlugin},
    Manager, Runtime,
};

pub struct Keystore<R: Runtime>(pub PluginHandle<R>);

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("asterism-keystore")
        .setup(|app, api| {
            let handle = api.register_android_plugin("dev.asterism.keystore", "KeystorePlugin")?;
            app.manage(Keystore(handle));
            Ok(())
        })
        .build()
}
