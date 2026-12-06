import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createProcessContext, type ProcessContext } from '@topos/core';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AutomationRunRecord, AutomationRunStatus, AutomationTask } from '@/index.js';
import type { AutomationStore } from '@/node/index.js';
import { failureNoticeControl } from '@/node/failure-notices.js';
import { deliverFailureNotices } from '@/surface/failure-notices.js';

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) {
    await cleanup();
  }
});

function task(taskId: string, trigger: AutomationTask['trigger']): AutomationTask {
  return {
    taskId,
    name: `任务${taskId}`,
    workspaceId: 'w',
    enabled: true,
    prompt: '执行检查。',
    approvedMode: 'read-only',
    networkRead: false,
    timeZone: 'UTC',
    graceSeconds: 300,
    effectiveRange: { fromDate: null, untilDate: null },
    trigger,
  };
}

const LATER = { kind: 'once', atEpochMs: 4_102_444_800_000 } as const;

/** 时刻全部由用例给定：运行记录的 `at` 与通知基线都不取墙钟。 */
async function fixture(baseline: number) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'topos-automation-notices-'));
  const process: ProcessContext = createProcessContext({ home: dir, homedir: dir });
  cleanups.push(async () => {
    process.dispose();
    await rm(dir, { recursive: true, force: true });
  });
  const tasks: AutomationTask[] = [];
  const runs = new Map<string, AutomationRunRecord[]>();
  const store = {
    listTasks: async () => tasks,
    listRuns: async (taskId: string) => runs.get(taskId) ?? [],
  } as unknown as AutomationStore;
  const add = (one: AutomationTask) => {
    tasks.push(one);
    return (at: number, status: AutomationRunStatus, windowKey: string, detail?: string) => {
      runs.set(one.taskId, [
        ...(runs.get(one.taskId) ?? []),
        { taskId: one.taskId, windowKey, at, status, detail, task: one },
      ]);
    };
  };
  const control = (method: string, params: Record<string, unknown> = {}) =>
    failureNoticeControl(
      { runtime: process, userId: 'local' },
      store,
      method,
      params,
      () => baseline,
    );
  const deliver = vi.fn(async (_payload: unknown) => ({ status: 'delivered' }));
  const client = {
    call: (method: string, params?: Record<string, unknown>) =>
      method === 'notification.deliver' ? deliver(params) : Promise.resolve(null),
    callControl: (method: string, params?: Readonly<Record<string, unknown>>) =>
      control(method, { ...params }),
  };
  return { add, deliver, client };
}

describe('定时任务失败通知', () => {
  it('首次启用前的失败不补发；此后的失败（含 Webhook 触发）各发一条，送达后不再重发', async () => {
    const fx = await fixture(100);
    const daily = fx.add(task('daily', LATER));
    const hook = fx.add(task('hook', { kind: 'webhook' }));
    daily(50, 'failed', 'manual:daily:50:old', '旧的失败。');

    expect(await deliverFailureNotices(fx.client)).toBe(0);
    daily(200, 'failed', 'manual:daily:200:new', '命令以退出码 1 结束。');
    hook(300, 'failed', 'webhook:hook:300:new', '本次执行未能启动');

    expect(await deliverFailureNotices(fx.client)).toBe(2);
    expect(fx.deliver.mock.calls.map(([payload]) => payload)).toEqual([
      { title: '定时任务执行失败', body: '任务daily：命令以退出码 1 结束。点击查看运行记录。' },
      { title: '定时任务执行失败', body: '任务hook：本次执行未能启动。点击查看运行记录。' },
    ]);
    expect(await deliverFailureNotices(fx.client)).toBe(0);
  });

  it('同一任务连续失败只发最新一条；最新一次成功则不发', async () => {
    const fx = await fixture(100);
    const daily = fx.add(task('daily', LATER));
    const other = fx.add(task('other', LATER));
    await deliverFailureNotices(fx.client);
    daily(200, 'failed', 'manual:daily:200:a', '第一次');
    daily(300, 'failed', 'manual:daily:300:b', '第二次');
    other(200, 'failed', 'manual:other:200:c', '失败');
    other(400, 'succeeded', 'manual:other:400:d');

    await deliverFailureNotices(fx.client);

    expect(fx.deliver.mock.calls.map(([payload]) => payload)).toEqual([
      { title: '定时任务执行失败', body: '任务daily：第二次。点击查看运行记录。' },
    ]);
  });

  it('通知未能送达（未授权）时不确认，下一轮重试；通知开关关闭时视为已处理', async () => {
    const fx = await fixture(100);
    const daily = fx.add(task('daily', LATER));
    await deliverFailureNotices(fx.client);
    daily(200, 'failed', 'manual:daily:200:a', '失败');

    fx.deliver.mockResolvedValueOnce({ status: 'unavailable' });
    expect(await deliverFailureNotices(fx.client)).toBe(0);
    fx.deliver.mockResolvedValueOnce({ status: 'disabled' });
    expect(await deliverFailureNotices(fx.client)).toBe(1);
    expect(await deliverFailureNotices(fx.client)).toBe(0);
    expect(fx.deliver).toHaveBeenCalledTimes(2);
  });
});
