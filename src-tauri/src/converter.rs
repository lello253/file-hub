use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs::{self, File};
use std::io::{Cursor, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use calamine::{open_workbook_auto, Data, Reader as CalamineReader};
use flate2::read::GzDecoder;
use flate2::write::GzEncoder;
use flate2::Compression;
use futures_util::StreamExt;
use image::codecs::jpeg::JpegEncoder;
use image::codecs::png::{CompressionType as PngCompression, FilterType as PngFilter, PngEncoder};
use image::imageops::FilterType;
use image::{ColorType, DynamicImage, GenericImageView, ImageEncoder, ImageFormat, Rgba, RgbaImage};
use lopdf::{dictionary, Document, Object, ObjectId, Stream};
use pulldown_cmark::{html, Event as MdEvent, Options as MdOptions, Parser as MdParser, TagEnd};
use quick_xml::events::{BytesDecl, BytesEnd, BytesStart, BytesText, Event as XmlEvent};
use quick_xml::{Reader as XmlReader, Writer as XmlWriter};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use tauri::{AppHandle, Emitter, State};

use crate::commands::sanitize_within_root;
use crate::indexer::FileHubState;

pub const DEFAULT_CONVERTED_SUBDIR: &str = "Download/FileHub Converted";

// ============================================================================
// Persistent Settings & Shared State
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConverterSettings {
    /// "converted_folder" | "same_as_source"
    pub output_mode: String,
    /// Optional custom relative/absolute directory inside storage root
    #[serde(default)]
    pub custom_output_dir: String,
    /// Optional local Debian MORPH companion server URL (e.g. "http://192.168.1.50:8787")
    #[serde(default)]
    pub remote_server_url: String,
    /// Optional API key sent as `X-API-Key`
    #[serde(default)]
    pub remote_api_key: String,
}

impl Default for ConverterSettings {
    fn default() -> Self {
        Self {
            output_mode: "converted_folder".to_string(),
            custom_output_dir: String::new(),
            remote_server_url: String::new(),
            remote_api_key: String::new(),
        }
    }
}

pub struct ConverterState {
    settings_path: PathBuf,
    settings: Mutex<ConverterSettings>,
    active_jobs: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

impl ConverterState {
    pub fn initialize(storage_root: &Path) -> Self {
        let settings_path = resolve_settings_path(storage_root);
        let loaded = load_settings_from(&settings_path);
        Self {
            settings_path,
            settings: Mutex::new(loaded),
            active_jobs: Mutex::new(HashMap::new()),
        }
    }

    fn get_settings(&self) -> ConverterSettings {
        self.settings
            .lock()
            .map(|s| s.clone())
            .unwrap_or_default()
    }

    fn save_settings(&self, next: ConverterSettings) -> Result<ConverterSettings, String> {
        if let Some(parent) = self.settings_path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let json = serde_json::to_string_pretty(&next)
            .map_err(|e| format!("Errore serializzazione impostazioni: {e}"))?;
        let _ = fs::write(&self.settings_path, json);
        if let Ok(mut guard) = self.settings.lock() {
            *guard = next.clone();
        }
        Ok(next)
    }

    fn register_job(&self, job_id: &str) -> Arc<AtomicBool> {
        let flag = Arc::new(AtomicBool::new(false));
        if let Ok(mut map) = self.active_jobs.lock() {
            map.insert(job_id.to_string(), flag.clone());
        }
        flag
    }

    fn unregister_job(&self, job_id: &str) {
        if let Ok(mut map) = self.active_jobs.lock() {
            map.remove(job_id);
        }
    }

    fn cancel_job(&self, job_id: &str) -> bool {
        if let Ok(map) = self.active_jobs.lock() {
            if let Some(flag) = map.get(job_id) {
                flag.store(true, Ordering::SeqCst);
                return true;
            }
        }
        false
    }
}

fn resolve_settings_path(storage_root: &Path) -> PathBuf {
    #[cfg(target_os = "android")]
    {
        return storage_root.join(".filehub_converter_settings.json");
    }
    #[cfg(not(target_os = "android"))]
    {
        storage_root.join(".filehub_converter_settings.json")
    }
}

fn load_settings_from(path: &Path) -> ConverterSettings {
    fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str::<ConverterSettings>(&s).ok())
        .unwrap_or_default()
}

// ============================================================================
// Public DTOs (camelCase for TypeScript)
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConvertOption {
    pub id: String,
    pub label: String,
    pub target_ext: String,
    /// "local" | "remote"
    pub engine: String,
    pub category: String,
    pub description: String,
    pub supports_quality: bool,
    pub supports_resize: bool,
    pub supports_page_range: bool,
    pub supports_rotate_angle: bool,
    pub supports_archive_level: bool,
    pub requires_multi: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConvertCapabilities {
    pub category: String,
    pub primary_ext: String,
    pub options: Vec<ConvertOption>,
    pub default_output_dir: String,
    pub remote_configured: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConvertJobRequest {
    pub job_id: String,
    pub files: Vec<String>,
    pub action: String,
    pub target_format: String,
    /// "lossless" | "balanced" | "compact"
    #[serde(default = "default_quality")]
    pub quality: String,
    /// Optional override: "converted_folder" | "same_as_source"
    #[allow(dead_code)]
    pub output_mode: Option<String>,
    /// Image resize: "none" | "max_edge" | "width" | "height" | "percent"
    pub resize_mode: Option<String>,
    pub resize_value: Option<u32>,
    #[allow(dead_code)]
    pub strip_exif: Option<bool>,
    /// PDF page range: e.g. "1-3, 5"
    pub page_range: Option<String>,
    /// PDF rotation: 90 | 180 | 270
    pub rotate_angle: Option<i64>,
    /// Archive level: "store" | "fast" | "normal" | "max"
    pub archive_level: Option<String>,
    pub archive_name: Option<String>,
    pub sheet_name: Option<String>,
}

fn default_quality() -> String {
    "balanced".to_string()
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkJobRequest {
    pub job_id: String,
    pub url: String,
    /// "auto" | "mp4" | "mp4_compat" | "mp3" | "wav" | "flac" | "thumbnail" | "subtitles" | "direct"
    pub preset: String,
    #[serde(default = "default_quality")]
    pub quality: String,
    pub resolution: Option<u32>,
    pub start_time: Option<String>,
    pub end_time: Option<String>,
    /// Optional local post-conversion after direct download (e.g. "webp", "jpg", "png", "json")
    pub post_convert_format: Option<String>,
    #[allow(dead_code)]
    pub output_mode: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConvertProgressEvent {
    pub job_id: String,
    pub percent: f64,
    pub detail: String,
    /// "running" | "done" | "error" | "cancelled"
    pub status: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConvertJobResult {
    pub job_id: String,
    pub outputs: Vec<String>,
    pub primary_output: String,
    pub note: String,
    /// "local" | "remote" | "direct-download"
    pub engine: String,
    pub output_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerHealthResult {
    pub online: bool,
    pub url: String,
    pub message: String,
    pub capabilities: Vec<String>,
}

// ============================================================================
// Progress & Cancellation Helpers
// ============================================================================

fn emit_progress(app: &AppHandle, job_id: &str, percent: f64, detail: impl Into<String>, status: &str) {
    let _ = app.emit(
        "convert-progress",
        ConvertProgressEvent {
            job_id: job_id.to_string(),
            percent: percent.clamp(0.0, 100.0),
            detail: detail.into(),
            status: status.to_string(),
        },
    );
}

fn check_cancelled(cancel: &AtomicBool) -> Result<(), String> {
    if cancel.load(Ordering::SeqCst) {
        Err("Conversione annullata dall'utente".to_string())
    } else {
        Ok(())
    }
}

// ============================================================================
// Safe Output Path Resolution (MORPH Anti-Overwrite Strategy)
// ============================================================================

fn default_converted_dir(storage_root: &Path, settings: &ConverterSettings) -> PathBuf {
    let custom = settings.custom_output_dir.trim();
    if !custom.is_empty() {
        if let Ok(valid) = sanitize_within_root(storage_root, custom) {
            return valid;
        }
    }
    storage_root.join(DEFAULT_CONVERTED_SUBDIR)
}

fn resolve_target_dir(
    storage_root: &Path,
    source: &Path,
    settings: &ConverterSettings,
    output_mode_override: Option<&str>,
) -> PathBuf {
    let mode = output_mode_override.unwrap_or(&settings.output_mode);
    if mode == "same_as_source" {
        source
            .parent()
            .map(|p| p.to_path_buf())
            .unwrap_or_else(|| default_converted_dir(storage_root, settings))
    } else {
        default_converted_dir(storage_root, settings)
    }
}

pub fn sanitize_filename(name: &str) -> String {
    let invalid = ['<', '>', ':', '"', '/', '\\', '|', '?', '*'];
    let cleaned: String = name
        .chars()
        .map(|c| {
            if invalid.contains(&c) || c.is_control() {
                '_'
            } else {
                c
            }
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.').to_string();
    if trimmed.is_empty() {
        "filehub_output".to_string()
    } else {
        trimmed.chars().take(120).collect()
    }
}

pub fn archive_stem(path: &Path) -> String {
    let fname = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("archivio");
    let lower = fname.to_lowercase();
    for compound in [".tar.gz", ".tar.bz2", ".tar.xz", ".tar.zst"] {
        if lower.ends_with(compound) {
            let cut = fname.len() - compound.len();
            let s = &fname[..cut];
            if !s.is_empty() {
                return s.to_string();
            }
        }
    }
    path.file_stem()
        .and_then(|s| s.to_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("archivio")
        .to_string()
}

pub fn safe_output_path(
    source: &Path,
    target_dir: &Path,
    suffix: &str,
    new_ext: &str,
    extra_protected: &[PathBuf],
) -> Result<PathBuf, String> {
    fs::create_dir_all(target_dir)
        .map_err(|e| format!("Impossibile creare la cartella di output: {e}"))?;

    let ext = new_ext.trim().trim_start_matches('.').to_lowercase();
    let stem = source
        .file_stem()
        .and_then(|s| s.to_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("output");

    let same_dir = match (
        fs::canonicalize(target_dir),
        source.parent().and_then(|p| fs::canonicalize(p).ok()),
    ) {
        (Ok(a), Some(b)) => a == b,
        _ => target_dir == source.parent().unwrap_or(target_dir),
    };

    let effective_suffix = if !suffix.is_empty() {
        suffix
    } else if same_dir {
        "_converted"
    } else {
        ""
    };

    let mut protected = HashSet::new();
    if let Ok(p) = fs::canonicalize(source) {
        protected.insert(p);
    }
    for extra in extra_protected {
        if let Ok(p) = fs::canonicalize(extra) {
            protected.insert(p);
        }
    }

    let base = format!("{}{}", sanitize_filename(stem), effective_suffix);
    let mut candidate = if ext.is_empty() {
        target_dir.join(&base)
    } else {
        target_dir.join(format!("{base}.{ext}"))
    };
    let mut counter: u32 = 2;

    loop {
        let collides_source = candidate
            .canonicalize()
            .map(|c| protected.contains(&c))
            .unwrap_or(false);
        if !candidate.exists() && !collides_source {
            return Ok(candidate);
        }
        candidate = if ext.is_empty() {
            target_dir.join(format!("{base}_{counter}"))
        } else {
            target_dir.join(format!("{base}_{counter}.{ext}"))
        };
        counter += 1;
    }
}

fn safe_output_dir(target_parent: &Path, folder_name: &str) -> Result<PathBuf, String> {
    fs::create_dir_all(target_parent)
        .map_err(|e| format!("Impossibile creare la cartella di destinazione: {e}"))?;

    let clean = sanitize_filename(folder_name);
    let mut candidate = target_parent.join(&clean);
    let mut counter: u32 = 2;
    while candidate.exists() {
        candidate = target_parent.join(format!("{clean}_{counter}"));
        counter += 1;
    }
    fs::create_dir_all(&candidate)
        .map_err(|e| format!("Impossibile creare la cartella di estrazione: {e}"))?;
    Ok(candidate)
}

fn safe_named_file_in_dir(target_dir: &Path, raw_filename: &str) -> Result<PathBuf, String> {
    fs::create_dir_all(target_dir)
        .map_err(|e| format!("Impossibile creare la cartella di output: {e}"))?;
    let p = Path::new(raw_filename);
    let ext = p
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_lowercase())
        .unwrap_or_default();
    let stem = p
        .file_stem()
        .and_then(|s| s.to_str())
        .map(sanitize_filename)
        .unwrap_or_else(|| "download".to_string());

    let mut candidate = if ext.is_empty() {
        target_dir.join(&stem)
    } else {
        target_dir.join(format!("{stem}.{ext}"))
    };
    let mut counter = 2u32;
    while candidate.exists() {
        candidate = if ext.is_empty() {
            target_dir.join(format!("{stem}_{counter}"))
        } else {
            target_dir.join(format!("{stem}_{counter}.{ext}"))
        };
        counter += 1;
    }
    Ok(candidate)
}

fn detect_extension(path: &Path) -> String {
    let lower = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_lowercase();
    if lower.ends_with(".tar.gz") {
        return "tar.gz".to_string();
    }
    path.extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_lowercase())
        .unwrap_or_default()
}

fn sum_output_bytes(outputs: &[String]) -> u64 {
    outputs
        .iter()
        .map(|p| fs::metadata(p).map(|m| if m.is_file() { m.len() } else { 0 }).unwrap_or(0))
        .sum()
}

// ============================================================================
// Dynamic Capabilities Catalog (File Extension -> Compatible Formats)
// ============================================================================

fn mk_opt(
    id: &str,
    label: &str,
    target_ext: &str,
    engine: &str,
    category: &str,
    description: &str,
) -> ConvertOption {
    ConvertOption {
        id: id.to_string(),
        label: label.to_string(),
        target_ext: target_ext.to_string(),
        engine: engine.to_string(),
        category: category.to_string(),
        description: description.to_string(),
        supports_quality: false,
        supports_resize: false,
        supports_page_range: false,
        supports_rotate_angle: false,
        supports_archive_level: false,
        requires_multi: false,
    }
}

pub fn build_capabilities(
    paths: &[String],
    storage_root: &Path,
    settings: &ConverterSettings,
) -> ConvertCapabilities {
    let default_dir = default_converted_dir(storage_root, settings)
        .to_string_lossy()
        .into_owned();
    let remote_configured = !settings.remote_server_url.trim().is_empty();

    if paths.is_empty() {
        return ConvertCapabilities {
            category: "empty".to_string(),
            primary_ext: String::new(),
            options: Vec::new(),
            default_output_dir: default_dir,
            remote_configured,
        };
    }

    let path_bufs: Vec<PathBuf> = paths.iter().map(PathBuf::from).collect();
    let any_dir = path_bufs.iter().any(|p| p.is_dir());
    let exts: Vec<String> = path_bufs.iter().map(|p| detect_extension(p)).collect();
    let primary_ext = exts[0].clone();
    let multi = paths.len() > 1;

    // Folder or heterogeneous batch -> Archive compression (plus merge if all images or all PDFs)
    let is_local_image = |e: &str| {
        matches!(e, "png" | "jpg" | "jpeg" | "webp" | "bmp" | "gif" | "tif" | "tiff" | "ico")
    };
    let is_remote_image = |e: &str| matches!(e, "heic" | "heif" | "avif");
    let is_svg = |e: &str| e == "svg";
    let is_pdf = |e: &str| e == "pdf";
    let is_subtitle = |e: &str| matches!(e, "srt" | "vtt");
    let is_data = |e: &str| {
        matches!(e, "csv" | "json" | "yaml" | "yml" | "toml" | "xml" | "xlsx" | "xls" | "md" | "markdown")
    };
    let is_local_archive = |e: &str| matches!(e, "zip" | "tar" | "tar.gz" | "tgz" | "gz");
    let is_remote_archive = |e: &str| matches!(e, "7z" | "rar");
    let is_video = |e: &str| {
        matches!(e, "mp4" | "mkv" | "mov" | "webm" | "avi" | "m4v" | "wmv" | "flv" | "ts" | "3gp")
    };
    let is_audio = |e: &str| {
        matches!(e, "mp3" | "wav" | "m4a" | "ogg" | "oga" | "flac" | "aac" | "opus" | "wma")
    };
    let is_office = |e: &str| matches!(e, "docx" | "doc" | "pptx" | "ppt" | "odt" | "odp");

    let mut options: Vec<ConvertOption> = Vec::new();
    let category: &str;

    if any_dir {
        category = "archive";
        let mut z = mk_opt("zip_compress", "ZIP", "zip", "local", "archive", "Comprimi cartella e file in archivio .ZIP locale");
        z.supports_archive_level = true;
        options.push(z);
        let mut tg = mk_opt("tar_gz_compress", "TAR.GZ", "tar.gz", "local", "archive", "Comprimi in archivio compresso .TAR.GZ");
        tg.supports_archive_level = true;
        options.push(tg);
    } else if exts.iter().all(|e| is_local_image(e)) {
        category = "image";
        for (id, label, desc) in [
            ("webp", "WEBP", "WebP lossless/ottimizzato in Rust puro"),
            ("jpg", "JPG", "JPEG universale con qualità configurabile"),
            ("png", "PNG", "PNG lossless con trasparenza"),
            ("bmp", "BMP", "Bitmap non compresso"),
            ("tiff", "TIFF", "TIFF ad alta fedeltà"),
            ("gif", "GIF", "GIF statica compatibile"),
        ] {
            if !multi && (primary_ext == id || (id == "jpg" && primary_ext == "jpeg") || (id == "tiff" && primary_ext == "tif")) {
                continue;
            }
            let mut opt = mk_opt(id, label, id, "local", "image", desc);
            opt.supports_quality = matches!(id, "jpg" | "png" | "webp");
            opt.supports_resize = true;
            options.push(opt);
        }

        let mut ico_opt = mk_opt("ico", "ICO", "ico", "local", "image", "Icona multi-risoluzione (16–256 px)");
        ico_opt.supports_resize = false;
        options.push(ico_opt);

        let mut pdf_opt = mk_opt(
            "images_to_pdf",
            "PDF",
            "pdf",
            "local",
            "image",
            if multi { "Unisci tutte le immagini in un unico PDF" } else { "Esporta immagine in documento PDF" },
        );
        pdf_opt.supports_quality = true;
        pdf_opt.supports_resize = true;
        options.push(pdf_opt);

        let mut exif_opt = mk_opt("strip_exif", "Rimuovi EXIF", &primary_ext, "local", "image", "Rimuove metadati fotocamera/GPS mantenendo il formato");
        exif_opt.supports_quality = true;
        options.push(exif_opt);

        let mut zip_opt = mk_opt("zip_compress", "ZIP", "zip", "local", "archive", "Impacchetta le immagini in un archivio .ZIP");
        zip_opt.supports_archive_level = true;
        options.push(zip_opt);
    } else if exts.iter().all(|e| is_remote_image(e)) {
        category = "image";
        for (id, label, ext) in [
            ("remote_convert", "JPG (Server)", "jpg"),
            ("remote_convert_png", "PNG (Server)", "png"),
            ("remote_convert_webp", "WEBP (Server)", "webp"),
        ] {
            let mut opt = mk_opt(
                id,
                label,
                ext,
                "remote",
                "image",
                "Decodifica HEIC/AVIF ad alta qualità tramite mini-PC Debian",
            );
            opt.supports_quality = true;
            options.push(opt);
        }
        let mut z = mk_opt("zip_compress", "ZIP", "zip", "local", "archive", "Comprimi in archivio .ZIP locale");
        z.supports_archive_level = true;
        options.push(z);
    } else if exts.iter().all(|e| is_svg(e)) {
        category = "svg";
        let mut png = mk_opt("svg_png", "PNG", "png", "local", "svg", "Rasterizza vettoriale SVG in PNG trasparente ad alta nitidezza (Canvas WebView)");
        png.supports_resize = true;
        options.push(png);
        let mut z = mk_opt("zip_compress", "ZIP", "zip", "local", "archive", "Comprimi in archivio .ZIP locale");
        z.supports_archive_level = true;
        options.push(z);
    } else if exts.iter().all(|e| is_pdf(e)) {
        category = "pdf";
        if multi {
            let mut m = mk_opt("pdf_merge", "Unisci PDF", "pdf", "local", "pdf", "Unisci tutti i PDF selezionati nell'ordine mostrato");
            m.requires_multi = true;
            options.push(m);
        }
        let mut ex = mk_opt("pdf_extract", "Estrai pagine", "pdf", "local", "pdf", "Estrai un intervallo di pagine (es. 1-3, 5) in un nuovo PDF");
        ex.supports_page_range = true;
        options.push(ex);

        let mut rot = mk_opt("pdf_rotate", "Ruota PDF", "pdf", "local", "pdf", "Ruota le pagine di 90°, 180° o 270° localmente");
        rot.supports_page_range = true;
        rot.supports_rotate_angle = true;
        options.push(rot);

        if !multi {
            let mut m = mk_opt("pdf_merge", "Unisci PDF", "pdf", "local", "pdf", "Aggiungi almeno un secondo PDF per unirli");
            m.requires_multi = true;
            options.push(m);
        }

        let mut comp = mk_opt("remote_pdf_compress", "Comprimi (Server)", "pdf", "remote", "pdf", "Ricomprime immagini scansionate nel PDF via PyMuPDF sul server Debian");
        comp.supports_quality = true;
        options.push(comp);

        let mut to_img = mk_opt("remote_pdf_images", "PNG Pagine (Server)", "zip", "remote", "pdf", "Renderizza le pagine del PDF in immagini ad alta risoluzione sul server Debian");
        to_img.supports_page_range = true;
        options.push(to_img);

        let mut z = mk_opt("zip_compress", "ZIP", "zip", "local", "archive", "Comprimi PDF in archivio .ZIP locale");
        z.supports_archive_level = true;
        options.push(z);
    } else if exts.iter().all(|e| is_subtitle(e)) {
        category = "subtitle";
        if primary_ext != "srt" || multi {
            options.push(mk_opt("srt", "SRT", "srt", "local", "subtitle", "Converti sottotitoli in SubRip (.srt) istantaneamente"));
        }
        if primary_ext != "vtt" || multi {
            options.push(mk_opt("vtt", "VTT", "vtt", "local", "subtitle", "Converti sottotitoli in WebVTT (.vtt) istantaneamente"));
        }
        options.push(mk_opt("zip_compress", "ZIP", "zip", "local", "archive", "Comprimi sottotitoli in .ZIP"));
    } else if exts.iter().all(|e| is_data(e)) {
        category = "data";
        match primary_ext.as_str() {
            "csv" => {
                options.push(mk_opt("json", "JSON", "json", "local", "data", "Converte CSV (auto-separatore ,/;) in JSON strutturato"));
                options.push(mk_opt("xlsx", "XLSX", "xlsx", "local", "data", "Crea foglio Excel .xlsx formattato in Rust puro"));
            }
            "json" => {
                options.push(mk_opt("csv", "CSV", "csv", "local", "data", "Esporta array/oggetti JSON in tabella CSV"));
                options.push(mk_opt("xlsx", "XLSX", "xlsx", "local", "data", "Crea foglio Excel .xlsx da JSON"));
                options.push(mk_opt("yaml", "YAML", "yaml", "local", "data", "Converti configurazione JSON in YAML"));
                options.push(mk_opt("toml", "TOML", "toml", "local", "data", "Converti configurazione JSON in TOML"));
                options.push(mk_opt("xml", "XML", "xml", "local", "data", "Converti struttura JSON in XML"));
            }
            "xlsx" | "xls" => {
                options.push(mk_opt("csv", "CSV", "csv", "local", "data", "Estrae il foglio Excel in CSV compatibile"));
                options.push(mk_opt("json", "JSON", "json", "local", "data", "Estrae il foglio Excel in JSON strutturato"));
            }
            "yaml" | "yml" => {
                options.push(mk_opt("json", "JSON", "json", "local", "data", "Converti YAML in JSON formattato"));
                options.push(mk_opt("toml", "TOML", "toml", "local", "data", "Converti YAML in TOML"));
                options.push(mk_opt("xml", "XML", "xml", "local", "data", "Converti YAML in XML"));
            }
            "toml" => {
                options.push(mk_opt("json", "JSON", "json", "local", "data", "Converti TOML in JSON formattato"));
                options.push(mk_opt("yaml", "YAML", "yaml", "local", "data", "Converti TOML in YAML"));
                options.push(mk_opt("xml", "XML", "xml", "local", "data", "Converti TOML in XML"));
            }
            "xml" => {
                options.push(mk_opt("json", "JSON", "json", "local", "data", "Converti XML in JSON"));
                options.push(mk_opt("yaml", "YAML", "yaml", "local", "data", "Converti XML in YAML"));
                options.push(mk_opt("toml", "TOML", "toml", "local", "data", "Converti XML in TOML"));
            }
            "md" | "markdown" => {
                options.push(mk_opt("html", "HTML", "html", "local", "data", "Esporta Markdown in pagina HTML5 leggibile con stile pulito"));
                options.push(mk_opt("txt", "TXT", "txt", "local", "data", "Estrae testo puro rimuovendo la sintassi Markdown"));
                options.push(mk_opt("remote_md_pdf", "PDF (Server)", "pdf", "remote", "data", "Genera PDF impaginato A4 sul server Debian"));
            }
            _ => {}
        }
        options.push(mk_opt("zip_compress", "ZIP", "zip", "local", "archive", "Comprimi in archivio .ZIP"));
    } else if exts.iter().all(|e| is_local_archive(e)) {
        category = "archive";
        options.push(mk_opt("archive_extract", "Estrai", "", "local", "archive", "Estrae in una cartella pulita evitando doppie cartelle annidate"));
        if primary_ext != "zip" || multi {
            let mut to_zip = mk_opt("archive_to_zip", "Converti → ZIP", "zip", "local", "archive", "Riconverte l'archivio in formato .ZIP universale");
            to_zip.supports_archive_level = true;
            options.push(to_zip);
        }
        if !matches!(primary_ext.as_str(), "tar.gz" | "tgz") || multi {
            let mut to_tgz = mk_opt("archive_to_tar_gz", "Converti → TAR.GZ", "tar.gz", "local", "archive", "Riconverte l'archivio in .TAR.GZ compresso");
            to_tgz.supports_archive_level = true;
            options.push(to_tgz);
        }
        let mut z = mk_opt("zip_compress", "Comprimi ZIP", "zip", "local", "archive", "Impacchetta gli archivi insieme in un unico .ZIP");
        z.supports_archive_level = true;
        options.push(z);
    } else if exts.iter().all(|e| is_remote_archive(e)) {
        category = "archive";
        options.push(mk_opt("remote_archive_zip", "Converti → ZIP (Server)", "zip", "remote", "archive", "Estrae RAR/7Z sul server Debian e restituisce un .ZIP pronto per Android"));
        options.push(mk_opt("zip_compress", "Impacchetta ZIP", "zip", "local", "archive", "Avvolge il file in un archivio .ZIP locale"));
    } else if exts.iter().all(|e| is_video(e)) {
        category = "video";
        for (id, label, ext, desc) in [
            ("remote_mp4", "MP4 (Server)", "mp4", "Conversione H.264 universale tramite FFmpeg sul server Debian"),
            ("remote_mkv", "MKV (Server)", "mkv", "Contenitore Matroska tramite FFmpeg sul server Debian"),
            ("remote_webm", "WEBM (Server)", "webm", "WebM VP9/Opus leggero tramite server Debian"),
            ("remote_gif", "GIF (Server)", "gif", "Genera GIF animata ottimizzata tramite server Debian"),
            ("remote_extract_mp3", "Estrai MP3 (Server)", "mp3", "Estrae la traccia audio in MP3 sul server Debian"),
        ] {
            let mut opt = mk_opt(id, label, ext, "remote", "video", desc);
            opt.supports_quality = true;
            options.push(opt);
        }
        let mut z = mk_opt("zip_compress", "ZIP", "zip", "local", "archive", "Comprimi video in archivio .ZIP locale");
        z.supports_archive_level = true;
        options.push(z);
    } else if exts.iter().all(|e| is_audio(e)) {
        category = "audio";
        for (id, label, ext, desc) in [
            ("remote_mp3", "MP3 (Server)", "mp3", "Codifica MP3 tramite FFmpeg sul server Debian"),
            ("remote_wav", "WAV (Server)", "wav", "Audio PCM lossless tramite server Debian"),
            ("remote_flac", "FLAC (Server)", "flac", "Audio lossless compresso tramite server Debian"),
            ("remote_m4a", "M4A (Server)", "m4a", "Audio AAC tramite server Debian"),
            ("remote_ogg", "OGG (Server)", "ogg", "Audio Vorbis/Opus tramite server Debian"),
        ] {
            if !multi && primary_ext == ext {
                continue;
            }
            let mut opt = mk_opt(id, label, ext, "remote", "audio", desc);
            opt.supports_quality = matches!(ext, "mp3" | "m4a" | "ogg");
            options.push(opt);
        }
        let mut z = mk_opt("zip_compress", "ZIP", "zip", "local", "archive", "Comprimi audio in archivio .ZIP locale");
        z.supports_archive_level = true;
        options.push(z);
    } else if exts.iter().all(|e| is_office(e)) {
        category = "office";
        options.push(mk_opt("remote_office_pdf", "PDF (Server)", "pdf", "remote", "office", "Conversione documento Office → PDF via LibreOffice headless sul server Debian"));
        let mut z = mk_opt("zip_compress", "ZIP", "zip", "local", "archive", "Comprimi documento in archivio .ZIP locale");
        z.supports_archive_level = true;
        options.push(z);
    } else {
        category = "archive";
        let mut z = mk_opt("zip_compress", "ZIP", "zip", "local", "archive", "Comprimi i file selezionati in un archivio .ZIP");
        z.supports_archive_level = true;
        options.push(z);
        let mut tg = mk_opt("tar_gz_compress", "TAR.GZ", "tar.gz", "local", "archive", "Comprimi i file selezionati in un archivio .TAR.GZ");
        tg.supports_archive_level = true;
        options.push(tg);
    }

    ConvertCapabilities {
        category: category.to_string(),
        primary_ext,
        options,
        default_output_dir: default_dir,
        remote_configured,
    }
}

// ============================================================================
// Pure-Rust Image Conversions + Resize + Strip EXIF + Multi-Res ICO + Images->PDF
// ============================================================================

fn quality_to_jpeg(quality: &str) -> u8 {
    match quality {
        "lossless" => 95,
        "compact" => 68,
        _ => 85,
    }
}

fn apply_image_resize(img: DynamicImage, mode: Option<&str>, value: Option<u32>) -> DynamicImage {
    let Some(mode) = mode else { return img };
    let Some(val) = value.filter(|&v| v > 0) else { return img };
    if mode == "none" {
        return img;
    }

    let (w, h) = img.dimensions();
    if w == 0 || h == 0 {
        return img;
    }

    let (nw, nh) = match mode {
        "percent" => {
            let pct = (val.clamp(5, 400)) as f64 / 100.0;
            (((w as f64) * pct).round().max(1.0) as u32, ((h as f64) * pct).round().max(1.0) as u32)
        }
        "width" => {
            let nw = val.clamp(16, 12000);
            let nh = ((h as f64) * (nw as f64 / w as f64)).round().max(1.0) as u32;
            (nw, nh)
        }
        "height" => {
            let nh = val.clamp(16, 12000);
            let nw = ((w as f64) * (nh as f64 / h as f64)).round().max(1.0) as u32;
            (nw, nh)
        }
        "max_edge" => {
            let max_dim = w.max(h);
            let target = val.clamp(16, 12000);
            if max_dim <= target {
                (w, h)
            } else {
                let scale = target as f64 / max_dim as f64;
                (((w as f64) * scale).round().max(1.0) as u32, ((h as f64) * scale).round().max(1.0) as u32)
            }
        }
        _ => (w, h),
    };

    if (nw, nh) == (w, h) {
        img
    } else {
        img.resize_exact(nw, nh, FilterType::Lanczos3)
    }
}

fn flatten_alpha_on_white(img: &DynamicImage) -> image::RgbImage {
    let rgba = img.to_rgba8();
    let (w, h) = rgba.dimensions();
    let mut rgb = image::RgbImage::new(w, h);
    for (x, y, px) in rgba.enumerate_pixels() {
        let a = px[3] as f32 / 255.0;
        let inv = 1.0 - a;
        let r = (px[0] as f32 * a + 255.0 * inv).round().clamp(0.0, 255.0) as u8;
        let g = (px[1] as f32 * a + 255.0 * inv).round().clamp(0.0, 255.0) as u8;
        let b = (px[2] as f32 * a + 255.0 * inv).round().clamp(0.0, 255.0) as u8;
        rgb.put_pixel(x, y, image::Rgb([r, g, b]));
    }
    rgb
}

fn save_multi_res_ico(img: &DynamicImage, out_path: &Path) -> Result<(), String> {
    let rgba = img.to_rgba8();
    let (w, h) = rgba.dimensions();
    let side = w.max(h).max(256);

    // Center-pad into square transparent canvas so icon is never stretched
    let mut square = RgbaImage::from_pixel(side, side, Rgba([0, 0, 0, 0]));
    let off_x = (side - w) / 2;
    let off_y = (side - h) / 2;
    for (x, y, px) in rgba.enumerate_pixels() {
        square.put_pixel(x + off_x, y + off_y, *px);
    }
    let dyn_sq = DynamicImage::ImageRgba8(square);

    let mut icon_dir = ico::IconDir::new(ico::ResourceType::Icon);
    for &sz in &[16u32, 32, 48, 64, 128, 256] {
        let resized = dyn_sq.resize_exact(sz, sz, FilterType::Lanczos3).to_rgba8();
        let entry_img = ico::IconImage::from_rgba_data(sz, sz, resized.into_raw());
        let entry = ico::IconDirEntry::encode(&entry_img)
            .map_err(|e| format!("Errore codifica frame ICO {sz}px: {e}"))?;
        icon_dir.add_entry(entry);
    }

    let file = File::create(out_path).map_err(|e| format!("Errore creazione file ICO: {e}"))?;
    icon_dir
        .write(file)
        .map_err(|e| format!("Errore scrittura ICO: {e}"))?;
    Ok(())
}

fn save_image_with_format(
    img: &DynamicImage,
    out_path: &Path,
    ext: &str,
    quality: &str,
) -> Result<(), String> {
    match ext {
        "jpg" | "jpeg" => {
            let rgb = flatten_alpha_on_white(img);
            let mut file = File::create(out_path).map_err(|e| format!("Errore creazione JPG: {e}"))?;
            let mut enc = JpegEncoder::new_with_quality(&mut file, quality_to_jpeg(quality));
            enc.encode(&rgb, rgb.width(), rgb.height(), ColorType::Rgb8.into())
                .map_err(|e| format!("Errore codifica JPG: {e}"))?;
        }
        "png" => {
            let rgba = img.to_rgba8();
            let comp = match quality {
                "compact" => PngCompression::Best,
                "lossless" => PngCompression::Fast,
                _ => PngCompression::Default,
            };
            let file = File::create(out_path).map_err(|e| format!("Errore creazione PNG: {e}"))?;
            let enc = PngEncoder::new_with_quality(file, comp, PngFilter::Adaptive);
            enc.write_image(&rgba, rgba.width(), rgba.height(), ColorType::Rgba8.into())
                .map_err(|e| format!("Errore codifica PNG: {e}"))?;
        }
        "webp" => {
            img.save_with_format(out_path, ImageFormat::WebP)
                .map_err(|e| format!("Errore codifica WebP: {e}"))?;
        }
        "bmp" => {
            let rgb = DynamicImage::ImageRgb8(flatten_alpha_on_white(img));
            rgb.save_with_format(out_path, ImageFormat::Bmp)
                .map_err(|e| format!("Errore codifica BMP: {e}"))?;
        }
        "gif" => {
            img.save_with_format(out_path, ImageFormat::Gif)
                .map_err(|e| format!("Errore codifica GIF: {e}"))?;
        }
        "tif" | "tiff" => {
            img.save_with_format(out_path, ImageFormat::Tiff)
                .map_err(|e| format!("Errore codifica TIFF: {e}"))?;
        }
        "ico" => {
            save_multi_res_ico(img, out_path)?;
        }
        other => {
            return Err(format!("Formato immagine locale non supportato: {other}"));
        }
    }
    Ok(())
}

fn convert_images_local(
    app: &AppHandle,
    cancel: &AtomicBool,
    job_id: &str,
    files: &[PathBuf],
    target_dir_fn: &dyn Fn(&Path) -> PathBuf,
    action: &str,
    quality: &str,
    resize_mode: Option<&str>,
    resize_value: Option<u32>,
) -> Result<(Vec<String>, String), String> {
    let total = files.len().max(1);
    let mut outputs = Vec::new();

    for (idx, src) in files.iter().enumerate() {
        check_cancelled(cancel)?;
        let fname = src.file_name().and_then(|n| n.to_str()).unwrap_or("immagine");
        emit_progress(
            app,
            job_id,
            (idx as f64 / total as f64) * 92.0 + 3.0,
            format!("Elaborazione {fname} ({}/{})", idx + 1, total),
            "running",
        );

        let img = image::open(src)
            .map_err(|e| format!("Impossibile decodificare {fname}: {e}"))?;
        let img = apply_image_resize(img, resize_mode, resize_value);

        let src_ext = detect_extension(src);
        let (out_ext, suffix) = if action == "strip_exif" {
            let e = match src_ext.as_str() {
                "jpeg" => "jpg",
                "tif" => "tiff",
                "jpg" | "png" | "webp" | "bmp" | "gif" | "tiff" => src_ext.as_str(),
                _ => "png",
            };
            (e.to_string(), "_noexif")
        } else if action == "ico" {
            ("ico".to_string(), "_icon")
        } else if resize_mode.is_some() && resize_mode != Some("none") && resize_value.is_some() {
            (action.to_string(), "_resized")
        } else {
            (action.to_string(), "")
        };

        let target_dir = target_dir_fn(src);
        let out_path = safe_output_path(src, &target_dir, suffix, &out_ext, files)?;
        save_image_with_format(&img, &out_path, &out_ext, quality)?;
        outputs.push(out_path.to_string_lossy().into_owned());
    }

    let note = if action == "strip_exif" {
        format!("Metadati EXIF rimossi ({} file)", outputs.len())
    } else if action == "ico" {
        format!("Icona .ICO multi-risoluzione generata ({})", outputs.len())
    } else {
        format!("Convertito in {} ({} file)", action.to_uppercase(), outputs.len())
    };
    Ok((outputs, note))
}

fn convert_images_to_pdf_local(
    app: &AppHandle,
    cancel: &AtomicBool,
    job_id: &str,
    files: &[PathBuf],
    target_dir: &Path,
    quality: &str,
    resize_mode: Option<&str>,
    resize_value: Option<u32>,
) -> Result<(Vec<String>, String), String> {
    let first = files.first().ok_or("Nessuna immagine selezionata")?;
    let suffix = if files.len() > 1 { "_bundle" } else { "" };
    let out_path = safe_output_path(first, target_dir, suffix, "pdf", files)?;

    let mut doc = Document::with_version("1.5");
    let pages_id = doc.new_object_id();
    let mut page_ids: Vec<Object> = Vec::new();
    let total = files.len().max(1);
    let jpeg_q = quality_to_jpeg(quality);

    for (idx, src) in files.iter().enumerate() {
        check_cancelled(cancel)?;
        let fname = src.file_name().and_then(|n| n.to_str()).unwrap_or("immagine");
        emit_progress(
            app,
            job_id,
            (idx as f64 / total as f64) * 90.0 + 4.0,
            format!("Aggiunta pagina {fname} ({}/{})", idx + 1, total),
            "running",
        );

        let img = image::open(src)
            .map_err(|e| format!("Impossibile leggere immagine {fname}: {e}"))?;
        let img = apply_image_resize(img, resize_mode, resize_value);
        let rgb = flatten_alpha_on_white(&img);
        let (w, h) = rgb.dimensions();

        let mut jpeg_bytes = Vec::new();
        {
            let mut enc = JpegEncoder::new_with_quality(&mut jpeg_bytes, jpeg_q);
            enc.encode(&rgb, w, h, ColorType::Rgb8.into())
                .map_err(|e| format!("Errore codifica JPEG per PDF: {e}"))?;
        }

        let max_dim = w.max(h) as f32;
        let scale = if max_dim > 1200.0 { 842.0 / max_dim } else { 1.0 };
        let pw = (w as f32) * scale;
        let ph = (h as f32) * scale;

        let image_stream = Stream::new(
            dictionary! {
                "Type" => "XObject",
                "Subtype" => "Image",
                "Width" => w as i64,
                "Height" => h as i64,
                "ColorSpace" => "DeviceRGB",
                "BitsPerComponent" => 8,
                "Filter" => "DCTDecode",
                "Length" => jpeg_bytes.len() as i64,
            },
            jpeg_bytes,
        );
        let img_id = doc.add_object(image_stream);

        let content_ops = format!("q {pw:.2} 0 0 {ph:.2} 0 0 cm /Im0 Do Q");
        let content_stream = Stream::new(dictionary! {}, content_ops.into_bytes());
        let content_id = doc.add_object(content_stream);

        let resources_id = doc.add_object(dictionary! {
            "XObject" => dictionary! {
                "Im0" => img_id,
            },
        });

        let page_id = doc.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => pages_id,
            "MediaBox" => vec![0.into(), 0.into(), Object::Real(pw), Object::Real(ph)],
            "Resources" => resources_id,
            "Contents" => content_id,
        });
        page_ids.push(page_id.into());
    }

    let pages_dict = dictionary! {
        "Type" => "Pages",
        "Kids" => page_ids.clone(),
        "Count" => page_ids.len() as i64,
    };
    doc.objects.insert(pages_id, Object::Dictionary(pages_dict));

    let catalog_id = doc.add_object(dictionary! {
        "Type" => "Catalog",
        "Pages" => pages_id,
    });
    doc.trailer.set("Root", catalog_id);
    doc.save(&out_path)
        .map_err(|e| format!("Errore salvataggio PDF: {e}"))?;

    let out_str = out_path.to_string_lossy().into_owned();
    Ok((
        vec![out_str],
        format!("PDF creato da {} immagini", files.len()),
    ))
}

// ============================================================================
// Pure-Rust Structural PDF Operations (Merge / Extract / Rotate) via lopdf
// ============================================================================

pub fn parse_page_ranges(spec: &str, total_pages: u32) -> Result<Vec<u32>, String> {
    if total_pages == 0 {
        return Err("Il PDF non contiene pagine.".to_string());
    }
    let trimmed = spec.trim();
    if trimmed.is_empty() {
        return Ok((1..=total_pages).collect());
    }
    let mut pages = Vec::new();
    for raw_part in trimmed.replace(';', ",").split(',') {
        let part = raw_part.trim();
        if part.is_empty() {
            continue;
        }
        if let Some((a, b)) = part.split_once('-') {
            let start: u32 = if a.trim().is_empty() {
                1
            } else {
                a.trim()
                    .parse()
                    .map_err(|_| format!("Intervallo pagine non valido: '{part}'"))?
            };
            let end: u32 = if b.trim().is_empty() {
                total_pages
            } else {
                b.trim()
                    .parse()
                    .map_err(|_| format!("Intervallo pagine non valido: '{part}'"))?
            };
            if start <= end {
                for p in start..=end {
                    if p >= 1 && p <= total_pages {
                        pages.push(p);
                    }
                }
            } else {
                for p in (end..=start).rev() {
                    if p >= 1 && p <= total_pages {
                        pages.push(p);
                    }
                }
            }
        } else {
            let p: u32 = part
                .parse()
                .map_err(|_| format!("Numero pagina non valido: '{part}'"))?;
            if p >= 1 && p <= total_pages {
                pages.push(p);
            }
        }
    }
    if pages.is_empty() {
        return Err(format!(
            "Nessuna pagina valida nell'intervallo '{spec}' (pagine totali: {total_pages})."
        ));
    }
    Ok(pages)
}

fn pdf_merge_local(
    app: &AppHandle,
    cancel: &AtomicBool,
    job_id: &str,
    files: &[PathBuf],
    target_dir: &Path,
) -> Result<(Vec<String>, String), String> {
    if files.len() < 2 {
        return Err("Seleziona almeno 2 file PDF da unire.".to_string());
    }

    let first = &files[0];
    let out_path = safe_output_path(first, target_dir, "_merged", "pdf", files)?;

    let mut max_id: u32 = 1;
    let mut documents_pages: BTreeMap<ObjectId, Object> = BTreeMap::new();
    let mut documents_objects: BTreeMap<ObjectId, Object> = BTreeMap::new();
    let mut merged = Document::with_version("1.5");
    let total = files.len();

    for (idx, path) in files.iter().enumerate() {
        check_cancelled(cancel)?;
        let fname = path.file_name().and_then(|n| n.to_str()).unwrap_or("PDF");
        emit_progress(
            app,
            job_id,
            (idx as f64 / total as f64) * 85.0 + 5.0,
            format!("Lettura {fname} ({}/{})", idx + 1, total),
            "running",
        );

        let mut doc = Document::load(path)
            .map_err(|e| format!("Impossibile leggere {fname}: {e}"))?;
        if doc.is_encrypted() {
            return Err(format!("Il PDF {fname} è protetto da password e non può essere unito localmente."));
        }
        doc.renumber_objects_with(max_id);
        max_id = doc.max_id + 1;

        for (_, object_id) in doc.get_pages() {
            if let Ok(obj) = doc.get_object(object_id) {
                documents_pages.insert(object_id, obj.clone());
            }
        }
        documents_objects.extend(doc.objects);
    }

    let mut catalog_object: Option<(ObjectId, Object)> = None;
    let mut pages_object: Option<(ObjectId, Object)> = None;

    for (object_id, object) in documents_objects {
        match object.type_name().unwrap_or("") {
            "Catalog" => {
                catalog_object = Some((
                    if let Some((id, _)) = catalog_object { id } else { object_id },
                    object,
                ));
            }
            "Pages" => {
                if let Ok(dictionary) = object.as_dict() {
                    let mut dictionary = dictionary.clone();
                    if let Some((_, ref prev)) = pages_object {
                        if let Ok(old_dict) = prev.as_dict() {
                            dictionary.extend(old_dict);
                        }
                    }
                    pages_object = Some((
                        if let Some((id, _)) = pages_object { id } else { object_id },
                        Object::Dictionary(dictionary),
                    ));
                }
            }
            "Page" | "Outlines" | "Outline" => {}
            _ => {
                merged.objects.insert(object_id, object);
            }
        }
    }

    let (pages_id, pages_obj) = pages_object.ok_or("Struttura /Pages non trovata nei PDF.")?;
    let (catalog_id, catalog_obj) = catalog_object.ok_or("Struttura /Catalog non trovata nei PDF.")?;

    let mut kids = Vec::with_capacity(documents_pages.len());
    for (page_id, mut page_obj) in documents_pages {
        if let Ok(dict) = page_obj.as_dict_mut() {
            dict.set("Parent", pages_id);
        }
        merged.objects.insert(page_id, page_obj);
        kids.push(Object::Reference(page_id));
    }

    if let Ok(mut pages_dict) = pages_obj.as_dict().cloned() {
        pages_dict.set("Count", kids.len() as u32);
        pages_dict.set("Kids", Object::Array(kids));
        merged.objects.insert(pages_id, Object::Dictionary(pages_dict));
    }

    if let Ok(mut cat_dict) = catalog_obj.as_dict().cloned() {
        cat_dict.set("Pages", pages_id);
        cat_dict.remove(b"Outlines");
        merged.objects.insert(catalog_id, Object::Dictionary(cat_dict));
    }

    merged.trailer.set("Root", catalog_id);
    merged.max_id = merged.objects.len() as u32 + max_id;
    merged.renumber_objects();
    merged.adjust_zero_pages();
    merged.compress();

    emit_progress(app, job_id, 94.0, "Salvataggio PDF unito...", "running");
    merged
        .save(&out_path)
        .map_err(|e| format!("Errore salvataggio PDF unito: {e}"))?;

    let out_str = out_path.to_string_lossy().into_owned();
    Ok((vec![out_str], format!("Uniti {} documenti PDF", files.len())))
}

fn pdf_extract_local(
    app: &AppHandle,
    cancel: &AtomicBool,
    job_id: &str,
    src: &Path,
    target_dir: &Path,
    page_range: &str,
) -> Result<(Vec<String>, String), String> {
    check_cancelled(cancel)?;
    emit_progress(app, job_id, 20.0, "Apertura documento PDF...", "running");

    let mut doc = Document::load(src)
        .map_err(|e| format!("Impossibile leggere il PDF: {e}"))?;
    if doc.is_encrypted() {
        return Err("Il PDF è protetto da password.".to_string());
    }

    let pages_map = doc.get_pages();
    let total = pages_map.len() as u32;
    let keep = parse_page_ranges(page_range, total)?;
    let keep_set: HashSet<u32> = keep.iter().copied().collect();

    let to_delete: Vec<u32> = (1..=total).filter(|p| !keep_set.contains(p)).collect();
    if !to_delete.is_empty() {
        doc.delete_pages(&to_delete);
        doc.prune_objects();
    }

    check_cancelled(cancel)?;
    emit_progress(app, job_id, 80.0, "Salvataggio pagine estratte...", "running");
    doc.compress();

    let out_path = safe_output_path(src, target_dir, "_extract", "pdf", &[src.to_path_buf()])?;
    doc.save(&out_path)
        .map_err(|e| format!("Errore salvataggio PDF estratto: {e}"))?;

    let out_str = out_path.to_string_lossy().into_owned();
    Ok((vec![out_str], format!("Estratte {} di {} pagine", keep_set.len(), total)))
}

fn pdf_rotate_local(
    app: &AppHandle,
    cancel: &AtomicBool,
    job_id: &str,
    src: &Path,
    target_dir: &Path,
    page_range: &str,
    angle: i64,
) -> Result<(Vec<String>, String), String> {
    check_cancelled(cancel)?;
    let norm_angle = ((angle % 360) + 360) % 360;
    if !matches!(norm_angle, 90 | 180 | 270) {
        return Err("Angolo di rotazione non valido (usa 90, 180 o 270).".to_string());
    }

    emit_progress(app, job_id, 25.0, "Applicazione rotazione pagine...", "running");
    let mut doc = Document::load(src)
        .map_err(|e| format!("Impossibile leggere il PDF: {e}"))?;
    if doc.is_encrypted() {
        return Err("Il PDF è protetto da password.".to_string());
    }

    let pages_map = doc.get_pages();
    let total = pages_map.len() as u32;
    let target_pages = parse_page_ranges(page_range, total)?;

    for p in &target_pages {
        if let Some(&obj_id) = pages_map.get(p) {
            if let Ok(Object::Dictionary(dict)) = doc.get_object_mut(obj_id) {
                let current = dict
                    .get(b"Rotate")
                    .ok()
                    .and_then(|o| o.as_i64().ok())
                    .unwrap_or(0);
                let next = (current + norm_angle) % 360;
                dict.set("Rotate", Object::Integer(next));
            }
        }
    }

    check_cancelled(cancel)?;
    emit_progress(app, job_id, 85.0, "Salvataggio PDF ruotato...", "running");
    let out_path = safe_output_path(src, target_dir, "_rotated", "pdf", &[src.to_path_buf()])?;
    doc.save(&out_path)
        .map_err(|e| format!("Errore salvataggio PDF ruotato: {e}"))?;

    let out_str = out_path.to_string_lossy().into_owned();
    Ok((
        vec![out_str],
        format!("Ruotate {} pagine di {norm_angle}°", target_pages.len()),
    ))
}

// ============================================================================
// Pure-Rust Data / Config / Spreadsheet / Markdown / Subtitles
// ============================================================================

fn parse_scalar(s: &str) -> Value {
    if s.is_empty() {
        return Value::String(String::new());
    }
    if s.eq_ignore_ascii_case("true") {
        return Value::Bool(true);
    }
    if s.eq_ignore_ascii_case("false") {
        return Value::Bool(false);
    }
    if let Ok(n) = s.parse::<i64>() {
        return Value::Number(n.into());
    }
    if let Ok(f) = s.parse::<f64>() {
        if let Some(num) = serde_json::Number::from_f64(f) {
            return Value::Number(num);
        }
    }
    Value::String(s.to_string())
}

fn csv_to_json(src: &Path, target_dir: &Path) -> Result<PathBuf, String> {
    let raw = fs::read_to_string(src).map_err(|e| format!("Errore lettura CSV: {e}"))?;
    let clean = raw.trim_start_matches('\u{feff}');
    let first_line = clean.lines().next().unwrap_or("");
    let delimiter = if first_line.matches(';').count() > first_line.matches(',').count() {
        b';'
    } else {
        b','
    };

    let mut rdr = csv::ReaderBuilder::new()
        .delimiter(delimiter)
        .flexible(true)
        .from_reader(clean.as_bytes());

    let headers: Vec<String> = rdr
        .headers()
        .map_err(|e| format!("Intestazioni CSV non valide: {e}"))?
        .iter()
        .map(|h| h.trim().to_string())
        .collect();

    let mut rows: Vec<Value> = Vec::new();
    for result in rdr.records() {
        let record = result.map_err(|e| format!("Errore riga CSV: {e}"))?;
        let mut obj = Map::new();
        for (i, field) in record.iter().enumerate() {
            let key = headers
                .get(i)
                .cloned()
                .unwrap_or_else(|| format!("col_{}", i + 1));
            obj.insert(key, parse_scalar(field.trim()));
        }
        rows.push(Value::Object(obj));
    }

    let out_path = safe_output_path(src, target_dir, "", "json", &[src.to_path_buf()])?;
    let pretty = serde_json::to_string_pretty(&rows).map_err(|e| e.to_string())?;
    fs::write(&out_path, pretty).map_err(|e| format!("Errore scrittura JSON: {e}"))?;
    Ok(out_path)
}

fn json_to_csv(src: &Path, target_dir: &Path) -> Result<PathBuf, String> {
    let raw = fs::read_to_string(src).map_err(|e| format!("Errore lettura JSON: {e}"))?;
    let parsed: Value = serde_json::from_str(&raw).map_err(|e| format!("JSON non valido: {e}"))?;

    let items: Vec<Map<String, Value>> = match parsed {
        Value::Array(arr) => arr
            .into_iter()
            .map(|v| match v {
                Value::Object(m) => m,
                other => {
                    let mut m = Map::new();
                    m.insert("value".to_string(), other);
                    m
                }
            })
            .collect(),
        Value::Object(m) => vec![m],
        other => {
            let mut m = Map::new();
            m.insert("value".to_string(), other);
            vec![m]
        }
    };

    if items.is_empty() {
        return Err("Il file JSON non contiene righe da convertire.".to_string());
    }

    let mut headers: Vec<String> = Vec::new();
    for item in &items {
        for key in item.keys() {
            if !headers.contains(key) {
                headers.push(key.clone());
            }
        }
    }

    let out_path = safe_output_path(src, target_dir, "", "csv", &[src.to_path_buf()])?;
    let mut wtr = csv::Writer::from_path(&out_path).map_err(|e| format!("Errore creazione CSV: {e}"))?;
    wtr.write_record(&headers).map_err(|e| e.to_string())?;

    for item in &items {
        let row: Vec<String> = headers
            .iter()
            .map(|h| match item.get(h) {
                None | Some(Value::Null) => String::new(),
                Some(Value::String(s)) => s.clone(),
                Some(Value::Bool(b)) => b.to_string(),
                Some(Value::Number(n)) => n.to_string(),
                Some(other) => other.to_string(),
            })
            .collect();
        wtr.write_record(&row).map_err(|e| e.to_string())?;
    }
    wtr.flush().map_err(|e| e.to_string())?;
    Ok(out_path)
}

fn sanitize_for_toml(val: &Value) -> Value {
    match val {
        Value::Null => Value::String(String::new()),
        Value::Array(arr) => Value::Array(arr.iter().map(sanitize_for_toml).collect()),
        Value::Object(map) => {
            let mut out = Map::new();
            for (k, v) in map {
                if !v.is_null() {
                    out.insert(k.clone(), sanitize_for_toml(v));
                }
            }
            Value::Object(out)
        }
        other => other.clone(),
    }
}

fn xml_to_json_value(raw: &str) -> Result<Value, String> {
    struct Node {
        name: String,
        attrs: Map<String, Value>,
        children: Vec<(String, Value)>,
        text: String,
    }

    let mut reader = XmlReader::from_str(raw);
    reader.config_mut().trim_text(true);

    let mut stack: Vec<Node> = Vec::new();
    let mut root: Option<(String, Value)> = None;

    let finalize_node = |node: Node| -> Value {
        let mut map = node.attrs;
        for (child_name, child_val) in node.children {
            match map.get_mut(&child_name) {
                Some(Value::Array(arr)) => arr.push(child_val),
                Some(existing) => {
                    let prev = existing.take();
                    *existing = Value::Array(vec![prev, child_val]);
                }
                None => {
                    map.insert(child_name, child_val);
                }
            }
        }
        let text = node.text.trim();
        if map.is_empty() {
            parse_scalar(text)
        } else {
            if !text.is_empty() {
                map.insert("#text".to_string(), parse_scalar(text));
            }
            Value::Object(map)
        }
    };

    loop {
        match reader.read_event() {
            Ok(XmlEvent::Start(e)) => {
                let name = String::from_utf8_lossy(e.name().as_ref()).into_owned();
                let mut attrs = Map::new();
                for a in e.attributes().flatten() {
                    let k = format!("@{}", String::from_utf8_lossy(a.key.as_ref()));
                    let v = a
                        .unescape_value()
                        .map(|c| c.into_owned())
                        .unwrap_or_else(|_| String::from_utf8_lossy(&a.value).into_owned());
                    attrs.insert(k, parse_scalar(&v));
                }
                stack.push(Node {
                    name,
                    attrs,
                    children: Vec::new(),
                    text: String::new(),
                });
            }
            Ok(XmlEvent::Empty(e)) => {
                let name = String::from_utf8_lossy(e.name().as_ref()).into_owned();
                let mut attrs = Map::new();
                for a in e.attributes().flatten() {
                    let k = format!("@{}", String::from_utf8_lossy(a.key.as_ref()));
                    let v = a
                        .unescape_value()
                        .map(|c| c.into_owned())
                        .unwrap_or_else(|_| String::from_utf8_lossy(&a.value).into_owned());
                    attrs.insert(k, parse_scalar(&v));
                }
                let val = if attrs.is_empty() {
                    Value::String(String::new())
                } else {
                    Value::Object(attrs)
                };
                if let Some(parent) = stack.last_mut() {
                    parent.children.push((name, val));
                } else {
                    root = Some((name, val));
                }
            }
            Ok(XmlEvent::Text(e)) => {
                if let Some(curr) = stack.last_mut() {
                    let s = e
                        .unescape()
                        .map(|c| c.into_owned())
                        .unwrap_or_else(|_| String::from_utf8_lossy(e.as_ref()).into_owned());
                    curr.text.push_str(&s);
                }
            }
            Ok(XmlEvent::CData(e)) => {
                if let Some(curr) = stack.last_mut() {
                    curr.text.push_str(&String::from_utf8_lossy(e.as_ref()));
                }
            }
            Ok(XmlEvent::End(_)) => {
                if let Some(node) = stack.pop() {
                    let name = node.name.clone();
                    let val = finalize_node(node);
                    if let Some(parent) = stack.last_mut() {
                        parent.children.push((name, val));
                    } else {
                        root = Some((name, val));
                    }
                }
            }
            Ok(XmlEvent::Eof) => break,
            Err(e) => return Err(format!("XML non valido: {e}")),
            _ => {}
        }
    }

    let Some((root_name, root_val)) = root else {
        return Err("Documento XML vuoto.".to_string());
    };
    let mut outer = Map::new();
    outer.insert(root_name, root_val);
    Ok(Value::Object(outer))
}

fn sanitize_xml_tag(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' || c == '-' || c == '.' {
                c
            } else {
                '_'
            }
        })
        .collect();
    if cleaned.is_empty()
        || cleaned
            .chars()
            .next()
            .map(|c| !c.is_ascii_alphabetic() && c != '_')
            .unwrap_or(true)
    {
        format!("item_{cleaned}")
    } else {
        cleaned
    }
}

fn write_xml_value<W: Write>(writer: &mut XmlWriter<W>, tag: &str, value: &Value) -> Result<(), String> {
    let safe_tag = sanitize_xml_tag(tag);
    match value {
        Value::Object(map) => {
            let mut elem = BytesStart::new(safe_tag.as_str());
            for (k, v) in map {
                if let Some(attr_name) = k.strip_prefix('@') {
                    let attr_val = match v {
                        Value::String(s) => s.clone(),
                        other => other.to_string(),
                    };
                    elem.push_attribute((sanitize_xml_tag(attr_name).as_str(), attr_val.as_str()));
                }
            }
            writer
                .write_event(XmlEvent::Start(elem))
                .map_err(|e| e.to_string())?;
            for (k, v) in map {
                if k.starts_with('@') {
                    continue;
                }
                if k == "#text" {
                    let txt = match v {
                        Value::String(s) => s.clone(),
                        other => other.to_string(),
                    };
                    writer
                        .write_event(XmlEvent::Text(BytesText::new(&txt)))
                        .map_err(|e| e.to_string())?;
                } else if let Value::Array(arr) = v {
                    for item in arr {
                        write_xml_value(writer, k, item)?;
                    }
                } else {
                    write_xml_value(writer, k, v)?;
                }
            }
            writer
                .write_event(XmlEvent::End(BytesEnd::new(safe_tag.as_str())))
                .map_err(|e| e.to_string())?;
        }
        Value::Array(arr) => {
            writer
                .write_event(XmlEvent::Start(BytesStart::new(safe_tag.as_str())))
                .map_err(|e| e.to_string())?;
            for item in arr {
                write_xml_value(writer, "item", item)?;
            }
            writer
                .write_event(XmlEvent::End(BytesEnd::new(safe_tag.as_str())))
                .map_err(|e| e.to_string())?;
        }
        Value::Null => {
            writer
                .write_event(XmlEvent::Empty(BytesStart::new(safe_tag.as_str())))
                .map_err(|e| e.to_string())?;
        }
        other => {
            let txt = match other {
                Value::String(s) => s.clone(),
                v => v.to_string(),
            };
            writer
                .write_event(XmlEvent::Start(BytesStart::new(safe_tag.as_str())))
                .map_err(|e| e.to_string())?;
            writer
                .write_event(XmlEvent::Text(BytesText::new(&txt)))
                .map_err(|e| e.to_string())?;
            writer
                .write_event(XmlEvent::End(BytesEnd::new(safe_tag.as_str())))
                .map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

fn json_value_to_xml(value: &Value) -> Result<String, String> {
    let mut writer = XmlWriter::new_with_indent(Cursor::new(Vec::new()), b' ', 2);
    writer
        .write_event(XmlEvent::Decl(BytesDecl::new("1.0", Some("UTF-8"), None)))
        .map_err(|e| e.to_string())?;

    match value {
        Value::Object(map) if map.len() == 1 => {
            if let Some((k, v)) = map.iter().next() {
                write_xml_value(&mut writer, k, v)?;
            }
        }
        other => {
            write_xml_value(&mut writer, "root", other)?;
        }
    }

    let bytes = writer.into_inner().into_inner();
    let mut s = String::from_utf8(bytes).map_err(|e| e.to_string())?;
    if !s.ends_with('\n') {
        s.push('\n');
    }
    Ok(s)
}

fn convert_config_format(src: &Path, target_format: &str, target_dir: &Path) -> Result<PathBuf, String> {
    let src_ext = detect_extension(src);
    let raw = fs::read_to_string(src).map_err(|e| format!("Errore lettura file: {e}"))?;

    let value = match src_ext.as_str() {
        "json" => serde_json::from_str::<Value>(&raw).map_err(|e| format!("JSON non valido: {e}"))?,
        "yaml" | "yml" => serde_yaml::from_str::<Value>(&raw).map_err(|e| format!("YAML non valido: {e}"))?,
        "toml" => {
            let tv: toml::Value = toml::from_str(&raw).map_err(|e| format!("TOML non valido: {e}"))?;
            serde_json::to_value(tv).map_err(|e| format!("Errore conversione TOML: {e}"))?
        }
        "xml" => xml_to_json_value(&raw)?,
        _ => return Err(format!("Formato sorgente non supportato: .{src_ext}")),
    };

    let target = target_format.trim().trim_start_matches('.').to_lowercase();
    let serialized = match target.as_str() {
        "json" => serde_json::to_string_pretty(&value).map_err(|e| e.to_string())?,
        "yaml" | "yml" => serde_yaml::to_string(&value).map_err(|e| e.to_string())?,
        "toml" => {
            let sanitized = sanitize_for_toml(&value);
            let root = match sanitized {
                Value::Object(_) => sanitized,
                other => {
                    let mut m = Map::new();
                    m.insert("items".to_string(), other);
                    Value::Object(m)
                }
            };
            toml::to_string_pretty(&root)
                .map_err(|e| format!("Impossibile serializzare in TOML: {e}"))?
        }
        "xml" => json_value_to_xml(&value)?,
        _ => return Err(format!("Formato destinazione non supportato: {target_format}")),
    };

    let out_ext = if target == "yml" { "yaml" } else { target.as_str() };
    let out_path = safe_output_path(src, target_dir, "", out_ext, &[src.to_path_buf()])?;
    fs::write(&out_path, serialized).map_err(|e| format!("Errore scrittura file: {e}"))?;
    Ok(out_path)
}

fn cell_to_string(cell: &Data) -> String {
    match cell {
        Data::Empty => String::new(),
        Data::String(s) => s.clone(),
        Data::Float(f) => {
            if (f.fract()).abs() < f64::EPSILON {
                format!("{}", *f as i64)
            } else {
                f.to_string()
            }
        }
        Data::Int(i) => i.to_string(),
        Data::Bool(b) => b.to_string(),
        Data::DateTime(dt) => dt.to_string(),
        Data::DateTimeIso(s) | Data::DurationIso(s) => s.clone(),
        Data::Error(e) => format!("{e:?}"),
    }
}

fn cell_to_json(cell: &Data) -> Value {
    match cell {
        Data::Empty => Value::Null,
        Data::String(s) => Value::String(s.clone()),
        Data::Int(i) => Value::Number((*i).into()),
        Data::Float(f) => serde_json::Number::from_f64(*f)
            .map(Value::Number)
            .unwrap_or_else(|| Value::String(f.to_string())),
        Data::Bool(b) => Value::Bool(*b),
        Data::DateTime(dt) => Value::String(dt.to_string()),
        Data::DateTimeIso(s) | Data::DurationIso(s) => Value::String(s.clone()),
        Data::Error(e) => Value::String(format!("{e:?}")),
    }
}

fn convert_xlsx_to_csv_or_json(
    src: &Path,
    target_format: &str,
    sheet_name: Option<&str>,
    target_dir: &Path,
) -> Result<PathBuf, String> {
    let mut wb = open_workbook_auto(src)
        .map_err(|e| format!("Impossibile aprire il foglio Excel: {e}"))?;
    let sheets = wb.sheet_names();
    let chosen_sheet = sheet_name
        .filter(|s| sheets.iter().any(|name| name == s))
        .map(|s| s.to_string())
        .or_else(|| sheets.first().cloned())
        .ok_or("Il file Excel non contiene alcun foglio.")?;

    let range = wb
        .worksheet_range(&chosen_sheet)
        .map_err(|e| format!("Errore lettura foglio '{chosen_sheet}': {e}"))?;

    let mut rows: Vec<&[Data]> = range.rows().collect();
    while rows
        .last()
        .map(|r| r.iter().all(|c| matches!(c, Data::Empty)))
        .unwrap_or(false)
    {
        rows.pop();
    }

    match target_format {
        "csv" => {
            let out_path = safe_output_path(src, target_dir, "", "csv", &[src.to_path_buf()])?;
            let mut wtr = csv::Writer::from_path(&out_path)
                .map_err(|e| format!("Errore creazione CSV: {e}"))?;
            for row in rows {
                let record: Vec<String> = row.iter().map(cell_to_string).collect();
                wtr.write_record(&record).map_err(|e| e.to_string())?;
            }
            wtr.flush().map_err(|e| e.to_string())?;
            Ok(out_path)
        }
        "json" => {
            let out_path = safe_output_path(src, target_dir, "", "json", &[src.to_path_buf()])?;
            let data: Vec<Value> = if rows.is_empty() {
                Vec::new()
            } else {
                let headers: Vec<String> = rows[0]
                    .iter()
                    .enumerate()
                    .map(|(i, c)| {
                        let s = cell_to_string(c).trim().to_string();
                        if s.is_empty() {
                            format!("col_{}", i + 1)
                        } else {
                            s
                        }
                    })
                    .collect();
                rows[1..]
                    .iter()
                    .map(|row| {
                        let mut obj = Map::new();
                        for (i, h) in headers.iter().enumerate() {
                            let val = row.get(i).map(cell_to_json).unwrap_or(Value::Null);
                            obj.insert(h.clone(), val);
                        }
                        Value::Object(obj)
                    })
                    .collect()
            };
            let pretty = serde_json::to_string_pretty(&data).map_err(|e| e.to_string())?;
            fs::write(&out_path, pretty).map_err(|e| format!("Errore scrittura JSON: {e}"))?;
            Ok(out_path)
        }
        other => Err(format!("Formato output Excel non supportato: {other}")),
    }
}

fn convert_csv_or_json_to_xlsx(src: &Path, target_dir: &Path) -> Result<PathBuf, String> {
    let ext = detect_extension(src);
    let mut workbook = rust_xlsxwriter::Workbook::new();
    let ws = workbook.add_worksheet();
    let sheet_title: String = src
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("Foglio1")
        .chars()
        .filter(|c| ![':', '\\', '/', '?', '*', '[', ']'].contains(c))
        .take(31)
        .collect();
    if !sheet_title.is_empty() {
        let _ = ws.set_name(&sheet_title);
    }
    let header_fmt = rust_xlsxwriter::Format::new().set_bold();

    let rows: Vec<Vec<Value>> = if ext == "csv" {
        let raw = fs::read_to_string(src).map_err(|e| format!("Errore lettura CSV: {e}"))?;
        let clean = raw.trim_start_matches('\u{feff}');
        let first_line = clean.lines().next().unwrap_or("");
        let delim = if first_line.matches(';').count() > first_line.matches(',').count() {
            b';'
        } else {
            b','
        };
        let mut rdr = csv::ReaderBuilder::new()
            .delimiter(delim)
            .has_headers(false)
            .flexible(true)
            .from_reader(clean.as_bytes());
        let mut out = Vec::new();
        for (r_idx, res) in rdr.records().enumerate() {
            let rec = res.map_err(|e| format!("Errore riga CSV: {e}"))?;
            let row = rec
                .iter()
                .map(|field| {
                    if r_idx == 0 {
                        Value::String(field.trim().to_string())
                    } else {
                        parse_scalar(field.trim())
                    }
                })
                .collect();
            out.push(row);
        }
        out
    } else if ext == "json" {
        let raw = fs::read_to_string(src).map_err(|e| format!("Errore lettura JSON: {e}"))?;
        let parsed: Value = serde_json::from_str(&raw).map_err(|e| format!("JSON non valido: {e}"))?;
        let items: Vec<Map<String, Value>> = match parsed {
            Value::Array(arr) => arr
                .into_iter()
                .map(|v| match v {
                    Value::Object(m) => m,
                    other => {
                        let mut m = Map::new();
                        m.insert("value".to_string(), other);
                        m
                    }
                })
                .collect(),
            Value::Object(m) => vec![m],
            other => {
                let mut m = Map::new();
                m.insert("value".to_string(), other);
                vec![m]
            }
        };
        let mut headers = Vec::new();
        for it in &items {
            for k in it.keys() {
                if !headers.contains(k) {
                    headers.push(k.clone());
                }
            }
        }
        let mut out = Vec::new();
        if !headers.is_empty() {
            out.push(headers.iter().cloned().map(Value::String).collect());
            for it in &items {
                let row = headers
                    .iter()
                    .map(|h| it.get(h).cloned().unwrap_or(Value::Null))
                    .collect();
                out.push(row);
            }
        }
        out
    } else {
        return Err(format!("Conversione a XLSX non supportata per .{ext}"));
    };

    for (r_idx, row) in rows.iter().enumerate() {
        let r = r_idx as u32;
        for (c_idx, val) in row.iter().enumerate() {
            let c = c_idx as u16;
            if r_idx == 0 {
                let txt = match val {
                    Value::String(s) => s.clone(),
                    other => other.to_string(),
                };
                ws.write_string_with_format(r, c, &txt, &header_fmt)
                    .map_err(|e| e.to_string())?;
            } else {
                match val {
                    Value::Null => {}
                    Value::Bool(b) => {
                        ws.write_boolean(r, c, *b).map_err(|e| e.to_string())?;
                    }
                    Value::Number(n) => {
                        if let Some(f) = n.as_f64() {
                            ws.write_number(r, c, f).map_err(|e| e.to_string())?;
                        } else {
                            ws.write_string(r, c, n.to_string()).map_err(|e| e.to_string())?;
                        }
                    }
                    Value::String(s) => {
                        ws.write_string(r, c, s).map_err(|e| e.to_string())?;
                    }
                    other => {
                        ws.write_string(r, c, other.to_string())
                            .map_err(|e| e.to_string())?;
                    }
                }
            }
        }
    }

    ws.autofit();
    let out_path = safe_output_path(src, target_dir, "", "xlsx", &[src.to_path_buf()])?;
    workbook
        .save(&out_path)
        .map_err(|e| format!("Errore salvataggio XLSX: {e}"))?;
    Ok(out_path)
}

fn convert_markdown_local(src: &Path, target_format: &str, target_dir: &Path) -> Result<PathBuf, String> {
    let raw = fs::read_to_string(src).map_err(|e| format!("Errore lettura Markdown: {e}"))?;
    let mut opts = MdOptions::empty();
    opts.insert(MdOptions::ENABLE_TABLES);
    opts.insert(MdOptions::ENABLE_STRIKETHROUGH);
    opts.insert(MdOptions::ENABLE_TASKLISTS);
    let parser = MdParser::new_ext(&raw, opts);

    match target_format {
        "html" => {
            let mut body_html = String::new();
            html::push_html(&mut body_html, parser);
            let title = src
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("Documento");
            let full_html = format!(
                r#"<!DOCTYPE html>
<html lang="it">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>{title}</title>
<style>
  body {{ font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; max-width: 820px; margin: 32px auto; padding: 0 20px; line-height: 1.65; color: #161b22; background: #ffffff; }}
  h1, h2, h3 {{ margin-top: 1.6em; color: #0d1117; }}
  h1 {{ border-bottom: 1px solid #d0d7de; padding-bottom: 0.3em; }}
  code {{ font-family: ui-monospace, SFMono-Regular, Menlo, monospace; background: #f3f4f6; padding: 2px 5px; border-radius: 4px; font-size: 0.9em; }}
  pre {{ background: #f6f8fa; border: 1px solid #e5e7eb; border-radius: 8px; padding: 14px; overflow-x: auto; }}
  pre code {{ background: none; padding: 0; }}
  blockquote {{ border-left: 3px solid #38bdf8; margin: 1em 0; padding: 4px 14px; color: #4b5563; background: #f8fafc; }}
  table {{ border-collapse: collapse; width: 100%; margin: 1em 0; }}
  th, td {{ border: 1px solid #d0d7de; padding: 8px 10px; text-align: left; }}
  th {{ background: #f3f4f6; }}
</style>
</head>
<body>
{body_html}
</body>
</html>
"#
            );
            let out_path = safe_output_path(src, target_dir, "", "html", &[src.to_path_buf()])?;
            fs::write(&out_path, full_html).map_err(|e| format!("Errore scrittura HTML: {e}"))?;
            Ok(out_path)
        }
        "txt" => {
            let mut plain = String::new();
            for event in parser {
                match event {
                    MdEvent::Text(t) | MdEvent::Code(t) => plain.push_str(&t),
                    MdEvent::SoftBreak => plain.push('\n'),
                    MdEvent::HardBreak => plain.push('\n'),
                    MdEvent::End(TagEnd::Paragraph | TagEnd::Heading(_) | TagEnd::Item | TagEnd::CodeBlock | TagEnd::BlockQuote(_)) => {
                        plain.push_str("\n\n");
                    }
                    MdEvent::Rule => plain.push_str("\n---\n\n"),
                    _ => {}
                }
            }
            let out_path = safe_output_path(src, target_dir, "", "txt", &[src.to_path_buf()])?;
            fs::write(&out_path, plain.trim()).map_err(|e| format!("Errore scrittura TXT: {e}"))?;
            Ok(out_path)
        }
        other => Err(format!("Formato Markdown non supportato: {other}")),
    }
}

fn normalize_vtt_ts_to_srt(ts: &str) -> String {
    let t = ts.trim().split_whitespace().next().unwrap_or("");
    let with_hours = if t.matches(':').count() == 1 {
        format!("00:{t}")
    } else {
        t.to_string()
    };
    with_hours.replace('.', ",")
}

fn normalize_srt_ts_to_vtt(ts: &str) -> String {
    ts.trim()
        .split_whitespace()
        .next()
        .unwrap_or("")
        .replace(',', ".")
}

fn convert_subtitle_local(src: &Path, target_format: &str, target_dir: &Path) -> Result<PathBuf, String> {
    let raw = fs::read_to_string(src).map_err(|e| format!("Errore lettura sottotitoli: {e}"))?;
    let clean_raw = raw
        .trim_start_matches('\u{feff}')
        .replace("\r\n", "\n")
        .replace('\r', "\n");

    let converted = match target_format {
        "srt" => {
            let mut out_blocks = Vec::new();
            let mut idx = 1usize;
            for raw_block in clean_raw.split("\n\n") {
                let block = raw_block.trim();
                if block.is_empty() {
                    continue;
                }
                let first = block.lines().next().unwrap_or("").trim();
                if first.starts_with("WEBVTT")
                    || first.starts_with("NOTE")
                    || first.starts_with("STYLE")
                    || first.starts_with("REGION")
                {
                    continue;
                }
                let lines: Vec<&str> = block.lines().collect();
                let Some(ts_pos) = lines.iter().position(|l| l.contains("-->")) else {
                    continue;
                };
                let mut parts = lines[ts_pos].split("-->");
                let start = parts.next().map(normalize_vtt_ts_to_srt).unwrap_or_default();
                let end = parts.next().map(normalize_vtt_ts_to_srt).unwrap_or_default();
                if start.is_empty() || end.is_empty() {
                    continue;
                }
                let text_lines = &lines[ts_pos + 1..];
                if text_lines.is_empty() {
                    continue;
                }
                out_blocks.push(format!("{idx}\n{start} --> {end}\n{}", text_lines.join("\n")));
                idx += 1;
            }
            if out_blocks.is_empty() {
                String::new()
            } else {
                format!("{}\n", out_blocks.join("\n\n"))
            }
        }
        "vtt" => {
            let mut out_blocks = Vec::new();
            for raw_block in clean_raw.split("\n\n") {
                let block = raw_block.trim();
                if block.is_empty() {
                    continue;
                }
                let lines: Vec<&str> = block.lines().collect();
                let Some(ts_pos) = lines.iter().position(|l| l.contains("-->")) else {
                    continue;
                };
                let mut parts = lines[ts_pos].split("-->");
                let start = parts.next().map(normalize_srt_ts_to_vtt).unwrap_or_default();
                let end = parts.next().map(normalize_srt_ts_to_vtt).unwrap_or_default();
                if start.is_empty() || end.is_empty() {
                    continue;
                }
                let text_lines = &lines[ts_pos + 1..];
                if text_lines.is_empty() {
                    continue;
                }
                out_blocks.push(format!("{start} --> {end}\n{}", text_lines.join("\n")));
            }
            format!("WEBVTT\n\n{}\n", out_blocks.join("\n\n"))
        }
        other => return Err(format!("Formato sottotitoli non supportato: {other}")),
    };

    let out_path = safe_output_path(src, target_dir, "", target_format, &[src.to_path_buf()])?;
    fs::write(&out_path, converted).map_err(|e| format!("Errore scrittura sottotitoli: {e}"))?;
    Ok(out_path)
}

// ============================================================================
// Pure-Rust Archives (ZIP / TAR / TAR.GZ)
// ============================================================================

fn flatten_redundant_folder(dest_dir: &Path, stem: &str) {
    let Ok(entries) = fs::read_dir(dest_dir) else {
        return;
    };
    let items: Vec<PathBuf> = entries.flatten().map(|e| e.path()).collect();
    if items.len() == 1 && items[0].is_dir() {
        let only_name = items[0].file_name().and_then(|s| s.to_str()).unwrap_or("");
        if only_name.eq_ignore_ascii_case(stem) {
            let temp_inner = dest_dir.join(format!("__fh_flat_{}", uuid::Uuid::new_v4()));
            if fs::rename(&items[0], &temp_inner).is_ok() {
                if let Ok(inner_entries) = fs::read_dir(&temp_inner) {
                    for entry in inner_entries.flatten() {
                        let p = entry.path();
                        if let Some(fname) = p.file_name() {
                            let _ = fs::rename(&p, dest_dir.join(fname));
                        }
                    }
                }
                let _ = fs::remove_dir_all(&temp_inner);
            }
        }
    }
}

fn extract_zip_local(src: &Path, dest_dir: &Path, cancel: &AtomicBool) -> Result<(), String> {
    let file = File::open(src).map_err(|e| format!("Errore apertura ZIP: {e}"))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("Archivio ZIP non valido: {e}"))?;

    for i in 0..archive.len() {
        check_cancelled(cancel)?;
        let mut entry = archive.by_index(i).map_err(|e| e.to_string())?;
        let Some(rel_path) = entry.enclosed_name().map(|p| p.to_path_buf()) else {
            continue;
        };
        let out_path = dest_dir.join(rel_path);
        if entry.is_dir() {
            fs::create_dir_all(&out_path).map_err(|e| e.to_string())?;
        } else {
            if let Some(parent) = out_path.parent() {
                fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            let mut out_file = File::create(&out_path).map_err(|e| e.to_string())?;
            std::io::copy(&mut entry, &mut out_file).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

fn extract_tar_reader<R: Read>(mut archive: tar::Archive<R>, dest_dir: &Path, cancel: &AtomicBool) -> Result<(), String> {
    let entries = archive
        .entries()
        .map_err(|e| format!("Archivio TAR non valido: {e}"))?;
    for entry_res in entries {
        check_cancelled(cancel)?;
        let mut entry = entry_res.map_err(|e| format!("Errore voce TAR: {e}"))?;
        let rel = entry
            .path()
            .map_err(|e| e.to_string())?
            .into_owned();
        // Prevent path traversal outside dest_dir
        let safe_rel: PathBuf = rel
            .components()
            .filter_map(|c| match c {
                std::path::Component::Normal(seg) => Some(seg),
                _ => None,
            })
            .collect();
        if safe_rel.as_os_str().is_empty() {
            continue;
        }
        let target = dest_dir.join(safe_rel);
        if entry.header().entry_type().is_dir() {
            fs::create_dir_all(&target).map_err(|e| e.to_string())?;
        } else if entry.header().entry_type().is_file() {
            if let Some(parent) = target.parent() {
                fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            let mut out_file = File::create(&target).map_err(|e| e.to_string())?;
            std::io::copy(&mut entry, &mut out_file).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

fn extract_archive_into(src: &Path, dest_dir: &Path, cancel: &AtomicBool) -> Result<(), String> {
    let ext = detect_extension(src);
    match ext.as_str() {
        "zip" => extract_zip_local(src, dest_dir, cancel),
        "tar" => {
            let file = File::open(src).map_err(|e| format!("Errore apertura TAR: {e}"))?;
            extract_tar_reader(tar::Archive::new(file), dest_dir, cancel)
        }
        "tar.gz" | "tgz" => {
            let file = File::open(src).map_err(|e| format!("Errore apertura TAR.GZ: {e}"))?;
            let gz = GzDecoder::new(file);
            extract_tar_reader(tar::Archive::new(gz), dest_dir, cancel)
        }
        "gz" => {
            let file = File::open(src).map_err(|e| format!("Errore apertura GZ: {e}"))?;
            let mut gz = GzDecoder::new(file);
            let stem = archive_stem(src);
            let out_file_path = dest_dir.join(sanitize_filename(&stem));
            let mut out_f = File::create(&out_file_path).map_err(|e| e.to_string())?;
            std::io::copy(&mut gz, &mut out_f).map_err(|e| format!("Errore decompressione GZ: {e}"))?;
            Ok(())
        }
        other => Err(format!(
            "Estrazione locale non supportata per .{other}. Usa il Server LAN Debian per RAR/7Z."
        )),
    }
}

fn compress_zip_local(
    inputs: &[PathBuf],
    out_zip: &Path,
    level: Option<&str>,
    cancel: &AtomicBool,
) -> Result<(), String> {
    let file = File::create(out_zip).map_err(|e| format!("Errore creazione ZIP: {e}"))?;
    let mut zip_w = zip::ZipWriter::new(file);
    let (method, lvl) = match level.unwrap_or("normal") {
        "store" => (zip::CompressionMethod::Stored, None),
        "fast" => (zip::CompressionMethod::Deflated, Some(1)),
        "max" => (zip::CompressionMethod::Deflated, Some(9)),
        _ => (zip::CompressionMethod::Deflated, Some(6)),
    };
    let opts = zip::write::SimpleFileOptions::default()
        .compression_method(method)
        .compression_level(lvl);

    fn add_path(
        zip_w: &mut zip::ZipWriter<File>,
        path: &Path,
        prefix: &Path,
        opts: zip::write::SimpleFileOptions,
        cancel: &AtomicBool,
    ) -> Result<(), String> {
        check_cancelled(cancel)?;
        let name = path
            .file_name()
            .and_then(|n| n.to_str())
            .ok_or("Nome file non valido")?;
        let entry_path = prefix.join(name);
        let entry_str = entry_path.to_string_lossy().replace('\\', "/");

        if path.is_dir() {
            zip_w
                .add_directory(format!("{entry_str}/"), opts)
                .map_err(|e| e.to_string())?;
            for child in fs::read_dir(path).map_err(|e| e.to_string())?.flatten() {
                add_path(zip_w, &child.path(), &entry_path, opts, cancel)?;
            }
        } else if path.is_file() {
            zip_w
                .start_file(&entry_str, opts)
                .map_err(|e| e.to_string())?;
            let mut f = File::open(path).map_err(|e| e.to_string())?;
            let mut buf = [0u8; 65536];
            loop {
                check_cancelled(cancel)?;
                let n = f.read(&mut buf).map_err(|e| e.to_string())?;
                if n == 0 {
                    break;
                }
                zip_w.write_all(&buf[..n]).map_err(|e| e.to_string())?;
            }
        }
        Ok(())
    }

    for input in inputs {
        add_path(&mut zip_w, input, Path::new(""), opts, cancel)?;
    }
    zip_w.finish().map_err(|e| e.to_string())?;
    Ok(())
}

fn compress_tar_gz_local(
    inputs: &[PathBuf],
    out_tgz: &Path,
    level: Option<&str>,
    cancel: &AtomicBool,
) -> Result<(), String> {
    let file = File::create(out_tgz).map_err(|e| format!("Errore creazione TAR.GZ: {e}"))?;
    let comp = match level.unwrap_or("normal") {
        "store" => Compression::none(),
        "fast" => Compression::fast(),
        "max" => Compression::best(),
        _ => Compression::default(),
    };
    let enc = GzEncoder::new(file, comp);
    let mut builder = tar::Builder::new(enc);

    for input in inputs {
        check_cancelled(cancel)?;
        let name = input
            .file_name()
            .and_then(|n| n.to_str())
            .ok_or("Nome file non valido")?;
        if input.is_dir() {
            builder
                .append_dir_all(name, input)
                .map_err(|e| format!("Errore aggiunta cartella a TAR: {e}"))?;
        } else if input.is_file() {
            builder
                .append_path_with_name(input, name)
                .map_err(|e| format!("Errore aggiunta file a TAR: {e}"))?;
        }
    }

    let enc = builder
        .into_inner()
        .map_err(|e| format!("Errore finalizzazione TAR: {e}"))?;
    enc.finish()
        .map_err(|e| format!("Errore chiusura GZIP: {e}"))?;
    Ok(())
}

// ============================================================================
// Remote Debian Companion Server + Direct Local URL Download Fallback
// ============================================================================

fn build_http_client(timeout_secs: u64) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent("FileHub-Android-MORPH/1.0")
        .connect_timeout(std::time::Duration::from_secs(12))
        .timeout(std::time::Duration::from_secs(timeout_secs))
        .build()
        .map_err(|e| format!("Errore inizializzazione client HTTP: {e}"))
}

fn parse_filename_from_headers(headers: &reqwest::header::HeaderMap, fallback_url: &str) -> String {
    if let Some(cd) = headers.get(reqwest::header::CONTENT_DISPOSITION) {
        if let Ok(cd_str) = cd.to_str() {
            if let Some(pos) = cd_str.find("filename=") {
                let raw = cd_str[pos + 9..].trim().trim_matches('"').trim_matches('\'');
                if !raw.is_empty() {
                    return sanitize_filename(raw);
                }
            }
        }
    }

    // Fallback: extract from URL path
    let clean_url = fallback_url.split(['?', '#']).next().unwrap_or(fallback_url);
    let last_seg = clean_url.rsplit('/').next().unwrap_or("");
    let candidate = sanitize_filename(last_seg);
    if candidate.contains('.') && candidate.len() > 3 {
        return candidate;
    }

    // Infer extension from Content-Type
    let ext = headers
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(|ct| {
            let ct_low = ct.to_lowercase();
            if ct_low.contains("pdf") {
                "pdf"
            } else if ct_low.contains("jpeg") || ct_low.contains("jpg") {
                "jpg"
            } else if ct_low.contains("png") {
                "png"
            } else if ct_low.contains("webp") {
                "webp"
            } else if ct_low.contains("gif") {
                "gif"
            } else if ct_low.contains("mp4") {
                "mp4"
            } else if ct_low.contains("mpeg") || ct_low.contains("mp3") {
                "mp3"
            } else if ct_low.contains("zip") {
                "zip"
            } else if ct_low.contains("json") {
                "json"
            } else if ct_low.contains("csv") {
                "csv"
            } else if ct_low.contains("html") {
                "html"
            } else if ct_low.contains("plain") {
                "txt"
            } else {
                "bin"
            }
        })
        .unwrap_or("bin");

    format!("filehub_download.{ext}")
}

fn is_streaming_platform_url(url: &str) -> bool {
    let lower = url.to_lowercase();
    [
        "youtube.com",
        "youtu.be",
        "tiktok.com",
        "instagram.com",
        "twitter.com",
        "x.com",
        "twitch.tv",
        "vimeo.com",
        "soundcloud.com",
        "reddit.com/r/",
        "facebook.com/watch",
        "fb.watch",
    ]
    .iter()
    .any(|dom| lower.contains(dom))
}

async fn stream_response_to_file(
    app: &AppHandle,
    cancel: &AtomicBool,
    job_id: &str,
    resp: reqwest::Response,
    target_dir: &Path,
    fallback_name: &str,
    label: &str,
) -> Result<PathBuf, String> {
    let total = resp.content_length().unwrap_or(0);
    let suggested = parse_filename_from_headers(resp.headers(), fallback_name);
    let dest_path = safe_named_file_in_dir(target_dir, &suggested)?;
    let tmp_path = dest_path.with_extension("fh_part");

    let mut file = File::create(&tmp_path)
        .map_err(|e| format!("Impossibile creare file di destinazione: {e}"))?;
    let mut stream = resp.bytes_stream();
    let mut downloaded: u64 = 0;
    let mut last_pct: i32 = -1;

    while let Some(chunk_res) = stream.next().await {
        if cancel.load(Ordering::SeqCst) {
            drop(file);
            let _ = fs::remove_file(&tmp_path);
            return Err("Download annullato dall'utente".to_string());
        }
        let chunk = chunk_res.map_err(|e| format!("Errore stream rete: {e}"))?;
        file.write_all(&chunk)
            .map_err(|e| format!("Errore scrittura disco: {e}"))?;
        downloaded += chunk.len() as u64;

        if total > 0 {
            let pct = ((downloaded as f64 / total as f64) * 92.0 + 5.0).min(97.0);
            let pct_i = pct as i32;
            if pct_i != last_pct {
                last_pct = pct_i;
                emit_progress(
                    app,
                    job_id,
                    pct,
                    format!(
                        "{label}: {:.1} / {:.1} MB",
                        downloaded as f64 / 1_048_576.0,
                        total as f64 / 1_048_576.0
                    ),
                    "running",
                );
            }
        } else if downloaded % (256 * 1024) < chunk.len() as u64 {
            emit_progress(
                app,
                job_id,
                55.0,
                format!("{label}: {:.1} MB scaricati", downloaded as f64 / 1_048_576.0),
                "running",
            );
        }
    }

    file.flush().map_err(|e| e.to_string())?;
    drop(file);
    fs::rename(&tmp_path, &dest_path)
        .map_err(|e| format!("Errore finalizzazione file: {e}"))?;
    Ok(dest_path)
}

async fn run_remote_file_convert(
    app: &AppHandle,
    cancel: &AtomicBool,
    settings: &ConverterSettings,
    req: &ConvertJobRequest,
    files: &[PathBuf],
    target_dir: &Path,
) -> Result<(Vec<String>, String), String> {
    let base = settings.remote_server_url.trim().trim_end_matches('/');
    if base.is_empty() {
        return Err(
            "Questa conversione richiede il Server LAN Debian (FFmpeg / LibreOffice / 7z). Configura l'URL nelle impostazioni di Converti."
                .to_string(),
        );
    }

    let client = build_http_client(600)?;
    let endpoint = format!("{base}/api/convert");
    let mut outputs = Vec::new();
    let total = files.len().max(1);

    for (idx, src) in files.iter().enumerate() {
        check_cancelled(cancel)?;
        let fname = src
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("file")
            .to_string();

        emit_progress(
            app,
            &req.job_id,
            (idx as f64 / total as f64) * 35.0 + 5.0,
            format!("Invio {fname} al server Debian ({}/{})...", idx + 1, total),
            "running",
        );

        let bytes = fs::read(src).map_err(|e| format!("Errore lettura {fname}: {e}"))?;
        let part = reqwest::multipart::Part::bytes(bytes).file_name(fname.clone());
        let options_json = serde_json::json!({
            "page_range": req.page_range,
            "quality": req.quality,
            "resize_mode": req.resize_mode,
            "resize_value": req.resize_value,
        })
        .to_string();

        let form = reqwest::multipart::Form::new()
            .part("file", part)
            .text("action", req.action.clone())
            .text("target_format", req.target_format.to_lowercase())
            .text("quality", req.quality.clone())
            .text("options_json", options_json);

        let mut builder = client.post(&endpoint).multipart(form);
        if !settings.remote_api_key.trim().is_empty() {
            builder = builder.header("X-API-Key", settings.remote_api_key.trim());
        }

        emit_progress(
            app,
            &req.job_id,
            45.0,
            format!("Elaborazione remota su Debian ({})...", req.target_format.to_uppercase()),
            "running",
        );

        let resp = builder
            .send()
            .await
            .map_err(|e| format!("Connessione al server Debian fallita ({endpoint}): {e}"))?;

        if !resp.status().is_success() {
            let status = resp.status();
            let err_body = resp.text().await.unwrap_or_default();
            let msg = serde_json::from_str::<Value>(&err_body)
                .ok()
                .and_then(|v| v["detail"].as_str().map(|s| s.to_string()))
                .unwrap_or_else(|| {
                    if err_body.trim().is_empty() {
                        format!("Errore HTTP {status} dal server Debian")
                    } else {
                        err_body
                    }
                });
            return Err(msg);
        }

        let fallback = format!(
            "{}_converted.{}",
            src.file_stem().and_then(|s| s.to_str()).unwrap_or("output"),
            req.target_format.to_lowercase()
        );
        let saved = stream_response_to_file(
            app,
            cancel,
            &req.job_id,
            resp,
            target_dir,
            &fallback,
            "Ricezione dal server",
        )
        .await?;
        outputs.push(saved.to_string_lossy().into_owned());
    }

    Ok((
        outputs,
        format!("Convertito via Server Debian in {}", req.target_format.to_uppercase()),
    ))
}

// ============================================================================
// Tauri Commands
// ============================================================================

#[tauri::command]
pub async fn get_converter_settings(
    converter: State<'_, ConverterState>,
) -> Result<ConverterSettings, String> {
    Ok(converter.get_settings())
}

#[tauri::command]
pub async fn save_converter_settings(
    settings: ConverterSettings,
    converter: State<'_, ConverterState>,
) -> Result<ConverterSettings, String> {
    converter.save_settings(settings)
}

#[tauri::command]
pub async fn test_remote_server(
    url: String,
    api_key: Option<String>,
) -> Result<ServerHealthResult, String> {
    let base = url.trim().trim_end_matches('/').to_string();
    if base.is_empty() {
        return Ok(ServerHealthResult {
            online: false,
            url: String::new(),
            message: "Inserisci l'indirizzo del server (es. http://192.168.1.50:8787)".to_string(),
            capabilities: Vec::new(),
        });
    }

    let endpoint = format!("{base}/api/health");
    let client = build_http_client(8)?;
    let mut req = client.get(&endpoint);
    if let Some(key) = api_key.as_deref().filter(|k| !k.trim().is_empty()) {
        req = req.header("X-API-Key", key.trim());
    }

    match req.send().await {
        Ok(resp) if resp.status().is_success() => {
            let body: Value = resp.json().await.unwrap_or_else(|_| serde_json::json!({}));
            let caps: Vec<String> = body["capabilities"]
                .as_array()
                .map(|arr| {
                    arr.iter()
                        .filter_map(|v| v.as_str().map(|s| s.to_string()))
                        .collect()
                })
                .unwrap_or_default();
            Ok(ServerHealthResult {
                online: true,
                url: base,
                message: format!("Server Debian connesso ({} strumenti attivi)", caps.len()),
                capabilities: caps,
            })
        }
        Ok(resp) => Ok(ServerHealthResult {
            online: false,
            url: base,
            message: format!("Risposta HTTP {} dal server", resp.status()),
            capabilities: Vec::new(),
        }),
        Err(e) => Ok(ServerHealthResult {
            online: false,
            url: base,
            message: format!("Server non raggiungibile: {e}"),
            capabilities: Vec::new(),
        }),
    }
}

#[tauri::command]
pub async fn get_convert_capabilities(
    files: Vec<String>,
    state: State<'_, FileHubState>,
    converter: State<'_, ConverterState>,
) -> Result<ConvertCapabilities, String> {
    let settings = converter.get_settings();
    Ok(build_capabilities(&files, &state.storage_root, &settings))
}

#[tauri::command]
pub async fn cancel_convert_job(
    job_id: String,
    converter: State<'_, ConverterState>,
) -> Result<bool, String> {
    Ok(converter.cancel_job(&job_id))
}

#[tauri::command]
pub async fn read_text_for_convert(
    path: String,
    state: State<'_, FileHubState>,
) -> Result<String, String> {
    let safe = sanitize_within_root(&state.storage_root, &path)?;
    fs::read_to_string(&safe).map_err(|e| format!("Impossibile leggere il file: {e}"))
}

#[tauri::command]
pub async fn save_svg_png(
    job_id: String,
    source_path: String,
    png_bytes: Vec<u8>,
    suffix: String,
    output_mode: Option<String>,
    state: State<'_, FileHubState>,
    converter: State<'_, ConverterState>,
) -> Result<ConvertJobResult, String> {
    let safe_src = sanitize_within_root(&state.storage_root, &source_path)?;
    let settings = converter.get_settings();
    let target_dir = resolve_target_dir(&state.storage_root, &safe_src, &settings, output_mode.as_deref());
    let out_path = safe_output_path(&safe_src, &target_dir, &suffix, "png", &[safe_src.clone()])?;

    fs::write(&out_path, &png_bytes).map_err(|e| format!("Errore salvataggio PNG: {e}"))?;
    state.spawn_background_index();

    let out_str = out_path.to_string_lossy().into_owned();
    let bytes = png_bytes.len() as u64;
    Ok(ConvertJobResult {
        job_id,
        outputs: vec![out_str.clone()],
        primary_output: out_str,
        note: "SVG esportato in PNG trasparente".to_string(),
        engine: "local".to_string(),
        output_bytes: bytes,
    })
}

#[tauri::command]
pub async fn start_convert_job(
    app: AppHandle,
    req: ConvertJobRequest,
    state: State<'_, FileHubState>,
    converter: State<'_, ConverterState>,
) -> Result<ConvertJobResult, String> {
    if req.files.is_empty() {
        return Err("Nessun file selezionato per la conversione.".to_string());
    }

    let mut safe_files = Vec::with_capacity(req.files.len());
    for raw in &req.files {
        let p = sanitize_within_root(&state.storage_root, raw)?;
        if !p.exists() {
            return Err(format!("File non trovato: {}", p.display()));
        }
        safe_files.push(p);
    }

    let settings = converter.get_settings();
    let cancel = converter.register_job(&req.job_id);
    let job_id = req.job_id.clone();

    emit_progress(&app, &job_id, 4.0, "Avvio conversione...", "running");

    // Remote Debian offload path
    if req.action.starts_with("remote_") {
        let target_dir = resolve_target_dir(
            &state.storage_root,
            &safe_files[0],
            &settings,
            req.output_mode.as_deref(),
        );
        let res = run_remote_file_convert(&app, &cancel, &settings, &req, &safe_files, &target_dir).await;
        converter.unregister_job(&job_id);

        return match res {
            Ok((outputs, note)) => {
                let primary = outputs.first().cloned().unwrap_or_default();
                let output_bytes = sum_output_bytes(&outputs);
                emit_progress(&app, &job_id, 100.0, &note, "done");
                state.spawn_background_index();
                Ok(ConvertJobResult {
                    job_id,
                    outputs,
                    primary_output: primary,
                    note,
                    engine: "remote".to_string(),
                    output_bytes,
                })
            }
            Err(err) => {
                let status = if cancel.load(Ordering::SeqCst) { "cancelled" } else { "error" };
                emit_progress(&app, &job_id, 0.0, &err, status);
                Err(err)
            }
        };
    }

    // Pure-Rust local conversion inside blocking worker thread
    let app_clone = app.clone();
    let cancel_clone = cancel.clone();
    let storage_root = state.storage_root.clone();
    let settings_clone = settings.clone();
    let req_clone = req.clone();

    let result = tauri::async_runtime::spawn_blocking(move || -> Result<(Vec<String>, String), String> {
        let target_dir_for = |src: &Path| {
            resolve_target_dir(&storage_root, src, &settings_clone, req_clone.output_mode.as_deref())
        };
        let first_target_dir = target_dir_for(&safe_files[0]);

        match req_clone.action.as_str() {
            // Images
            "webp" | "jpg" | "png" | "bmp" | "gif" | "tiff" | "ico" | "strip_exif" => {
                convert_images_local(
                    &app_clone,
                    &cancel_clone,
                    &req_clone.job_id,
                    &safe_files,
                    &target_dir_for,
                    &req_clone.action,
                    &req_clone.quality,
                    req_clone.resize_mode.as_deref(),
                    req_clone.resize_value,
                )
            }
            "images_to_pdf" => convert_images_to_pdf_local(
                &app_clone,
                &cancel_clone,
                &req_clone.job_id,
                &safe_files,
                &first_target_dir,
                &req_clone.quality,
                req_clone.resize_mode.as_deref(),
                req_clone.resize_value,
            ),

            // Structural PDF
            "pdf_merge" => pdf_merge_local(
                &app_clone,
                &cancel_clone,
                &req_clone.job_id,
                &safe_files,
                &first_target_dir,
            ),
            "pdf_extract" => pdf_extract_local(
                &app_clone,
                &cancel_clone,
                &req_clone.job_id,
                &safe_files[0],
                &first_target_dir,
                req_clone.page_range.as_deref().unwrap_or(""),
            ),
            "pdf_rotate" => pdf_rotate_local(
                &app_clone,
                &cancel_clone,
                &req_clone.job_id,
                &safe_files[0],
                &first_target_dir,
                req_clone.page_range.as_deref().unwrap_or(""),
                req_clone.rotate_angle.unwrap_or(90),
            ),

            // Subtitles
            "srt" | "vtt" => {
                let mut outputs = Vec::new();
                let total = safe_files.len().max(1);
                for (i, src) in safe_files.iter().enumerate() {
                    check_cancelled(&cancel_clone)?;
                    emit_progress(
                        &app_clone,
                        &req_clone.job_id,
                        (i as f64 / total as f64) * 90.0 + 5.0,
                        format!("Conversione sottotitoli ({}/{})", i + 1, total),
                        "running",
                    );
                    let out = convert_subtitle_local(src, &req_clone.action, &target_dir_for(src))?;
                    outputs.push(out.to_string_lossy().into_owned());
                }
                Ok((outputs, format!("Sottotitoli convertiti in {}", req_clone.action.to_uppercase())))
            }

            // Data, Config, Excel, Markdown
            "csv" | "json" | "yaml" | "toml" | "xml" | "xlsx" | "html" | "txt" => {
                let mut outputs = Vec::new();
                let total = safe_files.len().max(1);
                for (i, src) in safe_files.iter().enumerate() {
                    check_cancelled(&cancel_clone)?;
                    let ext = detect_extension(src);
                    let tdir = target_dir_for(src);
                    emit_progress(
                        &app_clone,
                        &req_clone.job_id,
                        (i as f64 / total as f64) * 90.0 + 5.0,
                        format!("Elaborazione {} ({}/{})", src.file_name().and_then(|n| n.to_str()).unwrap_or("file"), i + 1, total),
                        "running",
                    );
                    let out = match (ext.as_str(), req_clone.action.as_str()) {
                        ("csv", "json") => csv_to_json(src, &tdir)?,
                        ("json", "csv") => json_to_csv(src, &tdir)?,
                        ("xlsx" | "xls", "csv" | "json") => convert_xlsx_to_csv_or_json(
                            src,
                            &req_clone.action,
                            req_clone.sheet_name.as_deref(),
                            &tdir,
                        )?,
                        ("csv" | "json", "xlsx") => convert_csv_or_json_to_xlsx(src, &tdir)?,
                        ("md" | "markdown", "html" | "txt") => {
                            convert_markdown_local(src, &req_clone.action, &tdir)?
                        }
                        ("json" | "yaml" | "yml" | "toml" | "xml", "json" | "yaml" | "toml" | "xml") => {
                            convert_config_format(src, &req_clone.action, &tdir)?
                        }
                        _ => {
                            return Err(format!(
                                "Conversione .{ext} → .{} non supportata.",
                                req_clone.action
                            ));
                        }
                    };
                    outputs.push(out.to_string_lossy().into_owned());
                }
                Ok((outputs, format!("Convertito in {}", req_clone.action.to_uppercase())))
            }

            // Archives
            "archive_extract" => {
                let mut outputs = Vec::new();
                let total = safe_files.len().max(1);
                for (i, src) in safe_files.iter().enumerate() {
                    check_cancelled(&cancel_clone)?;
                    let stem = archive_stem(src);
                    let tdir = target_dir_for(src);
                    emit_progress(
                        &app_clone,
                        &req_clone.job_id,
                        (i as f64 / total as f64) * 90.0 + 5.0,
                        format!("Estrazione {stem} ({}/{})", i + 1, total),
                        "running",
                    );
                    let dest = safe_output_dir(&tdir, &stem)?;
                    if let Err(e) = extract_archive_into(src, &dest, &cancel_clone) {
                        let _ = fs::remove_dir_all(&dest);
                        return Err(e);
                    }
                    flatten_redundant_folder(&dest, &stem);
                    outputs.push(dest.to_string_lossy().into_owned());
                }
                Ok((outputs, "Archivio estratto in cartella pulita".to_string()))
            }

            "zip_compress" | "tar_gz_compress" => {
                let is_zip = req_clone.action == "zip_compress";
                let out_ext = if is_zip { "zip" } else { "tar.gz" };
                let base_source = if let Some(custom) = req_clone
                    .archive_name
                    .as_deref()
                    .filter(|s| !s.trim().is_empty())
                {
                    first_target_dir.join(sanitize_filename(custom))
                } else {
                    safe_files[0].clone()
                };
                let suffix = if req_clone.archive_name.as_deref().map(|s| !s.trim().is_empty()).unwrap_or(false) {
                    ""
                } else if safe_files.len() > 1 {
                    "_archivio"
                } else {
                    ""
                };
                let out_archive = safe_output_path(&base_source, &first_target_dir, suffix, out_ext, &safe_files)?;
                emit_progress(
                    &app_clone,
                    &req_clone.job_id,
                    30.0,
                    format!("Compressione {} elementi in .{}...", safe_files.len(), out_ext.to_uppercase()),
                    "running",
                );
                if is_zip {
                    compress_zip_local(&safe_files, &out_archive, req_clone.archive_level.as_deref(), &cancel_clone)?;
                } else {
                    compress_tar_gz_local(&safe_files, &out_archive, req_clone.archive_level.as_deref(), &cancel_clone)?;
                }
                let out_str = out_archive.to_string_lossy().into_owned();
                Ok((vec![out_str], format!("Archivio .{} creato", out_ext.to_uppercase())))
            }

            "archive_to_zip" | "archive_to_tar_gz" => {
                let to_zip = req_clone.action == "archive_to_zip";
                let out_ext = if to_zip { "zip" } else { "tar.gz" };
                let mut outputs = Vec::new();
                let total = safe_files.len().max(1);

                for (i, src) in safe_files.iter().enumerate() {
                    check_cancelled(&cancel_clone)?;
                    let stem = archive_stem(src);
                    let tdir = target_dir_for(src);
                    let fake_src = src.parent().unwrap_or(Path::new(".")).join(format!("{stem}.arc"));
                    let out_archive = safe_output_path(&fake_src, &tdir, "", out_ext, &[src.clone()])?;

                    let tmp_stage = std::env::temp_dir().join(format!("fh_arc_{}", uuid::Uuid::new_v4()));
                    fs::create_dir_all(&tmp_stage).map_err(|e| e.to_string())?;

                    emit_progress(
                        &app_clone,
                        &req_clone.job_id,
                        (i as f64 / total as f64) * 45.0 + 10.0,
                        format!("Estrazione temporanea {stem}..."),
                        "running",
                    );
                    if let Err(e) = extract_archive_into(src, &tmp_stage, &cancel_clone) {
                        let _ = fs::remove_dir_all(&tmp_stage);
                        return Err(e);
                    }

                    let stage_items: Vec<PathBuf> = fs::read_dir(&tmp_stage)
                        .map_err(|e| e.to_string())?
                        .flatten()
                        .map(|e| e.path())
                        .collect();

                    emit_progress(
                        &app_clone,
                        &req_clone.job_id,
                        (i as f64 / total as f64) * 45.0 + 52.0,
                        format!("Ricompressione in .{}...", out_ext.to_uppercase()),
                        "running",
                    );
                    let pack_res = if to_zip {
                        compress_zip_local(&stage_items, &out_archive, req_clone.archive_level.as_deref(), &cancel_clone)
                    } else {
                        compress_tar_gz_local(&stage_items, &out_archive, req_clone.archive_level.as_deref(), &cancel_clone)
                    };
                    let _ = fs::remove_dir_all(&tmp_stage);
                    pack_res?;
                    outputs.push(out_archive.to_string_lossy().into_owned());
                }
                Ok((outputs, format!("Archivio convertito in .{}", out_ext.to_uppercase())))
            }

            other => Err(format!("Azione di conversione sconosciuta: {other}")),
        }
    })
    .await
    .map_err(|e| format!("Errore thread worker: {e}"));

    converter.unregister_job(&job_id);

    match result {
        Ok(Ok((outputs, note))) => {
            let primary = outputs.first().cloned().unwrap_or_default();
            let output_bytes = sum_output_bytes(&outputs);
            emit_progress(&app, &job_id, 100.0, &note, "done");
            state.spawn_background_index();
            Ok(ConvertJobResult {
                job_id,
                outputs,
                primary_output: primary,
                note,
                engine: "local".to_string(),
                output_bytes,
            })
        }
        Ok(Err(err)) | Err(err) => {
            let status = if cancel.load(Ordering::SeqCst) { "cancelled" } else { "error" };
            emit_progress(&app, &job_id, 0.0, &err, status);
            Err(err)
        }
    }
}

#[tauri::command]
pub async fn start_link_job(
    app: AppHandle,
    req: LinkJobRequest,
    state: State<'_, FileHubState>,
    converter: State<'_, ConverterState>,
) -> Result<ConvertJobResult, String> {
    let url = req.url.trim().to_string();
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return Err("Inserisci un URL valido che inizi con http:// o https://".to_string());
    }

    let settings = converter.get_settings();
    let target_dir = default_converted_dir(&state.storage_root, &settings);
    let cancel = converter.register_job(&req.job_id);
    let job_id = req.job_id.clone();

    emit_progress(&app, &job_id, 5.0, "Connessione all'URL...", "running");

    let remote_base = settings.remote_server_url.trim().trim_end_matches('/').to_string();
    let force_direct = req.preset == "direct";

    let outcome: Result<(Vec<String>, String, String), String> = if !force_direct && !remote_base.is_empty() {
        // Primary path: Debian MORPH companion server (yt-dlp + ffmpeg)
        async {
            let client = build_http_client(900)?;
            let endpoint = format!("{remote_base}/api/link");
            emit_progress(
                &app,
                &job_id,
                15.0,
                format!("Estrazione su server Debian ({})...", req.preset.to_uppercase()),
                "running",
            );

            let body = serde_json::json!({
                "url": url,
                "preset": if req.preset == "auto" { "mp4" } else { req.preset.as_str() },
                "quality": req.quality,
                "resolution": req.resolution,
                "start_time": req.start_time,
                "end_time": req.end_time,
            });

            let mut builder = client.post(&endpoint).json(&body);
            if !settings.remote_api_key.trim().is_empty() {
                builder = builder.header("X-API-Key", settings.remote_api_key.trim());
            }

            let resp = builder
                .send()
                .await
                .map_err(|e| format!("Server Debian non raggiungibile ({endpoint}): {e}"))?;

            if !resp.status().is_success() {
                let status = resp.status();
                let err_txt = resp.text().await.unwrap_or_default();
                let detail = serde_json::from_str::<Value>(&err_txt)
                    .ok()
                    .and_then(|v| v["detail"].as_str().map(|s| s.to_string()))
                    .unwrap_or_else(|| format!("Errore HTTP {status} dal server Debian"));
                return Err(detail);
            }

            let saved = stream_response_to_file(
                &app,
                &cancel,
                &job_id,
                resp,
                &target_dir,
                &url,
                "Download dal server",
            )
            .await?;

            Ok((
                vec![saved.to_string_lossy().into_owned()],
                format!("Scaricato tramite Server Debian ({})", req.preset.to_uppercase()),
                "remote".to_string(),
            ))
        }
        .await
    } else {
        // Fallback path: direct local HTTP download (+ optional local post-conversion)
        async {
            if !force_direct && is_streaming_platform_url(&url) {
                return Err(
                    "I link YouTube/Social richiedono yt-dlp sul tuo mini-PC Debian. Configura l'URL del server LAN nel pannello impostazioni di Converti (oppure usa un URL diretto a un file)."
                        .to_string(),
                );
            }

            let client = build_http_client(300)?;
            let resp = client
                .get(&url)
                .send()
                .await
                .map_err(|e| format!("Download diretto fallito: {e}"))?;

            if !resp.status().is_success() {
                return Err(format!("Il server remoto ha risposto HTTP {}", resp.status()));
            }

            let saved = stream_response_to_file(
                &app,
                &cancel,
                &job_id,
                resp,
                &target_dir,
                &url,
                "Download diretto",
            )
            .await?;

            // Optional immediate local post-conversion (e.g. URL image -> WEBP/JPG/PNG)
            if let Some(post_fmt) = req
                .post_convert_format
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("original"))
            {
                let ext = detect_extension(&saved);
                let target_low = post_fmt.to_lowercase();
                if matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "webp" | "bmp" | "gif" | "tif" | "tiff")
                    && matches!(target_low.as_str(), "webp" | "jpg" | "png" | "bmp" | "gif" | "tiff" | "ico")
                    && ext != target_low
                {
                    emit_progress(&app, &job_id, 95.0, format!("Conversione locale → {}...", target_low.to_uppercase()), "running");
                    let saved_c = saved.clone();
                    let tdir_c = target_dir.clone();
                    let q_c = req.quality.clone();
                    let converted = tauri::async_runtime::spawn_blocking(move || -> Result<PathBuf, String> {
                        let img = image::open(&saved_c).map_err(|e| e.to_string())?;
                        let out = safe_output_path(&saved_c, &tdir_c, "", &target_low, &[saved_c.clone()])?;
                        save_image_with_format(&img, &out, &target_low, &q_c)?;
                        Ok(out)
                    })
                    .await
                    .map_err(|e| e.to_string())??;

                    return Ok((
                        vec![converted.to_string_lossy().into_owned()],
                        format!("Scaricato e convertito in {}", post_fmt.to_uppercase()),
                        "direct-download".to_string(),
                    ));
                }
            }

            Ok((
                vec![saved.to_string_lossy().into_owned()],
                "Download diretto completato".to_string(),
                "direct-download".to_string(),
            ))
        }
        .await
    };

    converter.unregister_job(&job_id);

    match outcome {
        Ok((outputs, note, engine)) => {
            let primary = outputs.first().cloned().unwrap_or_default();
            let output_bytes = sum_output_bytes(&outputs);
            emit_progress(&app, &job_id, 100.0, &note, "done");
            state.spawn_background_index();
            Ok(ConvertJobResult {
                job_id,
                outputs,
                primary_output: primary,
                note,
                engine,
                output_bytes,
            })
        }
        Err(err) => {
            let status = if cancel.load(Ordering::SeqCst) { "cancelled" } else { "error" };
            emit_progress(&app, &job_id, 0.0, &err, status);
            Err(err)
        }
    }
}

// ============================================================================
// Unit Tests for Pure-Rust Local Converters
// ============================================================================

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_test_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("filehub_morph_{}_{}", tag, uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn test_data_config_and_xlsx_roundtrip() {
        let dir = temp_test_dir("data");
        let csv_in = dir.join("items.csv");
        fs::write(&csv_in, "name,count,active\nalpha,10,true\nbeta,25,false\n").unwrap();

        let json_out = csv_to_json(&csv_in, &dir).unwrap();
        assert!(json_out.exists());

        let xlsx_out = convert_csv_or_json_to_xlsx(&csv_in, &dir).unwrap();
        assert!(xlsx_out.exists());

        let csv_from_xlsx = convert_xlsx_to_csv_or_json(&xlsx_out, "csv", None, &dir).unwrap();
        let text = fs::read_to_string(&csv_from_xlsx).unwrap();
        assert!(text.contains("alpha") && text.contains("25"));

        let yaml_out = convert_config_format(&json_out, "yaml", &dir).unwrap();
        assert!(yaml_out.exists());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_subtitle_and_markdown_conversion() {
        let dir = temp_test_dir("sub_md");
        let vtt_in = dir.join("clip.vtt");
        fs::write(&vtt_in, "WEBVTT\n\n00:01.200 --> 00:03.500\nCiao tablet\n").unwrap();
        let srt_out = convert_subtitle_local(&vtt_in, "srt", &dir).unwrap();
        let srt_txt = fs::read_to_string(&srt_out).unwrap();
        assert!(srt_txt.contains("00:00:01,200 --> 00:00:03,500"));

        let md_in = dir.join("notes.md");
        fs::write(&md_in, "# Titolo\n\nParagrafo **grassetto**.\n").unwrap();
        let html_out = convert_markdown_local(&md_in, "html", &dir).unwrap();
        let html_txt = fs::read_to_string(&html_out).unwrap();
        assert!(html_txt.contains("<h1>Titolo</h1>") && html_txt.contains("<strong>grassetto</strong>"));

        let txt_out = convert_markdown_local(&md_in, "txt", &dir).unwrap();
        let plain = fs::read_to_string(&txt_out).unwrap();
        assert!(plain.contains("Titolo") && plain.contains("grassetto"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_image_and_archive_local() {
        let dir = temp_test_dir("img_arc");
        let img_in = dir.join("sample.png");
        let img = DynamicImage::ImageRgba8(RgbaImage::from_pixel(32, 32, Rgba([56, 189, 248, 255])));
        img.save(&img_in).unwrap();

        let webp_out = dir.join("sample.webp");
        save_image_with_format(&img, &webp_out, "webp", "balanced").unwrap();
        assert!(webp_out.exists());

        let ico_out = dir.join("sample.ico");
        save_multi_res_ico(&img, &ico_out).unwrap();
        assert!(ico_out.exists());

        let cancel = AtomicBool::new(false);
        let zip_out = dir.join("bundle.zip");
        compress_zip_local(&[img_in.clone(), webp_out.clone()], &zip_out, Some("normal"), &cancel).unwrap();
        assert!(zip_out.exists());

        let extract_dir = dir.join("extracted");
        fs::create_dir_all(&extract_dir).unwrap();
        extract_archive_into(&zip_out, &extract_dir, &cancel).unwrap();
        assert!(extract_dir.join("sample.png").exists());

        let tgz_out = dir.join("bundle.tar.gz");
        compress_tar_gz_local(&[img_in], &tgz_out, Some("fast"), &cancel).unwrap();
        assert!(tgz_out.exists());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_page_range_parser() {
        assert_eq!(parse_page_ranges("1-3, 5", 8).unwrap(), vec![1, 2, 3, 5]);
        assert_eq!(parse_page_ranges("", 3).unwrap(), vec![1, 2, 3]);
    }
}
