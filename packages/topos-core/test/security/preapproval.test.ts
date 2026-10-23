/**
 * **任务预批准**。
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

import {
  APPROVAL_DECISIONS,
  BOUNDARY_VIOLATION_KINDS,
  type BoundaryViolation,
  type BoundaryViolationKind,
} from '@/protocol/requests';
import {
  NEVER_PREAPPROVABLE_VIOLATION_KINDS,
  applyPreapproval,
  createApprovalGate,
  isPreapprovalError,
  parseUnattendedPreapproval,
} from '@/security/approval';
import type { Countdown, TimeoutSeam } from '@/security/deadline';
import {
  APPROVAL_CAUSES,
  type ApprovalOutcome,
  type UnattendedPreapproval,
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

const PREAPPROVAL = parseUnattendedPreapproval({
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
  preapproval: UnattendedPreapproval | undefined = PREAPPROVAL,
  violation: BoundaryViolation = PATH_OUTSIDE,
): Promise<{ gate: ApprovalOutcome; settled: ApprovalOutcome }> {
  const gate = createApprovalGate({ guard: () => violation, timer: NEVER, ...options });
  const outcome = await gate.authorize(SUBJECT);
  return { gate: outcome, settled: applyPreapproval(outcome, preapproval) };
}

describe('预批准的解析层：fail-closed，未知值也拒', () => {
  it('合法的一份原样解析出来，并且是冻结的——解析之后没有人再改得动它', () => {
    const parsed = parseUnattendedPreapproval({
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
      parseUnattendedPreapproval({ approvedMode: 'danger-full-access', allowedViolations: [] }),
    ).toThrow();
  });

  it('未知的模式值也拒，而不是当作没配——TypeScript 对一份手改的 JSON 帮不上忙', () => {
    expect(() =>
      parseUnattendedPreapproval({ approvedMode: 'workspace_write', allowedViolations: [] }),
    ).toThrow();
    expect(() => parseUnattendedPreapproval({ approvedMode: 42, allowedViolations: [] })).toThrow();
  });

  it('缺了模式这一项就拒，不给缺省——库替部署方选一档等于把安全等级藏进依赖里', () => {
    expect(() => parseUnattendedPreapproval({ allowedViolations: [] })).toThrow();
  });

  it('文档里写着 `delete.bulk` 就整份拒，而不是悄悄把它筛掉', () => {
    expect(() =>
      parseUnattendedPreapproval({
        approvedMode: 'workspace-write',
        allowedViolations: ['path.outside', 'delete.bulk'],
      }),
    ).toThrow();
  });

  it('未知的边界类别也拒——枚举之外的字符串在别处只会被静默忽略', () => {
    expect(() =>
      parseUnattendedPreapproval({ approvedMode: 'read-only', allowedViolations: ['rm.rf'] }),
    ).toThrow();
  });

  it('形状不对（不是对象、类别不是数组）一律拒', () => {
    expect(() => parseUnattendedPreapproval('workspace-write')).toThrow();
    expect(() => parseUnattendedPreapproval(null)).toThrow();
    expect(() =>
      parseUnattendedPreapproval({ approvedMode: 'read-only', allowedViolations: 'path.outside' }),
    ).toThrow();
  });

  it('抛的是可判别的解析错误，宿主据它把这份任务标成配置有误而不是当成运行故障', () => {
    let caught: unknown;
    try {
      parseUnattendedPreapproval({ approvedMode: 'danger-full-access', allowedViolations: [] });
    } catch (error: unknown) {
      caught = error;
    }

    expect(isPreapprovalError(caught)).toBe(true);
    expect(isPreapprovalError(new Error('别的错'))).toBe(false);
  });

  it('错误码分得清是哪一项配坏了——「档位不对」与「类别不对」要指向界面上不同的两栏', () => {
    const badMode = catchError(() =>
      parseUnattendedPreapproval({ approvedMode: 'danger-full-access', allowedViolations: [] }),
    );
    const badKind = catchError(() =>
      parseUnattendedPreapproval({ approvedMode: 'read-only', allowedViolations: ['delete.bulk'] }),
    );
    const badShape = catchError(() => parseUnattendedPreapproval(null));

    expect(isPreapprovalError(badMode, 'INVALID_PREAPPROVED_MODE')).toBe(true);
    expect(isPreapprovalError(badMode, 'INVALID_ALLOWED_VIOLATION')).toBe(false);
    expect(isPreapprovalError(badKind, 'INVALID_ALLOWED_VIOLATION')).toBe(true);
    expect(isPreapprovalError(badShape, 'MALFORMED_PREAPPROVAL')).toBe(true);
  });

  it('一个类别都不放行是合法的一份：它只表达「按这一档跑，且什么都不预先放行」', () => {
    expect(
      parseUnattendedPreapproval({ approvedMode: 'read-only', allowedViolations: [] })
        .allowedViolations,
    ).toEqual([]);
  });
});

/**
 * **「只能由解析层造出来」现在是编译器拦得住的事，不是一条靠人记住的纪律。**
 *
 * 判据**不在 vitest 上**：类型在运行期已经被擦掉了，这个 `describe` 跑绿一万次也证明不了
 * 任何事。真正的断言是下面那句 `@ts-expect-error`——它要求那一行**必须**有一个类型错误，
 * 因此把 {@link UnattendedPreapproval} 的品牌字段摘掉之后，那句抑制就成了多余的，
 * `npx tsc --noEmit` 当场报 `TS2578: Unused '@ts-expect-error' directive`。
 * 也就是说这一条的执行层是 `tsc`，`it()` 的躯壳只是为了让它待在一个读得懂的位置。
 *
 * 为什么值得单立一条：品牌之前，`topos-host` 的接线用例里就躺着一处裸字面量喂进产线
 * 函数，编译与运行双双照过——而它绕开的正是本文件上半部分逐条守着的那三道闸。
 */
