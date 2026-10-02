import { controlContribution, type PluginControlContext } from '@topos/plugin-node-api';

import { assistantStore, type AssistantProfile } from './assistant-store.js';

export const ASSISTANT_CONTROL_METHODS = ['assistant.local'] as const;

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

async function handleAssistantControl(
  context: PluginControlContext,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  if (method !== 'assistant.local') {
    throw new Error('无法识别助理操作。');
  }
  return localAssistantFor(context, optionalWorkspaceId(params));
}

export const assistantControl = controlContribution(
  ASSISTANT_CONTROL_METHODS,
  handleAssistantControl,
);
