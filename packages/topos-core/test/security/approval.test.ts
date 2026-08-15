import { describe, expect, it } from 'vitest';

import { hasApprovalChannel, isApproved, type BoundaryViolation } from '@/protocol/requests';
import { createApprovalGate } from '@/security/approval';
import type { Countdown, TimeoutSeam } from '@/security/deadline';
import type { PermissionRequest } from '@/security/types';

const VIOLATION: BoundaryViolation = {
  kind: 'path.outside',
  path: '/etc/passwd',
  workspaceRoot: '/ws',
  access: 'read',
};

/** 立刻到点的倒计时：超时分支因此可以在毫秒内被确定复现，而不是等五分钟。 */
const INSTANT: TimeoutSeam = (): Countdown => ({
  expired: Promise.resolve(),
  cancel: () => {},
});

/** 永不到点：用来验证"有应答时超时那条路不该被走到"。 */
const NEVER: TimeoutSeam = (): Countdown => ({
  expired: new Promise<void>(() => {}),
  cancel: () => {},
});

const SUBJECT = { callId: 'call-1', toolName: 'Write', input: { path: 'x' } };

describe('security/approval 四态结局', () => {
  it('没穿越边界时无需审批，直接放行且记为「本就无需过问」', async () => {
    const gate = createApprovalGate({ timer: NEVER });

    const outcome = await gate.authorize(SUBJECT);

    expect(outcome.decision).toBe('allowed-once');
    expect(outcome.cause).toBe('not-required');
    expect(isApproved(outcome.decision)).toBe(true);
  });

  it('无应答通道时结局是「不可用」，与「拒绝」区分开', async () => {
    const gate = createApprovalGate({ guard: () => VIOLATION, timer: NEVER });

    const outcome = await gate.authorize(SUBJECT);

    expect(outcome.decision).toBe('unavailable');
    expect(outcome.cause).toBe('no-channel');
    expect(isApproved(outcome.decision)).toBe(false);
    // 这一条就是"不可用不是拒绝"的验收点：调用方据它可以采取不同策略。
    expect(hasApprovalChannel(outcome.decision)).toBe(false);
    expect(hasApprovalChannel('rejected')).toBe(true);
  });

  it('用户的四种回答原样落成四种结局', async () => {
    const decisions = ['allowed-once', 'rejected', 'cancelled', 'unavailable'] as const;

    const outcomes = await Promise.all(
      decisions.map(async (decision) =>
        createApprovalGate({
          guard: () => VIOLATION,
          timer: NEVER,
          permission: async () => ({ type: 'permission', decision }),
        }).authorize(SUBJECT),
      ),
    );

    expect(outcomes.map((outcome) => outcome.decision)).toEqual([...decisions]);
    expect(outcomes.map((outcome) => outcome.cause)).toEqual([
      'answered',
      'answered',
      'answered',
      'answered',
    ]);
  });

  it('拒绝时带回一段可读原因，作为工具结果回给模型', async () => {
    const gate = createApprovalGate({
      guard: () => VIOLATION,
      timer: NEVER,
      permission: async () => ({ type: 'permission', decision: 'rejected', reason: '这是私钥' }),
    });

    expect((await gate.authorize(SUBJECT)).reason).toBe('这是私钥');
  });

  it('应答方不给原因时也有缺省文字，不会回一段空白给模型', async () => {
    const gate = createApprovalGate({
      guard: () => VIOLATION,
      timer: NEVER,
      permission: async () => ({ type: 'permission', decision: 'rejected' }),
    });

    expect((await gate.authorize(SUBJECT)).reason.length).toBeGreaterThan(0);
  });
});

