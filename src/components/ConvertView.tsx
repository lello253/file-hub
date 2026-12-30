import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowUp,
  ArrowDown,
  CheckCircle2,
  Clock,
  Cpu,
  ExternalLink,
  FileUp,
  FolderOpen,
  Globe,
  Layers,
  Link2,
  Loader2,
  Play,
  Plus,
  Server,
  Settings2,
  Trash2,
  Wifi,
  WifiOff,
  X,
  XCircle,
} from 'lucide-react';
import type {
  ConvertCapabilities,
  ConverterSettings,
  ConvertJobRequest,
  ConvertOption,
  ConvertOutputMode,
  ConvertQuality,
  ConvertQueueItem,
  FileEntry,
  LinkJobRequest,
  ServerHealthResult,
} from '../types/fileHub';
import { fileHubApi } from '../lib/tauriBridge';
import { formatBytes } from '../lib/formatters';
import { FileTypeIcon } from './FileTypeIcon';

interface ConvertViewProps {
  stagedFiles: FileEntry[];
  recentFiles: FileEntry[];
  queue: ConvertQueueItem[];
  settings: ConverterSettings;
  serverHealth: ServerHealthResult | null;
  onSetStagedFiles: (files: FileEntry[]) => void;
  onToggleStagedFile: (entry: FileEntry) => void;
  onStartFileConvert: (
    req: Omit<ConvertJobRequest, 'jobId'>,
    option: ConvertOption,
    sourceFiles: FileEntry[],
    svgResolutionPx?: number,
  ) => void;
  onStartLinkConvert: (req: Omit<LinkJobRequest, 'jobId'>) => void;
  onCancelJob: (jobId: string) => void;
  onRemoveJob: (jobId: string) => void;
  onClearCompleted: () => void;
  onOpenOutput: (path: string) => void;
  onRevealOutput: (path: string) => void;
  onSaveSettings: (next: ConverterSettings) => Promise<void>;
  onTestServer: (url: string, apiKey?: string) => Promise<ServerHealthResult>;
}

const LINK_PRESETS: Array<{
  id: LinkJobRequest['preset'];
  label: string;
  engine: 'local' | 'remote';
  desc: string;
}> = [
  {
    id: 'direct',
    label: 'Download diretto',
    engine: 'local',
    desc: 'Scarica direttamente un file da URL HTTP/HTTPS (senza server esterno)',
  },
  {
    id: 'mp4',
    label: 'MP4',
    engine: 'remote',
    desc: 'Video massima qualità tramite yt-dlp sul mini-PC Debian',
  },
  {
    id: 'mp4_compat',
    label: 'MP4 H.264',
    engine: 'remote',
    desc: 'Video H.264 + AAC universalmente compatibile',
  },
  {
    id: 'mp3',
    label: 'MP3',
    engine: 'remote',
    desc: 'Estrazione traccia audio MP3 ad alta qualità',
  },
  {
    id: 'wav',
    label: 'WAV',
    engine: 'remote',
    desc: 'Audio non compresso PCM lossless',
  },
  {
    id: 'flac',
    label: 'FLAC',
    engine: 'remote',
    desc: 'Audio lossless compresso con metadati',
  },
  {
    id: 'thumbnail',
    label: 'Thumbnail HD',
    engine: 'remote',
    desc: 'Scarica la copertina PNG ad alta risoluzione',
  },
  {
    id: 'subtitles',
    label: 'Sottotitoli',
    engine: 'remote',
    desc: 'Scarica sottotitoli IT/EN in formato .SRT',
  },
];

const SVG_PRESETS = [512, 1024, 2048, 4096];

