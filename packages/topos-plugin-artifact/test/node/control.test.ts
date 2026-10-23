import { mkdir, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { createProcessContext, MAX_CONTROL_MESSAGE_BYTES, openWorkspaceContext } from '@topos/core';
import type { PluginControlContext, PluginWorkspaceAccess } from '@topos/plugin-node-api';

import { handleArtifactControl } from '@/node/control.js';
import { libraryForControl } from '@/node/library-query.js';

const homes: string[] = [];

afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => rm(home, { recursive: true, force: true })));
});

async function fixture() {
  const home = await import('node:fs/promises').then(({ mkdtemp }) =>
    mkdtemp(path.join(os.tmpdir(), 'topos-artifact-control-')),
  );
  homes.push(home);
  const runtime = createProcessContext({ home });
  const source = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'source' });
  const target = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'target' });
  const roots = new Map([
    ['source', source.scope.root],
    ['target', target.scope.root],
  ]);
  const saved: { name: string; content: string }[] = [];
  const workspace: PluginWorkspaceAccess = {
    rootOf: async (id) => {
      const root = roots.get(id);
      if (root === undefined) {
        throw new Error('missing workspace');
      }
      return root;
    },
    saveFile: async (_id, name, content) => {
      saved.push({ name, content });
      return { path: `uploads/${name}`, bytes: Buffer.from(content, 'base64').length };
    },
    deleteFile: async (id, directory, relative, confirmed) => {
      if (confirmed !== true) {
        throw new Error('confirmation required');
      }
      await unlink(path.join(roots.get(id)!, directory, relative));
    },
    renameFile: async () => '',
  };
  const reveal = vi.fn(async () => undefined);
  const context: PluginControlContext = {
    home,
    runtime,
    userId: 'u1',
    workspaceId: 'source',
    workspace,
    nativeReveal: { reveal },
    htmlPreview: { grant: (html) => `preview:${html}` },
  };
  return {
    context,
    reveal,
    roots,
    saved,
    dispose: () => {
      source.dispose();
      target.dispose();
      runtime.dispose();
    },
  };
}

async function publish(
  context: PluginControlContext,
  name: string,
  content: string,
  mediaType = 'text/plain',
  workspaceId = 'source',
) {
  const library = libraryForControl(context, workspaceId);
  const artifact = await library.publish({
    name,
    content: new TextEncoder().encode(content),
    mediaType,
    origin: { sessionId: 's1', runId: 'r1', via: 'publish' },
  });
  const root = await context.workspace!.rootOf(workspaceId);
  const target = path.join(root, 'out', name);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, content);
  return artifact;
}

