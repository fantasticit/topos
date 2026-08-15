/**
 * tasks 3.1–3.4：`[必经]` / `[需审批]` 两个标记落成**运行时强制**的约束。
 *
 * P5 刻意让 `required` / `needsApproval` 不参与任何判定（那时没有 spec 支撑）；本阶段的
 * spec 明确要求强制它们，这里是它们的验收点。既有的 `tree.test.ts` 一条不动——那 91 条
 * 是不变量的地基，新约束若要求改它们，那说明新约束破坏了地基。
 *
 * 两条与既有文件相同的断言纪律：
 *
 *  - 钉**语义**不钉码字面：本节需要的两个新拒绝码住在 `work/types.ts`，而那个文件本轮
 *    不由本任务改。因此这里断言"被拒了、且不是 `invalid-input`、也不是 `layer-busy`"——
 *    调用方要分得出"入参写错了"、"同层有人在跑"与"被一条流程约束挡住了"这三件事。
 *  - 拒绝理由里必须出现**挡路者的标识**：只说一句"被挡住了"，模型没有任何线索该去推进谁。
 */
import { describe, expect, it, vi } from 'vitest';

import { startWorkItem } from '@/work/approval';
import {
  APPROVAL_REQUIRED_CODE,
  applyWorkOperation,
  applyWorkOperations,
  approvalNeededFor,
} from '@/work/tree';
import type { BlockReason, WorkApplyResult, WorkItem, WorkOperation } from '@/work/types';

// ── 夹具 ──────────────────────────────────────────────────────────────────

function item(id: string, over: Partial<WorkItem> = {}): WorkItem {
  return {
    id,
    title: `任务 ${id}`,
    status: 'pending',
    scope: 'session',
    assignee: { kind: 'self' },
    origin: { kind: 'workflow', ref: 'w#1' },
    ...over,
  };
}

const approvalPending: BlockReason = { kind: 'awaiting-approval', approvalId: 'ap-1' };

function start(id: string): WorkOperation {
  return { kind: 'update', id, status: 'in_progress' };
}

function expectOk(result: WorkApplyResult): Extract<WorkApplyResult, { ok: true }> {
  if (!result.ok) {
    throw new Error(`期望通过，实际被拒：${result.code} ${result.message}`);
  }
  return result;
}

function statusOf(result: WorkApplyResult, id: string): string {
  const found = expectOk(result).items.find((entry) => entry.id === id);
  if (found === undefined) {
    throw new Error(`结果集里没有 ${id}`);
  }
  return found.status;
}

/**
 * 一次被**流程约束**挡下的拒绝。
 *
 * 不断言具体的码，断言的是它与既有几个码彼此可分：合成 `invalid-input` 的话，调用方
 * 只能靠读中文来区分一次笔误和一次被约束挡住，而那句话改一次措辞就全失效。
 */
function expectConstraintReject(result: WorkApplyResult, mentions: string): string {
  if (result.ok) {
    throw new Error('期望被一条流程约束挡下，实际通过');
  }
  expect(result.code).not.toBe('invalid-input');
  expect(result.code).not.toBe('layer-busy');
  expect(result.code).not.toBe('illegal-transition');
  expect(result.message).toContain(mentions);
  return result.message;
}

// ── 3.1 必经步骤阻塞后继 ──────────────────────────────────────────────────

