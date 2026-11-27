import { ControlError, requiredString } from '@topos/core/plugin-control';
import {
  listResourceFiles,
  readResourceBytes,
  resourceFile,
  MAX_DOCUMENT_BYTES,
} from './document-files.js';
import {
  assertLive,
  exclusive,
  hashOf,
  libraryKey,
  type LibraryAccess,
} from './library-storage.js';
import { resolveResource, resourceRef } from './resource-ref.js';

export async function readDocument(access: LibraryAccess, params: Record<string, unknown>) {
  const resolved = await resolveResource(access, resourceRef(params.resource));
  const file = params.path === undefined ? resolved.main : requiredString(params, 'path');
  const editable = resolved.editable && file === resolved.main;
  const bytes = await readResourceBytes(resolved.root, file);
  if (bytes === null) {
    return { path: file, editable: false, unavailable: 'too-large' };
  }
  const revision = hashOf(bytes);
  let body: string;
  try {
    body = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    if (body.includes('\0')) {
      throw new Error('binary');
    }
  } catch {
    return { path: file, revision, editable: false, unavailable: 'binary' };
  }
  assertLive(access);
  return { resource: resolved.resource, path: file, revision, body, editable };
}

export async function listDocuments(access: LibraryAccess, params: Record<string, unknown>) {
  const resolved = await resolveResource(access, resourceRef(params.resource));
  const listed = await listResourceFiles(resolved.root);
  assertLive(access);
  return { resource: resolved.resource, main: resolved.main, ...listed };
}

export async function writeDocument(access: LibraryAccess, params: Record<string, unknown>) {
  const resource = resourceRef(params.resource);
  const key = libraryKey(access, `document-locks/${hashOf(JSON.stringify(resource))}.json`);
  return exclusive(access, key, async () => {
    const before = await readDocument(access, params);
    if (!before.editable) {
      throw new ControlError(
        'SKILL_READ_ONLY',
        '该文件仅支持阅读。请编辑本地主正文，或先创建本地副本。',
      );
    }
    if (before.revision !== requiredString(params, 'baseRevision')) {
      throw new ControlError(
        'SKILL_REVISION_CONFLICT',
        '文件在编辑期间已变更。请保留草稿并重新读取后合并。',
      );
    }
    if (typeof params.body !== 'string' || Buffer.byteLength(params.body) > MAX_DOCUMENT_BYTES) {
      throw new ControlError('INVALID_PARAMS', '编辑内容无效或超过 1 MB。请减少内容后重试。');
    }
    const resolved = await resolveResource(access, resource);
    const target = await resourceFile(resolved.root, before.path);
    assertLive(access);
    await access.runtime.docs.write(target, params.body);
    return { path: before.path, revision: hashOf(params.body), saved: true };
  });
}
