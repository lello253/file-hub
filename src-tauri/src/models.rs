use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileEntry {
    pub id: String,
    pub name: String,
    pub path: String,
    pub parent_path: String,
    pub is_dir: bool,
    pub extension: String,
    pub size: u64,
    pub modified_at: u64,
    pub category: String,
    pub source: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub child_count: Option<usize>,
    pub is_hidden: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub match_score: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Breadcrumb {
    pub name: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectoryListing {
    pub path: String,
    pub root_path: String,
    pub breadcrumbs: Vec<Breadcrumb>,
    pub entries: Vec<FileEntry>,
    pub total_size: u64,
    pub item_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupAnalysis {
    pub large_files: Vec<FileEntry>,
    pub old_apks: Vec<FileEntry>,
    pub empty_folders: Vec<FileEntry>,
    pub reclaimable_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryStat {
    pub category: String,
    pub label: String,
    pub bytes: u64,
    pub count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageStats {
    pub root_path: String,
    pub total_bytes: u64,
    pub used_bytes: u64,
    pub free_bytes: u64,
    pub indexed_file_count: usize,
    pub indexed_folder_count: usize,
    pub last_indexed_at: u64,
    pub is_indexing: bool,
    pub largest_files: Vec<FileEntry>,
    pub cleanup: CleanupAnalysis,
    pub category_breakdown: Vec<CategoryStat>,
    pub is_mock_mode: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PermissionStatus {
    pub granted: bool,
    pub platform: String,
    pub storage_root: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub api_level: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileOperationResult {
    pub success: bool,
    pub affected_paths: Vec<String>,
    pub message: String,
}
