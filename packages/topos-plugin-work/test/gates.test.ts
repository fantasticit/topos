/**
 * **并发单位是「执行者的那一位」，不是「树上的那一层」**（`topos-team-orchestration` D4）。
 *
 * `gates.ts` 原本只有一档判据：同层只能有一项 `in_progress`，放开要在父项上标
 * `parallelChildren`。那是为**流程步骤**设计的——一层就是一串按顺序走的步骤。而带
 * `ref` 的执行者（今天只有团队成员那一支，但本包一个字都不认识"团队"）的约束是
 * **一个人一次一件**，与它挂在哪一层毫无关系：调用方完全可以把三个人的活挂在树的三个
 * 角落，也完全可以把同一个人的两件活挂在同一层。
 *
 * 于是判据分两档，**靠 `ExtensionAssignee.ref` 分流**：
 *
 *  1. 有 `ref`：只与**同 `ref` 的在跑项**冲突，**不看层**；
 *  2. 没有 `ref`：一个字不变，走原来那条同层名额。
 *
 * ## 本文件为什么不出现「成员」两个字
 *
 * `ref` 是**执行者信封自己声明的实例身份**，本包对它的取值一无所知——判据是"这一栏
 * 有没有值"，不是"它是不是一个团队成员名"。用例因此拿一个自造的 `extKind` 来测：
 * 换成任何别的带 `ref` 的执行者支，行为必须一模一样。拿真的成员执行者来测会让这条
 * 用例看上去在测团队，而它测的是本包的并发键。
 *
 * ## 判据落在 `applyWorkOperation` 上，不落在闸门函数上
 *
 * 闸门是内部切分（`tree.ts` 那段注释写着"让每个调用方去认识内部的切分，等于把一次
 * 纯粹的文件拆分变成一次公开契约变更"）。落在唯一入口上，闸门怎么重排都不假红，
 * 而一条真的绕过去的暗道一定红。
 */
import { describe, expect, it } from 'vitest';

import { applyWorkOperation, applyWorkOperations } from '@/tree';
import type {
  WorkApplyResult,
  WorkAssignee,
  WorkItem,
  WorkOperation,
  WorkRejectionCode,
} from '@/types';

/** 一支自造的、带实例身份的执行者。**本包不认识它是什么**，只认识它有 `ref`。 */
function operator(ref: string): WorkAssignee {
  return { kind: 'extension', extKind: 'test.operator', ref, params: {} };
}

/** 同一支执行者，但**没有实例身份**——它必须走原来那条同层名额。 */
function anonymous(): WorkAssignee {
  return { kind: 'extension', extKind: 'test.operator', params: {} };
}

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

/** 铺一棵树。**走真的施加路径**，因此铺设本身也受同一批不变量约束。 */
function seed(items: readonly WorkItem[]): readonly WorkItem[] {
  const result = applyWorkOperations(
    [],
    items.map((one) => ({ kind: 'create', item: one }) as const),
  );
  if (!result.ok) {
    throw new Error(`铺设失败：${result.code} ${result.message}`);
  }
  return result.items;
}

function start(items: readonly WorkItem[], id: string): WorkApplyResult {
  return applyWorkOperation(items, { kind: 'update', id, status: 'in_progress' });
}

function expectOk(result: WorkApplyResult): Extract<WorkApplyResult, { ok: true }> {
  if (!result.ok) {
    throw new Error(`期望通过，实际被拒：${result.code} ${result.message}`);
  }
  return result;
}

function expectReject(result: WorkApplyResult, code: WorkRejectionCode): string {
  if (result.ok) {
    throw new Error(`期望被拒（${code}），实际通过`);
  }
  expect(result.code).toBe(code);
  return result.message;
}

function statusOf(items: readonly WorkItem[], id: string): string | undefined {
  return items.find((one) => one.id === id)?.status;
}

