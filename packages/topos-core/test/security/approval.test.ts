import { describe, expect, it } from 'vitest';

import { hasApprovalChannel, isApproved, type BoundaryViolation } from '@/protocol/requests';
import { createApprovalGate } from '@/security/approval';
import type { ApprovalPolicyRuntime } from '@/security/types';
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

const POLICY: ApprovalPolicyRuntime = {
  load: async () => ({
    mode: 'standard',
    modeSource: 'workspace-override',
    rules: [
      {
        id: 'deny-workspace-write',
        effect: 'deny',
        scope: 'user',
        matcher: { kind: 'path', root: '/ws', access: 'write' },
        enabled: true,
        createdAt: '2026-09-04T00:00:00.000Z',
      },
    ],
  }),
};

describe('security/approval 四态结局', () => {
  it('重新创建审批闸门后编号仍唯一，迟到回答不能用于下一轮', async () => {
    const first = await createApprovalGate({ guard: () => VIOLATION }).authorize(SUBJECT);
    const second = await createApprovalGate({
      guard: () => VIOLATION,
      permission: async () => ({
        type: 'permission',
        decision: 'allowed-once',
        approvalId: first.approvalId,
      }),
    }).authorize(SUBJECT);
    expect(second.approvalId).not.toBe(first.approvalId);
    expect(second.decision).toBe('rejected');
    expect(second.cause).toBe('mismatched');
  });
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

  it('应答方声明不可用仍记为已应答，与真正没有通道区分开', async () => {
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

  it('拒绝时附的说明两份文字都带上，且都在固定句之后', async () => {
    const gate = createApprovalGate({
      guard: () => VIOLATION,
      timer: NEVER,
      permission: async () => ({ type: 'permission', decision: 'rejected', reason: '这是私钥' }),
    });

    const outcome = await gate.authorize(SUBJECT);
    expect(outcome.userText).toContain('这是私钥');
    expect(outcome.userText.startsWith('这是私钥')).toBe(false);
    expect(outcome.modelText).toContain('这是私钥');
    expect(outcome.modelText).not.toBe(outcome.userText);
    expect(outcome.reason).toBe(outcome.modelText);
  });

  it('应答方不给原因时也有缺省文字，不会回一段空白给模型', async () => {
    const gate = createApprovalGate({
      guard: () => VIOLATION,
      timer: NEVER,
      permission: async () => ({ type: 'permission', decision: 'rejected' }),
    });

    const outcome = await gate.authorize(SUBJECT);
    expect(outcome.modelText.length).toBeGreaterThan(0);
    expect(outcome.userText.length).toBeGreaterThan(0);
  });
});

describe('security/approval 安全默认：所有拿不准都落在不放行那一侧', () => {
  it('策略层在询问用户前执行，任意范围的拒绝规则优先于人工通道', async () => {
    let asked = false;
    const gate = createApprovalGate({
      policy: POLICY,
      guard: () => VIOLATION,
      permission: async () => {
        asked = true;
        return { type: 'permission', decision: 'allowed-once' };
      },
    });

    const outcome = await gate.authorize({
      ...SUBJECT,
      effect: 'write',
      target: { kind: 'path', root: '/ws/file.txt', access: 'write' },
    });

    expect(outcome.decision).toBe('rejected');
    expect(outcome.decisionSource).toBe('deny-rule');
    expect(outcome.matchedRuleId).toBe('deny-workspace-write');
    expect(asked).toBe(false);
  });

  it('客户端只能回传宿主候选编号，工作区选择由策略存储落成规则', async () => {
    const saved: string[] = [];
    const policy: ApprovalPolicyRuntime = {
      load: async () => ({
        mode: 'strict',
        modeSource: 'user-default',
        rules: [],
      }),
      prepareSelection: async (candidate) => {
        return {
          ruleId: 'workspace-rule-1',
          publish: async () => {
            saved.push(candidate.id);
          },
        };
      },
    };
    const gate = createApprovalGate({
      policy,
      guard: () => VIOLATION,
      permission: async (request) => {
        const candidate = request.candidates?.find(
          (item) => item.action === 'allow' && item.scope === 'workspace',
        );
        if (candidate === undefined) {
          throw new Error('缺少工作区允许候选');
        }
        return {
          type: 'permission',
          decision: 'allowed-once',
          candidateId: candidate.id,
        };
      },
    });

    const outcome = await gate.authorize({
      ...SUBJECT,
      effect: 'write',
      target: { kind: 'path', root: '/ws/file.txt', access: 'write' },
    });

    expect(saved).toHaveLength(1);
    expect(outcome.decisionSource).toBe('user');
    expect(outcome.actualScope).toBe('workspace');
    expect(outcome.matchedRuleId).toBe('workspace-rule-1');
  });

  it('严格模式把缺少安全声明的工具作为未知副作用呈现，不会静默放行', async () => {
    let shownKind: string | undefined;
    const gate = createApprovalGate({
      policy: {
        load: async () => ({ mode: 'strict', modeSource: 'user-default', rules: [] }),
      },
      permission: async (request) => {
        shownKind = request.violation.kind;
        return { type: 'permission', decision: 'allowed-once' };
      },
    });

    const outcome = await gate.authorize({
      callId: 'c-unknown',
      toolName: 'plugin_x',
      input: { a: 1 },
    });

    expect(shownKind).toBe('tool.unknown-side-effect');
    expect(outcome.violation?.kind).toBe('tool.unknown-side-effect');
  });

  it('外部工具默认给单工具授权候选，并由宿主额外提供整项服务候选', async () => {
    const persisted: string[] = [];
    const gate = createApprovalGate({
      policy: {
        load: async () => ({ mode: 'strict', modeSource: 'user-default', rules: [] }),
        prepareSelection: async (candidate) => {
          return {
            ruleId: 'service-rule',
            publish: async () => {
              persisted.push(candidate.id);
            },
          };
        },
      },
      permission: async (request) => {
        const service = request.candidates?.find(
          (candidate) =>
            candidate.action === 'allow' &&
            candidate.scope === 'workspace' &&
            candidate.matcher?.kind === 'external-tool' &&
            candidate.matcher.tool === undefined,
        );
        return {
          type: 'permission',
          decision: 'allowed-once',
          candidateId: service?.id ?? 'missing-service-candidate',
        };
      },
    });

    const outcome = await gate.authorize({
      callId: 'remote-1',
      toolName: 'remote__documents__search',
      input: { query: 'x' },
      effect: 'external',
      target: {
        kind: 'external-tool',
        provider: 'fixture-provider',
        service: 'remote',
        tool: 'remote__documents__search',
        configDigest: 'digest-1',
      },
    });

    expect(persisted).toHaveLength(1);
    expect(outcome.grantedMatcher).toEqual({
      kind: 'external-tool',
      provider: 'fixture-provider',
      service: 'remote',
      configDigest: 'digest-1',
    });
  });

  it('有副作用操作的执行前审计写入失败时拒绝执行', async () => {
    const gate = createApprovalGate({
      policy: {
        load: async () => ({ mode: 'autonomous', modeSource: 'user-default', rules: [] }),
        audit: {
          requested: async () => {
            throw new Error('磁盘只读');
          },
          resolved: async () => {},
        },
      },
    });

    const outcome = await gate.authorize({
      ...SUBJECT,
      effect: 'write',
      target: { kind: 'path', root: '/ws', access: 'write' },
    });

    expect(outcome.decision).toBe('rejected');
    expect(outcome.decisionSource).toBe('audit-failure');
  });

  it('自动裁决也写入请求和结论，并用同一个中央审计编号关联', async () => {
    const resolved: string[] = [];
    const gate = createApprovalGate({
      policy: {
        load: async () => ({ mode: 'autonomous', modeSource: 'user-default', rules: [] }),
        audit: {
          requested: async () => 'audit-7',
          resolved: async (outcome) => {
            resolved.push(`${outcome.auditId}:${outcome.decision}`);
          },
        },
      },
    });

    const outcome = await gate.authorize({
      ...SUBJECT,
      effect: 'write',
      target: { kind: 'path', root: '/ws', access: 'write' },
    });

    expect(outcome.auditId).toBe('audit-7');
    expect(resolved).toEqual(['audit-7:allowed-once']);
  });

  it('裁决审计失败时不发布长期规则，并拒绝本次执行', async () => {
    let published = false;
    const gate = createApprovalGate({
      policy: {
        load: async () => ({ mode: 'strict', modeSource: 'user-default', rules: [] }),
        prepareSelection: async () => ({
          ruleId: 'workspace-rule-1',
          publish: async () => {
            published = true;
          },
        }),
        audit: {
          requested: async () => 'audit-rollback',
          resolved: async () => {
            throw new Error('审计盘已满');
          },
        },
      },
      permission: async (request) => {
        const candidate = request.candidates?.find((one) => one.scope === 'workspace');
        if (candidate === undefined) {
          throw new Error('缺少工作区候选');
        }
        return {
          type: 'permission',
          decision: 'allowed-once',
          candidateId: candidate.id,
        };
      },
    });

    const outcome = await gate.authorize({
      ...SUBJECT,
      effect: 'write',
      target: { kind: 'path', root: '/outside', access: 'write' },
    });

    expect(published).toBe(false);
    expect(outcome.decision).toBe('rejected');
    expect(outcome.decisionSource).toBe('audit-failure');
  });

  it('执行结果通过审批编号写入安全审计，后置写入失败不篡改工具结果', async () => {
    const executions: string[] = [];
    const gate = createApprovalGate({
      policy: {
        load: async () => ({ mode: 'autonomous', modeSource: 'user-default', rules: [] }),
        audit: {
          requested: async () => 'audit-8',
          resolved: async () => {},
          execution: async (approval, result) => {
            executions.push(`${approval.auditId}:${result.ok}:${String(result.exitCode)}`);
          },
        },
      },
    });
    const outcome = await gate.authorize({
      ...SUBJECT,
      effect: 'process',
      target: {
        kind: 'command',
        shell: 'bash',
        cwd: '/ws',
        sandboxMode: 'workspace-write',
        commandHash: 'a'.repeat(64),
      },
    });

    await gate.recordExecution?.(outcome, { ok: true, exitCode: 0 });

    expect(executions).toEqual(['audit-8:true:0']);
  });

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

  it('先冻结入参再做边界判定，守卫与执行看到同一份不可替换的快照', async () => {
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
    expect(seen[0]).not.toBe(input);
    expect(Object.isFrozen(seen[0])).toBe(true);
  });
});
