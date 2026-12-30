import { useEffect, useState } from 'react';
import { Folder, FolderPlus, Pencil, Trash2, FolderInput, X } from 'lucide-react';
import type { FileEntry } from '../types/fileHub';
import { formatBytes } from '../lib/formatters';

interface RenameModalProps {
  entry: FileEntry | null;
  onClose: () => void;
  onSubmit: (entry: FileEntry, newName: string) => void;
}

export function RenameModal({ entry, onClose, onSubmit }: RenameModalProps) {
  const [name, setName] = useState('');

  useEffect(() => {
    if (entry) setName(entry.name);
  }, [entry]);

  if (!entry) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-sm p-4">
      <div className="glass-popover animate-glass-enter w-full max-w-md rounded-3xl p-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-400/15 border border-sky-300/25 text-sky-300">
              <Pencil className="h-4 w-4" />
            </div>
            <h2 className="text-base font-semibold text-white">Rinomina elemento</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-1.5 text-slate-400 hover:bg-white/[0.08] hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form
          className="mt-5"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim() && name.trim() !== entry.name) {
              onSubmit(entry, name.trim());
            }
          }}
        >
          <label className="block text-xs font-medium text-slate-400 mb-2">Nuovo nome</label>
          <input
            autoFocus
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full rounded-2xl bg-white/[0.06] border border-white/[0.14] px-3.5 py-2.5 text-sm text-white outline-none focus:border-sky-400/60"
          />

          <div className="mt-5 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="glass-btn rounded-xl px-4 py-2 text-xs font-medium text-slate-200 cursor-pointer"
            >
              Annulla
            </button>
            <button
              type="submit"
              className="glass-btn-primary rounded-xl px-4 py-2 text-xs font-semibold text-white cursor-pointer"
            >
              Salva nome
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface NewFolderModalProps {
  open: boolean;
  parentPath: string;
  onClose: () => void;
  onSubmit: (name: string) => void;
}

export function NewFolderModal({ open, parentPath, onClose, onSubmit }: NewFolderModalProps) {
  const [name, setName] = useState('');

  useEffect(() => {
    if (open) setName('');
  }, [open]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-sm p-4">
      <div className="glass-popover animate-glass-enter w-full max-w-md rounded-3xl p-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-400/15 border border-teal-300/25 text-teal-300">
              <FolderPlus className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-white">Nuova cartella</h2>
              <p className="text-[11px] text-slate-400 font-mono-tabular truncate max-w-[260px]">
                {parentPath}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-1.5 text-slate-400 hover:bg-white/[0.08] hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form
          className="mt-5"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) onSubmit(name.trim());
          }}
        >
          <input
            autoFocus
            type="text"
            placeholder="Es. Progetti_2026"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full rounded-2xl bg-white/[0.06] border border-white/[0.14] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 outline-none focus:border-sky-400/60"
          />

          <div className="mt-5 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="glass-btn rounded-xl px-4 py-2 text-xs font-medium text-slate-200 cursor-pointer"
            >
              Annulla
            </button>
            <button
              type="submit"
              className="glass-btn-primary rounded-xl px-4 py-2 text-xs font-semibold text-white cursor-pointer"
            >
              Crea cartella
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface MoveModalProps {
  entries: FileEntry[];
  rootPath: string;
  onClose: () => void;
  onSubmit: (entries: FileEntry[], destinationDir: string) => void;
}

