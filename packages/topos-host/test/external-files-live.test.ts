import { mkdtemp, readFile, rm, mkdir, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import type { ServerFrame } from '@topos/core/protocol';
import { createNodeProcessSupervisor } from '@topos/plugin-external-agent/node';
import type { ExternalTask } from '@topos/plugin-external-agent';
import { artifactLibraryFor } from '@topos/plugin-artifact';
import { ToposHost } from '@/host.js';
import { externalRuntimeFor } from '@/external-agent-runtime.js';
import { replayHistoryInto } from '@/history-replay.js';
import { publishExternalFile } from '@/external-output-files.js';
import { searchLibrary, deleteArtifactFile } from '@/library-rpc.js';
import { mixedSupervisor } from '@test/external-conversation-fixture.js';

it('真实宿主在执行结束前提供工具过程与可取回文件，刷新后只保留父任务并重放文件', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-external-live-'));
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  const content = '<!doctype html><title>LIVE_FILE</title><svg></svg>';
  const fixture = mixedSupervisor(createNodeProcessSupervisor(), false, undefined, undefined, {
    name: 'index.html',
    content,
    wait,
  });
  const host = new ToposHost({ home, homedir: home, externalSupervisor: fixture.supervisor });
  try {
    await host.createWorkspace('workspace');
    await host.createSession('parent', 'workspace');
    await host.submit('parent', '@agent{codex} CREATE_PAGE', 'read-only');
    const workspace = await host.workspaceOf('workspace');
    const library = artifactLibraryFor(workspace);
    await expect
      .poll(() =>
        (host.sessions.framesAfter('parent', 0) as readonly ServerFrame[]).some(
          (frame) => frame.kind === 'event' && frame.event.type === 'artifact.published',
        ),
      )
      .toBe(true);
    expect(
      await searchLibrary(library, workspace.scope.root, { sessionId: 'parent' }),
    ).toHaveLength(1);
    const frames = host.sessions.framesAfter('parent', 0);
    expect(JSON.stringify(frames)).toContain('tool.started');
    expect(JSON.stringify(frames)).toContain('tool.progress');
    expect(JSON.stringify(frames)).toContain('artifact.published');
    const entry = (await library.search({ sessionId: 'parent' }))[0]!.artifact;
    expect(Buffer.from(await host.process.blobs.get(entry.locator)).toString()).toBe(content);
    expect(await readFile(path.join(workspace.scope.root, 'index.html'), 'utf8')).toBe(content);
    expect(host.sessions.require('parent').phase).toBe('running');
    expect((await host.listSessions('workspace')).map((session) => session.sessionId)).toEqual([
      'parent',
    ]);
    expect((await host.listSessions('workspace'))[0]?.hasExternalTasks).toBe(true);
    release();
    await expect.poll(() => host.sessions.require('parent').phase).toBe('idle');
    const replay: unknown[] = [];
    await replayHistoryInto({
      workspace,
      sessionId: 'parent',
      emit: (event) => replay.push(event),
    });
    expect(JSON.stringify(replay)).toContain('tool.finished');
    expect(JSON.stringify(replay)).toContain('artifact.published');
    const result = (
      await (await externalRuntimeFor(host).openSession('workspace', 'parent')).log.records()
    ).find(
      ({ value }) => value.type === 'extension' && value.extType === 'topos.external-agent.result',
    )!;
    expect(result.value).toMatchObject({ payload: { presentationRecorded: true } });
  } finally {
    release();
    await host.closeExternalAgents();
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});

it('只预览已核验目录内的文件，拒绝父目录和目录链接越界，快照不修改源文件', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-external-file-scope-'));
  const host = new ToposHost({ home, homedir: home });
  try {
    await host.createWorkspace('workspace');
    const owner = await externalRuntimeFor(host).openSession('workspace', 'parent');
    const root = owner.workspace.scope.root;
    const task = { id: 'task', ownerSessionId: 'parent', directory: { cwd: root } } as ExternalTask;
    await writeFile(path.join(root, 'index.html'), 'FIRST_SNAPSHOT');
    const first = (await publishExternalFile(owner, task, 'turn', 'index.html'))!;
    await expect(deleteArtifactFile(owner.workspace, first.id, true)).rejects.toMatchObject({
      code: 'DELETE_EXTERNAL_FILE',
    });
    expect((await publishExternalFile(owner, task, 'turn', 'index.html'))?.id).toBe(first.id);
    await writeFile(path.join(root, 'index.html'), 'SECOND_SNAPSHOT');
    expect((await publishExternalFile(owner, task, 'turn-2', 'index.html'))?.id).not.toBe(first.id);
    expect(await readFile(path.join(root, 'index.html'), 'utf8')).toBe('SECOND_SNAPSHOT');
    const outside = path.join(home, 'outside');
    await mkdir(outside);
    await writeFile(path.join(outside, 'secret.txt'), 'OUTSIDE_CONTENT');
    await symlink(outside, path.join(root, 'linked'), 'junction');
    await expect(
      publishExternalFile(owner, task, 'turn', path.join(outside, 'secret.txt')),
    ).rejects.toThrow();
    await expect(publishExternalFile(owner, task, 'turn', 'linked/secret.txt')).rejects.toThrow();
  } finally {
    await host.closeExternalAgents();
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
