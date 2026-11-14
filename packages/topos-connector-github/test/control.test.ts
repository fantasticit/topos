import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { PluginControlContext } from '@topos/plugin-node-api';
import { expect, it, vi } from 'vitest';

import { githubControl } from '@/control.js';

it('确认 PR 后以其真实 SHA 绑定修复会话，并拒绝过期的详情与错误的工作区', async () => {
  const project = await mkdtemp(path.join(os.tmpdir(), 'topos-github-repair-'));
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: project, env, windowsHide: true }).toString().trim();
  try {
    git('init', '-b', 'main');
    git(
      '-c',
      'user.name=Topos',
      '-c',
      'user.email=***@***',
      'commit',
      '--allow-empty',
      '-m',
      '初始提交',
    );
    const head = git('rev-parse', 'HEAD');
    git('remote', 'add', 'origin', 'https://github.com/acme/sync.git');
    const submit = vi.fn();
    const bind = vi.fn(async (_params: unknown) => ({ sessionId: 'repair-session' }));
    const call = async (_target: string, method: string, params: unknown) => {
      if (method === 'external-agent.mentions.list') {
        return { items: [{ id: 'ready', product: 'codex' }] };
      }
      if (method === 'mcp.connector-read') {
        return {
          number: 12,
          head,
          title: '修复同步',
          body: '复现步骤',
          url: 'https://github.com/acme/sync/pull/12',
        };
      }
      return bind(params);
    };
    const context = {
      workspaceId: 'workspace',
      agent: { session: () => ({ workspaceId: 'workspace' }), submit },
      peers: { call },
    } as unknown as PluginControlContext;
    const request = {
      workspaceId: 'workspace',
      sessionId: 'origin',
      repo: 'acme/sync',
      kind: 'pulls',
      number: 12,
      agent: 'ready',
      project,
      head,
    };
    const repair = (input: typeof request) => githubControl.handle(context, 'github.repair', input);
    await expect(repair({ ...request, workspaceId: 'other' })).rejects.toThrow();
    await expect(repair({ ...request, head: '9'.repeat(40) })).rejects.toThrow();
    expect(bind).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    await expect(repair(request)).resolves.toEqual({ sessionId: 'repair-session' });
    expect(bind).toHaveBeenCalledWith(
      expect.objectContaining({ startCommit: head, agent: 'ready' }),
    );
    expect(submit).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: 'repair-session',
        text: expect.stringContaining('复现步骤'),
      }),
    );
  } finally {
    await rm(project, { recursive: true, force: true });
  }
});

it('在宿主重启后允许打开当前工作区的历史会话，拒绝无归属的会话', async () => {
  const exists = vi.fn(async (_workspaceId: string, sessionId: string) => sessionId === 'history');
  const context = {
    workspaceId: 'workspace',
    agent: { session: () => undefined },
    sessions: { exists },
  } as unknown as PluginControlContext;
  const load = (workspaceId: string, sessionId: string) =>
    githubControl.handle(context, 'github.repository', { workspaceId, sessionId });
  await expect(load('workspace', 'history')).resolves.toEqual({ root: null, repos: [] });
  await expect(load('workspace', 'unknown')).rejects.toThrow();
  await expect(load('other', 'history')).rejects.toThrow();
  expect(exists).not.toHaveBeenCalledWith('other', 'history');
});
