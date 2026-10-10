/**
 * 外部 Agent 文件入库纵切（硬切 C3a 自宿主包 `external-files-live` 迁入）：真实宿主 +
 * 真实外部 Agent + 真实资料库，入库经插件间调用（G3 / U10），帧由资料库插件造好。
 */
import { dispatchControl } from '@/control.js';
import { mkdtemp, readFile, realpath, rm, mkdir, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import type { ServerFrame } from '@topos/core/protocol';
import { applyFrame, emptyTranscript, surfaceRows } from '@topos/app/transcript';
import {
  createNodeProcessSupervisor,
  EXTERNAL_FILE_NOTICE_CODE,
  publishExternalFile,
} from '@topos/plugin-external-agent/node';
import {
  createExternalFileLibrary,
  EXTERNAL_AGENT_PLUGIN_ID as ownerId,
  EXTERNAL_PRESENTATION_EVENT,
  EXTERNAL_RESULT_EVENT,
  restoreExternalFileVersions,
  type ExternalTask,
} from '@topos/plugin-external-agent';
import type { AgentEvent } from '@topos/core/protocol';
import {
  ARTIFACT_PUBLISHED_EVENT,
  artifactFrameOf,
  artifactLibraryFor,
} from '@topos/plugin-artifact';
import { ToposHost } from '../fixtures/external-test-host.js';
import { externalTasks, sessionOf } from '../fixtures/external-owner.js';
import { invokePeerControl } from '@/plugin-call-rpc.js';
import { createPluginPeerAccess } from '@topos/plugin-runtime';
import { replayHistoryInto } from '@/history-replay.js';
import { mixedSupervisor } from '../fixtures/external-conversation-fixture.js';
import { pollExternal } from '../fixtures/external-poll.js';
import { contributionsOf } from '@host-test/plugin-contribution-fixture.js';
import workPlugin from '@test-plugin/work';
import { externalAgentPlugin } from '@topos/plugin-external-agent';

import {
  artifactControlRequest,
  externalWithArtifactContributions,
} from '../fixtures/artifact-host.js';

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
  const host = new ToposHost({
    home,
    homedir: home,
    processSupervisor: fixture.supervisor,
    pluginContributions: await externalWithArtifactContributions(),
  });
  try {
    await host.createWorkspace('workspace');
    await host.createSession('parent', 'workspace');
    await host.submit('parent', '@agent{codex} CREATE_PAGE', 'read-only');
    const workspace = await host.workspaceOf('workspace');
    const library = artifactLibraryFor(workspace);
    await pollExternal(() =>
      (host.sessions.framesAfter('parent', 0) as readonly ServerFrame[]).some(
        (frame) => frame.kind === 'event' && artifactFrameOf(frame.event)?.kind === 'published',
      ),
    ).toBe(true);
    expect(await library.search({ sessionId: 'parent' })).toHaveLength(1);
    const frames = host.sessions.framesAfter('parent', 0);
    expect(JSON.stringify(frames)).toContain('tool.started');
    expect(JSON.stringify(frames)).toContain('tool.progress');
    expect(JSON.stringify(frames)).toContain(ARTIFACT_PUBLISHED_EVENT);
    const entry = (await library.search({ sessionId: 'parent' }))[0]!.artifact;
    expect(Buffer.from(await host.process.blobs.get(entry.locator)).toString()).toBe(content);
    const [task] = await externalTasks(host, 'parent', 'workspace');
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
    // 「这条会话发起过对话任务」由 owner 自己的任务表回答，宿主列表不再替它标记。
    expect(task!.delivery).toBe('conversation');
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
    expect(JSON.stringify(replay)).toContain(ARTIFACT_PUBLISHED_EVENT);

    // 外部 Agent 的帧随会话日志封存（agent-events）：回放出来的文件块照样进 App 转录的
    // 文件区，不查询资料库（硬切 C3b）。
    // 这里收到的是宿主内部的帧（未经线上编码），直接折进转录。
    const history = replay
      .flatMap((envelope) => {
        const value = envelope as { type?: string; frame?: ServerFrame; frames?: ServerFrame[] };
        if (value.type === 'frames') {
          return value.frames ?? [];
        }
        return value.frame === undefined ? [] : [value.frame];
      })
      .reduce(applyFrame, emptyTranscript());
    expect(
      surfaceRows(history.rows)
        .filter((row) => row.kind === 'file')
        .map((row) => [row.pluginOwner, row.fileId]),
    ).toEqual([['@topos/plugin-artifact', entry.id]]);
    const result = (await (await sessionOf(host, 'workspace', 'parent')).log.records()).find(
      ({ value }) => value.type === 'extension' && value.extType === EXTERNAL_RESULT_EVENT,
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
    pluginContributions: await externalWithArtifactContributions(),
  });
  try {
    await host.createWorkspace('workspace');
    const owner = await sessionOf(host, 'workspace', 'parent');
    // 入库端口照插件自己那样建：本代身份签发的插件间调用端口，授权取自真实清单。
    const registry = host.pluginContributions!;
    const caller = registry.activePlugins().find((plugin) => plugin.id === ownerId)!;
    const files = createExternalFileLibrary(
      createPluginPeerAccess({
        registry,
        caller,
        invoke: (record, method, params, signal) =>
          invokePeerControl(host, record, method, params, signal),
      }),
    );
    const publish = (turn: string, file: string) =>
      publishExternalFile(owner, task, turn, file, 'mention', files);
    const root = owner.workspace.scope.root;
    const task = {
      id: 'task',
      workspaceId: 'workspace',
      ownerSessionId: 'parent',
      directory: { cwd: root },
    } as ExternalTask;
    await writeFile(path.join(root, 'index.html'), 'FIRST_SNAPSHOT');
    const first = (await publish('turn', 'index.html'))!;
    const refused = await dispatchControl(
      host,
      artifactControlRequest(1, 'library.delete', {
        workspaceId: 'workspace',
        id: first.id,
        confirmed: true,
      }),
    );
    expect(refused).toMatchObject({ error: { data: { code: 'DELETE_EXTERNAL_FILE' } } });
    expect((await publish('turn', 'index.html'))?.id).toBe(first.id);
    await writeFile(path.join(root, 'index.html'), 'SECOND_SNAPSHOT');
    const second = (await publish('turn-2', 'index.html'))!;
    expect(second.id).not.toBe(first.id);
    expect(second.supersedes).toBe(first.id);
    const versions: unknown[] = [];
    await restoreExternalFileVersions(
      task,
      async () => owner,
      async (_task, events) => {
        versions.push(...events);
      },
      files,
    );
    expect(versions.map((event) => artifactFrameOf(event as AgentEvent))).toContainEqual({
      kind: 'superseded',
      id: first.id,
      by: second.id,
    });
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
    const a1 = (await publish('turn', 'a/index.html'))!;
    const b1 = (await publish('turn', 'b/index.html'))!;
    expect(a1.supersedes).toBeUndefined();
    expect(b1.supersedes).toBeUndefined();
    await writeFile(path.join(root, 'a/index.html'), 'A2');
    const a2 = (await publish('turn', 'a/index.html'))!;
    expect(a2.supersedes).toBe(a1.id);
    expect(
      (await artifactLibraryFor(owner.workspace).search({ sessionId: 'parent' })).map(
        (entry) => entry.artifact.id,
      ),
    ).toContain(b1.id);
    const persisted: unknown[] = [];
    const recordVersions = async (_task: ExternalTask, events: readonly AgentEvent[]) => {
      persisted.push(...events);
      await owner.log.append(
        // 与平台呈现端口落盘的形状一致：一帧一条、封存 agent-events。
        events.map((event) => ({
          type: 'extension' as const,
          extType: EXTERNAL_PRESENTATION_EVENT,
          at: Date.now(),
          payload: { taskId: task.id },
          modelProjection: { version: 1 as const, kind: 'none' as const },
          uiPresentation: { version: 1 as const, kind: 'agent-events' as const, events: [event] },
        })),
      );
    };
    await restoreExternalFileVersions(task, async () => owner, recordVersions, files);
    const count = persisted.length;
    expect(count).toBeGreaterThan(0);
    await restoreExternalFileVersions(task, async () => owner, recordVersions, files);
    expect(persisted).toHaveLength(count);
    const outside = path.join(home, 'outside');
    await mkdir(outside);
    await writeFile(path.join(outside, 'secret.txt'), 'OUTSIDE_CONTENT');
    await symlink(outside, path.join(root, 'linked'), 'junction');
    await expect(publish('turn', path.join(outside, 'secret.txt'))).rejects.toThrow();
    await expect(publish('turn', 'linked/secret.txt')).rejects.toThrow();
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
  const host = new ToposHost({
    home,
    homedir: home,
    processSupervisor: fixture.supervisor,
    pluginContributions: await externalWithArtifactContributions(),
  });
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
    const [task] = await externalTasks(host, 'parent', 'workspace');
    expect(task?.turns?.[0]?.status).toBe('completed');
  } finally {
    await host.closePluginDataScopes();
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});

