import { describe, expect, it } from 'vitest';

import { transcriptFilesOf } from '@/features/conversation/model/session-files.js';
import type { FileEntry } from '@/features/file-sources/model/index.js';

describe('transcriptFilesOf', () => {
  it('同轮回放按发布时间排列，不继承文件列表的倒序', () => {
    const files = [7, 6, 5, 4, 3, 2, 1].map((index) => ({
      owner: 'source',
      id: `image-${index}`,
      name: `图片-${index}.png`,
      sessionId: 'session',
      runId: 'run',
      updatedAt: index,
    })) satisfies FileEntry[];

    expect(transcriptFilesOf(files, 'session').map((file) => file.id)).toEqual(
      [1, 2, 3, 4, 5, 6, 7].map((index) => `image-${index}`),
    );
  });

  it('同一毫秒发布的文件仍按发布先后回放', () => {
    const files = [7, 6, 5, 4, 3, 2, 1].map((index) => ({
      owner: 'source',
      id: `image-${index}`,
      name: `图片-${index}.png`,
      sessionId: 'session',
      runId: 'run',
      updatedAt: 1000,
    })) satisfies FileEntry[];

    expect(transcriptFilesOf(files, 'session').map((file) => file.id)).toEqual(
      [1, 2, 3, 4, 5, 6, 7].map((index) => `image-${index}`),
    );
  });

  it('实时文件接在历史列表尾部时仍按发布时间回放', () => {
    const files = [3, 2, 4].map((index) => ({
      owner: 'source',
      id: `image-${index}`,
      name: `图片-${index}.png`,
      sessionId: 'session',
      runId: 'run',
      updatedAt: index,
    })) satisfies FileEntry[];

    expect(transcriptFilesOf(files, 'session').map((file) => file.id)).toEqual([
      'image-2',
      'image-3',
      'image-4',
    ]);
  });
});
