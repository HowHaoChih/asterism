#[path = "src/commands.rs"]
mod commands;

fn main() {
    let target_os = std::env::var("CARGO_CFG_TARGET_OS").expect("Cargo sets the target OS");
    let commands = commands::commands_for(&target_os).leak();
    // NDK 27 links for 4 KB pages; phones with 16 KB pages need the larger alignment.
    if target_os == "android" {
        println!("cargo:rustc-link-arg=-Wl,-z,max-page-size=16384");
    }
    if target_os == "macos" {
        build_macos_notifications();
    }
    // Declaring the app manifest makes every custom command opt-in: a window can only
    // invoke the commands its capability file explicitly allows.
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(commands)),
    )
    .expect("failed to run tauri-build");
}

fn build_macos_notifications() {
    use std::{path::PathBuf, process::Command};

    let source = "src/macos_notifications.m";
    let out = PathBuf::from(std::env::var_os("OUT_DIR").expect("Cargo sets OUT_DIR"));
    let object = out.join("macos_notifications.o");
    let archive = out.join("libasterism_macos_notifications.a");
    let arch = match std::env::var("CARGO_CFG_TARGET_ARCH").as_deref() {
        Ok("aarch64") => "arm64",
        Ok("x86_64") => "x86_64",
        _ => panic!("unsupported macOS target architecture"),
    };
    let deployment_target =
        std::env::var("MACOSX_DEPLOYMENT_TARGET").unwrap_or_else(|_| match arch {
            "arm64" => "11.0".into(),
            _ => "10.13".into(),
        });

    println!("cargo:rerun-if-changed={source}");
    println!("cargo:rerun-if-env-changed=MACOSX_DEPLOYMENT_TARGET");
    let compiled = Command::new("xcrun")
        .args([
            "--sdk",
            "macosx",
            "clang",
            "-arch",
            arch,
            "-fobjc-arc",
            "-fobjc-exceptions",
            "-fblocks",
        ])
        .arg(format!("-mmacosx-version-min={deployment_target}"))
        .args(["-c", source, "-o"])
        .arg(&object)
        .status()
        .expect("could not start the macOS SDK compiler");
    assert!(
        compiled.success(),
        "could not compile the macOS notification bridge"
    );
    let archived = Command::new("xcrun")
        .args(["--sdk", "macosx", "ar", "rcs"])
        .args([&archive, &object])
        .status()
        .expect("could not start the macOS SDK archiver");
    assert!(
        archived.success(),
        "could not archive the macOS notification bridge"
    );
    println!("cargo:rustc-link-search=native={}", out.display());
    println!("cargo:rustc-link-lib=static=asterism_macos_notifications");
    println!("cargo:rustc-link-lib=framework=Foundation");
    // UserNotifications arrived in macOS 10.14. Keep the 10.13 launch path loadable.
    println!("cargo:rustc-link-arg=-Wl,-weak_framework,UserNotifications");
    // Below macOS 11 (`tauri build` targets 10.13) `@available` calls a compiler-rt function.
    // rustc links without clang's default libraries, and release LTO drops std's own copy.
    println!("cargo:rustc-link-arg={}", clang_runtime().display());
}

fn clang_runtime() -> std::path::PathBuf {
    let output = std::process::Command::new("xcrun")
        .args(["--sdk", "macosx", "clang", "-print-resource-dir"])
        .output()
        .expect("could not start the macOS SDK compiler");
    let resources = String::from_utf8(output.stdout).expect("clang's resource path is not UTF-8");
    let library = std::path::Path::new(resources.trim()).join("lib/darwin/libclang_rt.osx.a");
    assert!(
        output.status.success() && library.is_file(),
        "could not find clang's macOS runtime library at {}",
        library.display()
    );
    library
}
