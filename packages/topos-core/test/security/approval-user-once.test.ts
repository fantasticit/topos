/**
 * **只认人工当场的单次放行（`ApprovalSubject.userOnce`）与应答方收卡信号（`withdrawn`）。**
 *
 * 断言落在闸门的结局、候选集合与应答方是否被叫到上：长期允许规则、自主模式与完全访问都不得
 * 替这一类请求放行；候选只能有「允许一次」；只读执行方与无人值守不出卡；放行后复核不通过时
 * 追加更正而不覆盖。
 */
import { describe, expect, it, vi } from 'vitest';

import { createApprovalGate } from '@/security/approval.js';
import { createApprovalAuditRuntime } from '@/security/approval-audit.js';
import { approvalCommandDigest } from '@/security/approval-policy-gate.js';
import type { SecurityAuditStore } from '@/security/security-audit.js';
import type {
  ApprovalContext,
  ApprovalPolicyRuntime,
  ApprovalSubject,
  LoadedApprovalPolicy,
} from '@/security/types.js';
import type { BoundaryViolation, PermissionRequest } from '@/protocol/requests.js';
import type { SecurityAuditEvent } from '@/protocol/security.js';
import type { SessionLog } from '@/session/log.js';

const COMMAND = 'touch ../outside.txt';
const VIOLATION: BoundaryViolation = {
  kind: 'command.exact',
  shell: 'bash',
  command: COMMAND,
  cwd: '/ws',
  sandboxMode: 'workspace-write',
};
const REQUESTER = { name: '示例执行方甲', product: 'seed-a', pluginId: '@fixture/a' };

function subjectOf(overrides: Partial<ApprovalSubject> = {}): ApprovalSubject {
  return {
    callId: 'native-1',
    toolName: '执行命令',
    input: { command: COMMAND },
    sandboxMode: 'workspace-write',
    requester: REQUESTER,
    category: 'command',
    userOnce: true,
    ...overrides,
  };
}

const ALLOW_RULE = {
  id: 'standing-allow',
  scope: 'workspace' as const,
  effect: 'allow' as const,
  enabled: true,
  createdAt: '2026-12-01T00:00:00Z',
  matcher: {
    kind: 'command' as const,
    shell: 'bash' as const,
    cwd: '/ws',
    sandboxMode: 'workspace-write' as const,
    commandHash: approvalCommandDigest(COMMAND),
  },
};

function policyOf(
  loaded: Partial<LoadedApprovalPolicy>,
  audit?: ApprovalPolicyRuntime['audit'],
): ApprovalPolicyRuntime {
  return {
    load: async () => ({ mode: 'standard', modeSource: 'user-default', rules: [], ...loaded }),
    ...(audit === undefined ? {} : { audit }),
  };
}

function recordingAudit() {
  const events: SecurityAuditEvent[] = [];
  const append = vi.fn(async (event: SecurityAuditEvent) => void events.push(event));
  let id = 0;
  const audit = createApprovalAuditRuntime({
    audit: { append } as unknown as SecurityAuditStore,
    session: { sessionId: 's', append: vi.fn().mockResolvedValue([]) } as unknown as SessionLog,
    workspaceId: 'w',
    ids: () => `audit-${(id += 1)}`,
    requester: { pluginId: REQUESTER.pluginId, name: REQUESTER.name },
  });
  return { audit, events };
}

