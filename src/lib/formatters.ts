import type { FileCategory, FileSource } from '../types/fileHub';

export function formatBytes(bytes: number, decimals = 1): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), sizes.length - 1);
  const value = bytes / Math.pow(k, i);
  return `${value.toFixed(i === 0 ? 0 : decimals)} ${sizes[i]}`;
}

export function formatRelativeDate(timestampMs: number): string {
  const now = Date.now();
  const diffSec = Math.max(0, Math.floor((now - timestampMs) / 1000));

  if (diffSec < 60) return 'Adesso';
  if (diffSec < 3600) {
    const mins = Math.floor(diffSec / 60);
    return `${mins} min fa`;
  }
  if (diffSec < 86400) {
    const hrs = Math.floor(diffSec / 3600);
    return hrs === 1 ? '1 ora fa' : `${hrs} ore fa`;
  }
  const days = Math.floor(diffSec / 86400);
  if (days === 1) return 'Ieri';
  if (days < 7) return `${days} giorni fa`;

  return new Intl.DateTimeFormat('it-IT', {
    day: '2-digit',
    month: 'short',
    year: days > 300 ? 'numeric' : undefined,
  }).format(new Date(timestampMs));
}

export function formatFullDate(timestampMs: number): string {
  return new Intl.DateTimeFormat('it-IT', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(timestampMs));
}

export const SOURCE_BADGE_STYLES: Record<
  FileSource,
  { bg: string; text: string; dot: string }
> = {
  Download: {
    bg: 'bg-sky-500/12 border-sky-400/20',
    text: 'text-sky-200',
    dot: 'bg-sky-400',
  },
  Telegram: {
    bg: 'bg-cyan-500/12 border-cyan-400/20',
    text: 'text-cyan-200',
    dot: 'bg-cyan-400',
  },
  WhatsApp: {
    bg: 'bg-emerald-500/12 border-emerald-400/20',
    text: 'text-emerald-200',
    dot: 'bg-emerald-400',
  },
  Screenshot: {
    bg: 'bg-amber-500/12 border-amber-400/20',
    text: 'text-amber-200',
    dot: 'bg-amber-400',
  },
  Documenti: {
    bg: 'bg-blue-500/12 border-blue-400/20',
    text: 'text-blue-200',
    dot: 'bg-blue-400',
  },
  Fotocamera: {
    bg: 'bg-teal-500/12 border-teal-400/20',
    text: 'text-teal-200',
    dot: 'bg-teal-400',
  },
  Immagini: {
    bg: 'bg-teal-500/12 border-teal-400/20',
    text: 'text-teal-200',
    dot: 'bg-teal-400',
  },
  Video: {
    bg: 'bg-orange-500/12 border-orange-400/20',
    text: 'text-orange-200',
    dot: 'bg-orange-400',
  },
  Musica: {
    bg: 'bg-rose-500/12 border-rose-400/20',
    text: 'text-rose-200',
    dot: 'bg-rose-400',
  },
  Archivio: {
    bg: 'bg-slate-400/12 border-slate-300/20',
    text: 'text-slate-200',
    dot: 'bg-slate-400',
  },
};

export const CATEGORY_LABELS: Record<FileCategory, string> = {
  all: 'Tutti',
  document: 'PDF/Doc',
  image: 'Immagini',
  video: 'Video',
  audio: 'Audio',
  apk: 'APK',
  archive: 'Archivi',
  folder: 'Cartelle',
  other: 'Altri',
};

export function getSuggestedConvertFormats(category: FileCategory, ext: string): string[] {
  const lower = ext.toLowerCase();
  if (category === 'image') {
    return ['WEBP', 'PNG', 'JPG', 'PDF', 'AVIF'].filter((f) => f.toLowerCase() !== lower);
  }
  if (category === 'document') {
    return ['PDF', 'DOCX', 'MD', 'TXT', 'HTML'].filter((f) => f.toLowerCase() !== lower);
  }
  if (category === 'video') {
    return ['MP4', 'MKV', 'WEBM', 'GIF', 'MP3'].filter((f) => f.toLowerCase() !== lower);
  }
  if (category === 'audio') {
    return ['MP3', 'FLAC', 'WAV', 'M4A', 'OGG'].filter((f) => f.toLowerCase() !== lower);
  }
  if (category === 'archive') {
    return ['ZIP', '7Z', 'TAR.GZ'].filter((f) => f.toLowerCase() !== lower);
  }
  return ['PDF', 'ZIP', 'TXT'];
}
