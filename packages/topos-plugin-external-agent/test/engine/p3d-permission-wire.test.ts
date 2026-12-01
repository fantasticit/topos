/**
 * P3-D 接线：任务执行按任务向组合根取执行方的权限申请端口，原样带进这一轮
 * （`ProviderTurn.permission`）；组合根不给（命令行）就不带。
 */
import { describe, expect, it, vi } from 'vitest';

import { createDirectSubmitter } from '@/direct.js';
import type { ProviderAdapter, ProviderPermissionPort, ProviderTurn } from '@/ports.js';
import { bindExternalSession } from '@/session-binding.js';
import { createExternalManager } from '@/task-manager.js';
import type { ExternalTask } from '@/task-types.js';
import { managerFixture } from '@test/manager-fixture.js';

async function rig(permissionFor?: (task: ExternalTask) => ProviderPermissionPort | undefined) {
  const fixture = managerFixture();
  const turns: ProviderTurn[] = [];
  const adapter: ProviderAdapter = {
    async run(turn) {
      turns.push(turn);
      return { status: 'completed', sessionId: 'native-1' };
    },
  };
  const manager = createExternalManager({
    ...fixture.options,
    adapters: { codex: adapter, claude: adapter, gemini: adapter, antigravity: adapter },
    ...(permissionFor === undefined ? {} : { permissionFor }),
  });
  fixture.connect(manager.executor);
  await bindExternalSession(fixture.docs, {
    engine: 'external',
    userId: 'local',
    workspaceId: 'workspace',
    sessionId: 'engine-session',
    agent: 'engine:claude-cli',
    project: fixture.request.project,
    engineModel: {
      engineId: 'claude-cli',
      ref: 'claude-cli:claude-opus-4-8',
      model: 'claude-opus-4-8',
      permission: 'ask-outside',
    },
  });
  const submit = createDirectSubmitter(manager, async () => []);
  const say = async (text: string) => {
    const task = await submit('engine-session', 'workspace', text, async () => true);
    await manager.wait(task.id, 'engine-session');
    return task;
  };
  return { manager, turns, say };
}

describe('执行方的权限申请端口进入轮次', () => {
  it('组合根按任务给出端口：本轮带上它', async () => {
    const port: ProviderPermissionPort = { owned: () => true, ask: vi.fn() };
    const permissionFor = vi.fn(() => port);
    const { manager, turns, say } = await rig(permissionFor);
    try {
      const task = await say('第一句');
      expect(turns[0]!.permission).toBe(port);
      expect(permissionFor).toHaveBeenCalledWith(expect.objectContaining({ id: task.id }));
    } finally {
      await manager.dispose();
    }
  });

  it('组合根不给：本轮没有端口', async () => {
    const { manager, turns, say } = await rig();
    try {
      await say('第一句');
      expect(turns[0]).not.toHaveProperty('permission');
    } finally {
      await manager.dispose();
    }
  });
});
