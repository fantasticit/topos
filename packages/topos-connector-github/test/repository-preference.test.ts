import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PluginControlContext } from '@topos/plugin-node-api';
import { expect, it } from 'vitest';

import { githubControl } from '@/control.js';

it('跨会话恢复本地仓库和指定远端，拒绝覆盖有效偏好，并隔离用户和工作区', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'topos-github-preference-'));
  const entries = new Map<string, string>();
  const docs = {
    read: async (key: string) => entries.get(key) ?? null,
    write: async (key: string, value: string) => {
      entries.set(key, value);
    },
  };
  const git = (...args: string[]) => execFileSync('git', args, { cwd: temp, windowsHide: true });
  const scope = { userId: 'first', workspaceId: 'one' };
  const repository = (
    input: Record<string, unknown> = {},
    identity = scope,
    sessionId = 'first-session',
  ) =>
    githubControl.handle(
      {
        ...identity,
        sessions: { exists: async () => true },
        workspace: { rootOf: async () => join(temp, 'workspace') },
        runtime: { docs: { ...docs } },
      } as unknown as PluginControlContext,
      'github.repository',
      {
        workspaceId: identity.workspaceId,
        sessionId,
        ...input,
      },
    );
  try {
    await mkdir(join(temp, 'workspace'));
    const project = join(temp, 'checkout');
    git('init', '-q', project);
    git('-C', project, 'remote', 'add', 'origin', 'https://github.com/acme/fork.git');
    git('-C', project, 'remote', 'add', 'upstream', 'https://github.com/acme/sync.git');

    await repository({ project, repo: 'acme/sync', remember: true });
    const restore = () => repository({}, scope, 'later-session');
    const linked = {
      root: await realpath(project),
      repos: ['acme/fork', 'acme/sync'],
      selected: 'acme/sync',
    };
    await expect(restore()).resolves.toEqual(linked);
    await expect(
      repository({ project: join(temp, 'workspace'), remember: true }),
    ).rejects.toThrow();
    await expect(restore()).resolves.toEqual(linked);
    await expect(repository({}, { ...scope, userId: 'second' })).resolves.toMatchObject({
      root: null,
    });
    await expect(repository({}, { ...scope, workspaceId: 'second' })).resolves.toMatchObject({
      root: null,
    });

    git('-C', project, 'remote', 'remove', 'upstream');
    await expect(restore()).resolves.toMatchObject({ selected: 'acme/fork' });
    await rm(project, { recursive: true });
    await expect(restore()).resolves.toMatchObject({ root: null, repos: [] });
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});