describe('Artifact 插件控制面', () => {
  it('检索、解释、取回与 HTML 预览由同一插件控制面兑现', async () => {
    const one = await fixture();
    try {
      const artifact = await publish(one.context, 'report.html', '<p>报告</p>', 'text/html');
      const listed = await handleArtifactControl(one.context, 'library.search', {});
      const all = await handleArtifactControl(one.context, 'library.search-all', { limit: 1 });
      const explained = await handleArtifactControl(one.context, 'library.explain', {
        id: artifact.id,
      });
      const retrieved = await handleArtifactControl(one.context, 'library.retrieve', {
        id: artifact.id,
      });

      expect(listed).toEqual([
        expect.objectContaining({ id: artifact.id, name: 'report.html', delivered: true }),
      ]);
      expect(all).toMatchObject({ total: 1, items: [{ workspaceId: 'source' }] });
      expect(explained).toMatchObject({ lookup: { kind: 'available' } });
      expect(retrieved).toMatchObject({
        name: 'report.html',
        bytes: Buffer.from('<p>报告</p>').toString('base64'),
        htmlPreviewToken: 'preview:<p>报告</p>',
      });
      expect(Object.keys(retrieved as object).some((key) => /url/iu.test(key))).toBe(false);
    } finally {
      one.dispose();
    }
  });

  it('HTML 预览凭据使用末块实际读取的资源版本', async () => {
    const one = await fixture();
    try {
      const artifact = await publish(one.context, 'report.html', 'original', 'text/html');
      const runtime = one.context.runtime!;
      const previous = await runtime.blobs.put(new TextEncoder().encode('old'));
      const later = await runtime.blobs.put(new TextEncoder().encode('new'));
      const resource = (locator: string) => ({
        preview: { resource: { locator, mediaType: 'text/html' } },
      });
      const choose = vi
        .fn()
        .mockResolvedValueOnce(resource(previous.locator) as never)
        .mockResolvedValue(resource(later.locator) as never);
      const context = {
        ...one.context,
        runtime: { ...runtime, preview: { providers: [], preview: choose } },
      } as PluginControlContext;

      const result = (await handleArtifactControl(context, 'library.retrieve', {
        id: artifact.id,
        offset: 0,
        length: 3,
      })) as { bytes: string; revision: string; htmlPreviewToken: string };

      expect(Buffer.from(result.bytes, 'base64').toString()).toBe('old');
      expect(result.revision).toBe(previous.locator);
      expect(result.htmlPreviewToken).toBe('preview:old');
      expect(choose).toHaveBeenCalledOnce();
    } finally {
      one.dispose();
    }
  });

  it('取回可按偏移分块，避免整份资料占满一条控制消息', async () => {
    const one = await fixture();
    try {
      const artifact = await publish(
        one.context,
        'deck.pptx',
        'abcdefg',
        'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      );
      const chunks = [];
      for (const offset of [0, 3, 6]) {
        const result = await handleArtifactControl(one.context, 'library.retrieve', {
          id: artifact.id,
          offset,
          length: 3,
        });
        chunks.push(
          result as {
            bytes: string;
            nextOffset: number | null;
            mediaType: string;
            revision: string;
          },
        );
      }
      expect(chunks.map((chunk) => chunk.nextOffset)).toEqual([3, 6, null]);
      expect(new Set(chunks.map((chunk) => chunk.revision))).toEqual(new Set([artifact.locator]));
      expect(
        Buffer.concat(chunks.map((chunk) => Buffer.from(chunk.bytes, 'base64'))).toString(),
      ).toBe('abcdefg');
      expect(
        chunks.every(
          (chunk) =>
            chunk.mediaType ===
            'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        ),
      ).toBe(true);
    } finally {
      one.dispose();
    }
  });

  it('超过单条控制消息上限的文件仍按范围读取，逐块重组完整', async () => {
    const one = await fixture();
    try {
      const content = 'a'.repeat(33 * 1024 * 1024 + 7);
      const artifact = await publish(
        one.context,
        'large.pptx',
        content,
        'application/octet-stream',
      );
      const blobs = one.context.runtime!.blobs;
      const fullRead = vi.spyOn(blobs, 'get');
      const rangeRead = vi.spyOn(blobs, 'getRange');
      let offset = 0;
      let total = 0;
      let calls = 0;
      for (;;) {
        const result = (await handleArtifactControl(one.context, 'library.retrieve', {
          id: artifact.id,
          offset,
          length: 3 * 1024 * 1024,
        })) as { bytes: string; nextOffset: number | null };
        expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThan(MAX_CONTROL_MESSAGE_BYTES);
        const bytes = Buffer.from(result.bytes, 'base64');
        expect(bytes.every((value) => value === 0x61)).toBe(true);
        total += bytes.byteLength;
        calls += 1;
        if (result.nextOffset === null) {
          break;
        }
        expect(result.nextOffset).toBe(total);
        offset = result.nextOffset;
      }
      expect(total).toBe(Buffer.byteLength(content));
      expect(calls).toBeGreaterThan(10);
      expect(rangeRead).toHaveBeenCalledTimes(calls);
      expect(fullRead).not.toHaveBeenCalled();
    } finally {
      one.dispose();
    }
  });

  it('附件始终保存原件，揭示只把权威路径交给平台，删除只动 out 文件', async () => {
    const one = await fixture();
    try {
      const artifact = await publish(one.context, 'report.txt', '原件');
      await expect(
        handleArtifactControl(one.context, 'library.attach', {
          id: artifact.id,
          targetWorkspaceId: 'target',
        }),
      ).resolves.toEqual({ path: 'uploads/report.txt' });
      expect(one.saved).toEqual([
        { name: 'report.txt', content: Buffer.from('原件').toString('base64') },
      ]);

      const target = path.join(one.roots.get('source')!, 'out/report.txt');
      await expect(
        handleArtifactControl(one.context, 'library.reveal', { id: artifact.id }),
      ).resolves.toEqual({ path: target, selected: true });
      expect(one.reveal).toHaveBeenCalledWith(target, true);

      await expect(
        handleArtifactControl(one.context, 'library.delete', {
          id: artifact.id,
          confirmed: true,
        }),
      ).resolves.toEqual({ deleted: true });
      await expect(readFile(target)).rejects.toMatchObject({ code: 'ENOENT' });
      await expect(
        handleArtifactControl(one.context, 'library.reveal', { id: artifact.id }),
      ).rejects.toMatchObject({ code: 'ARTIFACT_SOURCE_MISSING' });
      expect(one.reveal).toHaveBeenCalledTimes(1);
      await expect(
        handleArtifactControl(one.context, 'library.retrieve', { id: artifact.id }),
      ).resolves.toMatchObject({ bytes: Buffer.from('原件').toString('base64') });
    } finally {
      one.dispose();
    }
  });

  it('同名文件被新版覆盖后，旧版只允许从快照取回，不定位到新版文件', async () => {
    const one = await fixture();
    try {
      const old = await publish(one.context, 'report.txt', 'old');
      const next = await publish(one.context, 'report.txt', 'new');
      const target = path.join(one.roots.get('source')!, 'out/report.txt');

      await expect(
        handleArtifactControl(one.context, 'library.reveal', { id: old.id }),
      ).rejects.toMatchObject({ code: 'ARTIFACT_SOURCE_CHANGED' });
      expect(one.reveal).not.toHaveBeenCalled();
      await expect(
        handleArtifactControl(one.context, 'library.retrieve', { id: old.id }),
      ).resolves.toMatchObject({ bytes: Buffer.from('old').toString('base64') });
      await expect(
        handleArtifactControl(one.context, 'library.reveal', { id: next.id }),
      ).resolves.toEqual({ path: target, selected: true });
      expect(one.reveal).toHaveBeenCalledOnce();
    } finally {
      one.dispose();
    }
  });

  it('缺失、已清理、无预览提供方与错误参数保持可区分', async () => {
    const one = await fixture();
    try {
      await expect(
        handleArtifactControl(one.context, 'library.retrieve', { id: 'missing' }),
      ).rejects.toMatchObject({ code: 'LIBRARY_MISSING', rpcCode: -32004 });
      await expect(
        handleArtifactControl(one.context, 'library.search-all', { limit: 0 }),
      ).rejects.toMatchObject({ code: 'INVALID_PARAMS', rpcCode: -32602 });

      const artifact = await publish(one.context, 'image.png', 'not an image', 'image/png');
      await expect(
        handleArtifactControl(one.context, 'library.thumbnail', { id: artifact.id }),
      ).resolves.toEqual({ state: 'none' });

      const withoutHtml = { ...one.context, htmlPreview: undefined };
      const html = await publish(one.context, 'plain.html', '<p>x</p>', 'text/html');
      await expect(
        handleArtifactControl(withoutHtml, 'library.retrieve', { id: html.id }),
      ).resolves.not.toHaveProperty('htmlPreviewToken');
    } finally {
      one.dispose();
    }
  });

  it('跨工作区检索保留出处，源文件移除后仍列出可取回的快照', async () => {
    const one = await fixture();
    try {
      await publish(one.context, 'source.txt', 'source');
      await publish(one.context, 'target.txt', 'target', 'text/plain', 'target');
      const before = await handleArtifactControl(one.context, 'library.search-all', {});
      const rootOf = one.context.workspace!.rootOf;
      const withoutSourceRoot: PluginControlContext = {
        ...one.context,
        workspace: {
          ...one.context.workspace!,
          rootOf: async (workspaceId) => {
            if (workspaceId === 'source') {
              throw new Error('workspace unavailable');
            }
            return rootOf(workspaceId);
          },
        },
      };
      const unknown = (await handleArtifactControl(
        withoutSourceRoot,
        'library.search-all',
        {},
      )) as { readonly items: readonly Readonly<Record<string, unknown>>[] };

      await rm(path.join(one.roots.get('source')!, 'out'), { recursive: true, force: true });
      const after = await handleArtifactControl(one.context, 'library.search-all', {});

      expect(before).toMatchObject({
        total: 2,
        items: expect.arrayContaining([
          expect.objectContaining({ name: 'source.txt', workspaceId: 'source' }),
          expect.objectContaining({ name: 'target.txt', workspaceId: 'target' }),
        ]),
      });
      expect(unknown.items.find((item) => item.name === 'source.txt')).not.toHaveProperty(
        'delivered',
      );
      expect(after).toMatchObject({
        total: 2,
        items: expect.arrayContaining([
          expect.objectContaining({ name: 'source.txt', workspaceId: 'source', delivered: false }),
          expect.objectContaining({ name: 'target.txt', workspaceId: 'target', delivered: true }),
        ]),
      });
      const files = (await handleArtifactControl(one.context, 'library.file-list', {
        limit: 10,
      })) as { items: { name: string }[] };
      expect(files.items.map((item) => item.name)).toContain('source.txt');
    } finally {
      one.dispose();
    }
  });
});

describe('通用文件来源列举（U15）', () => {
  it('只交平台认得的条目字段，按会话 / 工作区 / 名称筛选并带上限与总数', async () => {
    const one = await fixture();
    try {
      const first = await publish(one.context, 'notes.md', '一');
      await publish(one.context, 'chart.csv', '二');
      await publish(one.context, 'other.md', '三', 'text/plain', 'target');

      const all = (await handleArtifactControl(one.context, 'library.file-list', {
        limit: 10,
      })) as { items: Record<string, unknown>[]; total: number };
      const narrowed = await handleArtifactControl(one.context, 'library.file-list', {
        workspaceId: 'source',
        query: 'NOTES',
        sessionId: 's1',
        limit: 10,
      });
      const capped = await handleArtifactControl(one.context, 'library.file-list', { limit: 1 });

      expect(all.total).toBe(3);
      expect(Object.keys(all.items[0] ?? {}).sort()).toEqual(
        [
          'bytes',
          'id',
          'mediaType',
          'name',
          'runId',
          'sessionId',
          'typeLabel',
          'updatedAt',
          'workspaceId',
        ].sort(),
      );
      expect(narrowed).toEqual({
        total: 1,
        items: [expect.objectContaining({ id: first.id, name: 'notes.md', workspaceId: 'source' })],
      });
      expect(capped).toMatchObject({ total: 3, items: [expect.any(Object)] });
      expect(
        await handleArtifactControl(one.context, 'library.file-explain', { id: first.id }),
      ).toEqual({ state: 'available', text: expect.any(String), name: 'notes.md' });
      expect(
        await handleArtifactControl(one.context, 'library.file-explain', { id: 'absent' }),
      ).toEqual({ state: 'missing', text: expect.any(String) });
      await expect(
        handleArtifactControl(one.context, 'library.file-list', { limit: 0 }),
      ).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    } finally {
      one.dispose();
    }
  });
});
