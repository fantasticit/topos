import { userDataDocKey } from '@topos/core';
import { ControlError, requiredString } from '@topos/core/plugin-control';
import { controlContribution, scopedDocuments } from '@topos/plugin-node-api';
export const WORKSHOP_METHODS = [
  'document-draft.list',
  'document-draft.read',
  'document-draft.save',
  'document-draft.generate',
  'document-draft.publish',
  'document-draft.preview',
] as const;
export const WORKSHOP_MODEL_SLOT = 'document-generation';
interface Draft {
  workspaceId: string;
  format: 'markdown' | 'html';
  body: string;
  name: string;
  publication?:
    { requestId: string; state: 'publishing' | 'published'; receipt?: unknown } | undefined;
}
function draftFrom(workspaceId: string, p: Record<string, unknown>): Draft {
  const body = typeof p.body === 'string' ? p.body : '';
  const format = p.format;
  const name = requiredString(p, 'name');
  if (
    !['markdown', 'html'].includes(String(format)) ||
    Buffer.byteLength(body) > 1024 * 1024 ||
    !/^[^/\\]+\.(?:md|html)$/u.test(name)
  ) {
    throw new ControlError('INVALID_PARAMS', '文档格式、名称或内容无效，请检查后重试。');
  }
  return { workspaceId, format: format as Draft['format'], body, name };
}
export const workshopControl = controlContribution(
  WORKSHOP_METHODS,
  async (c, method, p) => {
    const workspaceId = requiredString(p, 'workspaceId');
    if (c.workspace === undefined) {
      throw new ControlError('WORKSPACE_UNAVAILABLE', '工作区不可访问，请重新选择。');
    }
    await c.workspace.rootOf(workspaceId);
    const store = scopedDocuments<Draft>(c, 'document-workshop');
    if (method === 'document-draft.list') {
      return (await store.list()).filter((one) => one.document.value.workspaceId === workspaceId);
    }
    const id = requiredString(p, 'id');
    if (method === 'document-draft.save') {
      const draft = draftFrom(workspaceId, p);
      const before = await store.read(id);
      if (before !== null && before.value.workspaceId !== workspaceId) {
        throw new ControlError('ACCESS_DENIED', '草稿不属于当前工作区。');
      }
      return store.write(id, Number(p.expectedRevision), draft);
    }
    const record = await store.read(id);
    if (record === null || record.value.workspaceId !== workspaceId) {
      throw new ControlError('NOT_FOUND', '文档草稿不可访问，请重新打开。');
    }
    if (method === 'document-draft.read') {
      return record;
    }
    if (method === 'document-draft.preview') {
      return {
        available: false,
        reason: 'unsupported-source-format',
        source: record.value.body,
        format: record.value.format,
        revision: record.revision,
      };
    }
    if (method === 'document-draft.generate') {
      if (c.completePrompt === undefined) {
        throw new ControlError('MODEL_UNAVAILABLE', '生成模型不可用，请先配置。');
      }
      const body = await c.completePrompt(
        WORKSHOP_MODEL_SLOT,
        `只根据以下明确来源生成 ${record.value.format} 文档正文，不调用工具：\n${JSON.stringify(
          record.value.body,
        )}\n用户要求：${requiredString(p, 'instruction')}`,
        c.signal,
      );
      if (Buffer.byteLength(body) > 1024 * 1024) {
        throw new ControlError('LIMIT_EXCEEDED', '生成内容过大，原草稿已保留。');
      }
      return store.write(id, record.revision, { ...record.value, body, publication: undefined });
    }
    if (
      method !== 'document-draft.publish' ||
      c.workspace.saveFile === undefined ||
      c.runtime?.docs.runExclusive === undefined
    ) {
      throw new ControlError('CAPABILITY_UNAVAILABLE', '工作区保存能力不可用，草稿仍已保留。');
    }
    const requestId = requiredString(p, 'requestId');
    return c.runtime.docs.runExclusive(
      userDataDocKey(c.userId!, 'document-workshop', `publish-locks/${id}.json`),
      async () => {
        const latest = (await store.read(id))!;
        if (latest.value.publication?.requestId === requestId) {
          if (latest.value.publication.state === 'published') {
            return latest.value.publication.receipt;
          }
          throw new ControlError(
            'RESULT_UNKNOWN',
            '上次文件保存尚未确认，请先检查工作区文件，避免重复保存。',
          );
        }
        if (latest.revision !== p.expectedRevision) {
          throw new ControlError('REVISION_CONFLICT', '草稿已变化，请重新审阅后保存。');
        }
        const reserved = await store.write(id, latest.revision, {
          ...latest.value,
          publication: { requestId, state: 'publishing' },
        });
        c.signal?.throwIfAborted();
        const receipt = await c.workspace!.saveFile!(
          workspaceId,
          latest.value.name,
          Buffer.from(latest.value.body).toString('base64'),
        );
        await store.write(id, reserved.revision, {
          ...latest.value,
          publication: { requestId, state: 'published', receipt },
        });
        return receipt;
      },
    );
  },
  { dataScope: 'user' },
);
