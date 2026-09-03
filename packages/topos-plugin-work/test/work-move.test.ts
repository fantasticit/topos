/**
 * **把一项挪到另一个父项下面**，以及事后给一层放开并行。
 *
 * ## 实测事故
 *
 * 用户先在根层建了三个要并行跑的项，随后想让它们并行——发现做不到：根层恒为串行
 * （`gates.ts` 第 1 条，那条裁决是对的），而 `parallelChildren` 只能挂在父项上。
 * 于是唯一的出路是"把这三项挪到一个父项下面"，而**树上根本没有这个操作**：
 * `UPDATE_SCHEMA` 里没有 `parentId`，也没有 `parallelChildren`。
 *
 * 他实际走的路是：取消三项 → 用同样的标识重建 → 撞 `duplicate-id`（取消的项还在树上
 * 占着标识）→ 换标识重建 → 层级又不对 → 再来一轮。原话是「工作项并行结构搭建失败」，
 * 他归因为自己操作失误。**不是操作失误，是这条唯一的出路没有实现。**
 *
 * 一条规则如果只留下一条出路，那条出路就必须存在。这份用例钉的就是它。
 *
 * ## 移动要过的闸门与建项**是同一批**
 *
 * 成环、父项不存在、作用域越界、终态父项——四条一条都不能少，且理由与建项时逐字相同
 * （`tree.ts` 的 `applyCreate`）。少判任何一条，"先建对再移动"就是一条绕过该约束的暗道，
 * 而暗道不会有任何一处报错。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { createLocalEventStore } from '@core/store/local/event-store';
import type { EventStore } from '@core/store/types';
import type { Tool, ToolContext } from '@core/tools/types';
import { createWorkTools } from '@/tools';
import { createWorkStore } from '@/store';
import { applyWorkOperation } from '@/tree';
import type { WorkApplyResult, WorkItem, WorkRejectionCode } from '@/types';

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

/** 移动之后这一项挂在谁下面。 */
function parentOf(items: readonly WorkItem[], id: string): string | undefined {
  return items.find((one) => one.id === id)?.parentId;
}

// ── 工具面的夹具 ──────────────────────────────────────────────────────────

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

/** 工具面不认识上下文里的任何东西。 */
const NO_CONTEXT = undefined as unknown as ToolContext;

interface ToolHarness {
  readonly create: Tool;
  readonly update: Tool;
  readonly items: () => Promise<readonly WorkItem[]>;
}

/**
 * **用真的存储 + 真的 `applyWorkOperation`**，不用替身：换成替身，测出来的就只是
 * "工具把参数原样递下去了"，而那恰恰是最不需要测的部分（`work-tools.test.ts` 顶部
 * 记着同一条）。这里要证的是这条路**对模型真的通**。
 */
async function makeTools(): Promise<ToolHarness> {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-work-move-'));
  roots.push(root);
  const store = createWorkStore({
    session: {
      sessionId: 'sess-1',
      streamId: 'sess-1',
      store: createLocalEventStore({
        root: path.join(root, 'session-work'),
      }) as EventStore<unknown>,
    },
    workspaceStore: createLocalEventStore({ root }) as EventStore<unknown>,
    applyOperation: applyWorkOperation,
  });
  const [create, update] = createWorkTools({ store });
  return {
    create: create as Tool,
    update: update as Tool,
    items: () => store.load(),
  };
}

