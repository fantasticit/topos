/**
 * 副作用按入参细化：工具对某次调用给出另一档副作用时，审批按那一档裁决。
 *
 * 判据：
 *  - 标准与严格模式下，细化为 `read` 的调用不出卡、照常执行；同一工具其余调用按声明的
 *    `external` 出卡；
 *  - 只读运行的写入拦截也按细化后的那一档：声明 `write` 细化为 `read` 不被强制审批，
 *    声明 `read` 细化为 `write` 被强制审批；
 *  - 细化可以比声明更重，core 照单使用。
 */
import { expect, it } from 'vitest';

import { dispatchToolCalls } from '@/loop/pipeline';
import { createApprovalGate } from '@/security/approval';
import type { ToolSecurityDeclaration } from '@/tools/types';
import type { SandboxMode } from '@/exec/index';
import { fakeTool, makeLoopFixture } from '@/../test/loop/support';

interface Scenario {
  readonly mode: 'standard' | 'strict';
  readonly sandboxMode?: SandboxMode;
  readonly security: ToolSecurityDeclaration;
}

/** 每条入参各发一次调用，返回被问到的调用标识与真正执行了的入参。 */
async function dispatched(
  scenario: Scenario,
  inputs: readonly Record<string, unknown>[],
): Promise<{ readonly asked: readonly (string | undefined)[]; readonly ran: readonly unknown[] }> {
  const fixture = await makeLoopFixture([]);
  try {
    const asked: (string | undefined)[] = [];
    const gate = createApprovalGate({
      policy: {
        load: async () => ({ mode: scenario.mode, modeSource: 'user-default', rules: [] }),
      },
      permission: async (request) => {
        asked.push(request.callId);
        return { type: 'permission', decision: 'rejected' };
      },
    });
    const tool = fakeTool({ name: 'Remote' });
    const context =
      scenario.sandboxMode === undefined
        ? fixture.toolContext
        : {
            ...fixture.toolContext,
            policy: { ...fixture.toolContext.policy, mode: scenario.sandboxMode },
          };
    await dispatchToolCalls(
      inputs.map((input, index) => ({ callId: `c${String(index)}`, name: 'Remote', input })),
      {
        runId: 'run',
        context,
        gate,
        events: fixture.sink,
        tools: [{ ...tool, security: scenario.security }],
      },
    );
    return { asked, ran: tool.inputs };
  } finally {
    await fixture.cleanup();
  }
}

const peekIsRead: ToolSecurityDeclaration = {
  effect: 'external',
  effectOf: (input) => ((input as { peek?: unknown }).peek === true ? 'read' : undefined),
};

it.each(['standard', 'strict'] as const)(
  '%s 模式：细化为只读的调用不出卡，其余调用按声明的副作用出卡',
  async (mode) => {
    const { asked, ran } = await dispatched({ mode, security: peekIsRead }, [
      { peek: true },
      { peek: false },
    ]);

    expect(asked).toEqual(['c1']);
    expect(ran).toEqual([{ peek: true }]);
  },
);

it('只读运行：声明 write 细化为 read 的调用不被强制审批', async () => {
  const { asked, ran } = await dispatched(
    {
      mode: 'standard',
      sandboxMode: 'read-only',
      security: { effect: 'write', effectOf: () => 'read' },
    },
    [{}],
  );

  expect(asked).toEqual([]);
  expect(ran).toEqual([{}]);
});

it('只读运行：声明 read 细化为 write 的调用被强制审批', async () => {
  const { asked, ran } = await dispatched(
    {
      mode: 'standard',
      sandboxMode: 'read-only',
      security: { effect: 'read', effectOf: () => 'write' },
    },
    [{}],
  );

  expect(asked).toEqual(['c0']);
  expect(ran).toEqual([]);
});

it('细化可以比声明更重：声明 read 细化为 external 的调用在标准模式下出卡', async () => {
  const { asked, ran } = await dispatched(
    { mode: 'standard', security: { effect: 'read', effectOf: () => 'external' } },
    [{}],
  );

  expect(asked).toEqual(['c0']);
  expect(ran).toEqual([]);
});
