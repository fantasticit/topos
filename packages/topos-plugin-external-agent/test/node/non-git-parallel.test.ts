import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { createNodeWorkspaceManager } from '@/node/workspace.js';
import { managerFixture } from '@test/manager-fixture.js';

it('同一非 Git 项目的不同任务并行写独立同名文件，原目录不变', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-parallel-'));
  const project = path.join(root, 'project');
  const { mkdir } = await import('node:fs/promises');
  await mkdir(project);
  await writeFile(path.join(project, 'report.md'), 'original');
  const manager = createNodeWorkspaceManager({
    root: path.join(root, 'tasks'),
    docs: managerFixture().docs,
    env: {},
    supervisor: {
      async launch() {
        return {
          exited: Promise.resolve({ code: 128 }),
          async write() {},
          end() {},
          async stop() {},
        };
      },
      async dispose() {},
    },
  });
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const pending: Promise<unknown>[] = [];
  try {
    const a = await manager.prepare('task-a', project);
    const b = await manager.prepare('task-b', project);
    expect(a.cwd).not.toBe(project);
    expect(a.cwd).not.toBe(b.cwd);
    await Promise.all([manager.materialize(a), manager.materialize(b)]);
    let first = false;
    let second = false;
    pending.push(
      manager.exclusive(a, new AbortController().signal, async () => {
        first = true;
        await writeFile(path.join(a.cwd, 'report.md'), 'A');
        await held;
      }),
    );
    await expect.poll(() => first).toBe(true);
    pending.push(
      manager.exclusive(b, new AbortController().signal, async () => {
        second = true;
        await writeFile(path.join(b.cwd, 'report.md'), 'B');
      }),
    );
    await expect.poll(() => second).toBe(true);
    expect(await readFile(path.join(a.cwd, 'report.md'), 'utf8')).toBe('A');
    expect(await readFile(path.join(b.cwd, 'report.md'), 'utf8')).toBe('B');
    expect(await readFile(path.join(project, 'report.md'), 'utf8')).toBe('original');
  } finally {
    release();
    await Promise.allSettled(pending);
    await rm(root, { recursive: true, force: true });
  }
});
