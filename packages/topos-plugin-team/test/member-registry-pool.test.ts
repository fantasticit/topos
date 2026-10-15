import { describe, expect, it } from 'vitest';

import { createMemberRegistryPool } from '@/runtime.js';

describe('会话级成员名册池', () => {
  it('取消只作用于目标会话并保留原因，未建名册时是空操作', () => {
    const pool = createMemberRegistryPool();
    const reason = '用户停止当前任务';
    const target = pool.of('target').begin({ workId: 'target-work', member: '撰稿' });
    const other = pool.of('other').begin({ workId: 'other-work', member: '审阅' });

    expect(pool.cancel('target', reason)).toEqual(['target-work']);
    expect(target.signal.reason).toBe(reason);
    expect(other.signal.aborted).toBe(false);
    expect(pool.cancel('missing', reason)).toEqual([]);
  });

  it('丢弃会话时先取消在飞成员，随后为同一会话分配新名册', () => {
    const pool = createMemberRegistryPool();
    const reason = '会话已经归档';
    const before = pool.of('session');
    const ticket = before.begin({ workId: 'work', member: '撰稿' });

    pool.drop('session', reason);

    expect(ticket.signal.reason).toBe(reason);
    expect(pool.of('session')).not.toBe(before);
    expect(pool.of('session').inFlight()).toEqual([]);
  });
});
