import { localAssistantFor } from './local.js';
import { randomUUID } from 'node:crypto';
import type { ToposHost } from '../host.js';
import { requiredBoolean, requiredString, optionalString } from '../json-rpc.js';
import { connectorManagerFor } from '../connectors/wiring.js';
import type { ConnectorState } from '@topos/plugin-assistant-channels';
import { assistantStore, legacyAssistantId, type AssistantProfile } from './store.js';

export const ASSISTANT_METHODS = [
  'assistant.list',
  'assistant.local',
  'assistant.save',
  'assistant.remove',
  'assistant.open',
] as const;

export async function handleAssistant(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
) {
  if (method === 'assistant.local') {
    return localAssistantFor(host, optionalString(params, 'workspaceId'));
  }
  const store = assistantStore(host.process.docs, host.userId);
  const channels = await connectorManagerFor(host).list();
  const profiles = await store.migrate(channels.connections);
  if (method === 'assistant.list') {
    return { assistants: profiles, workspaces: await host.listWorkspaces() };
  }
  const id = optionalString(params, 'id') ?? randomUUID();
  const profile = profiles.find((one) => one.id === id);
  if (method === 'assistant.open') {
    if (profile === undefined || !profile.enabled) {
      throw new Error('此助理不可用，请检查助理设置。');
    }
    await host.workspaceOf(profile.workspaceId);
    const sessions = await host.listSessions(profile.workspaceId);
    if (!sessions.some((one) => one.sessionId === profile.sessionId)) {
      await host.createSession(profile.sessionId, profile.workspaceId);
    }
    await store.select(profile.id);
    return profile;
  }
  if (method === 'assistant.remove') {
    await connectorManagerFor(host).engine.store.update(async (state) => {
      if (state.connections.some((one) => (one.assistantId ?? legacyAssistantId(one.id)) === id)) {
        throw new Error('此助理仍有关联的远程通道，请先解除通道后再删除。');
      }
      await store.remove(id, revisionOf(params));
    });
    return { removed: true };
  }
  if (method !== 'assistant.save') {
    throw new Error('无法识别助理操作。');
  }
  const workspaceId = requiredString(params, 'workspaceId');
  await host.workspaceOf(workspaceId);
  const modelProfileId = optionalString(params, 'modelProfileId');
  await host.requireModel(modelProfileId);
  const name = requiredString(params, 'name').trim();
  if (!name || name.length > 100) {
    throw new Error('助理名称须为 1 至 100 个字符。');
  }
  const sandboxMode = params.sandboxMode ?? 'workspace-write';
  if (sandboxMode !== 'read-only' && sandboxMode !== 'workspace-write') {
    throw new Error('请选择只读或工作区写入权限。');
  }
  const draft: Omit<AssistantProfile, 'revision' | 'sessionId'> = {
    id,
    name,
    workspaceId,
    sandboxMode,
    enabled: requiredBoolean(params, 'enabled'),
    ...(modelProfileId === undefined ? {} : { modelProfileId }),
  };
  const revision = profile === undefined ? undefined : revisionOf(params);
  return connectorManagerFor(host).engine.store.update((state) => {
    assertWorkspaceChangeAllowed(host, state, profile, workspaceId);
    return store.save(draft, revision);
  });
}

function revisionOf(params: Record<string, unknown>): number {
  if (!Number.isSafeInteger(params.revision) || Number(params.revision) < 1) {
    throw new Error('助理版本无效，请刷新后重试。');
  }
  return Number(params.revision);
}

function assertWorkspaceChangeAllowed(
  host: ToposHost,
  state: ConnectorState,
  profile: AssistantProfile | undefined,
  workspaceId: string,
): void {
  if (profile === undefined || workspaceId === profile.workspaceId) {
    return;
  }
  const owned = new Set(
    state.connections
      .filter((one) => (one.assistantId ?? legacyAssistantId(one.id)) === profile.id)
      .map((one) => one.id),
  );
  const sessions = [
    profile.sessionId,
    ...state.bindings.filter((one) => owned.has(one.connectionId)).map((one) => one.sessionId),
  ];
  const pending = state.inbox.some(
    (one) => owned.has(one.connectionId) && ['pending', 'running'].includes(one.state),
  );
  if (
    pending ||
    sessions.some((sessionId) =>
      ['running', 'queued', 'needs-input'].includes(host.sessions.get(sessionId)?.phase ?? 'idle'),
    )
  ) {
    throw new Error('助理仍有运行中或等待回复的任务，请处理完毕后再更换工作区。');
  }
}