describe('必经步骤阻塞后继', () => {
  /** 前驱 `a` 标记必经，后继 `b` 排在它后面（树序 = 落盘顺序）。 */
  const layer = (over: Partial<WorkItem> = {}): WorkItem[] => [
    item('p'),
    item('a', { parentId: 'p', required: true, ...over }),
    item('b', { parentId: 'p' }),
  ];

  it('必经前驱还没完成时，后继进不了进行中', () => {
    expectConstraintReject(applyWorkOperation(layer(), start('b')), 'a');
  });

  it('必经前驱完成后放行', () => {
    expect(statusOf(applyWorkOperation(layer({ status: 'done' }), start('b')), 'b')).toBe(
      'in_progress',
    );
  });

  it('必经前驱失败或被取消同样挡住后继——"必经"说的是必须完成，不是必须收尾', () => {
    for (const status of ['failed', 'cancelled'] as const) {
      expectConstraintReject(applyWorkOperation(layer({ status }), start('b')), 'a');
    }
  });

  it('必经前驱受阻时也挡住后继：它让出的是名额，不是"必经"这件事', () => {
    const blocked = layer({
      status: 'blocked',
      blockReason: { kind: 'awaiting-user', requestId: 'q1' },
    });

    expectConstraintReject(applyWorkOperation(blocked, start('b')), 'a');
  });

  it('非必经的步骤不挡任何人——否则整棵树会变成一条串行链', () => {
    const items = [item('p'), item('a', { parentId: 'p' }), item('b', { parentId: 'p' })];

    expect(statusOf(applyWorkOperation(items, start('b')), 'b')).toBe('in_progress');

    const explicitFalse = [
      item('p'),
      item('a', { parentId: 'p', required: false }),
      item('b', { parentId: 'p' }),
    ];
    expect(statusOf(applyWorkOperation(explicitFalse, start('b')), 'b')).toBe('in_progress');
  });

  it('挡的只是"后继"：排在必经项**前面**的兄弟照常开工', () => {
    const items = [
      item('p'),
      item('first', { parentId: 'p' }),
      item('gate', { parentId: 'p', required: true }),
    ];

    expect(statusOf(applyWorkOperation(items, start('first')), 'first')).toBe('in_progress');
  });

  it('层是「同一父项下的兄弟」：别的层里未完成的必经项不挡本层', () => {
    const items = [
      item('p1'),
      item('p2'),
      item('gate', { parentId: 'p1', required: true }),
      item('other', { parentId: 'p2' }),
    ];

    expect(statusOf(applyWorkOperation(items, start('other')), 'other')).toBe('in_progress');
  });

  it('根层同样受约束', () => {
    const items = [item('gate', { required: true }), item('after')];

    expectConstraintReject(applyWorkOperation(items, start('after')), 'gate');
  });

  it('`[并行]` 不消解 `[必经]`：父项标记可并行时，必经前驱照样挡住后继', () => {
    // 两个标记回答的是两个问题：并行说的是"这一层能不能同时开几个"，必经说的是
    // "这一步没做完，后面的一个都不许开"。让并行盖过必经，等于必经在并行层里静默失效。
    const items = [
      item('p', { parallelChildren: true }),
      item('gate', { parentId: 'p', required: true, status: 'in_progress' }),
      item('b', { parentId: 'p' }),
    ];

    expectConstraintReject(applyWorkOperation(items, start('b')), 'gate');
  });

  it('建项也绕不过去：直接建一个进行中的后继同样被挡', () => {
    const items = [item('p'), item('gate', { parentId: 'p', required: true })];

    expectConstraintReject(
      applyWorkOperation(items, {
        kind: 'create',
        item: item('b', { parentId: 'p', status: 'in_progress' }),
      }),
      'gate',
    );
  });

  it('必经项自己也受同一条规则：它被更早的必经项挡住', () => {
    const items = [
      item('p'),
      item('first', { parentId: 'p', required: true }),
      item('second', { parentId: 'p', required: true }),
    ];

    expectConstraintReject(applyWorkOperation(items, start('second')), 'first');
  });

  it('必经项自己不挡自己', () => {
    const items = [item('p'), item('gate', { parentId: 'p', required: true })];

    expect(statusOf(applyWorkOperation(items, start('gate')), 'gate')).toBe('in_progress');
  });

  it('挡的只是推进与完成：受阻、改标题、rescope 都不受影响', () => {
    // 2026-08-14 裁决：`in_progress` 与 `done` 两个状态都拒（`[必经]` 在用户心里是
    // "不能跳"，不是"不能并行开始"），其余一律放行。`done` 那一条的用例在 8.1 节。
    const items = () => [
      item('p'),
      item('gate', { parentId: 'p', required: true }),
      item('b', { parentId: 'p' }),
    ];

    expect(
      statusOf(applyWorkOperation(items(), { kind: 'update', id: 'b', detail: 'x' }), 'b'),
    ).toBe('pending');
    expect(
      statusOf(
        applyWorkOperation(items(), {
          kind: 'update',
          id: 'b',
          status: 'blocked',
          blockReason: { kind: 'awaiting-user', requestId: 'q1' },
        }),
        'b',
      ),
    ).toBe('blocked');
    expect(
      statusOf(applyWorkOperation(items(), { kind: 'rescope', id: 'b', scope: 'session' }), 'b'),
    ).toBe('pending');
  });

  it('已经在进行中的后继不会被追认的必经前驱踢出去', () => {
    // 只在**进入**进行中这一刻判定：否则一次改标题的 update 会把一个正在跑的项判成非法，
    // 而它已经在跑了，拒绝这次 update 只会让标题改不动，救不回任何东西。
    const items = [
      item('p'),
      item('gate', { parentId: 'p', required: true }),
      item('b', { parentId: 'p', status: 'in_progress' }),
    ];

    expect(statusOf(applyWorkOperation(items, { kind: 'update', id: 'b', detail: 'x' }), 'b')).toBe(
      'in_progress',
    );
  });
});

