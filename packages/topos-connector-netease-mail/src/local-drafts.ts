import { ControlError, requiredString } from '@topos/core/plugin-control';
import { controlContribution, scopedDocuments } from '@topos/plugin-node-api';
export const LOCAL_MAIL_METHODS = [
  'mail-draft.list',
  'mail-draft.read',
  'mail-draft.save',
  'mail-draft.availability',
] as const;
interface Draft {
  workspaceId: string;
  to: string;
  subject: string;
  body: string;
  state: 'local-draft';
}
export const localMailControl = controlContribution(
  LOCAL_MAIL_METHODS,
  async (c, method, p) => {
    if (method === 'mail-draft.availability') {
      return { state: 'unconnected', localDrafts: true, send: false };
    }
    const workspaceId = requiredString(p, 'workspaceId');
    if (c.workspace === undefined) {
      throw new ControlError('WORKSPACE_UNAVAILABLE', '工作区不可用，请重新选择。');
    }
    await c.workspace.rootOf(workspaceId);
    const store = scopedDocuments<Draft>(c, 'mail-local-drafts');
    if (method === 'mail-draft.list') {
      return (await store.list()).filter((x) => x.document.value.workspaceId === workspaceId);
    }
    const id = requiredString(p, 'id');
    const previous = await store.read(id);
    if (previous !== null && previous.value.workspaceId !== workspaceId) {
      throw new ControlError('ACCESS_DENIED', '草稿不属于当前工作区。');
    }
    if (method === 'mail-draft.read') {
      return previous;
    }
    if (method !== 'mail-draft.save') {
      throw new ControlError('UNKNOWN_METHOD', '当前草稿操作不可用。');
    }
    const body = typeof p.body === 'string' ? p.body : '';
    const subject = typeof p.subject === 'string' ? p.subject : '';
    const to = typeof p.to === 'string' ? p.to : '';
    if (
      Buffer.byteLength(body) > 1024 * 1024 ||
      subject.length > 998 ||
      /[\r\n]/u.test(to + subject)
    ) {
      throw new ControlError('INVALID_PARAMS', '草稿内容或标题无效，请检查后重试。');
    }
    return store.write(id, Number(p.expectedRevision), {
      workspaceId,
      body,
      subject,
      to,
      state: 'local-draft',
    });
  },
  { dataScope: 'user' },
);
