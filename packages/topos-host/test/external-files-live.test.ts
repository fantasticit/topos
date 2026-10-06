import { restoreExternalFileVersions } from '@/external-file-versions.js';
import { dispatchControl } from '@/control.js';
import { mkdtemp, readFile, realpath, rm, mkdir, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import type { ServerFrame } from '@topos/core/protocol';
import { createNodeProcessSupervisor } from '@topos/plugin-external-agent/node';
import { externalAgentPlugin, type ExternalTask } from '@topos/plugin-external-agent';
import { artifactLibraryFor } from '@topos/plugin-artifact';
import artifactPlugin from '@test-plugin/artifact';
import { ToposHost } from '@test/test-host.js';
import { externalRuntimeFor } from '@/external-agent-runtime.js';
import { replayHistoryInto } from '@/history-replay.js';
import { publishExternalFile } from '@/external-output-files.js';
import { handleExternalAgent } from '@/external-agent-rpc.js';
import { mixedSupervisor } from '@test/external-conversation-fixture.js';
import { artifactControlRequest } from '@test/artifact-control-fixture.js';
import { contributionsOf } from '@test/plugin-contribution-fixture.js';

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
  const host = new ToposHost({ home, homedir: home, processSupervisor: fixture.supervisor });
  try {
    await host.createWorkspace('workspace');
    await host.createSession('parent', 'workspace');
    await host.submit('parent', '@agent{codex} CREATE_PAGE', 'read-only');
    const workspace = await host.workspaceOf('workspace');
    const library = artifactLibraryFor(workspace);
    await pollExternal(() =>
      (host.sessions.framesAfter('parent', 0) as readonly ServerFrame[]).some(
        (frame) => frame.kind === 'event' && frame.event.type === 'artifact.published',
      ),
    ).toBe(true);
    expect(await library.search({ sessionId: 'parent' })).toHaveLength(1);
    const frames = host.sessions.framesAfter('parent', 0);
    expect(JSON.stringify(frames)).toContain('tool.started');
    expect(JSON.stringify(frames)).toContain('tool.progress');
    expect(JSON.stringify(frames)).toContain('artifact.published');
    const entry = (await library.search({ sessionId: 'parent' }))[0]!.artifact;
    expect(Buffer.from(await host.process.blobs.get(entry.locator)).toString()).toBe(content);
    const [task] = await externalRuntimeFor(host).listTasks('parent', 'workspace');
    const source = path.join(task!.directory.cwd, 'index.html');
    expect(entry.origin.sourcePath).toBe(await realpath(source));
    expect(await readFile(source, 'utf8')).toBe(content);
    await expect(readFile(path.join(workspace.scope.root, 'index.html'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
    expect(host.sessions.require('parent').phase).toBe('running');
    expect((await host.listSessions('workspace')).map((session) => session.sessionId)).toEqual([
      'parent',
    ]);
    expect((await host.listSessions('workspace'))[0]?.hasExternalTasks).toBe(true);
    release();
    await pollExternal(() => host.sessions.require('parent').phase).toBe('idle');
    const replay: unknown[] = [];
    await replayHistoryInto({
      workspace,
      sessionId: 'parent',
      emit: (event) => {
        replay.push(event);
        return true;
      },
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
    await host.closePluginDataScopes();
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});

it('只预览已核验目录内的文件，拒绝父目录和目录链接越界，快照不修改源文件', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-external-file-scope-'));
  const host = new ToposHost({
    home,
    homedir: home,
    pluginContributions: await contributionsOf([
      { id: '@topos/plugin-external-agent', module: externalAgentPlugin },
      { id: '@topos/plugin-artifact', module: artifactPlugin },
    ]),
  });
  try {
    await host.createWorkspace('workspace');
    const owner = await externalRuntimeFor(host).openSession('workspace', 'parent');
    const root = owner.workspace.scope.root;
    const task = { id: 'task', ownerSessionId: 'parent', directory: { cwd: root } } as ExternalTask;
    await writeFile(path.join(root, 'index.html'), 'FIRST_SNAPSHOT');
    const first = (await publishExternalFile(owner, task, 'turn', 'index.html'))!;
    const refused = await dispatchControl(
      host,
      artifactControlRequest(1, 'library.delete', {
        workspaceId: 'workspace',
        id: first.id,
        confirmed: true,
      }),
    );
    expect(refused).toMatchObject({ error: { data: { code: 'DELETE_EXTERNAL_FILE' } } });
    expect((await publishExternalFile(owner, task, 'turn', 'index.html'))?.id).toBe(first.id);
    await writeFile(path.join(root, 'index.html'), 'SECOND_SNAPSHOT');
    const second = (await publishExternalFile(owner, task, 'turn-2', 'index.html'))!;
    expect(second.id).not.toBe(first.id);
    expect(second.supersedes).toBe(first.id);
    const versions: unknown[] = [];
    await restoreExternalFileVersions(
      task,
      async () => owner,
      async (_task, events) => {
        versions.push(...events);
      },
    );
    expect(versions).toContainEqual({ type: 'artifact.superseded', id: first.id, by: second.id });
    const retrieved = await dispatchControl(
      host,
      artifactControlRequest(2, 'library.retrieve', {
        workspaceId: 'workspace',
        id: first.id,
      }),
    );
    expect(retrieved).toMatchObject({ result: { name: 'index.html' } });
    expect(await readFile(path.join(root, 'index.html'), 'utf8')).toBe('SECOND_SNAPSHOT');
    await mkdir(path.join(root, 'a'));
    await mkdir(path.join(root, 'b'));
    await writeFile(path.join(root, 'a/index.html'), 'A');
    await writeFile(path.join(root, 'b/index.html'), 'B');
    const a1 = (await publishExternalFile(owner, task, 'turn', 'a/index.html'))!;
    const b1 = (await publishExternalFile(owner, task, 'turn', 'b/index.html'))!;
    expect(a1.supersedes).toBeUndefined();
    expect(b1.supersedes).toBeUndefined();
    await writeFile(path.join(root, 'a/index.html'), 'A2');
    const a2 = (await publishExternalFile(owner, task, 'turn', 'a/index.html'))!;
    expect(a2.supersedes).toBe(a1.id);
    expect(
      (await artifactLibraryFor(owner.workspace).search({ sessionId: 'parent' })).map(
        (entry) => entry.artifact.id,
      ),
    ).toContain(b1.id);
    const persisted: unknown[] = [];
    const recordVersions = async (
      _task: ExternalTask,
      events: readonly import('@topos/core/protocol').AgentEvent[],
    ) => {
      persisted.push(...events);
      await owner.log.append(
        events.map((event) => ({
          type: 'extension' as const,
          extType: 'topos.external-agent.frame',
          at: Date.now(),
          payload: { event, taskId: task.id },
        })),
      );
    };
    await restoreExternalFileVersions(task, async () => owner, recordVersions);
    const count = persisted.length;
    expect(count).toBeGreaterThan(0);
    await restoreExternalFileVersions(task, async () => owner, recordVersions);
    expect(persisted).toHaveLength(count);
    const outside = path.join(home, 'outside');
    await mkdir(outside);
    await writeFile(path.join(outside, 'secret.txt'), 'OUTSIDE_CONTENT');
    await symlink(outside, path.join(root, 'linked'), 'junction');
    await expect(
      publishExternalFile(owner, task, 'turn', path.join(outside, 'secret.txt')),
    ).rejects.toThrow();
    await expect(publishExternalFile(owner, task, 'turn', 'linked/secret.txt')).rejects.toThrow();
  } finally {
    await host.closePluginDataScopes();
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});

it('只有正文文件链接也发布原生产物并记录真实交付，宿主结束后恢复为空闲', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-external-link-'));
  const fixture = mixedSupervisor(createNodeProcessSupervisor(), false, undefined, undefined, {
    name: 'page.html',
    content: 'SHELL_FILE',
    linkOnly: true,
  });
  const host = new ToposHost({ home, homedir: home, processSupervisor: fixture.supervisor });
  try {
    await host.createWorkspace('workspace');
    await host.createSession('parent', 'workspace');
    await host.submit('parent', '@agent{codex} CREATE_LINK', 'read-only');
    await pollExternal(() => host.sessions.require('parent').phase).toBe('idle');
    const workspace = await host.workspaceOf('workspace');
    const entries = await artifactLibraryFor(workspace).search({ sessionId: 'parent' });
    expect(entries).toHaveLength(1);
    expect(Buffer.from(await host.process.blobs.get(entries[0]!.artifact.locator)).toString()).toBe(
      'SHELL_FILE',
    );
    const [task] = await externalRuntimeFor(host).listTasks('parent', 'workspace');
    expect(task?.turns?.[0]?.status).toBe('completed');
    expect(
      await handleExternalAgent(host, 'external-agent.input', {
        workspaceId: 'workspace',
        sessionId: 'parent',
        taskId: task!.id,
        instructionId: task!.turns![0]!.id,
      }),
    ).toBe(fixture.prompts[0]);
    await expect(
      handleExternalAgent(host, 'external-agent.input', {
        workspaceId: 'workspace',
        sessionId: 'other',
        taskId: task!.id,
        instructionId: task!.turns![0]!.id,
      }),
    ).rejects.toThrow();
  } finally {
    await host.closePluginDataScopes();
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
import { pollExternal } from '@test/external-poll.js';
