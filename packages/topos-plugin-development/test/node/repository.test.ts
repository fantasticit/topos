import { execFileSync, spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createProcessContext } from '@topos/core';
import type { PluginControlContext } from '@topos/plugin-node-api';
import { developmentControl } from '@/control.js';
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});
async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-review-'));
  roots.push(root);
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
  git('init', '-q');
  git('config', 'user.name', '本机验收');
  git('config', 'user.email', '***@***');
  await writeFile(path.join(root, 'note.txt'), 'before\n');
  git('add', '.');
  git('commit', '-qm', '建立基线');
  const home = path.join(root, 'home');
  const context: PluginControlContext = {
    home,
    userId: 'local',
    runtime: createProcessContext({ home }),
    workspace: {
      rootOf: async () => root,
      deleteFile: async () => undefined,
      renameFile: async () => '',
    },
    sessions: {
      exists: async () => true,
      list: async () => [],
      create: async () => undefined,
      phase: () => 'idle',
    },
    processTasks: {
      open: async () => ({
        close: async () => undefined,
        processes: {
          workspaceCwd: { kind: 'workspace' } as never,
          launch: async (options) => {
            const child = spawn('git', [...options.args], {
              cwd: root,
              env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' },
            });
            child.stdout.on('data', options.stdout);
            child.stderr.on('data', options.stderr);
            const exited = new Promise<{ code: number | null }>((resolve) =>
              child.on('close', (code) => resolve({ code })),
            );
            return {
              exited,
              write: async () => undefined,
              end() {},
              stop: async () => {
                child.kill();
                await exited;
              },
            };
          },
        },
      }),
    },
  };
  const call = (method: string, params: Record<string, unknown> = {}) =>
    developmentControl.handle(context, method, { workspaceId: 'w', ...params });
  return { root, call, git, context };
}
describe('仓库控制入口', () => {
  it('审阅后文件变化拒绝暂存，重新审阅后才能提交到暂存区', async () => {
    const f = await fixture();
    await writeFile(path.join(f.root, 'note.txt'), 'first\n');
    const before = (await f.call('repository.status')) as { revision: string };
    await writeFile(path.join(f.root, 'note.txt'), 'second\n');
    await expect(
      f.call('repository.stage', { expectedRevision: before.revision, paths: ['note.txt'] }),
    ).rejects.toMatchObject({ code: 'STALE_SNAPSHOT' });
    expect(f.git('diff', '--cached', '--name-only')).toBe('');
    const current = (await f.call('repository.status')) as { revision: string };
    await f.call('repository.stage', { expectedRevision: current.revision, paths: ['note.txt'] });
    expect(f.git('show', ':note.txt')).toBe('second\n');
  });
  it('安全点恢复先校验预览版本，且不动暂存区', async () => {
    const f = await fixture();
    await writeFile(path.join(f.root, 'note.txt'), 'checkpoint\n');
    const point = (await f.call('savepoint.create')) as { id: string };
    await writeFile(path.join(f.root, 'note.txt'), 'newer\n');
    const preview = (await f.call('savepoint.preview', { id: point.id })) as { revision: string };
    await writeFile(path.join(f.root, 'note.txt'), 'latest\n');
    await expect(
      f.call('savepoint.restore', {
        id: point.id,
        expectedRevision: preview.revision,
        confirmed: true,
      }),
    ).rejects.toMatchObject({ code: 'STALE_SNAPSHOT' });
    const current = (await f.call('savepoint.preview', { id: point.id })) as { revision: string };
    await f.call('savepoint.restore', {
      id: point.id,
      expectedRevision: current.revision,
      confirmed: true,
    });
    expect(await readFile(path.join(f.root, 'note.txt'), 'utf8')).toBe('checkpoint\n');
    expect(f.git('show', ':note.txt')).toBe('before\n');
  });
});

it('隔离目录在任务引用释放前保留，脏目录拒绝回收', async () => {
  const f = await fixture();
  const checkout = (await f.call('checkout.create', { baseRef: 'HEAD' })) as { id: string };
  const lease = (await f.call('checkout.acquire', { id: checkout.id, sessionId: 'task' })) as {
    id: string;
  };
  expect(await f.call('checkout.release', { id: checkout.id })).toMatchObject({
    state: 'waiting-for-release',
  });
  await f.call('checkout.release-lease', { id: checkout.id, leaseId: lease.id });
  const target = path.join(
    f.context.runtime!.layout.user('local').dataDir('development-workbench'),
    'checkouts',
    checkout.id,
    'note.txt',
  );
  await writeFile(target, '未提交的修改');
  await expect(f.call('checkout.release', { id: checkout.id })).rejects.toMatchObject({
    code: 'DIRTY_CHECKOUT',
  });
  expect(await readFile(target, 'utf8')).toBe('未提交的修改');
});

it('同路径替换隔离目录后拒绝回收与新增引用', async () => {
  const f = await fixture();
  const checkout = (await f.call('checkout.create', { baseRef: 'HEAD' })) as { id: string };
  const target = path.join(
    f.context.runtime!.layout.user('local').dataDir('development-workbench'),
    'checkouts',
    checkout.id,
  );
  await rename(target, `${target}-preserved`);
  await mkdir(target);
  await writeFile(path.join(target, 'user.txt'), '替换目录中的文件');
  await expect(f.call('checkout.release', { id: checkout.id })).rejects.toMatchObject({
    code: 'PATH_CHANGED',
  });
  await expect(
    f.call('checkout.acquire', { id: checkout.id, sessionId: 'task' }),
  ).rejects.toMatchObject({ code: 'PATH_CHANGED' });
  expect(await readFile(path.join(target, 'user.txt'), 'utf8')).toBe('替换目录中的文件');
});
