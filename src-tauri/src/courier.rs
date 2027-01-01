//! Photo sending (from PhotoCourier): commands behind the app's "사진 보내기" view.
//! The work itself lives in the `photo-courier` crate; these run it off the UI thread.

use crate::camera::CommandError;
use lumix_lut::SettingsBlob;
use photo_courier::{adjust::Adjust, camera_look::Match, exif::CameraInfo, denoise, export, image, import, raw, scan, sidecar, Error, Format, Job, Kind, PhotoEntry};
use std::io::Read;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::ipc::Response;
use tauri::{AppHandle, Manager};
#[cfg(desktop)]
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

impl From<Error> for CommandError {
    fn from(e: Error) -> Self {
        let code = match e {
            Error::Unreadable => "courier_unreadable",
            Error::Unsupported => "courier_unsupported",
            Error::Encode => "courier_encode",
            Error::Read(_) => "courier_read",
            Error::Write(_) => "courier_write",
        };
        CommandError::new(code, e.to_string())
    }
}

async fn blocking<T: Send + 'static>(work: impl FnOnce() -> Result<T, CommandError> + Send + 'static) -> Result<T, CommandError> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(|e| CommandError::new("internal", e.to_string()))?
}

fn read(path: &str) -> Result<Vec<u8>, CommandError> {
    if !scan::is_sendable(PathBuf::from(path).as_path()) {
        return Err(Error::Unsupported.into());
    }
    std::fs::read(path).map_err(|e| Error::Read(e.to_string()).into())
}

/// Folder picker; null when cancelled. Mobile file dialogs pick files, not folders.
#[cfg(mobile)]
#[tauri::command]
pub async fn courier_pick_folder(_app: AppHandle) -> Result<Option<String>, CommandError> {
    Err(CommandError::new("unsupported", "picking a folder is not available on mobile"))
}

/// Folder picker; null when cancelled.
#[cfg(desktop)]
#[tauri::command]
pub async fn courier_pick_folder(app: AppHandle) -> Result<Option<String>, CommandError> {
    blocking(move || {
        let Some(folder) = app.dialog().file().blocking_pick_folder() else { return Ok(None) };
        let path = folder.into_path().map_err(|e| CommandError::new("internal", e.to_string()))?;
        Ok(Some(path.display().to_string()))
    })
    .await
}

/// Photos the RAW view can open in `folder`, and its subfolders when `recursive`.
#[tauri::command]
pub async fn raw_list(folder: String, recursive: bool) -> Result<Vec<PhotoEntry>, CommandError> {
    blocking(move || Ok(scan::list_developable(folder.as_ref(), recursive)?)).await
}

/// Settings files next to the RAW photos in `folder`, and below it unless `recursive` is false.
#[tauri::command]
pub async fn raw_find_edits(folder: String, recursive: Option<bool>) -> Result<Vec<sidecar::Found>, CommandError> {
    blocking(move || Ok(sidecar::find(folder.as_ref(), recursive.unwrap_or(true))?)).await
}

#[derive(serde::Serialize)]
pub struct PhotoCard {
    name: String,
    /// Its folder of photos (DCIM).
    path: String,
}

/// Memory cards with photos that are in the computer now.
#[tauri::command]
pub async fn raw_cards() -> Result<Vec<PhotoCard>, CommandError> {
    blocking(|| {
        let photos = |root: PathBuf| {
            let path = root.join("DCIM");
            path.is_dir().then(|| PhotoCard { name: crate::card::card_name(&root), path: path.display().to_string() })
        };
        Ok(crate::card::card_roots().into_iter().filter_map(photos).collect())
    })
    .await
}

/// Photos to choose from before an import.
#[tauri::command]
pub async fn raw_import_list(folder: String) -> Result<Vec<import::Candidate>, CommandError> {
    blocking(move || Ok(import::candidates(folder.as_ref())?)).await
}

/// Which photos (path and folder below `destination`) were brought there before, and what is missing beside them.
#[tauri::command]
pub async fn raw_import_known(items: Vec<(String, String)>, destination: String) -> Result<Vec<import::Known>, CommandError> {
    blocking(move || Ok(import::known(&items, destination.as_ref()))).await
}

