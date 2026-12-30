import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ActiveTab,
  ConverterSettings,
  ConvertJobRequest,
  ConvertOption,
  ConvertQueueItem,
  DirectoryListing,
  ExplorerViewMode,
  FileCategory,
  FileEntry,
  LinkJobRequest,
  PermissionStatus,
  ServerHealthResult,
  StorageStats,
} from './types/fileHub';
import { fileHubApi } from './lib/tauriBridge';
import { renderSvgToPngBytes } from './lib/svgRasterizer';
import { PermissionGate } from './components/PermissionGate';
import { Sidebar } from './components/Sidebar';
import { SmartInboxView } from './components/SmartInboxView';
import { ExplorerView } from './components/ExplorerView';
import { ConvertView } from './components/ConvertView';
import { ContextMenu, type ContextMenuState } from './components/ContextMenu';
import {
  DeleteModal,
  MoveModal,
  NewFolderModal,
  RenameModal,
} from './components/ActionModals';

interface ToastState {
  id: number;
  message: string;
  tone: 'info' | 'error';
}

export default function App() {
  const [permission, setPermission] = useState<PermissionStatus | null>(null);
  const [checkingPerm, setCheckingPerm] = useState(true);

  const [activeTab, setActiveTab] = useState<ActiveTab>('inbox');
  const [stats, setStats] = useState<StorageStats | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Smart Inbox state
  const [inboxEntries, setInboxEntries] = useState<FileEntry[]>([]);
  const [inboxCategory, setInboxCategory] = useState<FileCategory>('all');
  const [inboxSearch, setInboxSearch] = useState('');

  // Explorer state
  const [listing, setListing] = useState<DirectoryListing | null>(null);
  const [history, setHistory] = useState<string[]>([]);
  const [explorerSearch, setExplorerSearch] = useState('');
  const [explorerSearchCategory, setExplorerSearchCategory] = useState<FileCategory>('all');
  const [explorerSearchResults, setExplorerSearchResults] = useState<FileEntry[] | null>(null);
  const [viewMode, setViewMode] = useState<ExplorerViewMode>('list');
  const [cleanupMode, setCleanupMode] = useState(false);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [focusedEntry, setFocusedEntry] = useState<FileEntry | null>(null);
  const lastSelectedIndexRef = useRef<number | null>(null);

  // MORPH Convert module state
  const [stagedConvertFiles, setStagedConvertFiles] = useState<FileEntry[]>([]);
  const [convertQueue, setConvertQueue] = useState<ConvertQueueItem[]>([]);
  const [converterSettings, setConverterSettings] = useState<ConverterSettings>({
    outputMode: 'converted_folder',
    customOutputDir: '',
    remoteServerUrl: '',
    remoteApiKey: '',
  });
  const [serverHealth, setServerHealth] = useState<ServerHealthResult | null>(null);

  // Overlays: Context Menu, Modals, Toast
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [renameTarget, setRenameTarget] = useState<FileEntry | null>(null);
  const [moveTargets, setMoveTargets] = useState<FileEntry[]>([]);
  const [deleteTargets, setDeleteTargets] = useState<FileEntry[]>([]);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);

  const inboxSearchRef = useRef<HTMLInputElement>(null);
  const explorerSearchRef = useRef<HTMLInputElement>(null);

  const showToast = useCallback((message: string, tone: 'info' | 'error' = 'info') => {
    const id = Date.now();
    setToast({ id, message, tone });
    window.setTimeout(() => {
      setToast((prev) => (prev?.id === id ? null : prev));
    }, 3200);
  }, []);

  const loadDirectory = useCallback(
    async (targetPath: string, pushHistory = true) => {
      try {
        const next = await fileHubApi.listDirectory(targetPath);
        setListing((prev) => {
          if (pushHistory && prev && prev.path !== next.path) {
            setHistory((h) => [...h.slice(-24), prev.path]);
          }
          return next;
        });
        setSelectedPaths(new Set());
        setFocusedEntry(null);
      } catch (err) {
        showToast(String(err), 'error');
      }
    },
    [showToast],
  );

  const loadCoreData = useCallback(
    async (rootOverride?: string) => {
      setIsRefreshing(true);
      try {
        const [nextStats, nextInbox] = await Promise.all([
          fileHubApi.getStorageStats(),
          fileHubApi.getSmartInbox(120, inboxCategory),
        ]);
        setStats(nextStats);
        setInboxEntries(nextInbox);
        const startPath = rootOverride ?? listing?.path ?? nextStats.rootPath;
        await loadDirectory(startPath, false);
      } catch (err) {
        showToast(`Errore caricamento: ${String(err)}`, 'error');
      } finally {
        setIsRefreshing(false);
      }
    },
    [inboxCategory, listing?.path, loadDirectory, showToast],
  );

  const verifyPermission = useCallback(async () => {
    setCheckingPerm(true);
    try {
      const status = await fileHubApi.checkStoragePermission();
      setPermission(status);
      if (status.granted) {
        await loadCoreData(status.storageRoot);
      }
    } catch (err) {
      showToast(`Errore verifica permessi: ${String(err)}`, 'error');
    } finally {
      setCheckingPerm(false);
    }
  }, [loadCoreData, showToast]);

  // Initial startup check + Android MainActivity onResume listener
  useEffect(() => {
    verifyPermission();
    const onNativeResume = () => {
      verifyPermission();
    };
    window.addEventListener('filehub:permission-refresh', onNativeResume);
    return () => window.removeEventListener('filehub:permission-refresh', onNativeResume);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-fetch Smart Inbox when category or search changes
  useEffect(() => {
    if (!permission?.granted) return;
    let cancelled = false;

    const run = async () => {
      try {
        if (inboxSearch.trim()) {
          const res = await fileHubApi.searchFiles(inboxSearch, inboxCategory);
          if (!cancelled) setInboxEntries(res.filter((e) => !e.isDir));
        } else {
          const res = await fileHubApi.getSmartInbox(120, inboxCategory);
          if (!cancelled) setInboxEntries(res);
        }
      } catch {
        // Ignore transient search errors
      }
    };

    const timer = window.setTimeout(run, 90);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [inboxCategory, inboxSearch, permission?.granted]);

  // Re-fetch Explorer fuzzy search results
  useEffect(() => {
    if (!permission?.granted) return;
    if (!explorerSearch.trim()) {
      setExplorerSearchResults(null);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const res = await fileHubApi.searchFiles(explorerSearch, explorerSearchCategory);
        if (!cancelled) setExplorerSearchResults(res);
      } catch {
        // Ignore
      }
    }, 85);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [explorerSearch, explorerSearchCategory, permission?.granted]);

  // Refresh everything after mutating operations
  const handleManualRefresh = useCallback(async () => {
    setIsRefreshing(true);
    try {
      const nextStats = await fileHubApi.refreshIndex();
      setStats(nextStats);
      const nextInbox = inboxSearch.trim()
        ? (await fileHubApi.searchFiles(inboxSearch, inboxCategory)).filter((e) => !e.isDir)
        : await fileHubApi.getSmartInbox(120, inboxCategory);
      setInboxEntries(nextInbox);
      if (listing) {
        await loadDirectory(listing.path, false);
      }
      showToast('Indice aggiornato');
    } catch (err) {
      showToast(String(err), 'error');
    } finally {
      setIsRefreshing(false);
    }
  }, [inboxCategory, inboxSearch, listing, loadDirectory, showToast]);

  // Actions
  const handleOpenEntry = useCallback(
    async (entry: FileEntry) => {
      if (entry.isDir) {
        setActiveTab('explorer');
        setCleanupMode(false);
        setExplorerSearch('');
        await loadDirectory(entry.path, true);
        return;
      }
      try {
        const res = await fileHubApi.openFileNative(entry.path);
        showToast(res.message);
      } catch (err) {
        showToast(`Impossibile aprire: ${String(err)}`, 'error');
      }
    },
    [loadDirectory, showToast],
  );

  // Load MORPH converter settings and subscribe to live backend progress events
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    fileHubApi
      .getConverterSettings()
      .then((s) => {
        setConverterSettings(s);
        if (s.remoteServerUrl.trim()) {
          fileHubApi
            .testRemoteServer(s.remoteServerUrl, s.remoteApiKey)
            .then(setServerHealth)
            .catch(() => {});
        }
      })
      .catch(() => {});

    fileHubApi
      .onConvertProgress((ev) => {
        setConvertQueue((prev) =>
          prev.map((item) => {
            if (item.id !== ev.jobId) return item;
            // Don't regress a job that already resolved via promise
            if (item.status === 'done' && ev.status === 'running') return item;
            return {
              ...item,
              percent: Math.max(item.percent, ev.percent),
              detail: ev.detail || item.detail,
              status: ev.status,
            };
          }),
        );
      })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});

    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const handleConvertEntry = useCallback(
    (entry: FileEntry) => {
      // If multiple files are selected in Explorer and the user right-clicked one of them, stage the whole batch!
      if (activeTab === 'explorer' && selectedPaths.size > 1 && selectedPaths.has(entry.path)) {
        const pool = [
          ...(listing?.entries ?? []),
          ...(explorerSearchResults ?? []),
          ...(stats?.cleanup.largeFiles ?? []),
          ...(stats?.cleanup.oldApks ?? []),
        ];
        const byPath = new Map<string, FileEntry>();
        pool.forEach((p) => byPath.set(p.path, p));
        const batch = Array.from(selectedPaths)
          .map((p) => byPath.get(p))
          .filter((x): x is FileEntry => Boolean(x));
        if (batch.length > 0) {
          setStagedConvertFiles(batch);
          setActiveTab('convert');
          showToast(`${batch.length} elementi pronti in Converti`);
          return;
        }
      }

      setStagedConvertFiles([entry]);
      setActiveTab('convert');
      showToast(`"${entry.name}" pronto in Converti`);
    },
    [
      activeTab,
      explorerSearchResults,
      listing?.entries,
      selectedPaths,
      showToast,
      stats?.cleanup.largeFiles,
      stats?.cleanup.oldApks,
    ],
  );

  const handleToggleStagedFile = useCallback((entry: FileEntry) => {
    setStagedConvertFiles((prev) =>
      prev.some((f) => f.path === entry.path)
        ? prev.filter((f) => f.path !== entry.path)
        : [...prev, entry],
    );
  }, []);

  const refreshInboxAfterConvert = useCallback(async () => {
    window.setTimeout(async () => {
      try {
        const [nextStats, nextInbox] = await Promise.all([
          fileHubApi.getStorageStats(),
          inboxSearch.trim()
            ? fileHubApi.searchFiles(inboxSearch, inboxCategory).then((r) => r.filter((e) => !e.isDir))
            : fileHubApi.getSmartInbox(120, inboxCategory),
        ]);
        setStats(nextStats);
        setInboxEntries(nextInbox);
      } catch {
        // Ignore background refresh errors
      }
    }, 350);
  }, [inboxCategory, inboxSearch]);

  const handleStartFileConvert = useCallback(
    async (
      req: Omit<ConvertJobRequest, 'jobId'>,
      option: ConvertOption,
      sourceFiles: FileEntry[],
      svgResolutionPx?: number,
    ) => {
      const jobId = `job-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const title =
        sourceFiles.length === 1
          ? sourceFiles[0].name
          : `${sourceFiles[0].name} (+${sourceFiles.length - 1})`;

      const newItem: ConvertQueueItem = {
        id: jobId,
        mode: 'file',
        title,
        sourceFiles,
        action: req.action,
        targetFormat: option.label,
        quality: req.quality,
        engine: option.engine,
        status: 'running',
        percent: 5,
        detail: option.engine === 'remote' ? 'Invio al server Debian...' : 'Elaborazione locale...',
        createdAt: Date.now(),
      };
      setConvertQueue((prev) => [newItem, ...prev]);

      try {
        let res;
        if (req.action === 'svg_png') {
          const px = svgResolutionPx ?? 1024;
          const allOutputs: string[] = [];
          let totalBytes = 0;
          for (let i = 0; i < sourceFiles.length; i++) {
            const sf = sourceFiles[i];
            setConvertQueue((prev) =>
              prev.map((it) =>
                it.id === jobId
                  ? {
                      ...it,
                      percent: Math.round(((i + 0.3) / sourceFiles.length) * 90),
                      detail: `Rendering SVG ${sf.name} (${px}px)...`,
                    }
                  : it,
              ),
            );
            const svgText = await fileHubApi.readTextForConvert(sf.path);
            const pngBytes = await renderSvgToPngBytes(svgText, px);
            const saved = await fileHubApi.saveSvgPng(
              jobId,
              sf.path,
              pngBytes,
              `_${px}px`,
              req.outputMode,
            );
            allOutputs.push(...saved.outputs);
            totalBytes += saved.outputBytes;
          }
          res = {
            jobId,
            outputs: allOutputs,
            primaryOutput: allOutputs[0] ?? '',
            note: `SVG esportato in PNG ${px}px (${allOutputs.length})`,
            engine: 'local' as const,
            outputBytes: totalBytes,
          };
        } else {
          res = await fileHubApi.startConvertJob({ ...req, jobId });
        }

        setConvertQueue((prev) =>
          prev.map((it) =>
            it.id === jobId
              ? {
                  ...it,
                  status: 'done',
                  percent: 100,
                  detail: res.note,
                  primaryOutput: res.primaryOutput,
                  outputs: res.outputs,
                  outputBytes: res.outputBytes,
                  engine: res.engine,
                }
              : it,
          ),
        );
        showToast(`${title} → ${option.label} completato`);
        refreshInboxAfterConvert();
      } catch (err) {
        const msg = String(err);
        const wasCancelled = msg.toLowerCase().includes('annullat');
        setConvertQueue((prev) =>
          prev.map((it) =>
            it.id === jobId
              ? {
                  ...it,
                  status: wasCancelled ? 'cancelled' : 'error',
                  detail: msg,
                }
              : it,
          ),
        );
        if (!wasCancelled) {
          showToast(msg, 'error');
        }
      }
    },
    [refreshInboxAfterConvert, showToast],
  );

  const handleStartLinkConvert = useCallback(
    async (req: Omit<LinkJobRequest, 'jobId'>) => {
      const jobId = `link-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const shortUrl = req.url.replace(/^https?:\/\//i, '');
      const title = shortUrl.length > 46 ? `${shortUrl.slice(0, 46)}…` : shortUrl;
      const isDirect = req.preset === 'direct' || !converterSettings.remoteServerUrl.trim();

      const newItem: ConvertQueueItem = {
        id: jobId,
        mode: 'link',
        title,
        url: req.url,
        action: req.preset,
        targetFormat: req.preset === 'direct' ? 'FILE' : req.preset.toUpperCase(),
        quality: req.quality,
        engine: isDirect ? 'direct-download' : 'remote',
        status: 'running',
        percent: 5,
        detail: isDirect ? 'Download diretto...' : 'Connessione al server Debian...',
        createdAt: Date.now(),
      };
      setConvertQueue((prev) => [newItem, ...prev]);

      try {
        const res = await fileHubApi.startLinkJob({ ...req, jobId });
        setConvertQueue((prev) =>
          prev.map((it) =>
            it.id === jobId
              ? {
                  ...it,
                  status: 'done',
                  percent: 100,
                  detail: res.note,
                  primaryOutput: res.primaryOutput,
                  outputs: res.outputs,
                  outputBytes: res.outputBytes,
                  engine: res.engine,
                }
              : it,
          ),
        );
        showToast(res.note);
        refreshInboxAfterConvert();
      } catch (err) {
        const msg = String(err);
        const wasCancelled = msg.toLowerCase().includes('annullat');
        setConvertQueue((prev) =>
          prev.map((it) =>
            it.id === jobId
              ? {
                  ...it,
                  status: wasCancelled ? 'cancelled' : 'error',
                  detail: msg,
                }
              : it,
          ),
        );
        if (!wasCancelled) {
          showToast(msg, 'error');
        }
      }
    },
    [converterSettings.remoteServerUrl, refreshInboxAfterConvert, showToast],
  );

  const handleCancelConvertJob = useCallback(async (jobId: string) => {
    setConvertQueue((prev) =>
      prev.map((it) =>
        it.id === jobId ? { ...it, status: 'cancelled', detail: 'Annullamento in corso...' } : it,
      ),
    );
    await fileHubApi.cancelConvertJob(jobId).catch(() => {});
  }, []);

  const handleOpenConvertedPath = useCallback(
    async (outputPath: string) => {
      try {
        // If output is an extracted directory, open it directly in Explorer
        if (!outputPath.split('/').pop()?.includes('.')) {
          setActiveTab('explorer');
          setCleanupMode(false);
          setExplorerSearch('');
          await loadDirectory(outputPath, true);
          return;
        }
        const res = await fileHubApi.openFileNative(outputPath);
        showToast(res.message);
      } catch (err) {
        showToast(`Impossibile aprire: ${String(err)}`, 'error');
      }
    },
    [loadDirectory, showToast],
  );

  const handleRevealOutputPath = useCallback(
    async (outputPath: string) => {
      const normalized = outputPath.replace(/\\/g, '/');
      const lastSlash = normalized.lastIndexOf('/');
      const parentDir = lastSlash > 0 ? normalized.slice(0, lastSlash) : stats?.rootPath ?? '/storage/emulated/0';
      setActiveTab('explorer');
      setCleanupMode(false);
      setExplorerSearch('');
      await loadDirectory(parentDir, true);
      setSelectedPaths(new Set([outputPath]));
    },
    [loadDirectory, stats?.rootPath],
  );

  const handleSaveConverterSettings = useCallback(
    async (next: ConverterSettings) => {
      try {
        const saved = await fileHubApi.saveConverterSettings(next);
        setConverterSettings(saved);
        showToast('Impostazioni Converti salvate');
        if (saved.remoteServerUrl.trim()) {
          const health = await fileHubApi.testRemoteServer(saved.remoteServerUrl, saved.remoteApiKey);
          setServerHealth(health);
        } else {
          setServerHealth(null);
        }
      } catch (err) {
        showToast(String(err), 'error');
      }
    },
    [showToast],
  );

  const handleTestRemoteServer = useCallback(
    async (url: string, apiKey?: string): Promise<ServerHealthResult> => {
      const res = await fileHubApi.testRemoteServer(url, apiKey);
      setServerHealth(res);
      showToast(res.message, res.online ? 'info' : 'error');
      return res;
    },
    [showToast],
  );

  const handleRevealInExplorer = useCallback(
    async (entry: FileEntry) => {
      setActiveTab('explorer');
      setCleanupMode(false);
      setExplorerSearch('');
      await loadDirectory(entry.parentPath, true);
      setSelectedPaths(new Set([entry.path]));
      setFocusedEntry(entry);
    },
    [loadDirectory],
  );

  const handleOpenQuickFolder = useCallback(
    async (relativeSubpath: string) => {
      const root = stats?.rootPath ?? permission?.storageRoot ?? '/storage/emulated/0';
      const target = relativeSubpath ? `${root}/${relativeSubpath}` : root;
      setActiveTab('explorer');
      setCleanupMode(false);
      setExplorerSearch('');
      await loadDirectory(target, true);
    },
    [loadDirectory, permission?.storageRoot, stats?.rootPath],
  );

  const handleRenameSubmit = useCallback(
    async (entry: FileEntry, newName: string) => {
      try {
        const res = await fileHubApi.renameFile(entry.path, newName);
        setRenameTarget(null);
        showToast(res.message);
        await loadCoreData();
      } catch (err) {
        showToast(String(err), 'error');
      }
    },
    [loadCoreData, showToast],
  );

  const handleMoveSubmit = useCallback(
    async (entries: FileEntry[], destDir: string) => {
      try {
        for (const item of entries) {
          await fileHubApi.moveFile(item.path, destDir);
        }
        setMoveTargets([]);
        setSelectedPaths(new Set());
        showToast(`${entries.length} ${entries.length === 1 ? 'elemento spostato' : 'elementi spostati'}`);
        await loadCoreData();
      } catch (err) {
        showToast(String(err), 'error');
      }
    },
    [loadCoreData, showToast],
  );

  const handleDeleteConfirm = useCallback(
    async (entries: FileEntry[]) => {
      try {
        const res = await fileHubApi.deleteFiles(entries.map((e) => e.path));
        setDeleteTargets([]);
        setSelectedPaths(new Set());
        setFocusedEntry(null);
        showToast(res.message);
        await loadCoreData();
      } catch (err) {
        showToast(String(err), 'error');
      }
    },
    [loadCoreData, showToast],
  );

  const handleCreateFolder = useCallback(
    async (name: string) => {
      const parent = listing?.path ?? stats?.rootPath ?? '/storage/emulated/0';
      try {
        const res = await fileHubApi.createFolder(parent, name);
        setNewFolderOpen(false);
        showToast(res.message);
        await loadCoreData(parent);
      } catch (err) {
        showToast(String(err), 'error');
      }
    },
    [listing?.path, loadCoreData, showToast, stats?.rootPath],
  );

  const handleSelectEntry = useCallback(
    (entry: FileEntry, mode: 'single' | 'toggle' | 'range') => {
      const currentList =
        explorerSearch.trim() && explorerSearchResults
          ? explorerSearchResults
          : listing?.entries ?? [];
      const clickedIndex = currentList.findIndex((item) => item.path === entry.path);

      setFocusedEntry(entry);

      if (mode === 'single') {
        setSelectedPaths(new Set([entry.path]));
        lastSelectedIndexRef.current = clickedIndex;
        return;
      }

      if (mode === 'toggle') {
        setSelectedPaths((prev) => {
          const next = new Set(prev);
          if (next.has(entry.path)) next.delete(entry.path);
          else next.add(entry.path);
          return next;
        });
        lastSelectedIndexRef.current = clickedIndex;
        return;
      }

      if (mode === 'range' && lastSelectedIndexRef.current !== null && clickedIndex !== -1) {
        const start = Math.min(lastSelectedIndexRef.current, clickedIndex);
        const end = Math.max(lastSelectedIndexRef.current, clickedIndex);
        const slicePaths = currentList.slice(start, end + 1).map((e) => e.path);
        setSelectedPaths((prev) => new Set([...prev, ...slicePaths]));
      }
    },
    [explorerSearch, explorerSearchResults, listing?.entries],
  );

  // Global Physical Keyboard Shortcuts (Xiaomi Focus Keyboard)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inTextInput =
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA');

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        if (activeTab === 'inbox') {
          inboxSearchRef.current?.focus();
          inboxSearchRef.current?.select();
        } else {
          setActiveTab('explorer');
          window.setTimeout(() => {
            explorerSearchRef.current?.focus();
            explorerSearchRef.current?.select();
          }, 30);
        }
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key === '1') {
        e.preventDefault();
        setActiveTab('inbox');
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === '2') {
        e.preventDefault();
        setActiveTab('explorer');
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === '3') {
        e.preventDefault();
        setActiveTab('convert');
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'r') {
        e.preventDefault();
        handleManualRefresh();
        return;
      }

      if (inTextInput) return;

      if (e.key === 'Escape') {
        setSelectedPaths(new Set());
        setContextMenu(null);
        return;
      }

      if (activeTab === 'explorer') {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
          e.preventDefault();
          const list = explorerSearchResults ?? listing?.entries ?? [];
          setSelectedPaths(new Set(list.map((item) => item.path)));
          return;
        }
        if (e.key === 'F2' && focusedEntry) {
          e.preventDefault();
          setRenameTarget(focusedEntry);
          return;
        }
        if (e.key === 'Delete' && selectedPaths.size > 0) {
          e.preventDefault();
          const pool = [
            ...(listing?.entries ?? []),
            ...(explorerSearchResults ?? []),
            ...(stats?.cleanup.largeFiles ?? []),
            ...(stats?.cleanup.oldApks ?? []),
            ...(stats?.cleanup.emptyFolders ?? []),
          ];
          const unique = new Map<string, FileEntry>();
          pool.forEach((p) => unique.set(p.path, p));
          const toDel = Array.from(selectedPaths)
            .map((p) => unique.get(p))
            .filter((x): x is FileEntry => Boolean(x));
          if (toDel.length > 0) setDeleteTargets(toDel);
          return;
        }
        if (e.key === 'Enter' && focusedEntry) {
          e.preventDefault();
          handleOpenEntry(focusedEntry);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeTab,
    explorerSearchResults,
    focusedEntry,
    handleManualRefresh,
    handleOpenEntry,
    listing?.entries,
    selectedPaths,
    stats?.cleanup.emptyFolders,
    stats?.cleanup.largeFiles,
    stats?.cleanup.oldApks,
  ]);

  const handleRequestAccess = async () => {
    try {
      const next = await fileHubApi.requestStoragePermission();
      setPermission(next);
      if (next.granted) {
        await loadCoreData(next.storageRoot);
      }
    } catch (err) {
      showToast(String(err), 'error');
    }
  };

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-[#070a10] text-slate-100">
      {/* Subtle GPU-Composited Ambient Gradient Blobs */}
      <div
        aria-hidden="true"
        className="ambient-blob -top-36 -left-24 h-[520px] w-[520px]"
        style={{
          background:
            'radial-gradient(circle, rgba(56, 189, 248, 0.16) 0%, rgba(14, 165, 233, 0.04) 48%, transparent 72%)',
        }}
      />
      <div
        aria-hidden="true"
        className="ambient-blob -bottom-44 -right-24 h-[560px] w-[560px]"
        style={{
          background:
            'radial-gradient(circle, rgba(37, 99, 235, 0.15) 0%, rgba(30, 64, 175, 0.04) 50%, transparent 72%)',
        }}
      />
      <div
        aria-hidden="true"
        className="ambient-blob top-1/4 right-1/4 h-[380px] w-[380px]"
        style={{
          background:
            'radial-gradient(circle, rgba(20, 184, 166, 0.10) 0%, rgba(20, 184, 166, 0.02) 52%, transparent 72%)',
        }}
      />

      {/* Main Content or Android All Files Access Gate */}
      {permission && !permission.granted ? (
        <PermissionGate
          status={permission}
          checking={checkingPerm}
          onRequestAccess={handleRequestAccess}
          onRecheck={verifyPermission}
        />
      ) : (
        <main className="relative z-10 flex h-full w-full gap-4 p-3.5 md:p-4">
          <Sidebar
            activeTab={activeTab}
            onSelectTab={(tab) => setActiveTab(tab)}
            onOpenQuickFolder={handleOpenQuickFolder}
            onOpenCleanup={() => {
              setActiveTab('explorer');
              setCleanupMode(true);
            }}
            onRefreshIndex={handleManualRefresh}
            onPreviewPermissionGate={async () => {
              const status = await fileHubApi.setMockPermission(false);
              setPermission(status);
            }}
            stats={stats}
            inboxCount={inboxEntries.length}
            convertQueueCount={convertQueue.length}
            activeFolderPath={listing?.path ?? ''}
            isRefreshing={isRefreshing}
          />

          <div className="flex flex-1 min-w-0 h-full">
            {activeTab === 'inbox' && (
              <SmartInboxView
                entries={inboxEntries}
                activeCategory={inboxCategory}
                searchQuery={inboxSearch}
                searchInputRef={inboxSearchRef}
                onCategoryChange={setInboxCategory}
                onSearchChange={setInboxSearch}
                onOpenEntry={handleOpenEntry}
                onConvertEntry={handleConvertEntry}
                onRevealEntry={handleRevealInExplorer}
                onContextMenu={(entry, x, y) =>
                  setContextMenu({ entry, x, y, showRevealInExplorer: true })
                }
              />
            )}

            {activeTab === 'explorer' && (
              <ExplorerView
                listing={listing}
                searchResults={explorerSearchResults}
                searchQuery={explorerSearch}
                searchCategory={explorerSearchCategory}
                searchInputRef={explorerSearchRef}
                viewMode={viewMode}
                cleanupMode={cleanupMode}
                stats={stats}
                selectedPaths={selectedPaths}
                focusedEntry={focusedEntry}
                canGoBack={history.length > 0}
                onGoBack={() => {
                  if (history.length === 0) return;
                  const prev = history[history.length - 1];
                  setHistory((h) => h.slice(0, -1));
                  setCleanupMode(false);
                  loadDirectory(prev, false);
                }}
                onGoUp={() => {
                  if (!listing || listing.path === listing.rootPath) return;
                  const parent = listing.path.slice(0, listing.path.lastIndexOf('/')) || listing.rootPath;
                  setCleanupMode(false);
                  loadDirectory(parent, true);
                }}
                onNavigate={(path) => loadDirectory(path, true)}
                onSearchChange={setExplorerSearch}
                onSearchCategoryChange={setExplorerSearchCategory}
                onViewModeChange={setViewMode}
                onToggleCleanupMode={(enabled) => {
                  setCleanupMode(enabled);
                  setSelectedPaths(new Set());
                }}
                onSelectEntry={handleSelectEntry}
                onSelectMany={(paths) => setSelectedPaths(new Set(paths))}
                onClearSelection={() => setSelectedPaths(new Set())}
                onOpenEntry={handleOpenEntry}
                onConvertEntry={handleConvertEntry}
                onRenameEntry={(entry) => setRenameTarget(entry)}
                onMoveSelected={(entries) => setMoveTargets(entries)}
                onDeleteSelected={(entries) => setDeleteTargets(entries)}
                onNewFolder={() => setNewFolderOpen(true)}
                onContextMenu={(entry, x, y) =>
                  setContextMenu({ entry, x, y, showRevealInExplorer: false })
                }
              />
            )}

            {activeTab === 'convert' && (
              <ConvertView
                stagedFiles={stagedConvertFiles}
                recentFiles={inboxEntries}
                queue={convertQueue}
                settings={converterSettings}
                serverHealth={serverHealth}
                onSetStagedFiles={setStagedConvertFiles}
                onToggleStagedFile={handleToggleStagedFile}
                onStartFileConvert={handleStartFileConvert}
                onStartLinkConvert={handleStartLinkConvert}
                onCancelJob={handleCancelConvertJob}
                onRemoveJob={(id) =>
                  setConvertQueue((prev) => prev.filter((item) => item.id !== id))
                }
                onClearCompleted={() =>
                  setConvertQueue((prev) =>
                    prev.filter((item) => item.status === 'running' || item.status === 'queued'),
                  )
                }
                onOpenOutput={handleOpenConvertedPath}
                onRevealOutput={handleRevealOutputPath}
                onSaveSettings={handleSaveConverterSettings}
                onTestServer={handleTestRemoteServer}
              />
            )}
          </div>
        </main>
      )}

      {/* Floating Context Menu */}
      <ContextMenu
        menu={contextMenu}
        onClose={() => setContextMenu(null)}
        onOpen={handleOpenEntry}
        onConvert={handleConvertEntry}
        onRename={(entry) => setRenameTarget(entry)}
        onMove={(entry) => setMoveTargets([entry])}
        onRevealInExplorer={handleRevealInExplorer}
        onCopyPath={(entry) => {
          navigator.clipboard?.writeText(entry.path).catch(() => {});
          showToast('Percorso copiato negli appunti');
        }}
        onDelete={(entry) => setDeleteTargets([entry])}
      />

      {/* Action Modals */}
      <RenameModal
        entry={renameTarget}
        onClose={() => setRenameTarget(null)}
        onSubmit={handleRenameSubmit}
      />
      <NewFolderModal
        open={newFolderOpen}
        parentPath={listing?.path ?? stats?.rootPath ?? '/storage/emulated/0'}
        onClose={() => setNewFolderOpen(false)}
        onSubmit={handleCreateFolder}
      />
      <MoveModal
        entries={moveTargets}
        rootPath={stats?.rootPath ?? '/storage/emulated/0'}
        onClose={() => setMoveTargets([])}
        onSubmit={handleMoveSubmit}
      />
      <DeleteModal
        entries={deleteTargets}
        onClose={() => setDeleteTargets([])}
        onConfirm={handleDeleteConfirm}
      />

      {/* Subtle Floating Liquid Glass Toast */}
      {toast && (
        <div
          role="status"
          className={`glass-popover animate-glass-enter fixed bottom-5 right-5 z-50 rounded-2xl px-4 py-2.5 text-xs font-medium ${
            toast.tone === 'error'
              ? 'border-rose-400/35 text-rose-200'
              : 'border-sky-300/25 text-slate-100'
          }`}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
}
