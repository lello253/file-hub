use std::fs;
use std::path::{Component, Path, PathBuf};

use tauri::State;

use crate::android_bridge;
use crate::indexer::{build_file_entry, fuzzy_score, FileHubState};
use crate::models::{
    Breadcrumb, DirectoryListing, FileEntry, FileOperationResult, PermissionStatus, StorageStats,
};

pub(crate) fn sanitize_within_root(root: &Path, candidate: &str) -> Result<PathBuf, String> {
    let raw = if candidate.trim().is_empty() || candidate == "/" {
        root.to_path_buf()
    } else {
        let p = PathBuf::from(candidate);
        if p.is_absolute() {
            p
        } else {
            root.join(p)
        }
    };

    // Normalize path components without requiring the leaf to already exist
    let mut normalized = PathBuf::new();
    for comp in raw.components() {
        match comp {
            Component::ParentDir => {
                normalized.pop();
            }
            Component::CurDir => {}
            other => normalized.push(other.as_os_str()),
        }
    }

    if !normalized.starts_with(root) {
        return Err(format!(
            "Percorso fuori dallo storage autorizzato: {}",
            normalized.display()
        ));
    }

    Ok(normalized)
}

fn build_breadcrumbs(root: &Path, current: &Path) -> Vec<Breadcrumb> {
    let mut crumbs = vec![Breadcrumb {
        name: "Archivio Interno".to_string(),
        path: root.to_string_lossy().into_owned(),
    }];

    if let Ok(rel) = current.strip_prefix(root) {
        let mut acc = root.to_path_buf();
        for comp in rel.components() {
            if let Component::Normal(seg) = comp {
                acc.push(seg);
                crumbs.push(Breadcrumb {
                    name: seg.to_string_lossy().into_owned(),
                    path: acc.to_string_lossy().into_owned(),
                });
            }
        }
    }

    crumbs
}

#[tauri::command]
pub async fn check_storage_permission(
    state: State<'_, FileHubState>,
) -> Result<PermissionStatus, String> {
    #[cfg(target_os = "android")]
    {
        let (granted, api_level) =
            android_bridge::check_android_all_files_access(&state.storage_root);
        if granted {
            let idx = state.index.read().await;
            if idx.last_indexed_at == 0 && !idx.is_indexing {
                drop(idx);
                state.spawn_background_index();
            }
        }
        return Ok(PermissionStatus {
            granted,
            platform: "android".to_string(),
            storage_root: state.storage_root.to_string_lossy().into_owned(),
            api_level,
            message: if granted {
                Some("Accesso completo allo storage attivo".to_string())
            } else {
                Some("Richiede il permesso Accesso a tutti i file".to_string())
            },
        });
    }

    #[cfg(not(target_os = "android"))]
    {
        let granted = *state.mock_permission_granted.read().await;
        Ok(PermissionStatus {
            granted,
            platform: "desktop".to_string(),
            storage_root: state.storage_root.to_string_lossy().into_owned(),
            api_level: None,
            message: Some("Modalità Desktop / Sandbox locale attiva".to_string()),
        })
    }
}

#[tauri::command]
pub async fn request_storage_permission(
    state: State<'_, FileHubState>,
) -> Result<PermissionStatus, String> {
    #[cfg(target_os = "android")]
    {
        android_bridge::request_android_all_files_access()?;
        let (granted, api_level) =
            android_bridge::check_android_all_files_access(&state.storage_root);
        return Ok(PermissionStatus {
            granted,
            platform: "android".to_string(),
            storage_root: state.storage_root.to_string_lossy().into_owned(),
            api_level,
            message: Some("Impostazioni Android aperte".to_string()),
        });
    }

    #[cfg(not(target_os = "android"))]
    {
        let mut guard = state.mock_permission_granted.write().await;
        *guard = true;
        drop(guard);
        state.spawn_background_index();
        Ok(PermissionStatus {
            granted: true,
            platform: "desktop".to_string(),
            storage_root: state.storage_root.to_string_lossy().into_owned(),
            api_level: None,
            message: Some("Permesso concesso in modalità Desktop".to_string()),
        })
    }
}

#[tauri::command]
pub async fn set_mock_permission(
    granted: bool,
    state: State<'_, FileHubState>,
) -> Result<PermissionStatus, String> {
    let mut guard = state.mock_permission_granted.write().await;
    *guard = granted;
    drop(guard);
    check_storage_permission(state).await
}

#[tauri::command]
pub async fn refresh_index(state: State<'_, FileHubState>) -> Result<StorageStats, String> {
    state.rebuild_index().await?;
    Ok(state.build_storage_stats().await)
}

