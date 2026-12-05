/**
 * **不带模型的工具运行时：执行一件工具走的是主循环那一条链。**
 *
 * 判据都落在「走了闸门」与「绕过闸门」分得开的地方：未获批时工具的执行次数、拒绝与取消的结局、
 * 应答方收到的撤回、审计上的执行记录、执行前拦截点。夹具是中性的示例工具甲 / 乙。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { createToolRuntime, toolRuntimeRefusal, type ToolRuntimeConfig } from '@/composition/index';
import { TOOLS_PRE_EXECUTE, type ToolPreDecision } from '@/loop/events';
import type { PermissionRequest } from '@/protocol/requests';
import type { ApprovalContext, ApprovalPolicyRuntime } from '@/security/types';
import type { AgentFixture } from '@/testing/index';
import { makeAgentFixture } from '@/testing/index';
import type { Tool, ToolResult } from '@/tools/types';

let fixture: AgentFixture | undefined;
afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

interface Probe {
  readonly tool: Tool;
  readonly inputs: unknown[];
}

function probeTool(name: string, effect: 'read' | 'external' = 'external'): Probe {
  const inputs: unknown[] = [];
  return {
    inputs,
    tool: {
      name,
      description: name,
      inputSchema: { type: 'object', properties: {} },
      security: { effect },
      execute: async (input): Promise<ToolResult> => {
        inputs.push(input);
        return { ok: true, output: '完成' };
      },
    },
  };
}

interface Asked {
  readonly request: PermissionRequest;
  readonly context: ApprovalContext;
}

type Answer = (asked: Asked) => Promise<unknown> | unknown;

function policyOf(executions: unknown[] = []): ApprovalPolicyRuntime {
  const granted = new Set<string>();
  return {
    load: async () => ({
      mode: 'standard',
      modeSource: 'user-default',
      rules: [...granted].map((toolId) => ({
        id: `rule-${toolId}`,
        scope: 'session' as const,
        effect: 'allow' as const,
        enabled: true,
        createdAt: '2026-12-01T00:00:00Z',
        matcher: { kind: 'tool' as const, toolId, sandboxMode: 'workspace-write' as const },
      })),
    }),
    prepareSelection: async (candidate) => ({
      ruleId: 'granted',
      publish: async () => {
        if (candidate.matcher?.kind === 'tool') {
          granted.add(candidate.matcher.toolId);
        }
      },
    }),
    audit: {
      requested: async () => 'audit-1',
      resolved: async () => undefined,
      execution: async (_approval, result) => {
        executions.push(result);
      },
    },
  };
}

const allowOnce: Answer = ({ request }) => ({
  type: 'permission',
  decision: 'allowed-once',
  candidateId: request.candidates?.find((one) => one.action === 'allow' && one.scope === 'call')
    ?.id,
});

async function runtimeOf(
  tools: readonly Tool[],
  answer: Answer,
  extra: Partial<ToolRuntimeConfig> = {},
) {
  fixture = await makeAgentFixture({ attempts: [] });
  const asked: Asked[] = [];
  const runtime = createToolRuntime(fixture.run, {
    requiredEnforcement: 'full',
    deploymentMode: 'workspace-write',
    tools: [...tools],
    approvalPolicy: policyOf(),
    permission: async (request, context) => {
      asked.push({ request, context });
      return (await answer({ request, context })) as never;
    },
    ...extra,
  });
  return { runtime, asked, fixture };
}

const never = new AbortController().signal;

describe('审批闸门在链路上', () => {
  it('应答方回拒绝：工具一次都不执行，结局是拒绝', async () => {
    const probe = probeTool('example_a');
    const { runtime, asked } = await runtimeOf([probe.tool], () => ({
      type: 'permission',
      decision: 'rejected',
    }));

    const outcome = await runtime.call(
      { callId: 'c1', name: 'example_a', input: { q: 1 } },
      { signal: never },
    );

    expect(asked).toHaveLength(1);
    expect(outcome.status).toBe('rejected');
    expect(outcome.result.ok).toBe(false);
    expect(probe.inputs).toEqual([]);
  });

  it('放行后执行拿到的是审批时冻结的那份入参，执行结果写进审计，请求方进了审批请求', async () => {
    const probe = probeTool('example_a');
    const executions: unknown[] = [];
    const { runtime, asked } = await runtimeOf([probe.tool], allowOnce, {
      approvalPolicy: policyOf(executions),
    });
    const input = { q: 1 };

    const outcome = await runtime.call(
      { callId: 'c1', name: 'example_a', input },
      { signal: never, requester: { name: '示例执行方', owner: '@fixture/owner-a' } },
    );

    expect(outcome.status).toBe('ok');
    expect(probe.inputs).toHaveLength(1);
    expect(probe.inputs[0]).toBe(asked[0]!.context.input);
    expect(probe.inputs[0]).not.toBe(input);
    expect(executions).toEqual([outcome.result]);
    expect(asked[0]!.request.requester).toEqual({
      name: '示例执行方',
      owner: '@fixture/owner-a',
    });
  });

  it('没有应答通道：不执行', async () => {
    const probe = probeTool('example_a');
    const { runtime } = await runtimeOf([probe.tool], allowOnce, { permission: undefined });

    const outcome = await runtime.call({ callId: 'c1', name: 'example_a' }, { signal: never });

    expect(outcome.status).toBe('rejected');
    expect(probe.inputs).toEqual([]);
  });

  it('连调两次，第一次选了按工具放行的那一档：第二次不再询问', async () => {
    const probe = probeTool('example_a');
    const { runtime, asked } = await runtimeOf([probe.tool], ({ request }) => ({
      type: 'permission',
      decision: 'allowed-once',
      candidateId: request.candidates?.find(
        (one) => one.action === 'allow' && one.matcher?.kind === 'tool',
      )?.id,
    }));

    const first = await runtime.call({ callId: 'c1', name: 'example_a' }, { signal: never });
    const second = await runtime.call({ callId: 'c2', name: 'example_a' }, { signal: never });

    expect([first.status, second.status]).toEqual(['ok', 'ok']);
    expect(asked).toHaveLength(1);
    expect(probe.inputs).toHaveLength(2);
  });
});

describe('取消与复核', () => {
  it('调用前本次调用的信号已中止：不问审批，不执行', async () => {
    const probe = probeTool('example_a');
    const { runtime, asked } = await runtimeOf([probe.tool], allowOnce);
    const aborted = new AbortController();
    aborted.abort();

    const outcome = await runtime.call(
      { callId: 'c1', name: 'example_a' },
      { signal: aborted.signal },
    );

    expect(outcome.status).toBe('cancelled');
    expect(asked).toEqual([]);
    expect(probe.inputs).toEqual([]);
  });

  it('等审批时中止本次调用：结局是取消，应答方收到撤回，工具不执行', async () => {
    const probe = probeTool('example_a');
    const call = new AbortController();
    let withdrawn: AbortSignal | undefined;
    const { runtime } = await runtimeOf([probe.tool], ({ context }) => {
      withdrawn = context.withdrawn;
      queueMicrotask(() => call.abort());
      return new Promise(() => undefined);
    });

    const outcome = await runtime.call(
      { callId: 'c1', name: 'example_a' },
      { signal: call.signal },
    );

    expect(outcome.status).toBe('cancelled');
    expect(withdrawn?.aborted).toBe(true);
    expect(probe.inputs).toEqual([]);
  });

  it('运行作用域中止同样撤回等着的审批', async () => {
    const probe = probeTool('example_a');
    const { runtime, fixture: made } = await runtimeOf([probe.tool], () => {
      queueMicrotask(() => made.run.abort('stop'));
      return new Promise(() => undefined);
    });

    const outcome = await runtime.call({ callId: 'c1', name: 'example_a' }, { signal: never });

    expect(outcome.status).toBe('cancelled');
    expect(probe.inputs).toEqual([]);
  });

  it('工具执行后自报取消：结局是取消，结果原样交回', async () => {
    const result: ToolResult = { ok: false, output: '未完成', cancelled: true };
    const tool: Tool = { ...probeTool('example_a').tool, execute: async () => result };
    const { runtime } = await runtimeOf([tool], allowOnce);

    const outcome = await runtime.call({ callId: 'c1', name: 'example_a' }, { signal: never });

    expect(outcome.status).toBe('cancelled');
    expect(outcome.result).toMatchObject(result);
  });

  it('放行落定后复核不成立：改判取消，工具不执行', async () => {
    const probe = probeTool('example_a');
    const { runtime, asked } = await runtimeOf([probe.tool], allowOnce);

    const outcome = await runtime.call(
      { callId: 'c1', name: 'example_a' },
      { signal: never, revalidate: () => false },
    );

    expect(asked).toHaveLength(1);
    expect(outcome.status).toBe('cancelled');
    expect(probe.inputs).toEqual([]);
  });
});

describe('运行时之外的两种结局与链路上的同形', () => {
  it('取消：与已中止的调用走链路得到的结局相同', async () => {
    const { runtime } = await runtimeOf([probeTool('example_a').tool], allowOnce);

    const outcome = await runtime.call(
      { callId: 'c1', name: 'example_a' },
      { signal: AbortSignal.abort() },
    );

    expect(toolRuntimeRefusal('cancelled')).toEqual({
      status: outcome.status,
      result: outcome.result,
    });
  });

  it('无通道：与没有应答通道时闸门给出的结局相同', async () => {
    const { runtime } = await runtimeOf([probeTool('example_a').tool], allowOnce, {
      permission: undefined,
      approvalPolicy: undefined,
      boundary: () => ({ kind: 'tool.side-effect', tool: 'example_a', effect: 'external' }),
    });

    const outcome = await runtime.call({ callId: 'c1', name: 'example_a' }, { signal: never });

    expect(toolRuntimeRefusal('no-channel')).toEqual({
      status: outcome.status,
      result: outcome.result,
    });
  });
});

describe('工具面与拦截点', () => {
  it('执行前拦截点回拒绝：已放行的调用也不执行', async () => {
    const probe = probeTool('example_a', 'read');
    const { runtime, fixture: made } = await runtimeOf([probe.tool], allowOnce);
    made.run.session.workspace.process.registry.events.use(
      TOOLS_PRE_EXECUTE,
      async (): Promise<ToolPreDecision> => ({ kind: 'deny', reason: 'policy' }),
    );

    const outcome = await runtime.call({ callId: 'c1', name: 'example_a' }, { signal: never });

    expect(outcome.status).toBe('rejected');
    expect(probe.inputs).toEqual([]);
  });

  it('不在本次运行工具上限里的名字按未知工具处理', async () => {
    const kept = probeTool('example_a', 'read');
    const dropped = probeTool('example_b', 'read');
    const { runtime } = await runtimeOf([kept.tool, dropped.tool], allowOnce, {
      availableToolNames: ['example_a'],
    });

    const outcome = await runtime.call({ callId: 'c1', name: 'example_b' }, { signal: never });

    expect(runtime.tools.map((tool) => tool.name)).toEqual(['example_a']);
    expect(outcome.result.ok).toBe(false);
    expect(dropped.inputs).toEqual([]);
  });

  it('最终工具表过会话级筛选与扩展贡献，与主循环同一出口', async () => {
    const base = probeTool('example_a', 'read');
    const late = probeTool('example_b', 'read');
    const { runtime } = await runtimeOf([base.tool], allowOnce, {
      toolExtensions: [() => [late.tool]],
      toolFinalizers: [(tools) => tools.filter((tool) => tool.name !== 'example_a')],
    });

    expect(runtime.tools.map((tool) => tool.name)).toEqual(['example_b']);
    const outcome = await runtime.call({ callId: 'c1', name: 'example_b' }, { signal: never });
    expect(outcome.status).toBe('ok');
    expect(late.inputs).toHaveLength(1);
  });
});
