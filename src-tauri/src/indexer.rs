use std::collections::HashMap;
use std::ffi::CString;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use tokio::sync::RwLock;
use walkdir::WalkDir;

use crate::models::{CategoryStat, CleanupAnalysis, FileEntry, StorageStats};

pub const ANDROID_STORAGE_ROOT: &str = "/storage/emulated/0";
pub const LARGE_FILE_THRESHOLD_BYTES: u64 = 50 * 1024 * 1024; // 50 MB

/// Key Android storage folders scanned in the background indexer.
pub const KEY_SCAN_DIRS: &[&str] = &[
    "Download",
    "Documents",
    "DCIM",
    "Pictures",
    "Music",
    "Movies",
    "Android/media",
];

#[derive(Debug, Default)]
pub struct FileIndex {
    pub files: Vec<FileEntry>,
    pub folders: Vec<FileEntry>,
    pub empty_folders: Vec<FileEntry>,
    pub last_indexed_at: u64,
    pub is_indexing: bool,
}

#[derive(Clone)]
pub struct FileHubState {
    pub storage_root: PathBuf,
    pub is_mock_mode: bool,
    pub index: Arc<RwLock<FileIndex>>,
    pub mock_permission_granted: Arc<RwLock<bool>>,
}

impl FileHubState {
    pub fn initialize() -> Self {
        let (storage_root, is_mock_mode) = resolve_storage_root();
        Self {
            storage_root,
            is_mock_mode,
            index: Arc::new(RwLock::new(FileIndex::default())),
            mock_permission_granted: Arc::new(RwLock::new(true)),
        }
    }

    /// Starts an asynchronous background scan of the storage root and populates the in-memory index.
    pub fn spawn_background_index(&self) {
        let state = self.clone();
        tauri::async_runtime::spawn(async move {
            if let Err(err) = state.rebuild_index().await {
                log::warn!("Background indexing warning: {err}");
            }
        });
    }

    pub async fn rebuild_index(&self) -> Result<(usize, usize), String> {
        {
            let mut idx = self.index.write().await;
            idx.is_indexing = true;
        }

        let root = self.storage_root.clone();
        let scan_result = tauri::async_runtime::spawn_blocking(move || scan_storage_sync(&root))
            .await
            .map_err(|e| format!("Scanner join error: {e}"))?;

        let (files, folders, empty_folders) = scan_result;
        let file_count = files.len();
        let folder_count = folders.len();

        let mut idx = self.index.write().await;
        idx.files = files;
        idx.folders = folders;
        idx.empty_folders = empty_folders;
        idx.last_indexed_at = now_ms();
        idx.is_indexing = false;

        Ok((file_count, folder_count))
    }

