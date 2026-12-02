import type { PluginRegistrar } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import { MEMBER_WAKEUP_EVENT, memberWakeupReplayEntry } from '@/events.js';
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
      'background-service:team.definition-references',
      'consumed-slot:@topos/plugin-work.executors',
      'control:team.activity.read',
      'control:team.agents.list',
      'control:team.agents.probe',
      'control:team.agents.remove',
      'control:team.agents.save',
      'control:team.blackboard.read',
      'control:team.cards.board',
      'control:team.cards.collapse.read',
      'control:team.cards.collapse.write',
      'control:team.definitions.snapshot',
      'control:team.mentions.list',
      'control:team.read',
      'control:team.references.add',
      'control:team.references.read',
      'control:team.references.remove',
      'control:team.references.targets',
      'control:team.remove',
      'control:team.save',
      'diagnostic:team.definition-references',
      `event:${MEMBER_WAKEUP_EVENT}`,
      'expert-package-projection:package-members',
      'interceptor:team-agent-extension',
      'lifecycle:team-session',
      'prompt:teamAdmin',
      'prompt:teamLeader',
      'prompt:teamMember',
      'prompt:teamSubagent',
      'provided-slot:@topos/plugin-team.member-runtimes',
      'run:team-runtime',
      'summon-provider:workspace-roster',
      'surface:agent-collaboration',
      'surface:member-cards',
      'surface:team-activity',
      'tool:blackboard_read',
      'tool:blackboard_write',
      'tool:expert_create',
      'tool:team_create',
      'tool:team_start',
    ]);
    expect(contributions.get(`event:${MEMBER_WAKEUP_EVENT}`)).toEqual({
      replayEntry: memberWakeupReplayEntry,
    });
  });
});
