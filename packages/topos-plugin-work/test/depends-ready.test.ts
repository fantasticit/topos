/**
 * **依赖满足了会怎样**：就绪判据、进入进行中那道闸门，以及前置完成时后继**自动解开**
 * （`openspec/changes/topos-team-activity` 的 D1 与 D2）。
 *
 * `depends.test.ts` 测的是**声明立不立得住**（成环 / 跨作用域 / 悬空），这一份测的是
 * **声明立住之后它管什么用**。分两份文件是因为失败形态完全不同：那边是"建项当场被拒"，
 * 这边是"没人报错，而活永远派不出去 / 永远解不开"。
 *
 * 三条本文件反复钉的性质，每一条都对应一个真实的坏结局：
 *
 *  1. **判据是 `done` 不是"终态"**——放宽它等于"前置失败了，后继照样被派出去做一件
 *     输入不存在的活"。同一个仓库里 `gates.ts` 的必经项早就这么裁决过，两条同类约束
 *     不许给出两个答案。
 *  2. **闸门必须真的挡住**——没有它，`dependsOn` 只是装饰：声明得下、查得到、界面上
 *     画得出，而一次 `update status=in_progress` 照样把活派出去。
 *  3. **前置落 `done` 时后继要自己解开**——`resumeBlocked` 此前全仓零调用者，也就是说
 *     一条"等依赖"的项永远不会自动解开，而没有任何地方会报错。
 *
 * 断言一律钉在**拒绝码与结构化细节**上，不钉文案（与 `tree.test.ts` / `depends.test.ts`
 * 同规矩）。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createLocalEventStore } from '@topos/core/testing';
import { readyOf } from '@/depends';
import { createWorkStore } from '@/store';
import { applyWorkOperation, applyWorkOperations } from '@/tree';
import { buildWorkView } from '@/view';
import type { WorkApplyResult, WorkId, WorkItem, WorkOperation, WorkStatus } from '@/types';

// ── 夹具 ──────────────────────────────────────────────────────────────────

function item(id: string, over: Partial<WorkItem> = {}): WorkItem {
  return {
    id,
    title: `任务 ${id}`,
    status: 'pending',
    scope: 'session',
    assignee: { kind: 'self' },
    origin: { kind: 'model' },
    ...over,
  };
}

function indexOf(items: readonly WorkItem[]): ReadonlyMap<WorkId, WorkItem> {
  return new Map(items.map((entry) => [entry.id, entry]));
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

function start(id: string): WorkOperation {
  return { kind: 'update', id, status: 'in_progress' };
}

function settle(id: string, status: WorkStatus): WorkOperation {
  return { kind: 'update', id, status };
}

function waive(id: string, constraint: string, reason = '这个前置永久失败了'): WorkOperation {
  return { kind: 'waive', id, constraint, reason } as WorkOperation;
}

// ── 就绪判据 ──────────────────────────────────────────────────────────────

describe('就绪判据：前置是否**全部 done**', () => {
  it('没有声明的项恒为就绪——老工作项一条新判据都不过', () => {
    const items = [item('a'), item('b', { dependsOn: [] })];

    expect(readyOf(indexOf(items), item('a'))).toEqual({ ready: true });
    expect(readyOf(indexOf(items), item('b', { dependsOn: [] }))).toEqual({ ready: true });
  });

  it('前置 done 才算数：pending / in_progress / blocked 一律不就绪', () => {
    for (const status of ['pending', 'in_progress', 'blocked'] as const) {
      const dep = item('t1', {
        status,
        ...(status === 'blocked'
          ? { blockReason: { kind: 'awaiting-user' as const, requestId: 'q1' } }
          : {}),
      });
      const entry = item('t3', { dependsOn: ['t1'] });

      expect(readyOf(indexOf([dep, entry]), entry)).toEqual({ ready: false, waitingFor: 't1' });
    }

    const done = item('t1', { status: 'done' });
    const waiting = item('t3', { dependsOn: ['t1'] });
    expect(readyOf(indexOf([done, waiting]), waiting)).toEqual({ ready: true });
  });

  it('**failed / cancelled 的前置同样挡住后继**——判据是"必须完成"不是"必须收尾"', () => {
    // 这一条是与 `gates.ts` 的必经项对齐的那次裁决（D1）。放宽成"终态就算不等了"的代价
    // 是：前置失败了，后继照样被派出去做一件输入根本不存在的活。
    for (const status of ['failed', 'cancelled'] as const) {
      const entry = item('t3', { dependsOn: ['t1'] });
      const items = [item('t1', { status }), entry];

      expect(readyOf(indexOf(items), entry)).toEqual({ ready: false, waitingFor: 't1' });
    }
  });

  it('多个前置：差一个都不就绪，且欠着的按**声明顺序**取第一个', () => {
    const entry = item('t3', { dependsOn: ['t1', 't2'] });
    const half = [item('t1', { status: 'done' }), item('t2'), entry];
    const none = [item('t1'), item('t2'), entry];
    const all = [item('t1', { status: 'done' }), item('t2', { status: 'done' }), entry];

    expect(readyOf(indexOf(half), entry)).toEqual({ ready: false, waitingFor: 't2' });
    // 顺序即声明顺序，不按标识或时间重排：重排会让界面上"在等谁"每次刷新换一个人。
    expect(readyOf(indexOf(none), entry)).toEqual({ ready: false, waitingFor: 't1' });
    expect(readyOf(indexOf(all), entry)).toEqual({ ready: true });
  });

  it('解析不到的前置判**未满足**（fail closed），不是"当它不存在就放行"', () => {
    // dsh 在这一点上不自洽：调度器当它未满足、面板画成可开工。别把那份不自洽抄过来。
    const entry = item('t3', { dependsOn: ['幽灵'] });

    expect(readyOf(indexOf([entry]), entry)).toEqual({ ready: false, waitingFor: '幽灵' });
  });

  it('被豁免掉 awaiting-dependency 的前置不再挡人', () => {
    // 判据取 `done` 的代价就是这条出路：一条永久失败的前置否则会把整条链钉死。
    const entry = item('t3', { dependsOn: ['t1'] });
    const dead = item('t1', {
      status: 'failed',
      waivers: [{ constraint: 'awaiting-dependency', reason: '上游永久下线' }],
    });

    expect(readyOf(indexOf([dead, entry]), entry)).toEqual({ ready: true });
  });

  it('豁免只对被豁免的那一条约束生效：waive required 不解开依赖', () => {
    const entry = item('t3', { dependsOn: ['t1'] });
    const dead = item('t1', {
      status: 'failed',
      waivers: [{ constraint: 'required', reason: '这一步不必经了' }],
    });

    expect(readyOf(indexOf([dead, entry]), entry)).toEqual({ ready: false, waitingFor: 't1' });
  });
});

// ── 闸门 ──────────────────────────────────────────────────────────────────

describe('闸门：前置没全 done 不许进进行中', () => {
  const pair = (over: Partial<WorkItem> = {}): WorkItem[] => [
    item('t1', over),
    item('t3', { dependsOn: ['t1'] }),
  ];

  it('前置还没完成时进不去，且细节里指名挡着的是谁', () => {
    // 没有这道闸，`dependsOn` 只是装饰：声明得下、查得到，而活照样派得出去。
    const rejection = expectReject(applyWorkOperation(pair(), start('t3')), 'required-pending');

    // 只写进 message 的话，调用方只能去解析一句中文，而那句话改一次措辞全体失效。
    expect(rejection.details?.conflictingId).toBe('t1');
  });

  it('前置 failed 时同样进不去——这正是判据取 done 的目的', () => {
    expectReject(applyWorkOperation(pair({ status: 'failed' }), start('t3')), 'required-pending');
  });

  it('前置 done 之后放行', () => {
    expect(find(applyWorkOperation(pair({ status: 'done' }), start('t3')), 't3').status).toBe(
      'in_progress',
    );
  });

  it('豁免掉那个前置之后放行', () => {
    const waived = expectOk(
      applyWorkOperation(pair({ status: 'failed' }), waive('t1', 'awaiting-dependency')),
    );

    expect(find(applyWorkOperation(waived.items, start('t3')), 't3').status).toBe('in_progress');
  });

  it('建项时直接建成进行中走**同一道闸**，否则那是一条绕过去的暗道', () => {
    const rejection = expectReject(
      applyWorkOperation([item('t1')], {
        kind: 'create',
        item: item('t3', { status: 'in_progress', dependsOn: ['t1'] }),
      }),
      'required-pending',
    );

    expect(rejection.details?.conflictingId).toBe('t1');
  });

  it('闸门只在**进入那一刻**判：已经在跑的项改标题不被追认成非法', () => {
    // 读盘可能读到一条本不变量落地之前写下的记录；拒绝那次更新救不回任何东西，
    // 只会让标题改不动（与 `gates.ts` 文件头第 3 条同一条纪律）。
    const items = [item('t1'), item('t3', { status: 'in_progress', dependsOn: ['t1'] })];

    expect(
      find(applyWorkOperation(items, { kind: 'update', id: 't3', title: '改个名' }), 't3').title,
    ).toBe('改个名');
  });

  it('这道闸**只管进入进行中**：受阻与放弃照旧，不会被依赖钉死', () => {
    // 挡住 `blocked` 的话，一条"我在等 t1"的项连"我在等 t1"都记不下来；
    // 挡住 `cancelled` 的话，级联收尾会整批被拒，父项永远收不了尾。
    expect(find(applyWorkOperation(pair(), settle('t3', 'cancelled')), 't3').status).toBe(
      'cancelled',
    );
    expect(
      find(
        applyWorkOperation(pair(), {
          kind: 'update',
          id: 't3',
          status: 'blocked',
          blockReason: { kind: 'awaiting-dependency', workId: 't1' },
        }),
        't3',
      ).status,
    ).toBe('blocked');
  });

  /**
   * **直接置为完成同样挡住**（这一条是后补的裁决，此前是一个写成用例的已知口子）。
   *
   * 只挡"进入进行中"的话，跳过一个前置只需要一次 `pending → done`——与必经那条
   * （`gates.ts` 的 `requiredProblem` 覆盖两个状态）在同一个问题上给出两个答案。
   *
   * 更硬的理由不是"对齐"：t3 声明了要等 t1，而 t1 还没完就把 t3 记成 done，
   * **是在断言一件假话**——它的输入根本不存在。工作项树是要被重放、被审计的账，
   * 一条假的终态比一条挡住的操作贵得多。
   */
  it('直接置为完成也被挡住，不能靠一次 pending → done 跳过前置', () => {
    const rejected = applyWorkOperation(pair(), settle('t3', 'done'));

    expect(rejected.ok).toBe(false);
    // 拒绝要点得出挡人的是谁——与进入进行中那条同一个码、同一份 details。
    expect(rejected.ok ? undefined : rejected.details?.conflictingId).toBe('t1');
  });

  it('前置齐了之后，直接置为完成照常放行', () => {
    const ready = applyWorkOperation(
      [item('t1', { status: 'done' }), item('t3', { dependsOn: ['t1'] })],
      settle('t3', 'done'),
    );

    expect(find(ready, 't3').status).toBe('done');
  });

  it('老工作项（没有 dependsOn）进进行中逐字不变', () => {
    expect(find(applyWorkOperation([item('a')], start('a')), 'a').status).toBe('in_progress');
  });
});

