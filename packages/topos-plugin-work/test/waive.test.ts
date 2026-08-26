/**
 * tasks（P5）9.5–9.7：**豁免一条硬约束是一次具名操作**。
 *
 * 四条纪律一条都不能少，缺任何一条它就会变成万能后门：
 *
 *  1. **封闭枚举**——只有 `required` / `open-children` / `awaiting-dependency` 可豁免；
 *     结构性约束不可豁免；
 *  2. **理由必填**——没有理由的豁免在日志里与一次手滑无法分辨；
 *  3. **不改写原字段**——改写了，事后只看得到"这一项本来就不必经"；
 *  4. **对用户可见**——只落盘不呈现等于没留痕。
 *
 * 第 4 条在本文件里只钉到「豁免留在工作项上、随树一起交出去」；把它编进协议帧是 9.10，
 * 那要动协议层，不在本任务的文件范围内。
 */
import { describe, expect, it } from 'vitest';

import { applyWorkOperation, applyWorkOperations } from '@/tree';
import {
  WAIVABLE_CONSTRAINTS,
  type WorkApplyResult,
  type WorkItem,
  type WorkOperation,
} from '@/types';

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

function waive(
  id: string,
  constraint: string,
  reason = '这一步的外部依赖永久下线了',
): WorkOperation {
  return { kind: 'waive', id, constraint, reason } as WorkOperation;
}

function expectOk(result: WorkApplyResult): Extract<WorkApplyResult, { ok: true }> {
  if (!result.ok) {
    throw new Error(`期望通过，实际被拒：${result.code} ${result.message}`);
  }
  return result;
}

function expectReject(
  result: WorkApplyResult,
  code: string,
): Extract<WorkApplyResult, { ok: false }> {
  if (result.ok) {
    throw new Error(`期望被拒（${code}），实际通过`);
  }
  expect(result.code).toBe(code);
  return result;
}

function find(result: WorkApplyResult, id: string): WorkItem {
  const found = expectOk(result).items.find((entry) => entry.id === id);
  if (found === undefined) {
    throw new Error(`结果集里没有 ${id}`);
  }
  return found;
}

// ── 9.5 封闭枚举与理由必填 ────────────────────────────────────────────────

describe('waive 是一次独立操作', () => {
  it('可豁免的约束恰好三条，多一条少一条都是契约变更', () => {
    // 第三条 `awaiting-dependency` 是 `dependsOn` 判据取 `done` 的代价：一条永久失败的
    // 前置会把整条链钉死，出路只能是显式豁免（`topos-team-activity` 的 D1）。
    // 它同时是一次协议增补（`WORK_VIEW_WAIVED_CONSTRAINTS`，次版本 17）——
    // 只落盘不呈现等于没留痕。
    expect([...WAIVABLE_CONSTRAINTS]).toEqual(['required', 'open-children', 'awaiting-dependency']);
  });

  it('理由为空被拒', () => {
    for (const reason of ['', '   ']) {
      expectReject(
        applyWorkOperation([item('a', { required: true })], waive('a', 'required', reason)),
        'invalid-input',
      );
    }
  });

  it('结构性约束逐个断言：一条都豁免不了', () => {
    // 它们不是"可以被推翻的判断"，是树自身的完整性——豁免一次成环得到的不是放宽的树，
    // 是一棵读不出来的树。
    const structural = ['layer-busy', 'cycle', 'scope-mismatch', 'illegal-transition'];

    for (const constraint of structural) {
      expectReject(applyWorkOperation([item('a')], waive('a', constraint)), 'not-waivable');
    }
  });

  it('拼错的约束名同样被拒，不被静默忽略', () => {
    // 静默忽略的话，一次拼错的豁免会表现为"豁免了但没生效"，而模型只会反复重试。
    expectReject(applyWorkOperation([item('a')], waive('a', 'requird')), 'not-waivable');
  });

  it('不存在的项走 not-found', () => {
    expectReject(applyWorkOperation([item('a')], waive('missing', 'required')), 'not-found');
  });

  it('豁免不动状态，也不动别的任何字段', () => {
    const original = item('a', {
      status: 'failed',
      required: true,
      needsApproval: true,
      detail: '细节',
      terminalReason: '外部依赖 404',
    });

    const waived = find(applyWorkOperation([original], waive('a', 'required')), 'a');

    expect({ ...waived, waivers: undefined }).toEqual({ ...original, waivers: undefined });
  });

  it('纯函数：不就地改写入参，同参两次逐字相同', () => {
    const input = [item('a', { required: true })];
    const before = structuredClone(input);

    applyWorkOperation(input, waive('a', 'required'));

    expect(input).toEqual(before);
    expect(JSON.stringify(applyWorkOperation(input, waive('a', 'required')))).toBe(
      JSON.stringify(applyWorkOperation(input, waive('a', 'required'))),
    );
  });
});

// ── 9.6 不改写原字段 ──────────────────────────────────────────────────────

