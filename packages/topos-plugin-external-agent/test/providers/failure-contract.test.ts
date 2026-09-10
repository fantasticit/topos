import { expect, it } from 'vitest';
import { createClaudeAdapter } from '@/providers/claude.js';
import { createCodexAdapter } from '@/providers/codex.js';
import { inputTaskAuthorizer } from '@/authorization.js';
import type { ProviderEvent, ProviderTurn, ProcessLaunch } from '@/ports.js';
import { fakeProcess, output } from '@test/fake-process.js';
import { managerFixture } from '@test/manager-fixture.js';
import { createExternalManager } from '@/task-manager.js';

function turn(provider: 'claude' | 'codex', events: ProviderEvent[]): ProviderTurn {
  return {
    profile: { id: provider, name: provider, provider, command: provider, enabled: true },
    cwd: process.cwd(),
    prompt: '执行测试',
    signal: new AbortController().signal,
    async emit(event) {
      events.push(event);
    },
  };
}
function rpcServer(done: (launch: ProcessLaunch, exit: (code: number) => void) => void) {
  return fakeProcess((launch, input, exit) => {
    const request = JSON.parse(input);
    if (request.method === 'initialize') {
      output(launch, { id: request.id, result: {} });
    }
    if (request.method === 'model/list') {
      output(launch, {
        id: request.id,
        result: { data: [{ id: 'selected', model: 'selected', defaultReasoningEffort: 'medium' }] },
      });
    }
    if (request.method.startsWith('thread/')) {
      output(launch, { id: request.id, result: { thread: { id: 'thread' } } });
    }
    if (request.method === 'turn/start') {
      output(launch, { id: request.id, result: { turn: { id: 'turn' } } });
      done(launch, exit);
    }
  });
}
it('取消授权期间收到肯定答复也不启动', async () => {
  const fixture = managerFixture();
  const abort = new AbortController();
  const manager = createExternalManager(fixture.options);
  const task = await manager.dispatch(
    fixture.request,
    inputTaskAuthorizer(async () => {
      abort.abort();
      return { outcome: 'answered', choiceId: 'authorize-task' };
    }, abort.signal),
  );
  expect(task.status).toBe('cancelled');
  expect(fixture.materialized).toEqual([]);
});
it('Claude 重复完整消息只投递一次，错误事件使成功 result 失效', async () => {
  const events: ProviderEvent[] = [];
  const supervisor = fakeProcess((launch) => {
    const message = {
      type: 'assistant',
      message: { id: 'm', content: [{ type: 'text', text: 'partial' }] },
    };
    output(launch, message);
    output(launch, message);
    output(launch, { type: 'error', error: { code: 'AUTH_FAILURE' } });
    output(launch, { type: 'result', subtype: 'success', is_error: false });
  });
  const result = await createClaudeAdapter(supervisor, {}).run(turn('claude', events));
  expect(events.filter((event) => event.kind === 'text')).toEqual([
    { kind: 'text', text: 'partial', messageId: 'm', done: true },
  ]);
  expect(result.status).toBe('failed');
});
it('Claude 保留失败前输出且非零退出不能伪报成功', async () => {
  const events: ProviderEvent[] = [];
  const supervisor = fakeProcess((launch) => {
    output(launch, {
      type: 'assistant',
      message: { content: [{ type: 'text', text: 'before failure' }] },
    });
    output(launch, { type: 'result', subtype: 'success', is_error: false });
  }, 1);
  expect((await createClaudeAdapter(supervisor, {}).run(turn('claude', events))).status).toBe(
    'failed',
  );
  expect(events.some((event) => event.kind === 'text')).toBe(true);
});
it('Codex 选择模型时采用该模型声明的默认思考强度', async () => {
  const supervisor = rpcServer((launch) =>
    output(launch, {
      method: 'turn/completed',
      params: { turn: { id: 'turn', status: 'completed' } },
    }),
  );
  const spec = turn('codex', []);
  await createCodexAdapter(supervisor, {}).run({
    ...spec,
    profile: { ...spec.profile, model: 'selected' },
  });
  const request = supervisor.inputs
    .map((input) => JSON.parse(input))
    .find((value) => value.method === 'turn/start');
  expect(request.params.effort).toBe('medium');
});
it('Codex 错误事件无终态时也结算失败', async () => {
  const supervisor = rpcServer((launch) =>
    output(launch, {
      method: 'error',
      params: { willRetry: false, error: { code: 'ERROR' } },
    }),
  );
  expect((await createCodexAdapter(supervisor, {}).run(turn('codex', []))).status).toBe('failed');
}, 800);
it('Codex 重复终态与后续文本不改变已结算结果', async () => {
  const events: ProviderEvent[] = [];
  const supervisor = rpcServer((launch) => {
    output(launch, {
      method: 'turn/completed',
      params: { turn: { id: 'turn', status: 'completed' } },
    });
    output(launch, {
      method: 'turn/completed',
      params: { turn: { id: 'turn', status: 'failed', error: 'late' } },
    });
    output(launch, {
      method: 'item/agentMessage/delta',
      params: { itemId: 'late', delta: 'late' },
    });
  });
  expect(await createCodexAdapter(supervisor, {}).run(turn('codex', events))).toEqual({
    status: 'completed',
    sessionId: 'thread',
  });
  expect(events.filter((event) => event.kind === 'text')).toEqual([]);
});

it('Codex 非预期退出保留此前文本，并以退出失败结算', async () => {
  const events: ProviderEvent[] = [];
  const supervisor = rpcServer((launch, exit) => {
    output(launch, {
      method: 'item/agentMessage/delta',
      params: { itemId: 'partial', delta: 'saved output' },
    });
    exit(9);
  });
  const result = await createCodexAdapter(supervisor, {}).run(turn('codex', events));
  expect(result.status).toBe('failed');
  expect(events.filter((event) => event.kind === 'text')).toEqual([
    { kind: 'text', text: 'saved output', messageId: 'partial' },
  ]);
});
it('Claude 未知事件保留为观察，残缺 JSON 不能被当作成功', async () => {
  const events: ProviderEvent[] = [];
  const supervisor = fakeProcess((launch) => {
    output(launch, { type: 'future_event', data: 123 });
    launch.stdout(new TextEncoder().encode('{"broken":'));
  });
  expect((await createClaudeAdapter(supervisor, {}).run(turn('claude', events))).status).toBe(
    'failed',
  );
  expect(events).toContainEqual({ kind: 'observation', data: { type: 'future_event', data: 123 } });
});
it('已取消的 Provider 轮次不启动任何进程', async () => {
  const supervisor = fakeProcess(() => undefined);
  const abort = new AbortController();
  abort.abort();
  for (const provider of ['codex', 'claude'] as const) {
    const adapter =
      provider === 'codex'
        ? createCodexAdapter(supervisor, {})
        : createClaudeAdapter(supervisor, {});
    expect(await adapter.run({ ...turn(provider, []), signal: abort.signal })).toEqual({
      status: 'cancelled',
    });
  }
  expect(supervisor.launches).toEqual([]);
});