    pub async fn build_storage_stats(&self) -> StorageStats {
        let (total_bytes, free_bytes, used_bytes) = read_disk_usage(&self.storage_root);

        let idx = self.index.read().await;

        let mut largest_files = idx.files.clone();
        largest_files.sort_by(|a, b| b.size.cmp(&a.size));

        let large_files: Vec<FileEntry> = largest_files
            .iter()
            .filter(|f| f.size >= LARGE_FILE_THRESHOLD_BYTES)
            .take(50)
            .cloned()
            .collect();

        let mut old_apks: Vec<FileEntry> = idx
            .files
            .iter()
            .filter(|f| f.category == "apk")
            .cloned()
            .collect();
        old_apks.sort_by(|a, b| b.size.cmp(&a.size));

        let empty_folders = idx.empty_folders.clone();

        // Compute unique reclaimable size across large files and APKs without double counting
        let mut reclaim_map: HashMap<String, u64> = HashMap::new();
        for f in &large_files {
            reclaim_map.insert(f.path.clone(), f.size);
        }
        for f in &old_apks {
            reclaim_map.insert(f.path.clone(), f.size);
        }
        let reclaimable_bytes = reclaim_map.values().sum();

        let mut category_totals: HashMap<String, (u64, usize)> = HashMap::new();
        for f in &idx.files {
            let entry = category_totals.entry(f.category.clone()).or_insert((0, 0));
            entry.0 += f.size;
            entry.1 += 1;
        }

        let categories_order = [
            ("video", "Video"),
            ("image", "Immagini"),
            ("document", "PDF & Documenti"),
            ("apk", "Pacchetti APK"),
            ("archive", "Archivi"),
            ("audio", "Audio"),
            ("other", "Altri file"),
        ];

        let category_breakdown = categories_order
            .iter()
            .map(|(key, label)| {
                let (bytes, count) = category_totals.get(*key).copied().unwrap_or((0, 0));
                CategoryStat {
                    category: (*key).to_string(),
                    label: (*label).to_string(),
                    bytes,
                    count,
                }
            })
            .filter(|c| c.count > 0)
            .collect();

        StorageStats {
            root_path: self.storage_root.to_string_lossy().into_owned(),
            total_bytes,
            used_bytes,
            free_bytes,
            indexed_file_count: idx.files.len(),
            indexed_folder_count: idx.folders.len(),
            last_indexed_at: idx.last_indexed_at,
            is_indexing: idx.is_indexing,
            largest_files: largest_files.into_iter().take(20).collect(),
            cleanup: CleanupAnalysis {
                large_files,
                old_apks,
                empty_folders,
                reclaimable_bytes,
            },
            category_breakdown,
            is_mock_mode: self.is_mock_mode,
        }
    }
}

fn resolve_storage_root() -> (PathBuf, bool) {
    #[cfg(target_os = "android")]
    {
        return (PathBuf::from(ANDROID_STORAGE_ROOT), false);
    }

    #[cfg(not(target_os = "android"))]
    {
        if let Ok(custom) = std::env::var("FILE_HUB_ROOT") {
            let p = PathBuf::from(custom);
            if p.exists() {
                return (p, false);
            }
        }

        let demo_root = std::env::temp_dir().join("file-hub-tablet-storage");
        let _ = seed_desktop_demo_storage(&demo_root);
        (demo_root, true)
    }
}

#[cfg(not(target_os = "android"))]
fn seed_desktop_demo_storage(root: &Path) -> std::io::Result<()> {
    if root.join(".seeded_v1").exists() {
        return Ok(());
    }

    let dirs = [
        "Download",
        "Documents/Progetti",
        "Documents/Università",
        "DCIM/Camera",
        "Pictures/Screenshots",
        "Music",
        "Movies",
        "Android/media/org.telegram.messenger/Telegram/Telegram Documents",
        "Android/media/org.telegram.messenger/Telegram/Telegram Images",
        "Android/media/com.whatsapp/WhatsApp/Media/WhatsApp Documents",
        "Download/Temp_Estrazione_Vuota",
        "Documents/Archivio_2025_Vuoto",
    ];

    for rel in dirs {
        fs::create_dir_all(root.join(rel))?;
    }

    let sample_files: &[(&str, usize)] = &[
        ("Download/Xiaomi_Pad_8_Pro_Manuale_IT.pdf", 4_820_000),
        ("Download/ReVanced_Manager_v1.23.1.apk", 18_450_000),
        ("Download/GCam_8.9_HyperOS_Build.apk", 96_200_000),
        ("Download/Archivio_Slide_Q4_2026.zip", 34_100_000),
        ("Documents/Progetti/Roadmap_FileHub_2026.pdf", 1_450_000),
        ("Documents/Progetti/Specifiche_API_Rust.md", 64_000),
        ("Documents/Università/Analisi_Sistemi_Appunti.docx", 2_380_000),
        ("Pictures/Screenshots/Screenshot_2026-12-29_HyperOS.png", 3_120_000),
        ("Pictures/Screenshots/Screenshot_2026-12-28_Layout.png", 2_890_000),
        ("DCIM/Camera/IMG_20261229_143210.jpg", 6_410_000),
        ("Movies/Demo_4K_HDR_XiaomiPad.mp4", 68_500_000),
        ("Music/LoFi_Focus_Session.flac", 28_400_000),
        (
            "Android/media/org.telegram.messenger/Telegram/Telegram Documents/Contratto_Firmato_2026.pdf",
            2_140_000,
        ),
        (
            "Android/media/org.telegram.messenger/Telegram/Telegram Documents/Backup_Config_Tauri.tar.gz",
            12_600_000,
        ),
        (
            "Android/media/com.whatsapp/WhatsApp/Media/WhatsApp Documents/Fattura_Dicembre_2026.pdf",
            890_000,
        ),
    ];

    for (rel, size) in sample_files {
        let full = root.join(rel);
        if !full.exists() {
            let file = fs::File::create(&full)?;
            file.set_len(*size as u64)?;
        }
    }

    fs::write(root.join(".seeded_v1"), b"ok")?;
    Ok(())
}