describe('userOnce：放行只能由人当场点', () => {
  it.each([
    ['长期允许规则命中', { rules: [ALLOW_RULE] }, 'workspace-write'],
    ['自主审批模式', { mode: 'autonomous' as const }, 'workspace-write'],
    ['完全访问沙箱', {}, 'danger-full-access'],
  ] as const)('%s 时仍然询问，候选只有允许一次', async (_label, loaded, sandboxMode) => {
    const seen: PermissionRequest[] = [];
    const gate = createApprovalGate({
      guard: () => ({ ...VIOLATION, sandboxMode }),
      policy: policyOf(loaded),
      permission: async (request) => {
        seen.push(request);
        return {
          type: 'permission',
          decision: 'allowed-once',
          candidateId: request.candidates?.[0]?.id ?? 'missing',
        };
      },
    });

    const outcome = await gate.authorize(subjectOf({ sandboxMode }));

    expect(seen).toHaveLength(1);
    expect(seen[0]?.candidates?.map(({ action, scope }) => ({ action, scope }))).toEqual([
      { action: 'allow', scope: 'call' },
    ]);
    expect(seen[0]?.requester).toEqual(REQUESTER);
    // 请求类别原样带进请求：界面据它取标题，不读执行方给的展示名。
    expect(seen[0]?.category).toBe('command');
    expect(outcome).toMatchObject({ decision: 'allowed-once', decisionSource: 'user' });
  });

  it('选更大范围或拒绝候选一律判串台', async () => {
    const gate = createApprovalGate({
      guard: () => VIOLATION,
      policy: policyOf({}),
      permission: async (request) => ({
        type: 'permission',
        decision: 'allowed-once',
        candidateId: `${request.candidates?.[0]?.id.replace(':allow:call', '')}:allow:session`,
      }),
    });

    await expect(gate.authorize(subjectOf())).resolves.toMatchObject({
      decision: 'rejected',
      cause: 'mismatched',
    });
  });

  it('拒绝规则与强制保护照常裁决，不出卡', async () => {
    const permission = vi.fn();
    const deny = { ...ALLOW_RULE, id: 'deny', effect: 'deny' as const };
    const denied = createApprovalGate({
      guard: () => VIOLATION,
      policy: policyOf({ rules: [deny] }),
      permission,
    });
    const kernel = createApprovalGate({
      guard: () => ({ ...VIOLATION, enforcedBy: 'kernel' }),
      policy: policyOf({}),
      permission,
    });

    await expect(denied.authorize(subjectOf())).resolves.toMatchObject({
      decision: 'rejected',
      decisionSource: 'deny-rule',
    });
    await expect(kernel.authorize(subjectOf())).resolves.toMatchObject({
      decision: 'rejected',
      decisionSource: 'hard-protection',
    });
    expect(permission).not.toHaveBeenCalled();
  });

  it('只读执行方申请越界：直接拒绝，不出卡，审计两条都在且带请求方', async () => {
    const permission = vi.fn();
    const { audit, events } = recordingAudit();
    const gate = createApprovalGate({
      guard: () => ({ ...VIOLATION, sandboxMode: 'read-only' }),
      policy: policyOf({}, audit),
      permission,
    });

    const outcome = await gate.authorize(subjectOf({ sandboxMode: 'read-only' }));

    expect(outcome).toMatchObject({ decision: 'rejected', decisionSource: 'mode-policy' });
    expect(permission).not.toHaveBeenCalled();
    expect(events.map((event) => [event.type, event.decision, event.requester])).toEqual([
      ['approval.requested', undefined, { pluginId: REQUESTER.pluginId, name: REQUESTER.name }],
      ['approval.resolved', 'denied', { pluginId: REQUESTER.pluginId, name: REQUESTER.name }],
    ]);
  });

  it('无人值守：判不可用，不出卡', async () => {
    const permission = vi.fn();
    const gate = createApprovalGate({
      guard: () => VIOLATION,
      policy: policyOf({ unattended: true, rules: [ALLOW_RULE] }),
      permission,
    });

    await expect(gate.authorize(subjectOf())).resolves.toMatchObject({
      decision: 'unavailable',
      cause: 'no-channel',
    });
    expect(permission).not.toHaveBeenCalled();
  });

  it('不置位时同一条允许规则照常代放行（对照组）', async () => {
    const permission = vi.fn();
    const gate = createApprovalGate({
      guard: () => VIOLATION,
      policy: policyOf({ rules: [ALLOW_RULE] }),
      permission,
    });

    await expect(gate.authorize(subjectOf({ userOnce: undefined }))).resolves.toMatchObject({
      decision: 'allowed-once',
      decisionSource: 'allow-rule',
    });
    expect(permission).not.toHaveBeenCalled();
  });
});

describe('放行后复核', () => {
  it('复核不通过：改判取消，原裁决保留并追加一条更正', async () => {
    const { audit, events } = recordingAudit();
    const gate = createApprovalGate({
      guard: () => VIOLATION,
      policy: policyOf({}, audit),
      permission: async (request) => ({
        type: 'permission',
        decision: 'allowed-once',
        candidateId: request.candidates?.[0]?.id ?? 'missing',
      }),
      revalidate: () => false,
    });

    const outcome = await gate.authorize(subjectOf());

    expect(outcome).toMatchObject({ decision: 'cancelled', cause: 'aborted' });
    expect(
      events.filter((event) => event.type === 'approval.resolved').map((e) => e.decision),
    ).toEqual(['approved', 'cancelled']);
  });

  it('复核通过或结局本就不是放行：原样返回，不再追加', async () => {
    const revalidate = vi.fn(() => true);
    const gate = createApprovalGate({
      guard: () => VIOLATION,
      policy: policyOf({}),
      permission: async () => ({ type: 'permission', decision: 'cancelled' }),
      revalidate,
    });

    await expect(gate.authorize(subjectOf())).resolves.toMatchObject({ decision: 'cancelled' });
    expect(revalidate).not.toHaveBeenCalled();
  });
});

describe('withdrawn：闸门不再等应答时通知应答方收卡', () => {
  it('超时后中止，且只交给应答方', async () => {
    let context: ApprovalContext | undefined;
    const gate = createApprovalGate({
      guard: () => VIOLATION,
      policy: policyOf({}),
      timer: () => ({ expired: Promise.resolve(), cancel: () => {} }),
      permission: (_request, received) => {
        context = received;
        return new Promise(() => {});
      },
    });

    const outcome = await gate.authorize(subjectOf({ userOnce: undefined }));

    expect(outcome).toMatchObject({ decision: 'rejected', cause: 'timeout' });
    expect(context?.withdrawn?.aborted).toBe(true);
  });

  it('答复之前不中止，答复之后中止', async () => {
    let resolve: ((value: { type: 'permission'; decision: 'cancelled' }) => void) | undefined;
    let context: ApprovalContext | undefined;
    const gate = createApprovalGate({
      guard: () => VIOLATION,
      policy: policyOf({}),
      permission: (_request, received) => {
        context = received;
        return new Promise((done) => {
          resolve = done;
        });
      },
    });

    const pending = gate.authorize(subjectOf());
    await vi.waitFor(() => expect(context).toBeDefined());
    expect(context?.withdrawn?.aborted).toBe(false);
    resolve?.({ type: 'permission', decision: 'cancelled' });
    await pending;

    expect(context?.withdrawn?.aborted).toBe(true);
  });
});
