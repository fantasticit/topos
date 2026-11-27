import { randomUUID } from 'node:crypto';
import { appendFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { UPLOAD_CHUNK_BYTES } from '@topos/core';
import { ControlError, requiredString } from '@topos/core/plugin-control';
import type { PluginControlContext } from '@topos/plugin-node-api';

import { ARCHIVE_SUFFIXES, isArchiveFile } from './archive-name.js';
import { MAX_SKILL_ARCHIVE_BYTES } from './archive-upload-limits.js';
import { installSkills } from './install.js';
import { userSkillsDirOf } from './user-skills.js';
import { previewUploadedArchive } from './import-archive-preview.js';

export const ARCHIVE_UPLOAD_METHODS = [
  'skill.archive-upload.begin',
  'skill.archive-upload.append',
  'skill.archive-upload.finish',
  'skill.archive-upload.preview',
  'skill.archive-upload.abort',
] as const;

const STAGING_PREFIX = 'topos-skill-upload-';
const SESSION_TIMEOUT_MS = 10 * 60_000;
const MAX_ACTIVE_UPLOADS = 16;
const UNSAFE_NAME_CHARS = '<>:"|?*{}';

interface UploadSession {
  readonly home: string;
  readonly userId: string;
  readonly name: string;
  readonly force: boolean;
  readonly expected: number;
  readonly dir: string;
  readonly file: string;
  uploaded: number;
  nextIndex: number;
  busy: boolean;
  cancelled: boolean;
  controller: AbortController;
  pendingOperation: Promise<unknown> | undefined;
  timer?: ReturnType<typeof setTimeout>;
}

const sessions = new Map<string, UploadSession>();
let initializing = 0;

/** 客户端文件名不能成为路径；兼容 Windows 与 POSIX 上传名。 */
export function uploadNameOf(raw: string): string | undefined {
  const base = path.posix.basename(raw.replaceAll('\\', '/')).trim();
  if (base === '' || base === '.' || base === '..') {
    return undefined;
  }
  const safe = [...base]
    .map((character) => {
      const code = character.codePointAt(0) ?? 0;
      return code < 0x20 || code === 0x7f || UNSAFE_NAME_CHARS.includes(character)
        ? '_'
        : character;
    })
    .join('');
  return safe === '' ? undefined : safe;
}

function archiveName(params: Record<string, unknown>): string {
  const safe = uploadNameOf(requiredString(params, 'name'));
  if (safe === undefined) {
    throw new ControlError('INVALID_PARAMS', '该文件名无法在本机保存，请重命名后重试。', {
      rpcCode: -32602,
    });
  }
  if (!isArchiveFile(safe)) {
    throw new ControlError(
      'INVALID_PARAMS',
      `${safe} 不是受支持的压缩包格式：仅支持 ${ARCHIVE_SUFFIXES.join(' / ')}。`,
      { rpcCode: -32602 },
    );
  }
  return safe;
}

function expectedSize(params: Record<string, unknown>): number {
  const size = params.size;
  if (
    typeof size !== 'number' ||
    !Number.isSafeInteger(size) ||
    size < 1 ||
    size > MAX_SKILL_ARCHIVE_BYTES
  ) {
    throw new ControlError(
      'INVALID_PARAMS',
      '压缩包大小无效或超过 256 MB 上限。请选择较小的压缩包后重试。',
      { rpcCode: -32602 },
    );
  }
  return size;
}

async function dispose(uploadId: string, session: UploadSession): Promise<void> {
  sessions.delete(uploadId);
  clearTimeout(session.timer);
  await rm(session.dir, { recursive: true, force: true });
}

function refresh(uploadId: string, session: UploadSession): void {
  clearTimeout(session.timer);
  session.timer = setTimeout(() => {
    if (!session.busy) {
      void dispose(uploadId, session).catch(() => undefined);
    } else {
      refresh(uploadId, session);
    }
  }, SESSION_TIMEOUT_MS);
  session.timer.unref();
}

function ownedSession(
  context: PluginControlContext,
  params: Record<string, unknown>,
  allowBusy = false,
): {
  readonly uploadId: string;
  readonly session: UploadSession;
} {
  const uploadId = requiredString(params, 'uploadId');
  const session = sessions.get(uploadId);
  if (
    session === undefined ||
    session.home !== context.home ||
    session.userId !== (context.userId ?? 'local')
  ) {
    throw new ControlError('INVALID_PARAMS', '上传会话不存在或已过期，请重新选择压缩包。', {
      rpcCode: -32602,
    });
  }
  if (session.cancelled || (session.busy && !allowBusy)) {
    throw new ControlError('INVALID_PARAMS', '上一个上传操作仍在进行，请稍后重试。', {
      rpcCode: -32602,
    });
  }
  return { uploadId, session };
}

async function begin(context: PluginControlContext, params: Record<string, unknown>) {
  const name = archiveName(params);
  const expected = expectedSize(params);
  if (sessions.size + initializing >= MAX_ACTIVE_UPLOADS) {
    throw new ControlError('UPLOAD_BUSY', '同时上传的文件过多，请稍后重试。');
  }
  initializing += 1;
  let dir: string;
  try {
    dir = await mkdtemp(path.join(tmpdir(), STAGING_PREFIX));
  } finally {
    initializing -= 1;
  }
  const uploadId = randomUUID();
  const session: UploadSession = {
    home: context.home,
    userId: context.userId ?? 'local',
    name,
    force: params.force === true,
    expected,
    dir,
    file: path.join(dir, name),
    uploaded: 0,
    nextIndex: 0,
    busy: false,
    cancelled: false,
    controller: new AbortController(),
    pendingOperation: undefined,
  };
  sessions.set(uploadId, session);
  refresh(uploadId, session);
  return { uploadId };
}

function decodedChunk(params: Record<string, unknown>): Buffer {
  const encoded = requiredString(params, 'bytes');
  if (
    encoded.length > Math.ceil(UPLOAD_CHUNK_BYTES / 3) * 4 ||
    !/^[A-Za-z0-9+/]*={0,2}$/u.test(encoded)
  ) {
    throw new ControlError('INVALID_PARAMS', '上传分块无效，请重新安装。', { rpcCode: -32602 });
  }
  const bytes = Buffer.from(encoded, 'base64');
  if (
    bytes.length === 0 ||
    bytes.length > UPLOAD_CHUNK_BYTES ||
    bytes.toString('base64') !== encoded
  ) {
    throw new ControlError('INVALID_PARAMS', '上传分块无效，请重新安装。', { rpcCode: -32602 });
  }
  return bytes;
}

async function append(context: PluginControlContext, params: Record<string, unknown>) {
  const { uploadId, session } = ownedSession(context, params);
  const index = params.index;
  const bytes = decodedChunk(params);
  if (index !== session.nextIndex || session.uploaded + bytes.length > session.expected) {
    throw new ControlError('INVALID_PARAMS', '上传分块顺序或大小不正确，请重新安装。', {
      rpcCode: -32602,
    });
  }
  session.busy = true;
  try {
    const pendingWrite = appendFile(session.file, bytes);
    session.pendingOperation = pendingWrite;
    await pendingWrite;
    session.uploaded += bytes.length;
    session.nextIndex += 1;
    refresh(uploadId, session);
    return { uploadedBytes: session.uploaded };
  } finally {
    session.pendingOperation = undefined;
    session.busy = false;
  }
}

async function finish(
  context: PluginControlContext,
  params: Record<string, unknown>,
  previewOnly = false,
) {
  const { uploadId, session } = ownedSession(context, params);
  if (session.uploaded !== session.expected) {
    throw new ControlError('INVALID_PARAMS', '压缩包尚未上传完整，请重试。', { rpcCode: -32602 });
  }
  session.busy = true;
  try {
    const signals = [session.controller.signal];
    if (context.signal !== undefined) {
      signals.push(context.signal);
    }
    const installation = previewOnly
      ? previewUploadedArchive(
          { ...context, signal: AbortSignal.any(signals) },
          session.file,
          session.name,
        )
      : installSkills({
          source: session.file,
          force: session.force,
          skillsDir: userSkillsDirOf(
            { home: context.home, layout: context.runtime?.layout },
            context.userId,
          ),
        }).then((installed) => ({ installed }));
    session.pendingOperation = installation;
    return await installation;
  } finally {
    session.pendingOperation = undefined;
    await dispose(uploadId, session);
  }
}

async function abort(context: PluginControlContext, params: Record<string, unknown>) {
  const { uploadId, session } = ownedSession(context, params, true);
  session.cancelled = true;
  session.controller.abort();
  try {
    await session.pendingOperation?.catch(() => undefined);
  } finally {
    await dispose(uploadId, session);
  }
  return { aborted: true };
}

export async function handleArchiveUpload(
  context: PluginControlContext,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  if (method === 'skill.archive-upload.begin') {
    return begin(context, params);
  }
  if (method === 'skill.archive-upload.append') {
    return append(context, params);
  }
  if (method === 'skill.archive-upload.finish') {
    return finish(context, params);
  }
  if (method === 'skill.archive-upload.preview') {
    return finish(context, params, true);
  }
  if (method === 'skill.archive-upload.abort') {
    return abort(context, params);
  }
  throw new ControlError('UNKNOWN_METHOD', `未知方法 ${method}`, { rpcCode: -32601 });
}
