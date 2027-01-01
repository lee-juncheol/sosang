fn main() {
    // Listing the app's commands makes them deny-by-default: a window can call one only when a
    // capability grants it (see capabilities/default.json).
    let commands = &["camera_status", "camera_list_luts", "camera_register_lut", "camera_register_luts", "camera_delete_luts", "camera_rearrange_luts", "camera_list_backups", "camera_restore_backup", "card_find_settings", "card_list_luts", "card_register_luts", "courier_pick_folder", "courier_list", "courier_list_saved", "courier_thumbnail", "courier_preview", "courier_export", "raw_list", "raw_cards", "raw_import_list", "raw_import_known", "raw_import", "raw_find_edits", "raw_identify", "raw_save_edits", "raw_lut_strengths", "raw_camera", "raw_match", "raw_thumbnail", "raw_preview", "raw_export", "raw_reveal", "raw_denoise_status", "raw_denoise_install", "save_file", "open_external", "app_check_update", "app_install_update"];
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(commands)))
        .expect("failed to run tauri-build");
}