// ── 自动落受阻（D2 的**设置**那一半）──────────────────────────────────────

/**
 * **建项时前置还没满足，这一项就该建成受阻的。**
 *
 * D2 那张分工表两半：`blockReason` 由 `dependsOn` 与各项状态**驱动**。此前只落地了
 * 解除那一半（上面那一节），设置那一半全仓一处都没有——`work_create` 把状态硬编成
 * `pending`，也没有任何别的 `pending → blocked` 迁移。于是一条等着前置的项**安静停在
 * 待办上**，而 D2 自己写下的后果真实存在：`view.ts` 的裁剪面只捞 `blocked` 的项，
 * 那一项在不聚焦时模型根本看不见（本节最后一条钉的就是它）。
 */
describe('建项时前置未满足：落成受阻，不是停在待办（D2）', () => {
  it('声明的前置还没完成时，新项建出来就是受阻的，且指名在等谁', () => {
    const created = expectOk(
      applyWorkOperations(
        [item('t1')],
        [{ kind: 'create', item: item('t2', { dependsOn: ['t1'] }) }],
      ),
    );

    expect(find(created, 't2').status).toBe('blocked');
    expect(find(created, 't2').blockReason).toEqual({
      kind: 'awaiting-dependency',
      workId: 't1',
    });
  });

  /** 「卡在谁」与运行期同一份判据：按**声明顺序**取第一个还没完成的。 */
  it('多个前置时，卡在声明顺序里第一个没完成的那一个', () => {
    const created = expectOk(
      applyWorkOperations(
        [item('t1', { status: 'done' }), item('t2'), item('t3')],
        [{ kind: 'create', item: item('t4', { dependsOn: ['t1', 't2', 't3'] }) }],
      ),
    );

    expect(find(created, 't4').blockReason).toEqual({
      kind: 'awaiting-dependency',
      workId: 't2',
    });
  });

  /** **前置早就齐了就不许无谓地受阻**——否则每一条依赖声明都得靠一次 done 才解得开。 */
  it('前置已经全部完成时，新项照旧落在待办上', () => {
    const created = expectOk(
      applyWorkOperations(
        [item('t1', { status: 'done' })],
        [{ kind: 'create', item: item('t2', { dependsOn: ['t1'] }) }],
      ),
    );

    expect(find(created, 't2').status).toBe('pending');
    expect(find(created, 't2').blockReason).toBeUndefined();
  });

  /** 没有声明的项一个字不变：老工作项走的还是老路。 */
  it('没有 dependsOn 的新项逐字不变', () => {
    const created = expectOk(applyWorkOperations([], [{ kind: 'create', item: item('t1') }]));

    expect(find(created, 't1').status).toBe('pending');
  });

  /**
   * **只接管待办那一档。** 调用方明确说"现在就开工"时，它该听见一句**拒绝**，
   * 而不是被悄悄改成另一个状态——后者会让一次说不通的请求看起来成功了。
   */
  it('直接建成进行中的仍然被拒，不被悄悄改成受阻', () => {
    const rejected = expectReject(
      applyWorkOperations(
        [item('t1')],
        [{ kind: 'create', item: item('t2', { dependsOn: ['t1'], status: 'in_progress' }) }],
      ),
      'required-pending',
    );

    expect(rejected.details?.conflictingId).toBe('t1');
  });

  /** 闭环：建出来是受阻的，前置一落 `done` 它自己回到待办，不需要谁再改一次。 */
  it('前置完成之后，这一项自己回到待办', () => {
    const created = expectOk(
      applyWorkOperations(
        [item('t1')],
        [{ kind: 'create', item: item('t2', { dependsOn: ['t1'] }) }],
      ),
    );

    // **闭环的前半截也要断**：不断它的话，一个压根不落受阻的实现照样绿（它一直是待办）。
    expect(find(created, 't2').status).toBe('blocked');

    const done = expectOk(applyWorkOperation(created.items, settle('t1', 'done')));

    expect(find(done, 't2').status).toBe('pending');
    expect(find(done, 't2').blockReason).toBeUndefined();
  });

  /**
   * **这一条是 D2 当初给出的理由本身。** 裁剪面只捞受阻项与焦点那一圈；停在待办的话，
   * 一个埋在别处的等待项在不聚焦时**模型一个字都看不到**——它据此以为自己什么都没安排。
   */
  it('不聚焦时模型也看得见它：裁剪面捞得到（这正是 D2 选 blocked 的理由）', () => {
    const created = expectOk(
      applyWorkOperations(
        [item('root'), item('deep', { parentId: 'root' }), item('t1', { parentId: 'root' })],
        [{ kind: 'create', item: item('waiting', { parentId: 'deep', dependsOn: ['t1'] }) }],
      ),
    );

    const view = buildWorkView(created.items, { focusId: 't1' });

    expect(view.items.map((one) => one.id)).toContain('waiting');
  });
});

