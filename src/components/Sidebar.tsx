import {
  Inbox,
  FolderOpen,
  ArrowLeftRight,
  Download,
  FileText,
  Send,
  MessageCircle,
  Camera,
  Image,
  HardDrive,
  Sparkles,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import type { ActiveTab, StorageStats } from '../types/fileHub';
import { formatBytes } from '../lib/formatters';

interface SidebarProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  onOpenQuickFolder: (relativeSubpath: string) => void;
  onOpenCleanup: () => void;
  onRefreshIndex: () => void;
  onPreviewPermissionGate?: () => void;
  stats: StorageStats | null;
  inboxCount: number;
  convertQueueCount: number;
  activeFolderPath: string;
  isRefreshing: boolean;
}

export function Sidebar({
  activeTab,
  onSelectTab,
  onOpenQuickFolder,
  onOpenCleanup,
  onRefreshIndex,
  onPreviewPermissionGate,
  stats,
  inboxCount,
  convertQueueCount,
  activeFolderPath,
  isRefreshing,
}: SidebarProps) {
  const rootPath = stats?.rootPath ?? '/storage/emulated/0';
  const usedPct =
    stats && stats.totalBytes > 0
      ? Math.min(100, Math.round((stats.usedBytes / stats.totalBytes) * 100))
      : 32;

  const cleanupCount =
    (stats?.cleanup.largeFiles.length ?? 0) +
    (stats?.cleanup.oldApks.length ?? 0) +
    (stats?.cleanup.emptyFolders.length ?? 0);

  const quickFolders = [
    { label: 'Archivio Interno', rel: '', icon: HardDrive },
    { label: 'Download', rel: 'Download', icon: Download },
    { label: 'Documenti', rel: 'Documents', icon: FileText },
    {
      label: 'Telegram',
      rel: 'Android/media/org.telegram.messenger/Telegram/Telegram Documents',
      icon: Send,
    },
    {
      label: 'WhatsApp',
      rel: 'Android/media/com.whatsapp/WhatsApp/Media/WhatsApp Documents',
      icon: MessageCircle,
    },
    { label: 'Screenshot', rel: 'Pictures/Screenshots', icon: Image },
    { label: 'Fotocamera', rel: 'DCIM/Camera', icon: Camera },
  ];

  const navItems: {
    id: ActiveTab;
    label: string;
    shortcut: string;
    icon: typeof Inbox;
    badge?: string | number;
    badgeTone?: 'sky' | 'amber' | 'teal';
  }[] = [
    {
      id: 'inbox',
      label: 'Smart Inbox',
      shortcut: 'Ctrl+1',
      icon: Inbox,
      badge: inboxCount > 0 ? inboxCount : undefined,
      badgeTone: 'sky',
    },
    {
      id: 'explorer',
      label: 'Esplora & Pulizia',
      shortcut: 'Ctrl+2',
      icon: FolderOpen,
      badge: cleanupCount > 0 ? cleanupCount : undefined,
      badgeTone: 'amber',
    },
    {
      id: 'convert',
      label: 'Converti',
      shortcut: 'Ctrl+3',
      icon: ArrowLeftRight,
      badge: convertQueueCount > 0 ? convertQueueCount : 'Beta',
      badgeTone: 'teal',
    },
  ];

  return (
    <aside
      aria-label="Navigazione principale"
      className="glass-panel flex h-full w-[248px] xl:w-[264px] shrink-0 flex-col rounded-3xl p-4"
    >
      {/* Brand Header */}
      <div className="flex items-center justify-between px-1.5 pb-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-sky-400/30 to-teal-400/20 border border-sky-300/30 shadow-inner">
            <HardDrive className="h-5 w-5 text-sky-200" strokeWidth={1.9} />
          </div>
          <div className="min-w-0">
            <div className="text-[15px] font-semibold tracking-tight text-white leading-tight">
              File Hub
            </div>
            <div className="text-[11px] text-slate-400 truncate mt-0.5">
              {stats?.isMockMode ? 'Tablet Preview · Rust' : 'Xiaomi Pad · Storage'}
            </div>
          </div>
        </div>

        <button
          id="btn-refresh-index"
          type="button"
          onClick={onRefreshIndex}
          title="Aggiorna indice file (Ctrl+R)"
          className="glass-btn flex h-8 w-8 items-center justify-center rounded-xl text-slate-300 hover:text-white cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin text-sky-300' : ''}`} />
        </button>
      </div>

      {/* Primary Navigation */}
      <nav className="space-y-1">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          const badgeClass =
            item.badgeTone === 'amber'
              ? 'bg-amber-400/15 text-amber-200 border-amber-300/20'
              : item.badgeTone === 'teal'
                ? 'bg-teal-400/15 text-teal-200 border-teal-300/20'
                : 'bg-sky-400/15 text-sky-200 border-sky-300/20';

          return (
            <button
              key={item.id}
              id={`nav-tab-${item.id}`}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`group flex w-full items-center justify-between rounded-2xl px-3 py-2.5 text-left transition-[background-color,border-color,transform] duration-150 cursor-pointer ${
                active
                  ? 'bg-sky-400/14 border border-sky-300/28 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.14)]'
                  : 'border border-transparent text-slate-300 hover:bg-white/[0.055] hover:text-white'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <Icon
                  className={`h-[18px] w-[18px] shrink-0 ${
                    active ? 'text-sky-300' : 'text-slate-400 group-hover:text-slate-200'
                  }`}
                  strokeWidth={1.85}
                />
                <span className="text-[13.5px] font-medium truncate">{item.label}</span>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {item.badge !== undefined && (
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[10.5px] font-semibold font-mono-tabular ${badgeClass}`}
                  >
                    {item.badge}
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </nav>

      {/* Quick Access Folders */}
      <div className="mt-5 flex-1 min-h-0 flex flex-col">
        <div className="px-2.5 pb-2 text-[10.5px] font-semibold uppercase tracking-[0.09em] text-slate-400/80">
          Accesso Rapido
        </div>
        <div className="glass-scroll flex-1 overflow-y-auto space-y-0.5 pr-1">
          {quickFolders.map((qf) => {
            const Icon = qf.icon;
            const fullPath = qf.rel ? `${rootPath}/${qf.rel}` : rootPath;
            const isCurrent = activeTab === 'explorer' && activeFolderPath === fullPath;

            return (
              <button
                key={qf.label}
                type="button"
                onClick={() => onOpenQuickFolder(qf.rel)}
                className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-[13px] transition-[background-color,color] duration-150 cursor-pointer ${
                  isCurrent
                    ? 'bg-white/[0.09] text-white font-medium'
                    : 'text-slate-300/85 hover:bg-white/[0.05] hover:text-white'
                }`}
              >
                <Icon
                  className={`h-4 w-4 shrink-0 ${isCurrent ? 'text-sky-300' : 'text-slate-400'}`}
                  strokeWidth={1.8}
                />
                <span className="truncate">{qf.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Storage Meter & Cleanup Shortcut */}
      <div className="mt-4 pt-3 border-t border-white/[0.08] space-y-2.5">
        <div className="glass-surface rounded-2xl p-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-slate-200">Spazio archiviazione</span>
            <span className="font-mono-tabular text-[11px] text-sky-300">{usedPct}%</span>
          </div>

          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
            <div
              className="h-full rounded-full bg-gradient-to-r from-sky-400 to-teal-300 transition-transform duration-300 origin-left"
              style={{ transform: `scaleX(${Math.max(0.04, usedPct / 100)})` }}
            />
          </div>

          <div className="mt-2 flex items-center justify-between text-[11px] text-slate-400 font-mono-tabular">
            <span>{stats ? formatBytes(stats.usedBytes, 0) : '—'} usati</span>
            <span>{stats ? formatBytes(stats.freeBytes, 0) : '—'} liberi</span>
          </div>

          {stats && stats.cleanup.reclaimableBytes > 0 && (
            <button
              id="btn-sidebar-cleanup"
              type="button"
              onClick={onOpenCleanup}
              className="mt-2.5 flex w-full items-center justify-between rounded-xl bg-amber-400/10 border border-amber-300/20 px-2.5 py-1.5 text-[11.5px] font-medium text-amber-200 hover:bg-amber-400/16 transition-colors cursor-pointer"
            >
              <span className="inline-flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-amber-300" />
                Pulizia rapida
              </span>
              <span className="font-mono-tabular">{formatBytes(stats.cleanup.reclaimableBytes)}</span>
            </button>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 px-1 text-[10.5px] text-slate-500">
          <span className="font-mono-tabular whitespace-nowrap">Ctrl+F · F2 · Canc</span>
          {stats?.isMockMode && onPreviewPermissionGate && (
            <button
              type="button"
              onClick={onPreviewPermissionGate}
              title="Anteprima schermata permessi Android"
              className="inline-flex shrink-0 items-center gap-1 text-slate-400 hover:text-sky-300 transition-colors cursor-pointer"
            >
              <ShieldAlert className="h-3 w-3" />
              <span>Permessi</span>
            </button>
          )}
        </div>
      </div>
    </aside>
  );
}
