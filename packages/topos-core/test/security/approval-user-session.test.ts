/**
 * **人工当场放行时可选「本次任务期间」（`ApprovalSubject.userSessionGrant`）。**
 *
 * 断言落在候选集合、请求帧的单次标记、应答方是否被叫到与结局的实际范围上：
 *  - 目标稳定（命令、路径等）时多一档同一目标的会话级允许；逐次入参摘要的目标不给；
 *  - 用户在本会话当场选过的会话级规则命中即放行、不出卡；长期规则与自主模式仍不代放行；
 *  - 只读执行方仍直接拒绝。
 */
import { describe, expect, it, vi } from 'vitest';

import { createApprovalGate } from '@/security/approval.js';
import { approvalCommandDigest } from '@/security/approval-policy-gate.js';
import type {
  ApprovalPolicyRuntime,
  ApprovalSubject,
  LoadedApprovalPolicy,
} from '@/security/types.js';
import type { BoundaryViolation, PermissionRequest } from '@/protocol/requests.js';
import type { ApprovalRule } from '@/protocol/security.js';

const COMMAND = 'pnpm test';
const VIOLATION: BoundaryViolation = {
  kind: 'command.exact',
  shell: 'bash',
  command: COMMAND,
  cwd: '/ws',
  sandboxMode: 'workspace-write',
};
const TARGET = {
  kind: 'command' as const,
  shell: 'bash' as const,
  cwd: '/ws',
  sandboxMode: 'workspace-write' as const,
  commandHash: approvalCommandDigest(COMMAND),
};

function subjectOf(overrides: Partial<ApprovalSubject> = {}): ApprovalSubject {
  return {
    callId: 'native-1',
    toolName: '示例工具甲',
    input: { command: COMMAND },
    sandboxMode: 'workspace-write',
    category: 'command',
    userOnce: true,
    userSessionGrant: true,
    ...overrides,
  };
}

function ruleOf(scope: ApprovalRule['scope']): ApprovalRule {
  return {
    id: `${scope}-allow`,
    scope,
    effect: 'allow',
    enabled: true,
    createdAt: '2026-12-01T00:00:00Z',
    matcher: TARGET,
  };
}

function policyOf(
  loaded: Partial<LoadedApprovalPolicy>,
  extra: Partial<ApprovalPolicyRuntime> = {},
): ApprovalPolicyRuntime {
  return {
    load: async () => ({ mode: 'standard', modeSource: 'user-default', rules: [], ...loaded }),
    ...extra,
  };
}

function answering(pick: (request: PermissionRequest) => string | undefined) {
  const seen: PermissionRequest[] = [];
  const permission = vi.fn(async (request: PermissionRequest) => {
    seen.push(request);
    return {
      type: 'permission' as const,
      decision: 'allowed-once' as const,
      candidateId: pick(request) ?? 'missing',
    };
  });
  return { seen, permission };
}

const scopes = (request: PermissionRequest | undefined) =>
  request?.candidates?.map(({ action, scope, matcher }) => ({ action, scope, matcher }));

describe('userSessionGrant：人工放行可选本次任务期间', () => {
  it('稳定目标：候选是允许一次与同一目标的本次任务期间，请求帧不再标单次', async () => {
    const { seen, permission } = answering((request) => request.candidates?.[0]?.id);
    const gate = createApprovalGate({ guard: () => VIOLATION, policy: policyOf({}), permission });

    await gate.authorize(subjectOf());

    expect(scopes(seen[0])).toEqual([
      { action: 'allow', scope: 'call', matcher: TARGET },
      { action: 'allow', scope: 'session', matcher: TARGET },
    ]);
    expect(seen[0]?.userOnce).toBeUndefined();
  });

  it('逐次入参摘要的目标：只有允许一次，请求帧仍标单次', async () => {
    const { seen, permission } = answering((request) => request.candidates?.[0]?.id);
    const gate = createApprovalGate({
      guard: () => ({ kind: 'tool.side-effect', tool: '示例工具甲', effect: 'write' }),
      policy: policyOf({}),
      permission,
    });

    await gate.authorize(subjectOf({ input: { itemId: 'item-1' }, category: 'file-write' }));

    expect(scopes(seen[0])?.map(({ scope }) => scope)).toEqual(['call']);
    expect(seen[0]?.userOnce).toBe(true);
  });

  it('选本次任务期间：经宿主保存会话级规则，结局的实际范围是本会话', async () => {
    const prepareSelection = vi.fn(async () => ({
      ruleId: 'saved-session-rule',
      publish: async () => undefined,
      rollback: async () => undefined,
    }));
    const { permission } = answering(
      (request) => request.candidates?.find((candidate) => candidate.scope === 'session')?.id,
    );
    const gate = createApprovalGate({
      guard: () => VIOLATION,
      policy: policyOf({}, { prepareSelection }),
      permission,
    });

    const outcome = await gate.authorize(subjectOf());

    expect(outcome).toMatchObject({
      decision: 'allowed-once',
      decisionSource: 'user',
      actualScope: 'session',
      grantedMatcher: TARGET,
    });
    expect(prepareSelection).toHaveBeenCalledTimes(1);
  });

  it('本会话规则命中：直接放行、不出卡，来源记允许规则、范围记本会话', async () => {
    const { permission } = answering(() => undefined);
    const gate = createApprovalGate({
      guard: () => VIOLATION,
      policy: policyOf({ rules: [ruleOf('session')] }),
      permission,
    });

    await expect(gate.authorize(subjectOf())).resolves.toMatchObject({
      decision: 'allowed-once',
      decisionSource: 'allow-rule',
      matchedRuleId: 'session-allow',
      actualScope: 'session',
    });
    expect(permission).not.toHaveBeenCalled();
  });

  it.each([
    ['工作区长期规则', { rules: [ruleOf('workspace')] }],
    ['自主审批模式', { mode: 'autonomous' as const }],
  ] as const)('%s 仍不代放行，照常出卡', async (_label, loaded) => {
    const { seen, permission } = answering((request) => request.candidates?.[0]?.id);
    const gate = createApprovalGate({
      guard: () => VIOLATION,
      policy: policyOf(loaded),
      permission,
    });

    await gate.authorize(subjectOf());

    expect(seen).toHaveLength(1);
  });

  it('不带 userSessionGrant 时本会话规则也不代放行（对照组）', async () => {
    const { seen, permission } = answering((request) => request.candidates?.[0]?.id);
    const gate = createApprovalGate({
      guard: () => VIOLATION,
      policy: policyOf({ rules: [ruleOf('session')] }),
      permission,
    });

    await gate.authorize(subjectOf({ userSessionGrant: undefined }));

    expect(seen).toHaveLength(1);
    expect(scopes(seen[0])?.map(({ scope }) => scope)).toEqual(['call']);
  });

  it('只读执行方：本会话规则在也直接拒绝，不出卡', async () => {
    const { permission } = answering(() => undefined);
    const gate = createApprovalGate({
      guard: () => ({ ...VIOLATION, sandboxMode: 'read-only' }),
      policy: policyOf({ rules: [ruleOf('session')] }),
      permission,
    });

    await expect(gate.authorize(subjectOf({ sandboxMode: 'read-only' }))).resolves.toMatchObject({
      decision: 'rejected',
      decisionSource: 'mode-policy',
    });
    expect(permission).not.toHaveBeenCalled();
  });
});
