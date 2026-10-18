import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createAgentHomeLayout } from '@topos/core';
import { describe, expect, it } from 'vitest';

import {
  evaluateSchedulerProgress,
  parseSchedulerProgress,
  readSchedulerProgress,
  schedulerProgressPath,
  startSchedulerProgress,
} from '@/node/scheduler-progress.js';

const TICK_MS = 30_000;

describe('插件自己的调度健康记录', () => {
  it('记录落在用户级 Automation 目录，不占用 core 的 daemon 心跳文件', () => {
    expect(schedulerProgressPath(createAgentHomeLayout('/data'), 'local')).toBe(
      '/data/users/local/automation/scheduler-health.json',
    );
  });

  it('坏格式整份拒收，不用当前时间补写缺失字段', () => {
    expect(parseSchedulerProgress('{}')).toBeUndefined();
    expect(parseSchedulerProgress('{ 不是 JSON')).toBeUndefined();
  });

  it('读盘明确区分缺失、损坏与有效记录', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-scheduler-progress-'));
    const target = path.join(home, 'scheduler-health.json');
    try {
      expect(readSchedulerProgress(target).kind).toBe('absent');
      await writeFile(target, '{ 不是 JSON', 'utf8');
      expect(readSchedulerProgress(target).kind).toBe('unreadable');
      await writeFile(
        target,
        JSON.stringify({
          version: 1,
          startedEpochMs: 1_000,
          lastRoundEpochMs: null,
          intervalMs: TICK_MS,
          lifecycle: 'running',
        }),
        'utf8',
      );
      expect(readSchedulerProgress(target).kind).toBe('present');
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  });

  it('从未完成一轮时以启动时刻为基线，超过三轮才判停滞', () => {
    const record = {
      version: 1 as const,
      startedEpochMs: 1_000,
      lastRoundEpochMs: null,
      intervalMs: TICK_MS,
      lifecycle: 'running' as const,
    };

    expect(evaluateSchedulerProgress(record, 1_000 + 3 * TICK_MS)).toBe('running');
    expect(evaluateSchedulerProgress(record, 1_001 + 3 * TICK_MS)).toBe('stale');
  });

  it('一轮完成后独立推进插件记录；关闭留下终局记录且幂等', () => {
    let clock = 10_000;
    const writes: string[] = [];
    const progress = startSchedulerProgress({
      path: '/data/scheduler-health.json',
      intervalMs: TICK_MS,
      now: () => clock,
      write: (_path, text) => {
        writes.push(text);
      },
    });

    expect(progress.snapshot().lastRoundEpochMs).toBeNull();
    clock = 20_000;
    progress.markRoundComplete();
    expect(progress.snapshot().lastRoundEpochMs).toBe(20_000);

    progress.close();
    progress.close();

    expect(writes.map((text) => parseSchedulerProgress(text)?.lifecycle)).toStrictEqual([
      'running',
      'running',
      'closed',
    ]);
  });
});
