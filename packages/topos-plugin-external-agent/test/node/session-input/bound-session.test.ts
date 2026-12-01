import { describe, expect, it } from 'vitest';
import type { PluginSessionPresenter } from '@topos/plugin-node-api';
import { createBoundSessionInputs } from '@/node/session-input/bound-session.js';
import type { ExternalSessionInputContext } from '@/node/session-input/context.js';
import { CodexEvents } from '@/providers/codex-events.js';
import { EventDelivery } from '@/providers/shared.js';
import type { ExternalTask } from '@/task-types.js';
import type { ExternalProvider } from '@/ports.js';

/** 缺省是召唤 / 同伴建的绑定（用户档案）；引擎会话传合成档案标识。 */
function fixture(provider: ExternalProvider = 'codex', profileId = 'codex') {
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
    profile: { id: profileId, provider },
  } as unknown as ExternalTask;
  return { calls, inputs, task };
}

describe('固定引擎的公开思考呈现', () => {
  it('正文完成快照只封存通道，空文本不能刷新先前正文的活动序号', () => {
    const { calls, inputs, task } = fixture();
    inputs.observe(task, { kind: 'text', text: '已有正文' });
    inputs.observe(task, { kind: 'text', text: '', done: true });
    expect(calls.at(-1)?.[1]).toEqual([
      { type: 'message.end', channel: 'answer', messageId: 'instruction-a' },
    ]);
    const count = calls.length;
    inputs.observe(task, { kind: 'text', text: '' });
    expect(calls).toHaveLength(count);
  });

  it('完成快照包含尚未交付的正文时，先交付正文再封存', () => {
    const { calls, inputs, task } = fixture();
    inputs.observe(task, { kind: 'text', text: '末段正文', done: true });
    expect(calls.at(-1)?.[1]).toEqual([
      { type: 'message.delta', channel: 'answer', text: '末段正文', messageId: 'instruction-a' },
      { type: 'message.end', channel: 'answer', messageId: 'instruction-a' },
    ]);
  });
  it('思考后的真实工具开始和进度也进入同轮呈现，更新工具阶段', async () => {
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
    provider.receive('item/started', {
      item: { id: 'command-a', type: 'commandExecution', command: 'pwd', status: 'inProgress' },
    });
    provider.receive('item/commandExecution/outputDelta', { itemId: 'command-a', delta: '/tmp' });
    await delivery.flush();
    const events = calls.flatMap(([, items]) => items);
    expect(events.map((event) => event.type)).toEqual([
      'message.delta',
      'tool.started',
      'tool.progress',
    ]);
    expect(events.slice(1)).toMatchObject([
      { callId: 'instruction-a:command-a' },
      { callId: 'instruction-a:command-a' },
    ]);
    inputs.observe(task, { kind: 'terminal', status: 'cancelled' });
    expect(calls.at(-1)?.[1]).toContainEqual(
      expect.objectContaining({
        type: 'tool.finished',
        status: 'cancelled',
        callId: 'instruction-a:command-a',
      }),
    );
  });
  it('引擎会话的工具帧交给会话呈现落盘，实时通道只推思考，不另推工具帧', async () => {
    const { calls, inputs, task } = fixture('codex', 'engine:codex');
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
    provider.receive('item/started', {
      item: { id: 'command-a', type: 'commandExecution', command: 'pwd', status: 'inProgress' },
    });
    await delivery.flush();
    inputs.observe(task, { kind: 'terminal', status: 'cancelled' });
    const types = calls.flatMap(([, items]) => items).map((event) => event.type);
    expect(types).toContain('message.delta');
    expect(types.filter((type) => type.startsWith('tool.'))).toEqual([]);
  });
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
    const { calls, inputs, task } = fixture('claude');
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

  it('同一任务的不同指令不共享工具活动，终止仅封存对应指令', () => {
    const { calls, inputs, task } = fixture();
    inputs.observe(task, {
      kind: 'observation',
      data: {
        method: 'item/started',
        params: {
          item: { id: 'command-a', type: 'commandExecution', command: 'pwd', status: 'inProgress' },
        },
      },
    });
    const next = { ...task, current: { ...task.current!, id: 'instruction-b' } };
    inputs.observe(next, { kind: 'terminal', status: 'completed' });
    expect(calls.at(-1)?.[1].some((event) => event.type === 'tool.finished')).toBe(false);
    inputs.observe(task, { kind: 'terminal', status: 'cancelled' });
    expect(calls.at(-1)?.[1]).toContainEqual(
      expect.objectContaining({
        type: 'tool.finished',
        callId: 'instruction-a:command-a',
        status: 'cancelled',
      }),
    );
    expect(calls.at(-1)?.[2]?.runId).toBe('instruction-a');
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