// ── 自动解开 ──────────────────────────────────────────────────────────────

describe('前置落 done 时，等着它的项自动解开（D2）', () => {
  /** t3 依赖 t1、t2，且已经如实记着"此刻卡在 t1"。 */
  const chain = (): WorkItem[] => [
    item('t1'),
    item('t2'),
    item('t3', {
      status: 'blocked',
      blockReason: { kind: 'awaiting-dependency', workId: 't1' },
      dependsOn: ['t1', 't2'],
    }),
  ];

  it('t1、t2 都 done 之后 t3 自己回到待办；只有一个 done 时**不解开**', () => {
    const one = expectOk(applyWorkOperation(chain(), settle('t1', 'done')));
    expect(find(one, 't3').status).toBe('blocked');

    const both = expectOk(applyWorkOperation(one.items, settle('t2', 'done')));
    expect(find(both, 't3').status).toBe('pending');
    // 受阻原因是"此刻卡在谁"，不卡着了就得清掉：留着的话下游会据它把一个早已就绪的项
    // 当成还在等人。
    expect(find(both, 't3').blockReason).toBeUndefined();
    // 声明不随状态被抹掉——它回答的是"按设计要等谁"，一条静态事实。
    expect(find(both, 't3').dependsOn).toEqual(['t1', 't2']);
  });

  it('第一个前置完成时，"卡在谁"改指第二个', () => {
    // 不改指的话，受阻原因会**冻在 t1 身上**，于是 t2 完成时它谁都匹配不上，永远解不开
    // ——正是"等依赖的项永远不会自动解开"那个洞的另一种形态。
    const one = expectOk(applyWorkOperation(chain(), settle('t1', 'done')));

    expect(find(one, 't3').blockReason).toEqual({ kind: 'awaiting-dependency', workId: 't2' });
    // 改指也是一次真实变更，要出现在 changed 里，否则界面收不到这一帧。
    expect(one.changed).toEqual(['t1', 't3']);
  });

  it('解开的项出现在 changed 里，下游据它发帧', () => {
    const one = expectOk(applyWorkOperation(chain(), settle('t1', 'done')));

    expect(expectOk(applyWorkOperation(one.items, settle('t2', 'done'))).changed).toEqual([
      't2',
      't3',
    ]);
  });

  it('**只有 done 触发**：前置 failed / cancelled 时后继不解开', () => {
    for (const status of ['failed', 'cancelled'] as const) {
      const result = expectOk(applyWorkOperation(chain(), settle('t1', status)));

      expect(find(result, 't3').status).toBe('blocked');
      expect(find(result, 't3').blockReason).toEqual({ kind: 'awaiting-dependency', workId: 't1' });
    }
  });

  it('**只有 done 触发**（判在触发处，不是判在就绪那一层）', () => {
    // 上一条其实杀不死"任一终态都触发"这个变异：t3 有声明，一条 failed 的前置在就绪判据
    // 那一层就把它拦住了，于是触发处放宽与否都看不出来。有区分力的是**没有声明、只有一条
    // 手写受阻原因**的项——那时就绪判据恒为真，唯一还在把关的就是"触发的是不是 done"。
    const manual = (): WorkItem[] => [
      item('t1'),
      item('t3', { status: 'blocked', blockReason: { kind: 'awaiting-dependency', workId: 't1' } }),
    ];

    for (const status of ['failed', 'cancelled'] as const) {
      const result = expectOk(applyWorkOperation(manual(), settle('t1', status)));

      // 前置失败了却把后继放出去，等于派一件输入根本不存在的活——出路是显式豁免，
      // 不是自动放行（D1）。
      expect(find(result, 't3').status).toBe('blocked');
      expect(result.changed).toEqual(['t1']);
    }
  });

  it('豁免掉那个前置同样解开它挡着的项', () => {
    // 豁免与落 done 是同一件事的两种发生方式（"这一项不再挡人了"），因此走同一条恢复
    // 路径。不接的话，豁免就是一个说了不算的决定：约束确实不作数了，而项还停在受阻。
    const dead = applyWorkOperations(chain(), [
      settle('t1', 'failed'),
      settle('t2', 'done'),
      waive('t1', 'awaiting-dependency'),
    ]);

    expect(find(dead, 't3').status).toBe('pending');
  });

  it('豁免别的约束不会顺手解开谁', () => {
    const result = applyWorkOperations(chain(), [
      settle('t1', 'failed'),
      waive('t1', 'required', '这一步不必经了'),
    ]);

    expect(find(result, 't3').status).toBe('blocked');
  });

  it('解开落到**待办**而不是进行中——占不占该层名额是另一个决定', () => {
    const items = [
      item('p'),
      item('t1', { parentId: 'p' }),
      item('busy', { parentId: 'p', status: 'in_progress' }),
      item('t3', {
        parentId: 'p',
        status: 'blocked',
        blockReason: { kind: 'awaiting-dependency', workId: 't1' },
        dependsOn: ['t1'],
      }),
    ];

    const result = expectOk(applyWorkOperation(items, settle('t1', 'done')));

    // 直接置为进行中会与 busy 撞车，于是恢复要么失败、要么就得为它破例——
    // 一个为自动恢复开的例外，等于同层单一进行中这条不变量不存在。
    expect(find(result, 't3').status).toBe('pending');
    expect(find(result, 'busy').status).toBe('in_progress');
  });

  it('没有 dependsOn、只有一条手写受阻原因的项照样被解开', () => {
    // 这正是本次要补的那个洞：`resumeBlocked` 支持 `awaiting-dependency` 却全仓零调用者，
    // 于是今天一条"等依赖"的项永远不会自动解开，且没有任何地方会报错。
    const items = [
      item('t1'),
      item('t3', { status: 'blocked', blockReason: { kind: 'awaiting-dependency', workId: 't1' } }),
    ];

    expect(find(applyWorkOperation(items, settle('t1', 'done')), 't3').status).toBe('pending');
  });

  it('等的是别人的项不受牵连', () => {
    const items = [
      item('t1'),
      item('other'),
      item('t3', {
        status: 'blocked',
        blockReason: { kind: 'awaiting-dependency', workId: 'other' },
      }),
    ];

    expect(find(applyWorkOperation(items, settle('t1', 'done')), 't3').status).toBe('blocked');
  });

  it('等着的是审批 / 用户应答时，一个 done 解不开它', () => {
    const items = [
      item('t1'),
      item('t3', {
        status: 'blocked',
        blockReason: { kind: 'awaiting-approval', approvalId: 'ap-1' },
        dependsOn: ['t1'],
      }),
    ];

    expect(find(applyWorkOperation(items, settle('t1', 'done')), 't3').status).toBe('blocked');
  });

  it('终态项身上残留的旧原因不会被一次 done 复活', () => {
    const items = [
      item('t1'),
      item('zombie', {
        status: 'cancelled',
        blockReason: { kind: 'awaiting-dependency', workId: 't1' },
      }),
    ];

    expect(find(applyWorkOperation(items, settle('t1', 'done')), 'zombie').status).toBe(
      'cancelled',
    );
  });

  it('级联收尾与自动解开互不干扰：父项 done 的同一次操作里两件事都发生', () => {
    const items = [
      item('root'),
      item('kid', { parentId: 'root', status: 'in_progress' }),
      item('t3', {
        status: 'blocked',
        blockReason: { kind: 'awaiting-dependency', workId: 'root' },
        dependsOn: ['root'],
      }),
      item('waived', {
        parentId: 'root',
        status: 'pending',
      }),
    ];
    const ready = expectOk(applyWorkOperation(items, waive('root', 'open-children')));

    const result = expectOk(applyWorkOperation(ready.items, settle('root', 'done')));

    expect(result.cascaded).toEqual(['kid', 'waived']);
    // 被级联收尾的是 `cancelled`，不是 `done`，因此它们谁都不触发解开；而 root 自己触发了。
    expect(find(result, 't3').status).toBe('pending');
  });

  it('老工作项：一棵没有任何依赖声明的树，落 done 的行为逐字不变', () => {
    const items = [item('a'), item('b')];

    const result = expectOk(applyWorkOperation(items, settle('a', 'done')));

    expect(result.changed).toEqual(['a']);
    expect(result.cascaded).toBeUndefined();
    expect(find(result, 'b')).toEqual(item('b'));
  });

  it('纯函数：不就地改写入参，同参两次逐字相同', () => {
    const input = chain();
    const before = structuredClone(input);

    applyWorkOperation(input, settle('t1', 'done'));

    expect(input).toEqual(before);
    expect(JSON.stringify(applyWorkOperation(input, settle('t1', 'done')))).toBe(
      JSON.stringify(applyWorkOperation(input, settle('t1', 'done'))),
    );
  });
});

