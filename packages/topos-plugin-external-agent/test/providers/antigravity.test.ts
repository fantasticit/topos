import { expect, it } from 'vitest';
import { createAntigravityAdapter } from '@/providers/antigravity.js';
import { createProviderPresentation } from '@/presentation.js';
import { externalConfigOf, profileOf } from '@/config.js';
import type { ProviderEvent, ProviderTurn } from '@/ports.js';
import { fakeProcess, output } from '@test/fake-process.js';

const profile = {
  id: 'antigravity',
  provider: 'antigravity' as const,
  name: 'Antigravity CLI',
  command: 'agy',
  enabled: true,
};
const turn = (events: ProviderEvent[], extra: Partial<ProviderTurn> = {}): ProviderTurn => ({
  profile,
  cwd: process.cwd(),
  prompt: '任务\n"内容"',
  sessionId: 'saved',
  signal: new AbortController().signal,
  emit: async (event) => {
    events.push(event);
  },
  ...extra,
});
const init = { event: 'init', conversation_id: 'saved', init: {} };
const response = (text_delta: string, state = 'DONE', step_index = 3) => ({
  event: 'step_update',
  step_update: {
    conversation_id: 'saved',
    step_index,
    state,
    step_type: 'agent_response',
    text_delta,
  },
});
const terminal = (status = 'SUCCESS') => ({
  event: 'result',
  result: {
    conversation_id: 'saved',
    status,
    response: 'HELLO',
    usage: { input_tokens: 900, output_tokens: 80, cache_read_tokens: 600 },
  },
});

it('CLI 工具步骤直接 ERROR 时立刻闭合为失败，不发布文件', () => {
  const mapper = createProviderPresentation('antigravity', 'turn');
  const result = mapper.observe({
    event: 'step_update',
    step_update: {
      step_index: 8,
      step_type: 'tool',
      state: 'ERROR',
      tool_name: 'write_to_file',
      tool_info: {
        parameters: { TargetFile: 'proof.txt' },
        error: { type: 'INVALID_ARGUMENT', message: 'FAILED' },
      },
    },
  });
  expect(result.files).toEqual([]);
  expect(result.events).toContainEqual(
    expect.objectContaining({ type: 'tool.finished', callId: 'turn:agy-8', status: 'error' }),
  );
  expect(mapper.finish('completed')).toEqual([]);
});

it('默认新增提供方并接受独立档案，保留用户原配置', () => {
  expect(externalConfigOf({}).profiles.map((p) => p.provider)).toEqual([
    'codex',
    'claude',
    'antigravity',
  ]);
  expect(profileOf(profile)).toEqual(profile);
  const old = { ...profile, id: 'gemini', provider: 'gemini', command: 'gemini' };
  expect(
    externalConfigOf({ 'topos.external-agent': { version: 1, profiles: [old] } }).profiles,
  ).toEqual([old]);
});

it('stdin、精确恢复、工具闭环、文件产物与本轮用量', async () => {
  const events: ProviderEvent[] = [];
  const supervisor = fakeProcess((launch) => {
    output(launch, init);
    output(launch, response('HEL', 'ACTIVE'));
    output(launch, {
      ...response('LO'),
      step_update: {
        ...response('LO').step_update,
        usage: { input_tokens: 100, output_tokens: 8, cache_read_tokens: 70 },
      },
    });
    output(launch, {
      event: 'step_update',
      step_update: {
        conversation_id: 'saved',
        step_index: 4,
        step_type: 'tool',
        state: 'DONE',
        tool_name: 'write_to_file',
        tool_info: {
          name: 'write_to_file',
          parameters: { TargetFile: 'page.html', CodeContent: 'BODY' },
          output: 'WRITTEN',
        },
      },
    });
    output(launch, terminal());
    output(launch, terminal('ERROR'));
  });
  const result = await createAntigravityAdapter(supervisor, { TOPOS_SECRET: 'PRIVATE' }).run(
    turn(events, { profile: { ...profile, model: 'chosen', effort: 'high' } }),
  );
  expect(result).toEqual({
    status: 'completed',
    sessionId: 'saved',
    usage: { inputTokens: 100, outputTokens: 8, cachedInputTokens: 70, cacheWriteInputTokens: 0 },
  });
  expect(JSON.parse(supervisor.inputs[0]!)).toEqual({
    event: 'user',
    message: { content: '任务\n"内容"' },
  });
  expect(supervisor.launches[0]?.args).toEqual([
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--dangerously-skip-permissions',
    '--conversation',
    'saved',
    '--model',
    'chosen',
    '--effort',
    'high',
  ]);
  expect(supervisor.launches[0]?.env).not.toHaveProperty('TOPOS_SECRET');
  expect(
    events
      .filter((e) => e.kind === 'text')
      .map((e) => e.text)
      .join(''),
  ).toBe('HELLO');
  expect(events.filter((e) => e.kind === 'terminal')).toHaveLength(1);
  const mapper = createProviderPresentation('antigravity', 'turn');
  const views = events.flatMap((e) => (e.kind === 'observation' ? [mapper.observe(e.data)] : []));
  expect(views.flatMap((v) => v.files)).toEqual(['page.html']);
  expect(views.flatMap((v) => v.events)).toContainEqual(
    expect.objectContaining({ type: 'tool.finished', callId: 'turn:agy-4', status: 'ok' }),
  );
});