describe('有实例身份的执行者：只与同一位冲突，不看层', () => {
  /**
   * **新行为，也是这条裁决的全部目的**：三个人并行不再需要调用方先建一个并行容器。
   *
   * 这一条在旧判据下必红——旧判据看的是"同层有没有人占着名额"，而 `busy` 就占着。
   */
  it('同层有一项普通的活在跑，另一位执行者的活照样开得起来', () => {
    const items = seed([item('busy'), item('mine', { assignee: operator('甲') })]);
    const running = expectOk(start(items, 'busy')).items;

    const result = expectOk(start(running, 'mine'));

    expect(statusOf(result.items, 'mine')).toBe('in_progress');
    expect(statusOf(result.items, 'busy')).toBe('in_progress');
  });

  /**
   * **不看层的另一半**：同一位在树的**别处**跑着，照样拒。
   *
   * 两项挂在不同父项下、各自那一层都空着——旧判据在这里一路放行，于是同一位执行者
   * 会被同时要求做两件事。
   */
  it('同一位在别的层里跑着时，他名下的下一项开不起来', () => {
    const items = seed([
      item('left'),
      item('right'),
      item('a', { parentId: 'left', assignee: operator('甲') }),
      item('b', { parentId: 'right', assignee: operator('甲') }),
    ]);
    const running = expectOk(start(items, 'a')).items;

    const message = expectReject(start(running, 'b'), 'layer-busy');

    // **指名道姓**：说得出是哪一位、正占着哪一项。只说一句"忙"的话，调用方没有任何
    // 线索该去推进谁，只会对同一项原地重试直到把步数耗光（`gates.ts` 文件头那条）。
    expect(message).toContain('甲');
    expect(message).toContain('a');
    expect(statusOf(running, 'b')).toBe('pending');
  });

  /**
   * 挡人的那一项要**机器可读地**透出去，不能只写进 message。
   *
   * **两项刻意挂在不同层**：同层的话，一个"看层"的实现照样能给出这个标识，
   * 这条用例就退化成了只测形状。变异检验（把「不看层」改成「看层」）逼出来的。
   */
  it('拒绝里带着占着位的那一项的标识，调用方不必去解析中文', () => {
    const items = seed([
      item('box'),
      item('a', { assignee: operator('甲') }),
      item('b', { parentId: 'box', assignee: operator('甲') }),
    ]);
    const running = expectOk(start(items, 'a')).items;

    const result = start(running, 'b');

    expect(result.ok).toBe(false);
    expect(result.ok === false ? result.details : undefined).toEqual({ conflictingId: 'a' });
  });

  /** 两位不同的执行者在**同一层**里同时开工——层锁对他们一句话都不说。 */
  it('同一层里两位不同的执行者同时开工', () => {
    const items = seed([
      item('a', { assignee: operator('甲') }),
      item('b', { assignee: operator('乙') }),
    ]);

    const result = expectOk(
      applyWorkOperations(items, [
        { kind: 'update', id: 'a', status: 'in_progress' },
        { kind: 'update', id: 'b', status: 'in_progress' },
      ] as readonly WorkOperation[]),
    );

    expect(statusOf(result.items, 'a')).toBe('in_progress');
    expect(statusOf(result.items, 'b')).toBe('in_progress');
  });
});

describe('没有实例身份的项：一个字不变', () => {
  /**
   * **非团队场景一个字不变**，这是 D4 承诺的另一半。
   *
   * 普通项没有 `ref`，走原来那条同层名额——而占着名额的那一位有没有 `ref` 与它无关。
   */
  it('同层有一位执行者在跑时，普通项开不起来', () => {
    const items = seed([item('busy', { assignee: operator('甲') }), item('plain')]);
    const running = expectOk(start(items, 'busy')).items;

    expectReject(start(running, 'plain'), 'layer-busy');
  });

  /** 带 `extKind` 但**不带 `ref`** 的执行者同样走老判据：分流的判据只有 `ref` 一条。 */
  it('执行者信封没声明实例身份时，仍然按同层名额判', () => {
    const items = seed([item('busy'), item('plain', { assignee: anonymous() })]);
    const running = expectOk(start(items, 'busy')).items;

    expectReject(start(running, 'plain'), 'layer-busy');
  });

  it('同层空着时普通项照常开工——这条闸没有被顺手放宽', () => {
    const items = seed([item('plain')]);

    expect(statusOf(expectOk(start(items, 'plain')).items, 'plain')).toBe('in_progress');
  });
});

describe('顺序约束与层锁分开判，因此一条都没丢', () => {
  /**
   * **必经**：同层排在前面的 `required` 项没完成，后面那一项开不起来——哪怕它有 `ref`。
   *
   * 层锁被放宽的是"这一层能不能同时开几个"，不是"这一步做完没有"。
   */
  it('同层前面的必经项没完成时，带实例身份的项照样被挡住', () => {
    const items = seed([
      item('step1', { required: true }),
      item('step2', { assignee: operator('甲') }),
    ]);

    expectReject(start(items, 'step2'), 'required-pending');
  });

  /** **前置**：`dependsOn` 与层锁本来就在两处判，放宽层锁碰不到它。 */
  it('声明的前置没完成时，带实例身份的项照样被挡住', () => {
    const items = seed([item('t1'), item('t2', { assignee: operator('甲'), dependsOn: ['t1'] })]);

    expectReject(start(items, 't2'), 'required-pending');
  });
});

