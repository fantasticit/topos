import { BRAND_NAME } from './brand.js';
import { createHash } from 'node:crypto';
import { PROTOCOL_MAJOR_VERSION } from '@topos/core/protocol';
import { HostError } from './errors.js';
import { asRecord } from './json-rpc.js';
import { validateTaskTitle } from './task-metadata.js';

export const TASK_FILE_LIMITS = {
  bytes: 32 * 1024 * 1024,
  tasks: 100,
  messages: 10_000,
  depth: 32,
  blobBytes: 8 * 1024 * 1024,
  totalBlobBytes: 24 * 1024 * 1024,
};
export interface TaskFileAttachment {
  blobKey: string;
  mediaType?: string;
}
export interface TaskFileMessage {
  key: string;
  role: 'user' | 'assistant';
  text: string;
  at?: number;
  attachments?: TaskFileAttachment[];
}
export interface TaskFileEvidence {
  key: string;
  text: string;
  at?: number;
}
export interface TaskFileEntry {
  key: string;
  title?: string;
  origin: { workspaceId: string; sessionId: string };
  messages: TaskFileMessage[];
  evidence: TaskFileEvidence[];
}
export interface TaskFileBlob {
  key: string;
  sha256: string;
  bytes: number;
  mediaType?: string;
  base64?: string;
}
export interface TaskFile {
  format: 'topos-task';
  version: { major: number; minor: number };
  protocol: { major: number; minor: number };
  exportedAt: number;
  tasks: TaskFileEntry[];
  blobs: TaskFileBlob[];
}
export function taskFileError(): never {
  throw new HostError(
    'INVALID_TASK_FILE',
    `任务文件格式无效或超出支持范围。请重新导出${BRAND_NAME}任务文件后重试。`,
  );
}
export function taskFileDigest(bytes: string | Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}
function text(value: unknown): string {
  if (typeof value !== 'string') {
    return taskFileError();
  }
  return value;
}
function key(value: unknown): string {
  const result = text(value);
  if (result === '' || result.length > 256) {
    return taskFileError();
  }
  return result;
}
function array(value: unknown, limit: number): unknown[] {
  if (!Array.isArray(value) || value.length > limit) {
    return taskFileError();
  }
  return value;
}
function unique<T extends { key: string }>(items: T[]): T[] {
  if (new Set(items.map((item) => item.key)).size !== items.length) {
    return taskFileError();
  }
  return items;
}
function timestamp(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return taskFileError();
  }
  return value;
}
function atOf(row: Record<string, unknown>): { at?: number } {
  return row.at === undefined ? {} : { at: timestamp(row.at) };
}
function version(value: unknown) {
  const row = asRecord(value, '版本');
  for (const field of ['major', 'minor']) {
    if (!Number.isSafeInteger(row[field]) || (row[field] as number) < 0) {
      taskFileError();
    }
  }
  return { major: row.major as number, minor: row.minor as number };
}
function message(value: unknown): TaskFileMessage {
  const row = asRecord(value, '消息');
  if (row.role !== 'user' && row.role !== 'assistant') {
    return taskFileError();
  }
  const attachments =
    row.attachments === undefined
      ? undefined
      : array(row.attachments, 1000).map((item) => {
          const ref = asRecord(item, '附件引用');
          return {
            blobKey: key(ref.blobKey),
            ...(ref.mediaType === undefined ? {} : { mediaType: text(ref.mediaType) }),
          };
        });
  if (row.role === 'assistant' && attachments?.length) {
    return taskFileError();
  }
  return {
    key: key(row.key),
    role: row.role,
    text: text(row.text),
    ...atOf(row),
    ...(attachments === undefined ? {} : { attachments }),
  };
}
function entry(value: unknown): TaskFileEntry {
  const row = asRecord(value, '任务');
  const origin = asRecord(row.origin, '来源');
  const messages = unique(array(row.messages, TASK_FILE_LIMITS.messages).map(message));
  if (messages.length === 0) {
    return taskFileError();
  }
  const evidence = unique(
    array(row.evidence, TASK_FILE_LIMITS.messages).map((item) => {
      const evidenceRow = asRecord(item, '证据');
      return { key: key(evidenceRow.key), text: text(evidenceRow.text), ...atOf(evidenceRow) };
    }),
  );
  return {
    key: key(row.key),
    origin: { workspaceId: key(origin.workspaceId), sessionId: key(origin.sessionId) },
    messages,
    evidence,
    ...(row.title === undefined ? {} : { title: validateTaskTitle(text(row.title)) }),
  };
}
export function decodeTaskBlob(blob: TaskFileBlob): Uint8Array | undefined {
  if (blob.base64 === undefined) {
    return undefined;
  }
  const bytes = Buffer.from(blob.base64, 'base64');
  if (
    bytes.toString('base64') !== blob.base64 ||
    bytes.length !== blob.bytes ||
    taskFileDigest(bytes) !== blob.sha256
  ) {
    return taskFileError();
  }
  return bytes;
}
function blob(value: unknown): TaskFileBlob {
  const row = asRecord(value, '附件');
  const result: TaskFileBlob = {
    key: key(row.key),
    sha256: text(row.sha256),
    bytes: row.bytes as number,
    ...(row.base64 === undefined ? {} : { base64: text(row.base64) }),
    ...(row.mediaType === undefined ? {} : { mediaType: text(row.mediaType) }),
  };
  if (
    !Number.isSafeInteger(result.bytes) ||
    result.bytes < 0 ||
    result.bytes > TASK_FILE_LIMITS.blobBytes ||
    !/^[a-f0-9]{64}$/u.test(result.sha256)
  ) {
    return taskFileError();
  }
  decodeTaskBlob(result);
  return result;
}
function checkDepth(value: unknown, depth = 0): void {
  if (depth > TASK_FILE_LIMITS.depth) {
    taskFileError();
  }
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) {
      checkDepth(child, depth + 1);
    }
  }
}
export function parseTaskFile(raw: string): TaskFile {
  if (Buffer.byteLength(raw) > TASK_FILE_LIMITS.bytes) {
    return taskFileError();
  }
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return taskFileError();
  }
  checkDepth(value);
  const row = asRecord(value, '任务文件');
  const formatVersion = version(row.version);
  const protocol = version(row.protocol);
  if (
    row.format !== 'topos-task' ||
    formatVersion.major !== 1 ||
    protocol.major !== PROTOCOL_MAJOR_VERSION
  ) {
    throw new HostError(
      'TASK_FILE_VERSION',
      `任务文件版本不兼容。请使用当前版本${BRAND_NAME}重新导出。`,
    );
  }
  const tasks = unique(array(row.tasks, TASK_FILE_LIMITS.tasks).map(entry));
  const blobs = unique(array(row.blobs, TASK_FILE_LIMITS.messages).map(blob));
  const byKey = new Map(blobs.map((item) => [item.key, item]));
  if (
    tasks.length === 0 ||
    blobs.reduce((sum, item) => sum + item.bytes, 0) > TASK_FILE_LIMITS.totalBlobBytes
  ) {
    return taskFileError();
  }
  for (const task of tasks) {
    for (const item of task.messages.flatMap((one) => one.attachments ?? [])) {
      if (!byKey.has(item.blobKey)) {
        taskFileError();
      }
    }
  }
  return {
    format: 'topos-task',
    version: formatVersion,
    protocol,
    exportedAt: timestamp(row.exportedAt),
    tasks,
    blobs,
  };
}