// ── 接线 ──────────────────────────────────────────────────────────────────

describe('接线：走 WorkStore 落盘，再读回来', () => {
  const roots: string[] = [];

  afterEach(async () => {
    await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
  });

  async function newRoot(): Promise<string> {
    const root = await mkdtemp(path.join(tmpdir(), 'topos-depends-'));
    roots.push(root);
    return root;
  }

  /** 注入**真的** `applyWorkOperation`——`runtime.ts:149` 装的就是它。 */
  function openStore(root: string): ReturnType<typeof createWorkStore> {
    return createWorkStore({
      session: {
        sessionId: 'sess-1',
        streamId: 'sess-1',
        store: createLocalEventStore({ root: path.join(root, 'session-work') }),
      },
      workspaceStore: createLocalEventStore({ root }),
      applyOperation: applyWorkOperation,
    });
  }

  it('两个前置都 done 之后重新 load，t3 就是待办——重放同样得出它', async () => {
    // 这条钉的是**接线**：解开发生在 `applyWorkOperation` 内部，而那是所有写入路径
    // （工具面、执行体收尾、孤儿回收）共同的必经之地，落盘也只落原来那一条 `update`
    // 记录。挂在某个写入点上就等着漏掉其中一条，而漏掉的表现是"前置早完了，后继一直
    // 等着"，没有任何地方会报错。
    const root = await newRoot();
    const store = openStore(root);
    for (const entry of [item('t1'), item('t2'), item('t3', { dependsOn: ['t1', 't2'] })]) {
      expectOk(await store.apply([{ kind: 'create', item: entry }]));
    }
    expectOk(
      await store.apply([
        {
          kind: 'update',
          id: 't3',
          status: 'blocked',
          blockReason: { kind: 'awaiting-dependency', workId: 't1' },
        },
      ]),
    );

    expectOk(await store.apply([settle('t1', 'done')]));
    const half = (await store.load()).find((entry) => entry.id === 't3');
    expect(half?.status).toBe('blocked');
    expect(half?.blockReason).toEqual({ kind: 'awaiting-dependency', workId: 't2' });

    const result = expectOk(await store.apply([settle('t2', 'done')]));
    expect(result.changed).toContain('t3');

    // **换一个 store 实例**从盘上重建：进程内那份状态一个字节都不带过来，于是这一条
    // 同时钉住"解开在重放里是可复现的"——盘上只有那两条 `update done` 记录，t3 回到
    // 待办这件事必须由重放重新算出来。
    const reopened = await openStore(root).load();
    expect(reopened.find((entry) => entry.id === 't3')?.status).toBe('pending');
    expect(reopened.find((entry) => entry.id === 't3')?.blockReason).toBeUndefined();
  });
});

