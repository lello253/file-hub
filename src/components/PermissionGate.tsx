import { FolderLock, RefreshCw, ShieldCheck, ExternalLink, HardDrive } from 'lucide-react';
import type { PermissionStatus } from '../types/fileHub';

interface PermissionGateProps {
  status: PermissionStatus;
  checking: boolean;
  onRequestAccess: () => void;
  onRecheck: () => void;
}

export function PermissionGate({
  status,
  checking,
  onRequestAccess,
  onRecheck,
}: PermissionGateProps) {
  return (
    <div className="relative flex h-full w-full items-center justify-center p-6">
      <div className="glass-panel animate-glass-enter w-full max-w-2xl rounded-3xl p-8 md:p-10">
        <div className="flex flex-col md:flex-row md:items-start gap-7">
          <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-sky-400/14 border border-sky-300/25 text-sky-300">
            <FolderLock className="h-8 w-8" strokeWidth={1.7} />
          </div>

          <div className="flex-1 min-w-0">
            <div className="inline-flex items-center gap-2 rounded-full bg-white/[0.06] border border-white/[0.12] px-3 py-1 text-xs font-medium text-slate-300 mb-3">
              <HardDrive className="h-3.5 w-3.5 text-sky-300" />
              <span className="font-mono-tabular">{status.storageRoot}</span>
            </div>

            <h1 className="text-2xl md:text-3xl font-semibold tracking-tight text-white">
              Accesso completo ai file richiesto
            </h1>

            <p className="mt-3 text-sm md:text-[15px] leading-relaxed text-slate-300/90">
              Per sostituire il file manager di Android, indicizzare Download, Documenti,
              Telegram, WhatsApp e gestire spostamenti o pulizia dello spazio,{' '}
              <strong className="font-medium text-white">File Hub</strong> necessita del permesso
              di sistema <span className="text-sky-300 font-medium">Accesso a tutti i file</span>.
            </p>

            <div className="mt-6 grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="glass-surface rounded-2xl p-3.5">
                <div className="text-xs font-semibold text-sky-300">1. Apri Impostazioni</div>
                <p className="mt-1 text-xs text-slate-400 leading-relaxed">
                  Tocca il pulsante qui sotto per aprire la pagina dedicata di Android.
                </p>
              </div>
              <div className="glass-surface rounded-2xl p-3.5">
                <div className="text-xs font-semibold text-teal-300">2. Attiva il consenso</div>
                <p className="mt-1 text-xs text-slate-400 leading-relaxed">
                  Abilita l&apos;interruttore <em>Consenti accesso per gestire tutti i file</em>.
                </p>
              </div>
              <div className="glass-surface rounded-2xl p-3.5">
                <div className="text-xs font-semibold text-slate-200">3. Torna in File Hub</div>
                <p className="mt-1 text-xs text-slate-400 leading-relaxed">
                  L&apos;app rileva automaticamente il permesso e avvia l&apos;indice in Rust.
                </p>
              </div>
            </div>

            <div className="mt-7 flex flex-wrap items-center gap-3">
              <button
                id="btn-grant-all-files"
                type="button"
                onClick={onRequestAccess}
                className="glass-btn-primary inline-flex items-center gap-2.5 rounded-2xl px-5 py-3 text-sm font-semibold text-white cursor-pointer"
              >
                <ShieldCheck className="h-4 w-4 text-sky-200" />
                <span>Apri Accesso a tutti i file</span>
                <ExternalLink className="h-3.5 w-3.5 opacity-80" />
              </button>

              <button
                id="btn-recheck-permission"
                type="button"
                onClick={onRecheck}
                disabled={checking}
                className="glass-btn inline-flex items-center gap-2 rounded-2xl px-4 py-3 text-sm font-medium text-slate-200 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`h-4 w-4 ${checking ? 'animate-spin' : ''}`} />
                <span>Verifica stato</span>
              </button>
            </div>

            <p className="mt-4 text-xs text-slate-500">
              Tutti i file vengono indicizzati esclusivamente in locale sul tuo tablet. Nessun dato
              viene inviato in cloud.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
