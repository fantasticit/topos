/**
 * **引擎会话的执行过程与产出文件（按推荐补充裁决）。**
 *
 * 模型优先绑定的引擎会话整条由本插件持有：过程帧此前只经 `observeBound` 实时推送、不落盘，
 * 刷新后处理记录为空；产出文件也不进资料库。现在与对话投递任务走同一台呈现状态机
 * （`createExternalSessionPresentation`）：工具帧与入库帧落盘（`both`），本轮脚注带
 * `placement: 'footer'`、先于工具、与工具同属一次运行（P0-B 不回退）。正文由会话自己的
 * `assistant.message` 承载，这里**不再发具名发言帧**，否则同一句回复会出现两次。
 */
import { writeFile } from 'node:fs/promises';
import path from 'node:path';

import { expect, it } from 'vitest';
import type { AgentEvent } from '@topos/core/protocol';
import type { PluginPresentOptions, PluginSessionPresenter } from '@topos/plugin-node-api';
import { pluginEventType } from '@topos/plugin-contract';
import { EXTERNAL_TURN_FRAME } from '@/conversation-message.js';
import { EXTERNAL_AGENT_PLUGIN_ID } from '@/session-events.js';

/** 具名发言帧的类型：引擎会话的正文由会话自己的回复承载，这种帧一帧都不该出现。 */
const SPEECH_FRAME = pluginEventType(EXTERNAL_AGENT_PLUGIN_ID, 'speech');
import { createExternalSessionPresentation } from '@/node/session-presentation.js';
import type { ExternalTask, TaskEvent } from '@/task-types.js';
import { memoryFileLibrary } from '@test/node/file-library-fixture.js';
import { ownerSessionFixture } from '@test/node/owner-session-fixture.js';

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

function isFrame(event: AgentEvent, type: string): boolean {
  return event.type === '$unknown' && event.unknownType === type;
}

function placementOf(event: AgentEvent): unknown {
  const payload = (event as { payload?: { display?: { placement?: unknown } } }).payload;
  return payload?.display?.placement;
}

function provider(at: number, data: unknown): TaskEvent {
  return { kind: 'provider', at, instructionId: 'i1', data };
}

function fileChange(file: string, done: boolean): TaskEvent {
  const item = { id: 'f1', type: 'fileChange', changes: [] as unknown[] };
  return done
    ? provider(3, {
        kind: 'observation',
        data: {
          ...item,
          status: 'completed',
          changes: [{ path: file, kind: { type: 'add' }, diff: 'x' }],
        },
      })
    : provider(2, { kind: 'observation', data: { method: 'item/started', params: { item } } });
}

function taskOf(root: string, overrides: Record<string, unknown>): ExternalTask {
  return {
    id: 't1',
    sessionId: 'parent',
    ownerSessionId: 'parent',
    workspaceId: 'workspace',
    profile: { id: 'engine:codex', provider: 'codex', name: 'Codex' },
    current: { id: 'i1' },
    directory: { project: root, cwd: root },
    ...overrides,
  } as unknown as ExternalTask;
}

async function driveTurn(task: ExternalTask, root: string) {
  const seen: Presented[] = [];
  const files = memoryFileLibrary();
  const presentation = createExternalSessionPresentation({
    openSession: async () => box!.owner,
    presenter: presenterInto(seen),
    files,
  });
  const page = path.join(root, 'page.html');
  await writeFile(page, 'PAGE');
  await writeFile(path.join(root, 'linked.html'), 'LINKED');
  const events: TaskEvent[] = [
    { kind: 'input', at: 1, instructionId: 'i1' },
    provider(2, { kind: 'thinking', text: '先看看' }),
    fileChange(page, false),
    fileChange(page, true),
    provider(4, {
      kind: 'text',
      text: `已完成 [链接](${path.join(root, 'linked.html')})`,
      messageId: 'm1',
      done: true,
    }),
    { kind: 'result', at: 5, instructionId: 'i1', data: { status: 'completed' } },
  ];
  for (const event of events) {
    await presentation.observe(task, event);
  }
  await presentation.complete(task);
  return { seen, files };
}

let box: Awaited<ReturnType<typeof ownerSessionFixture>> | undefined;

it('引擎会话：工具帧与入库落盘，脚注每轮一帧、footer、先于工具且同属一次运行，不发发言帧', async () => {
  box = await ownerSessionFixture('engine-presentation');
  try {
    const { seen, files } = await driveTurn(taskOf(box.root, {}), box.root);

    const tools = seen.filter((one) => one.event.type.startsWith('tool.'));
    expect(tools.length).toBeGreaterThan(0);
    expect(new Set(tools.map((one) => one.delivery))).toEqual(new Set(['both']));

    const footers = seen.filter((one) => isFrame(one.event, EXTERNAL_TURN_FRAME));
    expect(footers).toHaveLength(1);
    expect(placementOf(footers[0]!.event)).toBe('footer');
    expect(seen.indexOf(footers[0]!)).toBeLessThan(seen.indexOf(tools[0]!));
    expect(new Set(tools.map((one) => one.runId))).toEqual(new Set([footers[0]!.runId]));

    expect(seen.filter((one) => isFrame(one.event, SPEECH_FRAME))).toEqual([]);
    // 同一文件在定稿与收尾各交一次，去重归资料库（真实入库去重见验收包）；这里只看交了哪些。
    expect([...new Set(files.published.map((one) => one.name))].sort()).toEqual([
      'linked.html',
      'page.html',
    ]);
  } finally {
    await box.close();
  }
});

it('非引擎合成档案的任务不经这条呈现', async () => {
  box = await ownerSessionFixture('engine-presentation-other');
  try {
    const { seen, files } = await driveTurn(
      taskOf(box.root, { profile: { id: 'codex-user', provider: 'codex', name: 'Codex' } }),
      box.root,
    );
    expect(seen).toEqual([]);
    expect(files.published).toEqual([]);
  } finally {
    await box.close();
  }
});
