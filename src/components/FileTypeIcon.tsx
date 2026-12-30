import {
  FileArchive,
  FileAudio,
  FileCode2,
  FileImage,
  FileText,
  FileVideo,
  Folder,
  Package,
  File as FileIcon,
} from 'lucide-react';
import type { FileCategory } from '../types/fileHub';

interface FileTypeIconProps {
  category: FileCategory;
  extension?: string;
  size?: 'sm' | 'md' | 'lg';
}

const SIZE_MAP = {
  sm: { box: 'w-8 h-8 rounded-xl', icon: 'w-4 h-4' },
  md: { box: 'w-10 h-10 rounded-xl', icon: 'w-[18px] h-[18px]' },
  lg: { box: 'w-14 h-14 rounded-2xl', icon: 'w-7 h-7' },
};

const STYLE_MAP: Record<FileCategory, { bg: string; fg: string; border: string }> = {
  folder: {
    bg: 'bg-sky-400/14',
    fg: 'text-sky-300',
    border: 'border-sky-300/20',
  },
  document: {
    bg: 'bg-blue-400/14',
    fg: 'text-blue-300',
    border: 'border-blue-300/20',
  },
  image: {
    bg: 'bg-teal-400/14',
    fg: 'text-teal-300',
    border: 'border-teal-300/20',
  },
  video: {
    bg: 'bg-orange-400/14',
    fg: 'text-orange-300',
    border: 'border-orange-300/20',
  },
  audio: {
    bg: 'bg-rose-400/14',
    fg: 'text-rose-300',
    border: 'border-rose-300/20',
  },
  apk: {
    bg: 'bg-emerald-400/14',
    fg: 'text-emerald-300',
    border: 'border-emerald-300/20',
  },
  archive: {
    bg: 'bg-amber-400/14',
    fg: 'text-amber-300',
    border: 'border-amber-300/20',
  },
  all: {
    bg: 'bg-slate-400/12',
    fg: 'text-slate-300',
    border: 'border-slate-300/15',
  },
  other: {
    bg: 'bg-slate-400/12',
    fg: 'text-slate-300',
    border: 'border-slate-300/15',
  },
};

export function FileTypeIcon({ category, extension, size = 'md' }: FileTypeIconProps) {
  const dim = SIZE_MAP[size];
  const palette = STYLE_MAP[category] ?? STYLE_MAP.other;
  const isCode = ['md', 'json', 'xml', 'yaml', 'yml', 'html'].includes(
    (extension ?? '').toLowerCase(),
  );

  const renderIcon = () => {
    switch (category) {
      case 'folder':
        return <Folder className={dim.icon} strokeWidth={1.85} />;
      case 'document':
        return isCode ? (
          <FileCode2 className={dim.icon} strokeWidth={1.85} />
        ) : (
          <FileText className={dim.icon} strokeWidth={1.85} />
        );
      case 'image':
        return <FileImage className={dim.icon} strokeWidth={1.85} />;
      case 'video':
        return <FileVideo className={dim.icon} strokeWidth={1.85} />;
      case 'audio':
        return <FileAudio className={dim.icon} strokeWidth={1.85} />;
      case 'apk':
        return <Package className={dim.icon} strokeWidth={1.85} />;
      case 'archive':
        return <FileArchive className={dim.icon} strokeWidth={1.85} />;
      default:
        return <FileIcon className={dim.icon} strokeWidth={1.85} />;
    }
  };

  return (
    <div
      className={`shrink-0 flex items-center justify-center border ${dim.box} ${palette.bg} ${palette.fg} ${palette.border}`}
    >
      {renderIcon()}
    </div>
  );
}
