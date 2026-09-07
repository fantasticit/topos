import { workspacePrefix, scopeKey } from './scope.js';
import type { SessionLog } from '@topos/core';
import {
  modelVisibleKeys,
  registerModelVisibleEvent,
  type ExtensionEvent,
  type Projection,
} from '@topos/core/extension';
import type { ExternalManager } from './task-manager.js';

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

export function registerExternalProjection(): void {
  if (!modelVisibleKeys().includes(EXTERNAL_RESULT_EVENT)) {
    registerModelVisibleEvent(EXTERNAL_RESULT_EVENT, projectExternalResult);
  }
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
