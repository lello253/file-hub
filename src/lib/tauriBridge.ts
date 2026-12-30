import { invoke } from '@tauri-apps/api/core';
import type {
  DirectoryListing,
  FileCategory,
  FileEntry,
  FileOperationResult,
  FileSource,
  PermissionStatus,
  StorageStats,
} from '../types/fileHub';

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
    FileHubAndroid?: {
      checkAllFilesAccess: () => boolean;
      requestAllFilesAccess: () => boolean;
      openFileNative: (path: string) => string;
      getApiLevel: () => number;
    };
  }
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

// ============================================================================
// Interactive Browser Fallback Mock (used only when previewing outside Tauri)
// ============================================================================
const MOCK_ROOT = '/storage/emulated/0';
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const now = Date.now();

let mockPermissionGranted = true;

interface MockNode {
  path: string;
  isDir: boolean;
  size: number;
  modifiedAt: number;
}

let mockNodes: MockNode[] = [
  { path: `${MOCK_ROOT}/Download`, isDir: true, size: 0, modifiedAt: now - 0.5 * HOUR },
  { path: `${MOCK_ROOT}/Documents`, isDir: true, size: 0, modifiedAt: now - 2 * HOUR },
  { path: `${MOCK_ROOT}/Documents/Progetti`, isDir: true, size: 0, modifiedAt: now - 3 * HOUR },
  { path: `${MOCK_ROOT}/Documents/Università`, isDir: true, size: 0, modifiedAt: now - 16 * HOUR },
  { path: `${MOCK_ROOT}/Documents/Archivio_2025_Vuoto`, isDir: true, size: 0, modifiedAt: now - 14 * DAY },
  { path: `${MOCK_ROOT}/Download/Temp_Estrazione_Vuota`, isDir: true, size: 0, modifiedAt: now - 9 * DAY },
  { path: `${MOCK_ROOT}/DCIM`, isDir: true, size: 0, modifiedAt: now - 5 * HOUR },
  { path: `${MOCK_ROOT}/DCIM/Camera`, isDir: true, size: 0, modifiedAt: now - 5 * HOUR },
  { path: `${MOCK_ROOT}/Pictures`, isDir: true, size: 0, modifiedAt: now - 1 * HOUR },
  { path: `${MOCK_ROOT}/Pictures/Screenshots`, isDir: true, size: 0, modifiedAt: now - 1 * HOUR },
  { path: `${MOCK_ROOT}/Movies`, isDir: true, size: 0, modifiedAt: now - 2 * DAY },
  { path: `${MOCK_ROOT}/Music`, isDir: true, size: 0, modifiedAt: now - 4 * DAY },
  { path: `${MOCK_ROOT}/Android`, isDir: true, size: 0, modifiedAt: now - 10 * DAY },
  { path: `${MOCK_ROOT}/Android/media`, isDir: true, size: 0, modifiedAt: now - 2 * HOUR },
  { path: `${MOCK_ROOT}/Android/media/org.telegram.messenger`, isDir: true, size: 0, modifiedAt: now - 1.2 * HOUR },
  { path: `${MOCK_ROOT}/Android/media/org.telegram.messenger/Telegram`, isDir: true, size: 0, modifiedAt: now - 1.2 * HOUR },
  { path: `${MOCK_ROOT}/Android/media/org.telegram.messenger/Telegram/Telegram Documents`, isDir: true, size: 0, modifiedAt: now - 1.2 * HOUR },
  { path: `${MOCK_ROOT}/Android/media/com.whatsapp`, isDir: true, size: 0, modifiedAt: now - 4 * HOUR },
  { path: `${MOCK_ROOT}/Android/media/com.whatsapp/WhatsApp`, isDir: true, size: 0, modifiedAt: now - 4 * HOUR },
  { path: `${MOCK_ROOT}/Android/media/com.whatsapp/WhatsApp/Media`, isDir: true, size: 0, modifiedAt: now - 4 * HOUR },
  { path: `${MOCK_ROOT}/Android/media/com.whatsapp/WhatsApp/Media/WhatsApp Documents`, isDir: true, size: 0, modifiedAt: now - 4 * HOUR },

  // Realistic files across sources
  { path: `${MOCK_ROOT}/Download/Xiaomi_Pad_8_Pro_Manuale_IT.pdf`, isDir: false, size: 4_820_000, modifiedAt: now - 12 * 60 * 1000 },
  { path: `${MOCK_ROOT}/Pictures/Screenshots/Screenshot_2026-12-29_HyperOS_Desktop.png`, isDir: false, size: 3_420_000, modifiedAt: now - 38 * 60 * 1000 },
  { path: `${MOCK_ROOT}/Android/media/org.telegram.messenger/Telegram/Telegram Documents/Contratto_Consulenza_2026.pdf`, isDir: false, size: 2_140_000, modifiedAt: now - 1.2 * HOUR },
  { path: `${MOCK_ROOT}/Download/ReVanced_Manager_v1.23.1.apk`, isDir: false, size: 21_450_000, modifiedAt: now - 2.4 * HOUR },
  { path: `${MOCK_ROOT}/Documents/Progetti/Specifiche_FileHub_Tauri2.md`, isDir: false, size: 84_500, modifiedAt: now - 3.1 * HOUR },
  { path: `${MOCK_ROOT}/Android/media/com.whatsapp/WhatsApp/Media/WhatsApp Documents/Fattura_Dicembre_2026.pdf`, isDir: false, size: 890_000, modifiedAt: now - 4.5 * HOUR },
  { path: `${MOCK_ROOT}/DCIM/Camera/IMG_20261229_143210_HDR.jpg`, isDir: false, size: 6_840_000, modifiedAt: now - 5.2 * HOUR },
  { path: `${MOCK_ROOT}/Download/Archivio_Slide_Q4_2026.zip`, isDir: false, size: 34_100_000, modifiedAt: now - 8 * HOUR },
  { path: `${MOCK_ROOT}/Pictures/Screenshots/Screenshot_2026-12-28_FocusKeyboard_Shortcuts.png`, isDir: false, size: 2_760_000, modifiedAt: now - 1.1 * DAY },
  { path: `${MOCK_ROOT}/Documents/Università/Analisi_Sistemi_Appunti.docx`, isDir: false, size: 2_380_000, modifiedAt: now - 1.4 * DAY },
  { path: `${MOCK_ROOT}/Download/GCam_9.2_HyperOS_ARM64.apk`, isDir: false, size: 118_400_000, modifiedAt: now - 2.1 * DAY },
  { path: `${MOCK_ROOT}/Movies/Demo_4K_HDR_XiaomiPad8Pro.mp4`, isDir: false, size: 428_500_000, modifiedAt: now - 2.6 * DAY },
  { path: `${MOCK_ROOT}/Android/media/org.telegram.messenger/Telegram/Telegram Documents/Backup_Config_Linux.tar.gz`, isDir: false, size: 64_200_000, modifiedAt: now - 3.2 * DAY },
  { path: `${MOCK_ROOT}/Music/Focus_Ambient_Session.flac`, isDir: false, size: 41_900_000, modifiedAt: now - 4.5 * DAY },
  { path: `${MOCK_ROOT}/Movies/Registrazione_Schermo_Demo_App.mp4`, isDir: false, size: 162_800_000, modifiedAt: now - 5.8 * DAY },
  { path: `${MOCK_ROOT}/Download/Winlator_8.0_Snapdragon.apk`, isDir: false, size: 84_600_000, modifiedAt: now - 8 * DAY },
  { path: `${MOCK_ROOT}/Documents/Progetti/Budget_Hardware_2027.xlsx`, isDir: false, size: 1_240_000, modifiedAt: now - 11 * DAY },
];

