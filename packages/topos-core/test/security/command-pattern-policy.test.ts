import { describe, expect, it } from 'vitest';
import { evaluateApprovalPolicy, type ApprovalRule } from '@/security/approval-policy';
import { approvalCommandDigest } from '@/security/approval-policy-gate';

const ENVIRONMENT = {
  shell: 'powershell',
  cwd: 'C:/project',
  sandboxMode: 'danger-full-access',
} as const;
function rule(
  id: string,
  patterns: string[],
  effect: 'allow' | 'deny' = 'allow',
): ApprovalRule & {
  matcher: Extract<ApprovalRule['matcher'], { kind: 'command-pattern' }>;
} {
  return {
    id,
    enabled: true,
    scope: 'workspace',
    effect,
    createdAt: '2026-09-05T00:00:00Z',
    matcher: { kind: 'command-pattern', ...ENVIRONMENT, patterns },
  };
}
function evaluate(
  command: string,
  rules: ApprovalRule[],
  shell: 'bash' | 'powershell' = 'powershell',
) {
  return evaluateApprovalPolicy({
    mode: 'standard',
    modeSource: 'user-default',
    effect: 'process',
    target: { kind: 'command', ...ENVIRONMENT, shell, commandHash: approvalCommandDigest(command) },
    command,
    rules,
    unattended: false,
    hardBlocked: false,
    taskPreapproved: false,
  });
}

describe('通配规则的实际审批裁决', () => {
  it.each([
    'jobs -x rm secret',
    "test -v 'BASH_VERSINFO[$(rm secret)]'",
    'coproc rm secret',
    "declare -a 'a[$(rm secret)]=1'",
    "let 'a[$(rm secret)]=1'",
    "printf -v 'a[$(rm secret)]' value",
    "mapfile -C 'rm secret'",
    'time rm secret',
    "builtin eval 'rm secret'",
    "bash.exe -c 'rm secret'",
    "python3.12 -c 'print(1)'",
    "node.exe -e 'process.exit()'",
  ])('包装命令不能绕过拒绝范围：%s', (command) => {
    expect(evaluate(command, [rule('deny', ['rm *'], 'deny')]).source).toBe('deny-rule');
    const denied = rule('deny', ['rm *'], 'deny');
    expect(
      evaluate(command, [{ ...denied, matcher: { ...denied.matcher, shell: 'bash' } }], 'bash')
        .source,
    ).toBe('deny-rule');
  });
  it('PowerShell 停止解析标记不能利用未闭合引号隐藏后续行', () => {
    const command = 'Write-Output --% "safe\nRemove-Item secret\nWrite-Output --% "safe';
    expect(
      evaluate(command, [
        rule('output', ['Write-Output *']),
        rule('deny', ['Remove-Item *'], 'deny'),
      ]).source,
    ).toBe('deny-rule');
  });
  it('PowerShell 弯引号不能将另一个子命令藏入 ASCII 引号范围', () => {
    const command = 'Write-Output "safe”; Remove-Item b; Write-Output “safe"';
    expect(
      evaluate(command, [
        rule('output', ['Write-Output *']),
        rule('deny', ['Remove-Item *'], 'deny'),
      ]).source,
    ).toBe('deny-rule');
    expect(evaluate(command, [rule('output', ['Write-Output *'])]).action).toBe('prompt');
  });
  it('参数变化与 PowerShell 大小写不会重复询问，命令名边界不扩大', () => {
    const rules = [rule('read', ['Get-Content *'])];
    expect(evaluate('get-content b -Encoding UTF8', rules).source).toBe('allow-rule');
    expect(evaluate('Get-Content', rules).action).toBe('allow');
    expect(evaluate('Get-ContentOther b', rules).action).toBe('prompt');
  });
  it('多个规则可共同覆盖复合调用，任一遗漏重新审批，记录全部实际命中', () => {
    const rules = [rule('read', ['Get-Content *']), rule('select', ['Select-Object *'])];
    expect(evaluate('Get-Content a | Select-Object Name', rules).matchedRuleIds).toEqual([
      'read',
      'select',
    ]);
    expect(evaluate('Get-Content a; Remove-Item b', rules).action).toBe('prompt');
    expect(evaluate('Get-Content a', [{ ...rules[0]!, enabled: false }]).action).toBe('prompt');
  });
  it('任意子命令的拒绝压过精确允许，不可用无法解析的命令绕过拒绝', () => {
    const command = 'Get-Content a; Remove-Item b';
    const exact: ApprovalRule = {
      ...rule('exact', []),
      matcher: { kind: 'command', ...ENVIRONMENT, commandHash: approvalCommandDigest(command) },
    };
    expect(evaluate(command, [exact, rule('deny', ['Remove-Item *'], 'deny')]).source).toBe(
      'deny-rule',
    );
    expect(
      evaluate('Get-Content $(Remove-Item b)', [rule('deny', ['Remove-Item *'], 'deny')]).source,
    ).toBe('deny-rule');
    expect(
      evaluate('Get-Content $(Write-Output a)', [rule('read', ['Get-Content *'])]).action,
    ).toBe('prompt');
  });
  it('执行环境必须一致', () => {
    const base = rule('read', ['Get-Content *']);
    for (const matcher of [
      { ...base.matcher, cwd: 'C:/other' },
      { ...base.matcher, shell: 'bash' as const },
      { ...base.matcher, sandboxMode: 'read-only' as const },
    ]) {
      expect(evaluate('Get-Content a', [{ ...base, matcher }]).action).toBe('prompt');
    }
  });
  it('PowerShell 只忽略命令词大小写，外部程序参数不能被折叠扩大允许范围', () => {
    const rules = [rule('delete-merged', ['git branch -d *'])];
    expect(evaluate('GIT branch -d merged', rules).source).toBe('allow-rule');
    expect(evaluate('git branch -D unmerged', rules).action).toBe('prompt');
    expect(
      evaluate('git branch -D unmerged', [rule('deny-force', ['git branch -D *'], 'deny')]).source,
    ).toBe('deny-rule');
  });
});
