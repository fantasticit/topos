import { execFile } from 'node:child_process';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import { afterEach, expect, it } from 'vitest';

import { createFileAutomationMutationCoordinator } from '@/node/task-mutation-coordinator.js';

const opened: string[] = [];
const execFileAsync = promisify(execFile);

afterEach(async () => {
  await Promise.all(opened.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

it('锁只落在调用方给的锁目录里，不在其父目录留任何东西', async () => {
  const base = await mkdtemp(path.join(os.tmpdir(), 'topos-automation-lock-where-'));
  opened.push(base);
  const locksDir = path.join(base, 'automation', 'locks');
  let during: readonly string[] = [];

  await createFileAutomationMutationCoordinator(locksDir).runExclusive('some-task', async () => {
    during = await readdir(locksDir);
  });

  expect(during.some((name) => name.endsWith('.lock'))).toBe(true);
  expect(await readdir(base)).toEqual(['automation']);
  expect(await readdir(path.join(base, 'automation'))).toEqual(['locks']);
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

it('两个 Node 进程对同一任务也不能同时进入临界区', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-automation-process-lock-'));
  opened.push(home);
  const log = path.join(home, 'order.log');
  const moduleUrl = new URL('../../src/node/task-mutation-coordinator.ts', import.meta.url).href;
  const script = `
    import { appendFile } from 'node:fs/promises';
    import { createFileAutomationMutationCoordinator } from ${JSON.stringify(moduleUrl)};
    const [home, log, label] = process.argv.slice(1);
    await createFileAutomationMutationCoordinator(home).runExclusive('same-task', async () => {
      await appendFile(log, label + ':enter\\n');
      await new Promise((resolve) => setTimeout(resolve, 100));
      await appendFile(log, label + ':exit\\n');
    });
  `;

  await Promise.all(
    ['first', 'second'].map((label) =>
      execFileAsync(process.execPath, [
        '--experimental-strip-types',
        '--input-type=module',
        '-e',
        script,
        home,
        log,
        label,
      ]),
    ),
  );

  const { readFile } = await import('node:fs/promises');
  const order = (await readFile(log, 'utf8')).trim().split('\n');
  expect(order[0]?.split(':')[0]).toBe(order[1]?.split(':')[0]);
  expect(order[2]?.split(':')[0]).toBe(order[3]?.split(':')[0]);
  expect(order[0]?.split(':')[0]).not.toBe(order[2]?.split(':')[0]);
});
