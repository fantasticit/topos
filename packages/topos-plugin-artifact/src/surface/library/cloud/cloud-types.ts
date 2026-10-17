export interface CloudFile {
  readonly id: string;
  readonly parentId: string | null;
  readonly name: string;
  readonly kind: 'file' | 'folder';
  readonly mediaType: string | null;
  readonly size: number;
  readonly version: number;
  readonly favorite: boolean;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface CloudPage {
  readonly items: readonly CloudFile[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
}

export interface CloudContent {
  readonly id: string;
  readonly name: string;
  readonly version: number;
  readonly mediaType: string;
  readonly size: number;
  readonly data: string;
}

export interface CloudVersion {
  readonly version: number;
  readonly authorId: string;
  readonly mediaType: string;
  readonly size: number;
  readonly createdAt: number;
}

export interface CloudClient {
  callControl(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
}

export function fileSize(size: number): string {
  if (size < 1024) {
    return `${size} B`;
  }
  if (size < 1024 * 1024) {
    return `${(size / 1024).toFixed(1)} KB`;
  }
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

export function fileType(file: CloudFile): string {
  if (file.kind === 'folder') {
    return '文件夹';
  }
  const media = file.mediaType ?? '';
  if (media === 'application/pdf') {
    return 'PDF';
  }
  if (media.startsWith('image/')) {
    return '图片';
  }
  if (media.startsWith('audio/')) {
    return '音频';
  }
  if (media.startsWith('video/')) {
    return '视频';
  }
  if (media.startsWith('text/') || /(?:word|document)/u.test(media)) {
    return '文档';
  }
  if (/(?:zip|tar|gzip|compressed)/u.test(media)) {
    return '压缩包';
  }
  if (/(?:json|xml|spreadsheet|csv)/u.test(media)) {
    return '数据';
  }
  return '文件';
}

export function fileDate(time: number): string {
  return new Date(time).toLocaleString('zh-CN', { dateStyle: 'short', timeStyle: 'short' });
}

export function readableError(cause: unknown): string {
  if (cause instanceof TypeError) {
    return '无法连接资料服务，请检查服务地址与运行状态后重试。';
  }
  return cause instanceof Error ? cause.message : '操作失败，请稍后重试。';
}

export function isNameConflict(cause: unknown): boolean {
  return (
    (typeof cause === 'object' &&
      cause !== null &&
      'code' in cause &&
      cause.code === 'FILE_NAME_CONFLICT') ||
    (cause instanceof Error && /同名/u.test(cause.message))
  );
}

export function bytesOf(data: string): Uint8Array<ArrayBuffer> {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

export function downloadContent(content: CloudContent): void {
  const blob = new Blob([bytesOf(content.data)], { type: content.mediaType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = content.name;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function encodeFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        return reject(new Error('无法读取所选文件，请重新选择。'));
      }
      resolve(reader.result.slice(reader.result.indexOf(',') + 1));
    };
    reader.onerror = () => reject(new Error('无法读取所选文件，请重新选择。'));
    reader.readAsDataURL(file);
  });
}
