import { restoreOwnedSession } from './persistent-sessions.js';
import { projectInputOutcome, type PluginAgentAccess } from '@topos/plugin-node-api';

import type { ToposHost } from './host.js';
import { selectSessionSummon } from './plugin-platform.js';
import { readSessionLog } from './session-logs.js';
import { sessionToolCatalog } from './session-tool-catalog.js';
import { initializeSession, claimSessionOwnership } from './session-initialization.js';
import { USER_STOP_REASON } from './session-table.js';
import { readInputTerminals } from './input-terminals.js';

export type UnownedPluginAgentAccess = Omit<
  PluginAgentAccess,
  'initializeSession' | 'restoreSession'
>;

export function createPluginAgentAccess(host: ToposHost): UnownedPluginAgentAccess;
export function createPluginAgentAccess(host: ToposHost, owner: string): PluginAgentAccess;
export function createPluginAgentAccess(
  host: ToposHost,
  owner: string | undefined,
): PluginAgentAccess | UnownedPluginAgentAccess;

/** 把宿主内部队列、请求池和信封广播收窄成插件可用的通用 agent 端口。 */
export function createPluginAgentAccess(host: ToposHost, owner?: string): PluginAgentAccess {
  const access: PluginAgentAccess = {
    sessionSummary: async (workspaceId, sessionId) => {
      const records = await readSessionLog(host, workspaceId, sessionId);
      const last = [...records]
        .reverse()
        .find((one) => one.value.type === 'user.message' || one.value.type === 'assistant.message');
      const event = last?.value as { text?: string; at?: number } | undefined;
      return { text: event?.text, at: event?.at };
    },
    listTools: (workspaceId) => sessionToolCatalog(host, workspaceId),
    ...(owner === undefined
      ? {}
      : {
          restoreSession: (id: string, workspace: string) =>
            restoreOwnedSession(host, owner, id, workspace),
          initializeSession: (
            id: string,
            workspace: string,
            input: Parameters<typeof initializeSession>[4],
          ) => initializeSession(host, owner, id, workspace, input),
        }),
    readTerminals: (query) => readInputTerminals(host, query),
    session: (sessionId) => {
      const session = host.sessions.get(sessionId);
      return session === undefined
        ? undefined
        : { ...session, hasPendingInput: host.sessions.hasBacklog(sessionId) };
    },
    async createSession(sessionId, workspaceId): Promise<void> {
      if (owner === undefined) {
        await host.createSession(sessionId, workspaceId);
        return;
      }
      await host.createSession(sessionId, workspaceId, async () => {
        await claimSessionOwnership(host, owner, workspaceId, sessionId);
      });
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
