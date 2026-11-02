import { beforeEach, describe, expect, it } from 'vitest';

import { createMemberCollapseControl } from '@/node/member-collapse.js';

const context = { workspaceId: 'w1' } as never;

describe('成员卡收起选择', () => {
  let now = 0;
  let control: ReturnType<typeof createMemberCollapseControl>;

  beforeEach(() => {
    now = 0;
    control = createMemberCollapseControl(() => now);
  });

  it('重挂后从插件控制端恢复，且按工作区、会话和卡隔离', async () => {
    await control.handle(context, 'team.cards.collapse.write', {
      sessionId: 's1',
      cardId: 'c1',
      collapsed: true,
    });
    await expect(
      control.handle(context, 'team.cards.collapse.read', {
        sessionId: 's1',
        cardIds: ['c1', 'c2'],
      }),
    ).resolves.toEqual({ c1: true });
    await expect(
      control.handle(context, 'team.cards.collapse.read', {
        sessionId: 's2',
        cardIds: ['c1'],
      }),
    ).resolves.toEqual({});
    await expect(
      control.handle({ workspaceId: 'w2' } as never, 'team.cards.collapse.read', {
        sessionId: 's1',
        cardIds: ['c1'],
      }),
    ).resolves.toEqual({});
  });

  it('最后一次操作满 24 小时后缺省展开', async () => {
    await control.handle(context, 'team.cards.collapse.write', {
      sessionId: 's1',
      cardId: 'c1',
      collapsed: true,
    });
    now = 24 * 60 * 60 * 1000;
    await expect(
      control.handle(context, 'team.cards.collapse.read', {
        sessionId: 's1',
        cardIds: ['c1'],
      }),
    ).resolves.toEqual({});
  });

  it('超过 1024 条时淘汰最早使用的一条', async () => {
    for (let index = 0; index < 1025; index += 1) {
      now = index;
      await control.handle(context, 'team.cards.collapse.write', {
        sessionId: 's1',
        cardId: `c${index}`,
        collapsed: true,
      });
    }
    await expect(
      control.handle(context, 'team.cards.collapse.read', {
        sessionId: 's1',
        cardIds: ['c0', 'c1', 'c1024'],
      }),
    ).resolves.toEqual({ c1: true, c1024: true });
  });
});
