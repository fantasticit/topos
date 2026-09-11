/**
 * **一次会话内把某个工具整个放行**（匹配器 `tool`，协议次版本 32）。
 *
 * ## 为什么非要这一档
 *
 * 实测数据：995 条真实 `Bash` 调用里，只有 174 条（17.5%）推得出通配模式
 * （`suggestCommandPatterns`）。其余全是带 heredoc、`$(...)`、内嵌 Python 的复合脚本
 * ——它们**本来就推不出安全的模式**，把解析器放宽到把 `$`、反斜杠、重定向统统放行，
 * 覆盖率也只到 22.4%（实测）。
 *
 * 于是这 78% 的调用，用户唯一的持久选项是**按整条命令做哈希**的规则——下一条命令
 * 换一个字节就不匹配。一次会话点 81 次审批就是这么来的。
 *
 * ## 边界在哪儿
 *
 *  - **会话级随任务消失；长期的（工作区级）要先开高风险长期授权**。S18 起初把它
 *    限死在会话作用域，理由是"一条'这个工具永远别问'的规则活得比任何人的记忆都长"；
 *    用户明确要求它能持久（"不能让用户不停审批"）之后，那条限制换成了这道闸
 *    （`assertHighRiskEnabled`），代价换成三样可复核的东西：绑沙箱模式、需要显式
 *    开启那个开关、进「授权规则」列表可停用可撤销。
 *  - **绑沙箱模式**。会话中途换模式（只读 → 完全访问）时，先前那次放行不跟着扩大——
 *    否则用户在只读下点的一次"别再问了"，会在切到完全访问后原样生效。
 *  - **不越过强制拦截**。内核事实上拦下的越界（`hardBlocked`）照旧不问规则。
 */
import { describe, expect, it } from 'vitest';

import { evaluateApprovalPolicy, type ApprovalRule } from '@/security/approval-policy';
import { prepareApprovalPolicy } from '@/security/approval-policy-gate';
import { assertPersistableApprovalRule } from '@/security/approval-store';
import type { ApprovalPolicyRuntime, ApprovalSubject } from '@/security/types';

const COMMAND_TARGET = {
  kind: 'command',
  shell: 'bash',
  cwd: '/ws',
  sandboxMode: 'workspace-write',
  commandHash: 'a'.repeat(64),
} as const;

function toolRule(overrides: Partial<ApprovalRule> = {}): ApprovalRule {
  return {
    id: 'rule-tool',
    effect: 'allow',
    scope: 'session',
    matcher: { kind: 'tool', toolId: 'Bash', sandboxMode: 'workspace-write' },
    enabled: true,
    createdAt: '2026-09-09T00:00:00.000Z',
    ...overrides,
  } as ApprovalRule;
}

function decide(rules: readonly ApprovalRule[], extra: Record<string, unknown> = {}) {
  return evaluateApprovalPolicy({
    mode: 'standard',
    modeSource: 'user-default',
    effect: 'process',
    target: COMMAND_TARGET,
    toolId: 'Bash',
    sandboxMode: 'workspace-write',
    rules,
    unattended: false,
    hardBlocked: false,
    taskPreapproved: false,
    boundaryRequired: true,
    ...extra,
  } as never);
}

describe('会话级的工具放行', () => {
  it('放行之后，同一个工具在同一沙箱模式下不再逐条询问', () => {
    expect(decide([toolRule()]).action).toBe('allow');
  });

  it('换一个工具不受影响', () => {
    expect(decide([toolRule()], { toolId: 'Write' }).action).toBe('prompt');
  });

  /*
   * 切换受限模式时，旧工具授权不能跨模式继承。完全访问由运行模式本身自动裁决。
   */
  it('换一个沙箱模式不受影响', () => {
    expect(decide([toolRule()], { sandboxMode: 'read-only' }).action).toBe('prompt');
    expect(decide([toolRule()], { sandboxMode: 'danger-full-access' })).toMatchObject({
      action: 'allow',
      source: 'mode-policy',
    });
  });

  /*
   * **它答的是"这个工具问得太频"，不是"让这个工具越过边界"。**
   *
   * 路径越界、网络出网、批量删除、配额那几类各自绑着一个**具体资源**——用户为
   * 「别再问我 Write 了」点的一次头，绝不能连"写到工作区外面去"一起放行。
   */
  it('按资源的目标不受这一档影响：路径越界照旧要问', () => {
    const outside = decide(
      [toolRule({ matcher: { kind: 'tool', toolId: 'Write', sandboxMode: 'workspace-write' } })],
      {
        toolId: 'Write',
        effect: 'write',
        target: { kind: 'path', root: '/etc', access: 'write' },
      },
    );

    expect(outside.action).toBe('prompt');
  });

  it('同一档的拒绝规则压过放行', () => {
    const denied = decide([toolRule(), toolRule({ id: 'rule-deny', effect: 'deny' })]);

    expect(denied.action).toBe('deny');
  });

  it('内核事实上拦下的越界照旧不看规则', () => {
    expect(decide([toolRule()], { hardBlocked: true }).action).toBe('deny');
  });
});

