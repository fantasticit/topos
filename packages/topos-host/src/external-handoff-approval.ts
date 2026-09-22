import { randomUUID } from 'node:crypto';
import { createServerJournal } from '@topos/core/protocol';
import { inputTaskAuthorizer, type AuthorizeTask } from '@topos/plugin-external-agent';
import type { ToposHost } from './host.js';

/** 新参与者沿用既有任务授权卡，不借用源任务的权限。 */
export function handoffAuthorizer(host: ToposHost): AuthorizeTask {
  return async (authorization) => {
    const sessionId = authorization.task.ownerSessionId;
    const authorize = inputTaskAuthorizer(async (request) => {
      const id = randomUUID();
      const journal = createServerJournal({ runId: randomUUID() });
      const answer = host.requests.parkInput(sessionId, id, request);
      host.emitFrame(sessionId, journal.request(id, request));
      host.emitStatus(sessionId, 'needs-input');
      return answer;
    });
    return authorize(authorization);
  };
}