describe('品牌：绕开解析层这件事从"看不见"变成"必须写出来"', () => {
  it('形状对得上的裸字面量赋不进去——判据在 tsc，不在这条断言上', () => {
    // @ts-expect-error 缺品牌字段。这行抑制本身就是断言：品牌没了它就成了多余的抑制。
    const forged: UnattendedPreapproval = {
      approvedMode: 'workspace-write',
      allowedViolations: [],
    };

    // 运行期这个对象当然是好好的——品牌不占一个字节，这也正是它零成本的原因。
    expect(forged.approvedMode).toBe('workspace-write');
  });

  /**
   * 另一半：解析层交出来的那份**照旧**是合法的一份。
   *
   * 少了这条，上面那条可以靠"把品牌字段做成谁都满足不了的东西"作弊通过，
   * 而那会连产线唯一的构造点一起废掉。
   */
  it('解析层交出来的那份原样赋得进去，产线那条路没被品牌堵死', () => {
    const parsed: UnattendedPreapproval = parseUnattendedPreapproval({
      approvedMode: 'read-only',
      allowedViolations: [],
    });

    expect(parsed.approvedMode).toBe('read-only');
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

  /**
   * **展开出来的那一份同样不放行，而它一句 `as` 都没有。**
   *
   * 这条与下面那条的差别只在**伪造手法**，而那正是它存在的理由：品牌挡得住裸字面量，
   * 挡不住「摊开一份合法的再改一格」——对象展开把符号键一起带过来了。而三道闸里
   * **只有 `delete.bulk` 这一道**是这么打得开的：`approvedMode` 那一格的类型是
   * `ConfinedSandboxMode`，塞 `danger-full-access` 进去报 TS2322；未知类别同理被
   * `BoundaryViolationKind` 挡住。`delete.bulk` 却是一个合法的类别值——它不该被预先
   * 放行是一条**语义**裁决，类型层表达不了。
   *
   * 所以这一条钉的是**第二层防线本身**：解析层这一次根本没被走过。
   *
   * 顺带，它还是那个洞的活证据——哪天有人把这个类型改成不可展开（把两个字段收进
   * 不可枚举的载荷），这一行会编译不过，那时该去把 `types.ts` 上那段"如实记着"改掉。
   */
  it('展开一份合法的再塞 `delete.bulk`：不用 as，也照样不放行', async () => {
    const legit = parseUnattendedPreapproval({
      approvedMode: 'workspace-write',
      allowedViolations: [],
    });
    const spread: UnattendedPreapproval = { ...legit, allowedViolations: ['delete.bulk'] };

    const { settled } = await settle({}, spread, BULK_DELETE);

    expect(settled.decision).toBe('unavailable');
    expect(settled.cause).toBe('no-channel');
  });

  it('`delete.bulk` 即便被硬塞进预批准对象也不放行——解析层之外还有一层', async () => {
    const forged = Object.freeze({
      approvedMode: 'workspace-write',
      allowedViolations: Object.freeze(['path.outside', 'delete.bulk']),
      networkAccess: 'none',
    }) as UnattendedPreapproval;

    const { settled } = await settle({}, forged, BULK_DELETE);

    expect(settled.decision).toBe('unavailable');
    expect(settled.cause).toBe('no-channel');
  });

  it('同一份被伪造的预批准对其它类别照常生效——挡掉的只有 `delete.bulk` 这一格', async () => {
    const forged = Object.freeze({
      approvedMode: 'workspace-write',
      allowedViolations: Object.freeze(['path.outside', 'delete.bulk']),
      networkAccess: 'none',
    }) as UnattendedPreapproval;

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

  it('成因闭集增补预批准与持久化失败，既有项保持原序', () => {
    expect([...APPROVAL_CAUSES]).toEqual([
      'not-required',
      'answered',
      'no-channel',
      'timeout',
      'send-failed',
      'aborted',
      'mismatched',
      'preapproved',
      'persistence-failed',
    ]);
  });

  it('放行之后的结局仍带着原来的审批标识与那份冻结参数，审计接得上', async () => {
    const { gate, settled } = await settle({});

    expect(settled.approvalId).toBe(gate.approvalId);
    expect(settled.input).toBe(gate.input);
    expect(settled.violation).toBe(gate.violation);
  });
});

/**
 * **人读的那句话里不许有协议的键，界面位置也不许在 core 里写死。**
 *
 * 两条都是 `control/rules/user-facing-copy.md` 的直接推论，且都在这里真发生过：
 *
 *  1. 放行那句写的是「（操作类别：path.outside）」——`BoundaryViolationKind` 是协议
 *     里的键，界面靠它渲染、宿主靠它选策略，而它不是产品词汇；
 *  2. 解析错误曾指向某个具体能力页面——桌面宿主上可能存在，`@topos/cli` 上没有，
 *     **同一句话对两个组合根里的一个是错的**。
 *
 * 判据刻意都不落在文案上（`topos/no-presentation-assertion` 禁的正是那个）：
 * 一条是"键一个都不许出现、五个键各有映射且互不相同"，另一条是"宿主界面的位置名
 * 一个都不许出现"。措辞怎么改，这两条都该照旧成立。
 */
describe('措辞的两条结构性约束', () => {
  /** 每一种边界类别的一个样本。**`BOUNDARY_VIOLATION_KINDS` 有几个这里就得有几个。** */
  const SAMPLES: Readonly<Record<BoundaryViolationKind, BoundaryViolation>> = {
    'path.outside': PATH_OUTSIDE,
    'path.changed': {
      kind: 'path.changed',
      approvedPath: 'C:\\workspace\\report.txt',
      currentPath: 'C:\\outside\\report.txt',
      access: 'write',
    },
    'command.exact': {
      kind: 'command.exact',
      shell: 'powershell',
      command: 'Get-ChildItem',
      cwd: 'C:\\workspace',
      sandboxMode: 'danger-full-access',
    },
    'network.egress': { kind: 'network.egress', host: '127.0.0.1', port: 8080 },
    'delete.bulk': BULK_DELETE,
    'host.tool': { kind: 'host.tool', tool: 'Deploy' },
    'tool.side-effect': { kind: 'tool.side-effect', tool: 'Write', effect: 'write' },
    'tool.unknown-side-effect': {
      kind: 'tool.unknown-side-effect',
      tool: 'plugin.write',
      inputHash: 'hash-1',
    },
    quota: { kind: 'quota', resource: 'tokens', limit: 10, requested: 20 },
  };

  /** 放行得了的那几类：`delete.bulk` 永不放行，因此那一句根本产生不出来。 */
  const PREAPPROVABLE = BOUNDARY_VIOLATION_KINDS.filter(
    (kind) => !NEVER_PREAPPROVABLE_VIOLATION_KINDS.includes(kind),
  );

  const reasonOf = async (kind: BoundaryViolationKind): Promise<string> => {
    const preapproval = Object.freeze({
      approvedMode: 'workspace-write',
      allowedViolations: Object.freeze([kind]),
      networkAccess: 'none',
    }) as UnattendedPreapproval;
    const { settled } = await settle({}, preapproval, SAMPLES[kind]);
    expect(settled.cause).toBe('preapproved');
    return settled.reason;
  };

  it('样本表覆盖协议里的每一种类别——少一个，下面那几条就悄悄少扫一格', () => {
    expect(Object.keys(SAMPLES).sort()).toEqual([...BOUNDARY_VIOLATION_KINDS].sort());
  });

  it('放行那句话里一个协议的键都没有，且五类各说各的话', async () => {
    const reasons = await Promise.all(PREAPPROVABLE.map(reasonOf));

    for (const reason of reasons) {
      for (const kind of BOUNDARY_VIOLATION_KINDS) {
        expect(reason).not.toContain(kind);
      }
      // 漏掉一格映射的运行期形态就是 `undefined` 被拼进句子——它不报错。
      expect(reason).not.toContain('undefined');
    }
    // 五类各有各的说法：全都映到同一句上，等于把这一格的信息抹掉。
    expect(new Set(reasons).size).toBe(reasons.length);
  });

  it('结构化的那一格照旧带着键——键没有丢，只是不进人读的句子', async () => {
    const { settled } = await settle({});

    expect(settled.violation?.kind).toBe('path.outside');
  });

  it('解析层的三条错误消息都不指向任何一个宿主的界面位置', () => {
    /** 顶层导航那四格加上桌面宿主自己的页面名。core 认不得它们中的任何一个。 */
    const HOST_PLACES = ['能力页面', '新建项目', '资料库', '插件', '设置', '工作区'];
    const messages = [
      catchError(() =>
        parseUnattendedPreapproval({ approvedMode: 'danger-full-access', allowedViolations: [] }),
      ),
      catchError(() =>
        parseUnattendedPreapproval({ approvedMode: 'read-only', allowedViolations: ['rm.rf'] }),
      ),
      catchError(() =>
        parseUnattendedPreapproval({
          approvedMode: 'read-only',
          allowedViolations: ['delete.bulk'],
        }),
      ),
    ].map((error) => (error as Error).message);

    expect(messages).toHaveLength(3);
    for (const message of messages) {
      expect(message.length).toBeGreaterThan(0);
      for (const place of HOST_PLACES) {
        expect(message).not.toContain(place);
      }
    }
  });
});