/// Copy one photo and the files that belong to it into the folder `sub` of `destination`.
#[tauri::command]
pub async fn raw_import(path: String, destination: String, sub: String) -> Result<import::Imported, CommandError> {
    blocking(move || Ok(import::import(path.as_ref(), destination.as_ref(), &sub)?)).await
}

/// Which of `paths` are photos the app knows by `known` identities, under whatever name.
#[tauri::command]
pub async fn raw_identify(paths: Vec<String>, known: Vec<String>) -> Result<Vec<(String, String)>, CommandError> {
    blocking(move || Ok(sidecar::identify(&paths, &known))).await
}

/// Write or remove the settings files of some RAW photos. The RAW files are only read.
#[tauri::command]
pub async fn raw_save_edits(items: Vec<sidecar::Item>) -> Result<Vec<sidecar::Kept>, CommandError> {
    blocking(move || Ok(items.iter().map(sidecar::save).collect())).await
}

fn read_raw(path: &str) -> Result<Vec<u8>, CommandError> {
    if !scan::is_developable(PathBuf::from(path).as_path()) {
        return Err(Error::Unsupported.into());
    }
    std::fs::read(path).map_err(|e| Error::Read(e.to_string()).into())
}

/// The start of an RW2: the picture inside comes before the sensor data, which a card takes long to read.
fn raw_head(path: &str) -> Option<Vec<u8>> {
    if !path.to_ascii_lowercase().ends_with(".rw2") {
        return None;
    }
    let mut head = Vec::new();
    std::fs::File::open(path).ok()?.take(4 * 1024 * 1024).read_to_end(&mut head).ok()?;
    Some(head)
}

/// Name and strength in percent of the camera's LUT, for the photos taken with one.
#[tauri::command]
pub async fn raw_lut_strengths(paths: Vec<String>) -> Result<Vec<(String, String, u8)>, CommandError> {
    blocking(move || {
        Ok(paths.into_iter().filter_map(|path| {
            let (name, strength) = raw::camera_lut(&raw_head(&path)?)?;
            Some((path, name, strength))
        }).collect())
    })
    .await
}

/// Cubes the camera held under this name, newest first, from the settings the app has read from
/// cameras on this computer. Standard LUTs only, as the photos they are for.
fn camera_luts(app: &AppHandle, name: &str) -> Vec<Vec<f32>> {
    const FILES: usize = 12;
    const MOST: usize = 2;
    static FOUND: Mutex<Vec<(String, Vec<Vec<f32>>)>> = Mutex::new(Vec::new());
    let plain = |name: &str| { let name = name.trim().to_ascii_lowercase(); name.strip_suffix(".cube").map(str::to_string).unwrap_or(name) };
    let name = plain(name);
    if let Some(known) = FOUND.lock().ok().and_then(|f| f.iter().find(|f| f.0 == name).map(|f| f.1.clone())) {
        return known;
    }
    let Some(folder) = crate::camera::backup_dir(app).ok().and_then(|f| std::fs::read_dir(f).ok()) else { return Vec::new() };
    let mut files: Vec<_> = folder.flatten().filter(|f| f.path().extension().is_some_and(|e| e == "bin"))
        .filter_map(|f| Some((f.metadata().ok()?.modified().ok()?, f.path()))).collect();
    files.sort_by(|a, b| b.cmp(a));
    let mut cubes: Vec<Vec<f32>> = Vec::new();
    for (_, file) in files.into_iter().take(FILES) {
        let Some(settings) = std::fs::read(file).ok().and_then(|b| SettingsBlob::parse(b).ok()) else { continue };
        for entry in settings.entries().iter().filter(|e| e.in_use && e.style_code == 0 && plain(&e.name) == name) {
            let Some(lut) = settings.lut(entry.index) else { continue };
            let cube: Vec<f32> = lut.values().iter().flatten().map(|&v| v as f32 / 65535.0).collect();
            if !cubes.contains(&cube) {
                cubes.push(cube);
            }
        }
        if cubes.len() >= MOST {
            break;
        }
    }
    // A name not found is looked for again: the camera may be read in the meantime.
    if let (false, Ok(mut found)) = (cubes.is_empty(), FOUND.lock()) {
        found.truncate(7);
        found.insert(0, (name, cubes.clone()));
    }
    cubes
}