export function MoveModal({ entries, rootPath, onClose, onSubmit }: MoveModalProps) {
  const destinations = [
    { label: 'Archivio Interno (Root)', path: rootPath },
    { label: 'Download', path: `${rootPath}/Download` },
    { label: 'Documenti', path: `${rootPath}/Documents` },
    { label: 'Documenti / Progetti', path: `${rootPath}/Documents/Progetti` },
    { label: 'Immagini / Screenshot', path: `${rootPath}/Pictures/Screenshots` },
    { label: 'DCIM / Camera', path: `${rootPath}/DCIM/Camera` },
    { label: 'Movies', path: `${rootPath}/Movies` },
    { label: 'Music', path: `${rootPath}/Music` },
  ];

  const [selectedDest, setSelectedDest] = useState(destinations[1].path);

  if (entries.length === 0) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-sm p-4">
      <div className="glass-popover animate-glass-enter w-full max-w-lg rounded-3xl p-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-400/15 border border-sky-300/25 text-sky-300">
              <FolderInput className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-white">
                Sposta {entries.length} {entries.length === 1 ? 'elemento' : 'elementi'}
              </h2>
              <p className="text-xs text-slate-400 truncate max-w-[320px]">
                {entries.length === 1 ? entries[0].name : `${entries.length} elementi selezionati`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-1.5 text-slate-400 hover:bg-white/[0.08] hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 max-h-64 overflow-y-auto glass-scroll space-y-1 pr-1">
          {destinations.map((dest) => {
            const active = selectedDest === dest.path;
            return (
              <button
                key={dest.path}
                type="button"
                onClick={() => setSelectedDest(dest.path)}
                className={`flex w-full items-center justify-between rounded-2xl px-3.5 py-2.5 text-left text-sm transition-colors cursor-pointer ${
                  active
                    ? 'bg-sky-400/16 border border-sky-300/30 text-white'
                    : 'border border-transparent text-slate-300 hover:bg-white/[0.06]'
                }`}
              >
                <span className="inline-flex items-center gap-2.5">
                  <Folder className={`h-4 w-4 ${active ? 'text-sky-300' : 'text-slate-400'}`} />
                  <span>{dest.label}</span>
                </span>
                <span className="font-mono-tabular text-[11px] text-slate-500 truncate max-w-[180px]">
                  {dest.path.replace(rootPath, '') || '/'}
                </span>
              </button>
            );
          })}
        </div>

        <div className="mt-5 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="glass-btn rounded-xl px-4 py-2 text-xs font-medium text-slate-200 cursor-pointer"
          >
            Annulla
          </button>
          <button
            type="button"
            onClick={() => onSubmit(entries, selectedDest)}
            className="glass-btn-primary rounded-xl px-4 py-2 text-xs font-semibold text-white cursor-pointer"
          >
            Sposta qui
          </button>
        </div>
      </div>
    </div>
  );
}

interface DeleteModalProps {
  entries: FileEntry[];
  onClose: () => void;
  onConfirm: (entries: FileEntry[]) => void;
}

export function DeleteModal({ entries, onClose, onConfirm }: DeleteModalProps) {
  if (entries.length === 0) return null;

  const totalSize = entries.reduce((sum, e) => sum + e.size, 0);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-sm p-4">
      <div className="glass-popover animate-glass-enter w-full max-w-md rounded-3xl p-6">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-rose-500/15 border border-rose-400/25 text-rose-300">
            <Trash2 className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-white">Conferma eliminazione</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              L&apos;azione rimuove definitivamente i file dallo storage.
            </p>
          </div>
        </div>

        <div className="mt-4 rounded-2xl bg-white/[0.04] border border-white/[0.08] p-3 text-xs text-slate-300 space-y-1 max-h-36 overflow-y-auto glass-scroll">
          {entries.slice(0, 6).map((e) => (
            <div key={e.path} className="flex items-center justify-between gap-2">
              <span className="truncate">{e.name}</span>
              <span className="font-mono-tabular text-slate-400 shrink-0">
                {e.isDir ? 'Cartella' : formatBytes(e.size)}
              </span>
            </div>
          ))}
          {entries.length > 6 && (
            <div className="text-slate-400 pt-1">
              + altri {entries.length - 6} elementi...
            </div>
          )}
        </div>

        <div className="mt-5 flex items-center justify-between">
          <span className="font-mono-tabular text-xs text-slate-400">
            Spazio liberato: <strong className="text-slate-200">{formatBytes(totalSize)}</strong>
          </span>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="glass-btn rounded-xl px-4 py-2 text-xs font-medium text-slate-200 cursor-pointer"
            >
              Annulla
            </button>
            <button
              type="button"
              onClick={() => onConfirm(entries)}
              className="rounded-xl bg-rose-500/25 border border-rose-400/40 px-4 py-2 text-xs font-semibold text-rose-100 hover:bg-rose-500/35 transition-colors cursor-pointer"
            >
              Elimina definitivamente
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
