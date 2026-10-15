import { describe, expect, it } from 'vitest';

import { artifactDetail, userArtifactLine } from '@/cli-format.js';
import type { ArtifactEntry } from '@/library/records.js';

function entry(via: 'publish' | 'output-dir' | 'recovered' = 'publish'): ArtifactEntry {
  return {
    status: 'available',
    superseded: false,
    pinned: false,
    artifact: {
      id: 'a1',
      workspaceId: 'w1',
      name: '同名.md',
      kind: 'document',
      mediaType: 'text/markdown',
      bytes: 3,
      digest: 'sha256:x',
      locator: 'artifact:a1',
      labels: [],
      createdAt: 1,
      origin: { sessionId: 's1', runId: 'r1', via },
    },
  };
}

describe('产物命令格式', () => {
  it('跨工作区结果保留来源，即使文件同名也可区分', () => {
    expect([
      userArtifactLine({ ...entry(), workspaceId: 'w1' }),
      userArtifactLine({ ...entry(), workspaceId: 'w2' }),
    ]).toEqual([expect.stringContaining('[w1]'), expect.stringContaining('[w2]')]);
  });

  it.each([
    ['publish', '显式发布（artifact_publish）'],
    ['output-dir', '约定输出目录收录'],
    ['recovered', '索引重建时从对象库抢救所得（名称与溯源已不可考）'],
  ] as const)('详情把 %s 映射为用户可理解的产生方式', (via, expected) => {
    expect(artifactDetail({ entry: entry(via), excerpt: undefined, cleaned: undefined })).toContain(
      `  产生方式  ${expected}`,
    );
  });
});