pub fn scan_storage_sync(root: &Path) -> (Vec<FileEntry>, Vec<FileEntry>, Vec<FileEntry>) {
    let mut files = Vec::with_capacity(512);
    let mut folders = Vec::with_capacity(128);
    let mut empty_folders = Vec::new();

    if !root.exists() {
        return (files, folders, empty_folders);
    }

    // Collect top-level entries inside root first
    if let Ok(read_dir) = fs::read_dir(root) {
        for entry in read_dir.flatten() {
            let path = entry.path();
            if should_skip_path(&path) {
                continue;
            }
            if path.is_file() {
                if let Some(item) = build_file_entry(&path, root, None) {
                    files.push(item);
                }
            }
        }
    }

    // Scan each key Android storage directory recursively
    for rel_dir in KEY_SCAN_DIRS {
        let dir_path = root.join(rel_dir);
        if !dir_path.exists() {
            continue;
        }

        let walker = WalkDir::new(&dir_path)
            .follow_links(false)
            .max_depth(8)
            .into_iter()
            .filter_entry(|e| !should_skip_path(e.path()));

        for entry in walker.flatten() {
            let path = entry.path();
            if path == root {
                continue;
            }

            if entry.file_type().is_dir() {
                let child_count = fs::read_dir(path)
                    .map(|iter| iter.filter_map(Result::ok).count())
                    .unwrap_or(0);
                if let Some(dir_entry) = build_file_entry(path, root, Some(child_count)) {
                    // Only flag non-root user subfolders as empty folders for cleanup
                    let is_primary_system_dir = KEY_SCAN_DIRS
                        .iter()
                        .any(|k| root.join(k) == path);
                    if child_count == 0 && !is_primary_system_dir {
                        empty_folders.push(dir_entry.clone());
                    }
                    folders.push(dir_entry);
                }
            } else if entry.file_type().is_file() {
                if let Some(file_entry) = build_file_entry(path, root, None) {
                    files.push(file_entry);
                }
            }
        }
    }

    // Sort newest files first for instant Smart Inbox queries
    files.sort_by(|a, b| b.modified_at.cmp(&a.modified_at));
    empty_folders.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));

    (files, folders, empty_folders)
}

fn should_skip_path(path: &Path) -> bool {
    let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
        return false;
    };

    if name.starts_with('.') {
        return true;
    }

    let lower = name.to_lowercase();
    matches!(
        lower.as_str(),
        "thumbnails" | ".thumbnails" | "cache" | "code_cache" | ".trashed" | "stickers"
    )
}

