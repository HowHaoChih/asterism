fn main() {
    // Registers a Gradle library without generating any webview command permissions.
    tauri_plugin::Builder::new(&[]).android_path("android").build();
}