describe('security/approval 安全默认：所有拿不准都落在不放行那一侧', () => {
  it('权限审批超时判为拒绝——无人应答不等于默许', async () => {
    const gate = createApprovalGate({
      guard: () => VIOLATION,
      timer: INSTANT,
      permission: async () => new Promise(() => {}),
    });

    const outcome = await gate.authorize(SUBJECT);

    expect(outcome.decision).toBe('rejected');
    expect(outcome.cause).toBe('timeout');
    expect(isApproved(outcome.decision)).toBe(false);
  });

  it('请求发送失败时不得放行——通道抛错一律判拒绝', async () => {
    const gate = createApprovalGate({
      guard: () => VIOLATION,
      timer: NEVER,
      permission: async () => {
        throw new Error('通道断了');
      },
    });

    const outcome = await gate.authorize(SUBJECT);

    expect(outcome.decision).toBe('rejected');
    expect(outcome.cause).toBe('send-failed');
  });

  it('通道故障判的是「拒绝」而不是「不可用」——后者宿主可能配了更宽松的策略', async () => {
    const broken = createApprovalGate({
      guard: () => VIOLATION,
      timer: NEVER,
      permission: async () => {
        throw new Error('通道断了');
      },
    });
    const absent = createApprovalGate({ guard: () => VIOLATION, timer: NEVER });

    expect((await broken.authorize(SUBJECT)).decision).toBe('rejected');
    expect((await absent.authorize(SUBJECT)).decision).toBe('unavailable');
  });

  it('应答绑定的审批标识对不上时判拒绝——串台的同意不予采信', async () => {
    const gate = createApprovalGate({
      guard: () => VIOLATION,
      timer: NEVER,
      permission: async () => ({
        type: 'permission',
        decision: 'allowed-once',
        approvalId: '别人的审批',
      }),
    });

    const outcome = await gate.authorize(SUBJECT);

    expect(outcome.decision).toBe('rejected');
    expect(outcome.cause).toBe('mismatched');
  });

  it('应答回填的标识对得上时照常放行', async () => {
    const gate = createApprovalGate({
      guard: () => VIOLATION,
      timer: NEVER,
      ids: () => 'ap-7',
      permission: async () => ({
        type: 'permission',
        decision: 'allowed-once',
        approvalId: 'ap-7',
      }),
    });

    expect((await gate.authorize(SUBJECT)).decision).toBe('allowed-once');
  });

  it('运行被中止时结局是「已取消」，与用户否决区分开', async () => {
    const controller = new AbortController();
    controller.abort();
    const gate = createApprovalGate({
      guard: () => VIOLATION,
      timer: NEVER,
      signal: controller.signal,
      permission: async () => new Promise(() => {}),
    });

    const outcome = await gate.authorize(SUBJECT);

    expect(outcome.decision).toBe('cancelled');
    expect(outcome.cause).toBe('aborted');
  });

  it('运行途中才中止的审批同样收得住，不会永远等下去', async () => {
    const controller = new AbortController();
    const gate = createApprovalGate({
      guard: () => VIOLATION,
      timer: NEVER,
      signal: controller.signal,
      permission: async () => new Promise(() => {}),
    });
    setTimeout(() => controller.abort(), 5);

    expect((await gate.authorize(SUBJECT)).cause).toBe('aborted');
  });

  it('超时为 0 表示不设时限：有应答时照常等到它', async () => {
    const gate = createApprovalGate({
      guard: () => VIOLATION,
      timeoutMs: 0,
      permission: async () =>
        new Promise((resolve) =>
          setTimeout(() => resolve({ type: 'permission', decision: 'allowed-once' }), 5),
        ),
    });

    expect((await gate.authorize(SUBJECT)).decision).toBe('allowed-once');
  });
});

describe('security/approval 绑定与冻结', () => {
  it('审批标识绑定到具体调用，且不跨调用复用', async () => {
    const asked: PermissionRequest[] = [];
    const gate = createApprovalGate({
      guard: () => VIOLATION,
      timer: NEVER,
      permission: async (request) => {
        asked.push(request);
        return { type: 'permission', decision: 'allowed-once' };
      },
    });

    const first = await gate.authorize(SUBJECT);
    const second = await gate.authorize(SUBJECT);

    // 同一个工具、同一条边界，第二次仍然要重新问一遍。
    expect(asked.length).toBe(2);
    expect(asked.map((request) => request.callId)).toEqual(['call-1', 'call-1']);
    expect(first.approvalId).not.toBe(second.approvalId);
    expect(gate.decisions.map((outcome) => outcome.approvalId)).toEqual([
      first.approvalId,
      second.approvalId,
    ]);
  });

  it('呈现给用户的参数是深冻结的快照，改原对象影响不到它', async () => {
    const mutable = { path: 'a.txt', nested: { value: 1 } };
    let shown: unknown;
    const gate = createApprovalGate({
      guard: () => VIOLATION,
      timer: NEVER,
      permission: async (_request, context) => {
        shown = context.input;
        return { type: 'permission', decision: 'allowed-once' };
      },
    });

    const outcome = await gate.authorize({ callId: 'c', toolName: 'Write', input: mutable });
    mutable.path = '换掉了';
    mutable.nested.value = 999;

    expect(outcome.input).toEqual({ path: 'a.txt', nested: { value: 1 } });
    expect(outcome.input).toBe(shown);
    expect(Object.isFrozen(outcome.input)).toBe(true);
  });

  it('参数里有克隆不了的东西时退回原地冻结，而不是让这次调用绕开审批', async () => {
    const withFunction = { path: 'a.txt', hook: (): void => {} };
    const gate = createApprovalGate({
      guard: () => VIOLATION,
      timer: NEVER,
      permission: async () => ({ type: 'permission', decision: 'rejected' }),
    });

    const outcome = await gate.authorize({ callId: 'c', toolName: 'Write', input: withFunction });

    expect(outcome.decision).toBe('rejected');
    expect(Object.isFrozen(outcome.input)).toBe(true);
  });

  it('标量参数原样带过，不被包成对象', async () => {
    const gate = createApprovalGate({ timer: NEVER });

    expect((await gate.authorize({ callId: 'c', toolName: 'T', input: 'raw' })).input).toBe('raw');
  });

  it('边界判定器拿到的是原始调用，不是快照——判定该看模型真实写下的东西', async () => {
    const seen: unknown[] = [];
    const input = { path: 'a.txt' };
    const gate = createApprovalGate({
      timer: NEVER,
      guard: (subject) => {
        seen.push(subject.input);
        return undefined;
      },
    });

    await gate.authorize({ callId: 'c', toolName: 'Write', input });

    expect(seen).toEqual([input]);
    expect(seen[0]).toBe(input);
  });
});
