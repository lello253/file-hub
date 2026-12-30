export type FileCategory =
  | 'all'
  | 'document'
  | 'image'
  | 'video'
  | 'audio'
  | 'apk'
  | 'archive'
  | 'folder'
  | 'other';

export type FileSource =
  | 'Download'
  | 'Telegram'
  | 'WhatsApp'
  | 'Screenshot'
  | 'Documenti'
  | 'Fotocamera'
  | 'Immagini'
  | 'Video'
  | 'Musica'
  | 'Archivio';

export interface FileEntry {
  id: string;
  name: string;
  path: string;
  parentPath: string;
  isDir: boolean;
  extension: string;
  size: number;
  modifiedAt: number; // Unix timestamp in milliseconds
  category: FileCategory;
  source: FileSource;
  childCount?: number;
  isHidden?: boolean;
  matchScore?: number;
}

export interface DirectoryListing {
  path: string;
  rootPath: string;
  breadcrumbs: { name: string; path: string }[];
  entries: FileEntry[];
  totalSize: number;
  itemCount: number;
}

export interface CleanupAnalysis {
  largeFiles: FileEntry[]; // > 50MB
  oldApks: FileEntry[]; // .apk files
  emptyFolders: FileEntry[]; // empty directories
  reclaimableBytes: number;
}

export interface StorageStats {
  rootPath: string;
  totalBytes: number;
  usedBytes: number;
  freeBytes: number;
  indexedFileCount: number;
  indexedFolderCount: number;
  lastIndexedAt: number;
  isIndexing: boolean;
  largestFiles: FileEntry[];
  cleanup: CleanupAnalysis;
  categoryBreakdown: {
    category: FileCategory;
    label: string;
    bytes: number;
    count: number;
  }[];
  isMockMode: boolean;
}

export interface PermissionStatus {
  granted: boolean;
  platform: 'android' | 'desktop' | 'browser-mock';
  storageRoot: string;
  apiLevel?: number;
  message?: string;
}

export interface FileOperationResult {
  success: boolean;
  affectedPaths: string[];
  message: string;
}

export type ActiveTab = 'inbox' | 'explorer' | 'convert';
export type ExplorerViewMode = 'list' | 'grid';
export type SortField = 'name' | 'modifiedAt' | 'size' | 'category';
export type SortDirection = 'asc' | 'desc';

export interface ConvertJobDraft {
  id: string;
  mode: 'file' | 'link';
  file?: FileEntry;
  url?: string;
  targetFormat: string;
  quality: 'lossless' | 'balanced' | 'compact';
  status: 'ready' | 'queued';
}
