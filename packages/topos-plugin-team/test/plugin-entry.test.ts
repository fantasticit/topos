import type { PluginRegistrar } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import { memberWakeupReplayEntry, projectMemberWakeup } from '@/events.js';
import plugin from '@/plugin.js';

describe('团队插件入口', () => {
  it('注册团队运行贡献，界面描述由 manifest 静态提供', async () => {
    const registered: string[] = [];
    const contributions = new Map<string, unknown>();
    const registrar = {
      register: vi.fn((kind: string, id: string, contribution: unknown) => {
        registered.push(`${kind}:${id}`);
        contributions.set(`${kind}:${id}`, contribution);
        return { revoke: vi.fn() };
      }),
    } as unknown as PluginRegistrar;

    await plugin.activate(registrar);

    expect(registered.sort()).toEqual([
      'consumed-slot:@topos/plugin-work.executors',
      'control:agent.list',
      'control:agent.remote.probe',
      'control:agent.remove',
      'control:agent.save',
      'control:team.blackboard.read',
      'control:team.read',
      'control:team.remove',
      'control:team.save',
      'event:member.wakeup',
      'interceptor:team-agent-extension',
      'lifecycle:team-session',
      'prompt:teamAdmin',
      'prompt:teamLeader',
      'prompt:teamMember',
      'run:team-runtime',
      'surface:agent-collaboration',
      'tool:blackboard_read',
      'tool:blackboard_write',
      'tool:expert_create',
      'tool:team_create',
      'tool:team_start',
    ]);
    expect(contributions.get('event:member.wakeup')).toEqual({
      project: projectMemberWakeup,
      replayEntry: memberWakeupReplayEntry,
    });
  });
});