describe('挪一项到别的父项下面', () => {
  it('根层的项挪到一个父项下面——用户那条唯一的出路', () => {
    const items = [item('phase'), item('a'), item('b')];

    const moved = expectOk(
      applyWorkOperation(items, { kind: 'update', id: 'a', parentId: 'phase' }),
    );

    expect(parentOf(moved.items, 'a')).toBe('phase');
    // 没被点名的那一项一个字都不该动。
    expect(parentOf(moved.items, 'b')).toBeUndefined();
  });

  it('挪回根层：parentId 给 null，与"这次不改"分得开', () => {
    const items = [item('phase'), item('a', { parentId: 'phase' })];

    const moved = expectOk(applyWorkOperation(items, { kind: 'update', id: 'a', parentId: null }));

    expect(parentOf(moved.items, 'a')).toBeUndefined();
  });

  /**
   * **不给这个键 = 不动它**，与 `null` 是两件事。混为一谈的话，一次改标题的更新会
   * 顺手把这一项甩回根层——而那既没人要求，也没有任何一处会报错。
   */
  it('不给 parentId 的更新不动层级', () => {
    const items = [item('phase'), item('a', { parentId: 'phase' })];

    const updated = expectOk(
      applyWorkOperation(items, { kind: 'update', id: 'a', title: '改个名' }),
    );

    expect(parentOf(updated.items, 'a')).toBe('phase');
  });

  it('挪到自己下面：按成环报，不谎称父项不存在', () => {
    const items = [item('a')];

    expectReject(applyWorkOperation(items, { kind: 'update', id: 'a', parentId: 'a' }), 'cycle');
  });

  /**
   * 建项时新项没有后代，成环只可能是自挂自身；移动不是——把一棵子树的根挪到它自己的
   * 后代下面，两端都是既有的项。这一条正是移动**独有**的那种环。
   */
  it('挪到自己的后代下面：成环', () => {
    const items = [item('a'), item('b', { parentId: 'a' }), item('c', { parentId: 'b' })];

    expectReject(applyWorkOperation(items, { kind: 'update', id: 'a', parentId: 'c' }), 'cycle');
  });

  it('挪到一个不存在的父项下面：parent-missing', () => {
    const items = [item('a')];

    expectReject(
      applyWorkOperation(items, { kind: 'update', id: 'a', parentId: 'nope' }),
      'parent-missing',
    );
  });

  it('工作区级的项挪不进会话级的父项下面', () => {
    const items = [item('narrow'), item('wide', { scope: 'workspace' })];

    expectReject(
      applyWorkOperation(items, { kind: 'update', id: 'wide', parentId: 'narrow' }),
      'scope-mismatch',
    );
  });

  /**
   * 「终态项不得有非终态后代」的第三个入口。堵住建项与"父项进终态"两个口子而漏掉
   * 移动的话，绕过去只需要换个顺序：先把父项 done，再把一个待办项挪进去。
   */
  it('挪不进一个已经终结的父项下面', () => {
    const items = [item('done-parent', { status: 'done' }), item('a')];

    const result = applyWorkOperation(items, { kind: 'update', id: 'a', parentId: 'done-parent' });

    expect(result.ok).toBe(false);
  });
});

describe('挪进去这一刻，同层名额照判', () => {
  /**
   * **这条不判的话，移动就是一条绕过 `layer-busy` 的暗道。** 一个正在跑的项挪进一个
   * 已经有人在跑的层，落地之后那一层就有两个 `in_progress`——而"同层单一进行中"是
   * 这棵树最硬的不变量之一，它此前只在"进入进行中"那一刻判得到。
   */
  it('正在跑的项挪进一个已经有人在跑的层：layer-busy', () => {
    const items = [
      item('phase'),
      item('busy', { parentId: 'phase', status: 'in_progress' }),
      item('mine', { status: 'in_progress' }),
    ];

    const message = expectReject(
      applyWorkOperation(items, { kind: 'update', id: 'mine', parentId: 'phase' }),
      'layer-busy',
    );
    // 占位者要指名道姓——只说一句"忙"的话，调用方没有任何线索该去推进谁。
    expect(message).toContain('busy');
  });

  it('那一层放开了并行，同一次移动就过得去', () => {
    const items = [
      item('phase', { parallelChildren: true }),
      item('busy', { parentId: 'phase', status: 'in_progress' }),
      item('mine', { status: 'in_progress' }),
    ];

    const moved = expectOk(
      applyWorkOperation(items, { kind: 'update', id: 'mine', parentId: 'phase' }),
    );

    expect(parentOf(moved.items, 'mine')).toBe('phase');
  });

  /**
   * **待办项不占名额，因此挪得进去。** 判的是"这一项此刻占不占那一层的位置"，
   * 不是"那一层将来会不会挤"——后者要拦的话，一个层里就再也建不出第二个待办项了。
   */
  it('待办项挪进一个有人在跑的层：放行', () => {
    const items = [
      item('phase'),
      item('busy', { parentId: 'phase', status: 'in_progress' }),
      item('mine'),
    ];

    const moved = expectOk(
      applyWorkOperation(items, { kind: 'update', id: 'mine', parentId: 'phase' }),
    );

    expect(parentOf(moved.items, 'mine')).toBe('phase');
  });
});

