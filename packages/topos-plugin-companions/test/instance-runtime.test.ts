import { registerModelVisibleEvent } from '@topos/core/extension';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { beginRun, createAgent, openSessionContext } from '@topos/core';
import { makeAgentFixture, userInput, type AgentFixture } from '@topos/core/testing';
import {
  attachMemoryContext,
  MEMORY_CONFIG_KEY,
  MEMORY_INSTANCE_CONFIG_KEY,
  instanceMemoryForSession,
  instanceMemoryControl,
  MEMORY_CONTEXT_EVENT,
  projectMemoryContext,
} from '@topos/plugin-memory';
import { fixture } from '@/../test/fixture.js';
import { createCompanionControl } from '@/control.js';
import { companionRunGuard } from '@/run-guard.js';
import { companionStore } from '@/store.js';
import type { Companion, Turn } from '@/types.js';

registerModelVisibleEvent(MEMORY_CONTEXT_EVENT, projectMemoryContext);
let base: AgentFixture | undefined;
afterEach(async () => base?.cleanup());

async function setup(memory: boolean, advertised = memory) {
  base = await makeAgentFixture({
    attempts: [
      {
        chunks: [
          { type: 'message_start', messageId: 'reply' },
          { type: 'text_delta', text: '已记录' },
          { type: 'stop', reason: 'end_turn' },
          {
            type: 'usage',
            usage: { inputTokens: 5, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0 },
          },
        ],
      },
    ],
  });
  const target = base;
  const f = fixture();
  Object.assign(f.context, { runtime: target.runtime, userId: target.workspace.userId });
  f.context.workspace!.contextOf = async () => target.workspace;
  f.context.capabilities!.isEnabled = async () => memory;
  f.context.capabilities!.isAvailable = async () => advertised;
  const original = f.context.peers!.call;
  f.context.peers!.call = vi.fn(async (pluginId, method, params) => {
    if (pluginId === '@topos/plugin-memory') {
      if (!memory) {
        throw Object.assign(new Error('未安装'), { code: 'PLUGIN_PEER_UNAVAILABLE' });
      }
      return instanceMemoryControl.handle(
        {
          ...f.context,
          peerCaller: {
            id: '@topos/plugin-companions',
            version: '0.0.1',
            generation: 1,
          },
        },
        method,
        params as Record<string, unknown>,
      );
    }
    return original(pluginId, method, params);
  }) as never;
  const failures: unknown[] = [];
  f.context.agent!.submit = vi.fn(async (input) => {
    const session = openSessionContext(target.workspace, { sessionId: input.sessionId });
    const run = beginRun(session, { runId: input.inputId });
    const instance = memory
      ? await instanceMemoryForSession(target.workspace, input.sessionId)
      : undefined;
    const config = {
      modelName: 'test-model',
      systemPrompt: false as const,
      extensions: instance
        ? {
            [MEMORY_CONFIG_KEY]: { repository: instance.repository },
            [MEMORY_INSTANCE_CONFIG_KEY]: instance.scope,
          }
        : {},
    };
    const guarded = await companionRunGuard.attach!({
      run,
      config,
      environment: {},
      input: {} as never,
      events: () => undefined,
      peers: f.context.peers,
    });
    const off = instance
      ? attachMemoryContext({ run, repository: instance.repository })
      : () => undefined;
    try {
      await createAgent(run, {
        ...guarded.config,
        modelName: 'test-model',
        systemPrompt: false,
        requiredEnforcement: 'full',
        deploymentMode: 'read-only',
        ...(process.platform === 'win32' && { shell: ['powershell.exe', '-Command'] }),
      }).start({ input: userInput(input.text) });
      f.outcomes.set(input.inputId!, {
        seen: true,
        settled: true,
        status: 'ok',
        text: '已记录',
        attachments: [],
      });
    } catch (error) {
      failures.push(error);
      throw error;
    } finally {
      off();
      await guarded.close();
      run.dispose();
      session.dispose();
    }
  });
  const control = createCompanionControl();
  const call = (method: string, params: Record<string, unknown>) =>
    control.handle(f.context, method, params);
  const one = (await call('companions.create', {
    requestId: 'create',
    name: '核对助理',
    definitionId: 'role',
  })) as Companion;
  return { f, target, one, call, failures };
}

describe('伙伴对话进入真实 agent 循环', () => {
  it('真实运行入口：记忆插件在场时，挂在伙伴名下却没绑定到它记忆实例的会话被拒', async () => {
    const { f, target, one } = await setup(true);
    // 一条挂在这位伙伴名下、却从没经控制面绑定记忆实例的会话（例如从普通输入入口进来的）。
    await companionStore(
      f.context.runtime!.docs,
      target.workspace.userId,
      target.workspace.workspaceId,
    ).update((state) => {
      state.links.push({
        conversationId: one.conversationId,
        companionId: one.id,
        sessionId: 'stray',
      });
    });
    const attach = async (sessionId: string) => {
      const session = openSessionContext(target.workspace, { sessionId });
      const run = beginRun(session, { runId: `scope-check-${sessionId}` });
      try {
        return await companionRunGuard.attach!({
          run,
          config: {},
          environment: {},
          input: async () => ({ outcome: 'unavailable' as const }),
          events: () => undefined,
          peers: f.context.peers,
        });
      } finally {
        run.dispose();
        session.dispose();
      }
    };
    await expect(attach('stray')).rejects.toMatchObject({ code: 'RESOURCE_ISOLATION_UNAVAILABLE' });
    // 经控制面打开、已绑定到它自己实例的会话照常放行。
    await expect(attach(one.canonicalSessionId)).resolves.toMatchObject({ config: {} });
  });
  it.each([
    [true, true],
    [false, false],
    [false, true],
    [true, false],
  ])('记忆可用=%s 时同一持续对话两轮确实调用模型', async (memory, advertised) => {
    const { target, one, call, failures } = await setup(memory, advertised);
    if (memory) {
      const instance = await instanceMemoryForSession(target.workspace, one.canonicalSessionId);
      await instance!.repository.create({
        scope: 'workspace',
        text: '核对约定：先验证结果',
        recall: 'always',
      });
    }
    for (let index = 0; index < 2; index += 1) {
      const sent = (await call('conversations.send', {
        requestId: `send-${index}`,
        conversationId: one.conversationId,
        text: '核对约定',
      })) as { turn: Turn };
      expect(failures).toEqual([]);
      expect(sent.turn.steps[0]?.sessionId).toBe(one.canonicalSessionId);
      await call('conversations.recover', { id: one.conversationId });
    }
    expect(target.transport.requests).toHaveLength(2);
    const first = target.transport.requests[0]!.messages.flatMap((one) => one.content)
      .filter((one) => one.kind === 'text')
      .map((one) => one.text)
      .join('\n');
    expect(first.includes('先验证结果')).toBe(memory);
  });
});
