import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createProcessContext, type ProcessContext } from '@topos/core';
import { afterEach, expect, it, vi } from 'vitest';

import { type AutomationRunRecord, type AutomationTask } from '@/index.js';
import { createManualRun, manualRefOfKey } from '@/node/manual-run.js';
import { createAutomationStore } from '@/node/store.js';
import { automationRunsDirSegments } from '@/node/user-data.js';

const opened: Array<{ ctx: ProcessContext; dir: string }> = [];
afterEach(async () => {
  for (const entry of opened.splice(0)) {
    entry.ctx.dispose();
    await rm(entry.dir, { recursive: true, force: true });
  }
});

const TASK: AutomationTask = {
  taskId: 'daily',
  name: '每日汇总',
  enabled: true,
  workspaceId: 'workspace',
  prompt: '汇总今天的进展',
  approvedMode: 'read-only',
  networkRead: false,
  timeZone: 'UTC',
  graceSeconds: 300,
  effectiveRange: { fromDate: null, untilDate: null },
  trigger: { kind: 'calendar', cadence: { unit: 'daily' }, at: { hour: 9, minute: 0 } },
};

async function fixture() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'topos-manual-run-'));
  const ctx = createProcessContext({ home: dir, homedir: dir });
  opened.push({ ctx, dir });
  const store = createAutomationStore({
    docs: ctx.docs,
    runs: ctx.storage.createEventStore<AutomationRunRecord>(
      path.join(ctx.home, ...automationRunsDirSegments('local')),
    ),
    userId: 'local',
    now: () => Date.UTC(2026, 8, 22, 9, 30),
    defaultTimeZone: 'UTC',
  });
  await store.writeTask(TASK);
  return store;
}

it('手动触发留下独立于计划窗口的记录，且不修改任务配置', async () => {
  const store = await fixture();
  const dispatch = vi.fn(async () => {});
  const run = createManualRun({ store, dispatch, now: () => Date.UTC(2026, 8, 22, 9, 30) });

  await run('daily');
  await run('daily');

  const records = await store.listRuns('daily');
  expect(records).toHaveLength(2);
  expect(new Set(records.map((record) => record.windowKey)).size).toBe(2);
  expect(records.every((record) => record.windowKey.startsWith('manual:'))).toBe(true);
  expect(dispatch).toHaveBeenCalledTimes(2);
  expect(await store.readTask('daily')).toEqual(TASK);
});

it('停用任务和能力停用时拒绝；交付失败补记失败而不声称成功', async () => {
  const store = await fixture();
  const enabled = vi.fn(() => false);
  const dispatch = vi.fn(async () => {
    throw new Error('SUBMIT_FAILED');
  });
  const run = createManualRun({ store, dispatch, now: Date.now, enabled });
  await expect(run('daily')).rejects.toThrow();
  expect(dispatch).not.toHaveBeenCalled();
  expect(await store.listRuns('daily')).toEqual([]);

  enabled.mockReturnValue(true);
  await expect(run('daily')).rejects.toThrow('SUBMIT_FAILED');
  expect((await store.listRuns('daily')).map((record) => record.status)).toEqual([
    'claimed',
    'failed',
  ]);

  await store.writeTask({ ...TASK, enabled: false });
  await expect(run('daily')).rejects.toThrow();
  expect(dispatch).toHaveBeenCalledTimes(1);
});

it('同一任务提交期间拒绝重复触发，提交完成后可再次运行', async () => {
  const store = await fixture();
  let release: (() => void) | undefined;
  const dispatch = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    )
    .mockResolvedValue(undefined);
  const run = createManualRun({ store, dispatch, now: Date.now });

  const first = run('daily');
  await vi.waitFor(() => expect(dispatch).toHaveBeenCalledTimes(1));
  await expect(run('daily')).rejects.toThrow();
  release?.();
  await first;
  await run('daily');
  expect(dispatch).toHaveBeenCalledTimes(2);
});

it('任务缺失与重复领取分别给出稳定错误码', async () => {
  const missing = createManualRun({
    store: {
      readTask: async () => null,
      claimRun: async () => null,
      appendRun: async () => {
        throw new Error('不可达');
      },
    },
    dispatch: async () => undefined,
    now: () => 1,
  });
  await expect(missing('gone')).rejects.toMatchObject({ code: 'AUTOMATION_TASK_NOT_FOUND' });

  const duplicate = createManualRun({
    store: {
      readTask: async () => TASK,
      claimRun: async () => null,
      appendRun: async () => {
        throw new Error('不可达');
      },
    },
    dispatch: async () => undefined,
    now: () => 1,
  });
  await expect(duplicate(TASK.taskId)).rejects.toMatchObject({
    code: 'AUTOMATION_MANUAL_RUN_DUPLICATE',
  });
});

it('非 Error 的提交失败也原样抛出，并把可读原因写入记录', async () => {
  const store = await fixture();
  const run = createManualRun({
    store,
    dispatch: async () => Promise.reject('连接断开'),
    now: () => 1,
  });

  await expect(run(TASK.taskId)).rejects.toBe('连接断开');
  expect((await store.listRuns(TASK.taskId)).at(-1)?.detail).toContain('连接断开');
});

it('手工键拒绝坏形状与无法解码的任务标识', () => {
  expect(manualRefOfKey('scheduled:key')).toBeUndefined();
  expect(manualRefOfKey('manual:%E0%A4%A:1:00000000-0000-0000-0000-000000000000')).toBeUndefined();
});
