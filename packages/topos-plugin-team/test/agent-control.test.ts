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
      const saved = await handleAgentControl(host, 'agent.save', {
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
      expect(await handleAgentControl(host, 'agent.list', {})).toMatchObject({
        profiles: [{ id: 'quality-agent' }],
      });
      expect(await fixture.workspace.experts.load('quality-agent')).toContain('验证插件控制面');

      await expect(
        handleAgentControl(host, 'agent.remove', { id: 'quality-agent' }),
      ).resolves.toEqual({ id: 'quality-agent', removed: true });
      expect(await handleAgentControl(host, 'agent.list', {})).toEqual({ profiles: [] });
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
});
