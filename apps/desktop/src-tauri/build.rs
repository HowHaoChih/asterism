#[path = "src/commands.rs"]
mod commands;

fn main() {
    let target_os = std::env::var("CARGO_CFG_TARGET_OS").expect("Cargo sets the target OS");
    let commands = commands::commands_for(&target_os).leak();
    // NDK 27 links for 4 KB pages; phones with 16 KB pages need the larger alignment.
    if target_os == "android" {
        println!("cargo:rustc-link-arg=-Wl,-z,max-page-size=16384");
    }
    // Declaring the app manifest makes every custom command opt-in: a window can only
    // invoke the commands its capability file explicitly allows.
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(commands)),
    )
    .expect("failed to run tauri-build");
}
