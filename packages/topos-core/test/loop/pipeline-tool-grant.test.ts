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
 */
import { expect, it } from 'vitest';
import { dispatchToolCalls } from '@/loop/pipeline';
import { createApprovalGate } from '@/security/approval';
import { commandSecurity } from '@/tools/security';
import type { ApprovalMatcher } from '@/protocol/requests';
import type { Tool } from '@/tools/types';
import { makeLoopFixture } from '@/../test/loop/support';

const TOOL: Tool = {
  name: 'PowerShell',
  description: '隔离执行体',
  inputSchema: { type: 'object', properties: {} },
  security: commandSecurity('powershell'),
  execute: async () => ({ ok: true, output: 'ok' }),
};

it('工具调用这条路上带出了沙箱模式，候选里因此有「本次任务内不再询问这个工具」', async () => {
  const fixture = await makeLoopFixture([]);
  try {
    let matcher: ApprovalMatcher | undefined;
    const gate = createApprovalGate({
      policy: {
        load: async () => ({ mode: 'standard', modeSource: 'user-default', rules: [] }),
        prepareSelection: async () => ({ ruleId: 'tool', publish: async () => {} }),
      },
      permission: async (request) => {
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
      policy: { ...fixture.toolContext.policy, mode: 'danger-full-access' as const },
    };

    const [outcome] = await dispatchToolCalls(
      [{ callId: 'first', name: TOOL.name, input: { command: 'Get-Content a' } }],
      { runId: 'run', tools: [TOOL], context, gate },
    );

    expect(outcome?.result.ok).toBe(true);
    // 工具名与**这次运行的**沙箱模式都要对上：模式取错的话，用户在只读下点的一次头
    // 会在切到完全访问之后原样生效。
    expect(matcher).toEqual({
      kind: 'tool',
      toolId: 'PowerShell',
      sandboxMode: 'danger-full-access',
    });
  } finally {
    await fixture.cleanup();
  }
});
