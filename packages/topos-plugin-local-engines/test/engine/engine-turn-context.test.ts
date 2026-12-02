/**
 * 平台为这一句收齐的上下文：从直发提交器进指令、经生产的投递包（`engine-context.ts`）送到适配器。
 * 只进这一轮的投递包，不进系统指令；每轮内容不同也不打断原生会话续接。
 */
import { describe, expect, it } from 'vitest';

import { createDirectSubmitter } from '@/direct.js';
import { engineContextPacket } from '@/engine/engine-context.js';
import { isEngineProfile } from '@/engine/engines.js';
import type { ProviderAdapter, ProviderTurn } from '@/ports.js';
import { bindExternalSession } from '@/session-binding.js';
import { createExternalManager } from '@/task-manager.js';
import { managerFixture } from '@test/manager-fixture.js';

async function rig() {
  const fixture = managerFixture();
  const turns: ProviderTurn[] = [];
  const adapter: ProviderAdapter = {
    persistentSession: (profile) => isEngineProfile(profile),
    async run(turn) {
      turns.push(turn);
      return { status: 'completed', sessionId: 'native-1' };
    },
  };
  const manager = createExternalManager({
    ...fixture.options,
    adapters: { codex: adapter, claude: adapter },
    contextPacket: async (task, text, continuity) =>
      engineContextPacket([], task, text, continuity),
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
  const submit = createDirectSubmitter(manager);
  const say = async (text: string, context?: readonly { label: string; text: string }[]) => {
    const task = await submit(
      'engine-session',
      'workspace',
      async () => ({
        deliveredText: text,
        sourceText: text,
        persona: { name: '示例人格', instructions: '示例人格正文' },
        ...(context === undefined ? {} : { context }),
      }),
      async () => true,
    );
    await manager.wait(task.id, 'engine-session');
    return task;
  };
  return { manager, turns, say };
}

describe('这一句的上下文进投递包', () => {
  it('正文原样在投递包里、不进系统指令；换了内容照样续接原生会话', async () => {
    const { manager, turns, say } = await rig();
    try {
      await say('第一句', [{ label: '示例来源', text: '上下文甲' }]);
      await say('第二句', [{ label: '示例来源', text: '上下文乙' }]);
      await say('第三句');
      expect(turns).toHaveLength(3);
      expect(turns[0]!.prompt.startsWith('上下文甲\n\n')).toBe(true);
      expect(turns[1]!.prompt).toContain('上下文乙');
      expect(turns[1]!.prompt).not.toContain('上下文甲');
      expect(turns[2]!.prompt).not.toContain('上下文');
      expect(turns.map((turn) => turn.instructions)).toEqual([
        '示例人格正文',
        '示例人格正文',
        '示例人格正文',
      ]);
      expect(turns.map((turn) => turn.sessionId)).toEqual([undefined, 'native-1', 'native-1']);
    } finally {
      await manager.dispose();
    }
  });
});
