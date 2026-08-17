import { describe, expect, it } from 'vitest';

import { createRequestHub } from '@/request-hub.js';

const pathOutside = {
  type: 'permission' as const,
  violation: {
    kind: 'path.outside' as const,
    path: '/x',
    workspaceRoot: '/w',
    access: 'write' as const,
  },
};

describe('RequestHub', () => {
  it('跨会话应答失败且槽还在', async () => {
    const hub = createRequestHub();
    const pending = hub.parkPermission('a', 'ap1', pathOutside);
    expect(hub.answer('b', 'ap1', { type: 'permission', decision: 'allowed-once' })).toBe(false);
    expect(hub.list('a').map((item) => item.id)).toEqual(['ap1']);
    expect(hub.list('b').map((item) => item.id)).toEqual([]);
    expect(hub.answer('a', 'ap1', { type: 'permission', decision: 'rejected' })).toBe(true);
    await expect(pending).resolves.toMatchObject({
      type: 'permission',
      decision: 'rejected',
      approvalId: 'ap1',
    });
  });

  it('提问槽拒绝用 permission 回执', async () => {
    const hub = createRequestHub();
    const pending = hub.parkInput('s', 'q1', { type: 'input', prompt: '哪一个？' });
    expect(hub.answer('s', 'q1', { type: 'permission', decision: 'allowed-once' })).toBe(false);
    expect(
      hub.answer('s', 'q1', { type: 'input', outcome: 'answered', value: '东', choiceId: 'east' }),
    ).toBe(true);
    await expect(pending).resolves.toEqual({ outcome: 'answered', value: '东', choiceId: 'east' });
  });

  it('$unknown 槽只接受 input 回执', async () => {
    const hub = createRequestHub();
    const pending = hub.parkInput('s', 'u1', {
      type: '$unknown',
      unknownType: 'future.ask',
      payload: {},
    } as never);
    expect(hub.answer('s', 'u1', { type: 'permission', decision: 'allowed-once' })).toBe(false);
    expect(hub.answer('s', 'u1', { type: 'input', outcome: 'unavailable' })).toBe(true);
    await expect(pending).resolves.toEqual({ outcome: 'unavailable' });
  });

  it('get 按 id 取回待决槽', () => {
    const hub = createRequestHub();
    void hub.parkPermission('a', 'ap1', pathOutside);
    expect(hub.get('ap1')).toEqual({ id: 'ap1', sessionId: 'a', request: pathOutside });
    expect(hub.get('missing')).toBeUndefined();
  });

  it('会话收场时清掉还没人接的槽，免得作答卡关不掉', async () => {
    const hub = createRequestHub();
    const parked = hub.parkInput('s', 'q1', { type: 'input', prompt: '?' });
    hub.dropSession('s');
    expect(hub.list('s')).toEqual([]);
    await expect(parked).resolves.toEqual({ outcome: 'cancelled' });
  });
});
