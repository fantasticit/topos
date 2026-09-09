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
      const expert = await (await host.workspaceOf('w1')).experts.load('qa-agent');
      expect(expert).toContain('运行测试并报告失败');
      expect(JSON.parse(expert ?? '{}')).toMatchObject({ mode: 'read-only' });
    });
  });

  it('把 Agent 的工作区写入工具保存为可写专家模式', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'agent.save',
        params: {
          workspaceId: 'w1',
          profile: {
            id: 'local-claude-code',
            displayName: 'Claude Code',
            description: '通过本机 Claude Code 开发',
            instructions: '实现后运行测试并报告结果。',
            expert: 'local-claude-code',
            tools: ['Read', 'Write', 'Edit', 'apply_patch', 'Bash'],
            runtime: {
              kind: 'local-cli',
              provider: 'claude-code',
              command: 'claude',
            },
          },
        },
      });

      const expert = await (await host.workspaceOf('w1')).experts.load('local-claude-code');
      expect(JSON.parse(expert ?? '{}')).toMatchObject({
        mode: 'workspace-write',
        tools: ['Read', 'Write', 'Edit', 'Bash'],
      });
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
