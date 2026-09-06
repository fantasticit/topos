import { describe, expect, it } from 'vitest';

import {
  answerPayloadOf,
  answeredPartsOf,
  headRequest,
  requestOutcomeOf,
  requestOutcomeStatusOf,
  requestStatusOf,
  withoutRequest,
} from '@/features/conversation/model/requests/pending-request.js';
import {
  pendingRequestsOf,
  type PendingRequest,
} from '@/platform/host/contracts/pending-request.js';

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

describe('应答载荷', () => {
  it('permission 允许一次 / 拒绝 / 取消', () => {
    expect(answerPayloadOf(permission, { kind: 'allow' })).toEqual({
      type: 'permission',
      decision: 'allowed-once',
    });
    expect(answerPayloadOf(permission, { kind: 'reject' })).toEqual({
      type: 'permission',
      decision: 'rejected',
    });
    expect(answerPayloadOf(permission, { kind: 'cancel' })).toEqual({
      type: 'permission',
      decision: 'cancelled',
    });
  });

  it('kernel 没有允许载荷', () => {
    const kernel: PendingRequest = {
      id: 'k',
      request: {
        type: 'permission',
        violation: {
          kind: 'path.outside',
          path: '/x',
          workspaceRoot: '/w',
          access: 'write',
          enforcedBy: 'kernel',
        },
      },
    };
    expect(answerPayloadOf(kernel, { kind: 'allow' })).toBeUndefined();
  });

  it('未知请求只回 unavailable，不是 cancelled', () => {
    const unknown: PendingRequest = {
      id: 'u',
      request: { type: '$unknown', unknownType: 'x', payload: {} },
    };
    expect(answerPayloadOf(unknown, { kind: 'allow' })).toBeUndefined();
    expect(answerPayloadOf(unknown, { kind: 'reject' })).toBeUndefined();
    expect(answerPayloadOf(unknown, { kind: 'cancel' })).toBeUndefined();
    expect(answerPayloadOf(unknown, { kind: 'unavailable' })).toEqual({
      type: 'input',
      outcome: 'unavailable',
    });
  });

  it('提问 choice / text / cancel', () => {
    expect(answerPayloadOf(input, { kind: 'text', value: '东' })).toEqual({
      type: 'input',
      outcome: 'answered',
      value: '东',
    });
    expect(answerPayloadOf(input, { kind: 'choice', choiceId: 'e', value: '东' })).toEqual({
      type: 'input',
      outcome: 'answered',
      choiceId: 'e',
      value: '东',
    });
    expect(answerPayloadOf(input, { kind: 'cancel' })).toEqual({
      type: 'input',
      outcome: 'cancelled',
    });
  });
});

describe('出队状态', () => {
  it('permission 允许记 answered，拒绝与取消原样记下', () => {
    expect(requestOutcomeStatusOf({ type: 'permission', decision: 'allowed-once' })).toBe(
      'answered',
    );
    expect(requestOutcomeStatusOf({ type: 'permission', decision: 'rejected' })).toBe('rejected');
    expect(requestOutcomeStatusOf({ type: 'permission', decision: 'cancelled' })).toBe('cancelled');
  });

  it('input 的 outcome 原样作为出队状态', () => {
    expect(requestOutcomeStatusOf({ type: 'input', outcome: 'answered' })).toBe('answered');
    expect(requestOutcomeStatusOf({ type: 'input', outcome: 'cancelled' })).toBe('cancelled');
    expect(requestOutcomeStatusOf({ type: 'input', outcome: 'unavailable' })).toBe('unavailable');
  });

  it('仍在队列里是 pending', () => {
    expect(requestStatusOf({ id: 'ap1' }, { pendingIds: ['ap1'], outcomes: {} })).toBe('pending');
  });

  it('落点是对象形态时照样读出状态', () => {
    expect(
      requestStatusOf({ id: 'q1' }, { pendingIds: [], outcomes: { q1: { status: 'answered' } } }),
    ).toBe('answered');
  });
});

describe('应答落点', () => {
  it('选择题把选项标识与文字一并带进落点', () => {
    expect(
      answeredPartsOf({ type: 'input', outcome: 'answered', choiceId: 'e', value: '东' }),
    ).toEqual({ status: 'answered', value: '东', choiceId: 'e' });
  });

  it('自由文本只带值，没有选项标识', () => {
    expect(answeredPartsOf({ type: 'input', outcome: 'answered', value: '再想想' })).toEqual({
      status: 'answered',
      value: '再想想',
    });
  });

  it('审批没有答案值，落点仍是光秃秃的状态', () => {
    expect(answeredPartsOf({ type: 'permission', decision: 'rejected' })).toEqual({
      status: 'rejected',
    });
  });

  it('工作区授权作为结构化审批落点保留', () => {
    expect(
      answeredPartsOf({
        type: 'permission',
        decision: 'allowed-once',
        approvalScope: 'workspace',
      }),
    ).toEqual({ status: 'answered', approvalScope: 'workspace' });
  });

  it('裸状态串归一成对象，缺的键就是缺', () => {
    expect(requestOutcomeOf('cancelled')).toEqual({ status: 'cancelled' });
    expect(requestOutcomeOf(undefined)).toBeUndefined();
  });
});
