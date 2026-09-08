import { describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';

import { openWorkspace, withHost } from './support.js';

function resultOf(reply: unknown): unknown {
  return (reply as { result?: unknown }).result;
}

describe('Agent 管理控制面', () => {
  it('保存档案时同时建立可被团队引用的专家配置', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const reply = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'agent.save',
        params: {
          workspaceId: 'w1',
          profile: {
            id: 'qa-agent',
            displayName: '质量验证',
            description: '运行测试并报告失败',
            instructions: '先复现，再报告根因。',
            expert: 'qa-agent',
            tools: ['Read', 'Bash'],
            runtime: { kind: 'topos' },
          },
        },
      });
      const listed = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 2,
        method: 'agent.list',
        params: { workspaceId: 'w1' },
      });

      expect('error' in reply).toBe(false);
      expect(resultOf(listed)).toMatchObject({ profiles: [{ id: 'qa-agent' }] });
      expect(await (await host.workspaceOf('w1')).experts.load('qa-agent')).toContain(
        '运行测试并报告失败',
      );
    });
  });

  it('保存小队后进入现有团队清单', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const saved = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'team.save',
        params: {
          workspaceId: 'w1',
          config: {
            name: 'delivery-squad',
            displayName: '交付小队',
            description: '开发与评审',
            charter: '完成实现、测试和复核。',
            leader: 'architect',
            members: [{ name: '开发', expert: 'developer', writable: true }],
          },
        },
      });
      const listed = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 2,
        method: 'team.list',
        params: { workspaceId: 'w1' },
      });

      expect('error' in saved).toBe(false);
      expect(resultOf(listed)).toMatchObject({ names: ['delivery-squad'] });
    });
  });
});
