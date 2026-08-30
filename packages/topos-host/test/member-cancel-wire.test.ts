/**
 * **用户按停要连带掐成员；会话没了同理。**
 *
 * 成员的中止信号从"团长这一次运行"挪到"这条会话的名册"之后，多了一个必须补上的口子：
 * 从前 `run.dispose()` 顺手就把成员全掐了（那正是要修的 bug），现在没有任何东西
 * 顺手掐它们了。不补的话，「用户手动停止」的语义变成"停了但还在烧钱、还在改文件"。
 *
 * 判据落在**中止信号真的被掐了、且说得出是谁掐的**上，不落在"我调了某个方法"：
 * 后者在名册与执行体各拿一份实例时照样绿——而各拿一份正是这条线最容易接错的地方。
 */
import { USER_STOP_REASON } from '@/session-table.js';

import { describe, expect, it } from 'vitest';

import { createMemberRegistryPool } from '@topos/plugin-team';

import { TEAM_MEMBERS_SERVICE, type SessionMemberService } from '@topos/plugin-team/node';
import { hostControlFacts } from '@/plugin-adapter.js';
import { openWorkspace, withHost } from './support.js';

/*
 * **池子本身搬去了 `@topos/plugin-team`**（`createMemberRegistryPool`）。
 *
 * 宿主留下的只有那一份实例与两条接线（按停、归档）。前两条用例因此测的是那个包的
 * 东西——留在这里是因为**判据是宿主的**：宿主拿的必须是同一个池子（各拿一份的话，
 * 团长等的是一本空名册，而成员登记在另一本上，两边都不报错）。
 */
describe('会话级名册的收场路径', () => {
  it('同一条会话拿到的是同一份名册——各拿一份的话，团长等的是一本空名册', () => {
    const pool = createMemberRegistryPool();

    expect(pool.of('s1')).toBe(pool.of('s1'));
    expect(pool.of('s1')).not.toBe(pool.of('s2'));
  });

  it('掐一条会话不牵连另一条', () => {
    const pool = createMemberRegistryPool();
    const mine = pool.of('s1').begin({ workId: 'w1', member: '撰稿' });
    const other = pool.of('s2').begin({ workId: 'w2', member: '审阅' });

    expect(pool.cancel('s1', USER_STOP_REASON)).toEqual(['w1']);
    expect(mine.signal.reason).toBe(USER_STOP_REASON);
    expect(other.signal.aborted).toBe(false);
  });

  it('会话被丢掉时先掐干净，再换一份新的名册', () => {
    const pool = createMemberRegistryPool();
    const ticket = pool.of('s1').begin({ workId: 'w1', member: '撰稿' });
    const before = pool.of('s1');

    pool.drop('s1', '这条会话被归档了');

    expect(ticket.signal.reason).toBe('这条会话被归档了');
    // 丢掉之后再问要拿到一份**新的**：留着旧的等于让归档过的会话继续记账。
    expect(pool.of('s1')).not.toBe(before);
  });

  it('从没派过人的会话，掐它是一次无害的空操作', () => {
    const pool = createMemberRegistryPool();

    expect(pool.cancel('never', USER_STOP_REASON)).toEqual([]);
  });
});

describe('宿主的两条收场路径真的接到了名册上', () => {
  it('用户按停：这条会话在飞的成员被掐，且原因就是「用户手动停止」', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await host.createSession('s1', 'w1');
      const service = await (
        await hostControlFacts(host).openSession('w1', 's1')
      ).services.resolve<SessionMemberService>(TEAM_MEMBERS_SERVICE);
      const ticket = service.pool.of('s1').begin({ workId: 'w1', member: '撰稿' });

      host.interruptSession('s1');

      expect(ticket.signal.aborted).toBe(true);
      /*
       * 原因必须是**那一句**：能掐一个成员的至少有三样（用户按停、会话归档、
       * 墙钟上限），三者在信号上完全同形。界面据这一句保持静默，其余两种要说出口。
       */
      expect(ticket.signal.reason).toBe(USER_STOP_REASON);
    });
  });

  it('会话归档：挂在这条会话下面的人一起收场', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await host.createSession('s1', 'w1');
      const service = await (
        await hostControlFacts(host).openSession('w1', 's1')
      ).services.resolve<SessionMemberService>(TEAM_MEMBERS_SERVICE);
      const ticket = service.pool.of('s1').begin({ workId: 'w1', member: '撰稿' });

      await host.archiveSession('s1');

      expect(ticket.signal.aborted).toBe(true);
      expect(ticket.signal.reason).not.toBe(USER_STOP_REASON);
    });
  });
});