pub fn build_file_entry(
    path: &Path,
    storage_root: &Path,
    child_count: Option<usize>,
) -> Option<FileEntry> {
    let metadata = fs::metadata(path).ok()?;
    let is_dir = metadata.is_dir();
    let name = path.file_name()?.to_string_lossy().into_owned();
    let path_str = path.to_string_lossy().into_owned();
    let parent_path = path
        .parent()
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_else(|| storage_root.to_string_lossy().into_owned());

    let extension = if is_dir {
        String::new()
    } else {
        path.extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_lowercase())
            .unwrap_or_default()
    };

    let modified_at = metadata
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);

    let size = if is_dir { 0 } else { metadata.len() };
    let category = if is_dir {
        "folder".to_string()
    } else {
        classify_category(&extension).to_string()
    };
    let source = classify_source(path, storage_root).to_string();
    let is_hidden = name.starts_with('.');

    Some(FileEntry {
        id: path_str.clone(),
        name,
        path: path_str,
        parent_path,
        is_dir,
        extension,
        size,
        modified_at,
        category,
        source,
        child_count,
        is_hidden,
        match_score: None,
    })
}

pub fn classify_category(ext: &str) -> &'static str {
    match ext {
        "pdf" | "doc" | "docx" | "xls" | "xlsx" | "ppt" | "pptx" | "txt" | "md" | "markdown"
        | "rtf" | "odt" | "ods" | "odp" | "csv" | "epub" | "json" | "xml" | "html" | "yaml"
        | "yml" | "toml" | "srt" | "vtt" => "document",
        "jpg" | "jpeg" | "png" | "webp" | "gif" | "heic" | "heif" | "bmp" | "svg" | "avif"
        | "dng" | "raw" | "ico" | "tif" | "tiff" => "image",
        "mp4" | "mkv" | "mov" | "avi" | "webm" | "m4v" | "3gp" | "flv" | "ts" => "video",
        "mp3" | "flac" | "wav" | "m4a" | "ogg" | "aac" | "opus" | "wma" => "audio",
        "apk" | "apks" | "xapk" | "aab" => "apk",
        "zip" | "rar" | "7z" | "tar" | "gz" | "tgz" | "bz2" | "xz" | "zst" | "iso" => "archive",
        _ => "other",
    }
}

pub fn classify_source(path: &Path, storage_root: &Path) -> &'static str {
    let rel = path
        .strip_prefix(storage_root)
        .unwrap_or(path)
        .to_string_lossy()
        .to_lowercase();

    if rel.contains("telegram") {
        return "Telegram";
    }
    if rel.contains("whatsapp") {
        return "WhatsApp";
    }
    if rel.contains("screenshot") {
        return "Screenshot";
    }
    if rel.starts_with("download") || rel.contains("/download") {
        return "Download";
    }
    if rel.starts_with("documents") || rel.contains("/documents") {
        return "Documenti";
    }
    if rel.starts_with("dcim") {
        return "Fotocamera";
    }
    if rel.starts_with("pictures") {
        return "Immagini";
    }
    if rel.starts_with("movies") {
        return "Video";
    }
    if rel.starts_with("music") {
        return "Musica";
    }
    "Archivio"
}

/// Fast fuzzy matcher combining multi-token substring bonuses, word-boundary bonuses,
/// and ordered subsequence matching across filename, extension, and source badge.
pub fn fuzzy_score(query: &str, entry: &FileEntry) -> Option<i64> {
    let q = query.trim().to_lowercase();
    if q.is_empty() {
        return Some(1);
    }

    let name_lower = entry.name.to_lowercase();
    let source_lower = entry.source.to_lowercase();
    let ext_lower = entry.extension.to_lowercase();
    let combined = format!("{name_lower} {source_lower} {ext_lower}");

    let mut total_score: i64 = 0;

    for token in q.split_whitespace() {
        if let Some(pos) = name_lower.find(token) {
            let mut s = 140 - (pos as i64).min(60);
            if pos == 0 {
                s += 80;
            }
            if name_lower == token {
                s += 120;
            }
            total_score += s;
            continue;
        }

        if ext_lower == token || format!(".{ext_lower}") == token {
            total_score += 95;
            continue;
        }

        if source_lower.contains(token) {
            total_score += 75;
            continue;
        }

        if let Some(sub_score) = subsequence_score(token, &combined) {
            total_score += sub_score;
        } else {
            return None;
        }
    }

    Some(total_score)
}