// ── 8.1 / 8.2 必经闸门扩到 done，但不扩到放弃与等待 ───────────────────────

describe('必经闸门覆盖 done，但只覆盖 done', () => {
  const layer = (over: Partial<WorkItem> = {}): WorkItem[] => [
    item('p'),
    item('gate', { parentId: 'p', required: true, ...over }),
    item('b', { parentId: 'p' }),
  ];

  it('必经前驱没完成时，后继直接置 done 被拒（不能靠勾完成来跳过）', () => {
    // 只挡"进入进行中"的话，跳过一个必经步只需要一次 `pending → done`——
    // 那正是 `[必经]` 要防的事，而它本来一路畅通。
    const rejected = expectConstraintReject(
      applyWorkOperation(layer(), { kind: 'update', id: 'b', status: 'done' }),
      'gate',
    );

    expect(rejected).toContain('gate');
  });

  it('建项也绕不过去：直接建一个已完成的后继同样被挡', () => {
    expectConstraintReject(
      applyWorkOperation([item('p'), item('gate', { parentId: 'p', required: true })], {
        kind: 'create',
        item: item('b', { parentId: 'p', status: 'done' }),
      }),
      'gate',
    );
  });

  it('必经前驱完成后，后继照常勾完成', () => {
    expect(
      statusOf(
        applyWorkOperation(layer({ status: 'done' }), { kind: 'update', id: 'b', status: 'done' }),
        'b',
      ),
    ).toBe('done');
  });

  it('必经不挡放弃与等待：后继置 failed / cancelled / blocked 一律放行', () => {
    // **这是一条防死锁的规则，不是宽容**：终态不变量的级联收尾正是以取消后继的形式发生，
    // 必经若连取消也挡，级联整批被拒、父项永远完成不了，两条规则互相锁死。
    for (const status of ['failed', 'cancelled'] as const) {
      expect(statusOf(applyWorkOperation(layer(), { kind: 'update', id: 'b', status }), 'b')).toBe(
        status,
      );
    }

    expect(
      statusOf(
        applyWorkOperation(layer(), {
          kind: 'update',
          id: 'b',
          status: 'blocked',
          blockReason: { kind: 'awaiting-user', requestId: 'q1' },
        }),
        'b',
      ),
    ).toBe('blocked');
  });

  it('一次触发级联的父项取消，后继子项被级联成 cancelled 而不撞上必经闸门', () => {
    // 死锁的具体形态：父项 `p` 取消 → 要把 `gate` 与 `b` 都收尾；`b` 排在必经的 `gate`
    // 之后，若必经闸门也管 `cancelled`，`b` 这一步会被拒，整批回滚，于是 `p` 永远收不了尾。
    const result = applyWorkOperation(layer(), { kind: 'update', id: 'p', status: 'cancelled' });

    expect(statusOf(result, 'p')).toBe('cancelled');
    expect(statusOf(result, 'gate')).toBe('cancelled');
    expect(statusOf(result, 'b')).toBe('cancelled');
    expect([...(expectOk(result).cascaded ?? [])].sort()).toEqual(['b', 'gate']);
  });

  it('必经的父项被豁免 open-children 之后完成，其必经子项也走同一条级联，不被闸门挡下', () => {
    const waived = expectOk(
      applyWorkOperations(layer(), [
        { kind: 'waive', id: 'p', constraint: 'open-children', reason: '这条线整体作废' },
        { kind: 'waive', id: 'gate', constraint: 'required', reason: '这一步已永久失败' },
      ]),
    );

    const result = applyWorkOperation(waived.items, { kind: 'update', id: 'p', status: 'done' });

    expect(statusOf(result, 'gate')).toBe('cancelled');
    expect(statusOf(result, 'b')).toBe('cancelled');
  });
});

// ── 8.3 waive required 解除死锁 ───────────────────────────────────────────

