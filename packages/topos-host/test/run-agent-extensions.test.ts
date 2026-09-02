/**
 * 运行级扩展装配：**团队那一条没被撤销顺手带走**。
 *
 * 这条用例原来守的是"协作接收者与成员唤醒两条认领源共存时不互相吞"。运行干预撤销之后
 * 第二条源没了，**这条用例也就不再守得住任何关于装饰顺序的东西**：链上只剩一个 `claim`
 * 实现者（`workAgentExtension` 只给 `prepare`，`subagentAgentExtension` 只给
 * `tools` / `interceptors` / `settle`），没有第二条可以把 `base()` 吞掉。
 *
 * 它今天真正还守着的是一件事，而那件事有价值：`runAgentExtensionsFor` 交出来的表里
 * **还有团队那一条**。删一批东西时顺手带走一条产线扩展是最安静的事故——现象是"团长说完
 * 话运行就收场了，成员的结论没人看"，而没有任何一处会报错。这是一条 Wire 检查。
 *
 * `member.wakeup` 的行为本身由 `@topos/plugin-team` 自己的用例守，不在这里重测。
 */
import { installAgentExtensions } from '@topos/core';
import { createMemberRegistry, TEAM_CONFIG_KEY } from '@topos/plugin-team';
import { describe, expect, it } from 'vitest';

import { runAgentExtensionsFor } from '@/run-agent-extensions.js';

describe('运行级扩展装配', () => {
  it('团队那一条还在表上：成员唤醒交得到认领口', async () => {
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
    const installed = installAgentExtensions(context, runAgentExtensionsFor());

    await installed.prepare();
    const claimed = await installed.claim(async () => [])();

    expect(claimed.map((event) => event.type)).toEqual(['member.wakeup']);
    await installed.settle();
  });
});
