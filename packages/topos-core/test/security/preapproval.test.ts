/**
 * **任务预批准**（`topos-automation` design §3.2 / §3.3 / §3.4）。
 *
 * 三条判据在本文件里各有一组用例，任何一条松掉都不是"少了一层"，是**整条链断掉**：
 *
 *  1. **宽松判据键在 `decision === 'unavailable' && cause === 'no-channel'` 上。**
 *     `PermissionAnswer` 的映射表里含 `unavailable` 一项——一个**活着的**应答方
 *     也能回它。只看 `decision` 就会把宽松策略接到一条活着的通道上，那正是
 *     `security/approval.ts` 文件头明文禁止的事。
 *  2. **按 violation 类别放行，`delete.bulk` 一律不放行。** 解析层拒一次、
 *     生效层再拒一次——手改一份 JSON 绕不过第一层，直接 `as` 造一个对象绕不过第二层。
 *  3. **四态不退化成三态。** `unavailable` 仍然由闸门原样产生并归档，
 *     变的只是拿到它之后怎么办；处置发生在闸门之外。
 */
import { describe, expect, it } from 'vitest';

import { APPROVAL_DECISIONS, type BoundaryViolation } from '@/protocol/requests';
import {
  NEVER_PREAPPROVABLE_VIOLATION_KINDS,
  applyPreapproval,
  createApprovalGate,
  isPreapprovalError,
  parseAutomationPreapproval,
} from '@/security/approval';
import type { Countdown, TimeoutSeam } from '@/security/deadline';
import {
  APPROVAL_CAUSES,
  type ApprovalOutcome,
  type AutomationPreapproval,
} from '@/security/types';

const NEVER: TimeoutSeam = (): Countdown => ({
  expired: new Promise<void>(() => {}),
  cancel: () => {},
});

const INSTANT: TimeoutSeam = (): Countdown => ({
  expired: Promise.resolve(),
  cancel: () => {},
});

const PATH_OUTSIDE: BoundaryViolation = {
  kind: 'path.outside',
  path: '/outside/notes.md',
  workspaceRoot: '/ws',
  access: 'write',
};

const BULK_DELETE: BoundaryViolation = {
  kind: 'delete.bulk',
  count: 812,
  paths: ['/home/u/Documents'],
};

const SUBJECT = { callId: 'call-1', toolName: 'Write', input: { path: 'x' } };

const PREAPPROVAL = parseAutomationPreapproval({
  approvedMode: 'workspace-write',
  allowedViolations: ['path.outside', 'network.egress'],
});

