import { useMemo, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import {
  ArrowLeft,
  ArrowUp,
  ChevronRight,
  Search,
  LayoutList,
  LayoutGrid,
  Sparkles,
  FolderPlus,
  Trash2,
  FolderInput,
  Pencil,
  ExternalLink,
  ArrowLeftRight,
  Check,
  X,
  HardDrive,
  Package,
  FolderX,
  AlertTriangle,
  CheckSquare,
  Folder,
} from 'lucide-react';
import type {
  DirectoryListing,
  ExplorerViewMode,
  FileCategory,
  FileEntry,
  StorageStats,
} from '../types/fileHub';
import {
  CATEGORY_LABELS,
  formatBytes,
  formatFullDate,
  formatRelativeDate,
  SOURCE_BADGE_STYLES,
} from '../lib/formatters';
import { FileTypeIcon } from './FileTypeIcon';

interface ExplorerViewProps {
  listing: DirectoryListing | null;
  searchResults: FileEntry[] | null;
  searchQuery: string;
  searchCategory: FileCategory;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  viewMode: ExplorerViewMode;
  cleanupMode: boolean;
  stats: StorageStats | null;
  selectedPaths: Set<string>;
  focusedEntry: FileEntry | null;
  canGoBack: boolean;
  onGoBack: () => void;
  onGoUp: () => void;
  onNavigate: (path: string) => void;
  onSearchChange: (q: string) => void;
  onSearchCategoryChange: (cat: FileCategory) => void;
  onViewModeChange: (mode: ExplorerViewMode) => void;
  onToggleCleanupMode: (enabled: boolean) => void;
  onSelectEntry: (entry: FileEntry, mode: 'single' | 'toggle' | 'range') => void;
  onSelectMany: (paths: string[]) => void;
  onClearSelection: () => void;
  onOpenEntry: (entry: FileEntry) => void;
  onConvertEntry: (entry: FileEntry) => void;
  onRenameEntry: (entry: FileEntry) => void;
  onMoveSelected: (entries: FileEntry[]) => void;
  onDeleteSelected: (entries: FileEntry[]) => void;
  onNewFolder: () => void;
  onContextMenu: (entry: FileEntry, x: number, y: number) => void;
}

export function ExplorerView({
  listing,
  searchResults,
  searchQuery,
  searchCategory,
  searchInputRef,
  viewMode,
  cleanupMode,
  stats,
  selectedPaths,
  focusedEntry,
  canGoBack,
  onGoBack,
  onGoUp,
  onNavigate,
  onSearchChange,
  onSearchCategoryChange,
  onViewModeChange,
  onToggleCleanupMode,
  onSelectEntry,
  onSelectMany,
  onClearSelection,
  onOpenEntry,
  onConvertEntry,
  onRenameEntry,
  onMoveSelected,
  onDeleteSelected,
  onNewFolder,
  onContextMenu,
}: ExplorerViewProps) {
  const longPressTimer = useRef<number | null>(null);

  const isSearching = searchQuery.trim().length > 0;
  const displayedEntries = useMemo(() => {
    if (isSearching && searchResults) return searchResults;
    return listing?.entries ?? [];
  }, [isSearching, searchResults, listing]);

  const allKnownEntries = useMemo(() => {
    const map = new Map<string, FileEntry>();
    displayedEntries.forEach((e) => map.set(e.path, e));
    stats?.cleanup.largeFiles.forEach((e) => map.set(e.path, e));
    stats?.cleanup.oldApks.forEach((e) => map.set(e.path, e));
    stats?.cleanup.emptyFolders.forEach((e) => map.set(e.path, e));
    stats?.largestFiles.forEach((e) => map.set(e.path, e));
    return map;
  }, [displayedEntries, stats]);

  const selectedEntries = useMemo(() => {
    const out: FileEntry[] = [];
    selectedPaths.forEach((p) => {
      const found = allKnownEntries.get(p);
      if (found) out.push(found);
    });
    return out;
  }, [selectedPaths, allKnownEntries]);

  const selectedTotalBytes = useMemo(
    () => selectedEntries.reduce((sum, e) => sum + e.size, 0),
    [selectedEntries],
  );

  const rootPath = listing?.rootPath ?? stats?.rootPath ?? '/storage/emulated/0';
  const folderTreeNodes = [
    { label: 'Archivio Interno', path: rootPath },
    { label: 'Download', path: `${rootPath}/Download` },
    { label: 'Documents', path: `${rootPath}/Documents` },
    { label: 'DCIM / Camera', path: `${rootPath}/DCIM/Camera` },
    { label: 'Pictures / Screenshots', path: `${rootPath}/Pictures/Screenshots` },
    { label: 'Movies', path: `${rootPath}/Movies` },
    { label: 'Music', path: `${rootPath}/Music` },
    {
      label: 'Telegram Docs',
      path: `${rootPath}/Android/media/org.telegram.messenger/Telegram/Telegram Documents`,
    },
    {
      label: 'WhatsApp Docs',
      path: `${rootPath}/Android/media/com.whatsapp/WhatsApp/Media/WhatsApp Documents`,
    },
  ];

  const handleTouchStart = (entry: FileEntry, e: ReactPointerEvent) => {
    if (e.pointerType !== 'touch') return;
    const { clientX, clientY } = e;
    longPressTimer.current = window.setTimeout(() => {
      onContextMenu(entry, clientX, clientY);
    }, 480);
  };

  const cancelLongPress = () => {
    if (longPressTimer.current !== null) {
      window.clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  };

  const activeDetails = focusedEntry ?? selectedEntries[0] ?? null;

  return (
    <section className="glass-panel relative flex h-full flex-1 min-w-0 flex-col rounded-3xl overflow-hidden">
      {/* Top Windows-style Explorer Toolbar & Breadcrumbs */}
      <header className="shrink-0 border-b border-white/[0.08] px-5 py-3.5 space-y-3">
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Navigation Arrows */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={!canGoBack}
              onClick={onGoBack}
              title="Indietro"
              className="glass-btn flex h-9 w-9 items-center justify-center rounded-xl text-slate-200 disabled:opacity-35 cursor-pointer disabled:cursor-default"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              disabled={!listing || listing.path === listing.rootPath}
              onClick={onGoUp}
              title="Cartella superiore"
              className="glass-btn flex h-9 w-9 items-center justify-center rounded-xl text-slate-200 disabled:opacity-35 cursor-pointer disabled:cursor-default"
            >
              <ArrowUp className="h-4 w-4" />
            </button>
          </div>

          {/* Interactive Breadcrumb Address Bar */}
          <div className="glass-surface flex flex-1 min-w-[220px] items-center gap-1 overflow-x-auto rounded-2xl px-3 py-1.5 text-xs">
            {(listing?.breadcrumbs ?? [{ name: 'Archivio Interno', path: rootPath }]).map(
              (crumb, idx, arr) => {
                const isLast = idx === arr.length - 1;
                return (
                  <div key={crumb.path} className="flex items-center gap-1 shrink-0">
                    {idx > 0 && <ChevronRight className="h-3.5 w-3.5 text-slate-500" />}
                    <button
                      type="button"
                      onClick={() => {
                        onToggleCleanupMode(false);
                        onNavigate(crumb.path);
                      }}
                      className={`rounded-lg px-2 py-1 transition-colors cursor-pointer ${
                        isLast && !cleanupMode && !isSearching
                          ? 'bg-white/[0.09] text-white font-medium'
                          : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
                      }`}
                    >
                      {crumb.name}
                    </button>
                  </div>
                );
              },
            )}
          </div>

          {/* Always-accessible Fuzzy Search Bar */}
          <div className="relative w-full sm:w-[240px] lg:w-[280px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              ref={searchInputRef}
              id="explorer-search-input"
              type="text"
              value={searchQuery}
              onChange={(e) => {
                if (cleanupMode && e.target.value.trim()) onToggleCleanupMode(false);
                onSearchChange(e.target.value);
              }}
              placeholder="Ricerca fuzzy... (Ctrl+F)"
              className="w-full rounded-2xl bg-white/[0.055] border border-white/[0.11] pl-9 pr-8 py-2 text-xs text-white placeholder:text-slate-400/80 outline-none focus:border-sky-400/50 transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {/* Cleanup Mode Toggle + New Folder + View Mode */}
          <div className="flex items-center gap-1.5">
            <button
              id="btn-toggle-cleanup"
              type="button"
              onClick={() => onToggleCleanupMode(!cleanupMode)}
              className={`inline-flex items-center gap-1.5 rounded-2xl px-3.5 py-2 text-xs font-medium transition-[background-color,border-color,color] cursor-pointer ${
                cleanupMode
                  ? 'bg-amber-400/20 border border-amber-300/40 text-amber-100'
                  : 'glass-btn text-slate-200'
              }`}
            >
              <Sparkles className={`h-3.5 w-3.5 ${cleanupMode ? 'text-amber-300' : 'text-amber-300/80'}`} />
              <span>Pulizia</span>
            </button>

            <button
              id="btn-new-folder"
              type="button"
              onClick={onNewFolder}
              title="Nuova cartella"
              className="glass-btn flex h-9 w-9 items-center justify-center rounded-xl text-slate-200 cursor-pointer"
            >
              <FolderPlus className="h-4 w-4" />
            </button>

            <div className="glass-surface flex items-center rounded-xl p-0.5">
              <button
                type="button"
                title="Vista lista densa"
                onClick={() => onViewModeChange('list')}
                className={`rounded-lg p-1.5 cursor-pointer transition-colors ${
                  viewMode === 'list' ? 'bg-white/[0.12] text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                <LayoutList className="h-4 w-4" />
              </button>
              <button
                type="button"
                title="Vista griglia"
                onClick={() => onViewModeChange('grid')}
                className={`rounded-lg p-1.5 cursor-pointer transition-colors ${
                  viewMode === 'grid' ? 'bg-white/[0.12] text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                <LayoutGrid className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Search Category Filter Bar (only while actively typing a search query) */}
        {isSearching && (
          <div className="flex items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-slate-400 mr-1">Filtra risultati:</span>
              {(['all', 'document', 'image', 'video', 'apk', 'archive'] as FileCategory[]).map(
                (cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => onSearchCategoryChange(cat)}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-medium cursor-pointer transition-colors ${
                      searchCategory === cat
                        ? 'bg-sky-400/20 border border-sky-300/35 text-sky-100'
                        : 'bg-white/[0.04] border border-white/[0.08] text-slate-300 hover:bg-white/[0.08]'
                    }`}
                  >
                    {CATEGORY_LABELS[cat]}
                  </button>
                ),
              )}
            </div>
            <span className="font-mono-tabular text-slate-400">
              {displayedEntries.length} risultati
            </span>
          </div>
        )}
      </header>

      {/* Two-Column Windows Explorer Body (+ optional extra tree on ultra-wide 2xl screens) */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Extra Folder Tree shown only on ultra-wide displays (>=1536px); on tablet landscape the left floating Sidebar serves as the folder tree */}
        <aside className="hidden 2xl:flex w-[188px] shrink-0 flex-col border-r border-white/[0.08] p-3">
          <div className="px-2 pb-2 text-[10.5px] font-semibold uppercase tracking-[0.09em] text-slate-400">
            Albero Cartelle
          </div>
          <div className="glass-scroll flex-1 overflow-y-auto space-y-0.5">
            {folderTreeNodes.map((node) => {
              const active = !cleanupMode && !isSearching && listing?.path === node.path;
              return (
                <button
                  key={node.path}
                  type="button"
                  onClick={() => {
                    onToggleCleanupMode(false);
                    onNavigate(node.path);
                  }}
                  className={`flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs transition-colors cursor-pointer ${
                    active
                      ? 'bg-sky-400/15 text-white font-medium'
                      : 'text-slate-300/85 hover:bg-white/[0.05] hover:text-white'
                  }`}
                >
                  <Folder
                    className={`h-3.5 w-3.5 shrink-0 ${active ? 'text-sky-300' : 'text-slate-500'}`}
                  />
                  <span className="truncate">{node.label}</span>
                </button>
              );
            })}
          </div>
        </aside>

        {/* Main Content Area (File List/Grid OR Cleanup Analyzer) */}
        <div className="glass-scroll flex-1 min-w-0 overflow-y-auto p-4 pb-20">
          {cleanupMode ? (
            <CleanupAnalyzerPane
              stats={stats}
              selectedPaths={selectedPaths}
              onSelectEntry={onSelectEntry}
              onSelectMany={onSelectMany}
              onOpenEntry={onOpenEntry}
              onContextMenu={onContextMenu}
            />
          ) : displayedEntries.length === 0 ? (
            <div className="flex h-full min-h-[260px] flex-col items-center justify-center text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-white/[0.05] border border-white/[0.1] text-slate-400 mb-3">
                <Folder className="h-6 w-6" />
              </div>
              <p className="text-sm font-medium text-slate-200">
                {isSearching ? 'Nessun risultato trovato' : 'Cartella vuota'}
              </p>
              <p className="mt-1 text-xs text-slate-400">
                {isSearching
                  ? 'Prova con termini più brevi o un’estensione (es. pdf, apk, telegram).'
                  : 'Usa il pulsante Nuova cartella o sposta file qui.'}
              </p>
            </div>
          ) : viewMode === 'list' ? (
            <div>
              {/* Dense Windows-style Table Header */}
              <div
                className={`mb-1.5 grid items-center gap-3 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-[0.07em] text-slate-500 ${
                  isSearching
                    ? 'grid-cols-[24px_minmax(200px,1fr)_96px_80px_92px]'
                    : 'grid-cols-[24px_minmax(220px,1fr)_84px_96px]'
                }`}
              >
                <button
                  type="button"
                  title="Seleziona tutto (Ctrl+A)"
                  onClick={() => {
                    if (selectedPaths.size === displayedEntries.length) {
                      onClearSelection();
                    } else {
                      onSelectMany(displayedEntries.map((e) => e.path));
                    }
                  }}
                  className="flex h-4 w-4 items-center justify-center rounded border border-white/20 hover:border-sky-300/60 cursor-pointer"
                >
                  {selectedPaths.size > 0 && selectedPaths.size === displayedEntries.length && (
                    <Check className="h-3 w-3 text-sky-300" />
                  )}
                </button>
                <span>Nome</span>
                {isSearching && <span>Origine</span>}
                <span className="text-right">Peso</span>
                <span className="text-right">Modificato</span>
              </div>

              <div className="space-y-0.5">
                {displayedEntries.map((entry) => {
                  const isSelected = selectedPaths.has(entry.path);
                  const badge =
                    SOURCE_BADGE_STYLES[entry.source] ?? SOURCE_BADGE_STYLES.Archivio;

                  return (
                    <div
                      key={entry.path}
                      onClick={(e) => {
                        const mode = e.ctrlKey || e.metaKey ? 'toggle' : e.shiftKey ? 'range' : 'single';
                        onSelectEntry(entry, mode);
                      }}
                      onDoubleClick={() => onOpenEntry(entry)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        onContextMenu(entry, e.clientX, e.clientY);
                      }}
                      onPointerDown={(e) => handleTouchStart(entry, e)}
                      onPointerUp={cancelLongPress}
                      onPointerLeave={cancelLongPress}
                      onPointerMove={cancelLongPress}
                      className={`glass-row grid items-center gap-3 rounded-2xl px-3 py-2 cursor-pointer ${
                        isSearching
                          ? 'grid-cols-[24px_minmax(200px,1fr)_96px_80px_92px]'
                          : 'grid-cols-[24px_minmax(220px,1fr)_84px_96px]'
                      } ${isSelected ? 'glass-row-selected' : ''}`}
                    >
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectEntry(entry, 'toggle');
                        }}
                        className={`flex h-4 w-4 items-center justify-center rounded border transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-sky-400/30 border-sky-300 text-sky-100'
                            : 'border-white/20 hover:border-white/40'
                        }`}
                      >
                        {isSelected && <Check className="h-3 w-3" />}
                      </button>

                      <div className="flex items-center gap-3 min-w-0">
                        <FileTypeIcon
                          category={entry.category}
                          extension={entry.extension}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <div className="truncate text-[13px] font-medium text-slate-100">
                            {entry.name}
                          </div>
                          {isSearching && (
                            <div className="truncate font-mono-tabular text-[10.5px] text-slate-500">
                              {entry.parentPath.replace(rootPath, 'Archivio')}
                            </div>
                          )}
                        </div>
                      </div>

                      {isSearching && (
                        <div>
                          <span
                            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium ${badge.bg} ${badge.text}`}
                          >
                            <span className={`h-1.5 w-1.5 rounded-full ${badge.dot}`} />
                            {entry.source}
                          </span>
                        </div>
                      )}

                      <div className="text-right font-mono-tabular text-xs text-slate-300 whitespace-nowrap">
                        {entry.isDir
                          ? `${entry.childCount ?? 0} elem.`
                          : formatBytes(entry.size)}
                      </div>

                      <div className="text-right font-mono-tabular text-xs text-slate-400 whitespace-nowrap">
                        {formatRelativeDate(entry.modifiedAt)}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            /* Grid View */
            <div className="grid grid-cols-2 md:grid-cols-3 2xl:grid-cols-4 gap-3">
              {displayedEntries.map((entry) => {
                const isSelected = selectedPaths.has(entry.path);
                return (
                  <div
                    key={entry.path}
                    onClick={(e) => {
                      const mode = e.ctrlKey || e.metaKey ? 'toggle' : e.shiftKey ? 'range' : 'single';
                      onSelectEntry(entry, mode);
                    }}
                    onDoubleClick={() => onOpenEntry(entry)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      onContextMenu(entry, e.clientX, e.clientY);
                    }}
                    onPointerDown={(e) => handleTouchStart(entry, e)}
                    onPointerUp={cancelLongPress}
                    onPointerLeave={cancelLongPress}
                    onPointerMove={cancelLongPress}
                    className={`glass-row relative flex flex-col rounded-2xl p-3.5 cursor-pointer bg-white/[0.03] ${
                      isSelected ? 'glass-row-selected' : 'border-white/[0.08]'
                    }`}
                  >
                    <div className="flex items-start justify-between">
                      <FileTypeIcon
                        category={entry.category}
                        extension={entry.extension}
                        size="md"
                      />
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectEntry(entry, 'toggle');
                        }}
                        className={`flex h-5 w-5 items-center justify-center rounded-md border cursor-pointer ${
                          isSelected
                            ? 'bg-sky-400/30 border-sky-300 text-sky-100'
                            : 'border-white/15 hover:border-white/35'
                        }`}
                      >
                        {isSelected && <Check className="h-3 w-3" />}
                      </button>
                    </div>

                    <div className="mt-3 text-[13px] font-medium text-slate-100 truncate">
                      {entry.name}
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[11px] text-slate-400 font-mono-tabular">
                      <span>{entry.isDir ? `${entry.childCount ?? 0} elem.` : formatBytes(entry.size)}</span>
                      <span>{formatRelativeDate(entry.modifiedAt)}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Quick Preview & Inspector Panel */}
        <aside className="hidden lg:flex w-[280px] xl:w-[296px] shrink-0 flex-col border-l border-white/[0.08] p-4 overflow-y-auto glass-scroll">
          {activeDetails ? (
            <div className="animate-glass-enter flex flex-col h-full">
              <div className="glass-surface flex flex-col items-center rounded-2xl p-5 text-center">
                <FileTypeIcon
                  category={activeDetails.category}
                  extension={activeDetails.extension}
                  size="lg"
                />
                <div
                  title={activeDetails.name}
                  className="mt-3.5 w-full text-[13px] font-semibold leading-snug text-white break-all line-clamp-2"
                >
                  {activeDetails.name}
                </div>
                <div className="mt-1 font-mono-tabular text-xs text-slate-400">
                  {activeDetails.isDir
                    ? `Cartella · ${activeDetails.childCount ?? 0} elementi`
                    : `${activeDetails.extension.toUpperCase() || 'FILE'} · ${formatBytes(activeDetails.size)}`}
                </div>
              </div>

              {/* Metadata Table */}
              <div className="mt-4 space-y-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Origine</span>
                  <span className="font-medium text-slate-200">{activeDetails.source}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Modificato</span>
                  <span className="font-mono-tabular text-slate-200">
                    {formatFullDate(activeDetails.modifiedAt)}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Categoria</span>
                  <span className="text-slate-200">
                    {CATEGORY_LABELS[activeDetails.category] ?? activeDetails.category}
                  </span>
                </div>
                <div className="pt-2 border-t border-white/[0.08]">
                  <div className="text-[11px] text-slate-400 mb-1">Percorso completo</div>
                  <div className="rounded-xl bg-white/[0.04] border border-white/[0.08] p-2.5 font-mono-tabular text-[11px] text-slate-300 break-all leading-relaxed">
                    {activeDetails.path}
                  </div>
                </div>
              </div>

              {/* Quick Inspector Actions */}
              <div className="mt-auto pt-5 space-y-2">
                <button
                  type="button"
                  onClick={() => onOpenEntry(activeDetails)}
                  className="glass-btn-primary flex w-full items-center justify-center gap-2 rounded-2xl py-2.5 text-xs font-semibold text-white cursor-pointer"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>{activeDetails.isDir ? 'Apri cartella' : 'Apri con app Android'}</span>
                </button>

                {!activeDetails.isDir && (
                  <button
                    type="button"
                    onClick={() => onConvertEntry(activeDetails)}
                    className="glass-btn flex w-full items-center justify-center gap-2 rounded-2xl py-2.5 text-xs font-medium text-teal-200 cursor-pointer"
                  >
                    <ArrowLeftRight className="h-3.5 w-3.5" />
                    <span>Converti...</span>
                  </button>
                )}

                <div className="grid grid-cols-3 gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() => onRenameEntry(activeDetails)}
                    className="glass-btn flex flex-col items-center gap-1 rounded-xl py-2 text-[11px] text-slate-300 cursor-pointer"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    Rinomina
                  </button>
                  <button
                    type="button"
                    onClick={() => onMoveSelected([activeDetails])}
                    className="glass-btn flex flex-col items-center gap-1 rounded-xl py-2 text-[11px] text-slate-300 cursor-pointer"
                  >
                    <FolderInput className="h-3.5 w-3.5" />
                    Sposta
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteSelected([activeDetails])}
                    className="glass-btn flex flex-col items-center gap-1 rounded-xl py-2 text-[11px] text-rose-300 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Elimina
                  </button>
                </div>
              </div>
            </div>
          ) : (
            /* Folder Summary & Largest Files when nothing is selected */
            <div className="space-y-4">
              <div>
                <div className="text-xs font-semibold uppercase tracking-[0.08em] text-slate-400">
                  Riepilogo Cartella
                </div>
                <div className="mt-2 glass-surface rounded-2xl p-3.5 space-y-2 text-xs">
                  <div className="flex justify-between">
                    <span className="text-slate-400">Elementi</span>
                    <span className="font-mono-tabular text-white">{listing?.itemCount ?? 0}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Dimensione diretta</span>
                    <span className="font-mono-tabular text-white">
                      {formatBytes(listing?.totalSize ?? 0)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Totale indicizzati</span>
                    <span className="font-mono-tabular text-sky-300">
                      {stats?.indexedFileCount ?? 0} file
                    </span>
                  </div>
                </div>
              </div>

              {stats && stats.largestFiles.length > 0 && (
                <div>
                  <div className="text-xs font-semibold uppercase tracking-[0.08em] text-slate-400 mb-2">
                    File più pesanti
                  </div>
                  <div className="space-y-1.5">
                    {stats.largestFiles.slice(0, 5).map((f) => (
                      <button
                        key={f.path}
                        type="button"
                        onClick={() => onSelectEntry(f, 'single')}
                        className="flex w-full items-center justify-between gap-2 rounded-xl bg-white/[0.035] hover:bg-white/[0.07] border border-white/[0.07] px-2.5 py-2 text-left transition-colors cursor-pointer"
                      >
                        <span className="truncate text-xs text-slate-200">{f.name}</span>
                        <span className="shrink-0 font-mono-tabular text-[11px] text-amber-300">
                          {formatBytes(f.size)}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </aside>
      </div>

      {/* Zero-Layout-Shift Floating Liquid Glass Selection Dock */}
      {selectedEntries.length > 0 && (
        <div
          role="toolbar"
          aria-label="Azioni selezione"
          className="glass-popover animate-glass-enter absolute bottom-4 left-4 right-4 lg:right-[312px] z-30 flex flex-wrap items-center justify-between gap-2 rounded-2xl border-sky-300/30 px-4 py-2.5"
        >
          <div className="flex items-center gap-2.5 text-xs">
            <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-sky-400/25 px-1.5 font-mono-tabular font-semibold text-sky-100">
              {selectedEntries.length}
            </span>
            <span className="font-medium text-white">
              {selectedEntries.length === 1 ? 'elemento selezionato' : 'elementi selezionati'}
            </span>
            <span className="font-mono-tabular text-sky-200/80">
              · {formatBytes(selectedTotalBytes)}
            </span>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {selectedEntries.length === 1 && !selectedEntries[0].isDir && (
              <button
                type="button"
                onClick={() => onConvertEntry(selectedEntries[0])}
                className="glass-btn inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-medium text-teal-200 cursor-pointer"
              >
                <ArrowLeftRight className="h-3.5 w-3.5" />
                Converti...
              </button>
            )}
            {selectedEntries.length === 1 && (
              <button
                type="button"
                onClick={() => onRenameEntry(selectedEntries[0])}
                className="glass-btn inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-medium text-slate-100 cursor-pointer"
              >
                <Pencil className="h-3.5 w-3.5" />
                Rinomina
              </button>
            )}
            <button
              type="button"
              onClick={() => onMoveSelected(selectedEntries)}
              className="glass-btn inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-medium text-slate-100 cursor-pointer"
            >
              <FolderInput className="h-3.5 w-3.5" />
              Sposta
            </button>
            <button
              type="button"
              onClick={() => onDeleteSelected(selectedEntries)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-rose-500/20 border border-rose-400/35 px-2.5 py-1.5 text-xs font-medium text-rose-100 hover:bg-rose-500/30 transition-colors cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Elimina
            </button>
            <button
              type="button"
              onClick={onClearSelection}
              className="rounded-xl px-2 py-1.5 text-xs text-slate-300 hover:bg-white/[0.08] cursor-pointer"
            >
              Esc
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

interface CleanupAnalyzerPaneProps {
  stats: StorageStats | null;
  selectedPaths: Set<string>;
  onSelectEntry: (entry: FileEntry, mode: 'single' | 'toggle' | 'range') => void;
  onSelectMany: (paths: string[]) => void;
  onOpenEntry: (entry: FileEntry) => void;
  onContextMenu: (entry: FileEntry, x: number, y: number) => void;
}

function CleanupAnalyzerPane({
  stats,
  selectedPaths,
  onSelectEntry,
  onSelectMany,
  onOpenEntry,
  onContextMenu,
}: CleanupAnalyzerPaneProps) {
  const cleanup = stats?.cleanup;
  if (!cleanup) return null;

  const sections = [
    {
      id: 'large',
      title: 'File pesanti (> 50 MB)',
      subtitle: 'Video, archivi o pacchetti che occupano più spazio',
      icon: HardDrive,
      accent: 'text-orange-300 bg-orange-400/14 border-orange-300/25',
      items: cleanup.largeFiles,
    },
    {
      id: 'apk',
      title: 'APK già scaricati',
      subtitle: 'Installer Android spesso non più necessari dopo l’installazione',
      icon: Package,
      accent: 'text-emerald-300 bg-emerald-400/14 border-emerald-300/25',
      items: cleanup.oldApks,
    },
    {
      id: 'empty',
      title: 'Cartelle vuote',
      subtitle: 'Directory rimaste vuote dopo spostamenti o disinstallazioni',
      icon: FolderX,
      accent: 'text-amber-300 bg-amber-400/14 border-amber-300/25',
      items: cleanup.emptyFolders,
    },
  ];

  return (
    <div className="animate-glass-enter space-y-5">
      {/* Reclaimable Space Banner */}
      <div className="glass-surface flex flex-wrap items-center justify-between gap-4 rounded-2xl p-4 border-amber-300/20">
        <div className="flex items-center gap-3.5">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-amber-400/15 border border-amber-300/25 text-amber-300">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <div>
            <div className="text-sm font-semibold text-white">Modalità Pulizia Storage</div>
            <div className="text-xs text-slate-300 mt-0.5">
              Spazio potenzialmente recuperabile:{' '}
              <strong className="font-mono-tabular text-amber-200">
                {formatBytes(cleanup.reclaimableBytes)}
              </strong>{' '}
              · {cleanup.largeFiles.length} file pesanti · {cleanup.oldApks.length} APK ·{' '}
              {cleanup.emptyFolders.length} cartelle vuote
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() =>
            onSelectMany([
              ...cleanup.oldApks.map((e) => e.path),
              ...cleanup.emptyFolders.map((e) => e.path),
            ])
          }
          className="glass-btn inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium text-amber-100 cursor-pointer"
        >
          <CheckSquare className="h-3.5 w-3.5 text-amber-300" />
          Seleziona APK e cartelle vuote
        </button>
      </div>

      {/* 3 Cleanup Sections */}
      {sections.map((sec) => {
        const Icon = sec.icon;
        return (
          <div key={sec.id} className="space-y-2">
            <div className="flex items-center justify-between px-1">
              <div className="flex items-center gap-2.5">
                <span className={`flex h-7 w-7 items-center justify-center rounded-xl border ${sec.accent}`}>
                  <Icon className="h-3.5 w-3.5" />
                </span>
                <div>
                  <div className="text-xs font-semibold text-white">{sec.title}</div>
                  <div className="text-[11px] text-slate-400">{sec.subtitle}</div>
                </div>
              </div>

              {sec.items.length > 0 && (
                <button
                  type="button"
                  onClick={() => onSelectMany(sec.items.map((i) => i.path))}
                  className="text-xs text-sky-300 hover:text-sky-200 cursor-pointer"
                >
                  Seleziona tutti ({sec.items.length})
                </button>
              )}
            </div>

            {sec.items.length === 0 ? (
              <div className="rounded-2xl bg-white/[0.025] border border-white/[0.06] px-4 py-3 text-xs text-slate-500">
                Nessun elemento rilevato in questa categoria.
              </div>
            ) : (
              <div className="space-y-1">
                {sec.items.map((entry) => {
                  const selected = selectedPaths.has(entry.path);
                  return (
                    <div
                      key={entry.path}
                      onClick={() => onSelectEntry(entry, 'toggle')}
                      onDoubleClick={() => onOpenEntry(entry)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        onContextMenu(entry, e.clientX, e.clientY);
                      }}
                      className={`glass-row flex items-center justify-between gap-3 rounded-2xl px-3.5 py-2.5 cursor-pointer ${
                        selected ? 'glass-row-selected' : 'bg-white/[0.025]'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                            selected
                              ? 'bg-sky-400/30 border-sky-300 text-sky-100'
                              : 'border-white/20'
                          }`}
                        >
                          {selected && <Check className="h-3 w-3" />}
                        </span>
                        <FileTypeIcon
                          category={entry.category}
                          extension={entry.extension}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <div className="truncate text-[13px] font-medium text-slate-100">
                            {entry.name}
                          </div>
                          <div className="truncate font-mono-tabular text-[11px] text-slate-500">
                            {entry.parentPath.replace('/storage/emulated/0', 'Archivio')}
                          </div>
                        </div>
                      </div>

                      <div className="shrink-0 text-right font-mono-tabular text-xs font-semibold text-amber-200">
                        {entry.isDir ? '0 file' : formatBytes(entry.size)}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