#[tauri::command]
pub async fn list_directory(
    path: String,
    state: State<'_, FileHubState>,
) -> Result<DirectoryListing, String> {
    let target = sanitize_within_root(&state.storage_root, &path)?;
    if !target.exists() {
        return Err(format!("Cartella non trovata: {}", target.display()));
    }
    if !target.is_dir() {
        return Err(format!("Il percorso non è una cartella: {}", target.display()));
    }

    let root = state.storage_root.clone();
    let target_clone = target.clone();

    let entries = tauri::async_runtime::spawn_blocking(move || -> Result<Vec<FileEntry>, String> {
        let read_dir = fs::read_dir(&target_clone)
            .map_err(|e| format!("Impossibile leggere la cartella: {e}"))?;

        let mut items = Vec::new();
        for dir_entry in read_dir.flatten() {
            let entry_path = dir_entry.path();
            if let Some(name) = entry_path.file_name().and_then(|n| n.to_str()) {
                if name == ".seeded_v1" {
                    continue;
                }
            }
            let child_count = if entry_path.is_dir() {
                fs::read_dir(&entry_path)
                    .map(|it| it.filter_map(Result::ok).count())
                    .ok()
            } else {
                None
            };
            if let Some(fe) = build_file_entry(&entry_path, &root, child_count) {
                items.push(fe);
            }
        }

        // Folders first, then newest/alphabetical
        items.sort_by(|a, b| {
            b.is_dir
                .cmp(&a.is_dir)
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        });
        Ok(items)
    })
    .await
    .map_err(|e| format!("Errore thread directory: {e}"))??;

    let total_size = entries.iter().map(|e| e.size).sum();
    let item_count = entries.len();

    Ok(DirectoryListing {
        path: target.to_string_lossy().into_owned(),
        root_path: state.storage_root.to_string_lossy().into_owned(),
        breadcrumbs: build_breadcrumbs(&state.storage_root, &target),
        entries,
        total_size,
        item_count,
    })
}

#[tauri::command]
pub async fn get_smart_inbox(
    limit: Option<usize>,
    category: Option<String>,
    state: State<'_, FileHubState>,
) -> Result<Vec<FileEntry>, String> {
    let needs_scan = {
        let idx = state.index.read().await;
        idx.last_indexed_at == 0 && !idx.is_indexing
    };
    if needs_scan {
        let _ = state.rebuild_index().await;
    }

    let max_items = limit.unwrap_or(80).clamp(1, 500);
    let cat_filter = category.unwrap_or_else(|| "all".to_string()).to_lowercase();

    let idx = state.index.read().await;
    let items: Vec<FileEntry> = idx
        .files
        .iter()
        .filter(|f| cat_filter == "all" || f.category == cat_filter)
        .take(max_items)
        .cloned()
        .collect();

    Ok(items)
}

#[tauri::command]
pub async fn search_files(
    query: String,
    filter_type: Option<String>,
    state: State<'_, FileHubState>,
) -> Result<Vec<FileEntry>, String> {
    let needs_scan = {
        let idx = state.index.read().await;
        idx.last_indexed_at == 0 && !idx.is_indexing
    };
    if needs_scan {
        let _ = state.rebuild_index().await;
    }

    let filter = filter_type
        .unwrap_or_else(|| "all".to_string())
        .to_lowercase();

    let idx = state.index.read().await;
    let mut scored: Vec<(i64, FileEntry)> = Vec::new();

    for item in idx.files.iter().chain(idx.folders.iter()) {
        if filter != "all" && item.category != filter {
            continue;
        }
        if let Some(score) = fuzzy_score(&query, item) {
            let mut matched = item.clone();
            matched.match_score = Some(score);
            scored.push((score, matched));
        }
    }

    scored.sort_by(|a, b| {
        b.0.cmp(&a.0)
            .then_with(|| b.1.modified_at.cmp(&a.1.modified_at))
    });

    Ok(scored.into_iter().take(120).map(|(_, e)| e).collect())
}

#[tauri::command]
pub async fn get_storage_stats(state: State<'_, FileHubState>) -> Result<StorageStats, String> {
    let needs_scan = {
        let idx = state.index.read().await;
        idx.last_indexed_at == 0 && !idx.is_indexing
    };
    if needs_scan {
        let _ = state.rebuild_index().await;
    }
    Ok(state.build_storage_stats().await)
}

#[tauri::command]
pub async fn delete_files(
    paths: Vec<String>,
    state: State<'_, FileHubState>,
) -> Result<FileOperationResult, String> {
    if paths.is_empty() {
        return Err("Nessun elemento selezionato".into());
    }

    let mut deleted = Vec::new();
    for raw_path in &paths {
        let target = sanitize_within_root(&state.storage_root, raw_path)?;
        if target == state.storage_root {
            return Err("Impossibile eliminare la cartella principale dello storage".into());
        }
        if !target.exists() {
            continue;
        }
        if target.is_dir() {
            fs::remove_dir_all(&target)
                .map_err(|e| format!("Errore eliminazione cartella {}: {e}", target.display()))?;
        } else {
            fs::remove_file(&target)
                .map_err(|e| format!("Errore eliminazione file {}: {e}", target.display()))?;
        }
        deleted.push(target.to_string_lossy().into_owned());
    }

    state.spawn_background_index();

    Ok(FileOperationResult {
        success: true,
        affected_paths: deleted.clone(),
        message: format!("{} elementi eliminati definitivamente", deleted.len()),
    })
}

