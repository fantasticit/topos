import { describe, expect, it } from 'vitest';

import { assistantPolicyFor, assistantSubmitOptions } from '@/assistant-policy.js';
import { assistantStore } from '@/assistant-store.js';

function setup() {
  const values = new Map<string, string>();
  const docs = {
    read: async (key: string) => values.get(key) ?? null,
    write: async (key: string, value: string) => {
      values.set(key, value);
    },
  };
  const workspaces = new Map<string, string>();
  return {
    docs,
    workspaces,
    context: {
      docs,
      userId: 'local',
      workspaceIdOf: (sessionId: string) => workspaces.get(sessionId),
    },
  };
}

describe('助理会话提交策略', () => {
  it('固定会话强制使用助理的工作区权限与模型', async () => {
    const { docs, workspaces, context } = setup();
    const profile = await assistantStore(docs, 'local').save({
      id: 'fixed',
      name: '固定助理',
      workspaceId: 'w1',
      modelProfileId: 'model-1',
      sandboxMode: 'read-only',
      enabled: true,
    });
    workspaces.set(profile.sessionId, 'w1');

    await expect(
      assistantSubmitOptions(context, profile.sessionId, 'danger-full-access', 'caller-model'),
    ).resolves.toEqual({ sandboxMode: 'read-only', modelProfileId: 'model-1' });
  });

  it('停用与工作区漂移均拒绝，普通会话保持调用方策略', async () => {
    const { docs, workspaces, context } = setup();
    const store = assistantStore(docs, 'local');
    const profile = await store.save({
      id: 'fixed',
      name: '固定助理',
      workspaceId: 'w1',
      sandboxMode: 'read-only',
      enabled: false,
    });
    workspaces.set(profile.sessionId, 'w1');
    await expect(assistantPolicyFor(context, profile.sessionId)).rejects.toThrow();

    const enabled = await store.save({ ...profile, enabled: true }, profile.revision);
    workspaces.set(enabled.sessionId, 'other');
    await expect(assistantPolicyFor(context, enabled.sessionId)).rejects.toThrow();
    await expect(
      assistantSubmitOptions(context, 'ordinary', 'workspace-write', 'caller-model'),
    ).resolves.toEqual({ sandboxMode: 'workspace-write', modelProfileId: 'caller-model' });
  });
});
