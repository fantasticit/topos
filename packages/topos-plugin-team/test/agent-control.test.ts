import { describe, expect, it } from 'vitest';

import { handleAgentControl } from '@/node/agent-control.js';
import { handleTeamControl } from '@/node/team-control.js';

import { makeAgentFixture } from './support/agent-fixture.js';

describe('团队插件的 Agent 控制面', () => {
  it('经插件自己的 handler 保存、列举并删除档案与专家资产', async () => {
    const fixture = await makeAgentFixture({ attempts: [] });
    const host = {
      process: fixture.runtime,
      env: {},
      selectedWorkspaceId: 'w1',
      workspaceOf: async () => fixture.workspace,
    };
    try {
      const saved = await handleAgentControl(host, 'team.agents.save', {
        profile: {
          id: 'quality-agent',
          displayName: '质量验证',
          description: '验证插件控制面',
          instructions: '逐项核对。',
          expert: 'quality-agent',
          tools: ['Read'],
          runtime: { kind: 'topos' },
        },
      });
      expect(saved).toMatchObject({ profile: { id: 'quality-agent' } });
      expect(await handleAgentControl(host, 'team.agents.list', {})).toMatchObject({
        profiles: [{ id: 'quality-agent' }],
      });
      expect(await fixture.workspace.experts.load('quality-agent')).toContain('验证插件控制面');

      await expect(
        handleAgentControl(host, 'team.agents.remove', { id: 'quality-agent' }),
      ).resolves.toEqual({ id: 'quality-agent', removed: true });
      expect(await handleAgentControl(host, 'team.agents.list', {})).toEqual({ profiles: [] });
      expect(await fixture.workspace.experts.load('quality-agent')).toBeNull();
    } finally {
      await fixture.cleanup();
    }
  });
});

describe('团队插件的小队控制面', () => {
  it('经插件自己的 handler 保存、读取并删除工作区小队', async () => {
    const fixture = await makeAgentFixture({ attempts: [] });
    const host = {
      process: fixture.runtime,
      env: {},
      selectedWorkspaceId: 'w1',
      workspaceOf: async () => fixture.workspace,
    };
    try {
      const config = {
        name: 'quality-team',
        displayName: '质量小队',
        description: '验证团队插件控制面',
        charter: '先验证，再交付。',
        leader: 'quality-agent',
        members: [{ name: 'reviewer', expert: 'quality-agent' }],
      };
      await expect(handleTeamControl(host, 'team.save', { config })).resolves.toEqual({
        name: 'quality-team',
      });
      await expect(
        handleTeamControl(host, 'team.read', { name: 'quality-team' }),
      ).resolves.toMatchObject({ config, display: { displayName: '质量小队' } });
      await expect(handleTeamControl(host, 'team.remove', { id: 'quality-team' })).resolves.toEqual(
        { id: 'quality-team', removed: true },
      );
      await expect(handleTeamControl(host, 'team.read', { name: 'quality-team' })).resolves.toEqual(
        { body: null },
      );
    } finally {
      await fixture.cleanup();
    }
  });

  it('读取小队时由插件自己的专家资产补齐主理人的展示身份', async () => {
    const fixture = await makeAgentFixture({ attempts: [] });
    const host = {
      process: fixture.runtime,
      env: {},
      selectedWorkspaceId: 'w1',
      workspaceOf: async () => fixture.workspace,
    };
    try {
      await fixture.workspace.process.docs.write(
        `${fixture.workspace.scope.paths.experts}/lead.json`,
        `${JSON.stringify({
          name: 'lead',
          description: '负责质量交付。',
          displayName: '顾问甲',
          profession: '质量负责人',
          tools: ['Read'],
        })}\n`,
      );
      await handleTeamControl(host, 'team.save', {
        config: {
          name: 'quality-team',
          description: '验证展示身份',
          charter: '先验证，再交付。',
          leader: 'lead',
          members: [{ name: '复核', expert: 'lead' }],
        },
      });

      await expect(
        handleTeamControl(host, 'team.read', { name: 'quality-team' }),
      ).resolves.toMatchObject({
        display: {
          members: [
            {
              expert: 'lead',
              role: 'leader',
              displayName: '顾问甲',
              profession: '质量负责人',
            },
            {
              expert: 'lead',
              role: 'member',
              displayName: '复核',
              profession: '复核',
            },
          ],
        },
      });
    } finally {
      await fixture.cleanup();
    }
  });
});