/// Capture details of an RW2 from the start of the file; none for other photos.
#[tauri::command]
pub async fn raw_camera(path: String) -> Result<Option<CameraInfo>, CommandError> {
    blocking(move || Ok(raw_head(&path).and_then(|head| raw::camera_info(&head)))).await
}

/// What brings an RW2 nearest to the camera's own JPG inside it; `standard` is the cube from V-Log
/// to the camera's Standard. Handed back to `raw_preview` and `raw_export`.
#[tauri::command]
pub async fn raw_match(app: AppHandle, path: String, standard: Vec<f32>) -> Result<Match, CommandError> {
    blocking(move || {
        if !path.to_ascii_lowercase().ends_with(".rw2") {
            return Ok(Match::default());
        }
        let luts = |name: &str| camera_luts(&app, name).into_iter().filter_map(|c| raw::Cube::new(c).ok()).collect();
        Ok(raw::camera_match(path.as_ref(), &raw::Cube::new(standard)?, luts)?.0)
    })
    .await
}

/// Small upright JPEG from the picture inside the RAW file.
#[tauri::command]
pub async fn raw_thumbnail(path: String) -> Result<Response, CommandError> {
    blocking(move || {
        if let Some(Ok(small)) = raw_head(&path).map(|head| raw::thumbnail(head, 160)) {
            return Ok(Response::new(small));
        }
        Ok(Response::new(raw::thumbnail(read_raw(&path)?, 160)?))
    })
    .await
}

const MODEL_FILE: &str = "rawnind-bayer-1.0.onnx";
#[cfg(any(target_os = "macos", windows))]
const MODEL_URL: &str = "https://github.com/Syerain/onnx-rawdenoise-nind/releases/download/v1/rawdenoise-nind-onnx.zip";
#[cfg(any(target_os = "macos", windows))]
const MODEL_SHA256: &str = "da27509dab6a2915da67e988acd86cf71f9d5bbc8d1aa0ed32933578a887b901";

fn model_path(app: &AppHandle) -> Option<PathBuf> {
    Some(app.path().app_data_dir().ok()?.join("models").join(MODEL_FILE))
}

/// Set when AI noise reduction can run.
fn denoiser(app: &AppHandle) -> Option<denoise::Paths> {
    let paths = denoise::Paths { model: model_path(app)? };
    (denoise::SUPPORTED && paths.model.is_file()).then_some(paths)
}

#[derive(serde::Serialize)]
pub struct DenoiseStatus {
    /// This build can run it.
    supported: bool,
    /// The model has been downloaded.
    installed: bool,
}

#[tauri::command]
pub async fn raw_denoise_status(app: AppHandle) -> Result<DenoiseStatus, CommandError> {
    let supported = denoise::SUPPORTED;
    Ok(DenoiseStatus { supported, installed: supported && model_path(&app).is_some_and(|p| p.is_file()) })
}

