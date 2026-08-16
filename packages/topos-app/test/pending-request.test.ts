import { describe, expect, it } from 'vitest';

import {
  headRequest,
  pendingRequestsOf,
  withoutRequest,
  type PendingRequest,
} from '@/pending-request.js';

const input: PendingRequest = { id: 'q1', request: { type: 'input', prompt: '?' } };
const permission: PendingRequest = {
  id: 'ap1',
  request: {
    type: 'permission',
    violation: { kind: 'path.outside', path: '/x', workspaceRoot: '/w', access: 'write' },
  },
};

describe('未决请求队列', () => {
  it('队头是第一项，空队列没有队头', () => {
    expect(headRequest([])).toBeUndefined();
    expect(headRequest([input, permission])).toEqual(input);
  });

  it('按 id 出队，不碰其它项，也不改原数组', () => {
    const items = [input, permission];
    expect(withoutRequest(items, 'q1')).toEqual([permission]);
    expect(withoutRequest(items, 'missing')).toEqual(items);
    expect(items).toEqual([input, permission]);
  });

  it('从快照解析 pendingRequests，残缺项丢掉', () => {
    expect(
      pendingRequestsOf([
        { id: 'q1', request: { type: 'input', prompt: 'x' } },
        { id: 'bad' },
        null,
      ]).map((item) => item.id),
    ).toEqual(['q1']);
  });
});
