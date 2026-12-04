/**
 * **工具声明侧的单次放行（`userOnceOf`）与操作说明（`actionOf`）。**
 *
 * 判据落在三处：应答方有没有被叫到、收到的请求长什么样、工具到底跑没跑（`fakeTool.inputs`）。
 *  - 置位的调用在自主模式、完全访问、已有长期允许规则时都仍要人当场点，候选只有「允许一次」；
 *  - 只读沙箱直接拒，无人值守判无通道，任务预批准不代放行；
 *  - 置位而细化后的副作用是只读（或未声明）时不执行——否则闸门会按「未穿越边界」静默放行；
 *  - 两个方法抛错一律不执行；
 *  - 操作说明折成单行、截到上限，进请求与中央审计。
 *
 * 每条「置位后仍询问 / 仍拒绝」都配一条同场景不置位的对照，证明是置位本身改变了结局。
 */
import { describe, expect, it, vi } from 'vitest';

import { dispatchToolCalls } from '@/loop/pipeline';
import type { PermissionRequest } from '@/protocol/requests';
import type { SecurityAuditEvent } from '@/protocol/security';
import { createApprovalGate, parseUnattendedPreapproval } from '@/security/approval';
import { createApprovalAuditRuntime } from '@/security/approval-audit';
import type { SecurityAuditStore } from '@/security/security-audit';
import type { ApprovalOutcome, LoadedApprovalPolicy } from '@/security/types';
import type { SessionLog } from '@/session/log';
import type { SandboxMode } from '@/exec/index';
import type { ToolSecurityDeclaration } from '@/tools/types';
import { fakeTool, makeLoopFixture } from '@/../test/loop/support';

const TOOL = 'example_a';
const TITLE = '示例工具甲';

interface Scenario {
  readonly security: ToolSecurityDeclaration;
  readonly loaded?: Partial<LoadedApprovalPolicy>;
  readonly sandboxMode?: SandboxMode;
  /** 不给应答方即无人值守。 */
  readonly attended?: boolean;
  readonly preapproved?: boolean;
  /** 闸门不带审批策略（`ApprovalGateOptions.policy` 缺省）。 */
  readonly withoutPolicy?: boolean;
}

interface Dispatched {
  readonly requests: readonly PermissionRequest[];
  readonly ran: number;
  readonly approval: ApprovalOutcome | undefined;
  readonly audit: readonly SecurityAuditEvent[];
}

function recordingAudit() {
  const events: SecurityAuditEvent[] = [];
  let id = 0;
  const audit = createApprovalAuditRuntime({
    audit: {
      append: vi.fn(async (event: SecurityAuditEvent) => void events.push(event)),
    } as unknown as SecurityAuditStore,
    session: { sessionId: 's', append: vi.fn().mockResolvedValue([]) } as unknown as SessionLog,
    workspaceId: 'w',
    ids: () => `audit-${(id += 1)}`,
  });
  return { audit, events };
}

async function dispatched(scenario: Scenario): Promise<Dispatched> {
  const fixture = await makeLoopFixture([]);
  try {
    const requests: PermissionRequest[] = [];
    const { audit, events } = recordingAudit();
    const gate = createApprovalGate({
      ...(scenario.withoutPolicy === true
        ? {}
        : {
            policy: {
              load: async () => ({
                mode: 'standard' as const,
                modeSource: 'user-default' as const,
                rules: [],
                ...scenario.loaded,
              }),
              audit,
            },
          }),
      ...(scenario.preapproved === true
        ? {
            preapproval: parseUnattendedPreapproval({
              approvedMode: 'workspace-write',
              allowedViolations: ['tool.side-effect', 'tool.unknown-side-effect'],
            }),
          }
        : {}),
      ...(scenario.attended === false
        ? {}
        : {
            permission: async (request: PermissionRequest) => {
              requests.push(request);
              return {
                type: 'permission' as const,
                decision: 'allowed-once' as const,
                candidateId: request.candidates?.[0]?.id ?? 'missing',
              };
            },
          }),
    });
    const tool = fakeTool({ name: TOOL });
    const context =
      scenario.sandboxMode === undefined
        ? fixture.toolContext
        : {
            ...fixture.toolContext,
            policy: { ...fixture.toolContext.policy, mode: scenario.sandboxMode },
          };
    const [outcome] = await dispatchToolCalls([{ callId: 'c1', name: TOOL, input: { n: 1 } }], {
      runId: 'run',
      context,
      gate,
      events: fixture.sink,
      tools: [
        {
          ...tool,
          uiPresentation: { title: TITLE, tone: 'neutral', icon: 'tool' },
          security: scenario.security,
        },
      ],
    });
    return { requests, ran: tool.inputs.length, approval: outcome?.approval, audit: events };
  } finally {
    await fixture.cleanup();
  }
}