it.each([
  'wrong-init',
  'wrong-step',
  'wrong-result',
  'bad-exit',
  'ERROR',
  'WAITING',
  'RUNNING',
  'missing-result',
  'missing-init',
  'malformed',
])('异常不能误判完成：%s', async (failure) => {
  const events: ProviderEvent[] = [];
  const supervisor = fakeProcess(
    (launch) => {
      if (failure !== 'missing-init') {
        output(launch, { ...init, conversation_id: failure === 'wrong-init' ? 'other' : 'saved' });
      }
      output(launch, {
        ...response('PARTIAL'),
        step_update: {
          ...response('PARTIAL').step_update,
          conversation_id: failure === 'wrong-step' ? 'other' : 'saved',
        },
      });
      if (failure === 'malformed') {
        launch.stdout(new TextEncoder().encode('bad JSON\n'));
      } else if (failure !== 'missing-result') {
        output(launch, {
          ...terminal(),
          result: {
            ...terminal().result,
            conversation_id: failure === 'wrong-result' ? 'other' : 'saved',
            status: ['ERROR', 'WAITING', 'RUNNING'].includes(failure) ? failure : 'SUCCESS',
          },
        });
      }
    },
    failure === 'bad-exit' ? 1 : 0,
  );
  expect((await createAntigravityAdapter(supervisor, {}).run(turn(events))).status).toBe('failed');
});

it('无正文分片时以最终回复兜底，不重发重复终态', async () => {
  const events: ProviderEvent[] = [];
  const supervisor = fakeProcess((launch) => {
    output(launch, init);
    output(launch, terminal());
    output(launch, terminal());
  });
  expect((await createAntigravityAdapter(supervisor, {}).run(turn(events))).status).toBe(
    'completed',
  );
  expect(
    events
      .filter((e) => e.kind === 'text')
      .map((e) => e.text)
      .join(''),
  ).toBe('HELLO');
});

it('未知观察保留，取消停止进程树', async () => {
  const abort = new AbortController();
  const events: ProviderEvent[] = [];
  const supervisor = fakeProcess((launch) => {
    output(launch, init);
    output(launch, { event: 'future', data: 1 });
    abort.abort();
    output(launch, terminal());
  });
  expect(
    (await createAntigravityAdapter(supervisor, {}).run(turn(events, { signal: abort.signal })))
      .status,
  ).toBe('cancelled');
  expect(supervisor.stops).toBeGreaterThan(0);
  expect(events).toContainEqual({ kind: 'observation', data: { event: 'future', data: 1 } });
});

it.each(['read-only', 'workspace-write'] as const)(
  '无法强制映射的 %s 在启动前拒绝',
  async (level) => {
    const supervisor = fakeProcess(() => {});
    const result = await createAntigravityAdapter(supervisor, {}).run(
      turn([], { access: { level } }),
    );
    expect(result.status).toBe('failed');
    expect(supervisor.launches).toHaveLength(0);
  },
);

it.each(['CANCELED', 'INTERRUPTED'])('CLI 自身报告 %s 必须停止后续队列', async (status) => {
  const events: ProviderEvent[] = [];
  const supervisor = fakeProcess((launch) => {
    output(launch, init);
    output(launch, terminal(status));
  }, 130);
  const result = await createAntigravityAdapter(supervisor, {}).run(turn(events));
  expect(result.status).toBe('cancelled');
  expect(events).toContainEqual({ kind: 'terminal', status: 'cancelled' });
});

it.each([false, true])('恢复轮缺少完整步骤用量时不重复记历史累计值：%s', async (partial) => {
  const supervisor = fakeProcess((launch) => {
    output(launch, init);
    output(launch, response('HELLO'));
    if (partial) {
      output(launch, {
        ...response('', 'DONE', 4),
        step_update: {
          ...response('', 'DONE', 4).step_update,
          step_type: 'checkpoint',
          usage: { input_tokens: 20, output_tokens: 2 },
        },
      });
    }
    output(launch, terminal());
  });
  const result = await createAntigravityAdapter(supervisor, {}).run(turn([]));
  expect(result.status).toBe('completed');
  expect(result).not.toHaveProperty('usage');
});
