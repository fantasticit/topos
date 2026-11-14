/**
 * 「我的文件」隔离界面的数据层：一切经本插件 control，平台只读能力只用来插入输入框
 * （硬切 C3c，design §23.19 裁决 3）。
 */
import { describe, expect, it } from 'vitest';

import { parseMentions } from '@topos/ui/shared/lib/mention.js';

import {
  createLibraryService,
  LIBRARY_PAGE_LIMIT,
} from '@/surface/library/data/library-service.js';
import type { LibraryRow } from '@/surface/library/model/library-row.js';

import { controlCalls, fakeSurfaceClient } from '../../support/fake-surface-client.js';

const ROW: LibraryRow = {
  id: 'a1',
  name: 'docs/同名.md',
  kind: 'document',
  status: 'available',
  bytes: 4,
  createdAt: 1,
  mediaType: 'text/plain',
  sessionId: 's1',
  workspaceId: 'w-src',
};

describe('列举', () => {
  it('带着上限问跨空间那一档，给了类型才带 kind；信封里的总数折成没回的件数', async () => {
    const client = fakeSurfaceClient({ 'library.search-all': { items: [ROW], total: 3 } });
    const service = createLibraryService(client);

    const all = await service.search('');
    await service.search('image');

    expect(controlCalls(client, 'library.search-all')).toEqual([
      { limit: LIBRARY_PAGE_LIMIT },
      { limit: LIBRARY_PAGE_LIMIT, kind: 'image' },
    ]);
    expect(all).toMatchObject({ rows: [{ id: 'a1' }], omitted: 2 });
  });

  it('owner 答不上来时给空表，不让整页崩掉', async () => {
    const client = fakeSurfaceClient({ 'library.search-all': new Error('不可用') });

    expect(await createLibraryService(client).search('')).toEqual({ rows: [], omitted: 0 });
  });
});

describe('每一条问路都带着出处', () => {
  it('逐块读取完整文件后才交给预览器', async () => {
    let offset = 0;
    const client = fakeSurfaceClient({
      'library.retrieve': () => {
        const current = offset++;
        return current === 0
          ? {
              name: 'slides.pptx',
              mediaType: 'application/octet-stream',
              bytes: 'YWJj',
              nextOffset: 3,
            }
          : {
              name: 'slides.pptx',
              mediaType: 'application/octet-stream',
              bytes: 'ZGVmZw==',
              nextOffset: null,
            };
      },
    });
    const result = await createLibraryService(client).retrieve('a1', 'w-src');
    expect(result?.bytes).toBe('YWJjZGVmZw==');
    expect(controlCalls(client, 'library.retrieve')).toEqual([
      { id: 'a1', workspaceId: 'w-src', offset: 0, length: 3145728 },
      { id: 'a1', workspaceId: 'w-src', offset: 3, length: 3145728 },
    ]);
  });
  it('分块读取预览处理失败的原件时保留失败状态', async () => {
    let offset = 0;
    const client = fakeSurfaceClient({
      'library.retrieve': () =>
        offset++ % 2 === 0
          ? {
              name: 'report.fixture',
              mediaType: 'application/octet-stream',
              bytes: 'YWJj',
              previewFailed: true,
              nextOffset: 3,
            }
          : {
              name: 'report.fixture',
              mediaType: 'application/octet-stream',
              bytes: 'ZGVmZw==',
              previewFailed: true,
              nextOffset: null,
            },
    });

    const service = createLibraryService(client);
    expect(await service.retrieve('a1', 'w-src')).toMatchObject({
      bytes: 'YWJjZGVmZw==',
      previewFailed: true,
    });
    await service.retrieve('a1', 'w-src');
    expect(controlCalls(client, 'library.retrieve')).toEqual([
      { id: 'a1', workspaceId: 'w-src', offset: 0, length: 3145728 },
      { id: 'a1', workspaceId: 'w-src', offset: 3, length: 3145728, original: true },
      { id: 'a1', workspaceId: 'w-src', offset: 0, length: 3145728 },
      { id: 'a1', workspaceId: 'w-src', offset: 3, length: 3145728, original: true },
    ]);
  });
  it('下载派生预览的原件时逐块请求原始内容', async () => {
    const client = fakeSurfaceClient({
      'library.retrieve': {
        name: 'report.docx',
        mediaType: 'application/zip',
        bytes: 'YWJj',
        nextOffset: null,
      },
    });
    await createLibraryService(client).retrieveOriginal('a1', 'w-src');
    expect(controlCalls(client, 'library.retrieve')).toEqual([
      { id: 'a1', workspaceId: 'w-src', offset: 0, length: 3145728, original: true },
    ]);
  });
  it('同名同格式的资源在读取中切换时拒绝混拼', async () => {
    let calls = 0;
    const client = fakeSurfaceClient({
      'library.retrieve': () =>
        calls++ === 0
          ? {
              name: 'slides.pptx',
              mediaType: 'application/octet-stream',
              revision: 'one',
              bytes: 'YWJj',
              nextOffset: 3,
            }
          : {
              name: 'slides.pptx',
              mediaType: 'application/octet-stream',
              revision: 'two',
              bytes: 'ZGVmZw==',
              nextOffset: null,
            },
    });

    await expect(createLibraryService(client).retrieve('a1', 'w-src')).rejects.toThrow(
      /文件在读取时发生变化/u,
    );
  });
  it('取消预览后不再请求后续分块', async () => {
    const controller = new AbortController();
    const client = fakeSurfaceClient({
      'library.retrieve': () => {
        controller.abort();
        return {
          name: 'slides.pptx',
          mediaType: 'application/octet-stream',
          bytes: 'YWJj',
          nextOffset: 3,
        };
      },
    });

    expect(
      await createLibraryService(client).retrieve('a1', 'w-src', controller.signal),
    ).toBeUndefined();
    expect(controlCalls(client, 'library.retrieve')).toHaveLength(1);
  });
  it('取内容、说明、定位、删除各带这一行自己的工作区', async () => {
    const client = fakeSurfaceClient({
      'library.retrieve': { mediaType: 'text/plain', bytes: 'aGk=' },
      'library.explain': { lookup: { kind: 'missing' }, explanation: '从未出现过。' },
    });
    const service = createLibraryService(client);

    expect(await service.retrieve('a1', 'w-src')).toMatchObject({ mediaType: 'text/plain' });
    expect(await service.explain('a9', 'w-src')).toEqual({
      id: 'a9',
      kind: 'missing',
      text: '从未出现过。',
    });
    await service.reveal('a1', 'w-src');
    await service.remove('a1', 'w-src');

    expect(controlCalls(client, 'library.retrieve')).toEqual([
      { id: 'a1', workspaceId: 'w-src', offset: 0, length: 3145728 },
    ]);
    expect(controlCalls(client, 'library.explain')).toEqual([{ id: 'a9', workspaceId: 'w-src' }]);
    expect(controlCalls(client, 'library.reveal')).toEqual([{ id: 'a1', workspaceId: 'w-src' }]);
    expect(controlCalls(client, 'library.delete')).toEqual([
      { id: 'a1', workspaceId: 'w-src', confirmed: true },
    ]);
  });

  it('说明答不上来或结局读不懂时不编一个', async () => {
    const failing = createLibraryService(fakeSurfaceClient({ 'library.explain': new Error('x') }));
    const unknown = createLibraryService(
      fakeSurfaceClient({ 'library.explain': { lookup: { kind: '什么' }, explanation: '？' } }),
    );

    expect(await failing.explain('a1', undefined)).toBeUndefined();
    expect(await unknown.explain('a1', undefined)).toBeUndefined();
  });

  it('HTML 预览地址由界面文档所在的本机源与短期凭据组装', async () => {
    const client = fakeSurfaceClient({
      'library.retrieve': {
        name: 'report.html',
        mediaType: 'text/html',
        bytes: 'YQ==',
        htmlPreviewToken: 'one/two',
      },
    });

    const payload = await createLibraryService(client).retrieve('a1', undefined);

    expect(payload?.htmlPreviewUrl).toBe(`${new URL(document.URL).origin}/html-preview/one%2Ftwo`);
  });
});

