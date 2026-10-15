import { controlContribution, type PluginControlContext } from '@topos/plugin-node-api';
import { randomUUID } from 'node:crypto';

import {
  assistantRoutingStore,
  assistantStore,
  legacyAssistantId,
  type AssistantProfile,
} from './assistant-store.js';
import { createConnectorStore } from './store.js';
import type { ConnectorState } from './types.js';

export const ASSISTANT_CONTROL_METHODS = [
  'assistant.local',
  'assistant.open',
  'assistant.list',
  'assistant.remove',
  'assistant.save',
] as const;

const pending = new WeakMap<object, Promise<unknown>>();

function optionalWorkspaceId(params: Record<string, unknown>): string | undefined {
  const value = params.workspaceId;
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error('工作区标识无效，请刷新后重试。');
  }
  return value;
}

async function localAssistantFor(
  context: PluginControlContext,
  workspaceId?: string,
): Promise<AssistantProfile> {
  const { runtime, userId, workspace, sessions } = context;
  if (
    runtime === undefined ||
    userId === undefined ||
    workspace?.list === undefined ||
    workspace.contextOf === undefined ||
    sessions === undefined
  ) {
    throw new Error('当前宿主未提供助理会话所需的平台能力，请更新后重试。');
  }
  const listWorkspaces = workspace.list;
  const workspaceOf = workspace.contextOf;
  const sessionAccess = sessions;
  const result = (pending.get(runtime) ?? Promise.resolve()).then(async () => {
    const store = assistantStore(runtime.docs, userId);
    const profiles = await store.list();
    const activeId = await store.active();
    let profile =
      profiles.find((one) => one.id === activeId) ??
      profiles.find((one) => one.id === 'local-assistant');
    if (profile === undefined) {
      const selectedWorkspace = workspaceId ?? (await listWorkspaces())[0]?.id;
      if (selectedWorkspace === undefined) {
        throw new Error('请先添加工作区，再打开本地助理。');
      }
      await workspaceOf(selectedWorkspace);
      profile = await store.save({
        id: 'local-assistant',
        name: '本地助理',
        workspaceId: selectedWorkspace,
        enabled: true,
        sandboxMode: 'read-only',
      });
    }
    if (!profile.enabled) {
      throw new Error('本地助理已停用，请在助理设置中启用。');
    }
    await workspaceOf(profile.workspaceId);
    const existing = await sessionAccess.list(profile.workspaceId);
    if (!existing.some((one) => one.sessionId === profile.sessionId)) {
      await sessionAccess.create(profile.sessionId, profile.workspaceId);
    }
    return profile;
  });
  pending.set(
    runtime,
    result.catch(() => undefined),
  );
  return result;
}

async function openAssistant(
  context: PluginControlContext,
  params: Record<string, unknown>,
): Promise<AssistantProfile> {
  const { runtime, userId, workspace, sessions } = context;
  if (
    runtime === undefined ||
    userId === undefined ||
    workspace?.contextOf === undefined ||
    sessions === undefined
  ) {
    throw new Error('当前宿主未提供助理会话所需的平台能力，请更新后重试。');
  }
  const id = params.id;
  if (typeof id !== 'string' || id.length === 0) {
    throw new Error('助理标识无效，请刷新后重试。');
  }
  const store = assistantStore(runtime.docs, userId);
  const profile = (await store.list()).find((one) => one.id === id);
  if (profile === undefined || !profile.enabled) {
    throw new Error('此助理不可用，请检查助理设置。');
  }
  await workspace.contextOf(profile.workspaceId);
  const existing = await sessions.list(profile.workspaceId);
  if (!existing.some((one) => one.sessionId === profile.sessionId)) {
    await sessions.create(profile.sessionId, profile.workspaceId);
  }
  await store.select(profile.id);
  return profile;
}

async function listAssistants(context: PluginControlContext): Promise<unknown> {
  const { runtime, userId, workspace } = context;
  if (runtime === undefined || userId === undefined || workspace?.list === undefined) {
    throw new Error('当前宿主未提供助理列表所需的平台能力，请更新后重试。');
  }
  const store = assistantStore(runtime.docs, userId);
  const channels = await createConnectorStore(runtime.docs, userId).read();
  return {
    assistants: await store.migrate(channels.connections),
    workspaces: await workspace.list(),
  };
}

function revisionOf(value: unknown): number {
  if (!Number.isSafeInteger(value) || Number(value) < 1) {
    throw new Error('助理版本无效，请刷新后重试。');
  }
  return Number(value);
}

