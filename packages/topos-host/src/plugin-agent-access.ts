import { projectInputOutcome, type PluginAgentAccess } from '@topos/plugin-node-api';

import type { ToposHost } from './host.js';
import { selectSessionSummon } from './plugin-platform.js';
import { readSessionLog } from './session-logs.js';
import { USER_STOP_REASON } from './session-table.js';
import { readInputTerminals } from './input-terminals.js';

/** 把宿主内部队列、请求池和信封广播收窄成插件可用的通用 agent 端口。 */
export function createPluginAgentAccess(host: ToposHost): PluginAgentAccess {
  const access: PluginAgentAccess = {
    readTerminals: (query) => readInputTerminals(host, query),
    session: (sessionId) => {
      const session = host.sessions.get(sessionId);
      return session === undefined
        ? undefined
        : { ...session, hasPendingInput: host.sessions.hasBacklog(sessionId) };
    },
    async createSession(sessionId, workspaceId): Promise<void> {
      await host.createSession(sessionId, workspaceId);
    },
    submit: ({ sessionId, text, sandboxMode, modelProfileId, preapproval, inputId }) =>
      host.submit(
        sessionId,
        text,
        sandboxMode,
        modelProfileId,
        preapproval,
        inputId,
        undefined,
        undefined,
        true,
      ),
    selectSummon: (workspaceId, sessionId, summon) =>
      selectSessionSummon(host, workspaceId, sessionId, summon),
    async readInputOutcome(workspaceId, sessionId, inputId) {
      const records = await readSessionLog(host, workspaceId, sessionId);
      return projectInputOutcome(
        records.map((record) => record.value),
        inputId,
        { failureText: '任务未完成，请在应用中查看运行记录。' },
      );
    },
    listPending: (sessionId) => host.requests.list(sessionId),
    pending: (id) => host.requests.get(id),
    answer: (sessionId, id, answer) => host.answerRequest(sessionId, id, answer),
    cancel(sessionId) {
      host.abortCurrentRun(sessionId, USER_STOP_REASON);
      host.requests.dropSession(sessionId);
    },
    subscribe: (listener) => host.onEnvelope(listener),
  };
  return Object.freeze(access);
}