fn subsequence_score(needle: &str, haystack: &str) -> Option<i64> {
    let n_chars: Vec<char> = needle.chars().collect();
    let h_chars: Vec<char> = haystack.chars().collect();
    if n_chars.is_empty() {
        return Some(1);
    }

    let mut ni = 0usize;
    let mut score: i64 = 0;
    let mut consecutive: i64 = 0;

    for (hi, &hc) in h_chars.iter().enumerate() {
        if ni < n_chars.len() && hc == n_chars[ni] {
            let boundary_bonus = if hi == 0
                || matches!(
                    h_chars[hi - 1],
                    ' ' | '_' | '-' | '.' | '/'
                ) {
                18
            } else {
                0
            };
            consecutive += 1;
            score += 12 + boundary_bonus + (consecutive * 6);
            ni += 1;
            if ni == n_chars.len() {
                break;
            }
        } else {
            consecutive = 0;
        }
    }

    if ni == n_chars.len() {
        Some(score)
    } else {
        None
    }
}

pub fn read_disk_usage(path: &Path) -> (u64, u64, u64) {
    #[cfg(unix)]
    {
        let target = if path.exists() {
            path
        } else {
            Path::new("/")
        };
        if let Ok(c_path) = CString::new(target.to_string_lossy().as_bytes()) {
            let mut stat: libc::statvfs = unsafe { std::mem::zeroed() };
            let rc = unsafe { libc::statvfs(c_path.as_ptr(), &mut stat) };
            if rc == 0 {
                let block_size = if stat.f_frsize > 0 {
                    stat.f_frsize as u64
                } else {
                    stat.f_bsize as u64
                };
                let total = (stat.f_blocks as u64).saturating_mul(block_size);
                let free = (stat.f_bavail as u64).saturating_mul(block_size);
                let used = total.saturating_sub(free);
                return (total, free, used);
            }
        }
    }

    // Safe fallback if statvfs fails
    let total = 256 * 1024 * 1024 * 1024u64;
    let used = 92 * 1024 * 1024 * 1024u64;
    (total, total - used, used)
}

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_sources_accurately() {
        let root = Path::new("/storage/emulated/0");
        assert_eq!(
            classify_source(
                Path::new("/storage/emulated/0/Android/media/org.telegram.messenger/Telegram/Doc.pdf"),
                root
            ),
            "Telegram"
        );
        assert_eq!(
            classify_source(
                Path::new("/storage/emulated/0/Android/media/com.whatsapp/WhatsApp/Media/img.jpg"),
                root
            ),
            "WhatsApp"
        );
        assert_eq!(
            classify_source(
                Path::new("/storage/emulated/0/Pictures/Screenshots/shot_1.png"),
                root
            ),
            "Screenshot"
        );
        assert_eq!(
            classify_source(Path::new("/storage/emulated/0/Download/app.apk"), root),
            "Download"
        );
    }

    #[test]
    fn fuzzy_matches_subsequence_and_source() {
        let entry = FileEntry {
            id: "1".into(),
            name: "Xiaomi_Pad_8_Pro_Manuale_IT.pdf".into(),
            path: "/storage/emulated/0/Download/Xiaomi_Pad_8_Pro_Manuale_IT.pdf".into(),
            parent_path: "/storage/emulated/0/Download".into(),
            is_dir: false,
            extension: "pdf".into(),
            size: 4_000_000,
            modified_at: 1000,
            category: "document".into(),
            source: "Download".into(),
            child_count: None,
            is_hidden: false,
            match_score: None,
        };

        assert!(fuzzy_score("xpm pdf", &entry).is_some());
        assert!(fuzzy_score("download manuale", &entry).is_some());
        assert!(fuzzy_score("nonexistent_xyz", &entry).is_none());
    }
}
