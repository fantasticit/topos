import { createHash } from 'node:crypto';
import { derivedSessionIdOf } from '@topos/core/protocol';
import { ControlError, requiredString } from '@topos/core/plugin-control';
import {
  controlContribution,
  scopedDocuments,
  type PluginControlContext,
} from '@topos/plugin-node-api';
export const INQUIRY_METHODS = [
  'inquiry.list',
  'inquiry.create',
  'inquiry.read',
  'inquiry.cancel',
  'inquiry.return-reference',
] as const;
interface Inquiry {
  workspaceId: string;
  parentSessionId: string;
  sessionId: string;
  sourceText: string;
  sourceDigest: string;
  question: string;
  inputId: string;
  state: 'creating' | 'submitted' | 'cancelled' | 'failed';
}
const digest = (text: string) => createHash('sha256').update(text).digest('hex');
async function listInquiries(
  c: PluginControlContext,
  workspaceId: string,
  p: Record<string, unknown>,
) {
  const parentSessionId = requiredString(p, 'parentSessionId');
  if (!(await c.sessions?.exists?.(workspaceId, parentSessionId))) {
    throw new ControlError('SOURCE_UNAVAILABLE', '来源任务不可访问。');
  }
  return (await scopedDocuments<Inquiry>(c, 'side-inquiry').list()).filter(
    (one) =>
      one.document.value.workspaceId === workspaceId &&
      one.document.value.parentSessionId === parentSessionId,
  );
}
export function createInquiryControl() {
  return controlContribution(
    INQUIRY_METHODS,
    async (c, method, p) => {
      const store = scopedDocuments<Inquiry>(c, 'side-inquiry');
      const workspaceId = requiredString(p, 'workspaceId');
      if (method === 'inquiry.list') {
        return listInquiries(c, workspaceId, p);
      }
      if (method === 'inquiry.create') {
        const parentSessionId = requiredString(p, 'parentSessionId');
        if (
          !(await c.sessions?.exists?.(workspaceId, parentSessionId)) ||
          c.agent === undefined ||
          c.models === undefined
        ) {
          throw new ControlError(
            'INQUIRY_UNAVAILABLE',
            '任务或追问能力不可用，请检查模型与任务后重试。',
          );
        }
        const sourceText = requiredString(p, 'sourceText');
        const question = requiredString(p, 'question');
        if (Buffer.byteLength(sourceText + question) > 512 * 1024) {
          throw new ControlError('LIMIT_EXCEEDED', '追问来源过大，请减少选择范围。');
        }
        const id = digest(`${workspaceId}\0${parentSessionId}\0${requiredString(p, 'requestId')}`);
        const before = await store.read(id);
        if (before !== null) {
          return { id, ...before.value };
        }
        await c.models.require();
        const sessionId = derivedSessionIdOf(parentSessionId, 'inquiry', id.slice(0, 12));
        const value: Inquiry = {
          workspaceId,
          parentSessionId,
          sessionId,
          sourceText,
          sourceDigest: digest(sourceText),
          question,
          inputId: `inquiry:${id}`,
          state: 'creating',
        };
        await store.write(id, 0, value);
        try {
          c.signal?.throwIfAborted();
          await c.agent.createSession(sessionId, workspaceId);
          await c.agent.submit({
            sessionId,
            text: `以下为用户明确选定的追问来源：\n${JSON.stringify(sourceText)}\n问题：${
              question
            }`,
            sandboxMode: 'read-only',
            inputId: value.inputId,
          });
          await store.write(id, 1, { ...value, state: 'submitted' });
          return { id, ...value, state: 'submitted' };
        } catch (error) {
          c.agent.cancel(sessionId);
          await store.write(id, 1, { ...value, state: 'failed' });
          throw error;
        }
      }
      const id = requiredString(p, 'id');
      const record = await store.read(id);
      if (record === null || record.value.workspaceId !== workspaceId) {
        throw new ControlError('NOT_FOUND', '追问不属于当前工作区，请重新打开。');
      }
      const value = record.value;
      if (!(await c.sessions?.exists?.(workspaceId, value.parentSessionId))) {
        throw new ControlError('SOURCE_UNAVAILABLE', '来源任务不可访问，请先恢复来源任务。');
      }
      if (method === 'inquiry.cancel') {
        c.agent?.cancel(value.sessionId);
        await store.write(id, record.revision, { ...value, state: 'cancelled' });
        return { id, state: 'cancelled' };
      }
      const outcome = await c.agent?.readInputOutcome(workspaceId, value.sessionId, value.inputId);
      if (method === 'inquiry.read') {
        return { id, ...record, outcome };
      }
      if (
        method !== 'inquiry.return-reference' ||
        outcome?.settled !== true ||
        outcome.status !== 'succeeded'
      ) {
        throw new ControlError('RESULT_UNAVAILABLE', '追问尚未产生可引用结果，请完成后重试。');
      }
      return {
        referenceId: id,
        targetSessionId: value.parentSessionId,
        sourceSessionId: value.sessionId,
        text: outcome.text,
        draftOnly: true,
      };
    },
    { dataScope: 'user' },
  );
}
