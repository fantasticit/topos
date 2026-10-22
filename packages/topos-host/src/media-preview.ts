import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { URL } from 'node:url';
import path from 'node:path';

import { openPreviewFile, workspaceMediaTypeOf } from './workspace-browser.js';

const MEDIA_PATH = '/media-preview/';
const MEDIA_TTL_MS = 2 * 60 * 60 * 1000;
const MAX_MEDIA = 32;

interface MediaRecord {
  readonly root: string;
  readonly relative: string;
  expiresAt: number;
}

const stores = new WeakMap<object, Map<string, MediaRecord>>();

function recordsOf(host: object): Map<string, MediaRecord> {
  let records = stores.get(host);
  if (records === undefined) {
    records = new Map();
    stores.set(host, records);
  }
  const now = Date.now();
  for (const [token, record] of records) {
    if (record.expiresAt <= now) {
      records.delete(token);
    }
  }
  return records;
}

/** 凭据只指向已由工作区校验过的相对路径；每次 HTTP 请求仍重新校验。 */
export function grantMediaPreview(host: object, root: string, relative: string): string {
  const records = recordsOf(host);
  while (records.size >= MAX_MEDIA) {
    const oldest = records.keys().next().value as string | undefined;
    if (oldest === undefined) {
      break;
    }
    records.delete(oldest);
  }
  const token = randomUUID();
  records.set(token, { root, relative, expiresAt: Date.now() + MEDIA_TTL_MS });
  return token;
}

export function revokeMediaPreview(host: object, token: string): void {
  recordsOf(host).delete(token);
}

function rangeOf(header: string | undefined, size: number): { start: number; end: number } | null {
  if (header === undefined) {
    return { start: 0, end: size - 1 };
  }
  const match = /^bytes=(\d*)-(\d*)$/u.exec(header);
  if (!match || (match[1] === '' && match[2] === '')) {
    return null;
  }
  const from = match[1] ?? '';
  const to = match[2] ?? '';
  if (from === '') {
    const suffix = Number(to);
    return Number.isSafeInteger(suffix) && suffix > 0
      ? { start: Math.max(0, size - suffix), end: size - 1 }
      : null;
  }
  const start = Number(from);
  const end = to === '' ? size - 1 : Math.min(Number(to), size - 1);
  return Number.isSafeInteger(start) && Number.isSafeInteger(end) && start <= end && start < size
    ? { start, end }
    : null;
}

function downloadNameOf(target: string): string {
  return encodeURIComponent(path.basename(target)).replace(
    /['()*]/gu,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/** 回环端口上的只读媒体面：按需读取，支持浏览器拖动进度所需的 Range。 */
export async function serveMediaPreview(
  host: object,
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
): Promise<boolean> {
  if (!url.pathname.startsWith(MEDIA_PATH)) {
    return false;
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { 'Cache-Control': 'no-store' });
    response.end();
    return true;
  }
  const token = url.pathname.slice(MEDIA_PATH.length);
  const record = token.includes('/') ? undefined : recordsOf(host).get(token);
  if (record === undefined) {
    response.writeHead(404, { 'Cache-Control': 'no-store' });
    response.end();
    return true;
  }
  try {
    const { file, info, target } = await openPreviewFile(record.root, record.relative);
    const size = Number(info.size);
    if (!Number.isSafeInteger(size) || size === 0) {
      await file.close();
      response.writeHead(416, { 'Cache-Control': 'no-store' });
      response.end();
      return true;
    }
    const rangeHeader = request.headers.range;
    const range = rangeOf(typeof rangeHeader === 'string' ? rangeHeader : undefined, size);
    if (range === null) {
      await file.close();
      response.writeHead(416, { 'Cache-Control': 'no-store', 'Content-Range': `bytes */${size}` });
      response.end();
      return true;
    }
    record.expiresAt = Date.now() + MEDIA_TTL_MS;
    const partial = rangeHeader !== undefined;
    response.writeHead(partial ? 206 : 200, {
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
      'Content-Length': String(range.end - range.start + 1),
      'Content-Type': workspaceMediaTypeOf(target),
      ...(url.searchParams.has('download')
        ? {
            'Content-Disposition': `attachment; filename*=UTF-8''${downloadNameOf(target)}`,
          }
        : {}),
      ...(partial ? { 'Content-Range': `bytes ${range.start}-${range.end}/${size}` } : {}),
      'Cross-Origin-Resource-Policy': 'cross-origin',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    });
    if (request.method === 'HEAD') {
      await file.close();
      response.end();
    } else {
      const stream = file.createReadStream({ start: range.start, end: range.end, autoClose: true });
      stream.on('error', () => response.destroy());
      response.on('close', () => stream.destroy());
      stream.pipe(response);
    }
  } catch {
    if (!response.headersSent) {
      response.writeHead(404, { 'Cache-Control': 'no-store' });
    }
    response.end();
  }
  return true;
}
