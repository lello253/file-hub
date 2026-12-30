import { useMemo, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import {
  Search,
  ExternalLink,
  ArrowLeftRight,
  MoreHorizontal,
  FolderSearch,
  Clock,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type { FileCategory, FileEntry } from '../types/fileHub';
import {
  formatBytes,
  formatRelativeDate,
  SOURCE_BADGE_STYLES,
} from '../lib/formatters';
import { FileTypeIcon } from './FileTypeIcon';

const FILTER_PILLS: { id: FileCategory; label: string }[] = [
  { id: 'all', label: 'Tutti' },
  { id: 'document', label: 'PDF/Doc' },
  { id: 'image', label: 'Immagini' },
  { id: 'video', label: 'Video' },
  { id: 'apk', label: 'APK' },
  { id: 'archive', label: 'Archivi' },
];

interface SmartInboxViewProps {
  entries: FileEntry[];
  activeCategory: FileCategory;
  searchQuery: string;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  onCategoryChange: (cat: FileCategory) => void;
  onSearchChange: (q: string) => void;
  onOpenEntry: (entry: FileEntry) => void;
  onConvertEntry: (entry: FileEntry) => void;
  onRevealEntry: (entry: FileEntry) => void;
  onContextMenu: (entry: FileEntry, x: number, y: number) => void;
}

export function SmartInboxView({
  entries,
  activeCategory,
  searchQuery,
  searchInputRef,
  onCategoryChange,
  onSearchChange,
  onOpenEntry,
  onConvertEntry,
  onRevealEntry,
  onContextMenu,
}: SmartInboxViewProps) {
  const longPressTimer = useRef<number | null>(null);

  const grouped = useMemo(() => {
    const now = Date.now();
    const todayCutoff = now - 24 * 3600 * 1000;
    const weekCutoff = now - 7 * 24 * 3600 * 1000;

    const today: FileEntry[] = [];
    const thisWeek: FileEntry[] = [];
    const earlier: FileEntry[] = [];

    for (const item of entries) {
      if (item.modifiedAt >= todayCutoff) today.push(item);
      else if (item.modifiedAt >= weekCutoff) thisWeek.push(item);
      else earlier.push(item);
    }

    return [
      { label: 'Ultime 24 ore', items: today },
      { label: 'Questa settimana', items: thisWeek },
      { label: 'Precedenti', items: earlier },
    ].filter((g) => g.items.length > 0);
  }, [entries]);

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

  return (
    <section className="glass-panel flex h-full flex-1 min-w-0 flex-col rounded-3xl overflow-hidden">
      {/* Header + Search + Filter Pills */}
      <header className="shrink-0 border-b border-white/[0.08] px-6 pt-5 pb-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-[22px] font-semibold tracking-tight text-white">
              Smart Inbox
            </h1>
            <p className="mt-0.5 text-xs text-slate-400">
              Flusso cronologico unificato da Download, Telegram, WhatsApp, Screenshot e Documenti
            </p>
          </div>

          {/* Always-ready Fuzzy Search Input */}
          <div className="relative w-full sm:w-[320px] lg:w-[360px]">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              ref={searchInputRef}
              id="inbox-search-input"
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Cerca file, estensione o sorgente... (Ctrl+F)"
              className="w-full rounded-2xl bg-white/[0.055] border border-white/[0.11] pl-10 pr-9 py-2 text-[13px] text-white placeholder:text-slate-400/80 outline-none focus:border-sky-400/50 focus:bg-white/[0.075] transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-slate-400 hover:bg-white/[0.08] hover:text-white cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Category Filter Pills */}
        <div className="mt-4 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-1.5 flex-wrap" role="tablist" aria-label="Filtri tipo file">
            {FILTER_PILLS.map((pill) => {
              const active = activeCategory === pill.id;
              return (
                <button
                  key={pill.id}
                  id={`inbox-filter-${pill.id}`}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => onCategoryChange(pill.id)}
                  className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition-[background-color,border-color,color,transform] duration-150 cursor-pointer active:scale-[0.97] ${
                    active
                      ? 'bg-sky-400/20 border border-sky-300/35 text-sky-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.2)]'
                      : 'bg-white/[0.045] border border-white/[0.09] text-slate-300 hover:bg-white/[0.085] hover:text-white'
                  }`}
                >
                  {pill.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 text-xs text-slate-400 font-mono-tabular">
            <SlidersHorizontal className="h-3.5 w-3.5 text-slate-500" />
            <span>
              {entries.length} {entries.length === 1 ? 'file recente' : 'file recenti'}
            </span>
          </div>
        </div>
      </header>

      {/* Unified Chronological List */}
      <div className="glass-scroll flex-1 overflow-y-auto px-5 py-4">
        {grouped.length === 0 ? (
          <div className="flex h-full min-h-[260px] flex-col items-center justify-center text-center px-6">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-white/[0.05] border border-white/[0.1] text-slate-400 mb-3">
              <Clock className="h-6 w-6" />
            </div>
            <p className="text-sm font-medium text-slate-200">Nessun file corrisponde al filtro</p>
            <p className="mt-1 text-xs text-slate-400 max-w-sm">
              Prova a cambiare categoria o a cancellare la ricerca per vedere tutti i file recenti.
            </p>
          </div>
        ) : (
          <div className="space-y-6">
            {grouped.map((group) => (
              <div key={group.label}>
                <div className="mb-2 flex items-center justify-between px-2">
                  <span className="text-[11px] font-semibold uppercase tracking-[0.09em] text-slate-400">
                    {group.label}
                  </span>
                  <span className="font-mono-tabular text-[11px] text-slate-500">
                    {group.items.length}
                  </span>
                </div>

                <div className="space-y-1">
                  {group.items.map((entry) => {
                    const badge =
                      SOURCE_BADGE_STYLES[entry.source] ?? SOURCE_BADGE_STYLES.Archivio;

                    return (
                      <div
                        key={entry.path}
                        onDoubleClick={() => onOpenEntry(entry)}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          onContextMenu(entry, e.clientX, e.clientY);
                        }}
                        onPointerDown={(e) => handleTouchStart(entry, e)}
                        onPointerUp={cancelLongPress}
                        onPointerLeave={cancelLongPress}
                        onPointerMove={cancelLongPress}
                        className="glass-row group flex items-center gap-3.5 rounded-2xl px-3.5 py-2.5 cursor-pointer"
                      >
                        <FileTypeIcon
                          category={entry.category}
                          extension={entry.extension}
                          size="md"
                        />

                        {/* Name + Subpath */}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="truncate text-[13.5px] font-medium text-slate-100 group-hover:text-white">
                              {entry.name}
                            </span>
                            {entry.extension && (
                              <span className="hidden sm:inline-block shrink-0 rounded-md bg-white/[0.06] border border-white/[0.08] px-1.5 py-0.5 font-mono-tabular text-[10px] uppercase text-slate-400">
                                {entry.extension}
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 truncate font-mono-tabular text-[11px] text-slate-500">
                            {entry.parentPath.replace('/storage/emulated/0', 'Archivio')}
                          </div>
                        </div>

                        {/* Source Provenance Badge */}
                        <div className="shrink-0">
                          <span
                            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${badge.bg} ${badge.text}`}
                          >
                            <span className={`h-1.5 w-1.5 rounded-full ${badge.dot}`} />
                            {entry.source}
                          </span>
                        </div>

                        {/* Size */}
                        <div className="hidden md:block w-24 shrink-0 text-right font-mono-tabular text-xs text-slate-300">
                          {formatBytes(entry.size)}
                        </div>

                        {/* Relative Date */}
                        <div className="hidden lg:block w-28 shrink-0 text-right font-mono-tabular text-xs text-slate-400">
                          {formatRelativeDate(entry.modifiedAt)}
                        </div>

                        {/* Hover / Quick Actions */}
                        <div className="flex items-center gap-1 shrink-0 opacity-80 group-hover:opacity-100 transition-opacity">
                          <button
                            type="button"
                            title="Apri file"
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenEntry(entry);
                            }}
                            className="glass-btn flex h-8 w-8 items-center justify-center rounded-xl text-slate-300 hover:text-white cursor-pointer"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </button>

                          <button
                            type="button"
                            title="Converti..."
                            onClick={(e) => {
                              e.stopPropagation();
                              onConvertEntry(entry);
                            }}
                            className="glass-btn flex h-8 w-8 items-center justify-center rounded-xl text-teal-300/90 hover:text-teal-200 cursor-pointer"
                          >
                            <ArrowLeftRight className="h-3.5 w-3.5" />
                          </button>

                          <button
                            type="button"
                            title="Mostra nella cartella"
                            onClick={(e) => {
                              e.stopPropagation();
                              onRevealEntry(entry);
                            }}
                            className="hidden xl:flex glass-btn h-8 w-8 items-center justify-center rounded-xl text-slate-300 hover:text-white cursor-pointer"
                          >
                            <FolderSearch className="h-3.5 w-3.5" />
                          </button>

                          <button
                            type="button"
                            title="Altre azioni"
                            onClick={(e) => {
                              e.stopPropagation();
                              const rect = e.currentTarget.getBoundingClientRect();
                              onContextMenu(entry, rect.left - 180, rect.bottom + 6);
                            }}
                            className="glass-btn flex h-8 w-8 items-center justify-center rounded-xl text-slate-400 hover:text-white cursor-pointer"
                          >
                            <MoreHorizontal className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
