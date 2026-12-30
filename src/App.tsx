import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ActiveTab,
  ConvertJobDraft,
  DirectoryListing,
  ExplorerViewMode,
  FileCategory,
  FileEntry,
  PermissionStatus,
  StorageStats,
} from './types/fileHub';
import { fileHubApi } from './lib/tauriBridge';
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

  // Convert module state
  const [stagedConvertFile, setStagedConvertFile] = useState<FileEntry | null>(null);
  const [convertQueue, setConvertQueue] = useState<ConvertJobDraft[]>([]);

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

  const handleConvertEntry = useCallback(
    (entry: FileEntry) => {
      setStagedConvertFile(entry);
      setActiveTab('convert');
      showToast(`"${entry.name}" pronto in Converti`);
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
                stagedFile={stagedConvertFile}
                recentFiles={inboxEntries}
                queue={convertQueue}
                onPickFile={(entry) => setStagedConvertFile(entry)}
                onAddJob={(draft) => {
                  setConvertQueue((prev) => [
                    { ...draft, id: `${Date.now()}-${Math.random()}`, status: 'queued' },
                    ...prev,
                  ]);
                  showToast(`Aggiunto alla coda di conversione (${draft.targetFormat})`);
                }}
                onRemoveJob={(id) =>
                  setConvertQueue((prev) => prev.filter((item) => item.id !== id))
                }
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
