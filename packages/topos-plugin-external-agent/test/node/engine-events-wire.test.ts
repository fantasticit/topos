/**
 * **P2-1 接线：适配器定形的事件从真实组合函数出发，落成与旧观察相同的会话帧。**
 *
 * 同一轮 Codex 命令（开始 → 两段输出 → 失败退出）和一段公开推理摘要，分别以旧任务日志的
 * `observation` 形状与新的 `tool` / `thinking` 形状喂进 `createExternalSessionPresentation`，
 * 平台呈现端口收到的帧、归属运行与投递方式逐条相同。
 */
import { expect, it } from 'vitest';
import type { AgentEvent } from '@topos/core/protocol';
import type { PluginPresentOptions, PluginSessionPresenter } from '@topos/plugin-node-api';
import { createExternalSessionPresentation } from '@/node/session-presentation.js';
import type { ProviderEvent } from '@/ports.js';
import type { ExternalTask, TaskEvent } from '@/task-types.js';
import { memoryFileLibrary } from './file-library-fixture.js';
import { ownerSessionFixture } from './owner-session-fixture.js';

interface Presented {
  readonly event: AgentEvent;
  readonly runId: string | undefined;
  readonly delivery: PluginPresentOptions['delivery'];
}

function presenterInto(seen: Presented[]): PluginSessionPresenter {
  return {
    async present(_target, events, options) {
      for (const event of events) {
        seen.push({ event, runId: options?.runId, delivery: options?.delivery });
      }
    },
  };
}

const item = { id: 'c1', type: 'commandExecution', command: 'make' };

const LEGACY: ProviderEvent[] = [
  {
    kind: 'observation',
    data: { method: 'item/reasoning/summaryTextDelta', params: { delta: '先看构建' } },
  },
  { kind: 'observation', data: { method: 'item/started', params: { item } } },
  {
    kind: 'observation',
    data: { method: 'item/commandExecution/outputDelta', params: { itemId: 'c1', delta: 'a\n' } },
  },
  {
    kind: 'observation',
    data: { method: 'item/commandExecution/outputDelta', params: { itemId: 'c1', delta: 'b\n' } },
  },
  { kind: 'observation', data: { ...item, status: 'failed', aggregatedOutput: 'a\nb\n' } },
];

const STRUCTURED: ProviderEvent[] = [
  { kind: 'thinking', text: '先看构建' },
  {
    kind: 'tool',
    phase: 'start',
    callId: 'c1',
    name: 'Bash',
    toolKind: 'exec',
    input: { command: 'make' },
    files: [],
  },
  { kind: 'tool', phase: 'progress', callId: 'c1', text: 'a\n' },
  { kind: 'tool', phase: 'progress', callId: 'c1', text: 'b\n' },
  {
    kind: 'tool',
    phase: 'end',
    callId: 'c1',
    status: 'ok',
    output: 'a\nb\n',
    files: [],
    commandFailed: true,
  },
];

/** 两次运行各用一个临时目录；比较前把它换成同一个占位，其余逐字节比。 */
async function present(
  provider: readonly ProviderEvent[],
  mode: 'live' | 'restore' = 'live',
): Promise<Presented[]> {
  const box = await ownerSessionFixture('engine-events-wire');
  try {
    const seen: Presented[] = [];
    const task = {
      id: 't1',
      ownerSessionId: 'parent',
      workspaceId: 'workspace',
      delivery: 'conversation',
      profile: { provider: 'codex', name: 'Codex' },
      current: { id: 'i1' },
      directory: { project: box.root, cwd: box.root },
    } as unknown as ExternalTask;
    const presentation = createExternalSessionPresentation({
      openSession: async () => box.owner,
      presenter: presenterInto(seen),
      files: memoryFileLibrary(),
    });
    const events: TaskEvent[] = [
      { kind: 'input', at: 1, instructionId: 'i1' },
      ...provider.map((data, index) => ({
        kind: 'provider' as const,
        at: 2 + index,
        instructionId: 'i1',
        data,
      })),
      { kind: 'result', at: 99, instructionId: 'i1', data: { status: 'completed' } },
    ];
    if (mode === 'restore') {
      // 宿主重启后从任务日志补帧：会话里一帧都没有，工具帧与思考都要从日志重建。
      await presentation.restoreFiles(
        { ...task, status: 'completed' } as ExternalTask,
        events.map((event) => ({ event })),
      );
    } else {
      for (const event of events) {
        await presentation.observe(task, event);
      }
      await presentation.complete(task);
    }
    const text = JSON.stringify(seen).replace(/topos-engine-events-wire-[A-Za-z0-9]+/gu, 'box');
    return JSON.parse(text) as Presented[];
  } finally {
    await box.close();
  }
}

it('定形事件与旧观察经真实呈现组合落成同一串帧，输出只出现一次', async () => {
  const legacy = await present(LEGACY);
  const structured = await present(STRUCTURED);
  expect(JSON.stringify(structured)).toBe(JSON.stringify(legacy));
  const tools = structured.filter((one) => one.event.type.startsWith('tool.'));
  expect(tools.map((one) => one.event.type)).toEqual([
    'tool.started',
    'tool.progress',
    'tool.progress',
    'tool.progress',
    'tool.finished',
  ]);
  const output = tools
    .slice(1, 3)
    .map((one) => (one.event.type === 'tool.progress' ? one.event.text : ''))
    .join('');
  expect(output).toBe('a\nb\n');
});

it('宿主重启后从任务日志补帧：定形事件与旧观察补出同一串工具帧与思考', async () => {
  const legacy = await present(LEGACY, 'restore');
  const structured = await present(STRUCTURED, 'restore');
  expect(JSON.stringify(structured)).toBe(JSON.stringify(legacy));
  const types = structured.map((one) => one.event.type);
  expect(types).toContain('tool.started');
  expect(types).toContain('tool.finished');
  expect(JSON.stringify(structured)).toContain('先看构建');
});
