import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { createProcessContext } from '@topos/core';
import {
  daemonHeartbeatPath,
  readHealth,
  serializeHeartbeat,
  type HealthVerdict,
} from '@topos/core/health';
import type { PluginCliCommandContext, PluginCliIo } from '@topos/core/extension';

import { AUTOMATION_CLI_COMMAND } from '@/cli/index.js';
import { AUTOMATION_ACTIONS, AUTOMATION_CREATE_HINT, parseAutomationArgs } from '@/cli/args.js';
import { AUTOMATION_CLI_EXIT_CODES, automationCommand } from '@/cli/command.js';
import { automationSchedulerStatusFor } from '@/cli/scheduler.js';
import { automationStoreFor } from '@/node/wiring.js';
import type { AutomationTask } from '@/types.js';

const NOW = 1_700_000_000_000;
const LIVE_PID = 4242;
const USER = 'local';
const temporary: string[] = [];

afterEach(async () => {
  await Promise.all(temporary.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function tempHome(): Promise<string> {
  const made = await mkdtemp(path.join(os.tmpdir(), 'topos-automation-cmd-'));
  temporary.push(made);
  return made;
}

interface Captured extends PluginCliIo {
  readonly outLines: string[];
  readonly errLines: string[];
}

function captureIo(): Captured {
  const outLines: string[] = [];
  const errLines: string[] = [];
  return {
    out: (text) => outLines.push(text),
    err: (text) => errLines.push(text),
    outLines,
    errLines,
  };
}

function healthOf(home: string): HealthVerdict {
  return readHealth({
    path: daemonHeartbeatPath(home),
    nowEpochMs: NOW,
    isProcessAlive: (pid) => pid === LIVE_PID,
  });
}

function contextOn(
  home: string,
  io: Captured,
  argv: readonly string[] = [],
): PluginCliCommandContext {
  return {
    argv,
    env: { TOPOS_HOME: home, TOPOS_USER: USER },
    cwd: home,
    homedir: home,
    io,
    services: {
      async openProcess() {
        const process = createProcessContext({ home, homedir: home });
        return { process, userId: USER, home: process.home, dispose: () => process.dispose() };
      },
      now: () => NOW,
      daemonHealth: () => healthOf(home),
    },
  };
}

function taskOf(overrides: Partial<AutomationTask> = {}): AutomationTask {
  return {
    taskId: 'daily-digest',
    name: '每日汇总',
    enabled: true,
    workspaceId: 'default',
    prompt: '汇总昨天的进展，写成一段话。',
    approvedMode: 'read-only',
    timeZone: 'UTC',
    graceSeconds: 300,
    effectiveRange: { fromDate: null, untilDate: null },
    trigger: { kind: 'calendar', cadence: { unit: 'daily' }, at: { hour: 9, minute: 0 } },
    ...overrides,
  };
}

async function withStore<T>(
  home: string,
  use: (store: ReturnType<typeof automationStoreFor>) => Promise<T>,
): Promise<T> {
  const process = createProcessContext({ home, homedir: home });
  try {
    return await use(automationStoreFor(process, USER));
  } finally {
    process.dispose();
  }
}

const plant = (home: string, overrides: Partial<AutomationTask> = {}): Promise<AutomationTask> =>
  withStore(home, (store) => store.writeTask(taskOf(overrides)));

const readBack = (home: string, taskId: string): Promise<AutomationTask | null> =>
  withStore(home, (store) => store.readTask(taskId));

async function writeRunningHeartbeat(home: string): Promise<void> {
  await writeFile(
    daemonHeartbeatPath(home),
    serializeHeartbeat({
      version: 1,
      pid: LIVE_PID,
      startedEpochMs: NOW - 30_000,
      beatEpochMs: NOW,
      lastScheduledEpochMs: NOW,
      supervision: 'platform',
      beatIntervalMs: 5_000,
      scheduleIntervalMs: 30_000,
      lifecycle: 'running',
    }),
  );
}

describe('automation 参数闭集', () => {
  it('五个动作均由插件解析，且没有 add', () => {
    expect(AUTOMATION_ACTIONS).toEqual(['list', 'show', 'rm', 'enable', 'disable']);
    expect(
      AUTOMATION_ACTIONS.map(
        (action) => parseAutomationArgs(action === 'list' ? [action] : [action, 'task']).ok,
      ),
    ).toEqual([true, true, true, true, true]);
  });

  it('缺动作、缺标识和多余参数均拒绝', () => {
    expect(parseAutomationArgs([]).ok).toBe(false);
    expect(parseAutomationArgs(['rm']).ok).toBe(false);
    expect(parseAutomationArgs(['list', 'extra']).ok).toBe(false);
  });

  it('add 的错误给出可执行的新建路径', () => {
    const parsed = parseAutomationArgs(['add', 'daily']);
    expect(parsed.ok).toBe(false);
    expect(parsed.ok ? '' : parsed.message).toContain('topos run');
    expect(AUTOMATION_CREATE_HINT).toContain('topos run');
  });
});

describe('automation 命令行为', () => {
  it('空列表与已有任务都能列出，且返回成功', async () => {
    const home = await tempHome();
    const empty = captureIo();
    expect(await automationCommand({ action: 'list' }, contextOn(home, empty))).toBe(
      AUTOMATION_CLI_EXIT_CODES.OK,
    );
    expect(empty.outLines.join('\n')).toContain('topos run');

    await plant(home);
    const filled = captureIo();
    expect(await automationCommand({ action: 'list' }, contextOn(home, filled))).toBe(
      AUTOMATION_CLI_EXIT_CODES.OK,
    );
    expect(filled.outLines.join('\n')).toContain('daily-digest');
  });

  it('后台服务状态每次取宿主健康事实', async () => {
    const stoppedHome = await tempHome();
    const runningHome = await tempHome();
    await writeRunningHeartbeat(runningHome);
    const stoppedIo = captureIo();
    const runningIo = captureIo();

    await automationCommand({ action: 'list' }, contextOn(stoppedHome, stoppedIo));
    await automationCommand({ action: 'list' }, contextOn(runningHome, runningIo));

    const stopped = automationSchedulerStatusFor(() => healthOf(stoppedHome)).detail;
    const running = automationSchedulerStatusFor(() => healthOf(runningHome)).detail;
    expect(stoppedIo.outLines.join('\n')).toContain(stopped);
    expect(runningIo.outLines.join('\n')).toContain(running);
    expect(stopped).not.toBe(running);
  });

  it('show 展示指令；不存在时返回三段式错误', async () => {
    const home = await tempHome();
    await plant(home);
    const found = captureIo();
    expect(
      await automationCommand({ action: 'show', taskId: 'daily-digest' }, contextOn(home, found)),
    ).toBe(AUTOMATION_CLI_EXIT_CODES.OK);
    expect(found.outLines.join('\n')).toContain('汇总昨天的进展');

    const missing = captureIo();
    expect(
      await automationCommand({ action: 'show', taskId: 'missing' }, contextOn(home, missing)),
    ).toBe(AUTOMATION_CLI_EXIT_CODES.ERROR);
    expect(missing.errLines.join('\n').split('\n')).toHaveLength(3);
  });

  it('rm、disable、enable 均改变真实存储', async () => {
    const home = await tempHome();
    await plant(home);
    expect(
      await automationCommand(
        { action: 'disable', taskId: 'daily-digest' },
        contextOn(home, captureIo()),
      ),
    ).toBe(AUTOMATION_CLI_EXIT_CODES.OK);
    expect((await readBack(home, 'daily-digest'))?.enabled).toBe(false);

    expect(
      await automationCommand(
        { action: 'enable', taskId: 'daily-digest' },
        contextOn(home, captureIo()),
      ),
    ).toBe(AUTOMATION_CLI_EXIT_CODES.OK);
    expect((await readBack(home, 'daily-digest'))?.enabled).toBe(true);

    expect(
      await automationCommand(
        { action: 'rm', taskId: 'daily-digest' },
        contextOn(home, captureIo()),
      ),
    ).toBe(AUTOMATION_CLI_EXIT_CODES.OK);
    expect(await readBack(home, 'daily-digest')).toBeNull();
  });

  it('不存在的目标不假装修改成功', async () => {
    const home = await tempHome();
    for (const action of ['show', 'rm', 'enable', 'disable'] as const) {
      const io = captureIo();
      expect(await automationCommand({ action, taskId: 'missing' }, contextOn(home, io))).toBe(
        AUTOMATION_CLI_EXIT_CODES.ERROR,
      );
      expect(io.errLines.join('\n').split('\n')).toHaveLength(3);
    }
  });
});

describe('插件 CLI Wire', () => {
  it.each([new Error('process-unavailable'), 'process-unavailable'])(
    '进程尚未打开的错误也转换为三段式失败',
    async (failure) => {
      const home = await tempHome();
      const io = captureIo();
      const context = contextOn(home, io, ['list']);
      const openProcess = vi.fn().mockRejectedValue(failure);
      const code = await AUTOMATION_CLI_COMMAND.run({
        ...context,
        services: { ...context.services, openProcess },
      });
      expect(code).toBe(AUTOMATION_CLI_EXIT_CODES.ERROR);
      expect(openProcess).toHaveBeenCalledOnce();
      expect(io.outLines).toEqual([]);
      expect(io.errLines).toHaveLength(1);
      expect(io.errLines[0]?.split('\n')).toHaveLength(3);
    },
  );

  it('存储初始化拒绝用户标识时释放已经打开的进程且只释放一次', async () => {
    const home = await tempHome();
    const io = captureIo();
    const context = contextOn(home, io, ['list']);
    const process = createProcessContext({ home, homedir: home });
    const dispose = vi.fn(() => process.dispose());
    const code = await AUTOMATION_CLI_COMMAND.run({
      ...context,
      services: {
        ...context.services,
        openProcess: async () => ({ process, home, userId: '../invalid', dispose }),
      },
    });
    expect(code).toBe(AUTOMATION_CLI_EXIT_CODES.ERROR);
    expect(dispose).toHaveBeenCalledOnce();
    expect(io.errLines[0]?.split('\n')).toHaveLength(3);
  });

  it.each([true, false])('重复设置启用状态 %s 保留真实任务内容', async (enabled) => {
    const home = await tempHome();
    await plant(home, { enabled });
    const before = await readBack(home, 'daily-digest');
    const io = captureIo();
    const code = await AUTOMATION_CLI_COMMAND.run(
      contextOn(home, io, [enabled ? 'enable' : 'disable', 'daily-digest']),
    );
    expect(code).toBe(AUTOMATION_CLI_EXIT_CODES.OK);
    expect(await readBack(home, 'daily-digest')).toEqual(before);
    expect(io.errLines).toEqual([]);
    expect(io.outLines).toHaveLength(1);
  });

  it('已到期任务仍可查询且不制造下一次执行时间', async () => {
    const home = await tempHome();
    await plant(home, { effectiveRange: { fromDate: null, untilDate: '2020-01-01' } });
    const io = captureIo();
    expect(await AUTOMATION_CLI_COMMAND.run(contextOn(home, io, ['list']))).toBe(
      AUTOMATION_CLI_EXIT_CODES.OK,
    );
    expect(io.errLines).toEqual([]);
    expect(io.outLines).toHaveLength(1);
  });

  it('PluginCliCommand 自己解析参数并执行，不依赖宿主专项 dispatch', async () => {
    const home = await tempHome();
    await plant(home);
    const io = captureIo();

    const code = await AUTOMATION_CLI_COMMAND.run(contextOn(home, io, ['list']));

    expect(code).toBe(AUTOMATION_CLI_EXIT_CODES.OK);
    expect(io.outLines.join('\n')).toContain('daily-digest');
    expect(io.errLines).toEqual([]);
  });

  it('参数错误由插件写入错误流并返回用法错误码', async () => {
    const home = await tempHome();
    const io = captureIo();

    const code = await AUTOMATION_CLI_COMMAND.run(contextOn(home, io, ['add']));

    expect(code).toBe(AUTOMATION_CLI_EXIT_CODES.USAGE);
    expect(io.errLines).toHaveLength(1);
  });
});