describe('豁免必经项', () => {
  const deadlocked = (): WorkItem[] => [
    item('p'),
    // 永久失败的必经项：唯一出路本来只有 `reopen → done`，于是「放弃这一步」在流程里
    // 表达不出来（`cancelled` 照样挡）。
    item('gate', { parentId: 'p', required: true, status: 'failed' }),
    item('b', { parentId: 'p' }),
  ];

  it('豁免之前后继确实是死的', () => {
    expectConstraintReject(applyWorkOperation(deadlocked(), start('b')), 'gate');
  });

  it('豁免之后后继可推进，也可完成', () => {
    const waived = expectOk(
      applyWorkOperation(deadlocked(), {
        kind: 'waive',
        id: 'gate',
        constraint: 'required',
        reason: '上游服务已下线，这一步永远做不成',
      }),
    );

    expect(statusOf(applyWorkOperation(waived.items, start('b')), 'b')).toBe('in_progress');
    expect(
      statusOf(applyWorkOperation(waived.items, { kind: 'update', id: 'b', status: 'done' }), 'b'),
    ).toBe('done');
  });

  it('被豁免的必经项仍记录着自己是必经的', () => {
    // 改写 `required` 的话，事后只看得到「这一步本来就不必经」，
    // 看不到「这里有一条硬约束被人豁免过」。
    const waived = expectOk(
      applyWorkOperation(deadlocked(), {
        kind: 'waive',
        id: 'gate',
        constraint: 'required',
        reason: '上游服务已下线',
      }),
    );
    const gate = waived.items.find((entry) => entry.id === 'gate');

    expect(gate?.required).toBe(true);
    expect(gate?.waivers).toEqual([{ constraint: 'required', reason: '上游服务已下线' }]);
  });

  it('豁免只解除必经这一条，别的闸门照旧', () => {
    const items = [
      item('p'),
      item('gate', { parentId: 'p', required: true, status: 'failed' }),
      item('busy', { parentId: 'p', status: 'in_progress' }),
      item('b', { parentId: 'p' }),
    ];

    const waived = expectOk(
      applyWorkOperation(items, { kind: 'waive', id: 'gate', constraint: 'required', reason: 'x' }),
    );

    // 同层单一进行中是结构性约束，豁免 `required` 不该顺手把它也放宽。
    const result = applyWorkOperation(waived.items, start('b'));
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.code).toBe('layer-busy');
  });

  it('豁免一个必经项不惠及同层另一个必经项', () => {
    const items = [
      item('p'),
      item('g1', { parentId: 'p', required: true, status: 'failed' }),
      item('g2', { parentId: 'p', required: true }),
      item('b', { parentId: 'p' }),
    ];

    const waived = expectOk(
      applyWorkOperation(items, { kind: 'waive', id: 'g1', constraint: 'required', reason: 'x' }),
    );

    expectConstraintReject(applyWorkOperation(waived.items, start('b')), 'g2');
  });
});

// ── 3.3 需审批步骤触发审批（纯判定面）────────────────────────────────────

