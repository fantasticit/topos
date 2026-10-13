import { describe, expect, it, vi } from 'vitest';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import { loadTeamSurfaceContext } from '@/surface/standalone-context.js';

function clientWithCatalog(items: readonly unknown[]): PluginSurfaceClient {
  return {
    call: vi.fn(async (method: string) => {
      if (method === 'workspace.list') {
        return {
          currentWorkspaceId: 'topos',
          workspaces: [{ id: 'topos', name: 'Topos' }],
        };
      }
      return { items };
    }),
    callControl: vi.fn(),
    subscribe: vi.fn(),
    report: vi.fn(),
    onInstances: vi.fn(),
    close: vi.fn(),
  };
}

describe('Team 插件界面上下文', () => {
  it('完整保留宿主召唤目录的头像、身份与快捷任务信息', async () => {
    const context = await loadTeamSurfaceContext(
      clientWithCatalog([
        {
          kind: 'expert',
          provider: 'expert-package',
          id: 'architect',
          lead: 'architect',
          members: ['architect'],
          displayName: '架构师',
          profession: '系统架构',
          displayDescription: '将复杂系统约束整理为可执行方案。',
          avatar: 'avatars/architect.webp',
          tags: ['架构', '评审'],
          quickPrompts: ['评审这个系统方案'],
          people: {
            architect: {
              displayName: '架构师',
              profession: '系统架构',
              avatar: 'avatars/architect.webp',
            },
          },
        },
      ]),
    );

    expect(context.summons.experts).toEqual([
      expect.objectContaining({
        id: 'architect',
        avatar: 'avatars/architect.webp',
        displayName: '架构师',
        profession: '系统架构',
        tags: ['架构', '评审'],
        quickPrompts: ['评审这个系统方案'],
        people: {
          architect: expect.objectContaining({
            displayName: '架构师',
            profession: '系统架构',
            avatar: 'avatars/architect.webp',
          }),
        },
      }),
    ]);
  });
});