describe('豁免不改写原字段', () => {
  it('被豁免的必经项仍记录着自己是必经的', () => {
    const waived = find(
      applyWorkOperation([item('a', { required: true })], waive('a', 'required', '依赖方永久下线')),
      'a',
    );

    // 抹掉 `required` 的话，事后只看得到「这一项本来就不必经」，
    // 看不到「这里有一条硬约束被人豁免过」——而后者才是审计要的东西。
    expect(waived.required).toBe(true);
  });

  it('豁免与被豁免的约束并存，且带着当时的理由', () => {
    const waived = find(
      applyWorkOperation([item('a', { required: true })], waive('a', 'required', '依赖方永久下线')),
      'a',
    );

    expect(waived.waivers).toEqual([{ constraint: 'required', reason: '依赖方永久下线' }]);
  });

  it('豁免随工作项一起交出去，对用户可见而不是只留在落盘记录里', () => {
    const result = expectOk(
      applyWorkOperation([item('a', { required: true })], waive('a', 'required')),
    );

    expect(result.changed).toEqual(['a']);
    expect(result.items.find((entry) => entry.id === 'a')?.waivers).toHaveLength(1);
  });

  it('两次豁免两条记录，各带各的理由', () => {
    const result = applyWorkOperations(
      [item('a', { required: true })],
      [
        waive('a', 'required', '第一次：等不到了'),
        waive('a', 'open-children', '第二次：这条线整体作废'),
      ],
    );

    expect(find(result, 'a').waivers).toEqual([
      { constraint: 'required', reason: '第一次：等不到了' },
      { constraint: 'open-children', reason: '第二次：这条线整体作废' },
    ]);
  });
});

// ── 9.7 waive open-children 之后可完成并级联，但吞不掉 required ───────────

describe('waive open-children', () => {
  const tree = (over: Partial<WorkItem> = {}): WorkItem[] => [
    item('root'),
    item('open', { parentId: 'root', status: 'in_progress', ...over }),
  ];

  it('未豁免时父项 done 被拒', () => {
    expectReject(
      applyWorkOperation(tree(), { kind: 'update', id: 'root', status: 'done' }),
      'open-children',
    );
  });

  it('豁免之后父项可 done，未了结的后代被级联收尾', () => {
    const waived = expectOk(applyWorkOperation(tree(), waive('root', 'open-children')));

    const result = expectOk(
      applyWorkOperation(waived.items, { kind: 'update', id: 'root', status: 'done' }),
    );

    expect(result.items.find((entry) => entry.id === 'root')?.status).toBe('done');
    expect(result.cascaded).toEqual(['open']);
    expect(result.items.find((entry) => entry.id === 'open')?.status).toBe('cancelled');
    expect(result.items.find((entry) => entry.id === 'open')?.terminalReason).toContain('root');
  });

  it('豁免只对被豁免的那一项生效，不惠及兄弟', () => {
    const items = [
      item('r1'),
      item('c1', { parentId: 'r1' }),
      item('r2'),
      item('c2', { parentId: 'r2' }),
    ];

    const waived = expectOk(applyWorkOperation(items, waive('r1', 'open-children')));

    expect(
      find(applyWorkOperation(waived.items, { kind: 'update', id: 'r1', status: 'done' }), 'r1')
        .status,
    ).toBe('done');
    expectReject(
      applyWorkOperation(waived.items, { kind: 'update', id: 'r2', status: 'done' }),
      'open-children',
    );
  });

  it('豁免 open-children 吞不掉必经的子项——跳过一个必经项要单独豁免它', () => {
    // 两条约束表达的是两件事：`open-children` 是"这些收尾我认了"，
    // `required` 是"这一步非做不可"。让前者顺手盖掉后者，`[必经]` 就成了摆设。
    const waived = expectOk(
      applyWorkOperation(tree({ required: true }), waive('root', 'open-children')),
    );

    const rejected = expectReject(
      applyWorkOperation(waived.items, { kind: 'update', id: 'root', status: 'done' }),
      'required-pending',
    );
    expect(rejected.details?.openChildren).toEqual(['open']);
  });

  it('两次豁免两条记录之后才放行', () => {
    const waived = expectOk(
      applyWorkOperations(tree({ required: true }), [
        waive('root', 'open-children', '这条线整体作废'),
        waive('open', 'required', '这一步已永久失败'),
      ]),
    );

    const result = expectOk(
      applyWorkOperation(waived.items, { kind: 'update', id: 'root', status: 'done' }),
    );

    expect(result.cascaded).toEqual(['open']);
    // 两条豁免各自留痕，事后查得出这里发生过两次决定。
    expect(result.items.find((entry) => entry.id === 'root')?.waivers).toHaveLength(1);
    expect(result.items.find((entry) => entry.id === 'open')?.waivers).toHaveLength(1);
  });

  it('豁免 open-children 不放宽取消：放弃本来就无条件生效', () => {
    const result = expectOk(
      applyWorkOperation(tree({ required: true }), {
        kind: 'update',
        id: 'root',
        status: 'cancelled',
      }),
    );

    // 必经的子项照样被级联收尾，不需要任何豁免——放弃是个决定，不是一句声称。
    expect(result.cascaded).toEqual(['open']);
  });

  it('豁免 required 不等于豁免 open-children', () => {
    const waived = expectOk(applyWorkOperation(tree(), waive('root', 'required')));

    expectReject(
      applyWorkOperation(waived.items, { kind: 'update', id: 'root', status: 'done' }),
      'open-children',
    );
  });
});
