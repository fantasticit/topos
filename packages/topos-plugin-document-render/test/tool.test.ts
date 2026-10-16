import { afterEach, describe, expect, it } from 'vitest';

import { createRenderDocumentTool, MAX_PAGES_PER_CALL } from '@/tool.js';

import { fakeAccess, makeWorkspace, type Workspace } from './support/context.js';

let workspace: Workspace | undefined;

afterEach(() => {
  workspace?.cleanup();
  workspace = undefined;
});

const PDF = new TextEncoder().encode('%PDF-1.4 fixture');

describe('render_document', () => {
  it('读工作区文件交给平台资源，正文逐页列出路径与尺寸', async () => {
    workspace = makeWorkspace();
    workspace.put('docs/report.pdf', PDF);
    const access = fakeAccess({ totalPages: 2 });
    const result = await createRenderDocumentTool(access).execute(
      { path: 'docs/report.pdf' },
      workspace.context,
    );

    expect(result.ok).toBe(true);
    expect(access.calls[0]?.bytes).toEqual(PDF);
    expect(access.calls[0]?.maxPages).toBe(MAX_PAGES_PER_CALL);
    expect(access.calls[0]?.pages).toBeUndefined();
    expect(result.output).toContain('/cache/page-1.png');
    expect(result.output).toContain('/cache/page-2.png');
  });

  it('只读运行下照样可用（不写工作区）', async () => {
    workspace = makeWorkspace('read-only');
    workspace.put('a.docx', new Uint8Array([1]));
    const result = await createRenderDocumentTool(fakeAccess()).execute(
      { path: 'a.docx' },
      workspace.context,
    );

    expect(result.ok).toBe(true);
  });

  it('pages 与 longEdge 原样交下去', async () => {
    workspace = makeWorkspace();
    workspace.put('a.pdf', PDF);
    const access = fakeAccess({ totalPages: 9 });
    await createRenderDocumentTool(access).execute(
      { path: 'a.pdf', pages: '2,4-5', longEdge: 1024 },
      workspace.context,
    );

    expect(access.calls[0]?.pages).toEqual([2, 4, 5]);
    expect(access.calls[0]?.longEdge).toBe(1024);
  });

  it('入参无效时不读文件、不调渲染', async () => {
    workspace = makeWorkspace();
    workspace.put('a.pdf', PDF);
    const access = fakeAccess();
    const tool = createRenderDocumentTool(access);
    const outcomes = await Promise.all([
      tool.execute({ path: 'a.pdf', pages: 'x' }, workspace.context),
      tool.execute({ path: 'a.pdf', pages: '1-21' }, workspace.context),
      tool.execute({ path: 'a.pdf', longEdge: 10 }, workspace.context),
      tool.execute({ path: 'a.pdf', longEdge: 1.5 }, workspace.context),
      tool.execute({ path: 'a.txt' }, workspace.context),
    ]);

    expect(outcomes.map((one) => [one.ok, one.code])).toEqual(
      Array.from({ length: 5 }, () => [false, 'invalid-input']),
    );
    expect(access.calls).toEqual([]);
  });

  it('越出工作区的路径被拒，不读、不渲染', async () => {
    workspace = makeWorkspace();
    const access = fakeAccess();
    const result = await createRenderDocumentTool(access).execute(
      { path: '../../etc/x.pdf' },
      workspace.context,
    );

    expect(result.ok).toBe(false);
    expect(access.calls).toEqual([]);
  });

  it('渲染失败落 command-failed，原因原样带上', async () => {
    workspace = makeWorkspace();
    workspace.put('a.docx', new Uint8Array([1]));
    const result = await createRenderDocumentTool(fakeAccess({ fail: '转换超时' })).execute(
      { path: 'a.docx' },
      workspace.context,
    );

    expect(result.ok).toBe(false);
    expect(result.code).toBe('command-failed');
    expect(result.output).toContain('转换超时');
  });

  it('缺省截断与点名不存在的页都如实给出结构化的那一行', async () => {
    workspace = makeWorkspace();
    workspace.put('a.pdf', PDF);
    const truncated = await createRenderDocumentTool(fakeAccess({ totalPages: 30 })).execute(
      { path: 'a.pdf' },
      workspace.context,
    );
    const absent = await createRenderDocumentTool(fakeAccess({ totalPages: 3 })).execute(
      { path: 'a.pdf', pages: '2,7' },
      workspace.context,
    );

    expect(truncated.output.split('\n')).toHaveLength(1 + MAX_PAGES_PER_CALL + 1);
    expect(absent.output.split('\n')).toHaveLength(1 + 1 + 1);
    expect(absent.output).toContain('7');
  });
});
