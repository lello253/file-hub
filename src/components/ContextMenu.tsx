import { useEffect, useRef } from 'react';
import {
  ExternalLink,
  ArrowLeftRight,
  Pencil,
  FolderInput,
  FolderSearch,
  Copy,
  Trash2,
} from 'lucide-react';
import type { FileEntry } from '../types/fileHub';

export interface ContextMenuState {
  x: number;
  y: number;
  entry: FileEntry;
  showRevealInExplorer?: boolean;
}

interface ContextMenuProps {
  menu: ContextMenuState | null;
  onClose: () => void;
  onOpen: (entry: FileEntry) => void;
  onConvert: (entry: FileEntry) => void;
  onRename: (entry: FileEntry) => void;
  onMove: (entry: FileEntry) => void;
  onRevealInExplorer?: (entry: FileEntry) => void;
  onCopyPath: (entry: FileEntry) => void;
  onDelete: (entry: FileEntry) => void;
}

export function ContextMenu({
  menu,
  onClose,
  onOpen,
  onConvert,
  onRename,
  onMove,
  onRevealInExplorer,
  onCopyPath,
  onDelete,
}: ContextMenuProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [menu, onClose]);

  if (!menu) return null;

  const menuWidth = 236;
  const menuHeight = 290;
  const left = Math.min(menu.x, window.innerWidth - menuWidth - 16);
  const top = Math.min(menu.y, window.innerHeight - menuHeight - 16);

  const actions = [
    {
      label: menu.entry.isDir ? 'Apri cartella' : 'Apri con app Android',
      shortcut: 'Invio',
      icon: ExternalLink,
      onClick: () => onOpen(menu.entry),
      accent: 'text-slate-100',
    },
    ...(!menu.entry.isDir
      ? [
          {
            label: 'Converti...',
            shortcut: 'Hub',
            icon: ArrowLeftRight,
            onClick: () => onConvert(menu.entry),
            accent: 'text-teal-200',
          },
        ]
      : []),
    ...(menu.showRevealInExplorer && onRevealInExplorer
      ? [
          {
            label: 'Mostra in Esplora',
            shortcut: '',
            icon: FolderSearch,
            onClick: () => onRevealInExplorer(menu.entry),
            accent: 'text-slate-200',
          },
        ]
      : []),
    {
      label: 'Rinomina',
      shortcut: 'F2',
      icon: Pencil,
      onClick: () => onRename(menu.entry),
      accent: 'text-slate-200',
    },
    {
      label: 'Sposta in...',
      shortcut: '',
      icon: FolderInput,
      onClick: () => onMove(menu.entry),
      accent: 'text-slate-200',
    },
    {
      label: 'Copia percorso',
      shortcut: '',
      icon: Copy,
      onClick: () => onCopyPath(menu.entry),
      accent: 'text-slate-200',
    },
  ];

  return (
    <div
      ref={ref}
      role="menu"
      style={{
        left: Math.max(12, left),
        top: Math.max(12, top),
      }}
      className="glass-popover animate-glass-enter fixed z-50 w-[236px] rounded-2xl p-1.5"
    >
      <div className="px-2.5 py-1.5 border-b border-white/[0.08] mb-1">
        <div className="text-xs font-medium text-white truncate">{menu.entry.name}</div>
        <div className="text-[10.5px] text-slate-400 truncate mt-0.5">{menu.entry.source}</div>
      </div>

      {actions.map((action) => {
        const Icon = action.icon;
        return (
          <button
            key={action.label}
            type="button"
            role="menuitem"
            onClick={() => {
              action.onClick();
              onClose();
            }}
            className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-[13px] hover:bg-white/[0.09] transition-colors cursor-pointer ${action.accent}`}
          >
            <span className="inline-flex items-center gap-2.5">
              <Icon className="h-4 w-4 opacity-85" strokeWidth={1.85} />
              <span>{action.label}</span>
            </span>
            {action.shortcut && (
              <span className="font-mono-tabular text-[10.5px] text-slate-500">
                {action.shortcut}
              </span>
            )}
          </button>
        );
      })}

      <div className="my-1 border-t border-white/[0.08]" />

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onDelete(menu.entry);
          onClose();
        }}
        className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-[13px] text-rose-300 hover:bg-rose-500/15 transition-colors cursor-pointer"
      >
        <span className="inline-flex items-center gap-2.5">
          <Trash2 className="h-4 w-4" strokeWidth={1.85} />
          <span>Elimina</span>
        </span>
        <span className="font-mono-tabular text-[10.5px] text-rose-300/70">Canc</span>
      </button>
    </div>
  );
}
