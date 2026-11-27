import { asRecord, ControlError, requiredString } from '@topos/core/plugin-control';
import { MAX_DOCUMENT_BYTES, readResourceBytes, safeRelative } from './document-files.js';
import {
  assertLive,
  hashOf,
  exclusive,
  readerKey,
  readRecord,
  type LibraryAccess,
} from './library-storage.js';
import { resolveResource, resourceRef } from './resource-ref.js';

async function readerReply(state: Record<string, unknown>, root: string, file: string) {
  const reply = { ...state };
  delete reply.version;
  if (state.draft !== undefined) {
    const draft = asRecord(state.draft, '已保存草稿');
    const current = await readResourceBytes(root, file);
    let recovery = 'unavailable';
    if (current !== null && typeof draft.body === 'string') {
      const revision = hashOf(current);
      recovery = revision === draft.baseRevision ? 'restorable' : 'conflict';
      if (revision === hashOf(draft.body)) {
        recovery = 'saved';
      }
    }
    reply.draft = { ...draft, recovery };
  }
  return reply;
}

export async function handleReaderState(
  access: LibraryAccess,
  method: string,
  params: Record<string, unknown>,
) {
  const resource = resourceRef(params.resource);
  const resolved = await resolveResource(access, resource);
  const file = safeRelative(
    params.path === undefined ? resolved.main : requiredString(params, 'path'),
  );
  const key = readerKey(access, [resource, file]);
  return exclusive(access, key, async () => {
    const state = (await readRecord(access, key)) ?? { version: 1 };
    if (method === 'skill.reader.get') {
      return readerReply(state, resolved.root, file);
    }
    if (method === 'skill.reader.discard') {
      delete state.draft;
    }
    if (params.draft !== undefined) {
      const draft = asRecord(params.draft, '编辑草稿');
      if (
        !resolved.editable ||
        file !== resolved.main ||
        typeof draft.body !== 'string' ||
        Buffer.byteLength(draft.body) > MAX_DOCUMENT_BYTES ||
        typeof draft.baseRevision !== 'string'
      ) {
        throw new ControlError(
          'INVALID_PARAMS',
          '草稿内容或文件范围无效。请重新打开主正文后重试。',
        );
      }
      state.draft = { baseRevision: draft.baseRevision, body: draft.body, updatedAt: Date.now() };
    }
    if (params.position !== undefined) {
      const position = asRecord(params.position, '阅读位置');
      if (
        !Number.isSafeInteger(position.offset) ||
        Number(position.offset) < 0 ||
        typeof position.revision !== 'string' ||
        (position.anchor !== undefined && typeof position.anchor !== 'string')
      ) {
        throw new ControlError('INVALID_PARAMS', '阅读位置无效。请重新打开文档后重试。');
      }
      state.position = {
        revision: position.revision,
        offset: position.offset,
        ...(position.anchor === undefined ? {} : { anchor: position.anchor }),
      };
    }
    assertLive(access);
    await access.runtime.docs.write(key, JSON.stringify(state));
    return { saved: true };
  });
}
