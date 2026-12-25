//! App updates through tauri-plugin-updater. The endpoint and public key are in
//! tauri.conf.json (`plugins.updater`); every download is checked against that key, and the
//! signature must name the version the endpoint announced (`requireSignedVersion`).
//! Mobile builds have no updater: there the check reports no update and install is refused.

#[cfg(desktop)]
use crate::camera::CameraLock;
use crate::camera::CommandError;
use serde::Serialize;
use tauri::AppHandle;
#[cfg(desktop)]
use tauri::{Emitter, Manager};
#[cfg(desktop)]
use tauri_plugin_updater::UpdaterExt;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    version: String,
    current_version: String,
    notes: Option<String>,
    /// Set when this Mac's macOS is too old to install it: the version it needs.
    requires_os: Option<String>,
}

/// Versions after 1.0.9 need this macOS (they link a runtime built for it).
#[cfg(desktop)]
const MINIMUM_MACOS: (u32, u32) = (13, 3);

/// Whether `version` ("13.2.1") is below `MINIMUM_MACOS`. Unreadable versions are not blocked.
#[cfg(desktop)]
fn too_old(version: &str) -> bool {
    let mut parts = version.trim().split('.').map(|p| p.parse::<u32>());
    match (parts.next(), parts.next()) {
        (Some(Ok(major)), minor) => (major, minor.and_then(Result::ok).unwrap_or(0)) < MINIMUM_MACOS,
        _ => false,
    }
}

/// The macOS version this Mac needs for newer versions, when it is older than that.
#[cfg(desktop)]
fn missing_macos() -> Option<String> {
    if !cfg!(target_os = "macos") {
        return None;
    }
    let out = std::process::Command::new("/usr/bin/sw_vers").arg("-productVersion").output().ok()?;
    too_old(&String::from_utf8_lossy(&out.stdout)).then(|| format!("{}.{}", MINIMUM_MACOS.0, MINIMUM_MACOS.1))
}

#[cfg(desktop)]
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct UpdateProgress {
    downloaded: u64,
    total: Option<u64>,
}

#[cfg(desktop)]
fn update_error(e: tauri_plugin_updater::Error) -> CommandError {
    CommandError::new("update_failed", e.to_string())
}

/// Ask the update endpoint whether a newer version exists. `null` = up to date.
#[cfg(desktop)]
#[tauri::command]
pub async fn app_check_update(app: AppHandle) -> Result<Option<UpdateInfo>, CommandError> {
    let update = app.updater().map_err(update_error)?.check().await.map_err(update_error)?;
    Ok(update.map(|u| UpdateInfo { version: u.version, current_version: u.current_version, notes: u.body, requires_os: missing_macos() }))
}

/// Download, verify and install the newer version, then restart. Refused while a camera
/// operation is running, and the camera stays locked until the restart. Emits
/// `update-progress` with the bytes downloaded so far.
#[cfg(desktop)]
#[tauri::command]
pub async fn app_install_update(app: AppHandle) -> Result<(), CommandError> {
    // An install here would leave an app that cannot open.
    if let Some(needed) = missing_macos() {
        return Err(CommandError::new("update_needs_macos", needed));
    }
    let lock = app.state::<CameraLock>();
    let _camera = lock.try_lock()?;
    let update = app
        .updater()
        .map_err(update_error)?
        .check()
        .await
        .map_err(update_error)?
        .ok_or_else(|| CommandError::new("no_update", "no newer version is available"))?;
    let mut downloaded = 0u64;
    update
        .download_and_install(
            |chunk, total| {
                downloaded += chunk as u64;
                let _ = app.emit("update-progress", UpdateProgress { downloaded, total });
            },
            || {},
        )
        .await
        .map_err(update_error)?;
    app.restart();
}

#[cfg(mobile)]
#[tauri::command]
pub async fn app_check_update(_app: AppHandle) -> Result<Option<UpdateInfo>, CommandError> {
    Ok(None)
}

#[cfg(mobile)]
#[tauri::command]
pub async fn app_install_update(_app: AppHandle) -> Result<(), CommandError> {
    Err(CommandError::new("no_update", "updates come from the app store on mobile"))
}

#[cfg(all(test, desktop))]
mod tests {
    use super::too_old;

    #[test]
    fn newer_versions_need_macos_13_3() {
        for old in ["11.7", "12.7.6", "13", "13.2.1\n"] {
            assert!(too_old(old), "{old}");
        }
        for new in ["13.3", "13.3.1", "14.0", "26.6.2", "", "unknown"] {
            assert!(!too_old(new), "{new}");
        }
    }
}
