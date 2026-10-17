import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { stageRuntimeDependencies } from '@/index.js';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function workspaceWithDependencies(names: readonly string[]): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-runtime-deps-'));
  roots.push(root);
  await mkdir(path.join(root, 'packages', 'consumer'), { recursive: true });
  await writeFile(
    path.join(root, 'packages', 'consumer', 'package.json'),
    JSON.stringify({
      name: '@fixture/consumer',
      version: '1.0.0',
      dependencies: Object.fromEntries(names.map((name) => [name, '1.0.0'])),
    }),
  );
  for (const name of names) {
    const dir = path.join(root, 'node_modules', name);
    await mkdir(dir, { recursive: true });
    await writeFile(
      path.join(dir, 'package.json'),
      JSON.stringify({ name, version: '1.0.0', main: 'index.js' }),
    );
    await writeFile(path.join(dir, 'index.js'), 'module.exports = 1;\n');
  }
  return root;
}

function deferred(): { promise: Promise<void>; resolve(): void } {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

const consumer = [{ dir: 'consumer', name: '@fixture/consumer', consumer: 'consumer' }];

describe('stageRuntimeDependencies 的共享落点', () => {
  it('两个插件依赖同一来源时只铺设一次', async () => {
    const root = await workspaceWithDependencies(['shared']);
    await mkdir(path.join(root, 'packages', 'other'), { recursive: true });
    await writeFile(
      path.join(root, 'packages', 'other', 'package.json'),
      JSON.stringify({ name: '@fixture/other', dependencies: { shared: '1.0.0' } }),
    );
    const copied: string[] = [];
    await stageRuntimeDependencies({
      repoRoot: root,
      packages: [consumer[0]!, { dir: 'other', name: '@fixture/other', consumer: 'other' }],
      copy: async (_source, into) => {
        copied.push(into);
      },
    });
    expect(copied).toEqual([path.join('node_modules', 'shared')]);
  });
});

describe('stageRuntimeDependencies 的复制并发', () => {
  it('某个包复制失败：其余复制全部落定后才拒绝，且拒绝的是第一个错误', async () => {
    const names = ['dep-a', 'dep-b', 'dep-c'];
    const root = await workspaceWithDependencies(names);
    const slow = deferred();
    let slowSettled = false;
    const started: string[] = [];
    const stage = stageRuntimeDependencies({
      repoRoot: root,
      packages: consumer,
      copy: async (source) => {
        const name = path.basename(source);
        started.push(name);
        if (name === 'dep-a') {
          throw new Error('copy failed: dep-a');
        }
        if (name === 'dep-b') {
          await slow.promise;
          slowSettled = true;
        }
      },
    });
    let outcome = 'pending';
    const observed = stage.then(
      () => {
        outcome = 'resolved';
      },
      (error: unknown) => {
        outcome = `${(error as Error).message}|slowSettled=${String(slowSettled)}`;
      },
    );
    // 三个复制都已发起（dep-a 已失败、dep-b 悬着），此时不得拒绝。
    await expect.poll(() => started.length).toBe(3);
    await new Promise((resolve) => setImmediate(resolve));
    expect(outcome).toBe('pending');

    slow.resolve();
    await observed;
    expect(outcome).toBe('copy failed: dep-a|slowSettled=true');
  });

  it('同时在途的复制不超过 8 路，也确实并发', async () => {
    const names = Array.from({ length: 24 }, (_, index) => `dep-${String(index).padStart(2, '0')}`);
    const root = await workspaceWithDependencies(names);
    let active = 0;
    let peak = 0;
    const gates: Array<() => void> = [];
    const stage = stageRuntimeDependencies({
      repoRoot: root,
      packages: consumer,
      copy: async () => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise<void>((resolve) => gates.push(resolve));
        active -= 1;
      },
    });
    let released = 0;
    while (released < names.length) {
      // eslint-disable-next-line no-await-in-loop -- 轮询等新一批复制进入在途，再放行。
      await new Promise((resolve) => setImmediate(resolve));
      const batch = gates.splice(0);
      released += batch.length;
      for (const open of batch) {
        open();
      }
    }
    await stage;

    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(8);
  });

  it('嵌套落点等它的祖先落点复制完才开始：两边同时建同一个目录会撞 EEXIST', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'topos-runtime-deps-nested-'));
    roots.push(root);
    await mkdir(path.join(root, 'packages', 'consumer'), { recursive: true });
    await writeFile(
      path.join(root, 'packages', 'consumer', 'package.json'),
      JSON.stringify({
        name: '@fixture/consumer',
        version: '1.0.0',
        dependencies: { first: '1.0.0', shared: '1.0.0' },
      }),
    );
    for (const [name, version, dependencies] of [
      ['first', '1.0.0', { shared: '2.0.0' }],
      ['shared', '1.0.0', {}],
      ['first/node_modules/shared', '2.0.0', {}],
    ] as const) {
      const dir = path.join(root, 'node_modules', name);
      await mkdir(dir, { recursive: true });
      await writeFile(
        path.join(dir, 'package.json'),
        JSON.stringify({ name: path.basename(name), version, dependencies, main: 'index.js' }),
      );
      await writeFile(path.join(dir, 'index.js'), 'module.exports = 1;\n');
    }
    const gate = deferred();
    const events: string[] = [];
    const stage = stageRuntimeDependencies({
      repoRoot: root,
      packages: consumer,
      copy: async (_source, into) => {
        events.push(`start ${into}`);
        if (into === path.join('node_modules', 'first')) {
          await gate.promise;
        }
        events.push(`end ${into}`);
      },
    });
    const nested = path.join('node_modules', 'first', 'node_modules', 'shared');
    await expect
      .poll(() => events.includes(`start ${path.join('node_modules', 'first')}`))
      .toBe(true);
    await new Promise((resolve) => setImmediate(resolve));
    expect(events).not.toContain(`start ${nested}`);

    gate.resolve();
    await stage;
    expect(events.indexOf(`start ${nested}`)).toBeGreaterThan(
      events.indexOf(`end ${path.join('node_modules', 'first')}`),
    );
  });

  it('祖先落点复制失败：嵌套落点不再复制，抛出的就是祖先那个错误', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'topos-runtime-deps-nested-fail-'));
    roots.push(root);
    await mkdir(path.join(root, 'packages', 'consumer'), { recursive: true });
    await writeFile(
      path.join(root, 'packages', 'consumer', 'package.json'),
      JSON.stringify({
        name: '@fixture/consumer',
        version: '1.0.0',
        dependencies: { first: '1.0.0', shared: '1.0.0' },
      }),
    );
    for (const [name, version, dependencies] of [
      ['first', '1.0.0', { shared: '2.0.0' }],
      ['shared', '1.0.0', {}],
      ['first/node_modules/shared', '2.0.0', {}],
    ] as const) {
      const dir = path.join(root, 'node_modules', name);
      await mkdir(dir, { recursive: true });
      await writeFile(
        path.join(dir, 'package.json'),
        JSON.stringify({ name: path.basename(name), version, dependencies, main: 'index.js' }),
      );
      await writeFile(path.join(dir, 'index.js'), 'module.exports = 1;\n');
    }
    const failure = new Error('copy failed: first');
    const started: string[] = [];
    const stage = stageRuntimeDependencies({
      repoRoot: root,
      packages: consumer,
      copy: async (_source, into) => {
        started.push(into);
        if (into === path.join('node_modules', 'first')) {
          throw failure;
        }
      },
    });

    await expect(stage).rejects.toBe(failure);
    expect(started).not.toContain(path.join('node_modules', 'first', 'node_modules', 'shared'));
  });
});