/**
 * **一次调用同时改层级与状态**——独立评审实测出来的三个洞，全在这里。
 *
 * 根因是一份**半旧半新的事实**：`relocationProblem` 拿的 `moved` 只换了 `parentId`、
 * 状态用旧值；而随后的 `entryProblem` / `settleProblem` 拿的是 `current`，它的
 * `parentId` 又是旧的。两道闸各看半个事实，中间那条缝正好够一次组合调用穿过去。
 *
 * **这恰恰是 `relocateProblem` 存在的唯一理由**（`gates.ts` 那段注释逐字写着「不判的话，
 * 移动就是一条绕过 `layer-busy` 的暗道」），而它被一次组合调用从旁边走掉了。
 *
 * 而且这不是一个刁钻的写法：新提示词教模型「已经建在别处的用 `parentId` 挪过去」，
 * 紧接着就是把它推进到进行中——**两步合成一次调用是模型最自然的写法**。
 */
describe('挪层与改状态在同一次调用里', () => {
  it('挪进一个有人在跑的层、同时自己也要跑：layer-busy', () => {
    const items = [
      item('phase'),
      item('busy', { parentId: 'phase', status: 'in_progress' }),
      item('mine'),
    ];

    const message = expectReject(
      applyWorkOperation(items, {
        kind: 'update',
        id: 'mine',
        parentId: 'phase',
        status: 'in_progress',
      }),
      'layer-busy',
    );
    expect(message).toContain('busy');
  });

  /**
   * 同一条缝的另一个出口：`settleProblem` 也吃 `current`，于是必经判的是**旧层**的兄弟。
   * 挪进一个有必经前置的层、同时把自己记成完成——那是在断言一件假话。
   */
  it('挪进一个有必经前置的层、同时置为完成：被必经挡住', () => {
    const items = [item('phase'), item('req', { parentId: 'phase', required: true }), item('m')];

    const result = applyWorkOperation(items, {
      kind: 'update',
      id: 'm',
      parentId: 'phase',
      status: 'done',
    });

    expect(result.ok).toBe(false);
  });

  /**
   * **反方向：不许误拦。** 旧层忙、新层空时这次移动完全合法，而按旧 `parentId` 判会拒，
   * 且拒绝理由指名的是它**正要离开的那一层**的兄弟——一条模型没法据以改道的话。
   */
  it('从一个忙着的层挪进空层并开跑：放行', () => {
    const items = [
      item('old-phase'),
      item('new-phase'),
      item('sib', { parentId: 'old-phase', status: 'in_progress' }),
      item('mine', { parentId: 'old-phase' }),
    ];

    const moved = expectOk(
      applyWorkOperation(items, {
        kind: 'update',
        id: 'mine',
        parentId: 'new-phase',
        status: 'in_progress',
      }),
    );

    expect(parentOf(moved.items, 'mine')).toBe('new-phase');
    expect(moved.items.find((one) => one.id === 'mine')?.status).toBe('in_progress');
  });

  /**
   * **同层名额那道闸要看的是「落地之后」，这条用例是它唯一的区分点。**
   *
   * 变异检验逼出来的：把 `relocationProblem` 的状态退回旧值，上面那几条一条都不红——
   * 因为"进入进行中"那条路已经被 `entryProblem` 守着了。真正只有它守得住的是**反过来
   * 的那一半**：一个正在跑的项，一边挪进忙着的层、一边让出名额。
   *
   * 落地之后它是 `blocked`，不占任何名额，这次移动完全合法。按旧状态判会误拒，而拒绝
   * 理由会指着一个与它无关的兄弟——模型据此改不了道。
   *
   * 受阻让出名额这条本身是 `gates.ts` 第 2 条：「受阻的全部意义就是它让开了位置」。
   */
  it('正在跑的项挪进忙层、同时让出名额：放行', () => {
    const items = [
      item('phase'),
      item('busy', { parentId: 'phase', status: 'in_progress' }),
      item('mine', { status: 'in_progress' }),
    ];

    const moved = expectOk(
      applyWorkOperation(items, {
        kind: 'update',
        id: 'mine',
        parentId: 'phase',
        status: 'blocked',
        blockReason: { kind: 'awaiting-user', requestId: 'req-1' },
      }),
    );

    expect(parentOf(moved.items, 'mine')).toBe('phase');
    expect(moved.items.find((one) => one.id === 'mine')?.status).toBe('blocked');
  });

  /**
   * 审批那一格**必须按旧值判**（`gates.ts` 的 `entryProblem`：「它是不是刚从一条已登记的
   * 审批上被放行，只有旧值答得出」）。所以喂给闸门的不是一份"全新"的事实，而是
   * **新层级 + 旧状态**——这条用例钉住"顺手把状态也换成新的"那种改法不会悄悄放行。
   */
  it('需审批的项挪层并开跑，审批仍按旧值判：仍要求先登记', () => {
    const items = [item('phase'), item('m', { needsApproval: true })];

    const result = applyWorkOperation(items, {
      kind: 'update',
      id: 'm',
      parentId: 'phase',
      status: 'in_progress',
    });

    expect(result.ok).toBe(false);
  });
});

