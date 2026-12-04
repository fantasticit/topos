import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createProcessContext, type ProcessContext } from '@topos/core';
import { daemonHeartbeatPath, serializeHeartbeat } from '@topos/core/health';
import type { PluginAgentAccess } from '@topos/plugin-node-api';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  automationBackgroundService,
  createAutomationBackgroundService,
} from '@/node/background-service.js';
import {
  automationDispatchFor,
  automationDowntimeFor,
  automationManualRunFor,
  automationSchedulerProbeFor,
  automationStoreFor,
} from '@/node/host-state.js';
import { resolveSchedulerStatus } from '@/node/wiring.js';
import { readSchedulerProgress, schedulerProgressPath } from '@/node/scheduler-progress.js';

const opened: Array<{ ctx: ProcessContext; dir: string }> = [];

afterEach(async () => {
  for (const entry of opened.splice(0)) {
    entry.ctx.dispose();
    await rm(entry.dir, { recursive: true, force: true });
  }
});

async function runtime(): Promise<ProcessContext> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'topos-automation-background-'));
  const ctx = createProcessContext({ home: dir, homedir: dir });
  opened.push({ ctx, dir });
  return ctx;
}

function agentAccess() {
  const unsubscribe = vi.fn();
  const subscribe = vi.fn<PluginAgentAccess['subscribe']>(() => unsubscribe);
  const agent: PluginAgentAccess = {
    session: () => undefined,
    createSession: async () => undefined,
    submit: async () => undefined,
    selectSummon: async () => undefined,
    readInputOutcome: async () => ({ seen: false, settled: false, text: '', attachments: [] }),
    listPending: () => [],
    pending: () => undefined,
    answer: () => false,
    cancel: () => undefined,
    subscribe,
  };
  return { agent, subscribe, unsubscribe };
}

function writeCalendarTask(store: ReturnType<typeof automationStoreFor>, taskId: string) {
  return store.writeTask({
    taskId,
    name: '检查退出保护',
    enabled: true,
    workspaceId: 'w1',
    prompt: '核对结果',
    approvedMode: 'read-only',
    networkRead: false,
    timeZone: 'UTC',
    graceSeconds: 300,
    effectiveRange: { fromDate: null, untilDate: null },
    trigger: { kind: 'calendar', cadence: { unit: 'daily' }, at: { hour: 9, minute: 0 } },
  });
}

