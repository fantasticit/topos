/**
 * `<ws>/work/` 里改造之前落盘的工作项：执行者还是裸的 `subagent` / `member`。
 *
 * 用户裁决（design §23.4）：**不兼容——读到即给出明确错误、不执行、不迁移。**
 *
 *  - **明确错误**：读这棵树的那一刻就报，带上是哪一项、旧值是什么、该怎么处理；
 *    不许静默跳过（那条项会从清单里莫名消失），也不许当成「本来就没有执行体」的一档
 *    放过去（它会永远停在待办，而没有任何一处说得出为什么）；
 *  - **不执行**：读不出树，派发那一层根本走不到；
 *  - **不迁移**：盘上的旧记录一个字节都不改。
 *
 * 只认这两个旧值：它们是改造前的两支硬编码执行者，今天已改走能力块信封
 * （`{ kind: 'extension', extKind }`），盘上再出现就只可能是旧数据。
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createLocalEventStore } from '@core/store/local/event-store';
import type { EventStore } from '@core/store/types';

import { DEFAULT_WORK_STREAM_ID, WORK_RECORD_TYPE, createWorkStore } from '@/store';
import { applyWorkOperation } from '@/tree';
import { WorkError } from '@/types';

const roots: string[] = [];

afterEach(async () => {
  for (const root of roots.splice(0)) {
    await rm(root, { recursive: true, force: true });
  }
});

async function workspace(): Promise<{
  readonly root: string;
  readonly store: EventStore<unknown>;
  readonly open: () => ReturnType<typeof createWorkStore>;
}> {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-work-legacy-'));
  roots.push(root);
  const store = createLocalEventStore({ root }) as EventStore<unknown>;
  return {
    root,
    store,
    open: () =>
      createWorkStore({
        session: {
          sessionId: 's1',
          streamId: 's1',
          store: createLocalEventStore({ root: path.join(root, 'session-work') }),
        },
        workspaceStore: store,
        applyOperation: applyWorkOperation,
      }),
  };
}

function item(id: string, assignee: Readonly<Record<string, unknown>>) {
  return {
    id,
    title: `旧数据 ${id}`,
    status: 'pending',
    scope: 'workspace',
    assignee,
    origin: { kind: 'model' },
  };
}

function createRecord(order: number, value: ReturnType<typeof item>) {
  return {
    type: WORK_RECORD_TYPE,
    stream: 'workspace',
    order,
    at: 1,
    op: { kind: 'create', item: value },
  };
}

async function rejection(load: Promise<unknown>): Promise<WorkError> {
  const error = await load.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  if (!(error instanceof WorkError)) {
    throw new Error(`应当以 WorkError 拒绝，实际是 ${String(error)}`);
  }
  return error;
}

describe('改造前落盘的裸执行者', () => {
  it.each([
    ['subagent', { kind: 'subagent', expert: 'researcher' }],
    ['member', { kind: 'member', member: '撰稿' }],
  ])('建项记录里的裸 %s：读取即明确报错，点名那一项与旧值', async (legacy, assignee) => {
    const ws = await workspace();
    await ws.store.append(DEFAULT_WORK_STREAM_ID, [createRecord(1, item('w-old', assignee))]);

    const error = await rejection(ws.open().load());

    expect(error.code).toBe('legacy-assignee');
    expect(error.message).toContain('w-old');
    expect(error.message).toContain(legacy);
  });

  it('改派记录与结转记录里的旧值同样被认出来', async () => {
    const ws = await workspace();
    await ws.store.append(DEFAULT_WORK_STREAM_ID, [
      createRecord(1, item('w-1', { kind: 'self' })),
      {
        type: WORK_RECORD_TYPE,
        stream: 'workspace',
        order: 2,
        at: 1,
        op: { kind: 'update', id: 'w-1', assignee: { kind: 'member', member: '撰稿' } },
      },
    ]);
    const carried = await workspace();
    await carried.store.append(DEFAULT_WORK_STREAM_ID, [
      {
        type: WORK_RECORD_TYPE,
        stream: 'workspace',
        order: 1,
        at: 1,
        carryOver: item('w-2', { kind: 'subagent' }),
        from: { stream: 'session', sessionId: 's0' },
      },
    ]);

    expect((await rejection(ws.open().load())).code).toBe('legacy-assignee');
    expect((await rejection(carried.open().load())).code).toBe('legacy-assignee');
  });

  it('不迁移：读过之后盘上的旧记录逐字节不变', async () => {
    const ws = await workspace();
    await ws.store.append(DEFAULT_WORK_STREAM_ID, [
      createRecord(1, item('w-old', { kind: 'subagent' })),
    ]);
    const file = path.join(ws.root, DEFAULT_WORK_STREAM_ID, 'events-00000.jsonl');
    const before = await readFile(file);

    await rejection(ws.open().load());
    await rejection(ws.open().apply([{ kind: 'update', id: 'w-old', title: '改个标题' }]));

    expect(await readFile(file)).toEqual(before);
  });

  it('当前形状一律照常读：内置三支与能力块信封都不受这道闸影响', async () => {
    const ws = await workspace();
    await ws.store.append(DEFAULT_WORK_STREAM_ID, [
      createRecord(1, item('w-1', { kind: 'self' })),
      createRecord(2, item('w-2', { kind: 'user' })),
      createRecord(3, item('w-3', { kind: 'extension', extKind: 'topos.subagent', params: {} })),
    ]);

    expect((await ws.open().load()).map((one) => one.id)).toEqual(['w-1', 'w-2', 'w-3']);
  });
});
