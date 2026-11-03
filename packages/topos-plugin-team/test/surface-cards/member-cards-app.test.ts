import { describe, expect, it } from 'vitest';

import { membersOf } from '@/surface-cards/MemberCardsApp.js';

describe('实例卡身份', () => {
  it('上报用推送键，不用载荷内部标识', () => {
    const payload = {
      id: 'payload-id',
      member: '甲',
      expert: '专家甲',
      workItemId: 'work-1',
      task: '处理事项',
      status: 'running',
    };
    expect(membersOf([{ key: 'outer-key', payload }])).toEqual([
      { ...payload, revealKey: 'outer-key' },
    ]);
  });
});