describe('工具放行的持久化边界', () => {
  const body = {
    id: 'r1',
    effect: 'allow',
    scope: 'session',
    matcher: { kind: 'tool', toolId: 'Bash', sandboxMode: 'workspace-write' },
    enabled: true,
    createdAt: '2026-09-09T00:00:00.000Z',
  };
  const options = { allowHighRiskPersistentGrants: true, runtimeCriticalRoots: [] };

  it('会话级收得下', () => {
    expect(() => assertPersistableApprovalRule(body as never, options)).not.toThrow();
  });

  /*
   * **S18 那条"只许会话级"的自我限制在这里解除。**
   *
   * 当时的理由是「一条'这个工具永远别问'的规则活得比任何人的记忆都长」。用户明确要求
   * 它能持久（"不能让用户不停审批"），代价换成三样可复核的东西：绑沙箱模式、
   * 需要先开高风险长期授权、进规则列表可停用可撤销。
   */
  it('开了高风险长期授权就收得下工作区级', () => {
    expect(() =>
      assertPersistableApprovalRule({ ...body, scope: 'workspace' } as never, options),
    ).not.toThrow();
  });

  /*
   * **没开那个开关时仍然拒收长期的**。它是这一档唯一的事前闸门——
   * 少了它，这一档就成了"点一下就永远不问"，而用户点它时看到的只有一行文案。
   */
  it('没开高风险长期授权时，长期的一律拒收', () => {
    const strict = { ...options, allowHighRiskPersistentGrants: false };

    expect(() =>
      assertPersistableApprovalRule({ ...body, scope: 'workspace' } as never, strict),
    ).toThrow();
    // 会话级不受这个开关管：它随任务一起消失。
    expect(() => assertPersistableApprovalRule(body as never, strict)).not.toThrow();
  });

  it('完全访问模式下要先启用高风险长期授权', () => {
    const danger = {
      ...body,
      matcher: { kind: 'tool', toolId: 'Bash', sandboxMode: 'danger-full-access' },
    } as never;

    expect(() =>
      assertPersistableApprovalRule(danger, { ...options, allowHighRiskPersistentGrants: false }),
    ).toThrow();
    expect(() => assertPersistableApprovalRule(danger, options)).not.toThrow();
  });
});

describe('候选里给得出这一档', () => {
  const runtime: ApprovalPolicyRuntime = {
    load: async () => ({ mode: 'standard', modeSource: 'user-default', rules: [] }),
  };
  const subject = (extra: Partial<ApprovalSubject> = {}): ApprovalSubject =>
    ({
      callId: 'c1',
      toolName: 'Bash',
      input: { command: 'ls -la' },
      effect: 'process',
      target: COMMAND_TARGET,
      sandboxMode: 'workspace-write',
      // 沙箱边界要求显式批准——真实会话里每一次 Bash 都是这么来的。
      requiresApproval: true,
      ...extra,
    }) as ApprovalSubject;

  it('拿得到工具名与沙箱模式时，多一档「本次任务内不再询问这个工具」', async () => {
    const prepared = await prepareApprovalPolicy(runtime, subject(), undefined, 'ap-1', true);
    const tool = prepared.candidates.filter((one) => one.matcher?.kind === 'tool');

    expect(tool.map((one) => one.scope)).toEqual(['session']);
  });

  /*
   * 开了高风险长期授权之后**多一档长期的**。这是用户要的那一档：
   * 选中一次，同一工作区内这个工具就不再逐条问。
   */
  it('开了高风险长期授权时，再多一档「当前工作区始终不再询问」', async () => {
    const permissive: ApprovalPolicyRuntime = {
      load: async () => ({
        mode: 'standard',
        modeSource: 'user-default',
        rules: [],
        allowHighRiskPersistentGrants: true,
      }),
    };

    const prepared = await prepareApprovalPolicy(permissive, subject(), undefined, 'ap-1', true);
    const tool = prepared.candidates.filter((one) => one.matcher?.kind === 'tool');

    expect(tool.map((one) => one.scope)).toEqual(['session', 'workspace']);
    expect(tool.every((one) => one.action === 'allow')).toBe(true);
  });

  /*
   * **拿不到沙箱模式就不给这一档**（fail-closed）：缺省一个模式等于替用户假定边界，
   * 而这一档的全部安全性就建在那个模式上。
   */
  it('没有沙箱模式时一档都不给', async () => {
    const prepared = await prepareApprovalPolicy(
      runtime,
      subject({ sandboxMode: undefined }),
      undefined,
      'ap-1',
      true,
    );

    expect(prepared.candidates.some((one) => one.matcher?.kind === 'tool')).toBe(false);
  });
});