function catchError(run: () => unknown): unknown {
  try {
    run();
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}

/** 跑一次审批，再把预批准策略叠上去——**这两步刻意是分开的**（判据 3）。 */
async function settle(
  options: Parameters<typeof createApprovalGate>[0],
  preapproval: AutomationPreapproval | undefined = PREAPPROVAL,
  violation: BoundaryViolation = PATH_OUTSIDE,
): Promise<{ gate: ApprovalOutcome; settled: ApprovalOutcome }> {
  const gate = createApprovalGate({ guard: () => violation, timer: NEVER, ...options });
  const outcome = await gate.authorize(SUBJECT);
  return { gate: outcome, settled: applyPreapproval(outcome, preapproval) };
}

describe('预批准的解析层：fail-closed，未知值也拒', () => {
  it('合法的一份原样解析出来，并且是冻结的——解析之后没有人再改得动它', () => {
    const parsed = parseAutomationPreapproval({
      approvedMode: 'read-only',
      allowedViolations: ['host.tool'],
    });

    expect(parsed.approvedMode).toBe('read-only');
    expect([...parsed.allowedViolations]).toEqual(['host.tool']);
    expect(Object.isFrozen(parsed)).toBe(true);
    expect(Object.isFrozen(parsed.allowedViolations)).toBe(true);
  });

  it('`danger-full-access` 当场拒——它下面调用方走显式分支，沿途一个断言都不会响', () => {
    expect(() =>
      parseAutomationPreapproval({ approvedMode: 'danger-full-access', allowedViolations: [] }),
    ).toThrow();
  });

  it('未知的模式值也拒，而不是当作没配——TypeScript 对一份手改的 JSON 帮不上忙', () => {
    expect(() =>
      parseAutomationPreapproval({ approvedMode: 'workspace_write', allowedViolations: [] }),
    ).toThrow();
    expect(() => parseAutomationPreapproval({ approvedMode: 42, allowedViolations: [] })).toThrow();
  });

  it('缺了模式这一项就拒，不给缺省——库替部署方选一档等于把安全等级藏进依赖里', () => {
    expect(() => parseAutomationPreapproval({ allowedViolations: [] })).toThrow();
  });

  it('文档里写着 `delete.bulk` 就整份拒，而不是悄悄把它筛掉', () => {
    expect(() =>
      parseAutomationPreapproval({
        approvedMode: 'workspace-write',
        allowedViolations: ['path.outside', 'delete.bulk'],
      }),
    ).toThrow();
  });

  it('未知的边界类别也拒——枚举之外的字符串在别处只会被静默忽略', () => {
    expect(() =>
      parseAutomationPreapproval({ approvedMode: 'read-only', allowedViolations: ['rm.rf'] }),
    ).toThrow();
  });

  it('形状不对（不是对象、类别不是数组）一律拒', () => {
    expect(() => parseAutomationPreapproval('workspace-write')).toThrow();
    expect(() => parseAutomationPreapproval(null)).toThrow();
    expect(() =>
      parseAutomationPreapproval({ approvedMode: 'read-only', allowedViolations: 'path.outside' }),
    ).toThrow();
  });

  it('抛的是可判别的解析错误，宿主据它把这份任务标成配置有误而不是当成运行故障', () => {
    let caught: unknown;
    try {
      parseAutomationPreapproval({ approvedMode: 'danger-full-access', allowedViolations: [] });
    } catch (error: unknown) {
      caught = error;
    }

    expect(isPreapprovalError(caught)).toBe(true);
    expect(isPreapprovalError(new Error('别的错'))).toBe(false);
  });

  it('错误码分得清是哪一项配坏了——「档位不对」与「类别不对」要指向界面上不同的两栏', () => {
    const badMode = catchError(() =>
      parseAutomationPreapproval({ approvedMode: 'danger-full-access', allowedViolations: [] }),
    );
    const badKind = catchError(() =>
      parseAutomationPreapproval({ approvedMode: 'read-only', allowedViolations: ['delete.bulk'] }),
    );
    const badShape = catchError(() => parseAutomationPreapproval(null));

    expect(isPreapprovalError(badMode, 'INVALID_PREAPPROVED_MODE')).toBe(true);
    expect(isPreapprovalError(badMode, 'INVALID_ALLOWED_VIOLATION')).toBe(false);
    expect(isPreapprovalError(badKind, 'INVALID_ALLOWED_VIOLATION')).toBe(true);
    expect(isPreapprovalError(badShape, 'MALFORMED_PREAPPROVAL')).toBe(true);
  });

  it('一个类别都不放行是合法的一份：它只表达「按这一档跑，且什么都不预先放行」', () => {
    expect(
      parseAutomationPreapproval({ approvedMode: 'read-only', allowedViolations: [] })
        .allowedViolations,
    ).toEqual([]);
  });
});

describe('宽松判据只在「没有应答通道」这一种成因上成立', () => {
  it('没有应答通道且类别在列时放行，成因记为 preapproved', async () => {
    const { settled } = await settle({});

    expect(settled.decision).toBe('allowed-once');
    expect(settled.cause).toBe('preapproved');
  });

  it('活着的应答方回 unavailable 时不放行——那条通道是通的，只是它自己说没有', async () => {
    const { gate, settled } = await settle({
      permission: async () => ({ type: 'permission', decision: 'unavailable' }),
    });

    // 只看 decision 的实现会在这里放行：它同样是 unavailable。
    expect(gate.decision).toBe('unavailable');
    expect(gate.cause).toBe('answered');
    expect(settled.decision).toBe('unavailable');
    expect(settled.cause).toBe('answered');
  });

  it('超时不放行——无人应答不等于默许', async () => {
    const { settled } = await settle({
      timer: INSTANT,
      permission: async () => new Promise(() => {}),
    });

    expect(settled.cause).toBe('timeout');
    expect(settled.decision).toBe('rejected');
  });

  it('通道抛错不放行——发不出去的审批不得放行', async () => {
    const { settled } = await settle({
      permission: async () => {
        throw new Error('通道断了');
      },
    });

    expect(settled.cause).toBe('send-failed');
    expect(settled.decision).toBe('rejected');
  });

  it('应答串台不放行——对不上号的同意不予采信', async () => {
    const { settled } = await settle({
      permission: async () => ({
        type: 'permission',
        decision: 'allowed-once',
        approvalId: '别人的审批',
      }),
    });

    expect(settled.cause).toBe('mismatched');
    expect(settled.decision).toBe('rejected');
  });

  it('用户当场否决、当场取消、运行被中止，三种都不被预批准翻案', async () => {
    const rejected = await settle({
      permission: async () => ({ type: 'permission', decision: 'rejected' }),
    });
    const cancelled = await settle({
      permission: async () => ({ type: 'permission', decision: 'cancelled' }),
    });
    const controller = new AbortController();
    controller.abort();
    const aborted = await settle({
      signal: controller.signal,
      permission: async () => new Promise(() => {}),
    });

    expect([
      rejected.settled.decision,
      cancelled.settled.decision,
      aborted.settled.decision,
    ]).toEqual(['rejected', 'cancelled', 'cancelled']);
    expect([rejected.settled.cause, cancelled.settled.cause, aborted.settled.cause]).toEqual([
      'answered',
      'answered',
      'aborted',
    ]);
  });

  it('没有配预批准时一个字都不改，原样把闸门的裁决传下去', async () => {
    // 刻意不走 `settle`：那个辅助函数的缺省值会把显式传进去的 `undefined` 吃掉。
    const gate = createApprovalGate({ guard: () => PATH_OUTSIDE, timer: NEVER });
    const outcome = await gate.authorize(SUBJECT);

    const settled = applyPreapproval(outcome, undefined);

    expect(settled).toBe(outcome);
    expect(settled.decision).toBe('unavailable');
  });
});

describe('预批准按 violation 类别生效，`delete.bulk` 一律不放行', () => {
  it('类别不在预批准清单里时不放行，即使确实没人可问', async () => {
    const { settled } = await settle({}, PREAPPROVAL, {
      kind: 'quota',
      resource: 'tokens',
      limit: 10,
      requested: 20,
    });

    expect(settled.decision).toBe('unavailable');
    expect(settled.cause).toBe('no-channel');
  });

  it('`delete.bulk` 即便被硬塞进预批准对象也不放行——解析层之外还有一层', async () => {
    const forged = Object.freeze({
      approvedMode: 'workspace-write',
      allowedViolations: Object.freeze(['path.outside', 'delete.bulk']),
    }) as AutomationPreapproval;

    const { settled } = await settle({}, forged, BULK_DELETE);

    expect(settled.decision).toBe('unavailable');
    expect(settled.cause).toBe('no-channel');
  });

  it('同一份被伪造的预批准对其它类别照常生效——挡掉的只有 `delete.bulk` 这一格', async () => {
    const forged = Object.freeze({
      approvedMode: 'workspace-write',
      allowedViolations: Object.freeze(['path.outside', 'delete.bulk']),
    }) as AutomationPreapproval;

    const { settled } = await settle({}, forged, PATH_OUTSIDE);

    expect(settled.decision).toBe('allowed-once');
  });

  it('永不放行的类别是一份列出来的闭集，`delete.bulk` 在里面', () => {
    expect([...NEVER_PREAPPROVABLE_VIOLATION_KINDS]).toEqual(['delete.bulk']);
  });

  it('没有 violation 的放行（本就无需过问）不被改写成 preapproved', async () => {
    const gate = createApprovalGate({ timer: NEVER });
    const outcome = await gate.authorize(SUBJECT);

    const settled = applyPreapproval(outcome, PREAPPROVAL);

    expect(settled).toBe(outcome);
    expect(settled.cause).toBe('not-required');
  });
});

describe('四态不退化成三态', () => {
  it('闸门给出的仍然是 unavailable / no-channel，处置发生在它之外', async () => {
    const gate = createApprovalGate({ guard: () => PATH_OUTSIDE, timer: NEVER });

    const outcome = await gate.authorize(SUBJECT);
    const settled = applyPreapproval(outcome, PREAPPROVAL);

    // 闸门这一侧：四态一个不少，`unavailable` 仍然是 `unavailable`。
    expect(outcome.decision).toBe('unavailable');
    expect(outcome.cause).toBe('no-channel');
    // 归档的那条也是原样的——审计里查得到"当时没有人可问"这个事实。
    expect(gate.decisions.map((entry) => entry.decision)).toEqual(['unavailable']);
    expect(gate.decisions.map((entry) => entry.cause)).toEqual(['no-channel']);
    // 处置这一侧：变的只是拿到它之后怎么办，且是另一个对象。
    expect(settled).not.toBe(outcome);
    expect(settled.decision).toBe('allowed-once');
    // 协议的四态词汇表一个字都没动。
    expect([...APPROVAL_DECISIONS]).toEqual([
      'allowed-once',
      'rejected',
      'cancelled',
      'unavailable',
    ]);
  });

  it('机器放行与人点头在结局对象里分得开——成因不同、理由不同', async () => {
    const machine = await settle({});
    const human = await settle({
      permission: async () => ({ type: 'permission', decision: 'allowed-once' }),
    });

    expect(machine.settled.decision).toBe(human.settled.decision);
    // 从前这两者在 `ApprovalOutcome` 里逐字节不可区分，正是本 change 要消灭的形态。
    expect(machine.settled.cause).toBe('preapproved');
    expect(human.settled.cause).toBe('answered');
    expect(machine.settled.reason).not.toBe(human.settled.reason);
  });

  it('成因闭集新增 preapproved，既有七项一个不少且顺序不变', () => {
    expect([...APPROVAL_CAUSES]).toEqual([
      'not-required',
      'answered',
      'no-channel',
      'timeout',
      'send-failed',
      'aborted',
      'mismatched',
      'preapproved',
    ]);
  });

  it('放行之后的结局仍带着原来的审批标识与那份冻结参数，审计接得上', async () => {
    const { gate, settled } = await settle({});

    expect(settled.approvalId).toBe(gate.approvalId);
    expect(settled.input).toBe(gate.input);
    expect(settled.violation).toBe(gate.violation);
  });
});