export function ConvertView({
  stagedFiles,
  recentFiles,
  queue,
  settings,
  serverHealth,
  onSetStagedFiles,
  onToggleStagedFile,
  onStartFileConvert,
  onStartLinkConvert,
  onCancelJob,
  onRemoveJob,
  onClearCompleted,
  onOpenOutput,
  onRevealOutput,
  onSaveSettings,
  onTestServer,
}: ConvertViewProps) {
  const [mode, setMode] = useState<'file' | 'link'>('file');
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Dynamic capabilities from Rust backend
  const [capabilities, setCapabilities] = useState<ConvertCapabilities | null>(null);
  const [selectedOptionId, setSelectedOptionId] = useState<string>('');
  const [quality, setQuality] = useState<ConvertQuality>('balanced');

  // Contextual options
  const [resizeMode, setResizeMode] = useState<'none' | 'max_edge' | 'width' | 'height' | 'percent'>('none');
  const [resizeValue, setResizeValue] = useState<string>('1920');
  const [svgPx, setSvgPx] = useState<number>(1024);
  const [pageRange, setPageRange] = useState<string>('');
  const [rotateAngle, setRotateAngle] = useState<90 | 180 | 270>(90);
  const [archiveLevel, setArchiveLevel] = useState<'store' | 'fast' | 'normal' | 'max'>('normal');
  const [archiveName, setArchiveName] = useState<string>('');

  // Link / URL options
  const [urlInput, setUrlInput] = useState('');
  const [linkPreset, setLinkPreset] = useState<LinkJobRequest['preset']>(
    settings.remoteServerUrl.trim() ? 'mp4' : 'direct',
  );
  const [linkResolution, setLinkResolution] = useState<number>(1080);
  const [linkStart, setLinkStart] = useState('');
  const [linkEnd, setLinkEnd] = useState('');
  const [postConvertFormat, setPostConvertFormat] = useState<string>('original');

  // Settings draft form
  const [draftOutputMode, setDraftOutputMode] = useState<ConvertOutputMode>(settings.outputMode);
  const [draftServerUrl, setDraftServerUrl] = useState(settings.remoteServerUrl);
  const [draftApiKey, setDraftApiKey] = useState(settings.remoteApiKey);
  const [testingServer, setTestingServer] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);

  useEffect(() => {
    setDraftOutputMode(settings.outputMode);
    setDraftServerUrl(settings.remoteServerUrl);
    setDraftApiKey(settings.remoteApiKey);
  }, [settings]);

  // Query backend capabilities whenever stagedFiles or remote URL changes
  useEffect(() => {
    let cancelled = false;
    const paths = stagedFiles.map((f) => f.path);
    if (paths.length === 0) {
      setCapabilities(null);
      setSelectedOptionId('');
      return;
    }

    setMode('file');
    fileHubApi
      .getConvertCapabilities(paths)
      .then((caps) => {
        if (cancelled) return;
        setCapabilities(caps);
        setSelectedOptionId((prev) => {
          if (caps.options.some((o) => o.id === prev)) return prev;
          const firstEnabled = caps.options.find(
            (o) => !(o.requiresMulti && paths.length < 2),
          );
          return firstEnabled?.id ?? caps.options[0]?.id ?? '';
        });
      })
      .catch(() => {
        if (!cancelled) setCapabilities(null);
      });

    return () => {
      cancelled = true;
    };
  }, [stagedFiles, settings.remoteServerUrl]);

  const activeOption = useMemo(
    () => capabilities?.options.find((o) => o.id === selectedOptionId) ?? null,
    [capabilities, selectedOptionId],
  );

  const runningCount = useMemo(
    () => queue.filter((j) => j.status === 'running' || j.status === 'queued').length,
    [queue],
  );
  const completedCount = useMemo(
    () => queue.filter((j) => j.status === 'done' || j.status === 'error' || j.status === 'cancelled').length,
    [queue],
  );

  const totalStagedBytes = useMemo(
    () => stagedFiles.reduce((acc, f) => acc + (f.isDir ? 0 : f.size), 0),
    [stagedFiles],
  );

  const moveStaged = (idx: number, delta: -1 | 1) => {
    const nextIdx = idx + delta;
    if (nextIdx < 0 || nextIdx >= stagedFiles.length) return;
    const copy = [...stagedFiles];
    const [moved] = copy.splice(idx, 1);
    copy.splice(nextIdx, 0, moved);
    onSetStagedFiles(copy);
  };

  const canLaunchFileJob =
    stagedFiles.length > 0 &&
    activeOption !== null &&
    !(activeOption.requiresMulti && stagedFiles.length < 2);

  const handleLaunchFile = () => {
    if (!canLaunchFileJob || !activeOption) return;
    const parsedResize = resizeValue.trim() ? parseInt(resizeValue, 10) : undefined;
    onStartFileConvert(
      {
        files: stagedFiles.map((f) => f.path),
        action: activeOption.id,
        targetFormat: activeOption.targetExt ? activeOption.targetExt.toUpperCase() : activeOption.label,
        quality,
        outputMode: settings.outputMode,
        resizeMode: activeOption.supportsResize && activeOption.category !== 'svg' ? resizeMode : 'none',
        resizeValue:
          activeOption.supportsResize && activeOption.category !== 'svg' && resizeMode !== 'none'
            ? parsedResize
            : undefined,
        stripExif: activeOption.id === 'strip_exif',
        pageRange: activeOption.supportsPageRange ? pageRange.trim() || undefined : undefined,
        rotateAngle: activeOption.supportsRotateAngle ? rotateAngle : undefined,
        archiveLevel: activeOption.supportsArchiveLevel ? archiveLevel : undefined,
        archiveName: activeOption.supportsArchiveLevel ? archiveName.trim() || undefined : undefined,
      },
      activeOption,
      stagedFiles,
      activeOption.id === 'svg_png' ? svgPx : undefined,
    );
  };

  const handleLaunchLink = () => {
    const clean = urlInput.trim();
    if (!clean) return;
    onStartLinkConvert({
      url: clean,
      preset: linkPreset,
      quality,
      resolution: linkPreset === 'mp4' || linkPreset === 'mp4_compat' ? linkResolution : undefined,
      startTime: linkStart.trim() || undefined,
      endTime: linkEnd.trim() || undefined,
      postConvertFormat: linkPreset === 'direct' ? postConvertFormat : undefined,
      outputMode: settings.outputMode,
    });
    setUrlInput('');
  };

  const handlePersistSettings = async () => {
    setSavingSettings(true);
    try {
      await onSaveSettings({
        ...settings,
        outputMode: draftOutputMode,
        remoteServerUrl: draftServerUrl.trim(),
        remoteApiKey: draftApiKey.trim(),
      });
    } finally {
      setSavingSettings(false);
    }
  };

  const handleQuickTestServer = async () => {
    setTestingServer(true);
    try {
      await onTestServer(draftServerUrl.trim(), draftApiKey.trim());
    } finally {
      setTestingServer(false);
    }
  };

  const remoteConfigured = Boolean(settings.remoteServerUrl.trim());
  const activeLinkPresetMeta = LINK_PRESETS.find((p) => p.id === linkPreset) ?? LINK_PRESETS[0];

  return (
    <section className="glass-panel flex h-full flex-1 min-w-0 flex-col rounded-3xl overflow-hidden">
      {/* Header */}
      <header className="shrink-0 border-b border-white/[0.08] px-6 py-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-[22px] font-semibold tracking-tight text-white">Converti</h1>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-teal-400/15 border border-teal-300/30 px-2.5 py-0.5 text-[11px] font-medium text-teal-200">
              <Cpu className="h-3 w-3" />
              MORPH Rust Nativo
            </span>
            <button
              type="button"
              onClick={() => setSettingsOpen((o) => !o)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors cursor-pointer ${
                serverHealth?.online
                  ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-200'
                  : remoteConfigured
                    ? 'bg-sky-500/15 border-sky-400/30 text-sky-200'
                    : 'bg-white/[0.05] border-white/[0.12] text-slate-300 hover:bg-white/[0.09]'
              }`}
            >
              {serverHealth?.online ? (
                <Wifi className="h-3 w-3 text-emerald-300" />
              ) : (
                <Server className="h-3 w-3 opacity-80" />
              )}
              {serverHealth?.online
                ? 'Server LAN connesso'
                : remoteConfigured
                  ? 'Server LAN configurato'
                  : 'Solo locale · Configura LAN'}
            </button>
          </div>
          <p className="mt-0.5 text-xs text-slate-400">
            Conversioni locali offline su Android ARM64 (Immagini, PDF, Dati/Excel, Sottotitoli, Archivi) + offload opzionale su mini-PC Debian
          </p>
        </div>

        <div className="flex items-center gap-2">
          {/* Mode Switcher: File / Link */}
          <div className="glass-surface flex items-center rounded-2xl p-1">
            <button
              id="convert-mode-file"
              type="button"
              onClick={() => setMode('file')}
              className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium transition-colors cursor-pointer ${
                mode === 'file' ? 'bg-sky-400/20 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              <FileUp className="h-3.5 w-3.5" />
              File locale
            </button>
            <button
              id="convert-mode-link"
              type="button"
              onClick={() => setMode('link')}
              className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium transition-colors cursor-pointer ${
                mode === 'link' ? 'bg-sky-400/20 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              <Link2 className="h-3.5 w-3.5" />
              Da Link / URL
            </button>
          </div>

          <button
            type="button"
            onClick={() => setSettingsOpen((v) => !v)}
            title="Impostazioni cartella output e Server LAN Debian"
            className={`glass-btn inline-flex items-center gap-1.5 rounded-2xl px-3 py-2 text-xs font-medium cursor-pointer ${
              settingsOpen ? 'border-sky-300/40 bg-sky-400/18 text-white' : 'text-slate-300'
            }`}
          >
            <Settings2 className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Opzioni</span>
          </button>
        </div>
      </header>

      {/* Collapsible Output & Debian LAN Server Settings */}
      {settingsOpen && (
        <div className="shrink-0 border-b border-white/[0.08] bg-white/[0.025] px-6 py-4 animate-glass-enter">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
            {/* Output Directory Choice */}
            <div className="lg:col-span-5">
              <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-400 mb-2">
                Cartella di salvataggio output
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setDraftOutputMode('converted_folder')}
                  className={`rounded-2xl border px-3 py-2 text-left transition-colors cursor-pointer ${
                    draftOutputMode === 'converted_folder'
                      ? 'bg-sky-400/18 border-sky-300/35 text-white'
                      : 'bg-white/[0.03] border-white/[0.09] text-slate-300 hover:bg-white/[0.07]'
                  }`}
                >
                  <div className="text-xs font-semibold">Download/FileHub Converted</div>
                  <div className="text-[10.5px] text-slate-400 mt-0.5">Cartella dedicata (ordinata)</div>
                </button>
                <button
                  type="button"
                  onClick={() => setDraftOutputMode('same_as_source')}
                  className={`rounded-2xl border px-3 py-2 text-left transition-colors cursor-pointer ${
                    draftOutputMode === 'same_as_source'
                      ? 'bg-sky-400/18 border-sky-300/35 text-white'
                      : 'bg-white/[0.03] border-white/[0.09] text-slate-300 hover:bg-white/[0.07]'
                  }`}
                >
                  <div className="text-xs font-semibold">Stessa cartella</div>
                  <div className="text-[10.5px] text-slate-400 mt-0.5">Accanto al file originale</div>
                </button>
              </div>
            </div>

            {/* Debian LAN Server Endpoint */}
            <div className="lg:col-span-7">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-400">
                  Server LAN Mini-PC Debian (yt-dlp · FFmpeg · LibreOffice · 7z)
                </span>
                {serverHealth && (
                  <span
                    className={`inline-flex items-center gap-1 text-[11px] ${
                      serverHealth.online ? 'text-emerald-300' : 'text-amber-300'
                    }`}
                  >
                    {serverHealth.online ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
                    {serverHealth.message}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap sm:flex-nowrap gap-2">
                <input
                  type="url"
                  value={draftServerUrl}
                  onChange={(e) => setDraftServerUrl(e.target.value)}
                  placeholder="http://192.168.1.50:8787"
                  className="flex-1 min-w-[180px] rounded-xl bg-white/[0.06] border border-white/[0.13] px-3 py-2 text-xs text-white placeholder:text-slate-500 outline-none focus:border-sky-400/60 font-mono-tabular"
                />
                <input
                  type="password"
                  value={draftApiKey}
                  onChange={(e) => setDraftApiKey(e.target.value)}
                  placeholder="API Key (opzionale)"
                  className="w-full sm:w-[155px] rounded-xl bg-white/[0.06] border border-white/[0.13] px-3 py-2 text-xs text-white placeholder:text-slate-500 outline-none focus:border-sky-400/60"
                />
                <button
                  type="button"
                  disabled={testingServer}
                  onClick={handleQuickTestServer}
                  className="glass-btn rounded-xl px-3 py-2 text-xs font-medium text-slate-200 cursor-pointer disabled:opacity-50"
                >
                  {testingServer ? 'Test...' : 'Testa'}
                </button>
                <button
                  type="button"
                  disabled={savingSettings}
                  onClick={handlePersistSettings}
                  className="glass-btn-primary rounded-xl px-3.5 py-2 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
                >
                  {savingSettings ? 'Salvo...' : 'Salva'}
                </button>
              </div>
              {serverHealth?.online && serverHealth.capabilities.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {serverHealth.capabilities.map((cap) => (
                    <span
                      key={cap}
                      className="rounded-lg bg-emerald-500/12 border border-emerald-400/25 px-2 py-0.5 text-[10.5px] font-mono-tabular text-emerald-200"
                    >
                      {cap}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Main Two-Column Studio */}
      <div className="glass-scroll flex-1 overflow-y-auto p-5 md:p-6">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left 7 cols: Source + Dynamic Formats + Contextual Options */}
          <div className="lg:col-span-7 space-y-5">
            {mode === 'file' ? (
              <div className="glass-surface rounded-3xl p-5">
                <div className="flex items-center justify-between mb-3">
                  <div className="text-xs font-semibold uppercase tracking-[0.08em] text-slate-400">
                    Sorgenti selezionate {stagedFiles.length > 0 && `(${stagedFiles.length})`}
                  </div>
                  {stagedFiles.length > 0 && (
                    <div className="flex items-center gap-3">
                      <span className="font-mono-tabular text-[11px] text-slate-400">
                        {formatBytes(totalStagedBytes)}
                      </span>
                      <button
                        type="button"
                        onClick={() => onSetStagedFiles([])}
                        className="text-[11px] text-slate-400 hover:text-rose-300 transition-colors cursor-pointer"
                      >
                        Svuota
                      </button>
                    </div>
                  )}
                </div>

                {stagedFiles.length > 0 ? (
                  <div className="space-y-2 max-h-[220px] overflow-y-auto glass-scroll pr-1">
                    {stagedFiles.map((f, idx) => (
                      <div
                        key={f.path}
                        className="flex items-center justify-between gap-3 rounded-2xl bg-sky-400/10 border border-sky-300/25 px-3.5 py-2.5"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <FileTypeIcon category={f.category} extension={f.extension} size="sm" />
                          <div className="min-w-0">
                            <div className="truncate text-xs font-semibold text-white">{f.name}</div>
                            <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-300 font-mono-tabular">
                              <span>{f.isDir ? 'CARTELLA' : f.extension.toUpperCase() || 'FILE'}</span>
                              {!f.isDir && (
                                <>
                                  <span>·</span>
                                  <span>{formatBytes(f.size)}</span>
                                </>
                              )}
                              <span>·</span>
                              <span>{f.source}</span>
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {stagedFiles.length > 1 && (
                            <>
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() => moveStaged(idx, -1)}
                                title="Sposta su"
                                className="rounded-lg p-1 text-slate-300 hover:bg-white/10 disabled:opacity-25 cursor-pointer"
                              >
                                <ArrowUp className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === stagedFiles.length - 1}
                                onClick={() => moveStaged(idx, 1)}
                                title="Sposta giù"
                                className="rounded-lg p-1 text-slate-300 hover:bg-white/10 disabled:opacity-25 cursor-pointer"
                              >
                                <ArrowDown className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => onToggleStagedFile(f)}
                            title="Rimuovi dalla selezione"
                            className="rounded-lg p-1 text-slate-300 hover:bg-rose-500/20 hover:text-rose-200 cursor-pointer"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="rounded-2xl border border-dashed border-white/15 bg-white/[0.02] p-5 text-center">
                    <p className="text-sm font-medium text-slate-200">
                      Seleziona uno o più file o usa &ldquo;Converti...&rdquo; dal menu contestuale
                    </p>
                    <p className="mt-1 text-xs text-slate-400">
                      Supporta batch multi-file: Unisci PDF, Immagini → PDF, Comprimi in ZIP/TAR.GZ e conversioni multiple.
                    </p>
                  </div>
                )}

                {/* Quick Pick / Multi-Select from Smart Inbox Recent Files */}
                {recentFiles.length > 0 && (
                  <div className="mt-4">
                    <div className="text-[11px] text-slate-400 mb-2">
                      Aggiungi rapidamente dai file recenti (tocca per selezionare/rimuovere):
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {recentFiles.slice(0, 8).map((f) => {
                        const active = stagedFiles.some((s) => s.path === f.path);
                        return (
                          <button
                            key={f.path}
                            type="button"
                            onClick={() => onToggleStagedFile(f)}
                            className={`inline-flex items-center gap-1.5 max-w-[215px] rounded-xl border px-2.5 py-1.5 text-xs transition-colors cursor-pointer ${
                              active
                                ? 'bg-sky-400/20 border-sky-300/35 text-white'
                                : 'bg-white/[0.04] border-white/[0.09] text-slate-300 hover:bg-white/[0.08]'
                            }`}
                          >
                            {active ? (
                              <CheckCircle2 className="h-3 w-3 shrink-0 text-sky-300" />
                            ) : (
                              <Plus className="h-3 w-3 shrink-0 text-slate-400" />
                            )}
                            <span className="truncate">{f.name}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="glass-surface rounded-3xl p-5 space-y-4">
                <div>
                  <label
                    htmlFor="convert-url-input"
                    className="block text-xs font-semibold uppercase tracking-[0.08em] text-slate-400 mb-2.5"
                  >
                    URL Media o File Diretto
                  </label>
                  <input
                    id="convert-url-input"
                    type="url"
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    placeholder="https://... (YouTube, social via Debian LAN, oppure URL diretto .pdf / .png / .zip)"
                    className="w-full rounded-2xl bg-white/[0.06] border border-white/[0.14] px-4 py-3 text-sm text-white placeholder:text-slate-500 outline-none focus:border-sky-400/60 font-mono-tabular"
                  />
                </div>

                <div>
                  <div className="text-xs font-semibold uppercase tracking-[0.08em] text-slate-400 mb-2.5">
                    Modalità / Preset
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {LINK_PRESETS.map((p) => {
                      const active = linkPreset === p.id;
                      const needsServer = p.engine === 'remote' && !remoteConfigured;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => setLinkPreset(p.id)}
                          className={`inline-flex items-center gap-1.5 rounded-2xl border px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                            active
                              ? 'bg-teal-400/20 border-teal-300/40 text-teal-100'
                              : 'bg-white/[0.045] border-white/[0.1] text-slate-300 hover:bg-white/[0.09]'
                          }`}
                        >
                          <span>{p.label}</span>
                          <span
                            className={`rounded-md px-1.5 py-0.5 text-[9.5px] font-medium ${
                              p.engine === 'local'
                                ? 'bg-teal-500/20 text-teal-200'
                                : needsServer
                                  ? 'bg-amber-500/20 text-amber-200'
                                  : 'bg-sky-500/20 text-sky-200'
                            }`}
                          >
                            {p.engine === 'local' ? 'Locale' : 'LAN'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <p className="mt-2.5 text-xs text-slate-400">{activeLinkPresetMeta.desc}</p>
                </div>

                {/* Extra link options */}
                {linkPreset === 'direct' ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-400 mb-1.5">
                        Post-conversione locale (se immagine)
                      </label>
                      <select
                        value={postConvertFormat}
                        onChange={(e) => setPostConvertFormat(e.target.value)}
                        className="w-full rounded-xl bg-[#0f1623] border border-white/[0.12] px-3 py-2 text-xs text-white outline-none focus:border-sky-400/50"
                      >
                        <option value="original">Mantieni formato originale</option>
                        <option value="webp">Converti subito in WEBP</option>
                        <option value="jpg">Converti subito in JPG</option>
                        <option value="png">Converti subito in PNG</option>
                      </select>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                    {(linkPreset === 'mp4' || linkPreset === 'mp4_compat') && (
                      <div>
                        <label className="block text-[11px] font-medium text-slate-400 mb-1.5">
                          Risoluzione max
                        </label>
                        <select
                          value={linkResolution}
                          onChange={(e) => setLinkResolution(Number(e.target.value))}
                          className="w-full rounded-xl bg-[#0f1623] border border-white/[0.12] px-3 py-2 text-xs text-white outline-none focus:border-sky-400/50"
                        >
                          <option value={2160}>4K (2160p)</option>
                          <option value={1440}>1440p</option>
                          <option value={1080}>1080p (consigliata)</option>
                          <option value={720}>720p</option>
                          <option value={480}>480p</option>
                        </select>
                      </div>
                    )}
                    <div>
                      <label className="block text-[11px] font-medium text-slate-400 mb-1.5">
                        Da (opz. MM:SS)
                      </label>
                      <input
                        type="text"
                        value={linkStart}
                        onChange={(e) => setLinkStart(e.target.value)}
                        placeholder="00:15"
                        className="w-full rounded-xl bg-white/[0.06] border border-white/[0.12] px-3 py-2 text-xs text-white placeholder:text-slate-500 font-mono-tabular outline-none focus:border-sky-400/50"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-400 mb-1.5">
                        A (opz. MM:SS)
                      </label>
                      <input
                        type="text"
                        value={linkEnd}
                        onChange={(e) => setLinkEnd(e.target.value)}
                        placeholder="01:30"
                        className="w-full rounded-xl bg-white/[0.06] border border-white/[0.12] px-3 py-2 text-xs text-white placeholder:text-slate-500 font-mono-tabular outline-none focus:border-sky-400/50"
                      />
                    </div>
                  </div>
                )}

                {activeLinkPresetMeta.engine === 'remote' && !remoteConfigured && (
                  <div className="rounded-2xl bg-amber-500/10 border border-amber-400/25 px-3.5 py-2.5 text-xs text-amber-200 flex items-center justify-between gap-2">
                    <span>Questo preset usa yt-dlp sul tuo mini-PC Debian.</span>
                    <button
                      type="button"
                      onClick={() => setSettingsOpen(true)}
                      className="shrink-0 underline font-semibold cursor-pointer"
                    >
                      Configura IP
                    </button>
                  </div>
                )}

                <div className="flex items-center justify-between pt-1">
                  <span className="inline-flex items-center gap-1.5 text-xs text-slate-400">
                    <Globe className="h-3.5 w-3.5 text-sky-300" />
                    Salva in Download/FileHub Converted
                  </span>
                  <button
                    type="button"
                    disabled={!urlInput.trim()}
                    onClick={handleLaunchLink}
                    className="glass-btn-primary inline-flex items-center gap-2 rounded-2xl px-5 py-2.5 text-xs font-semibold text-white disabled:opacity-40 cursor-pointer disabled:cursor-default"
                  >
                    <Play className="h-3.5 w-3.5" />
                    Avvia download
                  </button>
                </div>
              </div>
            )}

            {/* Dynamic Format Selector & Contextual Controls (File Mode) */}
            {mode === 'file' && (
              <div className="glass-surface rounded-3xl p-5 space-y-5">
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <div className="text-xs font-semibold uppercase tracking-[0.08em] text-slate-400">
                      Formati e azioni compatibili
                    </div>
                    {capabilities?.primaryExt && (
                      <span className="font-mono-tabular text-[11px] text-slate-400">
                        Input .{capabilities.primaryExt.toUpperCase()}
                      </span>
                    )}
                  </div>

                  {capabilities && capabilities.options.length > 0 ? (
                    <>
                      <div className="flex flex-wrap gap-2">
                        {capabilities.options.map((opt) => {
                          const active = selectedOptionId === opt.id;
                          const disabledMulti = opt.requiresMulti && stagedFiles.length < 2;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              disabled={disabledMulti}
                              onClick={() => setSelectedOptionId(opt.id)}
                              className={`inline-flex items-center gap-1.5 rounded-2xl border px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                                active
                                  ? 'bg-teal-400/20 border-teal-300/40 text-teal-100'
                                  : 'bg-white/[0.045] border-white/[0.1] text-slate-300 hover:bg-white/[0.09]'
                              }`}
                            >
                              <span className="font-mono-tabular">{opt.label}</span>
                              <span
                                className={`rounded-md px-1.5 py-0.5 text-[9.5px] font-medium ${
                                  opt.engine === 'local'
                                    ? 'bg-teal-500/20 text-teal-200'
                                    : remoteConfigured
                                      ? 'bg-sky-500/20 text-sky-200'
                                      : 'bg-amber-500/20 text-amber-200'
                                }`}
                              >
                                {opt.engine === 'local' ? 'Locale' : 'LAN'}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                      {activeOption && (
                        <p className="mt-2.5 text-xs text-slate-400">{activeOption.description}</p>
                      )}
                    </>
                  ) : (
                    <div className="rounded-2xl bg-white/[0.025] border border-white/[0.07] px-4 py-3 text-xs text-slate-400">
                      Seleziona almeno un file qui sopra per visualizzare i formati compatibili.
                    </div>
                  )}
                </div>

                {/* Quality Profile */}
                {activeOption?.supportsQuality && (
                  <div>
                    <div className="text-xs font-semibold uppercase tracking-[0.08em] text-slate-400 mb-2.5">
                      Profilo qualità
                    </div>
                    <div className="grid grid-cols-3 gap-2.5">
                      {(
                        [
                          { id: 'lossless', label: 'Massima', desc: 'Qualità alta / 95%' },
                          { id: 'balanced', label: 'Bilanciata', desc: 'Consigliata / 85%' },
                          { id: 'compact', label: 'Compatta', desc: 'Peso minimo / 68%' },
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
                )}

                {/* Image Resize or SVG Resolution */}
                {activeOption?.supportsResize && activeOption.category === 'svg' && (
                  <div>
                    <div className="text-xs font-semibold uppercase tracking-[0.08em] text-slate-400 mb-2.5">
                      Risoluzione esportazione PNG trasparente
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {SVG_PRESETS.map((px) => (
                        <button
                          key={px}
                          type="button"
                          onClick={() => setSvgPx(px)}
                          className={`rounded-xl border px-3.5 py-1.5 font-mono-tabular text-xs font-semibold cursor-pointer ${
                            svgPx === px
                              ? 'bg-sky-400/20 border-sky-300/40 text-white'
                              : 'bg-white/[0.04] border-white/[0.1] text-slate-300 hover:bg-white/[0.08]'
                          }`}
                        >
                          {px} px
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {activeOption?.supportsResize && activeOption.category !== 'svg' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-400 mb-1.5">
                        Ridimensionamento
                      </label>
                      <select
                        value={resizeMode}
                        onChange={(e) => setResizeMode(e.target.value as typeof resizeMode)}
                        className="w-full rounded-xl bg-[#0f1623] border border-white/[0.12] px-3 py-2 text-xs text-white outline-none focus:border-sky-400/50"
                      >
                        <option value="none">Dimensione originale</option>
                        <option value="max_edge">Lato massimo (px)</option>
                        <option value="width">Larghezza (px)</option>
                        <option value="height">Altezza (px)</option>
                        <option value="percent">Scala (%)</option>
                      </select>
                    </div>
                    {resizeMode !== 'none' && (
                      <div>
                        <label className="block text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-400 mb-1.5">
                          Valore ({resizeMode === 'percent' ? '%' : 'px'})
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={12000}
                          value={resizeValue}
                          onChange={(e) => setResizeValue(e.target.value)}
                          placeholder={resizeMode === 'percent' ? '50' : '1920'}
                          className="w-full rounded-xl bg-white/[0.06] border border-white/[0.12] px-3 py-2 text-xs text-white font-mono-tabular outline-none focus:border-sky-400/50"
                        />
                      </div>
                    )}
                  </div>
                )}

                {/* PDF Page Range & Rotate */}
                {(activeOption?.supportsPageRange || activeOption?.supportsRotateAngle) && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {activeOption.supportsPageRange && (
                      <div>
                        <label className="block text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-400 mb-1.5">
                          Pagine (es. 1-3, 5 · vuoto = tutte)
                        </label>
                        <input
                          type="text"
                          value={pageRange}
                          onChange={(e) => setPageRange(e.target.value)}
                          placeholder="es. 1-3, 5"
                          className="w-full rounded-xl bg-white/[0.06] border border-white/[0.12] px-3 py-2 text-xs text-white font-mono-tabular outline-none focus:border-sky-400/50"
                        />
                      </div>
                    )}
                    {activeOption.supportsRotateAngle && (
                      <div>
                        <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-400 mb-1.5">
                          Rotazione oraria
                        </div>
                        <div className="flex gap-2">
                          {([90, 180, 270] as const).map((deg) => (
                            <button
                              key={deg}
                              type="button"
                              onClick={() => setRotateAngle(deg)}
                              className={`flex-1 rounded-xl border py-2 font-mono-tabular text-xs font-semibold cursor-pointer ${
                                rotateAngle === deg
                                  ? 'bg-sky-400/20 border-sky-300/40 text-white'
                                  : 'bg-white/[0.04] border-white/[0.1] text-slate-300'
                              }`}
                            >
                              {deg}°
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Archive Compression Level & Optional Name */}
                {activeOption?.supportsArchiveLevel && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-400 mb-1.5">
                        Livello compressione
                      </label>
                      <select
                        value={archiveLevel}
                        onChange={(e) => setArchiveLevel(e.target.value as typeof archiveLevel)}
                        className="w-full rounded-xl bg-[#0f1623] border border-white/[0.12] px-3 py-2 text-xs text-white outline-none focus:border-sky-400/50"
                      >
                        <option value="store">Archivia (senza compressione)</option>
                        <option value="fast">Veloce</option>
                        <option value="normal">Normale (consigliata)</option>
                        <option value="max">Massima</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-400 mb-1.5">
                        Nome archivio (opzionale)
                      </label>
                      <input
                        type="text"
                        value={archiveName}
                        onChange={(e) => setArchiveName(e.target.value)}
                        placeholder="es. backup_documenti"
                        className="w-full rounded-xl bg-white/[0.06] border border-white/[0.12] px-3 py-2 text-xs text-white placeholder:text-slate-500 outline-none focus:border-sky-400/50"
                      />
                    </div>
                  </div>
                )}

                {/* Warning if remote action selected without configured server */}
                {activeOption?.engine === 'remote' && !remoteConfigured && (
                  <div className="rounded-2xl bg-amber-500/10 border border-amber-400/25 px-3.5 py-2.5 text-xs text-amber-200 flex items-center justify-between gap-2">
                    <span>Questa azione viene eseguita sul mini-PC Debian (FFmpeg / LibreOffice / 7z).</span>
                    <button
                      type="button"
                      onClick={() => setSettingsOpen(true)}
                      className="shrink-0 underline font-semibold cursor-pointer"
                    >
                      Configura IP
                    </button>
                  </div>
                )}

                {/* Footer Action Bar */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-white/[0.06]">
                  <span className="inline-flex items-center gap-1.5 text-xs text-slate-400">
                    {activeOption?.engine === 'remote' ? (
                      <>
                        <Server className="h-3.5 w-3.5 text-sky-300" />
                        Offload su Server LAN Debian
                      </>
                    ) : (
                      <>
                        <Cpu className="h-3.5 w-3.5 text-teal-300" />
                        Output:{' '}
                        <span className="text-slate-300">
                          {settings.outputMode === 'same_as_source'
                            ? 'Stessa cartella'
                            : 'Download/FileHub Converted'}
                        </span>
                      </>
                    )}
                  </span>
                  <button
                    id="btn-start-convert"
                    type="button"
                    disabled={!canLaunchFileJob}
                    onClick={handleLaunchFile}
                    className="glass-btn-primary inline-flex items-center gap-2 rounded-2xl px-5 py-2.5 text-xs font-semibold text-white disabled:opacity-40 cursor-pointer disabled:cursor-default"
                  >
                    <ArrowLeftRight className="h-3.5 w-3.5" />
                    Converti ora {activeOption ? `(${activeOption.label})` : ''}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Right 5 cols: Live Batch Conversion Queue */}
          <div className="lg:col-span-5 space-y-4">
            <div className="glass-surface rounded-3xl p-5">
              <div className="flex items-center justify-between gap-2 mb-3.5">
                <div className="flex items-center gap-2">
                  <Layers className="h-4 w-4 text-teal-300" />
                  <h2 className="text-sm font-semibold text-white">Coda batch</h2>
                  <span className="rounded-full bg-white/[0.08] px-2 py-0.5 font-mono-tabular text-[11px] text-slate-300">
                    {runningCount > 0 ? `${runningCount} attivi` : queue.length}
                  </span>
                </div>

                {completedCount > 0 && (
                  <button
                    id="btn-clear-completed"
                    type="button"
                    onClick={onClearCompleted}
                    className="glass-btn rounded-xl px-2.5 py-1 text-[11px] font-medium text-slate-300 hover:text-white cursor-pointer"
                  >
                    Rimuovi completati
                  </button>
                )}
              </div>

              {queue.length === 0 ? (
                <div className="rounded-2xl bg-white/[0.025] border border-white/[0.07] p-6 text-center">
                  <Clock className="mx-auto h-5 w-5 text-slate-500 mb-2" />
                  <div className="text-xs font-medium text-slate-300">Coda vuota</div>
                  <p className="mt-1 text-[11px] text-slate-500">
                    Avvia una conversione o invia file da Smart Inbox / Esplora con &ldquo;Converti...&rdquo; per monitorare qui il progresso in tempo reale.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5 max-h-[540px] overflow-y-auto glass-scroll pr-1">
                  {queue.map((job) => {
                    const isRunning = job.status === 'running' || job.status === 'queued';
                    const isDone = job.status === 'done';
                    const isFailed = job.status === 'error' || job.status === 'cancelled';

                    return (
                      <div
                        key={job.id}
                        className={`rounded-2xl border p-3.5 transition-colors ${
                          isDone
                            ? 'bg-emerald-500/[0.06] border-emerald-400/20'
                            : isFailed
                              ? 'bg-rose-500/[0.06] border-rose-400/20'
                              : 'bg-white/[0.045] border-white/[0.1]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2.5">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              {isRunning && (
                                <Loader2 className="h-3.5 w-3.5 shrink-0 text-sky-300 animate-spin" />
                              )}
                              {isDone && (
                                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
                              )}
                              {isFailed && (
                                <XCircle className="h-3.5 w-3.5 shrink-0 text-rose-300" />
                              )}
                              <span className="truncate text-xs font-semibold text-white">
                                {job.title}
                              </span>
                            </div>

                            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                              <span className="font-mono-tabular font-semibold text-teal-300">
                                → {job.targetFormat}
                              </span>
                              <span className="text-slate-600">·</span>
                              <span
                                className={`truncate ${
                                  isDone
                                    ? 'text-emerald-200/90'
                                    : isFailed
                                      ? 'text-rose-200/90'
                                      : 'text-slate-300'
                                }`}
                              >
                                {job.detail}
                              </span>
                              {isDone && job.outputBytes && job.outputBytes > 0 ? (
                                <>
                                  <span className="text-slate-600">·</span>
                                  <span className="font-mono-tabular text-slate-400">
                                    {formatBytes(job.outputBytes)}
                                  </span>
                                </>
                              ) : null}
                            </div>
                          </div>

                          {/* Job Row Actions */}
                          <div className="flex items-center gap-1 shrink-0">
                            {isRunning ? (
                              <>
                                <span className="font-mono-tabular text-[11px] font-semibold text-sky-200 mr-1">
                                  {Math.round(job.percent)}%
                                </span>
                                <button
                                  type="button"
                                  onClick={() => onCancelJob(job.id)}
                                  className="rounded-xl bg-rose-500/15 border border-rose-400/25 px-2 py-1 text-[10.5px] font-medium text-rose-200 hover:bg-rose-500/25 cursor-pointer"
                                >
                                  Annulla
                                </button>
                              </>
                            ) : isDone && job.primaryOutput ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => onOpenOutput(job.primaryOutput!)}
                                  title="Apri file convertito"
                                  className="glass-btn inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-[11px] font-medium text-white cursor-pointer"
                                >
                                  <ExternalLink className="h-3 w-3 text-sky-300" />
                                  Apri
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onRevealOutput(job.primaryOutput!)}
                                  title="Mostra cartella in Esplora"
                                  className="glass-btn rounded-xl p-1.5 text-slate-300 hover:text-white cursor-pointer"
                                >
                                  <FolderOpen className="h-3.5 w-3.5" />
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => onRemoveJob(job.id)}
                                title="Rimuovi"
                                className="rounded-xl p-1.5 text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Fluid Progress Bar */}
                        <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                          <div
                            className={`h-full rounded-full transition-all duration-300 ease-out ${
                              isDone
                                ? 'bg-gradient-to-r from-teal-400 to-emerald-400'
                                : isFailed
                                  ? 'bg-rose-400/80'
                                  : 'bg-gradient-to-r from-sky-400 to-teal-300'
                            }`}
                            style={{ width: `${Math.max(isRunning ? 4 : 0, Math.min(100, job.percent))}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
