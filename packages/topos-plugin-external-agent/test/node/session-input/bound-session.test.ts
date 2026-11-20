import { describe, expect, it } from 'vitest';
import type { PluginSessionPresenter } from '@topos/plugin-node-api';
import { createBoundSessionInputs } from '@/node/session-input/bound-session.js';
import type { ExternalSessionInputContext } from '@/node/session-input/context.js';
import { CodexEvents } from '@/providers/codex-events.js';
import { EventDelivery } from '@/providers/shared.js';
import type { ExternalTask } from '@/task-types.js';

function fixture() {
  const calls: Parameters<PluginSessionPresenter['present']>[] = [];
  const host = {
    presenter: {
      async present(...args) {
        calls.push(args);
      },
    } as PluginSessionPresenter,
    hold: () => false,
  } as unknown as ExternalSessionInputContext;
  const inputs = createBoundSessionInputs(host);
  const task = {
    id: 'task-a',
    sessionId: 'session-a',
    workspaceId: 'workspace-a',
    status: 'running',
    queue: [],
    current: { id: 'instruction-a' },
  } as unknown as ExternalTask;
  return { calls, inputs, task };
}

describe('固定引擎的公开思考呈现', () => {
  it('真实提供方通知经绑定入口输出思考和正文，沿用本次指令作用域', async () => {
    const { calls, inputs, task } = fixture();
    const delivery = new EventDelivery({
      profile: { id: 'codex', name: 'Codex', provider: 'codex', command: 'codex', enabled: true },
      cwd: '/',
      prompt: '',
      signal: new AbortController().signal,
      emit: async (event) => inputs.observe(task, event),
    });
    const provider = new CodexEvents(delivery);
    provider.start();
    provider.receive('item/reasoning/summaryTextDelta', { delta: '公开摘要' });
    provider.receive('item/agentMessage/delta', { itemId: 'answer-a', delta: '正文' });
    await delivery.flush();
    expect(calls.map(([, events]) => events)).toEqual([
      [
        {
          type: 'message.delta',
          channel: 'reasoning',
          text: '公开摘要',
          messageId: 'instruction-a',
        },
      ],
      [{ type: 'message.delta', channel: 'answer', text: '正文', messageId: 'instruction-a' }],
    ]);
    expect(
      calls.every(
        ([session, , options]) =>
          session.sessionId === task.sessionId &&
          session.workspaceId === task.workspaceId &&
          options?.runId === 'instruction-a' &&
          options.delivery === 'live',
      ),
    ).toBe(true);
  });

  it('复用同一公开思考解析器识别另一提供方的增量，不透出签名', () => {
    const { calls, inputs, task } = fixture();
    inputs.observe(task, {
      kind: 'observation',
      data: {
        type: 'content_block_delta',
        delta: { type: 'thinking_delta', thinking: '公开思考' },
      },
    });
    inputs.observe(task, {
      kind: 'observation',
      data: {
        type: 'content_block_delta',
        delta: { type: 'signature_delta', signature: '签名' },
      },
    });
    expect(calls.map(([, events]) => events)).toEqual([
      [
        {
          type: 'message.delta',
          channel: 'reasoning',
          text: '公开思考',
          messageId: 'instruction-a',
        },
      ],
    ]);
  });

  it.each(['completed', 'failed', 'cancelled'] as const)('终态 %s 封存两种输出通道', (status) => {
    const { calls, inputs, task } = fixture();
    inputs.observe(task, { kind: 'terminal', status });
    expect(calls.flatMap(([, events]) => events)).toEqual([
      { type: 'message.end', channel: 'reasoning', messageId: 'instruction-a' },
      { type: 'message.end', channel: 'answer', messageId: 'instruction-a' },
    ]);
  });

  it('对话交付仍交由已有署名呈现路径，不重复输出', () => {
    const { calls, inputs, task } = fixture();
    inputs.observe(
      { ...task, delivery: 'conversation' },
      {
        kind: 'observation',
        data: {
          method: 'item/reasoning/summaryTextDelta',
          params: { delta: '公开摘要' },
        },
      },
    );
    expect(calls).toHaveLength(0);
  });
});
