import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { expect, it } from 'vitest';
import { ToposHost } from '@/host.js';
import { dispatchControl } from '@/control.js';
import { externalRuntimeFor } from '@/external-agent-runtime.js';
import { mixedSupervisor } from '@test/external-conversation-fixture.js';
import { pollExternal } from '@test/external-poll.js';
import { createNodeProcessSupervisor } from '@topos/plugin-external-agent/node';
import { replayHistoryInto } from '@/history-replay.js';
import type { ServerFrame } from '@topos/core/protocol';
import type { AgentEnvelope } from '@/types.js';

it('真实控制面只浏览目录，进入空目录不创建会话或文件', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-directory-'));
  const host = new ToposHost({ home, homedir: home });
  try {
    await host.createWorkspace('w', '工作区');
    const workspace = await host.workspaceOf('w');
    const child = path.join(workspace.scope.root, 'child');
    await mkdir(child);
    await writeFile(path.join(workspace.scope.root, 'file.txt'), 'private');
    const browse = (path?: string) =>
      dispatchControl(host, {
        jsonrpc: '2.0',
        id: 'browse',
        method: 'external-agent.directories',
        params: { workspaceId: 'w', ...(path ? { path } : {}) },
      });
    const initial = await browse();
    expect(initial).toMatchObject({
      result: {
        path: await realpath(workspace.scope.root),
        directories: expect.arrayContaining([{ name: 'child', path: child }]),
      },
    });
    expect(JSON.stringify(initial)).not.toContain('file.txt');
    expect(await browse(child)).toMatchObject({
      result: { directories: [], path: await realpath(child) },
    });
    expect(await host.listSessions('w')).toEqual([]);
    const unknown = await dispatchControl(host, {
      jsonrpc: '2.0',
      id: 'unknown',
      method: 'external-agent.directories',
      params: { workspaceId: 'missing' },
    });
    expect(unknown).toMatchObject({ error: expect.objectContaining({ code: expect.any(Number) }) });
    expect((await host.listWorkspaces()).map((item) => item.id)).toEqual(['w']);
  } finally {
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});

it('无首次提交仓库真正启动外部 Agent，损坏 HEAD 启动失败记录可重放的失败状态', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-entry-'));
  const fixture = mixedSupervisor(createNodeProcessSupervisor());
  const host = new ToposHost({ home, homedir: home, externalSupervisor: fixture.supervisor });
  try {
    await host.createWorkspace('w', '工作区');
    const workspace = await host.workspaceOf('w');
    execFileSync('git', ['init', '-b', 'main'], {
      cwd: workspace.scope.root,
      windowsHide: true,
      env: Object.fromEntries(
        Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')),
      ),
    });
    await host.createSession('empty', 'w');
    await host.submit('empty', '@agent{codex} 请回复', 'read-only');
    const runtime = externalRuntimeFor(host);
    await pollExternal(
      async () => (await runtime.manager.repository.list('empty', 'w'))[0]?.status,
    ).toBe('completed');
    expect(fixture.starts).toContain('codex');
    await writeFile(path.join(workspace.scope.root, '.git/refs/heads/main'), `${'a'.repeat(40)}\n`);
    await host.createSession('broken', 'w');
    await host.submit('broken', '@agent{codex} 请回复', 'read-only');
    await pollExternal(() =>
      host.sessions
        .framesAfter('broken', 0)
        .some((frame) => JSON.stringify(frame).includes('"status":"failed"')),
    ).toBe(true);
    const frames = host.sessions.framesAfter('broken', 0) as readonly ServerFrame[];
    expect(frames).toContainEqual(
      expect.objectContaining({
        kind: 'event',
        event: expect.objectContaining({
          type: '$unknown',
          payload: expect.objectContaining({ agent: 'Codex', status: 'failed', done: true }),
        }),
      }),
    );
    const replay: AgentEnvelope[] = [];
    await replayHistoryInto({
      workspace,
      sessionId: 'broken',
      emit: (event) => replay.push(event),
    });
    expect(JSON.stringify(replay)).toContain('"status":"failed"');
    expect(fixture.starts.filter((name) => name === 'codex')).toHaveLength(1);
  } finally {
    await host.closeExternalAgents();
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
