import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createProcessContext, type ProcessContext } from '@topos/core';
import type { PluginAgentAccess } from '@topos/plugin-node-api';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  automationBackgroundService,
  createAutomationBackgroundService,
} from '@/node/background-service.js';
import { automationDispatchFor, automationManualRunFor } from '@/node/host-state.js';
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
  const subscribe = vi.fn(() => unsubscribe);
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

describe('Automation 标准后台服务贡献', () => {
  it('启动时装入派发与手动运行，关闭时连同结局订阅一起撤销', async () => {
    const process = await runtime();
    const ports = agentAccess();
    const owner = { process, userId: 'local' };
    const ticks: Array<() => void> = [];
    let clock = 1_000;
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
    expect(ticks).toHaveLength(1);

    clock = 2_000;
    ticks[0]?.();
    await vi.waitFor(() => {
      const reading = readSchedulerProgress(schedulerProgressPath(process.home, owner.userId));
      expect(reading.kind === 'present' ? reading.record.lastRoundEpochMs : null).toBe(clock);
    });

    await handle.close();
    expect(ports.unsubscribe).toHaveBeenCalledOnce();
    expect(automationDispatchFor(owner)).toBeUndefined();
    expect(automationManualRunFor(owner)).toBeUndefined();
    expect(ticks).toHaveLength(0);
    const closed = readSchedulerProgress(schedulerProgressPath(process.home, owner.userId));
    expect(closed.kind === 'present' ? closed.record.lifecycle : null).toBe('closed');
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
    const closed = readSchedulerProgress(schedulerProgressPath(process.home, owner.userId));
    expect(closed.kind === 'present' ? closed.record.lifecycle : null).toBe('closed');
  });
});
