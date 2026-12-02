import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, expect, it, vi } from 'vitest';
import { createProcessContext } from '@topos/core';
import { createAutomationDispatch } from '@/node/dispatch.js';
import { readScriptRun } from '@/node/script-runner.js';
import type { AutomationTask } from '@/index.js';
const homes: string[] = [];
afterEach(async () => {
  await Promise.all(homes.splice(0).map((p) => rm(p, { recursive: true, force: true })));
});
it.each([
  [0, 2, 0, 'skipped', 2],
  [2, 0, 0, 'blocked', 1],
  [0, 0, 2, 'failed', 3],
  [0, 0, 0, 'succeeded', 3],
])('前检和脚本退出码按阶段解释：%s/%s/%s', async (syntax, check, main, state, launches) => {
  const home = await mkdtemp(path.join(tmpdir(), 'topos-script-'));
  homes.push(home);
  await writeFile(path.join(home, 'check.sh'), 'exit 0');
  const runtime = createProcessContext({ home: path.join(home, 'data') });
  const codes = [syntax, check, main];
  const submit = vi.fn();
  const launch = vi.fn(async () => ({
    exited: Promise.resolve({ code: codes.shift()! }),
    write: async () => undefined,
    end() {},
    stop: async () => undefined,
  }));
  const context = {
    runtime,
    userId: 'local',
    agent: { createSession: vi.fn(), submit },
    workspace: { rootOf: async () => home },
    processTasks: {
      open: async () => ({
        processes: { launch, workspaceCwd: { kind: 'workspace' } },
        close: async () => undefined,
      }),
    },
  } as never;
  const task = {
    taskId: 'script',
    name: '本机校验',
    enabled: true,
    workspaceId: 'w',
    prompt: '脚本执行',
    approvedMode: 'read-only',
    networkRead: false,
    timeZone: 'UTC',
    graceSeconds: 300,
    effectiveRange: { fromDate: null, untilDate: null },
    trigger: { kind: 'once', atEpochMs: 1 },
    precheck: { runtime: 'sh', path: 'check.sh', args: [], timeoutMs: 1000 },
    execution: {
      kind: 'script',
      script: { runtime: 'sh', path: 'check.sh', args: [], timeoutMs: 1000 },
    },
  } satisfies AutomationTask;
  const window = { startEpochMs: 1, idempotencyKey: 'window' };
  await createAutomationDispatch(context)(task, window);
  expect(launch).toHaveBeenCalledTimes(launches);
  expect(submit).not.toHaveBeenCalled();
  expect((await readScriptRun({ home, runtime, userId: 'local' }, 'window'))?.value.state).toBe(
    state,
  );
});

it('取消等待进程退出、附件回收和最终记录，不重放同一窗口', async () => {
  const { runScriptTask, cancelScriptRuns } = await import('@/node/script-runner.js');
  const home = await mkdtemp(path.join(tmpdir(), 'topos-script-cancel-'));
  homes.push(home);
  await writeFile(path.join(home, 'run.sh'), 'exit 0');
  const runtime = createProcessContext({ home: path.join(home, 'data') });
  let exit!: (v: { code: number }) => void;
  let started!: () => void;
  const launched = new Promise<void>((resolve) => {
    started = resolve;
  });
  const closed = vi.fn(async () => undefined);
  const launch = vi.fn(async () => {
    const exited = new Promise<{ code: number }>((resolve) => {
      exit = resolve;
    });
    started();
    return {
      exited,
      write: async () => undefined,
      end() {},
      stop: async () => {
        exit({ code: 137 });
      },
    };
  });
  const c = {
    runtime,
    userId: 'local',
    workspace: { rootOf: async () => home },
    processTasks: { open: async () => ({ processes: { launch }, close: closed }) },
  } as never;
  const task = {
    taskId: 'cancel',
    name: '本机执行',
    enabled: true,
    workspaceId: 'w',
    prompt: '脚本',
    approvedMode: 'read-only',
    networkRead: false,
    timeZone: 'UTC',
    graceSeconds: 300,
    effectiveRange: { fromDate: null, untilDate: null },
    trigger: { kind: 'once', atEpochMs: 1 },
    execution: {
      kind: 'script',
      script: { runtime: 'sh', path: 'run.sh', args: [], timeoutMs: 10000 },
    },
  } satisfies AutomationTask;
  const window = { startEpochMs: 1, idempotencyKey: 'cancel-window' };
  const pending = runScriptTask(c, task, window);
  const duplicate = runScriptTask(c, task, window);
  await launched;
  await cancelScriptRuns({ runtime, userId: 'local' }, task.taskId);
  expect(closed).toHaveBeenCalledOnce();
  expect((await pending).state).toBe('cancelled');
  expect((await duplicate).state).toBe('cancelled');
  expect((await runScriptTask(c, task, window)).state).toBe('cancelled');
  expect(launch).toHaveBeenCalledOnce();
});
