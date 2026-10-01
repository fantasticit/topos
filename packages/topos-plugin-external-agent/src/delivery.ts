import { workspacePrefix, scopeKey } from './scope.js';
import type { SessionLog } from '@topos/core';
import {
  registerExtensionReplayPayload,
  modelVisibleKeys,
  registerModelVisibleEvent,
  type ExtensionEvent,
  type Projection,
} from '@topos/core/extension';
import { EXTERNAL_MESSAGE_EVENT } from './conversation-message.js';
import type { ExternalManager } from './task-manager.js';
import type { ExternalTask } from './task-types.js';

/**
 * **这条任务的结论要不要进派活方的对话收件箱。**
 *
 * 收件箱是「用户 `@` 出来的那条路把结论送回他自己的对话」的专用通道：
 * `deliverExternalInbox` 会把整个收件箱读空、写进那条会话的日志、然后删掉那份 doc。
 *
 * 团队成员的结论**只走黑板**（`plugin-team/src/member.ts` 文件头那条裁决），经过收件箱
 * 的唯一效果是被别人读空——实测：结论 2469 与 2839 字，30–40 毫秒后团队看板上写的是
 * 「没有交回结论，请确认已完成登录」。因此这类任务一个字都不往那儿投。
 */
export function deliversToOwnerInbox(task: Pick<ExternalTask, 'origin'>): boolean {
  return task.origin !== 'member';
}

export const EXTERNAL_RESULT_EVENT = 'topos.external-agent.result';
export function projectExternalResult(event: ExtensionEvent): Projection {
  return {
    kind: 'message',
    role: 'user',
    content: [
      { kind: 'text', text: typeof event.payload.text === 'string' ? event.payload.text : '' },
    ],
  };
}

let replayPayloadsRegistered = false;

function registerExternalReplayPayloads(): void {
  if (replayPayloadsRegistered) {
    return;
  }
  const replayText = (event: ExtensionEvent) => {
    const text = event.payload.text;
    return typeof text === 'string' ? { text } : undefined;
  };
  registerExtensionReplayPayload(EXTERNAL_MESSAGE_EVENT, replayText);
  registerExtensionReplayPayload(EXTERNAL_RESULT_EVENT, replayText);
  replayPayloadsRegistered = true;
}

export function registerExternalProjection(): void {
  if (!modelVisibleKeys().includes(EXTERNAL_MESSAGE_EVENT)) {
    registerModelVisibleEvent(EXTERNAL_MESSAGE_EVENT, projectExternalResult);
  }
  if (!modelVisibleKeys().includes(EXTERNAL_RESULT_EVENT)) {
    registerModelVisibleEvent(EXTERNAL_RESULT_EVENT, projectExternalResult);
  }
  registerExternalReplayPayloads();
}

export async function deliverExternalInbox(
  manager: ExternalManager,
  log: SessionLog,
  workspaceId: string,
): Promise<void> {
  const docs = manager.options.docs;
  if (docs.runExclusive === undefined) {
    throw new Error('结果投递需要互斥存储。');
  }
  await docs.runExclusive(
    `${workspacePrefix({ userId: manager.options.userId, workspaceId })}/delivery/${scopeKey(log.sessionId)}.json`,
    async () => {
      const pending = await manager.inbox(log.sessionId, workspaceId);
      if (pending.length === 0) {
        return;
      }
      const delivered = new Set(
        (await log.records()).flatMap(({ value }) =>
          value.type === 'extension' && value.extType === EXTERNAL_RESULT_EVENT
            ? [value.payload.instructionId]
            : [],
        ),
      );
      for (const entry of pending) {
        if (!delivered.has(entry.instructionId)) {
          await log.append([
            { type: 'extension', extType: EXTERNAL_RESULT_EVENT, at: Date.now(), payload: entry },
          ]);
        }
        if (typeof entry.key === 'string') {
          await docs.delete(entry.key);
        }
      }
    },
  );
}
