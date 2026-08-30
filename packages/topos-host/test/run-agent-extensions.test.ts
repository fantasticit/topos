import { installAgentExtensions } from '@topos/core';
import { createMemberRegistry, TEAM_CONFIG_KEY } from '@topos/plugin-team';
import { describe, expect, it } from 'vitest';

import { collaborationBrokerFor } from '@/collaboration-broker.js';
import type { ToposHost } from '@/host.js';
import { runAgentExtensionsFor } from '@/run-agent-extensions.js';

describe('运行级扩展装配', () => {
  it('成员唤醒交出输入时协作接收者仍然可投递', async () => {
    const host = {} as ToposHost;
    const broker = collaborationBrokerFor(host);
    const members = createMemberRegistry();
    const ticket = members.begin({ workId: 'work-1', member: '研究员' });
    ticket.settle({ status: 'completed' });
    const context = {
      run: {
        session: {
          sessionId: 'leader-1',
          log: { records: async () => [] },
        },
      },
      config: {
        extensions: {
          [TEAM_CONFIG_KEY]: {
            actor: { team: '研究团队', role: 'leader' },
            config: {
              name: '研究团队',
              description: '完成研究',
              leader: '主理人',
              charter: '按要求交付',
              members: [{ name: '研究员', expert: '研究专家' }],
            },
            members: { of: () => members, cancel: () => [], drop: () => undefined },
          },
        },
      },
      suite: {},
    } as never;
    const relevant = runAgentExtensionsFor(host).slice(-2);
    const installed = installAgentExtensions(context, relevant);

    await installed.prepare();
    const claimed = await installed.claim(async () => [])();

    expect(claimed.map((event) => event.type)).toEqual(['member.wakeup']);
    expect(broker.available('leader-1')).toBe(true);
    await installed.settle();
  });
});
