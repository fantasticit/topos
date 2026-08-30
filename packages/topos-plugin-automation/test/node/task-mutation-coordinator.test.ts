import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, expect, it } from 'vitest';

import { createFileAutomationMutationCoordinator } from '@/node/task-mutation-coordinator.js';

const opened: string[] = [];

afterEach(async () => {
  await Promise.all(opened.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

it('两份独立协调器对同一任务跨实例互斥', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-automation-mutation-'));
  opened.push(home);
  const first = createFileAutomationMutationCoordinator(home);
  const second = createFileAutomationMutationCoordinator(home);
  let active = 0;
  let peak = 0;
  const work = async (): Promise<void> => {
    active += 1;
    peak = Math.max(peak, active);
    await Promise.resolve();
    active -= 1;
  };

  await Promise.all([
    first.runExclusive('same-task', work),
    second.runExclusive('same-task', work),
  ]);

  expect(peak).toBe(1);
});
