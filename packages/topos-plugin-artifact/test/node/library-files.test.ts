/**
 * 供其它插件调用的三个资料库操作（硬切 C3a）：版本事务归 Artifact，认领归调用方。
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createProcessContext } from '@core/composition/index';
import type { AgentEvent } from '@topos/core/protocol';
import { parseToposPluginManifest } from '@topos/plugin-contract';
import type { PluginControlContext } from '@topos/plugin-node-api';

import { artifactFrameOf } from '@/artifact/view.js';
import { ARTIFACT_CONTROL_METHODS, handleArtifactControl } from '@/node/control.js';
import { ARTIFACT_FILE_CONTROL_METHODS } from '@/node/library-files.js';
import { libraryForControl } from '@/node/library-query.js';

const homes: string[] = [];
const disposers: (() => void)[] = [];

afterEach(async () => {
  disposers.splice(0).forEach((dispose) => dispose());
  await Promise.all(homes.splice(0).map((home) => rm(home, { recursive: true, force: true })));
});

async function contextOf(): Promise<PluginControlContext> {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-artifact-files-'));
  homes.push(home);
  const runtime = createProcessContext({ home });
  disposers.push(() => runtime.dispose());
  return { home, runtime, userId: 'u1', workspaceId: 'ws' };
}

const base64 = (text: string): string => Buffer.from(text).toString('base64');

interface Published {
  readonly id: string;
  readonly supersedes?: string;
  readonly frames: readonly AgentEvent[];
}

function publishFile(
  context: PluginControlContext,
  overrides: Readonly<Record<string, unknown>> = {},
): Promise<Published> {
  return handleArtifactControl(context, 'library.publish-file', {
    sessionId: 's1',
    runId: 'turn-1',
    name: 'notes/a.md',
    sourcePath: '/project/notes/a.md',
    tool: 'caller-tool',
    content: base64('第一版'),
    ...overrides,
  }) as Promise<Published>;
}

describe('library.publish-file', () => {
  it('收进资料库并返回本插件造好的发布帧，溯源记下来源路径与调用方给的来源名', async () => {
    const context = await contextOf();

    const published = await publishFile(context, { workItemId: 'w-1' });

    const entry = await libraryForControl(context, 'ws').get(published.id);
    expect(entry.kind).toBe('available');
    expect(entry.kind === 'available' && entry.entry.artifact.origin).toMatchObject({
      sessionId: 's1',
      runId: 'turn-1',
      sourcePath: '/project/notes/a.md',
      tool: 'caller-tool',
      workItemId: 'w-1',
    });
    expect(published.frames.map((frame) => artifactFrameOf(frame)?.kind)).toEqual(['published']);
  });

  it('同一来源、同一轮、同一份字节：复用已有那一件，不新增版本', async () => {
    const context = await contextOf();
    const first = await publishFile(context);

    const again = await publishFile(context);

    expect(again.id).toBe(first.id);
    expect(await libraryForControl(context, 'ws').search({ includeHistory: true })).toHaveLength(1);
  });

  it('同一来源换了内容：新版本取代旧版本，取代帧排在发布帧之后', async () => {
    const context = await contextOf();
    const first = await publishFile(context);

    const second = await publishFile(context, { content: base64('第二版') });

    expect(second.id).not.toBe(first.id);
    expect(second.supersedes).toBe(first.id);
    expect(second.frames.map((frame) => artifactFrameOf(frame))).toEqual([
      expect.objectContaining({ kind: 'published' }),
      { kind: 'superseded', id: first.id, by: second.id },
    ]);
  });

  it('别的会话里同一来源路径不串链：版本链按会话划界', async () => {
    const context = await contextOf();
    const first = await publishFile(context);

    const other = await publishFile(context, { sessionId: 's2', content: base64('别处') });

    expect(other.supersedes).toBeUndefined();
    expect(other.id).not.toBe(first.id);
  });

  it('缺必填参数时拒绝，资料库不多一件', async () => {
    const context = await contextOf();

    await expect(publishFile(context, { sourcePath: undefined })).rejects.toMatchObject({
      code: 'INVALID_PARAMS',
    });
    await expect(publishFile(context, { content: 7 })).rejects.toMatchObject({
      code: 'INVALID_PARAMS',
    });
    expect(await libraryForControl(context, 'ws').search({ includeHistory: true })).toEqual([]);
  });
});

describe('library.restore-versions', () => {
  it('只补调用方日志里没有的、且由同一来源产出的取代边', async () => {
    const context = await contextOf();
    const first = await publishFile(context);
    const second = await publishFile(context, { content: base64('v2') });
    const third = await publishFile(context, { content: base64('v3') });
    await publishFile(context, {
      sourcePath: '/project/other.md',
      tool: 'someone-else',
    });

    const restored = (await handleArtifactControl(context, 'library.restore-versions', {
      sessionId: 's1',
      tool: 'caller-tool',
      recorded: [...second.frames, { type: 'notice', level: 'info', message: '无关' }, null],
    })) as { frames: readonly AgentEvent[] };

    expect(restored.frames.map((frame) => artifactFrameOf(frame))).toEqual([
      { kind: 'superseded', id: second.id, by: third.id },
    ]);
    expect(first.id).not.toBe(third.id);
  });
});

describe('library.fetch-reference', () => {
  it('按标识交付字节；超出上限与不可用各自给出可识别的错误码', async () => {
    const context = await contextOf();
    const published = await publishFile(context, { content: base64('引用正文') });

    const fetched = (await handleArtifactControl(context, 'library.fetch-reference', {
      id: published.id,
      maxBytes: 1024,
    })) as { name: string; content: string };

    expect(fetched.name).toBe('notes/a.md');
    expect(Buffer.from(fetched.content, 'base64').toString()).toBe('引用正文');
    await expect(
      handleArtifactControl(context, 'library.fetch-reference', { id: published.id, maxBytes: 2 }),
    ).rejects.toMatchObject({ code: 'LIBRARY_REFERENCE_TOO_LARGE' });
    await expect(
      handleArtifactControl(context, 'library.fetch-reference', { id: 'missing', maxBytes: 9 }),
    ).rejects.toMatchObject({ code: 'LIBRARY_REFERENCE_UNAVAILABLE' });
    await expect(
      handleArtifactControl(context, 'library.fetch-reference', { id: published.id }),
    ).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
  });
});

describe('三个操作都在清单里声明', () => {
  it('manifest 的 controls 与运行时注册的方法表逐项一致', async () => {
    const manifest = JSON.parse(
      await readFile(path.resolve(__dirname, '../../package.json'), 'utf8'),
    ) as { toposPlugin: { declares: { controls: readonly string[] } } };

    expect([...manifest.toposPlugin.declares.controls].sort()).toEqual(
      [...ARTIFACT_CONTROL_METHODS].sort(),
    );
    expect(ARTIFACT_CONTROL_METHODS).toEqual(
      expect.arrayContaining([
        'library.publish-file',
        'library.restore-versions',
        'library.fetch-reference',
      ]),
    );
  });

  it('三个文件操作只供其它插件调用：清单把它们标为仅限插件间调用，其余操作不标', async () => {
    const manifest = parseToposPluginManifest(
      await readFile(path.resolve(__dirname, '../../package.json'), 'utf8'),
    );

    expect([...(manifest.declares.peerOnlyControls ?? [])].sort()).toEqual(
      [...ARTIFACT_FILE_CONTROL_METHODS].sort(),
    );
  });
});