describe('挪层这条路上的名额', () => {
  /**
   * **有 `ref` 的项换一层不可能新造出冲突**：它的冲突集合（同一位的在跑项）与层无关，
   * 一次移动一个成员都不增减。判它只会拦下一次本来无害的移动。
   */
  it('把一位执行者正在跑的项挪进一个有人在跑的层，不被拦', () => {
    const items = seed([
      item('box'),
      item('sitting', { parentId: 'box' }),
      item('moving', { assignee: operator('甲') }),
    ]);
    const running = expectOk(
      applyWorkOperations(items, [
        { kind: 'update', id: 'sitting', status: 'in_progress' },
        { kind: 'update', id: 'moving', status: 'in_progress' },
      ] as readonly WorkOperation[]),
    ).items;

    const result = expectOk(
      applyWorkOperation(running, { kind: 'update', id: 'moving', parentId: 'box' }),
    );

    expect(result.items.find((one) => one.id === 'moving')?.parentId).toBe('box');
  });

  /** 普通项那条路**一个字不变**：把一个在跑的普通项挪进一个有人在跑的层仍然被拒。 */
  it('把一个在跑的普通项挪进有人在跑的层，仍然被拒', () => {
    const items = seed([item('box'), item('sitting', { parentId: 'box' }), item('moving')]);
    const running = expectOk(
      applyWorkOperations(items, [
        { kind: 'update', id: 'sitting', status: 'in_progress' },
        { kind: 'update', id: 'moving', status: 'in_progress' },
      ] as readonly WorkOperation[]),
    ).items;

    expectReject(
      applyWorkOperation(running, { kind: 'update', id: 'moving', parentId: 'box' }),
      'layer-busy',
    );
  });
});

describe('关掉一层的并行', () => {
  /**
   * **关并行只关得住受层锁约束的那些。**
   *
   * 有 `ref` 的项压根不看层，因此"关掉之后这一层会不会当场违反同层只能一项进行中"
   * 这个问题与它们无关——把它们数进去的话，几位执行者在同一层里干活会让并行标记
   * 再也关不掉，而关不关得掉本来就与他们无关。
   */
  it('那一层有几位执行者在跑时，并行照样关得掉', () => {
    const items = seed([
      item('box', { parallelChildren: true }),
      item('a', { parentId: 'box', assignee: operator('甲') }),
      item('b', { parentId: 'box', assignee: operator('乙') }),
    ]);
    const running = expectOk(
      applyWorkOperations(items, [
        { kind: 'update', id: 'a', status: 'in_progress' },
        { kind: 'update', id: 'b', status: 'in_progress' },
      ] as readonly WorkOperation[]),
    ).items;

    const result = expectOk(
      applyWorkOperation(running, { kind: 'update', id: 'box', parallelChildren: false }),
    );

    expect(result.items.find((one) => one.id === 'box')?.parallelChildren).toBe(false);
  });

  /** 受层锁约束的那些还是两项以上在跑时，**照旧拒**——这条闸没有被整个废掉。 */
  it('那一层有两个普通项在跑时，并行关不掉', () => {
    const items = seed([
      item('box', { parallelChildren: true }),
      item('a', { parentId: 'box' }),
      item('b', { parentId: 'box' }),
    ]);
    const running = expectOk(
      applyWorkOperations(items, [
        { kind: 'update', id: 'a', status: 'in_progress' },
        { kind: 'update', id: 'b', status: 'in_progress' },
      ] as readonly WorkOperation[]),
    ).items;

    expectReject(
      applyWorkOperation(running, { kind: 'update', id: 'box', parallelChildren: false }),
      'layer-busy',
    );
  });

  /**
   * **混着的时候数的是普通项那一半。** 一个普通项 + 两位执行者在跑：关掉之后受层锁
   * 约束的仍然只有一项，因此不该拒。把执行者数进去的版本会在这里红。
   */
  it('一个普通项加两位执行者在跑时，并行关得掉', () => {
    const items = seed([
      item('box', { parallelChildren: true }),
      item('plain', { parentId: 'box' }),
      item('a', { parentId: 'box', assignee: operator('甲') }),
      item('b', { parentId: 'box', assignee: operator('乙') }),
    ]);
    const running = expectOk(
      applyWorkOperations(items, [
        { kind: 'update', id: 'plain', status: 'in_progress' },
        { kind: 'update', id: 'a', status: 'in_progress' },
        { kind: 'update', id: 'b', status: 'in_progress' },
      ] as readonly WorkOperation[]),
    ).items;

    expectOk(applyWorkOperation(running, { kind: 'update', id: 'box', parallelChildren: false }));
  });
});
