/**
 * 实时帧进本会话文件表、裸标识翻 owner（U15，硬切 C3c）。
 */
import { describe, expect, it } from 'vitest';

import { fileOwnerIndexOf, liveFilesOf, withLiveFiles } from '@/features/file-sources/index.js';
import { FILE_OWNER, publishedFileFrame } from '@/../test/fixtures/file-frames';
import { asFileEntry } from '@/../test/fixtures/file-entries';

function frameOf(event: unknown) {
  return { v: 2, runId: 'r1', seq: 1, ts: 1, kind: 'event', event } as never;
}

describe('实时帧里的文件块', () => {
  it('owner 取自事件类型，载荷自报的不算；非命名空间帧不进表', () => {
    const event = publishedFileFrame({ id: 'f1', name: 'a.md', bytes: 3 });
    const forged = {
      ...event,
      payload: { ...event.payload, owner: '@other/plugin' },
    };

    expect(liveFilesOf(frameOf(forged), 's1', 'w', 5)).toEqual([
      {
        owner: FILE_OWNER,
        id: 'f1',
        name: 'a.md',
        bytes: 3,
        sessionId: 's1',
        runId: 'r1',
        workspaceId: 'w',
        updatedAt: 5,
      },
    ]);
    expect(liveFilesOf(frameOf({ ...event, unknownType: 'tool.started' }), 's1', 'w', 5)).toEqual(
      [],
    );
  });

  it('已有的条目不被实时帧覆盖，不同 owner 的同一标识各占一条', () => {
    const listed = asFileEntry({ id: 'f1', name: '来源那一份.md' });
    const merged = withLiveFiles(
      [listed],
      [
        { ...listed, name: '实时那一份.md' },
        { ...listed, owner: '@other/plugin' },
      ],
    );

    expect(merged.map((one) => `${one.owner}:${one.name}`)).toEqual([
      `${FILE_OWNER}:来源那一份.md`,
      '@other/plugin:来源那一份.md',
    ]);
  });
});

describe('裸标识翻 owner', () => {
  it('只认本会话见过的 owner；两个 owner 撞号即答不出', () => {
    const index = fileOwnerIndexOf([
      { owner: '@a/files', id: 'only-a' },
      { owner: '@a/files', id: 'shared' },
      { owner: '@b/files', id: 'shared' },
      { owner: '@a/files', id: 'only-a' },
    ]);

    expect(index.get('only-a')).toBe('@a/files');
    expect(index.get('shared')).toBeNull();
    expect(index.get('never-seen')).toBeUndefined();
  });
});
