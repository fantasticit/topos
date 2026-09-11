/**
 * **「按工具放行」那一档要真的从工具调用这条路上生成得出来。**
 *
 * 它绑在**这次运行的沙箱模式**上，而那一格不在任何目标匹配器里（`command` 只带命令的
 * SHA-256）。唯一知道它的人是工具调度这一步（`options.context.policy.mode`）——不把它
 * 交给闸门，候选永远生成不出来，而现象是"界面上根本没有这个选项"，
 * 与"这一档没实现"不可分辨。
 *
 * 判据落在**真的走一次 `dispatchToolCalls`** 之后候选里有没有它，
 * 不落在"我手搓的 subject 里写了这一格"。
 *
 * **为什么是 `strict` + 受限沙箱，而不是完全访问。** 完全访问已按
 * `openspec/changes/topos-command-approval-reuse` 的裁决免人工审批（用户两次明确要求
 * "只要处于完全控制就免审批"），那一档在完全访问下压根不进人工通道，候选自然无从谈起。
 * 而 `commandSecurity` 的效果是 `process`：标准模式不视其为敏感，只有 `strict`
 * 才对非读取效果询问（`strictSideEffect`）。所以这条路上唯一还问人的组合是
 * 「`strict` + 受限沙箱」——它恰好也是这一档的真实用场（受限运行下推不出命令模式的调用）。
 */
import { expect, it } from 'vitest';
import { dispatchToolCalls } from '@/loop/pipeline';
import { createApprovalGate } from '@/security/approval';
import { commandSecurity } from '@/tools/security';
import type { ApprovalMatcher } from '@/protocol/requests';
import type { SandboxMode } from '@/exec/sandbox';
import type { Tool } from '@/tools/types';
import { makeLoopFixture } from '@/../test/loop/support';

const TOOL: Tool = {
  name: 'PowerShell',
  description: '隔离执行体',
  inputSchema: { type: 'object', properties: {} },
  security: commandSecurity('powershell'),
  execute: async () => ({ ok: true, output: 'ok' }),
};

interface DispatchProbe {
  readonly asked: boolean;
  readonly matcher: ApprovalMatcher | undefined;
  readonly executed: boolean;
}

/** 真走一次 `dispatchToolCalls`，回报「问没问人」与「候选里那一档的匹配器」。 */
async function dispatchUnder(sandboxMode: SandboxMode): Promise<DispatchProbe> {
  const fixture = await makeLoopFixture([]);
  try {
    let asked = false;
    let matcher: ApprovalMatcher | undefined;
    const gate = createApprovalGate({
      policy: {
        load: async () => ({ mode: 'strict', modeSource: 'user-default', rules: [] }),
        prepareSelection: async () => ({ ruleId: 'tool', publish: async () => {} }),
      },
      permission: async (request) => {
        asked = true;
        const candidate = request.candidates?.find(
          (one) =>
            one.action === 'allow' && one.scope === 'session' && one.matcher?.kind === 'tool',
        );
        matcher = candidate?.matcher;
        return {
          type: 'permission',
          decision: 'allowed-once',
          candidateId: candidate?.id ?? 'missing',
        };
      },
    });
    const context = {
      ...fixture.toolContext,
      policy: { ...fixture.toolContext.policy, mode: sandboxMode },
    };

    const [outcome] = await dispatchToolCalls(
      [{ callId: 'first', name: TOOL.name, input: { command: 'Get-Content a' } }],
      { runId: 'run', tools: [TOOL], context, gate },
    );
    return { asked, matcher, executed: outcome?.result.ok === true };
  } finally {
    await fixture.cleanup();
  }
}

it('工具调用这条路上带出了沙箱模式，候选里因此有「本次任务内不再询问这个工具」', async () => {
  const probe = await dispatchUnder('workspace-write');

  expect(probe.asked).toBe(true);
  expect(probe.executed).toBe(true);
  // 工具名与**这次运行的**沙箱模式都要对上：模式取错的话，用户在只读下点的一次头
  // 会在切到别的模式之后原样生效。
  expect(probe.matcher).toEqual({
    kind: 'tool',
    toolId: 'PowerShell',
    sandboxMode: 'workspace-write',
  });
});

/*
 * 同一条路、只换沙箱模式：**模式那一格真的来自这次运行**，不是常量。
 * 取错的话两次会拿到同一个值，这条就红。
 */
it('换一个受限沙箱模式，候选里那一格跟着换', async () => {
  const probe = await dispatchUnder('read-only');

  expect(probe.matcher).toEqual({
    kind: 'tool',
    toolId: 'PowerShell',
    sandboxMode: 'read-only',
  });
});

/*
 * **完全访问不进人工通道。** 裁决见 `openspec/changes/topos-command-approval-reuse`：
 * 只要处于完全控制就免审批。这一条守的是"那条裁决在工具调度这条路上真的生效"——
 * 它同时解释了上面两条为什么不能拿完全访问当判据。
 */
it('完全访问下不问人，工具照常执行', async () => {
  const probe = await dispatchUnder('danger-full-access');

  expect(probe.asked).toBe(false);
  expect(probe.executed).toBe(true);
});
