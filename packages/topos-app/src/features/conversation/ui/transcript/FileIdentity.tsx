import {
  File,
  FileCode,
  FileSpreadsheet as FileCsv,
  FileImage,
  FileAudio,
  FileVideo,
  FileText as FilePdf,
  Presentation as FilePpt,
  FileText,
  FileSpreadsheet as FileXls,
  FileArchive as FileZip,
  type LucideIcon as Icon,
} from '@topos/ui/icons.js';

import { formatBytes } from '@/features/conversation/model/transcript/transcript-model.js';
import styles from '@/features/conversation/ui/transcript/artifact-file-identity.module.css';

type FilePresentation = {
  readonly type: string;
  readonly label: string;
  readonly tone: string;
  readonly icon: Icon;
};

const PRESENTATIONS: Readonly<Record<string, FilePresentation>> = {
  ppt: { type: 'presentation', label: 'PowerPoint 演示文稿', tone: 'amber', icon: FilePpt },
  pptx: { type: 'presentation', label: 'PowerPoint 演示文稿', tone: 'amber', icon: FilePpt },
  mp4: { type: 'video', label: '视频文件', tone: 'violet', icon: FileVideo },
  m4v: { type: 'video', label: '视频文件', tone: 'violet', icon: FileVideo },
  webm: { type: 'video', label: '视频文件', tone: 'violet', icon: FileVideo },
  mov: { type: 'video', label: '视频文件', tone: 'violet', icon: FileVideo },
  ogv: { type: 'video', label: '视频文件', tone: 'violet', icon: FileVideo },
  mp3: { type: 'audio', label: '音频文件', tone: 'teal', icon: FileAudio },
  m4a: { type: 'audio', label: '音频文件', tone: 'teal', icon: FileAudio },
  aac: { type: 'audio', label: '音频文件', tone: 'teal', icon: FileAudio },
  wav: { type: 'audio', label: '音频文件', tone: 'teal', icon: FileAudio },
  oga: { type: 'audio', label: '音频文件', tone: 'teal', icon: FileAudio },
  ogg: { type: 'audio', label: '音频文件', tone: 'teal', icon: FileAudio },
  flac: { type: 'audio', label: '音频文件', tone: 'teal', icon: FileAudio },
  pdf: { type: 'pdf', label: 'PDF 文档', tone: 'rose', icon: FilePdf },
  xls: { type: 'spreadsheet', label: 'Excel 工作簿', tone: 'green', icon: FileXls },
  xlsx: { type: 'spreadsheet', label: 'Excel 工作簿', tone: 'green', icon: FileXls },
  csv: { type: 'csv', label: 'CSV 数据', tone: 'teal', icon: FileCsv },
  svg: { type: 'image', label: 'SVG 图像', tone: 'violet', icon: FileImage },
  png: { type: 'image', label: 'PNG 图像', tone: 'violet', icon: FileImage },
  jpg: { type: 'image', label: 'JPEG 图像', tone: 'violet', icon: FileImage },
  jpeg: { type: 'image', label: 'JPEG 图像', tone: 'violet', icon: FileImage },
  webp: { type: 'image', label: 'WebP 图像', tone: 'violet', icon: FileImage },
  gif: { type: 'image', label: 'GIF 图像', tone: 'violet', icon: FileImage },
  ts: { type: 'code', label: 'TypeScript 文件', tone: 'blue', icon: FileCode },
  tsx: { type: 'code', label: 'TSX 文件', tone: 'blue', icon: FileCode },
  js: { type: 'code', label: 'JavaScript 文件', tone: 'amber', icon: FileCode },
  jsx: { type: 'code', label: 'JSX 文件', tone: 'amber', icon: FileCode },
  html: { type: 'code', label: 'HTML 文件', tone: 'rose', icon: FileCode },
  css: { type: 'code', label: 'CSS 文件', tone: 'blue', icon: FileCode },
  json: { type: 'code', label: 'JSON 文件', tone: 'amber', icon: FileCode },
  md: { type: 'document', label: 'Markdown 文档', tone: 'slate', icon: FileText },
  txt: { type: 'document', label: '文本文件', tone: 'slate', icon: FileText },
  doc: { type: 'document', label: 'Word 文档', tone: 'blue', icon: FileText },
  docx: { type: 'document', label: 'Word 文档', tone: 'blue', icon: FileText },
  zip: { type: 'archive', label: 'ZIP 压缩包', tone: 'indigo', icon: FileZip },
  tar: { type: 'archive', label: 'TAR 压缩包', tone: 'indigo', icon: FileZip },
  gz: { type: 'archive', label: 'GZIP 压缩包', tone: 'indigo', icon: FileZip },
};

const FALLBACK: FilePresentation = {
  type: 'file',
  label: '文件',
  tone: 'slate',
  icon: File,
};

function extensionOf(name: string): string {
  const leaf = name.split(/[\\/]/).at(-1) ?? name;
  const dot = leaf.lastIndexOf('.');
  return dot <= 0 ? '' : leaf.slice(dot + 1).toLowerCase();
}

export function filePresentationOf(name: string): FilePresentation {
  return PRESENTATIONS[extensionOf(name)] ?? FALLBACK;
}

/**
 * 文件条目的稳定身份区：类型图标、可截断名称、可信元信息。
 *
 * 它不包含任何动作，因此同一份信息既能放进可展开卡，也能放进只跳转的降级入口；
 * 长名称只会压缩中间文字列，不会挤走右侧动作。
 */
export function FileIdentity(props: {
  readonly name: string;
  readonly bytes?: number | undefined;
  readonly change: 'added' | 'modified';
  readonly outdated?: boolean | undefined;
}) {
  const presentation = filePresentationOf(props.name);
  const Icon = presentation.icon;
  return (
    <>
      <span
        className={styles.icon}
        data-session-file-icon="true"
        data-file-type={presentation.type}
        data-file-tone={presentation.tone}
        aria-hidden="true"
      >
        <Icon size={24} />
      </span>
      <span className={styles.copy} data-session-file-copy="true">
        <span className={styles.name} data-session-file-name="true" title={props.name}>
          {props.name}
        </span>
        <span className={styles.meta} data-session-file-meta="true">
          <span data-session-file-meta-item="type">{presentation.label}</span>
          {props.bytes === undefined ? null : (
            <span data-session-file-meta-item="size">{formatBytes(props.bytes)}</span>
          )}
          <span data-session-file-meta-item="change">
            {props.change === 'added' ? '新增' : '修改'}
          </span>
          {props.outdated === true ? (
            <span data-session-file-meta-item="outdated">已有更新版本</span>
          ) : null}
        </span>
      </span>
    </>
  );
}
