/**
 * **P2-1 接线：观测、轮次用量与执行详情都认适配器定形的事件。**
 *
 * 每条用例把同一件事分别写成旧 `observation` 与新结构化事件，断言两边得到同一结论——
 * 下游没跟上时，新事件会被当成「认不出」而悄悄丢掉，这几条正是为那种失效而设。
 */
import { expect, it } from 'vitest';
import { observeProviderEvent } from '@/observation.js';
import type { ProviderEvent } from '@/ports.js';
import { CodexEvents } from '@/providers/codex-events.js';
import { EventDelivery } from '@/providers/shared.js';
import { summarizeExecutionLog } from '@/surface/model/execution-log.js';
import type { ExternalTask, TaskEvent } from '@/task-types.js';
import { restoreTurnSummaries } from '@/turn-history.js';

const tokenUsage = {
  total: { inputTokens: 900, outputTokens: 40, cachedInputTokens: 100 },
  last: { inputTokens: 300, outputTokens: 10, cachedInputTokens: 0 },
  modelContextWindow: 64000,
};

async function codexEmits(method: string, params: Record<string, unknown>) {
  const sink: ProviderEvent[] = [];
  const delivery = new EventDelivery({
    profile: { id: 'p', name: 'P', provider: 'codex', command: 'x', enabled: true },
    cwd: '/',
    prompt: '',
    signal: new AbortController().signal,
    emit: async (event) => {
      sink.push(event);
    },
  });
  const events = new CodexEvents(delivery);
  events.start();
  events.receive(method, params);
  await delivery.flush();
  return sink;
}

function observe(provider: 'codex' | 'claude', event: ProviderEvent) {
  return observeProviderEvent(undefined, {
    provider,
    instructionId: 'i',
    generation: 1,
    at: 10,
    event,
  });
}

it('Codex 用量通知由适配器定形，观测得到与旧观察相同的最近输入与窗口', async () => {
  const [usage] = await codexEmits('thread/tokenUsage/updated', { tokenUsage });
  expect(usage).toMatchObject({ kind: 'usage', latestInputTokens: 300, contextWindow: 64000 });
  const fresh = observe('codex', usage!);
  const legacy = observe('codex', {
    kind: 'observation',
    data: { method: 'thread/tokenUsage/updated', params: { tokenUsage } },
  });
  expect(fresh.latestInput).toEqual(legacy.latestInput);
  expect(fresh.capacity).toEqual(legacy.capacity);
  expect(fresh.latestInput?.value).toBe(300);
});

it('工具开始把相位切到工具；Claude 的公开思考把相位拉回运行中', () => {
  const tool = observe('codex', {
    kind: 'tool',
    phase: 'start',
    callId: 'c',
    name: 'Bash',
    toolKind: 'exec',
    input: {},
    files: [],
  });
  expect(tool.phase).toBe('tool');
  const thinking = observeProviderEvent(tool, {
    provider: 'claude',
    instructionId: 'i',
    generation: 1,
    at: 11,
    event: { kind: 'thinking', text: '…' },
  });
  expect(thinking.phase).toBe('running');
});

it('轮次用量从定形的用量事件恢复，与旧原生通知换算结果相同', async () => {
  const [usage] = await codexEmits('thread/tokenUsage/updated', { tokenUsage });
  const task = {
    task: 'T',
    status: 'completed',
    profile: { provider: 'codex' },
  } as unknown as ExternalTask;
  const journal = { result: async (text: string) => ({ locator: text, bytes: text.length }) };
  const turnOf = async (data: unknown) =>
    (
      await restoreTurnSummaries(
        task,
        [
          { event: { kind: 'input', at: 1, instructionId: 'i', text: 'T' } },
          { event: { kind: 'provider', at: 2, instructionId: 'i', data } },
        ] satisfies { event: TaskEvent }[],
        journal,
      )
    )[0];
  const fresh = await turnOf(usage);
  const legacy = await turnOf({
    kind: 'observation',
    data: { method: 'thread/tokenUsage/updated', params: { tokenUsage } },
  });
  expect(fresh?.usage).toBeDefined();
  expect(fresh?.usage).toEqual(legacy?.usage);
});

it('执行详情把定形的工具事件折成与旧观察相同的步骤，改动类调用只列路径', () => {
  const change = { path: 'src/a.ts', kind: { type: 'update' }, diff: '@@ -1 +1 @@' };
  const command = { id: 'c1', type: 'commandExecution', command: 'make' };
  const edit = { id: 'e1', type: 'fileChange', changes: [change] };
  const legacy: unknown[] = [
    { kind: 'observation', data: { method: 'item/started', params: { item: command } } },
    {
      kind: 'observation',
      data: { method: 'item/commandExecution/outputDelta', params: { itemId: 'c1', delta: 'x' } },
    },
    { kind: 'observation', data: { ...command, status: 'completed', aggregatedOutput: 'x' } },
    { kind: 'observation', data: { method: 'item/started', params: { item: edit } } },
    { kind: 'observation', data: { ...edit, status: 'completed' } },
  ];
  const structured: ProviderEvent[] = [
    {
      kind: 'tool',
      phase: 'start',
      callId: 'c1',
      name: 'Bash',
      toolKind: 'exec',
      input: { command: 'make' },
      files: [],
    },
    { kind: 'tool', phase: 'progress', callId: 'c1', text: 'x' },
    { kind: 'tool', phase: 'end', callId: 'c1', status: 'ok', output: 'x', files: [] },
    {
      kind: 'tool',
      phase: 'start',
      callId: 'e1',
      name: 'Edit',
      toolKind: 'write',
      input: { file_path: 'src/a.ts', changes: [change] },
      files: ['src/a.ts'],
    },
    {
      kind: 'tool',
      phase: 'end',
      callId: 'e1',
      status: 'ok',
      output: 'src/a.ts\n@@ -1 +1 @@',
      files: ['src/a.ts'],
    },
  ];
  const fold = (rows: readonly unknown[]) =>
    summarizeExecutionLog(
      rows.map((data, index) => ({ seq: index + 1, event: { kind: 'provider', at: index, data } })),
      'codex',
    ).steps.map(({ kind, title, outcome, body }) => ({ kind, title, outcome, body }));
  const fresh = fold(structured);
  expect(fresh).toEqual(fold(legacy));
  expect(fresh.map((step) => step.body)).toEqual(['x', 'src/a.ts']);
});
