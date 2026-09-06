import { describe, expect, it } from 'vitest';

import { sessionArtifactsOf, sessionFilesOf } from '@/features/conversation/model/session-files.js';
import { type LibraryRow } from '@/platform/host/contracts/artifact-listings.js';

const row = (id: string, sessionId: string): LibraryRow => ({
  id,
  name: `${id}.bin`,
  kind: 'document',
  status: 'available',
  bytes: 1,
  createdAt: 1,
  mediaType: 'text/plain',
  sessionId,
});

describe('sessionFilesOf', () => {
  it('只留下当前会话的产物', () => {
    expect(sessionFilesOf([row('a1', 's1'), row('a2', 's2')], 's1').map((item) => item.id)).toEqual(
      ['a1'],
    );
  });

  it('没有当前会话时列表空', () => {
    expect(sessionFilesOf([row('a1', 's1')], null)).toEqual([]);
  });

  it('同会话同内容只留一条：带后缀和不带后缀不并排', () => {
    const withExt: LibraryRow = {
      ...row('md', 's1'),
      name: '华为公司整体概览调研报告.md',
      bytes: 9100,
    };
    const stem: LibraryRow = {
      ...row('stem', 's1'),
      name: '华为公司整体概览调研报告',
      bytes: 9100,
    };
    expect(sessionArtifactsOf([withExt, stem], 's1').map((item) => item.id)).toEqual(['stem']);
  });
});
