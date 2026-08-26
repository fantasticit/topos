import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createFileMemoryMutationCoordinator } from '@/node/mutation-coordinator';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { force: true, recursive: true })));
});

function deferred(): { readonly promise: Promise<void>; readonly resolve: () => void } {
  let resolve = (): void => undefined;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('文件记忆写协调器', () => {
  it('不同实例对同一权威目录串行执行写事务', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'topos-memory-lock-'));
    roots.push(root);
    const firstCoordinator = createFileMemoryMutationCoordinator({ root });
    const secondCoordinator = createFileMemoryMutationCoordinator({ root });
    const entered = deferred();
    const release = deferred();
    let active = 0;
    let maximum = 0;
    const first = firstCoordinator.runExclusive('workspaces/ws/memory', async () => {
      active += 1;
      maximum = Math.max(maximum, active);
      entered.resolve();
      await release.promise;
      active -= 1;
    });
    await entered.promise;
    const second = secondCoordinator.runExclusive('workspaces/ws/memory', async () => {
      active += 1;
      maximum = Math.max(maximum, active);
      active -= 1;
    });

    await new Promise<void>((resolve) => setImmediate(resolve));
    release.resolve();
    await Promise.all([first, second]);

    expect(maximum).toBe(1);
  });

  it('同进程排队也受自身等待期限约束', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'topos-memory-lock-local-timeout-'));
    roots.push(root);
    const key = 'workspaces/ws/memory';
    const firstCoordinator = createFileMemoryMutationCoordinator({ root });
    const secondCoordinator = createFileMemoryMutationCoordinator({ root, timeoutMs: 0 });
    const thirdCoordinator = createFileMemoryMutationCoordinator({ root, timeoutMs: 0 });
    const entered = deferred();
    const release = deferred();
    const first = firstCoordinator.runExclusive(key, async () => {
      entered.resolve();
      await release.promise;
    });
    await entered.promise;
    const rejection = await secondCoordinator
      .runExclusive(key, async () => undefined)
      .then(
        () => undefined,
        (error: unknown) => error,
      );
    let thirdEntered = false;
    const thirdRejection = await thirdCoordinator
      .runExclusive(key, async () => {
        thirdEntered = true;
      })
      .then(
        () => undefined,
        (error: unknown) => error,
      );
    release.resolve();
    await first;

    expect(rejection).toMatchObject({
      code: 'write-conflict',
      message: expect.stringContaining('本进程'),
    });
    expect(thirdRejection).toMatchObject({
      code: 'write-conflict',
      message: expect.stringContaining('本进程'),
    });
    expect(thirdEntered).toBe(false);
  });

  it('清理无 owner 的陈旧锁后即使已到等待期限也立即重试', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'topos-memory-lock-stale-'));
    roots.push(root);
    const key = 'workspaces/ws/memory';
    const relative = path.relative(root, path.resolve(root, key));
    const identity = process.platform === 'win32' ? relative.toLowerCase() : relative;
    const digest = createHash('sha256').update(identity).digest('hex');
    const lockDirectory = path.join(root, '.topos-memory-locks', `${digest}.lock`);
    await mkdir(lockDirectory, { recursive: true });
    await utimes(lockDirectory, new Date(0), new Date(0));
    const coordinator = createFileMemoryMutationCoordinator({ root, timeoutMs: 0, staleMs: 1 });
    let entered = false;

    await coordinator.runExclusive(key, async () => {
      entered = true;
    });

    expect(entered).toBe(true);
  });

  it('多个回收者遇到同一陈旧锁时仍保持临界区互斥', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'topos-memory-lock-race-'));
    roots.push(root);
    const key = 'workspaces/ws/memory';
    const relative = path.relative(root, path.resolve(root, key));
    const identity = process.platform === 'win32' ? relative.toLowerCase() : relative;
    const digest = createHash('sha256').update(identity).digest('hex');
    const lockDirectory = path.join(root, '.topos-memory-locks', `${digest}.lock`);
    await mkdir(lockDirectory, { recursive: true });
    await utimes(lockDirectory, new Date(0), new Date(0));
    let active = 0;
    let maximum = 0;
    const coordinators = Array.from({ length: 12 }, () =>
      createFileMemoryMutationCoordinator({ root, timeoutMs: 5_000, pollMs: 5, staleMs: 5_000 }),
    );

    await Promise.all(
      coordinators.map((coordinator) =>
        coordinator.runExclusive(key, async () => {
          active += 1;
          maximum = Math.max(maximum, active);
          await new Promise<void>((resolve) => setImmediate(resolve));
          active -= 1;
        }),
      ),
    );

    expect(maximum).toBe(1);
  });
});
