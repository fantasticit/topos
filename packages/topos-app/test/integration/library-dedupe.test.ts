/**
 * 同一份字节在资料库里**只占一行**。
 *
 * 事故原形（实测数据）：模型把报告写进 `out/`，轮次末被自动收录成
 * `华为公司整体概览调研报告.md`；它自己又调 `artifact_publish` 发布了一次，
 * 名字是人读的 `华为公司整体概览调研报告`。两条记录、同一个摘要、同一个 blob。
 * 产生这种重复的那条路已经修了（`artifact/collect.ts` 按摘要去重），但**盘上已经
 * 留下的**那些还在，而用户看的是界面。
 *
 * 两条纪律：
 *
 *  - **只在同一个工作空间内折叠。** 两个空间里各有一份同样的文件是事实，不是重复——
 *    它们在盘上真的是两处。
 *  - **留信息更全的那条。** 收录那条带扩展名、类型识别得出来（`document` /
 *    `text/markdown`）；显式发布那条常常是 `other` / `application/octet-stream`。
 *    折叠掉信息多的那条，用户会以为类型识别坏了。
 */
import { describe, expect, it } from 'vitest';

import { foldLibraryDuplicates } from '@/features/library/model/library-dedupe.js';
import { type LibraryRow } from '@/platform/host/contracts/artifact-listings.js';

function row(patch: Partial<LibraryRow> & { id: string }): LibraryRow {
  return {
    name: patch.id,
    kind: 'other',
    status: 'available',
    bytes: 10,
    createdAt: 1,
    mediaType: 'application/octet-stream',
    sessionId: 's1',
    ...patch,
  };
}

describe('资料库折叠重复', () => {
  it('同空间同摘要只留一条', () => {
    const folded = foldLibraryDuplicates([
      row({ id: 'a', name: '报告', digest: 'dd', workspaceId: 'w1' }),
      row({
        id: 'b',
        name: '报告.md',
        digest: 'dd',
        workspaceId: 'w1',
        mediaType: 'text/markdown',
        kind: 'document',
      }),
    ]);

    expect(folded).toHaveLength(1);
    expect(folded[0]?.id).toBe('b');
  });

  it('两个空间里各一份不是重复', () => {
    const folded = foldLibraryDuplicates([
      row({ id: 'a', digest: 'dd', workspaceId: 'w1' }),
      row({ id: 'b', digest: 'dd', workspaceId: 'w2' }),
    ]);

    expect(folded.map((item) => item.id)).toEqual(['a', 'b']);
  });

  it('摘要不同的不折叠', () => {
    const folded = foldLibraryDuplicates([
      row({ id: 'a', digest: 'd1', workspaceId: 'w1' }),
      row({ id: 'b', digest: 'd2', workspaceId: 'w1' }),
    ]);

    expect(folded).toHaveLength(2);
  });

  it('老宿主不回传摘要时一条都不折——宁可重复也不能错杀', () => {
    const folded = foldLibraryDuplicates([
      row({ id: 'a', name: '同名', workspaceId: 'w1' }),
      row({ id: 'b', name: '同名', workspaceId: 'w1' }),
    ]);

    expect(folded).toHaveLength(2);
  });

  it('都识别不出类型时留较新的那条', () => {
    const folded = foldLibraryDuplicates([
      row({ id: 'a', digest: 'dd', workspaceId: 'w1', createdAt: 1 }),
      row({ id: 'b', digest: 'dd', workspaceId: 'w1', createdAt: 2 }),
    ]);

    expect(folded[0]?.id).toBe('b');
  });

  it('保留原有顺序：折叠不是重排', () => {
    const folded = foldLibraryDuplicates([
      row({ id: 'x', digest: 'd1', workspaceId: 'w1' }),
      row({ id: 'a', digest: 'dd', workspaceId: 'w1' }),
      row({ id: 'y', digest: 'd2', workspaceId: 'w1' }),
      row({ id: 'b', digest: 'dd', workspaceId: 'w1', mediaType: 'text/markdown' }),
    ]);

    expect(folded.map((item) => item.id)).toEqual(['x', 'b', 'y']);
  });
});