/// Download the model (about 29 MB) and check it against its known hash.
#[cfg(any(target_os = "macos", windows))]
#[tauri::command]
pub async fn raw_denoise_install(app: AppHandle) -> Result<(), CommandError> {
    use sha2::{Digest, Sha256};
    let target = model_path(&app).ok_or_else(|| CommandError::new("internal", "no data folder"))?;
    blocking(move || {
        let fail = |e: String| CommandError::new("download", e);
        let zip = ureq::get(MODEL_URL)
            .call()
            .map_err(|e| fail(e.to_string()))?
            .body_mut()
            .with_config()
            .limit(64 * 1024 * 1024)
            .read_to_vec()
            .map_err(|e| fail(e.to_string()))?;
        let mut archive = zip::ZipArchive::new(std::io::Cursor::new(zip)).map_err(|e| fail(e.to_string()))?;
        let mut model = Vec::new();
        archive.by_name("model_bayer.onnx").map_err(|e| fail(e.to_string()))?.take(64 * 1024 * 1024).read_to_end(&mut model).map_err(|e| fail(e.to_string()))?;
        let hash: String = Sha256::digest(&model).iter().map(|b| format!("{b:02x}")).collect();
        if hash != MODEL_SHA256 {
            return Err(fail("the downloaded model does not match".into()));
        }
        let folder = target.parent().ok_or_else(|| fail("no folder".into()))?;
        let write = |e: std::io::Error| CommandError::from(Error::Write(e.to_string()));
        std::fs::create_dir_all(folder).map_err(write)?;
        let staged = target.with_extension("part");
        std::fs::write(&staged, model).map_err(write)?;
        std::fs::rename(&staged, &target).map_err(write)
    })
    .await
}

#[cfg(not(any(target_os = "macos", windows)))]
#[tauri::command]
pub async fn raw_denoise_install(_app: AppHandle) -> Result<(), CommandError> {
    Err(CommandError::new("unsupported", "AI noise reduction is not available on this system yet"))
}

/// Scene-linear preview. Body: 4-byte little-endian length of a JSON header ({width, height,
/// fullWidth, fullHeight, info, lens, denoise, rendered, range, smallWidth, smallHeight}), the header, then 16-bit little-endian
/// RGB of the preview and of the small copy (see `raw::Linear::small`).
#[tauri::command]
pub async fn raw_preview(app: AppHandle, path: String, edge: u32, lens: Option<bool>, dynamic: Option<bool>, own: Option<Match>, denoise: Option<f32>) -> Result<Response, CommandError> {
    blocking(move || {
        if !scan::is_developable(path.as_ref()) {
            return Err(Error::Unsupported.into());
        }
        let p = raw::preview(path.as_ref(), edge.clamp(256, 3200) as usize, lens.unwrap_or(true), dynamic.unwrap_or(false), &own.unwrap_or_default(), denoise.unwrap_or(0.0), denoiser(&app).as_ref())?;
        let header = serde_json::json!({ "width": p.width, "height": p.height, "fullWidth": p.full_width, "fullHeight": p.full_height, "info": p.info, "lens": p.lens, "denoise": p.denoise, "rendered": p.rendered, "range": p.range, "white": p.white, "smallWidth": p.small_width, "smallHeight": p.small_height });
        let header = serde_json::to_vec(&header).map_err(|e| CommandError::new("internal", e.to_string()))?;
        let mut body = Vec::with_capacity(4 + header.len() + (p.data.len() + p.small.len()) * 2);
        body.extend_from_slice(&(header.len() as u32).to_le_bytes());
        body.extend_from_slice(&header);
        body.extend(p.data.iter().chain(&p.small).flat_map(|v| v.to_le_bytes()));
        Ok(Response::new(body))
    })
    .await
}

/// Develop one photo at full size with `develop` and `cube` (V-Log in, red fastest) and save
/// it as JPG, or as WebP or HEIF when `output` says so; returns the saved path. The photo itself is only read.
#[tauri::command]
pub async fn raw_export(app: AppHandle, source: String, destination: String, develop: raw::Develop, cube: Vec<f32>, output: Option<raw::Output>, caption: Option<Vec<u8>>) -> Result<String, CommandError> {
    blocking(move || {
        let source = PathBuf::from(source);
        if !scan::is_developable(&source) {
            return Err(Error::Unsupported.into());
        }
        let output = output.unwrap_or_default();
        let extension = if output.heif { "heic" } else if output.webp.is_some() { "webp" } else { "jpg" };
        let bytes = raw::render_jpeg(&source, develop, &raw::Cube::new(cube)?, &output, caption.as_deref(), export::JPEG_QUALITY, denoiser(&app).as_ref())?;
        let stem = source.file_stem().and_then(|s| s.to_str()).unwrap_or("photo");
        Ok(export::write_new(destination.as_ref(), stem, extension, &bytes)?.display().to_string())
    })
    .await
}

