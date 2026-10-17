import type { PageFiles } from './collaboration-store.js';
import { CollaborationError } from './errors.js';

export function assertFileName(name: string): void {
  const parts = name.split('/');
  if (
    name.length === 0 ||
    name.length > 240 ||
    name.startsWith('/') ||
    name.includes('\\') ||
    name.includes('\0') ||
    parts.some((part) => part === '' || part === '.' || part === '..')
  ) {
    throw new CollaborationError('INVALID_FILE', '页面文件名无效。');
  }
}

export function assertFiles(files: PageFiles): void {
  const entries = Object.entries(files);
  if (entries.length === 0 || entries.length > 100 || typeof files['index.html'] !== 'string') {
    throw new CollaborationError(
      'INVALID_FILES',
      '页面必须包含 index.html，且最多包含 100 个文件。',
    );
  }
  let bytes = 0;
  for (const [name, content] of entries) {
    assertFileName(name);
    if (typeof content !== 'string') {
      throw new CollaborationError('INVALID_FILE', '页面文件内容必须是文本。');
    }
    bytes += Buffer.byteLength(content);
  }
  if (bytes > 10 * 1024 * 1024) {
    throw new CollaborationError('PAGE_TOO_LARGE', '页面文件总大小超过 10 MB。');
  }
}