describe('需审批步骤的纯判定', () => {
  const gated = (over: Partial<WorkItem> = {}): WorkItem[] => [
    item('a', { needsApproval: true, ...over }),
  ];

  it('需审批的项直接置为进行中被拒——审批没发生过，它就不该开工', () => {
    expectConstraintReject(applyWorkOperation(gated(), start('a')), 'a');
  });

  it('不需审批的项照常进入进行中', () => {
    expect(statusOf(applyWorkOperation([item('a')], start('a')), 'a')).toBe('in_progress');
  });

  it('建项也绕不过去：直接建一个进行中的需审批项被拒', () => {
    expectConstraintReject(
      applyWorkOperation([], {
        kind: 'create',
        item: item('a', { needsApproval: true, status: 'in_progress' }),
      }),
      'a',
    );
  });

  it('唯一的入口是一条已登记的待审批受阻', () => {
    // 审批是异步的，纯函数做不了它；纯函数能强制的是**留痕**：进入进行中之前，树上必须
    // 已经有一条 `awaiting-approval` 的记录。于是"这一项开工前问过没有"事后查得出来。
    const registered = gated({ status: 'blocked', blockReason: approvalPending });

    expect(statusOf(applyWorkOperation(registered, start('a')), 'a')).toBe('in_progress');
  });

  it('登记的是别的受阻原因时不算数', () => {
    const wrong = gated({
      status: 'blocked',
      blockReason: { kind: 'awaiting-user', requestId: 'q1' },
    });

    expectConstraintReject(applyWorkOperation(wrong, start('a')), 'a');
  });

  it('已在进行中的需审批项不会被反复要求审批', () => {
    const running = gated({ status: 'in_progress' });

    expect(expectOk(applyWorkOperation(running, start('a'))).changed).toEqual([]);
    expect(
      statusOf(applyWorkOperation(running, { kind: 'update', id: 'a', detail: 'x' }), 'a'),
    ).toBe('in_progress');
  });

  it('重开之后要重新审批——一次审批不为下一轮背书', () => {
    const finished = gated({ status: 'done' });

    const reopened = expectOk(applyWorkOperation(finished, { kind: 'reopen', id: 'a' }));
    expectConstraintReject(applyWorkOperation(reopened.items, start('a')), 'a');
  });

  it('判定与执行给出同一个答案：`approvalNeededFor` 说要审批 ⟺ 施加时被审批挡下', () => {
    // 两处逻辑一旦漂移，调用方就会遇到"判定说不用问、施加却拒了"的死循环。
    const cases: { readonly items: WorkItem[]; readonly op: WorkOperation }[] = [
      { items: gated(), op: start('a') },
      { items: [item('a')], op: start('a') },
      { items: gated({ status: 'in_progress' }), op: start('a') },
      { items: gated({ status: 'blocked', blockReason: approvalPending }), op: start('a') },
      { items: gated(), op: { kind: 'update', id: 'a', status: 'done' } },
      { items: gated(), op: { kind: 'update', id: 'a', detail: 'x' } },
      { items: [], op: { kind: 'create', item: item('a', { needsApproval: true }) } },
      {
        items: [],
        op: {
          kind: 'create',
          item: item('a', { needsApproval: true, status: 'in_progress' }),
        },
      },
      { items: gated(), op: { kind: 'reopen', id: 'a' } },
      { items: gated(), op: { kind: 'rescope', id: 'a', scope: 'workspace' } },
    ];

    for (const { items, op } of cases) {
      const need = approvalNeededFor(items, op);
      const applied = applyWorkOperation(items, op);
      expect(need !== undefined).toBe(!applied.ok && applied.code === APPROVAL_REQUIRED_CODE);
      if (need !== undefined) {
        expect(need.workId).toBe('a');
        expect(need.title).toBe('任务 a');
      }
    }
  });

  it('判定对不存在的项与未知操作不谎称需要审批', () => {
    expect(approvalNeededFor([], start('missing'))).toBeUndefined();
    expect(approvalNeededFor([], { kind: 'weird' } as unknown as WorkOperation)).toBeUndefined();
  });
});

// ── 3.3 / 3.4 审批的执行面 ────────────────────────────────────────────────

