/**
 * **刚发布的产物属于哪个工作区。**
 *
 * 实测（用户截图）：一次任务刚产出的三份文件全部落在「未关联工作区」下面，而它们的
 * 任务名解析得出来——也就是说 `sessionId` 有、`workspaceId` 没有。根因在这里：
 * 实时帧补进来的那一行**从来不带工作区**，要等下一次全量 `library.search-all`
 * 才会归位。用户看到的是"刚做完的东西不在自己的工作区里"。
 */
import { describe, expect, it } from 'vitest';

import { publishedLibraryRowOf } from '@/features/library/model/library-live.js';
import type { ServerFrame } from '@topos/core/protocol';
import { libraryOwnerPublishedFrame } from '@/../test/fixtures/file-frames';

function publishFrame(id: string): ServerFrame {
  return {
    v: 2,
    runId: 'r1',
    seq: 1,
    ts: 1,
    kind: 'event',
    event: libraryOwnerPublishedFrame({
      id,
      name: '报告.md',
      kind: 'document',
      bytes: 12,
      createdAt: 1,
      mediaType: 'text/markdown',
      digest: 'sha256:abc',
      origin: { runId: 'r1' },
    }),
  } as never;
}

describe('实时补进来的产物', () => {
  it('带上它所属的工作区', () => {
    const row = publishedLibraryRowOf(publishFrame('a1'), 's1', 'w1');

    expect(row).toMatchObject({ sessionId: 's1', workspaceId: 'w1' });
  });

  /*
   * **认不出工作区时不写这个键**，而不是写一个空串：下游按"有没有它"分组
   * （`buildLibraryHierarchy`），一个空串会开出一个名字也是空的分组——
   * 那比明确的「未关联工作区」更难解释。
   */
  it('认不出工作区时不写这个键', () => {
    const row = publishedLibraryRowOf(publishFrame('a2'), 's1', undefined);

    expect(Object.hasOwn(row ?? {}, 'workspaceId')).toBe(false);
  });
});