const once = (value: boolean | undefined): ToolSecurityDeclaration => ({
  effect: 'external',
  userOnceOf: () => value,
});

const WORKSPACE_TOOL_RULE = {
  id: 'standing',
  scope: 'workspace' as const,
  effect: 'allow' as const,
  enabled: true,
  createdAt: '2026-12-01T00:00:00Z',
  matcher: { kind: 'tool' as const, toolId: TOOL, sandboxMode: 'workspace-write' as const },
};

describe('userOnceOf：只认人工当场的单次放行', () => {
  it('自主模式下置位 → 询问一次，候选只有允许一次；允许后执行一次', async () => {
    const result = await dispatched({ security: once(true), loaded: { mode: 'autonomous' } });

    expect(result.requests).toHaveLength(1);
    expect(result.requests[0]?.candidates?.map(({ action, scope }) => ({ action, scope }))).toEqual(
      [{ action: 'allow', scope: 'call' }],
    );
    expect(result.ran).toBe(1);
  });

  it('自主模式下不置位 → 不询问，直接执行', async () => {
    const result = await dispatched({ security: once(false), loaded: { mode: 'autonomous' } });

    expect(result.requests).toHaveLength(0);
    expect(result.ran).toBe(1);
  });

  it.each([true, false])('完全访问沙箱：置位 %s', async (value) => {
    const result = await dispatched({ security: once(value), sandboxMode: 'danger-full-access' });

    expect(result.requests).toHaveLength(value ? 1 : 0);
    expect(result.ran).toBe(1);
  });

  it.each([true, false])('已有匹配的工作区允许规则：置位 %s', async (value) => {
    const result = await dispatched({
      security: once(value),
      loaded: { rules: [WORKSPACE_TOOL_RULE] },
    });

    expect(result.requests).toHaveLength(value ? 1 : 0);
    expect(result.ran).toBe(1);
  });

  it('只读沙箱：置位的调用直接拒，不询问也不执行', async () => {
    const result = await dispatched({ security: once(true), sandboxMode: 'read-only' });

    expect(result.requests).toHaveLength(0);
    expect(result.ran).toBe(0);
    expect(result.approval).toMatchObject({ decision: 'rejected', decisionSource: 'mode-policy' });
  });

  it.each([
    [true, 0],
    [false, 1],
  ] as const)('无人值守且带预批准：置位 %s → 执行 %i 次', async (value, ran) => {
    const result = await dispatched({
      security: once(value),
      attended: false,
      preapproved: true,
      loaded: { unattended: true, taskPreapproved: true },
    });

    expect(result.ran).toBe(ran);
    if (value) {
      expect(result.approval).toMatchObject({
        decision: 'unavailable',
        decisionSource: 'no-channel',
      });
    }
  });

  it.each([
    [
      '细化后的副作用是只读',
      { effect: 'external', effectOf: () => 'read', userOnceOf: () => true },
    ],
    ['声明的副作用是只读', { effect: 'read', userOnceOf: () => true }],
    ['副作用未声明', { userOnceOf: () => true } as unknown as ToolSecurityDeclaration],
  ] as const)('%s 而置位 → 不询问也不执行', async (_label, security) => {
    const result = await dispatched({ security: security as ToolSecurityDeclaration });

    expect(result.requests).toHaveLength(0);
    expect(result.ran).toBe(0);
  });

  /*
   * 闸门不带审批策略时，置位的写类调用没有越界，曾按「未穿越边界」静默放行。
   * 封口：置位本身就是需要当场经用户的边界——出卡问一次，无应答通道判不可用。
   */
  it.each([true, false])('闸门不带审批策略：置位 %s', async (value) => {
    const result = await dispatched({ security: once(value), withoutPolicy: true });

    expect(result.requests).toHaveLength(value ? 1 : 0);
    expect(result.requests[0]?.userOnce).toBe(value ? true : undefined);
    expect(result.ran).toBe(1);
    expect(result.approval?.cause).toBe(value ? 'answered' : 'not-required');
  });

  it.each([
    [true, 0],
    [false, 1],
  ] as const)('闸门不带审批策略且无人值守：置位 %s → 执行 %i 次', async (value, ran) => {
    const result = await dispatched({
      security: once(value),
      withoutPolicy: true,
      attended: false,
    });

    expect(result.requests).toHaveLength(0);
    expect(result.ran).toBe(ran);
    if (value) {
      expect(result.approval).toMatchObject({ decision: 'unavailable', cause: 'no-channel' });
    }
  });

  /*
   * 封口结局不带裁决来源，链外的预批准曾把它改判为放行；单次放行与有策略时一样不认任务预批准。
   * 预批准允许两类工具副作用越界：`external` 补出 `tool.side-effect`，`unknown` 补出
   * `tool.unknown-side-effect`。
   */
  it.each([
    ['external', true, 0],
    ['external', false, 1],
    ['unknown', true, 0],
    ['unknown', false, 1],
  ] as const)(
    '闸门不带审批策略、无人值守且预批准允许该越界：副作用 %s、置位 %s → 执行 %i 次',
    async (effect, value, ran) => {
      const result = await dispatched({
        security: { effect, userOnceOf: () => value },
        withoutPolicy: true,
        attended: false,
        preapproved: true,
      });

      expect(result.requests).toHaveLength(0);
      expect(result.ran).toBe(ran);
      if (value) {
        expect(result.approval).toMatchObject({ decision: 'unavailable', cause: 'no-channel' });
      }
    },
  );

  it.each(['external', 'unknown'] as const)(
    '闸门不带审批策略、有人值守且预批准允许该越界：副作用 %s、置位 → 出卡一次',
    async (effect) => {
      const result = await dispatched({
        security: { effect, userOnceOf: () => true },
        withoutPolicy: true,
        preapproved: true,
      });

      expect(result.requests).toHaveLength(1);
      expect(result.requests[0]?.userOnce).toBe(true);
      expect(result.ran).toBe(1);
      expect(result.approval?.cause).toBe('answered');
    },
  );

  it.each([
    [
      'userOnceOf',
      {
        effect: 'external',
        userOnceOf: () => {
          throw new Error('炸了');
        },
      },
    ],
    [
      'actionOf',
      {
        effect: 'external',
        actionOf: () => {
          throw new Error('炸了');
        },
      },
    ],
  ] as const)('%s 抛错 → 不询问也不执行', async (_label, security) => {
    const result = await dispatched({
      security: security as ToolSecurityDeclaration,
      loaded: { mode: 'autonomous' },
    });

    expect(result.requests).toHaveLength(0);
    expect(result.ran).toBe(0);
  });
});

