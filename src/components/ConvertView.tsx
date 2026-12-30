import { useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  Link2,
  FileUp,
  Layers,
  Sparkles,
  CheckCircle2,
  Trash2,
  Clock,
  Cpu,
} from 'lucide-react';
import type { ConvertJobDraft, FileEntry } from '../types/fileHub';
import { formatBytes, getSuggestedConvertFormats } from '../lib/formatters';
import { FileTypeIcon } from './FileTypeIcon';

interface ConvertViewProps {
  stagedFile: FileEntry | null;
  recentFiles: FileEntry[];
  queue: ConvertJobDraft[];
  onPickFile: (entry: FileEntry) => void;
  onAddJob: (job: Omit<ConvertJobDraft, 'id' | 'status'>) => void;
  onRemoveJob: (id: string) => void;
}

export function ConvertView({
  stagedFile,
  recentFiles,
  queue,
  onPickFile,
  onAddJob,
  onRemoveJob,
}: ConvertViewProps) {
  const [mode, setMode] = useState<'file' | 'link'>('file');
  const [urlInput, setUrlInput] = useState('');
  const [targetFormat, setTargetFormat] = useState('PDF');
  const [quality, setQuality] = useState<'lossless' | 'balanced' | 'compact'>('balanced');

  const formatOptions =
    mode === 'link'
      ? ['MP4', 'MP3', 'WEBM', 'PDF', 'TXT']
      : stagedFile
        ? getSuggestedConvertFormats(stagedFile.category, stagedFile.extension)
        : ['PDF', 'WEBP', 'MP4', 'MP3', 'ZIP'];

  useEffect(() => {
    if (stagedFile) {
      setMode('file');
      const suggested = getSuggestedConvertFormats(stagedFile.category, stagedFile.extension);
      if (suggested.length > 0) setTargetFormat(suggested[0]);
    }
  }, [stagedFile]);

  const handleQueue = () => {
    if (mode === 'file' && stagedFile) {
      onAddJob({
        mode: 'file',
        file: stagedFile,
        targetFormat,
        quality,
      });
    } else if (mode === 'link' && urlInput.trim()) {
      onAddJob({
        mode: 'link',
        url: urlInput.trim(),
        targetFormat,
        quality,
      });
      setUrlInput('');
    }
  };

  return (
    <section className="glass-panel flex h-full flex-1 min-w-0 flex-col rounded-3xl overflow-hidden">
      {/* Header */}
      <header className="shrink-0 border-b border-white/[0.08] px-6 py-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-[22px] font-semibold tracking-tight text-white">
              Converti
            </h1>
            <span className="rounded-full bg-teal-400/15 border border-teal-300/30 px-2.5 py-0.5 text-[11px] font-medium text-teal-200">
              Modulo predisposto
            </span>
          </div>
          <p className="mt-0.5 text-xs text-slate-400">
            Hub universale per conversione locale di file e link — pronto per il collegamento al
            motore Rust/FFmpeg
          </p>
        </div>

        {/* Mode Switcher: File / Link */}
        <div className="glass-surface flex items-center rounded-2xl p-1">
          <button
            id="convert-mode-file"
            type="button"
            onClick={() => setMode('file')}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-medium transition-colors cursor-pointer ${
              mode === 'file' ? 'bg-sky-400/20 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            <FileUp className="h-3.5 w-3.5" />
            File locale
          </button>
          <button
            id="convert-mode-link"
            type="button"
            onClick={() => {
              setMode('link');
              setTargetFormat('MP4');
            }}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-medium transition-colors cursor-pointer ${
              mode === 'link' ? 'bg-sky-400/20 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Link2 className="h-3.5 w-3.5" />
            Da Link / URL
          </button>
        </div>
      </header>

      {/* Main Two-Column Studio */}
      <div className="glass-scroll flex-1 overflow-y-auto p-6">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left 7 cols: Source + Format + Quality */}
          <div className="lg:col-span-7 space-y-5">
            {mode === 'file' ? (
              <div className="glass-surface rounded-3xl p-5">
                <div className="text-xs font-semibold uppercase tracking-[0.08em] text-slate-400 mb-3">
                  Sorgente selezionata
                </div>

                {stagedFile ? (
                  <div className="flex items-center justify-between gap-4 rounded-2xl bg-sky-400/10 border border-sky-300/25 p-4">
                    <div className="flex items-center gap-3.5 min-w-0">
                      <FileTypeIcon
                        category={stagedFile.category}
                        extension={stagedFile.extension}
                        size="md"
                      />
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold text-white">
                          {stagedFile.name}
                        </div>
                        <div className="mt-0.5 flex items-center gap-2 text-xs text-slate-300 font-mono-tabular">
                          <span>{stagedFile.extension.toUpperCase() || 'FILE'}</span>
                          <span>·</span>
                          <span>{formatBytes(stagedFile.size)}</span>
                          <span>·</span>
                          <span>{stagedFile.source}</span>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-2xl border border-dashed border-white/15 bg-white/[0.02] p-5 text-center">
                    <p className="text-sm font-medium text-slate-200">
                      Seleziona un file recente o usa &ldquo;Converti...&rdquo; dal menu contestuale
                    </p>
                    <p className="mt-1 text-xs text-slate-400">
                      Tasto destro (touchpad) o tap lungo su qualsiasi file in Smart Inbox o Esplora.
                    </p>
                  </div>
                )}

                {/* Quick Pick from Recent Indexed Files */}
                {recentFiles.length > 0 && (
                  <div className="mt-4">
                    <div className="text-[11px] text-slate-400 mb-2">
                      Scegli rapidamente dai file recenti:
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {recentFiles.slice(0, 6).map((f) => {
                        const active = stagedFile?.path === f.path;
                        return (
                          <button
                            key={f.path}
                            type="button"
                            onClick={() => onPickFile(f)}
                            className={`max-w-[210px] truncate rounded-xl border px-2.5 py-1.5 text-xs transition-colors cursor-pointer ${
                              active
                                ? 'bg-sky-400/20 border-sky-300/35 text-white'
                                : 'bg-white/[0.04] border-white/[0.09] text-slate-300 hover:bg-white/[0.08]'
                            }`}
                          >
                            {f.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="glass-surface rounded-3xl p-5">
                <label
                  htmlFor="convert-url-input"
                  className="block text-xs font-semibold uppercase tracking-[0.08em] text-slate-400 mb-3"
                >
                  Incolla URL (Video, Audio, Documento Web)
                </label>
                <input
                  id="convert-url-input"
                  type="url"
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder="https://..."
                  className="w-full rounded-2xl bg-white/[0.06] border border-white/[0.14] px-4 py-3 text-sm text-white placeholder:text-slate-500 outline-none focus:border-sky-400/60 font-mono-tabular"
                />
                <p className="mt-2.5 text-xs text-slate-400">
                  Quando il modulo downloader/converter sarà collegato, i link verranno estratti e
                  salvati automaticamente in <span className="font-mono-tabular text-slate-300">/Download/FileHub_Convertiti</span>.
                </p>
              </div>
            )}

            {/* Target Format & Quality Presets */}
            <div className="glass-surface rounded-3xl p-5 space-y-5">
              <div>
                <div className="text-xs font-semibold uppercase tracking-[0.08em] text-slate-400 mb-3">
                  Formato di destinazione
                </div>
                <div className="flex flex-wrap gap-2">
                  {formatOptions.map((fmt) => {
                    const active = targetFormat === fmt;
                    return (
                      <button
                        key={fmt}
                        type="button"
                        onClick={() => setTargetFormat(fmt)}
                        className={`rounded-2xl border px-4 py-2 font-mono-tabular text-xs font-semibold transition-colors cursor-pointer ${
                          active
                            ? 'bg-teal-400/20 border-teal-300/40 text-teal-100'
                            : 'bg-white/[0.045] border-white/[0.1] text-slate-300 hover:bg-white/[0.09]'
                        }`}
                      >
                        {fmt}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="text-xs font-semibold uppercase tracking-[0.08em] text-slate-400 mb-3">
                  Profilo qualità
                </div>
                <div className="grid grid-cols-3 gap-2.5">
                  {(
                    [
                      { id: 'lossless', label: 'Massima', desc: 'Qualità originale' },
                      { id: 'balanced', label: 'Bilanciata', desc: 'Consigliata tablet' },
                      { id: 'compact', label: 'Compatta', desc: 'Peso minimo' },
                    ] as const
                  ).map((q) => {
                    const active = quality === q.id;
                    return (
                      <button
                        key={q.id}
                        type="button"
                        onClick={() => setQuality(q.id)}
                        className={`rounded-2xl border p-3 text-left transition-colors cursor-pointer ${
                          active
                            ? 'bg-sky-400/16 border-sky-300/35 text-white'
                            : 'bg-white/[0.035] border-white/[0.08] text-slate-300 hover:bg-white/[0.07]'
                        }`}
                      >
                        <div className="text-xs font-semibold">{q.label}</div>
                        <div className="mt-0.5 text-[11px] text-slate-400">{q.desc}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center justify-between pt-1">
                <span className="inline-flex items-center gap-1.5 text-xs text-slate-400">
                  <Cpu className="h-3.5 w-3.5 text-sky-300" />
                  Pipeline nativa locale (zero upload)
                </span>
                <button
                  id="btn-add-convert-queue"
                  type="button"
                  disabled={(mode === 'file' && !stagedFile) || (mode === 'link' && !urlInput.trim())}
                  onClick={handleQueue}
                  className="glass-btn-primary inline-flex items-center gap-2 rounded-2xl px-5 py-2.5 text-xs font-semibold text-white disabled:opacity-40 cursor-pointer disabled:cursor-default"
                >
                  <ArrowLeftRight className="h-3.5 w-3.5" />
                  Aggiungi alla coda ({targetFormat})
                </button>
              </div>
            </div>
          </div>

          {/* Right 5 cols: Active Queue & Architecture Readiness */}
          <div className="lg:col-span-5 space-y-4">
            <div className="glass-surface rounded-3xl p-5">
              <div className="flex items-center justify-between mb-3.5">
                <div className="flex items-center gap-2">
                  <Layers className="h-4 w-4 text-teal-300" />
                  <h2 className="text-sm font-semibold text-white">Coda di conversione</h2>
                </div>
                <span className="font-mono-tabular text-xs text-slate-400">{queue.length}</span>
              </div>

              {queue.length === 0 ? (
                <div className="rounded-2xl bg-white/[0.025] border border-white/[0.07] p-5 text-center">
                  <Clock className="mx-auto h-5 w-5 text-slate-500 mb-2" />
                  <div className="text-xs font-medium text-slate-300">Nessun task in coda</div>
                  <p className="mt-1 text-[11px] text-slate-500">
                    I file inviati tramite &ldquo;Converti...&rdquo; appariranno qui pronti per
                    l&apos;elaborazione batch.
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  {queue.map((job) => (
                    <div
                      key={job.id}
                      className="flex items-center justify-between gap-3 rounded-2xl bg-white/[0.045] border border-white/[0.09] px-3.5 py-2.5"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-xs font-medium text-white">
                          {job.mode === 'file' ? job.file?.name : job.url}
                        </div>
                        <div className="mt-1 flex items-center gap-2 text-[11px] font-mono-tabular text-teal-300">
                          <span>→ {job.targetFormat}</span>
                          <span className="text-slate-500">·</span>
                          <span className="text-slate-400">
                            {job.quality === 'lossless'
                              ? 'Massima'
                              : job.quality === 'compact'
                                ? 'Compatta'
                                : 'Bilanciata'}
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onRemoveJob(job.id)}
                        className="rounded-xl p-1.5 text-slate-400 hover:bg-rose-500/15 hover:text-rose-300 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="glass-surface rounded-3xl p-5">
              <div className="flex items-center gap-2 text-xs font-semibold text-sky-200">
                <Sparkles className="h-4 w-4 text-sky-300" />
                Integrazione pronta nel backend Rust
              </div>
              <ul className="mt-3 space-y-2 text-xs text-slate-300/90">
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="h-3.5 w-3.5 text-teal-300 shrink-0 mt-0.5" />
                  <span>Handoff diretto dal menu contestuale di ogni file</span>
                </li>
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="h-3.5 w-3.5 text-teal-300 shrink-0 mt-0.5" />
                  <span>Supporto predisposto per pipeline immagini, PDF/Doc, audio/video e URL</span>
                </li>
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="h-3.5 w-3.5 text-teal-300 shrink-0 mt-0.5" />
                  <span>
                    Prossimo step: collega comando Tauri{' '}
                    <code className="font-mono-tabular text-sky-200">convert_asset</code> con worker
                    asincrono
                  </span>
                </li>
              </ul>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