async function removeAssistant(
  context: PluginControlContext,
  params: Record<string, unknown>,
): Promise<{ readonly removed: true }> {
  const { runtime, userId } = context;
  if (runtime === undefined || userId === undefined) {
    throw new Error('当前宿主未提供助理存储所需的平台能力，请更新后重试。');
  }
  const id = params.id;
  if (typeof id !== 'string' || id.length === 0) {
    throw new Error('助理标识无效，请刷新后重试。');
  }
  const store = assistantStore(runtime.docs, userId);
  const channels = assistantRoutingStore(createConnectorStore(runtime.docs, userId), store);
  await channels.update(async (state) => {
    if (state.connections.some((one) => (one.assistantId ?? legacyAssistantId(one.id)) === id)) {
      throw new Error('此助理仍有关联的远程通道，请先解除通道后再删除。');
    }
    await store.remove(id, revisionOf(params.revision));
  });
  return { removed: true };
}

function requiredString(params: Record<string, unknown>, field: string): string {
  const value = params[field];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${field} 必须是非空字符串。`);
  }
  return value;
}

function optionalString(params: Record<string, unknown>, field: string): string | undefined {
  return params[field] === undefined ? undefined : requiredString(params, field);
}

function assertWorkspaceChangeAllowed(
  state: ConnectorState,
  profile: AssistantProfile | undefined,
  workspaceId: string,
  phase: NonNullable<PluginControlContext['sessions']>['phase'],
): void {
  if (profile === undefined || workspaceId === profile.workspaceId) {
    return;
  }
  const owned = new Set(
    state.connections
      .filter((one) => (one.assistantId ?? legacyAssistantId(one.id)) === profile.id)
      .map((one) => one.id),
  );
  const sessionIds = [
    profile.sessionId,
    ...state.bindings.filter((one) => owned.has(one.connectionId)).map((one) => one.sessionId),
  ];
  const pending = state.inbox.some(
    (one) => owned.has(one.connectionId) && ['pending', 'running'].includes(one.state),
  );
  if (
    pending ||
    sessionIds.some((sessionId) =>
      ['running', 'queued', 'needs-input'].includes(phase(sessionId) ?? 'idle'),
    )
  ) {
    throw new Error('助理仍有运行中或等待回复的任务，请处理完毕后再更换工作区。');
  }
}

async function saveAssistant(
  context: PluginControlContext,
  params: Record<string, unknown>,
): Promise<AssistantProfile> {
  const { runtime, userId, workspace, sessions, models } = context;
  if (
    runtime === undefined ||
    userId === undefined ||
    workspace?.contextOf === undefined ||
    sessions === undefined ||
    models === undefined
  ) {
    throw new Error('当前宿主未提供助理保存所需的平台能力，请更新后重试。');
  }
  const store = assistantStore(runtime.docs, userId);
  const channels = assistantRoutingStore(createConnectorStore(runtime.docs, userId), store);
  const state = await channels.read();
  const profiles = await store.migrate(state.connections);
  const id = optionalString(params, 'id') ?? randomUUID();
  const profile = profiles.find((one) => one.id === id);
  const workspaceId = requiredString(params, 'workspaceId');
  await workspace.contextOf(workspaceId);
  const modelProfileId = optionalString(params, 'modelProfileId');
  await models.require(modelProfileId);
  const name = requiredString(params, 'name').trim();
  if (name.length > 100) {
    throw new Error('助理名称须为 1 至 100 个字符。');
  }
  const sandboxMode = params.sandboxMode ?? 'workspace-write';
  if (sandboxMode !== 'read-only' && sandboxMode !== 'workspace-write') {
    throw new Error('请选择只读或工作区写入权限。');
  }
  if (typeof params.enabled !== 'boolean') {
    throw new Error('enabled 必须是布尔值。');
  }
  const draft: Omit<AssistantProfile, 'revision' | 'sessionId'> = {
    id,
    name,
    workspaceId,
    sandboxMode,
    enabled: params.enabled,
    ...(modelProfileId === undefined ? {} : { modelProfileId }),
  };
  const revision = profile === undefined ? undefined : revisionOf(params.revision);
  return channels.update((next) => {
    assertWorkspaceChangeAllowed(next, profile, workspaceId, sessions.phase);
    return store.save(draft, revision);
  });
}

async function handleAssistantControl(
  context: PluginControlContext,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  if (method === 'assistant.local') {
    return localAssistantFor(context, optionalWorkspaceId(params));
  }
  if (method === 'assistant.open') {
    return openAssistant(context, params);
  }
  if (method === 'assistant.list') {
    return listAssistants(context);
  }
  if (method === 'assistant.remove') {
    return removeAssistant(context, params);
  }
  if (method === 'assistant.save') {
    return saveAssistant(context, params);
  }
  throw new Error('无法识别助理操作。');
}

export const assistantControl = controlContribution(
  ASSISTANT_CONTROL_METHODS,
  handleAssistantControl,
);