describe('请求与审计带上单次放行、操作说明与工具展示名', () => {
  it('请求带 userOnce、toolTitle 与 action；中央审计的请求记录带 action', async () => {
    const result = await dispatched({
      security: { effect: 'external', userOnceOf: () => true, actionOf: () => '处理条目 7' },
    });

    expect(result.requests[0]).toMatchObject({
      userOnce: true,
      toolTitle: TITLE,
      action: '处理条目 7',
    });
    const requested = result.audit.find((event) => event.type === 'approval.requested');
    expect(requested?.action).toBe('处理条目 7');
  });

  it('不置位的请求没有 userOnce；不声明 actionOf 的请求与审计都没有 action', async () => {
    const result = await dispatched({ security: { effect: 'external' } });

    expect(result.requests[0]).not.toHaveProperty('userOnce');
    expect(result.requests[0]).not.toHaveProperty('action');
    expect(result.requests[0]?.toolTitle).toBe(TITLE);
    const requested = result.audit.find((event) => event.type === 'approval.requested');
    expect(requested).not.toHaveProperty('action');
  });

  it('操作说明换行折成空格、首尾空白去掉、超过 120 字符截断', async () => {
    const long = `  第一行\r\n\n第二行${'甲'.repeat(200)}  `;
    const result = await dispatched({ security: { effect: 'external', actionOf: () => long } });

    const expected = `第一行 第二行${'甲'.repeat(200)}`.slice(0, 120);
    expect(result.requests[0]?.action).toBe(expected);
    expect(result.audit.find((event) => event.type === 'approval.requested')?.action).toBe(
      expected,
    );
  });

  it('操作说明只剩空白时不带 action', async () => {
    const result = await dispatched({ security: { effect: 'external', actionOf: () => ' \n ' } });

    expect(result.requests[0]).not.toHaveProperty('action');
  });
});