describe('Automation 标准后台服务贡献', () => {
  it('启动时装入派发与手动运行，关闭时连同结局订阅一起撤销', async () => {
    const process = await runtime();
    const ports = agentAccess();
    const owner = { process, userId: 'local' };
    const ticks: Array<() => void> = [];
    let clock = 1_000;
    await writeFile(
      daemonHeartbeatPath(process.home),
      serializeHeartbeat({
        version: 1,
        pid: globalThis.process.pid,
        startedEpochMs: 100,
        beatEpochMs: 900,
        supervision: 'platform',
        beatIntervalMs: 100,
        lifecycle: 'running',
      }),
    );
    const service = createAutomationBackgroundService({
      now: () => clock,
      tickIntervalMs: 100,
      schedule: (tick) => {
        ticks.push(tick);
        return () => ticks.splice(ticks.indexOf(tick), 1);
      },
    });

    const handle = await service.start({
      home: process.home,
      runtime: process,
      userId: owner.userId,
      agent: ports.agent,
    });

    expect(ports.subscribe).toHaveBeenCalledOnce();
    expect(automationDispatchFor(owner)).toEqual(expect.any(Function));
    expect(automationManualRunFor(owner)).toEqual(expect.any(Function));
    expect(automationDowntimeFor(owner)?.()).toEqual({ lastAliveEpochMs: 900 });
    expect(ticks).toHaveLength(1);

    await vi.waitFor(async () => {
      expect((await resolveSchedulerStatus(automationSchedulerProbeFor(owner))).state).toBe(
        'running',
      );
    });

    clock = 2_000;
    ticks[0]?.();
    await vi.waitFor(() => {
      const reading = readSchedulerProgress(schedulerProgressPath(process.layout, owner.userId));
      expect(reading.kind === 'present' ? reading.record.lastRoundEpochMs : null).toBe(clock);
    });

    await handle.close();
    await handle.close();
    expect(ports.unsubscribe).toHaveBeenCalledOnce();
    expect(automationDispatchFor(owner)).toBeUndefined();
    expect(automationManualRunFor(owner)).toBeUndefined();
    expect(automationDowntimeFor(owner)).toBeUndefined();
    expect(automationSchedulerProbeFor(owner)).toBeUndefined();
    expect(ticks).toHaveLength(0);
    const closed = readSchedulerProgress(schedulerProgressPath(process.layout, owner.userId));
    expect(closed.kind === 'present' ? closed.record.lifecycle : null).toBe('closed');
  });

  it('运行中的手动任务阻止退出，退出准备暂停新任务并可解除', async () => {
    const process = await runtime();
    const { agent } = agentAccess();
    const owner = { process, userId: 'local' };
    let markEntered!: () => void;
    let finish!: () => void;
    const entered = new Promise<void>((resolve) => {
      markEntered = resolve;
    });
    const finished = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const submit = vi.fn(async () => {
      markEntered();
      await finished;
    });
    const store = automationStoreFor(owner);
    const taskId = 'manual-exit-test';
    await writeCalendarTask(store, taskId);
    const handle = await createAutomationBackgroundService({
      schedule: () => () => undefined,
    }).start({
      home: process.home,
      runtime: process,
      userId: owner.userId,
      agent: { ...agent, submit },
    });
    const lifecycle = handle.lifecycle!;
    const run = automationManualRunFor(owner)!;
    let work: Promise<string> | undefined;
    try {
      expect(await lifecycle.read()).toEqual([]);
      work = run(taskId);
      await Promise.race([entered, work]);
      expect(await lifecycle.read()).not.toEqual([]);
      finish();
      await work;
      expect(await lifecycle.read()).toEqual([]);

      const release = await lifecycle.prepare();
      try {
        await expect(run(taskId)).rejects.toThrow();
        expect(await store.listRuns(taskId)).toHaveLength(1);
      } finally {
        release();
      }
      await expect(run(taskId)).resolves.toEqual(expect.any(String));
      expect(submit).toHaveBeenCalledTimes(2);
    } finally {
      finish();
      await work?.catch(() => undefined);
      await handle.close();
    }
  });

  it('任务结束后等待结局写入，后台关闭也会等到记录保存', async () => {
    const process = await runtime();
    const ports = agentAccess();
    const owner = { process, userId: 'local' };
    const store = automationStoreFor(owner);
    const taskId = 'outcome-exit-test';
    await writeCalendarTask(store, taskId);
    const submit = vi.fn<PluginAgentAccess['submit']>(async () => undefined);
    const handle = await createAutomationBackgroundService({
      schedule: () => () => undefined,
    }).start({
      home: process.home,
      runtime: process,
      userId: owner.userId,
      agent: { ...ports.agent, submit },
    });
    const lifecycle = handle.lifecycle!;
    let startWrite!: () => void;
    let releaseWrite!: () => void;
    const writing = new Promise<void>((resolve) => {
      startWrite = resolve;
    });
    const release = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    const append = store.appendRun.bind(store);
    const appendRun = vi.spyOn(store, 'appendRun').mockImplementation(async (input) => {
      startWrite();
      await release;
      return append(input);
    });
    let closing: Promise<void> | undefined;
    try {
      await automationManualRunFor(owner)!(taskId);
      expect(await lifecycle.read()).toEqual([]);
      const { sessionId } = submit.mock.calls[0]![0];
      const emit = ports.subscribe.mock.calls[0]![0];
      emit({ type: 'status', sessionId, phase: 'running' });
      emit({ type: 'status', sessionId, phase: 'idle' });
      await writing;
      expect(await lifecycle.read()).toContain('background-operation-active');

      let closed = false;
      closing = Promise.resolve(handle.close()).then(() => {
        closed = true;
      });
      await vi.waitFor(() => expect(ports.unsubscribe).toHaveBeenCalledOnce());
      expect(closed).toBe(false);
      releaseWrite();
      await closing;
      expect((await store.listRuns(taskId)).map(({ status }) => status)).toEqual([
        'claimed',
        'succeeded',
      ]);
      expect(await lifecycle.read()).toEqual([]);
    } finally {
      releaseWrite();
      await (closing ?? handle.close());
      await appendRun.mock.results[0]?.value;
      appendRun.mockRestore();
    }
  });

  it('缺少运行时、用户或 Agent 端口时拒绝伪启动', async () => {
    await expect(automationBackgroundService.start({ home: '/tmp' })).rejects.toThrow('运行能力');
  });

  it('循环起不来时回滚已经装入的全部运行对象', async () => {
    const process = await runtime();
    const ports = agentAccess();
    const owner = { process, userId: 'local' };
    const service = createAutomationBackgroundService({
      schedule: () => {
        throw new Error('起搏器不可用');
      },
    });

    await expect(
      service.start({
        home: process.home,
        runtime: process,
        userId: owner.userId,
        agent: ports.agent,
      }),
    ).rejects.toThrow('起搏器不可用');

    expect(ports.unsubscribe).toHaveBeenCalledOnce();
    expect(automationDispatchFor(owner)).toBeUndefined();
    expect(automationManualRunFor(owner)).toBeUndefined();
    expect(automationDowntimeFor(owner)).toBeUndefined();
    expect(automationSchedulerProbeFor(owner)).toBeUndefined();
    const closed = readSchedulerProgress(schedulerProgressPath(process.layout, owner.userId));
    expect(closed.kind === 'present' ? closed.record.lifecycle : null).toBe('closed');
  });

  it('结局订阅起不来时撤销先装入的停机读数与状态探针', async () => {
    const process = await runtime();
    const ports = agentAccess();
    const owner = { process, userId: 'local' };
    const service = createAutomationBackgroundService();

    await expect(
      service.start({
        home: process.home,
        runtime: process,
        userId: owner.userId,
        agent: {
          ...ports.agent,
          subscribe: () => {
            throw new Error('订阅端口不可用');
          },
        },
      }),
    ).rejects.toThrow('订阅端口不可用');

    expect(automationDowntimeFor(owner)).toBeUndefined();
    expect(automationSchedulerProbeFor(owner)).toBeUndefined();
  });
});
