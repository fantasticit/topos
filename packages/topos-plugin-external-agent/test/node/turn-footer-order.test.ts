/**
 * **P0-B / B1：从真实组合函数出发，脚注帧的数量、位置与归属。**
 *
 * 平台展示端把脚注移出处理记录，依赖的是生产端发出的帧满足三件事：每轮恰好一帧、
 * 带 `placement: 'footer'`、与本轮工具同一个 `runId`。此前应用侧用例只用手写夹具，
 * 且顺序是「工具在脚注前」，与真实生产顺序（脚注在 `input` 时先发）相反；这里用
 * `createExternalSessionPresentation` 驱动一轮真实的 Codex 事件序列，钉住生产端的帧形。
 */
import { expect, it } from 'vitest';
import type { AgentEvent } from '@topos/core/protocol';
import type { PluginPresentOptions, PluginSessionPresenter } from '@topos/plugin-node-api';
import { EXTERNAL_TURN_FRAME } from '@/conversation-message.js';
import { createExternalSessionPresentation } from '@/node/session-presentation.js';
import type { ExternalTask, TaskEvent } from '@/task-types.js';
import { memoryFileLibrary } from './file-library-fixture.js';
import { ownerSessionFixture } from './owner-session-fixture.js';

interface Presented {
  readonly event: AgentEvent;
  readonly runId: string | undefined;
  readonly delivery: PluginPresentOptions['delivery'];
}

/** 平台呈现端口的替身：逐帧记下帧本身与它归属的运行、投递方式。 */
function presenterInto(seen: Presented[]): PluginSessionPresenter {
  return {
    async present(_target, events, options) {
      for (const event of events) {
        seen.push({ event, runId: options?.runId, delivery: options?.delivery });
      }
    },
  };
}

function displayOf(event: AgentEvent): Record<string, unknown> | undefined {
  if (event.type !== '$unknown' || event.unknownType !== EXTERNAL_TURN_FRAME) {
    return undefined;
  }
  const payload = event.payload as { display?: Record<string, unknown> } | undefined;
  return payload?.display;
}

function footersOf(seen: readonly Presented[]): Presented[] {
  return seen.filter((one) => displayOf(one.event)?.key === 'turn:i1');
}

function provider(at: number, data: unknown): TaskEvent {
  return { kind: 'provider', at, instructionId: 'i1', data };
}

function command(id: string, done: boolean): TaskEvent {
  const item = { id, type: 'commandExecution', command: `echo ${id}` };
  return done
    ? provider(3, {
        kind: 'observation',
        data: { ...item, status: 'completed', aggregatedOutput: id },
      })
    : provider(2, { kind: 'observation', data: { method: 'item/started', params: { item } } });
}

it('一轮真实事件序列只发一帧脚注，带 footer 位置、先于工具、与工具同属一次运行', async () => {
  const box = await ownerSessionFixture('external-footer-order');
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
      command('c1', false),
      command('c1', true),
      command('c2', false),
      command('c2', true),
      provider(4, { kind: 'text', text: '已完成', messageId: 'm1', done: true }),
      { kind: 'result', at: 5, instructionId: 'i1', data: { status: 'completed' } },
    ];
    for (const event of events) {
      await presentation.observe(task, event);
    }
    const beforeComplete = footersOf(seen).length;
    await presentation.complete(task);

    const footers = footersOf(seen);
    expect(beforeComplete).toBe(1);
    expect(footers).toHaveLength(1);
    expect(displayOf(footers[0]!.event)?.placement).toBe('footer');

    const footerIndex = seen.indexOf(footers[0]!);
    const tools = seen.filter((one) => one.event.type.startsWith('tool.'));
    expect(tools.filter((one) => one.event.type === 'tool.started')).toHaveLength(2);
    expect(footerIndex).toBeLessThan(seen.indexOf(tools[0]!));
    expect(new Set(tools.map((one) => one.runId))).toEqual(new Set([footers[0]!.runId]));
    expect(footers[0]!.delivery).toBe('both');
  } finally {
    await box.close();
  }
});