describe('前置结果交接', () => {
  const waiting = item('consumer', { dependsOn: ['source'], requiresOutput: true });

  it('结构化交接等待已落盘结果，即使原依赖被豁免', () => {
    const failed = item('source', {
      status: 'failed',
      waivers: [{ constraint: 'awaiting-dependency', reason: '人工复核另行处理' }],
    });
    const missing = item('source', { status: 'done' });
    const delivered = item('source', { status: 'done', outputLocator: 'accepted' });
    for (const dependency of [failed, missing]) {
      expect(readyOf(indexOf([dependency]), waiting)).toEqual({
        ready: false,
        waitingFor: 'source',
      });
    }
    expect(readyOf(indexOf([delivered]), waiting)).toEqual({ ready: true });
  });

  it('完成必须携带本次结果，重开后旧结果不能再次放行前置', () => {
    const running = item('source', { status: 'in_progress', requiresOutput: true, attempt: 1 });
    expectReject(applyWorkOperation([running], settle('source', 'done')), 'invalid-input');
    const settled = expectOk(
      applyWorkOperation([running], {
        kind: 'update',
        id: 'source',
        status: 'done',
        ifAttempt: 1,
        outputLocator: 'accepted',
      }),
    );
    const reopened = expectOk(applyWorkOperation(settled.items, { kind: 'reopen', id: 'source' }));
    expect(reopened.items[0]?.outputLocator).toBeUndefined();
    const retry = expectOk(applyWorkOperation(reopened.items, start('source')));
    expect(retry.items[0]?.attempt).toBe(2);
    expect(
      applyWorkOperation(retry.items, {
        kind: 'update',
        id: 'source',
        status: 'done',
        ifAttempt: 1,
        outputLocator: 'late',
      }).ok,
    ).toBe(false);
  });
});
