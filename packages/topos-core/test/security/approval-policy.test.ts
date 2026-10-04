import { describe, expect, it } from 'vitest';

import {
  evaluateApprovalPolicy,
  matchesApprovalTarget,
  type ApprovalRule,
} from '@/security/approval-policy';

const TARGET = {
  kind: 'path',
  root: 'C:\\workspace\\reports',
  access: 'write',
} as const;

function rule(
  id: string,
  effect: ApprovalRule['effect'],
  scope: ApprovalRule['scope'],
): ApprovalRule {
  return {
    id,
    effect,
    scope,
    matcher: TARGET,
    enabled: true,
    createdAt: '2026-09-04T00:00:00.000Z',
  };
}

describe('security/approval-policy', () => {
  it('强制保护先于规则且不能被自主模式放行', () => {
    const result = evaluateApprovalPolicy({
      mode: 'autonomous',
      modeSource: 'user-default',
      effect: 'destructive',
      target: TARGET,
      rules: [rule('allow-user', 'allow', 'user'), rule('deny-user', 'deny', 'user')],
      unattended: true,
      hardBlocked: true,
      taskPreapproved: true,
    });

    expect(result.action).toBe('deny');
    expect(result.source).toBe('hard-protection');
    expect(result.matchedRuleId).toBeUndefined();
  });

  it('任意范围的拒绝规则优先于所有允许规则', () => {
    const result = evaluateApprovalPolicy({
      mode: 'autonomous',
      modeSource: 'workspace-override',
      effect: 'write',
      target: TARGET,
      rules: [
        rule('allow-user', 'allow', 'user'),
        rule('allow-workspace', 'allow', 'workspace'),
        rule('allow-session', 'allow', 'session'),
        rule('deny-user', 'deny', 'user'),
      ],
      unattended: false,
      hardBlocked: false,
      taskPreapproved: false,
    });

    expect(result).toEqual({
      action: 'deny',
      source: 'deny-rule',
      matchedRuleId: 'deny-user',
      matchedRuleScope: 'user',
      mode: 'autonomous',
      modeSource: 'workspace-override',
    });
  });

  it('标准模式放行普通读取，但缺少实际运行模式时不能仅靠目标声明免审批', () => {
    const base = {
      mode: 'standard',
      modeSource: 'user-default',
      rules: [],
      unattended: false,
      hardBlocked: false,
      taskPreapproved: false,
      boundaryRequired: false,
    } as const;
    const read = evaluateApprovalPolicy({ ...base, effect: 'read', target: TARGET });
    const boundaryRead = evaluateApprovalPolicy({
      ...base,
      effect: 'read',
      target: TARGET,
      boundaryRequired: true,
    });
    const command = evaluateApprovalPolicy({
      ...base,
      effect: 'process',
      target: {
        kind: 'command',
        shell: 'powershell',
        cwd: 'C:\\workspace',
        sandboxMode: 'danger-full-access',
        commandHash: 'a'.repeat(64),
      },
    });

    expect(read.action).toBe('allow');
    expect(boundaryRead.action).toBe('prompt');
    expect(command.action).toBe('prompt');
    expect(command.source).toBe('mode-policy');
  });

  it('严格模式仅让纯读取直接执行，其余副作用均要求审批', () => {
    const base = {
      mode: 'strict',
      modeSource: 'workspace-override',
      target: TARGET,
      rules: [],
      unattended: false,
      hardBlocked: false,
      taskPreapproved: false,
    } as const;

    expect(evaluateApprovalPolicy({ ...base, effect: 'read' }).action).toBe('allow');
    expect(evaluateApprovalPolicy({ ...base, effect: 'write' }).action).toBe('prompt');
    expect(evaluateApprovalPolicy({ ...base, effect: 'unknown' }).action).toBe('prompt');
  });

  it('文件规则按真实路径段匹配，不能越过同名前缀边界', () => {
    const matcher = {
      kind: 'path',
      root: 'C:\\Workspace\\reports\\',
      access: 'write',
    } as const;

    expect(
      matchesApprovalTarget(matcher, {
        kind: 'path',
        root: 'c:/workspace/reports/2026/q3.csv',
        access: 'write',
      }),
    ).toBe(true);
    expect(
      matchesApprovalTarget(matcher, {
        kind: 'path',
        root: 'c:/workspace/reports-backup/q3.csv',
        access: 'write',
      }),
    ).toBe(false);
  });

  it('Shell 规则只匹配同一壳、工作目录、沙箱模式和精确命令指纹', () => {
    const matcher = {
      kind: 'command',
      shell: 'powershell',
      cwd: 'C:\\Workspace',
      sandboxMode: 'danger-full-access',
      commandHash: '1'.repeat(64),
    } as const;
    const sameCall = {
      commandHash: '1'.repeat(64),
      sandboxMode: 'danger-full-access',
      cwd: 'c:/workspace/',
      shell: 'powershell',
      kind: 'command',
    } as const;

    expect(matchesApprovalTarget(matcher, sameCall)).toBe(true);
    expect(matchesApprovalTarget(matcher, { ...sameCall, cwd: 'c:/workspace/other' })).toBe(false);
    expect(matchesApprovalTarget(matcher, { ...sameCall, commandHash: '2'.repeat(64) })).toBe(
      false,
    );
  });

  it('外部服务规则可覆盖服务内工具，但配置摘要变化后立即失效', () => {
    const serviceRule = {
      kind: 'external-tool',
      provider: 'fixture-provider',
      configDigest: 'digest-1',
    } as const;
    const toolCall = {
      kind: 'external-tool',
      provider: 'fixture-provider',
      tool: 'documents.search',
      configDigest: 'digest-1',
    } as const;

    expect(matchesApprovalTarget(serviceRule, toolCall)).toBe(true);
    expect(matchesApprovalTarget(serviceRule, { ...toolCall, configDigest: 'digest-2' })).toBe(
      false,
    );
    expect(matchesApprovalTarget({ ...serviceRule, tool: 'files.read' }, toolCall)).toBe(false);
  });

  it('网络、批量删除、配额和未知工具分别按结构化上限或完整指纹匹配', () => {
    expect(
      matchesApprovalTarget(
        { kind: 'network', protocol: 'HTTPS', host: 'API.TEST', port: 443 },
        { kind: 'network', protocol: 'https', host: 'api.test', port: 443 },
      ),
    ).toBe(true);
    expect(
      matchesApprovalTarget(
        { kind: 'bulk-delete', root: 'C:\\workspace\\tmp', maxCount: 20 },
        { kind: 'bulk-delete', root: 'c:/workspace/tmp', maxCount: 12 },
      ),
    ).toBe(true);
    expect(
      matchesApprovalTarget(
        { kind: 'quota', resource: 'tokens', max: 10_000 },
        { kind: 'quota', resource: 'tokens', max: 10_001 },
      ),
    ).toBe(false);
    expect(
      matchesApprovalTarget(
        { kind: 'exact-call', toolId: 'plugin.write', inputHash: 'hash-1' },
        { kind: 'exact-call', toolId: 'plugin.write', inputHash: 'hash-2' },
      ),
    ).toBe(false);
  });
});
