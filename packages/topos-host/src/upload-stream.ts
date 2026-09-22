import { randomUUID } from 'node:crypto';
import { appendFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { UPLOAD_CHUNK_BYTES } from '@topos/core/protocol';

import { failWorkspace, HostError } from './errors.js';
import type { ToposHost } from './host.js';
import { optionalString, requiredString } from './json-rpc.js';
import { copyUploadTo, uploadNameOf } from './uploads.js';

interface PendingUpload {
  readonly workspaceId: string;
  readonly directory: string;
  readonly source: string;
  readonly expectedBytes: number;
  nextIndex: number;
  bytes: number;
  busy: boolean;
  timer?: NodeJS.Timeout;
}

const uploads = new WeakMap<ToposHost, Map<string, PendingUpload>>();
const starting = new WeakMap<ToposHost, number>();
const IDLE_TIMEOUT_MS = 15 * 60 * 1000;
const MAX_PENDING_UPLOADS = 16;

function sessions(host: ToposHost): Map<string, PendingUpload> {
  let found = uploads.get(host);
  if (found === undefined) {
    found = new Map();
    uploads.set(host, found);
  }
  return found;
}

function invalid(message: string): never {
  throw new HostError('INVALID_PARAMS', message, { rpcCode: -32602 });
}

function pending(host: ToposHost, uploadId: string): PendingUpload {
  return sessions(host).get(uploadId) ?? invalid('附件上传已中断，请重新选择文件。');
}

async function cleanup(host: ToposHost, uploadId: string, session: PendingUpload): Promise<void> {
  sessions(host).delete(uploadId);
  clearTimeout(session.timer);
  await rm(session.directory, { recursive: true, force: true });
}

function renew(host: ToposHost, uploadId: string, session: PendingUpload): void {
  clearTimeout(session.timer);
  session.timer = setTimeout(() => {
    if (session.busy) {
      renew(host, uploadId, session);
      return;
    }
    void cleanup(host, uploadId, session);
  }, IDLE_TIMEOUT_MS);
  session.timer.unref();
}

/** 只建立私有临时文件；工作区内的可引用文件要等 finish 成功后才出现。 */
export async function beginUpload(
  host: ToposHost,
  workspaceId: string,
  name: string,
  size: number,
): Promise<{ uploadId: string }> {
  await host.workspaceOf(workspaceId);
  if (!Number.isSafeInteger(size) || size < 0) {
    return invalid('附件大小无效，请重新选择文件。');
  }
  const initializing = starting.get(host) ?? 0;
  if (sessions(host).size + initializing >= MAX_PENDING_UPLOADS) {
    return invalid('同时上传的附件过多，请等待当前上传完成后重试。');
  }
  const safe = uploadNameOf(name);
  if (safe === undefined) {
    return invalid('该文件名无法在本机保存，附件未上传。请重命名后重新选择。');
  }
  starting.set(host, initializing + 1);
  try {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'topos-attachment-'));
    const source = path.join(directory, safe);
    try {
      await writeFile(source, '', { flag: 'wx' });
    } catch (error) {
      await rm(directory, { recursive: true, force: true });
      throw error;
    }
    const uploadId = randomUUID();
    const session: PendingUpload = {
      workspaceId,
      directory,
      source,
      expectedBytes: size,
      nextIndex: 0,
      bytes: 0,
      busy: false,
    };
    sessions(host).set(uploadId, session);
    renew(host, uploadId, session);
    return { uploadId };
  } finally {
    starting.set(host, (starting.get(host) ?? 1) - 1);
  }
}

/** 每次只解码并追加一块；序号由宿主检查，拒绝丢块、重放与并发乱序。 */
export async function appendUpload(
  host: ToposHost,
  uploadId: string,
  index: number,
  base64Bytes: string,
): Promise<{ bytes: number }> {
  const session = pending(host, uploadId);
  if (session.busy || !Number.isInteger(index) || index !== session.nextIndex) {
    return invalid('附件分块顺序不正确，请重新上传该文件。');
  }
  if (base64Bytes.length > Math.ceil(UPLOAD_CHUNK_BYTES / 3) * 4) {
    return invalid('附件分块过大，请重新上传该文件。');
  }
  const chunk = Buffer.from(base64Bytes, 'base64');
  if (
    chunk.byteLength === 0 ||
    chunk.byteLength > UPLOAD_CHUNK_BYTES ||
    session.bytes + chunk.byteLength > session.expectedBytes ||
    chunk.toString('base64') !== base64Bytes
  ) {
    return invalid('附件分块内容无效，请重新上传该文件。');
  }
  session.busy = true;
  try {
    await appendFile(session.source, chunk);
    session.nextIndex += 1;
    session.bytes += chunk.byteLength;
    renew(host, uploadId, session);
    return { bytes: session.bytes };
  } catch (error) {
    await cleanup(host, uploadId, session);
    throw error;
  } finally {
    session.busy = false;
  }
}

/** 复用既有上传落点规则：清理临时数据后才把真实相对路径交回界面。 */
export async function finishUpload(
  host: ToposHost,
  uploadId: string,
): Promise<{ path: string; bytes: number }> {
  const session = pending(host, uploadId);
  if (session.busy) {
    return invalid('附件仍在上传，请稍后重试。');
  }
  session.busy = true;
  try {
    if (session.bytes !== session.expectedBytes) {
      return invalid('附件内容不完整，请重新上传该文件。');
    }
    const workspace = await host.workspaceOf(session.workspaceId);
    const saved = await copyUploadTo(
      workspace.scope.root,
      session.source,
      host.process.pathResolver,
    );
    return saved ?? invalid('该文件名无法在本机保存，附件未上传。请重命名后重新选择。');
  } finally {
    await cleanup(host, uploadId, session);
  }
}

export async function abortUpload(host: ToposHost, uploadId: string): Promise<void> {
  const session = pending(host, uploadId);
  if (session.busy) {
    return invalid('附件仍在上传，请稍后重试。');
  }
  await cleanup(host, uploadId, session);
}

/** 宿主关闭时清理未完成上传；连接意外中断则由闲置计时器兜底。 */
export function disposeUploads(host: ToposHost): void {
  for (const [uploadId, session] of sessions(host)) {
    void cleanup(host, uploadId, session);
  }
}

/** 上传控制方法与会话实现同住，控制面只需装配这一组。 */
export const uploadStreamMethods: Record<
  string,
  (host: ToposHost, params: Record<string, unknown>) => Promise<unknown>
> = {
  'workspace.upload.begin': (host, params) =>
    beginUpload(
      host,
      optionalString(params, 'workspaceId') ?? host.selectedWorkspaceId ?? failWorkspace(),
      requiredString(params, 'name'),
      params.size as number,
    ),
  'workspace.upload.append': (host, params) =>
    appendUpload(
      host,
      requiredString(params, 'uploadId'),
      params.index as number,
      requiredString(params, 'bytes'),
    ),
  'workspace.upload.finish': (host, params) =>
    finishUpload(host, requiredString(params, 'uploadId')),
  'workspace.upload.abort': (host, params) => abortUpload(host, requiredString(params, 'uploadId')),
};