function mockClassifyCategory(ext: string, isDir: boolean): FileCategory {
  if (isDir) return 'folder';
  const e = ext.toLowerCase();
  if (['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'md', 'csv'].includes(e)) return 'document';
  if (['jpg', 'jpeg', 'png', 'webp', 'gif', 'heic', 'svg'].includes(e)) return 'image';
  if (['mp4', 'mkv', 'mov', 'avi', 'webm'].includes(e)) return 'video';
  if (['mp3', 'flac', 'wav', 'm4a', 'ogg'].includes(e)) return 'audio';
  if (['apk', 'apks', 'xapk'].includes(e)) return 'apk';
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(e)) return 'archive';
  return 'other';
}

function mockClassifySource(path: string): FileSource {
  const lower = path.toLowerCase();
  if (lower.includes('telegram')) return 'Telegram';
  if (lower.includes('whatsapp')) return 'WhatsApp';
  if (lower.includes('screenshot')) return 'Screenshot';
  if (lower.includes('/download')) return 'Download';
  if (lower.includes('/documents')) return 'Documenti';
  if (lower.includes('/dcim')) return 'Fotocamera';
  if (lower.includes('/pictures')) return 'Immagini';
  if (lower.includes('/movies')) return 'Video';
  if (lower.includes('/music')) return 'Musica';
  return 'Archivio';
}

function toMockEntry(node: MockNode): FileEntry {
  const parts = node.path.split('/');
  const name = parts[parts.length - 1] || 'Archivio Interno';
  const parentPath = parts.slice(0, -1).join('/') || MOCK_ROOT;
  const dotIdx = !node.isDir ? name.lastIndexOf('.') : -1;
  const extension = dotIdx > 0 ? name.slice(dotIdx + 1).toLowerCase() : '';
  const childCount = node.isDir
    ? mockNodes.filter((n) => n.path !== node.path && n.path.slice(0, n.path.lastIndexOf('/')) === node.path).length
    : undefined;

  return {
    id: node.path,
    name,
    path: node.path,
    parentPath,
    isDir: node.isDir,
    extension,
    size: node.size,
    modifiedAt: node.modifiedAt,
    category: mockClassifyCategory(extension, node.isDir),
    source: mockClassifySource(node.path),
    childCount,
    isHidden: name.startsWith('.'),
  };
}

function mockFuzzyScore(query: string, entry: FileEntry): number | null {
  const q = query.trim().toLowerCase();
  if (!q) return 1;
  const nameLower = entry.name.toLowerCase();
  const hay = `${nameLower} ${entry.source.toLowerCase()} ${entry.extension.toLowerCase()}`;
  let score = 0;
  for (const token of q.split(/\s+/)) {
    const idx = nameLower.indexOf(token);
    if (idx !== -1) {
      score += 140 - Math.min(idx, 60) + (idx === 0 ? 80 : 0);
      continue;
    }
    if (entry.source.toLowerCase().includes(token) || entry.extension === token) {
      score += 85;
      continue;
    }
    let ti = 0;
    let run = 0;
    for (let hi = 0; hi < hay.length && ti < token.length; hi++) {
      if (hay[hi] === token[ti]) {
        run++;
        score += 12 + run * 5;
        ti++;
      } else {
        run = 0;
      }
    }
    if (ti < token.length) return null;
  }
  return score;
}

// ============================================================================
// Unified File Hub API (Tauri 2 Native + Browser Mock Fallback)
// ============================================================================
export const fileHubApi = {
  async checkStoragePermission(): Promise<PermissionStatus> {
    if (isTauriRuntime()) {
      const status = await invoke<PermissionStatus>('check_storage_permission');
      // Double-check with direct WebView Kotlin bridge on Android if available
      if (status.platform === 'android' && window.FileHubAndroid) {
        status.granted = window.FileHubAndroid.checkAllFilesAccess();
        status.apiLevel = window.FileHubAndroid.getApiLevel();
      }
      return status;
    }

    return {
      granted: mockPermissionGranted,
      platform: 'browser-mock',
      storageRoot: MOCK_ROOT,
      apiLevel: 35,
      message: 'Anteprima Browser — Storage Xiaomi Pad 8 Pro simulato',
    };
  },

  async requestStoragePermission(): Promise<PermissionStatus> {
    if (isTauriRuntime()) {
      if (window.FileHubAndroid) {
        window.FileHubAndroid.requestAllFilesAccess();
        return this.checkStoragePermission();
      }
      return invoke<PermissionStatus>('request_storage_permission');
    }
    mockPermissionGranted = true;
    return this.checkStoragePermission();
  },

  async setMockPermission(granted: boolean): Promise<PermissionStatus> {
    if (isTauriRuntime()) {
      return invoke<PermissionStatus>('set_mock_permission', { granted });
    }
    mockPermissionGranted = granted;
    return this.checkStoragePermission();
  },

  async refreshIndex(): Promise<StorageStats> {
    if (isTauriRuntime()) {
      return invoke<StorageStats>('refresh_index');
    }
    return this.getStorageStats();
  },

  async listDirectory(path: string): Promise<DirectoryListing> {
    if (isTauriRuntime()) {
      return invoke<DirectoryListing>('list_directory', { path });
    }

    const cleanPath = !path || path === '/' ? MOCK_ROOT : path.replace(/\/+$/, '');
    const entries = mockNodes
      .filter((n) => {
        const parent = n.path.slice(0, n.path.lastIndexOf('/'));
        return parent === cleanPath;
      })
      .map(toMockEntry)
      .sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name));

    const breadcrumbs = [{ name: 'Archivio Interno', path: MOCK_ROOT }];
    if (cleanPath.startsWith(MOCK_ROOT) && cleanPath.length > MOCK_ROOT.length) {
      const relParts = cleanPath.slice(MOCK_ROOT.length + 1).split('/');
      let acc = MOCK_ROOT;
      for (const seg of relParts) {
        acc = `${acc}/${seg}`;
        breadcrumbs.push({ name: seg, path: acc });
      }
    }

    return {
      path: cleanPath,
      rootPath: MOCK_ROOT,
      breadcrumbs,
      entries,
      totalSize: entries.reduce((sum, e) => sum + e.size, 0),
      itemCount: entries.length,
    };
  },

  async getSmartInbox(limit = 80, category: FileCategory = 'all'): Promise<FileEntry[]> {
    if (isTauriRuntime()) {
      return invoke<FileEntry[]>('get_smart_inbox', { limit, category });
    }

    return mockNodes
      .filter((n) => !n.isDir)
      .map(toMockEntry)
      .filter((e) => category === 'all' || e.category === category)
      .sort((a, b) => b.modifiedAt - a.modifiedAt)
      .slice(0, limit);
  },

  async searchFiles(query: string, filterType: FileCategory = 'all'): Promise<FileEntry[]> {
    if (isTauriRuntime()) {
      return invoke<FileEntry[]>('search_files', { query, filterType });
    }

    const results: FileEntry[] = [];
    for (const node of mockNodes) {
      const entry = toMockEntry(node);
      if (filterType !== 'all' && entry.category !== filterType) continue;
      const score = mockFuzzyScore(query, entry);
      if (score !== null) {
        results.push({ ...entry, matchScore: score });
      }
    }
    return results.sort((a, b) => (b.matchScore ?? 0) - (a.matchScore ?? 0) || b.modifiedAt - a.modifiedAt);
  },

  async getStorageStats(): Promise<StorageStats> {
    if (isTauriRuntime()) {
      return invoke<StorageStats>('get_storage_stats');
    }

    const files = mockNodes.filter((n) => !n.isDir).map(toMockEntry);
    const folders = mockNodes.filter((n) => n.isDir).map(toMockEntry);
    const sortedBySize = [...files].sort((a, b) => b.size - a.size);
    const largeFiles = sortedBySize.filter((f) => f.size >= 50 * 1024 * 1024);
    const oldApks = sortedBySize.filter((f) => f.category === 'apk');
    const primaryDirs = new Set([
      `${MOCK_ROOT}/Download`,
      `${MOCK_ROOT}/Documents`,
      `${MOCK_ROOT}/DCIM`,
      `${MOCK_ROOT}/Pictures`,
      `${MOCK_ROOT}/Movies`,
      `${MOCK_ROOT}/Music`,
      `${MOCK_ROOT}/Android`,
      `${MOCK_ROOT}/Android/media`,
    ]);
    const emptyFolders = folders.filter((f) => (f.childCount ?? 0) === 0 && !primaryDirs.has(f.path));

    const reclaimMap = new Map<string, number>();
    largeFiles.forEach((f) => reclaimMap.set(f.path, f.size));
    oldApks.forEach((f) => reclaimMap.set(f.path, f.size));
    const reclaimableBytes = Array.from(reclaimMap.values()).reduce((a, b) => a + b, 0);

    const catMap = new Map<FileCategory, { bytes: number; count: number }>();
    for (const f of files) {
      const prev = catMap.get(f.category) ?? { bytes: 0, count: 0 };
      catMap.set(f.category, { bytes: prev.bytes + f.size, count: prev.count + 1 });
    }

    const totalBytes = 512 * 1024 * 1024 * 1024;
    const usedBytes = 164 * 1024 * 1024 * 1024;

    return {
      rootPath: MOCK_ROOT,
      totalBytes,
      usedBytes,
      freeBytes: totalBytes - usedBytes,
      indexedFileCount: files.length,
      indexedFolderCount: folders.length,
      lastIndexedAt: Date.now(),
      isIndexing: false,
      largestFiles: sortedBySize.slice(0, 15),
      cleanup: {
        largeFiles,
        oldApks,
        emptyFolders,
        reclaimableBytes,
      },
      categoryBreakdown: (
        [
          { category: 'video' as FileCategory, label: 'Video', ...(catMap.get('video') ?? { bytes: 0, count: 0 }) },
          { category: 'apk' as FileCategory, label: 'Pacchetti APK', ...(catMap.get('apk') ?? { bytes: 0, count: 0 }) },
          { category: 'archive' as FileCategory, label: 'Archivi', ...(catMap.get('archive') ?? { bytes: 0, count: 0 }) },
          { category: 'audio' as FileCategory, label: 'Audio', ...(catMap.get('audio') ?? { bytes: 0, count: 0 }) },
          { category: 'image' as FileCategory, label: 'Immagini', ...(catMap.get('image') ?? { bytes: 0, count: 0 }) },
          { category: 'document' as FileCategory, label: 'PDF & Documenti', ...(catMap.get('document') ?? { bytes: 0, count: 0 }) },
        ]
      ).filter((c) => c.count > 0),
      isMockMode: true,
    };
  },

  async deleteFiles(paths: string[]): Promise<FileOperationResult> {
    if (isTauriRuntime()) {
      return invoke<FileOperationResult>('delete_files', { paths });
    }

    mockNodes = mockNodes.filter(
      (n) => !paths.some((p) => n.path === p || n.path.startsWith(`${p}/`)),
    );
    return {
      success: true,
      affectedPaths: paths,
      message: `${paths.length} ${paths.length === 1 ? 'elemento eliminato' : 'elementi eliminati'}`,
    };
  },

  async moveFile(src: string, dest: string): Promise<FileOperationResult> {
    if (isTauriRuntime()) {
      return invoke<FileOperationResult>('move_file', { src, dest });
    }

    const name = src.slice(src.lastIndexOf('/') + 1);
    const cleanDest = dest.replace(/\/+$/, '');
    const newPath = `${cleanDest}/${name}`;
    mockNodes = mockNodes.map((n) => {
      if (n.path === src) return { ...n, path: newPath, modifiedAt: Date.now() };
      if (n.path.startsWith(`${src}/`)) {
        return { ...n, path: `${newPath}${n.path.slice(src.length)}` };
      }
      return n;
    });

    return {
      success: true,
      affectedPaths: [newPath],
      message: `Spostato in ${cleanDest.replace(MOCK_ROOT, 'Archivio Interno')}`,
    };
  },

  async renameFile(path: string, newName: string): Promise<FileOperationResult> {
    if (isTauriRuntime()) {
      return invoke<FileOperationResult>('rename_file', { path, newName });
    }

    const parent = path.slice(0, path.lastIndexOf('/'));
    const newPath = `${parent}/${newName.trim()}`;
    mockNodes = mockNodes.map((n) => {
      if (n.path === path) return { ...n, path: newPath, modifiedAt: Date.now() };
      if (n.path.startsWith(`${path}/`)) {
        return { ...n, path: `${newPath}${n.path.slice(path.length)}` };
      }
      return n;
    });

    return {
      success: true,
      affectedPaths: [newPath],
      message: `Rinominato in "${newName.trim()}"`,
    };
  },

  async createFolder(parentPath: string, name: string): Promise<FileOperationResult> {
    if (isTauriRuntime()) {
      return invoke<FileOperationResult>('create_folder', { parentPath, name });
    }

    const newPath = `${parentPath.replace(/\/+$/, '')}/${name.trim()}`;
    mockNodes.push({ path: newPath, isDir: true, size: 0, modifiedAt: Date.now() });
    return {
      success: true,
      affectedPaths: [newPath],
      message: `Cartella "${name.trim()}" creata`,
    };
  },

  async openFileNative(path: string): Promise<FileOperationResult> {
    if (isTauriRuntime()) {
      try {
        return await invoke<FileOperationResult>('open_file_native', { path });
      } catch (err) {
        if (window.FileHubAndroid) {
          const res = window.FileHubAndroid.openFileNative(path);
          if (res === 'OK') {
            return { success: true, affectedPaths: [path], message: 'Aperto con Intent Android' };
          }
          throw new Error(res.replace(/^ERR:/, ''));
        }
        throw err;
      }
    }

    const name = path.slice(path.lastIndexOf('/') + 1);
    return {
      success: true,
      affectedPaths: [path],
      message: `Intent Android simulato: apertura di "${name}"`,
    };
  },
};
