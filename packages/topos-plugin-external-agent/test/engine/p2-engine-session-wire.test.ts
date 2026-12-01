/**
 * P2-4 接线：引擎会话的每一句都带上稳定的会话键（外部任务标识）进适配器，原生会话标识只走
 * 「绑定 → 任务 → providerSessionId」这一条（`p2-plan.md` §3.6），持久会话不开每轮消息桥。
 */
import { describe, expect, it } from 'vitest';

import { createDirectSubmitter } from '@/direct.js';
import { isEngineProfile } from '@/engine/engines.js';
import type { SessionContinuity } from '@/context-packet.js';
import type { ProviderAdapter, ProviderResult, ProviderTurn } from '@/ports.js';
import { bindExternalSession } from '@/session-binding.js';
import { createExternalManager } from '@/task-manager.js';
import { managerFixture } from '@test/manager-fixture.js';

async function rig(
  persistent: boolean,
  run: (turn: ProviderTurn) => Promise<ProviderResult> = async () => ({
    status: 'completed',
    sessionId: 'native-1',
  }),
) {
  const fixture = managerFixture();
  const turns: ProviderTurn[] = [];
  const opened: string[] = [];
  const packets: SessionContinuity[] = [];
  const adapter: ProviderAdapter = {
    ...(persistent ? { persistentSession: (profile) => isEngineProfile(profile) } : {}),
    async run(turn) {
      turns.push(turn);
      return run(turn);
    },
  };
  const manager = createExternalManager({
    ...fixture.options,
    adapters: { codex: adapter, claude: adapter, gemini: adapter, antigravity: adapter },
    async openBridge(task) {
      opened.push(task.id);
      return undefined;
    },
    // 会话记录重建的上下文包（生产为 `service.ts` 的 `conversationPacket`）。
    async contextPacket(_task, text, continuity) {
      packets.push(continuity);
      return {
        prompt: `重建上下文\n${text}`,
        generation: 1,
        mode: 'rebuild',
        messageIds: [],
        completeIds: [],
        omittedIds: [],
        truncatedIds: [],
        throughSeq: 0,
        characters: 0,
        bytes: 0,
      };
    },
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
  return { manager, turns, opened, packets, say };
}

describe('引擎会话：原生会话无法续接时用会话记录重建上下文（用户裁决「沿用现有做法」）', () => {
  it('允许重建；续接失败后新建原生会话那一次的输入是会话记录重建的上下文，轮次只记一条', async () => {
    const prompts: string[] = [];
    let round = 0;
    const { manager, turns, packets, say } = await rig(true, async (turn) => {
      round += 1;
      if (round === 1) {
        prompts.push(await turn.preparePrompt!({ continuity: 'fresh' }));
        return { status: 'completed', sessionId: 'native-1' };
      }
      // 适配器的续接失败路径：先按「未知」备一次（已送出但未被处理），再按「新建」重备。
      prompts.push(await turn.preparePrompt!({ continuity: 'unknown' }));
      prompts.push(await turn.preparePrompt!({ continuity: 'fresh' }));
      return { status: 'completed', sessionId: 'native-2' };
    });
    try {
      await say('第一句');
      const task = await say('第二句');
      expect(turns.map((turn) => turn.canRebuildContext)).toEqual([true, true]);
      expect(packets).toEqual(['fresh']);
      expect(prompts[0]).not.toContain('重建上下文');
      expect(prompts[1]).not.toContain('重建上下文');
      expect(prompts[2]).toContain('重建上下文');
      const latest = await manager.repository.get(task.id, 'engine-session', 'workspace');
      expect((latest.turns ?? []).map((turn) => turn.text)).toEqual(['第一句', '第二句']);
      expect(latest.providerSessionId).toBe('native-2');
    } finally {
      await manager.dispose();
    }
  });
});

describe('引擎会话的轮次接线', () => {
  it('持久会话：两句同一会话键（任务标识），第二句的原生标识取自任务记录，不开消息桥', async () => {
    const { manager, turns, opened, say } = await rig(true);
    try {
      const first = await say('第一句');
      const second = await say('第二句');
      expect(second.id).toBe(first.id);
      expect(turns.map((turn) => turn.sessionKey)).toEqual([first.id, first.id]);
      expect(turns[0]!.sessionId).toBeUndefined();
      expect(turns[1]!.sessionId).toBe('native-1');
      expect(opened).toEqual([]);
    } finally {
      await manager.dispose();
    }
  });

  it('适配器不持有会话：不带会话键，照旧每轮开消息桥', async () => {
    const { manager, turns, opened, say } = await rig(false);
    try {
      const task = await say('第一句');
      expect(turns[0]!.sessionKey).toBeUndefined();
      expect(opened).toEqual([task.id]);
    } finally {
      await manager.dispose();
    }
  });
});
