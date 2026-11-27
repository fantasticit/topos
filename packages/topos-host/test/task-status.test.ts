import { expect, it } from 'vitest';
import { projectTaskStatus } from '@/task-status.js';
import { taskStatusSnapshot } from '@/task-status.js';
import { ToposHost } from '@/host.js';
import { openSessionLog } from '@topos/core';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

it('空闲任务不伪造完成，停止与失败有不同终态', () => {
  expect(projectTaskStatus({ phase: 'idle' })).toBe('idle');
  expect(projectTaskStatus({ phase: 'idle', outcome: 'stopped' })).toBe('stopped');
  expect(projectTaskStatus({ phase: 'error' })).toBe('failed');
  expect(projectTaskStatus({ phase: 'needs-input' })).toBe('needs-input');
  expect(projectTaskStatus({ phase: 'running', outcome: 'completed' })).toBe('running');
});

it('快照覆盖其他工作区，空闲不等于成功，增量终态能更新代际版本', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-task-status-'));
  const host = new ToposHost({ home, homedir: path.join(home, 'home') });
  try {
    await host.createWorkspace('one', '甲');
    await host.createWorkspace('two', '乙');
    await host.createSession('first', 'one');
    await host.createSession('second', 'two');
    const first = await taskStatusSnapshot(host);
    expect(first.items.map((item) => item.workspaceId).sort()).toEqual(['one', 'two']);
    expect(first.items.every((item) => item.state === 'idle')).toBe(true);
    expect((await taskStatusSnapshot(host)).revision).toBe(first.revision);
    const log = openSessionLog({
      store: (await host.workspaceOf('two')).events,
      sessionId: 'second',
    });
    await log.append([
      {
        type: 'run.settled',
        status: 'ok',
        runId: 'run-one',
        usage: {
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          turns: 0,
          wallMs: 0,
        },
        steps: 0,
      },
    ]);
    const completed = await taskStatusSnapshot(host);
    expect(completed.epoch).toBe(first.epoch);
    expect(completed.revision).toBeGreaterThan(first.revision);
    expect(completed.items.find((item) => item.sessionId === 'second')?.state).toBe('completed');
    await log.append([
      {
        type: 'run.settled',
        status: 'interrupted',
        runId: 'run-two',
        usage: {
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          turns: 0,
          wallMs: 0,
        },
        steps: 0,
      },
    ]);
    expect(
      (await taskStatusSnapshot(host)).items.find((item) => item.sessionId === 'second')?.state,
    ).toBe('stopped');
  } finally {
    await host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
