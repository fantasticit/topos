/**
 * 运行级扩展装配：**成员唤醒穿得过整条链**。
 *
 * 这条用例原来守的是"协作接收者与成员唤醒两条认领源共存时不互相吞"。运行干预撤销
 * 之后第二条源没了，但它守的另一半仍然是产线路径上唯一的验证点：`runAgentExtensionsFor`
 * 交出来的那几条装在一起时，`claim` 装饰链要真的把成员那条唤醒交出来——装饰是从里往外
 * 套的，顺序错或某一条把 `base()` 吞掉，现象都是"团长说完话就收场了，成员的结论没人看"。
 */
import { installAgentExtensions } from '@topos/core';
import { createMemberRegistry, TEAM_CONFIG_KEY } from '@topos/plugin-team';
import { describe, expect, it } from 'vitest';

import type { ToposHost } from '@/host.js';
import { runAgentExtensionsFor } from '@/run-agent-extensions.js';

describe('运行级扩展装配', () => {
  it('成员唤醒穿过整条扩展链交到认领口', async () => {
    const host = {} as ToposHost;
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
    // **装全部三条**，不再切片：切片是当年为了避开协作那一条留下的，而现在
    // 产线装的就是这三条，用例照产线装才测得到真实的装饰顺序。
    const installed = installAgentExtensions(context, runAgentExtensionsFor(host));

    await installed.prepare();
    const claimed = await installed.claim(async () => [])();

    expect(claimed.map((event) => event.type)).toEqual(['member.wakeup']);
    await installed.settle();
  });
});
