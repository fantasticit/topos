import { describe, expect, it } from 'vitest';

import { skillSurfaceItemsOf, skillWorkspaceListingOf } from '@/browser.js';

describe('skill surface browser model', () => {
  it('只接收完整的技能条目并保留界面所需元数据', () => {
    expect(
      skillSurfaceItemsOf([
        null,
        { name: '' },
        {
          name: 'research',
          displayName: '研究',
          description: '检索资料',
          origin: 'workspace',
          removable: true,
          avatar: {
            workspaceId: 'ws-1',
            name: 'research',
            path: '_icon.png',
            revision: 'r1',
          },
        },
      ]),
    ).toEqual([
      {
        name: 'research',
        displayName: '研究',
        description: '检索资料',
        origin: 'workspace',
        removable: true,
        avatar: {
          workspaceId: 'ws-1',
          name: 'research',
          path: '_icon.png',
          revision: 'r1',
        },
      },
    ]);
  });

  it('拒绝当前工作区不在列表内的宿主回复', () => {
    expect(
      skillWorkspaceListingOf({
        currentWorkspaceId: 'missing',
        workspaces: [{ id: 'ws-1', name: '研发' }],
      }),
    ).toBeNull();
    expect(
      skillWorkspaceListingOf({
        currentWorkspaceId: 'ws-1',
        workspaces: [{ id: 'ws-1', name: '研发' }],
      }),
    ).toEqual({
      currentWorkspaceId: 'ws-1',
      workspaces: [{ id: 'ws-1', name: '研发' }],
    });
  });
});
