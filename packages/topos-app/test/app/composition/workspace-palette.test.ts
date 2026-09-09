import { describe, expect, it } from 'vitest';

import { stampWorkspace } from '@/app/composition/WorkspacePalette.js';
import type { LibraryRow } from '@/platform/host/contracts/artifact-listings.js';

const row: LibraryRow = {
  id: 'a1',
  name: '绩效校准说明.md',
  kind: 'document',
  status: 'available',
  bytes: 128,
  createdAt: 1,
  mediaType: 'text/markdown',
  sessionId: 's1',
};

describe('给单空间那一档的产物盖出处', () => {
  it('宿主不写 workspaceId，界面自己盖上——不盖的话整批会被范围过滤滤掉', () => {
    expect(stampWorkspace([row], 'w-1').map((one) => one.workspaceId)).toEqual(['w-1']);
  });

  it('原来那份不动', () => {
    stampWorkspace([row], 'w-1');
    expect(row.workspaceId).toBeUndefined();
  });
});
