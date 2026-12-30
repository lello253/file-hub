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

export type ConvertQuality = 'lossless' | 'balanced' | 'compact';
export type ConvertOutputMode = 'converted_folder' | 'same_as_source';
export type ConvertEngine = 'local' | 'remote';
export type ConvertJobStatus = 'queued' | 'running' | 'done' | 'error' | 'cancelled';

export interface ConverterSettings {
  outputMode: ConvertOutputMode;
  customOutputDir: string;
  remoteServerUrl: string;
  remoteApiKey: string;
}

export interface ConvertOption {
  id: string;
  label: string;
  targetExt: string;
  engine: ConvertEngine;
  category: string;
  description: string;
  supportsQuality: boolean;
  supportsResize: boolean;
  supportsPageRange: boolean;
  supportsRotateAngle: boolean;
  supportsArchiveLevel: boolean;
  requiresMulti: boolean;
}

export interface ConvertCapabilities {
  category: string;
  primaryExt: string;
  options: ConvertOption[];
  defaultOutputDir: string;
  remoteConfigured: boolean;
}

export interface ConvertJobRequest {
  jobId: string;
  files: string[];
  action: string;
  targetFormat: string;
  quality: ConvertQuality;
  outputMode?: ConvertOutputMode;
  resizeMode?: 'none' | 'max_edge' | 'width' | 'height' | 'percent';
  resizeValue?: number;
  stripExif?: boolean;
  pageRange?: string;
  rotateAngle?: 90 | 180 | 270;
  archiveLevel?: 'store' | 'fast' | 'normal' | 'max';
  archiveName?: string;
  sheetName?: string;
}

export interface LinkJobRequest {
  jobId: string;
  url: string;
  preset: 'auto' | 'mp4' | 'mp4_compat' | 'mp3' | 'wav' | 'flac' | 'thumbnail' | 'subtitles' | 'direct';
  quality: ConvertQuality;
  resolution?: number;
  startTime?: string;
  endTime?: string;
  postConvertFormat?: string;
  outputMode?: ConvertOutputMode;
}

export interface ConvertProgressEvent {
  jobId: string;
  percent: number;
  detail: string;
  status: 'running' | 'done' | 'error' | 'cancelled';
}

export interface ConvertJobResult {
  jobId: string;
  outputs: string[];
  primaryOutput: string;
  note: string;
  engine: 'local' | 'remote' | 'direct-download';
  outputBytes: number;
}

export interface ServerHealthResult {
  online: boolean;
  url: string;
  message: string;
  capabilities: string[];
}

export interface ConvertQueueItem {
  id: string;
  mode: 'file' | 'link';
  title: string;
  sourceFiles?: FileEntry[];
  url?: string;
  action: string;
  targetFormat: string;
  quality: ConvertQuality;
  engine: 'local' | 'remote' | 'direct-download';
  status: ConvertJobStatus;
  percent: number;
  detail: string;
  primaryOutput?: string;
  outputs?: string[];
  outputBytes?: number;
  createdAt: number;
}
