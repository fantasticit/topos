import { createConnectorStore } from '@topos/plugin-assistant-channels';
import type { ToposHost } from '../host.js';
import { assistantStore, legacyAssistantId } from './store.js';

/** 所有提交共用的助理策略检查，避免本地入口与远程入口产生不同权限。 */
export async function assistantPolicyFor(host: ToposHost, sessionId: string) {
  if (!sessionId.startsWith('assistant-') && !sessionId.startsWith('connector-')) {
    return undefined;
  }
  const profiles = await assistantStore(host.process.docs, host.userId).list();
  let profile = profiles.find((one) => one.sessionId === sessionId);
  if (profile === undefined && sessionId.startsWith('connector-')) {
    const channels = await createConnectorStore(host.process.docs, host.userId).read();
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
  if (host.sessions.get(sessionId)?.workspaceId !== profile.workspaceId) {
    throw new Error('助理工作区已改变，请从助理入口打开新对话。');
  }
  return profile;
}

export async function assistantSubmitOptions(
  host: ToposHost,
  sessionId: string,
  sandboxMode: Parameters<ToposHost['submit']>[2],
  modelProfileId: string | undefined,
) {
  const profile = await assistantPolicyFor(host, sessionId);
  return {
    sandboxMode: profile?.sandboxMode ?? sandboxMode,
    modelProfileId: profile === undefined ? modelProfileId : profile.modelProfileId,
  };
}
