/**
 * 本插件经通用 `@` 候选提供者贡献的候选（design §23.21）：只列**本会话召唤的那一组**里可被点名的
 * 执行成员，主理人不在候选里；召唤来源不是本插件能解释的那两种时一个都不列。
 */
import { describe, expect, it } from 'vitest';

import { loadExpertRoster, parseExpertPackage, type LoadedExpertPackage } from '@topos/core';
import type { PluginControlContext } from '@topos/plugin-node-api';

import { handleTeamControl } from '@/node/team-control.js';
import { teamViewControl } from '@/node/team-views.js';

import { makeAgentFixture } from './support/agent-fixture.js';

const TEAM_PROVIDER = '@topos/plugin-team';

function agentFile(name: string, body: string): string {
  return ['---', `name: ${name}`, `description: ${name} 的一句话`, '---', '', body, ''].join('\n');
}

function packageGroup(id: string): LoadedExpertPackage {
  const manifest = parseExpertPackage(
    `/pkgs/${id}/expert.json`,
    JSON.stringify({
      name: id,
      description: `${id} 的一句话`,
      expertType: 'team',
      agentName: 'lead',
      teamInfo: { leadAgent: 'lead', memberAgents: ['helper'] },
      members: [{ id: 'helper', name: '帮手', avatar: 'avatars/helper.png' }],
    }),
  );
  const files: Readonly<Record<string, string>> = {
    'agents/lead.md': agentFile('lead', '你来统筹。'),
    'agents/helper.md': agentFile('helper', '你帮忙。'),
  };
  const roster = loadExpertRoster(manifest, (relative) => files[relative] ?? null);
  return { pluginId: id, manifest, roster } as unknown as LoadedExpertPackage;
}

async function withWorkspace(
  run: (context: PluginControlContext) => Promise<void>,
  packages: readonly LoadedExpertPackage[] = [],
) {
  const fixture = await makeAgentFixture({ attempts: [] });
  const legacyHost = {
    process: fixture.runtime,
    env: {},
    selectedWorkspaceId: 'w1',
    workspaceOf: async () => fixture.workspace,
  };
  try {
    await handleTeamControl(legacyHost, 'team.save', {
      config: {
        name: 'quality-team',
        displayName: '质量小队',
        description: '验证 @ 候选',
        charter: '先验证，再交付。',
        leader: 'lead-agent',
        members: [
          { name: 'reviewer', expert: 'review-agent' },
          { name: 'writer', expert: 'write-agent' },
        ],
      },
    });
    await run({
      home: '/tmp',
      workspaceId: 'w1',
      workspace: {
        rootOf: async () => fixture.workspace.scope.root,
        contextOf: async () => fixture.workspace,
        deleteFile: async () => undefined,
      } as never,
      expertPackages: { list: async () => packages },
    });
  } finally {
    await fixture.cleanup();
  }
}

function list(context: PluginControlContext, params: Record<string, unknown>) {
  return teamViewControl.handle(context, 'team.mentions.list', params) as Promise<{
    items: readonly Record<string, unknown>[];
  }>;
}

describe('`@` 候选：当前召唤那一组的执行成员', () => {
  it('工作区小队：主理人不列，标识取专家、说明带运行方式', async () => {
    await withWorkspace(async (context) => {
      const reply = await list(context, {
        workspaceId: 'w1',
        summon: { provider: TEAM_PROVIDER, id: 'quality-team' },
      });

      expect(reply.items.map((item) => [item.id, item.detail])).toEqual([
        ['review-agent', '@review-agent · 小搭内置'],
        ['write-agent', '@write-agent · 小搭内置'],
      ]);
      expect(reply.items.some((item) => item.id === 'lead-agent')).toBe(false);
    });
  });

  it('带名单的专家包：头像相对那个包，主理人不列', async () => {
    await withWorkspace(
      async (context) => {
        const reply = await list(context, {
          workspaceId: 'w1',
          summon: { provider: 'expert-package', id: 'pkg-group' },
        });

        expect(reply.items).toEqual([
          {
            id: 'helper',
            label: '帮手',
            detail: '@helper · 小搭内置',
            avatar: { id: 'pkg-group', path: 'avatars/helper.png' },
          },
        ]);
      },
      [packageGroup('pkg-group')],
    );
  });

  it('召唤来源不是本插件能解释的：哪怕标识与本插件的小队同名，一个都不列', async () => {
    await withWorkspace(async (context) => {
      for (const summon of [
        { provider: '@fixture/other-roster', id: 'quality-team' },
        { provider: 'expert-package', id: 'quality-team' },
      ]) {
        await expect(list(context, { workspaceId: 'w1', summon })).resolves.toEqual({ items: [] });
      }
      await expect(list(context, { workspaceId: 'w1' })).resolves.toEqual({ items: [] });
    });
  });

  it('上限截断', async () => {
    await withWorkspace(async (context) => {
      const reply = await list(context, {
        workspaceId: 'w1',
        summon: { provider: TEAM_PROVIDER, id: 'quality-team' },
        limit: 1,
      });
      expect(reply.items).toHaveLength(1);
    });
  });
});