describe('添加到任务（design §23.19 裁决 3）', () => {
  it('逐份存进目标工作区，再把提及插入当前输入框，不先建任务', async () => {
    let saved = 0;
    const reportAt: number[][] = [];
    const client = fakeSurfaceClient({
      'library.attach': () => {
        saved += 1;
        return { path: `uploads/file-${String(saved)}.md` };
      },
    });

    await createLibraryService(client).addToTask(
      [ROW, { ...ROW, id: 'b2', workspaceId: 'w-other' }],
      'target',
      new AbortController().signal,
      (prepared) => reportAt.push([prepared, client.calls.length]),
    );

    expect(reportAt).toEqual([
      [1, 1],
      [2, 2],
    ]);

    expect(controlCalls(client, 'library.attach')).toEqual([
      { id: 'a1', workspaceId: 'w-src', targetWorkspaceId: 'target' },
      { id: 'b2', workspaceId: 'w-other', targetWorkspaceId: 'target' },
    ]);
    const inserted = client.calls.filter((call) => call.kind === 'platform');
    expect(inserted.map((call) => call.method)).toEqual(['composer.insertText']);
    const text = String(inserted[0]?.params?.text ?? '');
    expect(parseMentions(text).map((span) => span.mention)).toEqual([
      { kind: 'file', id: 'uploads/file-1.md', label: '同名.md' },
      { kind: 'file', id: 'uploads/file-2.md', label: '同名.md' },
    ]);
    expect(client.calls.some((call) => call.method === 'session.create')).toBe(false);
  });

  it('已清理或没有出处的那一份直接拒绝，存不下来的那一份说出来', async () => {
    const service = createLibraryService(fakeSurfaceClient({ 'library.attach': {} }));
    const signal = new AbortController().signal;

    await expect(
      service.addToTask([{ ...ROW, status: 'cleaned' }], 'target', signal),
    ).rejects.toThrow(/已不可用/u);
    await expect(service.addToTask([ROW], 'target', signal)).rejects.toThrow(/未能添加/u);
  });
});
