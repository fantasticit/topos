import { assistantStore, legacyAssistantId } from './assistant-store.js';
import { createConnectorStore } from './store.js';
import type { ConnectorDocumentStore } from './types.js';
import { sessionPolicyContribution } from '@topos/plugin-node-api';

export const ASSISTANT_SESSION_POLICY = 'assistant-channels.sessions';

export interface AssistantPolicyContext {
  readonly docs: ConnectorDocumentStore;
  readonly userId: string;
  readonly workspaceIdOf: (sessionId: string) => string | undefined;
}

/** 所有提交共用的助理策略检查，避免本地入口与远程入口产生不同权限。 */
export async function assistantPolicyFor(context: AssistantPolicyContext, sessionId: string) {
  if (!sessionId.startsWith('assistant-') && !sessionId.startsWith('connector-')) {
    return undefined;
  }
  const profiles = await assistantStore(context.docs, context.userId).list();
  let profile = profiles.find((one) => one.sessionId === sessionId);
  if (profile === undefined && sessionId.startsWith('connector-')) {
    const channels = await createConnectorStore(context.docs, context.userId).read();
    const binding = channels.bindings.find((one) => one.sessionId === sessionId);
    const connection = channels.connections.find((one) => one.id === binding?.connectionId);
    if (connection !== undefined) {
      profile = profiles.find(
        (one) => one.id === (connection.assistantId ?? legacyAssistantId(connection.id)),
      );
    }
  }
  if (profile === undefined) {
    if (sessionId.startsWith('assistant-')) {
      throw new Error('此助理对话已归档，请从助理入口打开当前对话。');
    }
    return undefined;
  }
  if (!profile.enabled) {
    throw new Error('此助理已停用，请在助理设置中启用后再提交任务。');
  }
  if (context.workspaceIdOf(sessionId) !== profile.workspaceId) {
    throw new Error('助理工作区已改变，请从助理入口打开新对话。');
  }
  return profile;
}

export async function assistantSubmitOptions(
  context: AssistantPolicyContext,
  sessionId: string,
  sandboxMode: 'read-only' | 'workspace-write' | 'danger-full-access',
  modelProfileId: string | undefined,
) {
  const profile = await assistantPolicyFor(context, sessionId);
  return {
    sandboxMode: profile?.sandboxMode ?? sandboxMode,
    modelProfileId: profile === undefined ? modelProfileId : profile.modelProfileId,
  };
}

export const assistantSessionPolicyContribution = sessionPolicyContribution({
  async resolve({ runtime, userId, session }) {
    const profile = await assistantPolicyFor(
      {
        docs: runtime.docs,
        userId,
        workspaceIdOf: (id) => (id === session.sessionId ? session.workspaceId : undefined),
      },
      session.sessionId,
    );
    if (profile === undefined) {
      return undefined;
    }
    return {
      sandboxMode: profile.sandboxMode,
      modelProfileId: profile.modelProfileId,
    };
  },
});