/**
 * **挪进来的项排在这一层的末尾。**
 *
 * 「必经」判的是**同层中排在它前面的兄弟**，而"前面"就是数组顺序（`gates.ts` 的
 * `requiredBlocker`：树序即落盘顺序）。`commit` 原地替换、位置不变，于是一个**建得早**
 * 的项挪进新层之后会插在那一层的必经项**前面**——独立评审的探针：
 *
 * ```
 * [early, phase, req(required), x]   ← req 与 x 都在 phase 下
 * early 挪进 phase 后置 in_progress  ⇒ ok              ← 必经形同虚设
 * x 置 in_progress                   ⇒ required-pending
 * ```
 *
 * 同一层里两个项对同一条必经约束给出相反答案，差别只是谁先被创建。挪到末尾是唯一
 * 说得通的位置：**它是刚加入这一层的，本来就该排在既有的那些后面。**
 */
describe('挪进来的项排在那一层的末尾', () => {
  it('建得早的项挪进新层后，仍受该层必经项约束', () => {
    const items = [
      item('early'),
      item('phase'),
      item('req', { parentId: 'phase', required: true }),
    ];

    const moved = expectOk(
      applyWorkOperation(items, { kind: 'update', id: 'early', parentId: 'phase' }),
    );

    expectReject(
      applyWorkOperation(moved.items, { kind: 'update', id: 'early', status: 'in_progress' }),
      'required-pending',
    );
  });

  it('不改层级的更新不动位置——只有挪层才重排', () => {
    const items = [item('a'), item('b'), item('c')];

    const updated = expectOk(
      applyWorkOperation(items, { kind: 'update', id: 'a', title: '改个名' }),
    );

    expect(updated.items.map((one) => one.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('事后给一层放开并行', () => {
  it('父项上标 parallelChildren，子项就能同时进行', () => {
    const items = [
      item('phase'),
      item('a', { parentId: 'phase' }),
      item('b', { parentId: 'phase' }),
    ];

    const opened = expectOk(
      applyWorkOperation(items, { kind: 'update', id: 'phase', parallelChildren: true }),
    );
    const first = expectOk(
      applyWorkOperation(opened.items, { kind: 'update', id: 'a', status: 'in_progress' }),
    );
    const second = expectOk(
      applyWorkOperation(first.items, { kind: 'update', id: 'b', status: 'in_progress' }),
    );

    expect(second.items.filter((one) => one.status === 'in_progress')).toHaveLength(2);
  });

  it('不标的时候，第二个子项照旧被同层名额挡住', () => {
    const items = [
      item('phase'),
      item('a', { parentId: 'phase' }),
      item('b', { parentId: 'phase' }),
    ];
    const first = expectOk(
      applyWorkOperation(items, { kind: 'update', id: 'a', status: 'in_progress' }),
    );

    expectReject(
      applyWorkOperation(first.items, { kind: 'update', id: 'b', status: 'in_progress' }),
      'layer-busy',
    );
  });

  /**
   * **收紧不能凭空造出一个违反不变量的既有状态。** 一层里已经有两个在跑的项，这时
   * 把并行关掉，落地之后那一层当场就与"同层单一进行中"矛盾——而这不是"闸门只在进入
   * 那一刻判"能豁免的：那条说的是别去追认既有状态，不是允许一次新的更新去制造矛盾。
   *
   * ## 断言为什么钉得这么死
   *
   * 上一版写的是 `expect(message).toMatch(/a|b/)`，而这一层的父项叫 `phase`——里面
   * **含字母 `a`**，于是那一句**恒为真**：把 `named` 改成空串、把 `${running.length}`
   * 删掉，全绿。这条路走的是 `reject` 不是 `rejectAt`，**没有 `details.conflictingId`
   * 这个机器可读的通道，message 是唯一出口**；出口没人守着，等于这条拒绝理由可以
   * 悄悄退化成一句"关不了"，而调用方从此不知道该去推进谁。
   *
   * 标识因此换成不会被别处子串命中的三个，并逐项钉住：两个占位者的标识、它们的连接
   * 形态、以及那个条数。
   */
  it('关掉并行时那一层已经有两个在跑：拒绝，并逐个指名道姓', () => {
    const items = [
      item('w-phase', { parallelChildren: true }),
      item('w-alpha', { parentId: 'w-phase', status: 'in_progress' }),
      item('w-beta', { parentId: 'w-phase', status: 'in_progress' }),
    ];

    const message = expectReject(
      applyWorkOperation(items, { kind: 'update', id: 'w-phase', parallelChildren: false }),
      'layer-busy',
    );

    // 两个占位者都要出现，且是按树序连起来的那一串——少一个，调用方就漏推一项。
    expect(message).toContain('w-alpha、w-beta');
    // 条数也要说出口：只说"有几项"里的那个数字错了，调用方会以为自己已经清干净了。
    expect(message).toContain('有 2 项');
  });

  it('那一层只有一个在跑，关掉并行没问题', () => {
    const items = [
      item('phase', { parallelChildren: true }),
      item('a', { parentId: 'phase', status: 'in_progress' }),
      item('b', { parentId: 'phase' }),
    ];

    const closed = expectOk(
      applyWorkOperation(items, { kind: 'update', id: 'phase', parallelChildren: false }),
    );

    expect(closed.items.find((one) => one.id === 'phase')?.parallelChildren).toBe(false);
  });
});

/**
 * **树上做得到，不等于模型够得着。**
 *
 * 本仓有过一次现成的教训：`orphanJobsOf` 有实现、有用例、有导出，全仓零调用者
 * （CLAUDE.md 的 Wire 那一条记着它）。移动这条路如果只落在 `applyWorkOperation` 上，
 * 而 `work_update` 的入参表里没有这两格，那么对模型来说这次改动等于没发生——
 * 而用户撞上的正是模型那一侧。
 */
describe('这条路对模型是通的', () => {
  /**
   * 断的是**说明的内容**，不是这两格在不在。
   *
   * 在不在是一句弱断言（下面几条走真工具的用例已经把它证到底了）；真正会悄悄退化的是
   * 那两句话：`parentId` 那格如果不说"怎么挪回根层"，模型只能猜；`parallelChildren`
   * 那格如果不说"标在父项上"，它会去标那些要并行的项自己——而那是用户实测里第一个
   * 撞上的误解。
   */
  it('那两格的说明把模型必须知道的两件事说了出来', async () => {
    const tools = await makeTools();
    const properties = tools.update.inputSchema.properties;

    const parentId = JSON.stringify(properties.parentId);
    const parallel = JSON.stringify(properties.parallelChildren);

    // 挪回根层这条路要说得出口，否则它只能猜一个写法试试看。
    expect(parentId).toContain('根层');
    // 标在谁身上是这一格唯一容易搞反的事。
    expect(parallel).toContain('父项');
  });

  it('走工具把一项挪到父项下面', async () => {
    const tools = await makeTools();
    await tools.create.execute({ id: 'phase', title: '调研' }, NO_CONTEXT);
    await tools.create.execute({ id: 'a', title: '用户访谈' }, NO_CONTEXT);

    const result = await tools.update.execute({ id: 'a', parentId: 'phase' }, NO_CONTEXT);

    expect(result.ok).toBe(true);
    expect(parentOf(await tools.items(), 'a')).toBe('phase');
  });

  it('走工具事后放开一层的并行，两个子项就都推得动了', async () => {
    const tools = await makeTools();
    await tools.create.execute({ id: 'phase', title: '调研' }, NO_CONTEXT);
    await tools.create.execute({ id: 'a', title: '访谈', parentId: 'phase' }, NO_CONTEXT);
    await tools.create.execute({ id: 'b', title: '竞品', parentId: 'phase' }, NO_CONTEXT);
    await tools.update.execute({ id: 'phase', parallelChildren: true }, NO_CONTEXT);

    const first = await tools.update.execute({ id: 'a', status: 'in_progress' }, NO_CONTEXT);
    const second = await tools.update.execute({ id: 'b', status: 'in_progress' }, NO_CONTEXT);

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
  });

  /**
   * 用户实测那一路的**完整复现**：三项建在根层，想让它们并行。此前这里无路可走。
   */
  it('根层建的三项，挪进一个放开并行的父项后能同时进行', async () => {
    const tools = await makeTools();
    await tools.create.execute({ id: 'phase', title: '调研阶段' }, NO_CONTEXT);
    for (const id of ['ur', 'ca', 'da']) {
      await tools.create.execute({ id, title: `任务 ${id}` }, NO_CONTEXT);
    }

    await tools.update.execute({ id: 'phase', parallelChildren: true }, NO_CONTEXT);
    for (const id of ['ur', 'ca', 'da']) {
      const moved = await tools.update.execute({ id, parentId: 'phase' }, NO_CONTEXT);
      expect(moved.ok).toBe(true);
    }
    for (const id of ['ur', 'ca', 'da']) {
      const started = await tools.update.execute({ id, status: 'in_progress' }, NO_CONTEXT);
      expect(started.ok).toBe(true);
    }

    const running = (await tools.items()).filter((one) => one.status === 'in_progress');
    expect(running).toHaveLength(3);
  });

  /**
   * 空字符串是模型表达"挪回根层"的写法——JSON 里没有干净的方式传 `null` 到一个
   * 声明为 string 的字段，而这一格的取值本来就不该包含空名字。
   */
  it('parentId 给空字符串就是挪回根层', async () => {
    const tools = await makeTools();
    await tools.create.execute({ id: 'phase', title: '阶段' }, NO_CONTEXT);
    await tools.create.execute({ id: 'a', title: '子项', parentId: 'phase' }, NO_CONTEXT);

    const result = await tools.update.execute({ id: 'a', parentId: '' }, NO_CONTEXT);

    expect(result.ok).toBe(true);
    expect(parentOf(await tools.items(), 'a')).toBeUndefined();
  });

  /**
   * **改作用域与挪层是两条互斥的路，撞上了要说出来。**
   *
   * `updateTool` 的 `scope` 分支提前 `return`，于是 `{ scope, parentId }` 只做了 rescope，
   * 层级一个字没动——而回话是「作用域已改为 workspace」，**没有任何一处说"你给的
   * parentId 我没理"**。入参表把这几格并排列着，模型没有理由知道它们互斥。
   */
  it('同时给 scope 与 parentId：明确拒绝，不静默丢掉一个', async () => {
    const tools = await makeTools();
    await tools.create.execute({ id: 'phase', title: '阶段' }, NO_CONTEXT);
    await tools.create.execute({ id: 'a', title: '一项' }, NO_CONTEXT);

    const result = await tools.update.execute(
      { id: 'a', scope: 'workspace', parentId: 'phase' },
      NO_CONTEXT,
    );

    expect(result.ok).toBe(false);
    expect(result.output).toContain('parentId');
    // 两件事都没做——不许做了一半。
    expect(parentOf(await tools.items(), 'a')).toBeUndefined();
    expect((await tools.items()).find((one) => one.id === 'a')?.scope).toBe('session');
  });

  /**
   * **`reopen` 与 `scope` 是同一个病的两个入口。**
   *
   * 它也在所有其它判断之前提前 `return`，于是
   * `{ id, reopen: true, status: 'in_progress' }`——「重开并接着干」，模型最自然的写法
   * ——只重开，`status` 一个字不理，回话说「已重新打开」。`{ reopen, parentId }` 同理。
   *
   * 独立评审指出：`OTHER_UPDATE_FIELDS` 上那句「加一格漏一格的风险不存在」此前只对
   * `scope` 那条路成立，对这一条一句都不成立——那是一处**说过头**的注释。
   */
  it('同时给 reopen 与别的格子：明确拒绝，不静默只做重开', async () => {
    const tools = await makeTools();
    await tools.create.execute({ id: 'a', title: '一项' }, NO_CONTEXT);
    await tools.update.execute({ id: 'a', status: 'done' }, NO_CONTEXT);

    const result = await tools.update.execute(
      { id: 'a', reopen: true, status: 'in_progress' },
      NO_CONTEXT,
    );

    expect(result.ok).toBe(false);
    expect(result.output).toContain('status');
    // 两件事都没做——不许做了一半。
    expect((await tools.items()).find((one) => one.id === 'a')?.status).toBe('done');
  });

  /**
   * **同一个病的最后一个入口：`{ reopen, scope }`。**
   *
   * 上面那条治法用的是一张"其余格子"的表，而那张表把 `scope` 与 `reopen` 都排除在外
   * ——两条路各自要豁免自己那一格。共用一张表的结果是 `reopen` 那条路**看不见
   * `scope`**：一次 `{ id, reopen: true, scope: 'workspace' }` 只重开，作用域一个字
   * 没改，回话还说「已重新打开」。
   *
   * 反过来那半边（`{ scope, reopen }`）撞不上，因为 `reopen` 排在前面、先被它那条
   * 拦下。所以活着的只有这一个方向——而它恰是"重开一项并顺手提成跨会话"这种最自然的
   * 写法。
   */
  it('同时给 reopen 与 scope：明确拒绝，不静默丢掉作用域', async () => {
    const tools = await makeTools();
    await tools.create.execute({ id: 'a', title: '一项' }, NO_CONTEXT);
    await tools.update.execute({ id: 'a', status: 'done' }, NO_CONTEXT);

    const result = await tools.update.execute(
      { id: 'a', reopen: true, scope: 'workspace' },
      NO_CONTEXT,
    );

    expect(result.ok).toBe(false);
    expect(result.output).toContain('scope');
    // 两件事都没做——不许做了一半。
    const item = (await tools.items()).find((one) => one.id === 'a');
    expect(item?.status).toBe('done');
    expect(item?.scope).toBe('session');
  });

  /**
   * **`reopen` 也只认布尔**，与 `artifact` 那边的 `append` 同一条判据、同一个理由：
   * 这一格的两种取值代价不对称。
   *
   * `reopen: 'true'`（弱端点最常见的填法之一）此前穿得过 `=== true` 那道门，落到
   * 「改作用域」那条路上、再被那张排除表豁免掉——**作用域改了、项没重开、回话只字
   * 不提**。而终态项出去的唯一通路就是重开。
   */
  it('reopen 填成字符串时当场拒，不静默走成一次别的操作', async () => {
    const tools = await makeTools();
    await tools.create.execute({ id: 'a', title: '一项' }, NO_CONTEXT);
    await tools.update.execute({ id: 'a', status: 'done' }, NO_CONTEXT);

    const result = await tools.update.execute(
      { id: 'a', reopen: 'true', scope: 'workspace' },
      NO_CONTEXT,
    );

    expect(result).toMatchObject({ ok: false, code: 'invalid-input' });
    expect(result.output).toContain('reopen');
    // 两件事都没做——作用域尤其不许被顺手改掉。
    const item = (await tools.items()).find((one) => one.id === 'a');
    expect(item?.status).toBe('done');
    expect(item?.scope).toBe('session');
  });

  /** `null` 是"没填"不是"填坏"：照旧走普通更新那条路。 */
  it('reopen 是 null 就是没给，普通更新照常走', async () => {
    const tools = await makeTools();
    await tools.create.execute({ id: 'a', title: '一项' }, NO_CONTEXT);

    const result = await tools.update.execute({ id: 'a', title: '改了', reopen: null }, NO_CONTEXT);

    expect(result.ok).toBe(true);
    expect((await tools.items()).find((one) => one.id === 'a')?.title).toBe('改了');
  });

  /**
   * **把 schema 里每一格都补成 `null` 的端点，一样得能用。**
   *
   * 这不是假想：`tool-input.ts` 那段自己写着「往一个字段传 `null`，有的端点原样给」。
   * 逐格分别判"`null` 算不算给了"是不够的——**这道排除闸才是最硬的那一道**：模型调
   * `{ id, reopen: true }`，端点实际发出去的是那一格加上其余七格 `null`，若把它们都算成
   * "给了"，回话就是「重开要单独提交：这次同时给了 title / status / detail / …」。
   * 模型删不掉那七格，而重开是终态项**唯一**的出路——那一项从此再也动不了。
   */
  it('端点把其余每一格都补成 null 时，重开照样走得通', async () => {
    const tools = await makeTools();
    await tools.create.execute({ id: 'a', title: '一项' }, NO_CONTEXT);
    await tools.update.execute({ id: 'a', status: 'done' }, NO_CONTEXT);

    const result = await tools.update.execute(
      {
        id: 'a',
        reopen: true,
        title: null,
        status: null,
        detail: null,
        scope: null,
        parentId: null,
        parallelChildren: null,
        blockReason: null,
      },
      NO_CONTEXT,
    );

    expect(result.ok).toBe(true);
    expect((await tools.items()).find((one) => one.id === 'a')?.status).toBe('pending');
  });

  /**
   * **什么都没变的时候要说"什么都没变"。**
   *
   * `tool-input.ts` 那段注释自己讲了「JSON 里往字符串字段传 `null`，有的端点原样给、
   * 有的变成 `"null"`、有的丢掉这一格」——原样给的那种就是这条：`stringField` 返回
   * `undefined` → 当成"这次不动层级" → 树上零变化 → 回一句「已更新」，而模型据此
   * 认为挪成了。`WorkApplyResult.changed` 一直带着这个事实，只是工具面把它丢了。
   */
  it('一次什么都没改的更新，回话如实说没变', async () => {
    const tools = await makeTools();
    await tools.create.execute({ id: 'phase', title: '阶段' }, NO_CONTEXT);
    await tools.create.execute({ id: 'a', title: '一项', parentId: 'phase' }, NO_CONTEXT);

    // 挪到它已经在的那一层：合法，但什么都没变。
    const result = await tools.update.execute({ id: 'a', parentId: 'phase' }, NO_CONTEXT);

    expect(result.ok).toBe(true);
    expect(result.output).toMatch(/没有变化|未发生变化|什么都没变/);
    // 这一次确实是在动层级，那条出路该说。
    expect(result.output).toContain('parentId');
  });

  /**
   * **那条出路只在真的动层级时说。**
   *
   * 一次**根本没碰层级**的空操作（把标题改成同样的内容）读到"要挪回根层请把 parentId
   * 给一个空字符串"，是一句与这次调用毫无关系的指路——模型会照着它去做一件本来没打算
   * 做的事。判据是"这一格给没给"，而 `null` **不算给**（下一条守着这一半，理由与
   * `alsoGivenIn` / `reopenFlagOf` 同源：`null` 是端点补的，模型删不掉）。
   */
  it('没碰层级的空操作，不去提一句与它无关的 parentId', async () => {
    const tools = await makeTools();
    await tools.create.execute({ id: 'a', title: '一项' }, NO_CONTEXT);

    // 标题改成同样的内容：合法，但什么都没变，且与层级无关。
    const result = await tools.update.execute({ id: 'a', title: '一项' }, NO_CONTEXT);

    expect(result.ok).toBe(true);
    expect(result.output).toMatch(/没有变化|未发生变化|什么都没变/);
    expect(result.output).not.toContain('parentId');
  });

  /**
   * **`null` 不算"给了"**，与 `alsoGivenIn` / `reopenFlagOf` 同一条判据。
   *
   * 判成"给了"的话，在一个把每格都补成 `null` 的端点上，**每一次空操作更新**都会读到
   * 「要挪回根层请把 parentId 给一个空字符串」——一句与这次调用毫无关系的指路，
   * 正是这条出路本身要避免的那种。而"挪回根层"在契约上是**空串**，`parentId: null`
   * 从来不是一次真实的挪动意图。
   */
  it('端点把 parentId 填成 null 时不算动过层级，不去提那条出路', async () => {
    const tools = await makeTools();
    await tools.create.execute({ id: 'a', title: '一项' }, NO_CONTEXT);

    const result = await tools.update.execute({ id: 'a', parentId: null }, NO_CONTEXT);

    expect(result.ok).toBe(true);
    expect(result.output).not.toContain('parentId');
  });

  it('拒绝的理由原样回给模型——它得知道换哪条路', async () => {
    const tools = await makeTools();
    await tools.create.execute({ id: 'a', title: '一项' }, NO_CONTEXT);

    const result = await tools.update.execute({ id: 'a', parentId: 'nope' }, NO_CONTEXT);

    expect(result.ok).toBe(false);
    expect(result.output).toContain('nope');
  });
});