it('资料库插件不在时任务照常完成，文件只降级成一条说得出下一步的提示，不发任何入库帧', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-external-no-library-'));
  const fixture = mixedSupervisor(createNodeProcessSupervisor(), false, undefined, undefined, {
    name: 'page.html',
    content: 'NO_LIBRARY',
  });
  const host = new ToposHost({
    home,
    homedir: home,
    processSupervisor: fixture.supervisor,
    pluginContributions: await contributionsOf([
      { id: '@topos/plugin-work', module: workPlugin },
      { id: '@topos/plugin-external-agent', module: externalAgentPlugin },
    ]),
  });
  try {
    await host.createWorkspace('workspace');
    await host.createSession('parent', 'workspace');
    await host.submit('parent', '@agent{codex} CREATE_PAGE', 'read-only');
    await pollExternal(() => host.sessions.require('parent').phase).toBe('idle');
    const frames = host.sessions.framesAfter('parent', 0) as readonly ServerFrame[];
    const events = frames.flatMap((frame) => (frame.kind === 'event' ? [frame.event] : []));
    expect(events.some((event) => artifactFrameOf(event) !== undefined)).toBe(false);
    expect(
      events.some((event) => event.type === 'notice' && event.code === EXTERNAL_FILE_NOTICE_CODE),
    ).toBe(true);
    const [task] = await externalTasks(host, 'parent', 'workspace');
    expect(task?.status).toBe('completed');
  } finally {
    await host.closePluginDataScopes();
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
