/**
 * **强制点在 `loop/pipeline.ts`，不在宿主**（`topos-automation` design §3.3）。
 *
 * 宿主今天拿不到"之后再决定"的钩子：`attempt()` 里任何非 `allowed-once` 的结局
 * 当场变成一条 `ok:false` 的工具结果，**工具根本没执行**；`TOOLS_PRE_EXECUTE`
 * 排在审批之后，且只能 `deny` / `substitute`。因此预批准的处置只能落在这里。
 *
 * 本文件同时守着**没有绕过去**这件事：闸门那一侧一个自动放行的应答方都没注入，
 * `gate.decisions` 里记的仍然是「当时没有人可问」。要是有人把这条改成
 * "给闸门配一个总是同意的 responder"，下面每一条 `gate.decisions` 断言都会红。
 *
 * 「工具到底跑没跑」一律用 `fakeTool.inputs` 的长度来证，不看结果文案——
 * 空数组就是"这个工具压根没被执行"的证据。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { dispatchToolCalls } from '@/loop/pipeline';
import type { BoundaryViolation } from '@/protocol/requests';
import { createApprovalGate, parseUnattendedPreapproval } from '@/security/approval';
import type { Countdown, TimeoutSeam } from '@/security/deadline';
import type { UnattendedPreapproval, PermissionResponder } from '@/security/types';

import { fakeTool, makeLoopFixture, type LoopFixture } from './support';

let fixture: LoopFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

const NEVER: TimeoutSeam = (): Countdown => ({
  expired: new Promise<void>(() => {}),
  cancel: () => {},
});

const INSTANT: TimeoutSeam = (): Countdown => ({
  expired: Promise.resolve(),
  cancel: () => {},
});

const PATH_OUTSIDE: BoundaryViolation = {
  kind: 'path.outside',
  path: '/outside/notes.md',
  workspaceRoot: '/ws',
  access: 'write',
};

const BULK_DELETE: BoundaryViolation = {
  kind: 'delete.bulk',
  count: 812,
  paths: ['/home/u/Documents'],
};

const PREAPPROVAL = parseUnattendedPreapproval({
  approvedMode: 'workspace-write',
  allowedViolations: ['path.outside'],
});

/** 硬造一份含 `delete.bulk` 的预批准：解析层拒得掉的东西，生效层也必须拒得掉。 */
const FORGED: UnattendedPreapproval = Object.freeze({
  approvedMode: 'workspace-write',
  allowedViolations: Object.freeze(['path.outside', 'delete.bulk']),
}) as UnattendedPreapproval;

interface RunInput {
  readonly violation: BoundaryViolation;
  readonly preapproval?: UnattendedPreapproval | undefined;
  readonly timer?: TimeoutSeam | undefined;
  readonly permission?: PermissionResponder | undefined;
}

async function run(input: RunInput): Promise<{
  readonly executed: number;
  readonly cause: string | undefined;
  readonly ok: boolean;
  readonly gateCauses: readonly string[];
  readonly gateDecisions: readonly string[];
}> {
  fixture = await makeLoopFixture([]);
  const tool = fakeTool({ name: 'Write' });
  const gate = createApprovalGate({
    guard: () => input.violation,
    timer: input.timer ?? NEVER,
    ...(input.preapproval === undefined ? {} : { preapproval: input.preapproval }),
    ...(input.permission === undefined ? {} : { permission: input.permission }),
  });

  const outcomes = await dispatchToolCalls(
    [{ callId: 'c1', name: 'Write', input: { path: 'a' } }],
    {
      runId: 'r',
      tools: [tool],
      context: fixture.toolContext,
      gate,
    },
  );

  const outcome = outcomes[0];
  return {
    executed: tool.inputs.length,
    cause: outcome?.approval?.cause,
    ok: outcome?.result.ok ?? false,
    gateCauses: gate.decisions.map((entry) => entry.cause),
    gateDecisions: gate.decisions.map((entry) => entry.decision),
  };
}

describe('无人值守时预批准放行：强制点在管线上', () => {
  it('类别在预批准清单里且没人可问时，工具真的执行了', async () => {
    const result = await run({ violation: PATH_OUTSIDE, preapproval: PREAPPROVAL });

    expect(result.executed).toBe(1);
    expect(result.ok).toBe(true);
    expect(result.cause).toBe('preapproved');
  });

  it('放行是在闸门之外做的：闸门记的仍然是「没有应答通道」', async () => {
    const result = await run({ violation: PATH_OUTSIDE, preapproval: PREAPPROVAL });

    // 注入一个自动放行的应答方会让这两条同时变成 allowed-once / answered。
    expect(result.gateDecisions).toEqual(['unavailable']);
    expect(result.gateCauses).toEqual(['no-channel']);
  });

  it('没有配预批准时照旧不执行——这是今天的行为，一个字没松', async () => {
    const result = await run({ violation: PATH_OUTSIDE });

    expect(result.executed).toBe(0);
    expect(result.ok).toBe(false);
  });

  it('`delete.bulk` 一律不执行，哪怕预批准对象里硬写着它', async () => {
    const result = await run({ violation: BULK_DELETE, preapproval: FORGED });

    expect(result.executed).toBe(0);
    expect(result.ok).toBe(false);
    expect(result.cause).toBe('no-channel');
  });

  it('同一份预批准下的 `path.outside` 照常执行——挡掉的只有批量删除那一格', async () => {
    const result = await run({ violation: PATH_OUTSIDE, preapproval: FORGED });

    expect(result.executed).toBe(1);
  });

  it('超时不执行：有预批准也一样，通道存在却答不上来不是「没有通道」', async () => {
    const result = await run({
      violation: PATH_OUTSIDE,
      preapproval: PREAPPROVAL,
      timer: INSTANT,
      permission: async () => new Promise(() => {}),
    });

    expect(result.executed).toBe(0);
    expect(result.cause).toBe('timeout');
  });

  it('通道抛错不执行', async () => {
    const result = await run({
      violation: PATH_OUTSIDE,
      preapproval: PREAPPROVAL,
      permission: async () => {
        throw new Error('通道断了');
      },
    });

    expect(result.executed).toBe(0);
    expect(result.cause).toBe('send-failed');
  });

  it('应答串台不执行', async () => {
    const result = await run({
      violation: PATH_OUTSIDE,
      preapproval: PREAPPROVAL,
      permission: async () => ({
        type: 'permission',
        decision: 'allowed-once',
        approvalId: '别人的审批',
      }),
    });

    expect(result.executed).toBe(0);
    expect(result.cause).toBe('mismatched');
  });

  it('活着的应答方回 unavailable 时不执行——宽松策略不许接到一条活着的通道上', async () => {
    const result = await run({
      violation: PATH_OUTSIDE,
      preapproval: PREAPPROVAL,
      permission: async () => ({ type: 'permission', decision: 'unavailable' }),
    });

    expect(result.executed).toBe(0);
    expect(result.cause).toBe('answered');
  });
});