#[tauri::command]
pub async fn move_file(
    src: String,
    dest: String,
    state: State<'_, FileHubState>,
) -> Result<FileOperationResult, String> {
    let src_path = sanitize_within_root(&state.storage_root, &src)?;
    let dest_input = sanitize_within_root(&state.storage_root, &dest)?;

    if !src_path.exists() {
        return Err(format!("Sorgente non trovata: {}", src_path.display()));
    }

    let final_dest = if dest_input.is_dir() {
        let file_name = src_path
            .file_name()
            .ok_or_else(|| "Nome file sorgente non valido".to_string())?;
        dest_input.join(file_name)
    } else {
        dest_input
    };

    if final_dest == src_path {
        return Ok(FileOperationResult {
            success: true,
            affected_paths: vec![final_dest.to_string_lossy().into_owned()],
            message: "Il file è già nella cartella di destinazione".into(),
        });
    }

    if let Some(parent) = final_dest.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Impossibile creare cartella destinazione: {e}"))?;
    }

    if let Err(rename_err) = fs::rename(&src_path, &final_dest) {
        // Fallback for cross-mount moves
        if src_path.is_file() {
            fs::copy(&src_path, &final_dest)
                .map_err(|e| format!("Errore spostamento (copia): {e} (rename: {rename_err})"))?;
            fs::remove_file(&src_path)
                .map_err(|e| format!("Errore rimozione sorgente dopo copia: {e}"))?;
        } else {
            return Err(format!("Impossibile spostare la cartella: {rename_err}"));
        }
    }

    state.spawn_background_index();

    Ok(FileOperationResult {
        success: true,
        affected_paths: vec![final_dest.to_string_lossy().into_owned()],
        message: format!("Spostato in {}", final_dest.display()),
    })
}

#[tauri::command]
pub async fn rename_file(
    path: String,
    new_name: String,
    state: State<'_, FileHubState>,
) -> Result<FileOperationResult, String> {
    let clean_name = new_name.trim();
    if clean_name.is_empty() || clean_name.contains('/') || clean_name.contains('\\') {
        return Err("Nome non valido (non può essere vuoto o contenere / o \\)".into());
    }

    let src_path = sanitize_within_root(&state.storage_root, &path)?;
    if !src_path.exists() {
        return Err("Elemento da rinominare non trovato".into());
    }

    let parent = src_path
        .parent()
        .ok_or_else(|| "Impossibile determinare la cartella padre".to_string())?;
    let target_path = parent.join(clean_name);

    if target_path.exists() {
        return Err(format!("Esiste già un elemento chiamato \"{clean_name}\""));
    }

    fs::rename(&src_path, &target_path)
        .map_err(|e| format!("Errore rinomina: {e}"))?;

    state.spawn_background_index();

    Ok(FileOperationResult {
        success: true,
        affected_paths: vec![target_path.to_string_lossy().into_owned()],
        message: format!("Rinominato in \"{clean_name}\""),
    })
}

#[tauri::command]
pub async fn create_folder(
    parent_path: String,
    name: String,
    state: State<'_, FileHubState>,
) -> Result<FileOperationResult, String> {
    let clean_name = name.trim();
    if clean_name.is_empty() || clean_name.contains('/') || clean_name.contains('\\') {
        return Err("Nome cartella non valido".into());
    }

    let parent = sanitize_within_root(&state.storage_root, &parent_path)?;
    let new_dir = parent.join(clean_name);
    fs::create_dir_all(&new_dir)
        .map_err(|e| format!("Impossibile creare la cartella: {e}"))?;

    state.spawn_background_index();

    Ok(FileOperationResult {
        success: true,
        affected_paths: vec![new_dir.to_string_lossy().into_owned()],
        message: format!("Cartella \"{clean_name}\" creata"),
    })
}

#[tauri::command]
pub async fn open_file_native(
    path: String,
    state: State<'_, FileHubState>,
) -> Result<FileOperationResult, String> {
    let safe_path = sanitize_within_root(&state.storage_root, &path)?;
    let path_str = safe_path.to_string_lossy().into_owned();

    #[cfg(target_os = "android")]
    {
        let msg = android_bridge::open_file_via_android_intent(&path_str)?;
        return Ok(FileOperationResult {
            success: true,
            affected_paths: vec![path_str],
            message: msg,
        });
    }

    #[cfg(not(target_os = "android"))]
    {
        let msg = android_bridge::open_file_desktop(&safe_path)?;
        Ok(FileOperationResult {
            success: true,
            affected_paths: vec![path_str],
            message: msg,
        })
    }
}