/// Show a saved photo in Finder or Explorer. It is only selected there, never opened.
#[tauri::command]
pub async fn raw_reveal(app: AppHandle, path: String) -> Result<(), CommandError> {
    blocking(move || {
        let path = PathBuf::from(path);
        if !path.is_file() {
            return Err(Error::Read("the file is no longer there".into()).into());
        }
        app.opener().reveal_item_in_dir(path).map_err(|e| CommandError::new("internal", e.to_string()))
    })
    .await
}

/// JPG and HEIF photos in `folder` (and its subfolders when `recursive`), skipping the `exclude` tree.
#[tauri::command]
pub async fn courier_list(folder: String, recursive: bool, exclude: Option<String>) -> Result<Vec<PhotoEntry>, CommandError> {
    blocking(move || Ok(scan::list(folder.as_ref(), Kind::Sendable, recursive, exclude.as_deref().map(AsRef::as_ref))?)).await
}

/// Photos already in the destination folder (top level only).
#[tauri::command]
pub async fn courier_list_saved(folder: String) -> Result<Vec<PhotoEntry>, CommandError> {
    blocking(move || Ok(scan::list(folder.as_ref(), Kind::AnyPhoto, false, None)?)).await
}

/// Small upright JPEG for the list.
#[tauri::command]
pub async fn courier_thumbnail(path: String) -> Result<Response, CommandError> {
    blocking(move || Ok(Response::new(image::thumbnail(&read(&path)?, 160)?))).await
}

/// Upright preview whose longer edge is at most `edge`. Body: 4-byte little-endian length of a
/// JSON header ({width, height, info}: full upright size and capture details), the header, then
/// the JPEG.
#[tauri::command]
pub async fn courier_preview(path: String, edge: u32) -> Result<Response, CommandError> {
    blocking(move || {
        let preview = image::preview(&read(&path)?, edge.clamp(256, 4096))?;
        let header = serde_json::json!({ "width": preview.width, "height": preview.height, "info": preview.info });
        let header = serde_json::to_vec(&header).map_err(|e| CommandError::new("internal", e.to_string()))?;
        let mut body = Vec::with_capacity(4 + header.len() + preview.jpeg.len());
        body.extend_from_slice(&(header.len() as u32).to_le_bytes());
        body.extend_from_slice(&header);
        body.extend_from_slice(&preview.jpeg);
        Ok(Response::new(body))
    })
    .await
}

/// Send one photo; returns the saved path. `webp` = WebP quality and `heif` = save as HEIF; without them the JPG format stays.
/// `adjust` = slider values (missing ones count as 0). `heifToJpeg` (default true) saves
/// unchanged HEIF photos as JPG instead of copying them. `long_edge` shrinks the picture to that
/// size and `frame` puts a border around it, with `caption` as its text mask. `strip` leaves the
/// capture details out.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn courier_export(source: String, destination: String, level: f64, adjust: Option<Adjust>, webp: Option<u8>, heif: Option<bool>, heif_to_jpeg: Option<bool>, long_edge: Option<u32>, frame: Option<raw::Frame>, caption: Option<Vec<u8>>, strip: Option<bool>) -> Result<String, CommandError> {
    blocking(move || {
        if !scan::is_sendable(source.as_ref()) && !scan::is_webp(source.as_ref()) {
            return Err(Error::Unsupported.into());
        }
        let job = Job {
            source: source.into(),
            destination: destination.into(),
            level: if level.is_finite() { level } else { 0.0 },
            adjust: adjust.unwrap_or_default(),
            format: if heif == Some(true) { Format::Heif } else { webp.map_or(Format::Original, Format::WebP) },
            heif_to_jpeg: heif_to_jpeg.unwrap_or(true),
            strip: strip.unwrap_or(false),
            long_edge,
            frame,
            caption,
        };
        Ok(photo_courier::export(&job)?.display().to_string())
    })
    .await
}
