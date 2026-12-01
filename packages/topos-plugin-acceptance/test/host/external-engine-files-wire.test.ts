/**
 * 引擎会话的执行过程与产出文件（P1-h，按推荐补充裁决）：真实宿主 + 真实外部 Agent + 真实资料库，
 * 从模型优先引擎入口（`engineSubmit`）进入。
 *
 * 引擎会话与对话投递任务走同一条呈现：工具过程帧落盘、刷新后仍在处理记录里；产出文件经插件间
 * 调用进资料库，资料库缺席时降级成一条提示。本轮脚注仍不计入处理记录（P0-B），回复只出现一次
 * （会话自己的回复，不另有具名发言）。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import type { ServerFrame } from '@topos/core/protocol';
import { applyFrame, emptyTranscript, surfaceRows, type GuiRow } from '@topos/app/transcript';
import {
  createNodeProcessSupervisor,
  EXTERNAL_FILE_NOTICE_CODE,
} from '@topos/plugin-external-agent/node';
import { externalAgentPlugin } from '@topos/plugin-external-agent';
import {
  ARTIFACT_PUBLISHED_EVENT,
  artifactFrameOf,
  artifactLibraryFor,
} from '@topos/plugin-artifact';
import workPlugin from '@test-plugin/work';
import { contributionsOf } from '@host-test/plugin-contribution-fixture.js';
import { replayHistoryInto } from '@/history-replay.js';
import { ToposHost } from '../fixtures/external-test-host.js';
import { externalTasks } from '../fixtures/external-owner.js';
import { mixedSupervisor } from '../fixtures/external-conversation-fixture.js';
import { engineSubmit } from '../fixtures/external-engine-submit.js';
import { pollExternal } from '../fixtures/external-poll.js';
import { externalWithArtifactContributions } from '../fixtures/artifact-host.js';

async function replayRows(host: ToposHost, sessionId: string): Promise<readonly GuiRow[]> {
  const workspace = await host.workspaceOf('workspace');
  const replay: unknown[] = [];
  await replayHistoryInto({
    workspace,
    sessionId,
    emit: (envelope) => {
      replay.push(envelope);
      return true;
    },
  });
  const frames = replay.flatMap((envelope) => {
    const value = envelope as { type?: string; frame?: ServerFrame; frames?: ServerFrame[] };
    if (value.type === 'frames') {
      return value.frames ?? [];
    }
    return value.frame === undefined ? [] : [value.frame];
  });
  return surfaceRows(frames.reduce(applyFrame, emptyTranscript()).rows);
}

function liveEvents(host: ToposHost, sessionId: string) {
  return (host.sessions.framesAfter(sessionId, 0) as readonly ServerFrame[]).flatMap((frame) =>
    frame.kind === 'event' ? [frame.event] : [],
  );
}

it('引擎会话执行中呈现工具过程并入库文件，刷新回放后处理记录与文件仍在、脚注单列、回复只出现一次', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-engine-files-live-'));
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
    await engineSubmit(host, 'parent', 'CREATE_PAGE');
    const workspace = await host.workspaceOf('workspace');
    const library = artifactLibraryFor(workspace);
    // 执行尚未结束（文件写出后闸门未放行）时，过程与入库就已到达。
    await pollExternal(() =>
      liveEvents(host, 'parent').some((event) => artifactFrameOf(event)?.kind === 'published'),
    ).toBe(true);
    expect(host.sessions.require('parent').phase).toBe('running');
    expect(liveEvents(host, 'parent').some((event) => event.type === 'tool.started')).toBe(true);
    const entries = await library.search({ sessionId: 'parent' });
    expect(entries).toHaveLength(1);
    expect(Buffer.from(await host.process.blobs.get(entries[0]!.artifact.locator)).toString()).toBe(
      content,
    );
    const [task] = await externalTasks(host, 'parent', 'workspace');
    expect(task?.delivery).toBeUndefined();

    release();
    await pollExternal(() => host.sessions.require('parent').phase).toBe('idle');
    // 实时推送的工具帧只有一份：呈现状态机推了，固定引擎的实时通道不再另推。
    expect(
      liveEvents(host, 'parent').filter((event) => event.type === 'tool.started'),
    ).toHaveLength(1);

    const rows = await replayRows(host, 'parent');
    expect(rows.filter((row) => row.kind === 'tool')).toHaveLength(1);
    expect(
      rows.filter((row) => row.kind === 'file').map((row) => [row.pluginOwner, row.fileId]),
    ).toEqual([['@topos/plugin-artifact', entries[0]!.artifact.id]]);
    const footers = rows.filter((row) => row.view?.placement === 'footer');
    expect(footers).toHaveLength(1);
    expect(rows.filter((row) => row.speaker !== undefined)).toEqual([]);
    expect(
      rows.filter((row) => row.kind === 'text' && row.text?.includes('CODEX_REPLY') === true),
    ).toHaveLength(1);
  } finally {
    release();
    await host.closePluginDataScopes();
    host.dispose();
    await rm(home, { recursive: true, force: true, maxRetries: 5 });
  }
});

it('引擎会话只在正文给出文件链接也入库，宿主结束后回到空闲', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-engine-files-link-'));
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
    await engineSubmit(host, 'parent', 'CREATE_LINK');
    await pollExternal(async () => (await externalTasks(host, 'parent'))[0]?.status).toBe(
      'completed',
    );
    await pollExternal(() => host.sessions.require('parent').phase).toBe('idle');
    const workspace = await host.workspaceOf('workspace');
    await pollExternal(
      async () => (await artifactLibraryFor(workspace).search({ sessionId: 'parent' })).length,
    ).toBe(1);
    const entries = await artifactLibraryFor(workspace).search({ sessionId: 'parent' });
    expect(Buffer.from(await host.process.blobs.get(entries[0]!.artifact.locator)).toString()).toBe(
      'SHELL_FILE',
    );
  } finally {
    await host.closePluginDataScopes();
    host.dispose();
    await rm(home, { recursive: true, force: true, maxRetries: 5 });
  }
});

it('资料库插件不在时引擎会话照常完成，文件降级成一条提示，不发任何入库帧', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-engine-files-no-library-'));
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
    await engineSubmit(host, 'parent', 'CREATE_PAGE');
    await pollExternal(async () => (await externalTasks(host, 'parent'))[0]?.status).toBe(
      'completed',
    );
    await pollExternal(() =>
      liveEvents(host, 'parent').some(
        (event) => event.type === 'notice' && event.code === EXTERNAL_FILE_NOTICE_CODE,
      ),
    ).toBe(true);
    expect(liveEvents(host, 'parent').some((event) => artifactFrameOf(event) !== undefined)).toBe(
      false,
    );
    expect(JSON.stringify(liveEvents(host, 'parent'))).not.toContain(ARTIFACT_PUBLISHED_EVENT);
  } finally {
    await host.closePluginDataScopes();
    host.dispose();
    await rm(home, { recursive: true, force: true, maxRetries: 5 });
  }
});