describe('审批的执行面', () => {
  const gated = (): WorkItem[] => [item('a', { needsApproval: true })];
  const ids = (): (() => string) => {
    let n = 0;
    return () => `ap-${(n += 1)}`;
  };

  it('审批不可用（没有应答通道）时按不允许处理，且理由可读', () => {
    // 通道缺席不能等于放行，否则「需审批」这个标记在没有 UI 的部署里静默失效。
    const outcome = startWorkItem(gated(), 'a', { ids: ids() });

    return outcome.then((settled) => {
      expect(settled.started).toBe(false);
      expect(statusOf(settled.result, 'a')).not.toBe('in_progress');
      expect(settled.approval?.decision).toBe('unavailable');
      expect(settled.approval?.reason.length).toBeGreaterThan(0);
    });
  });

  it('不可用时把「在等哪次审批」记进树里，而不是原地丢掉', () => {
    // 丢掉的话，宿主稍后拿到人工裁决也无从知道该恢复哪一项——受阻原因结构化的全部意义。
    return startWorkItem(gated(), 'a', { ids: ids() }).then((settled) => {
      const entry = expectOk(settled.result).items.find((each) => each.id === 'a');
      expect(entry?.status).toBe('blocked');
      expect(entry?.blockReason).toEqual({ kind: 'awaiting-approval', approvalId: 'ap-1' });
    });
  });

  it('用户同意后进入进行中', async () => {
    const settled = await startWorkItem(gated(), 'a', {
      ids: ids(),
      approve: async () => ({ decision: 'allowed-once' }),
    });

    expect(settled.started).toBe(true);
    expect(statusOf(settled.result, 'a')).toBe('in_progress');
    expect(settled.approval?.decision).toBe('allowed-once');
  });

  it('审批请求带着这一项的标识与标题，应答方才知道在批什么', async () => {
    const seen: unknown[] = [];

    await startWorkItem(gated(), 'a', {
      ids: ids(),
      approve: async (request) => {
        seen.push(request);
        return { decision: 'allowed-once' };
      },
    });

    expect(seen).toEqual([{ approvalId: 'ap-1', workId: 'a', title: '任务 a' }]);
  });

  it('用户否决则不进入进行中，理由原样带回', async () => {
    const settled = await startWorkItem(gated(), 'a', {
      ids: ids(),
      approve: async () => ({ decision: 'rejected', reason: '这一步得先跟法务确认' }),
    });

    expect(settled.started).toBe(false);
    expect(statusOf(settled.result, 'a')).toBe('blocked');
    expect(settled.approval?.reason).toBe('这一步得先跟法务确认');
  });

  it('用户取消同样不放行', async () => {
    const settled = await startWorkItem(gated(), 'a', {
      ids: ids(),
      approve: async () => ({ decision: 'cancelled' }),
    });

    expect(settled.started).toBe(false);
    expect(settled.approval?.reason.length).toBeGreaterThan(0);
  });

  it('应答通道抛错时按不允许处理——发不出去的审批不得放行', async () => {
    const settled = await startWorkItem(gated(), 'a', {
      ids: ids(),
      approve: async () => {
        throw new Error('socket closed');
      },
    });

    expect(settled.started).toBe(false);
    expect(statusOf(settled.result, 'a')).toBe('blocked');
    expect(settled.approval?.decision).toBe('rejected');
    expect(settled.approval?.reason.length).toBeGreaterThan(0);
  });

  it('不需审批的项不打扰用户，直接开工', async () => {
    const approve = vi.fn();

    const settled = await startWorkItem([item('a')], 'a', { approve });

    expect(approve).not.toHaveBeenCalled();
    expect(settled.started).toBe(true);
    expect(settled.approval).toBeUndefined();
    expect(statusOf(settled.result, 'a')).toBe('in_progress');
  });

  it('注定要被别的不变量拒掉的开工，不去打扰用户', async () => {
    // 先问了再被 `layer-busy` 拒掉，代价是一次白问的弹窗**和**一条挂在树上的待审批受阻。
    const approve = vi.fn();
    const items = [
      item('p'),
      item('busy', { parentId: 'p', status: 'in_progress' }),
      item('a', { parentId: 'p', needsApproval: true }),
    ];

    const settled = await startWorkItem(items, 'a', { approve });

    expect(approve).not.toHaveBeenCalled();
    expect(settled.started).toBe(false);
    expect(settled.result.ok).toBe(false);
  });

  it('必经前驱没完成时也不打扰用户', async () => {
    const approve = vi.fn();
    const items = [
      item('p'),
      item('gate', { parentId: 'p', required: true }),
      item('a', { parentId: 'p', needsApproval: true }),
    ];

    const settled = await startWorkItem(items, 'a', { approve });

    expect(approve).not.toHaveBeenCalled();
    expect(settled.started).toBe(false);
  });

  it('编排不就地改写入参', async () => {
    const items = gated();
    const before = structuredClone(items);

    await startWorkItem(items, 'a', {
      ids: ids(),
      approve: async () => ({ decision: 'allowed-once' }),
    });
    await startWorkItem(items, 'a', { ids: ids() });

    expect(items).toEqual(before);
  });

  it('同样的入参与同样的应答，跑两次结果逐字相同', async () => {
    const first = await startWorkItem(gated(), 'a', {
      ids: ids(),
      approve: async () => ({ decision: 'allowed-once' }),
    });
    const second = await startWorkItem(gated(), 'a', {
      ids: ids(),
      approve: async () => ({ decision: 'allowed-once' }),
    });

    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
  });
});

// ── 纯函数性质在新路径上仍然成立 ──────────────────────────────────────────

describe('新约束不破坏纯函数性质', () => {
  const items = (): WorkItem[] => [
    item('p'),
    item('gate', { parentId: 'p', required: true }),
    item('b', { parentId: 'p', needsApproval: true }),
  ];

  it('被约束拒掉的操作同样不就地改写入参', () => {
    const input = items();
    const before = structuredClone(input);

    applyWorkOperation(input, start('b'));
    applyWorkOperation(input, {
      kind: 'create',
      item: item('c', { parentId: 'p', status: 'in_progress' }),
    });

    expect(input).toEqual(before);
  });

  it('同样的入参跑两次，拒绝结果逐字相同', () => {
    expect(JSON.stringify(applyWorkOperation(items(), start('b')))).toBe(
      JSON.stringify(applyWorkOperation(items(), start('b'))),
    );
  });
});
