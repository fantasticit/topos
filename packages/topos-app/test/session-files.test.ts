import { describe, expect, it } from 'vitest';

import type { LibraryRow } from '@/live-state.js';
import { sessionFilesOf } from '@/session-files.js';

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
});
