/**
 * **活动面板的数据层**：两个来源合成一份，各答各的一半
 * （`openspec/changes/topos-team-activity/design.md` D5）。
 *
 * 这份用例守的是换数据源之后才成立的那几条——进度的分母、依赖的两端、以及**这条会话
 * 一行都没建过的项**。老的那一半（只有 `rows` 时的收录判据、顺序、措辞）仍由
 * `active-dock.test.ts` 钉着，两份合起来才是全貌。
 */
import { describe, expect, it } from 'vitest';

import { activeDockViewOf, type DockItem } from '@/../test/ui/fixtures/dock.js';
import { processState } from '@/ui/view-helpers.js';
import type { GuiRow } from '@/../test/ui/fixtures/dock.js';
import type { WorkItemView } from '@topos/core/protocol';

function itemOf(overrides: Partial<WorkItemView> & { readonly id: string }): WorkItemView {
  return {
    title: `任务 ${overrides.id}`,
    status: 'pending',
    scope: 'session',
    assignee: 'self',
    ...overrides,
  };
}

function rowOf(overrides: Partial<GuiRow> & Pick<GuiRow, 'id' | 'kind'>): GuiRow {
  return { seq: 1, frozen: false, ...overrides };
}

function byRowId(items: readonly DockItem[], rowId: string): DockItem | undefined {
  return items.find((item) => item.rowId === rowId);
}

describe('活动面板的进度：整棵树，不受"这条会话见没见过"影响', () => {
  /**
   * **这一条是整期的验收判据。**
   *
   * `transcript-work.ts` 的 `resetRows` 明写「没见过的项不建行」，于是基线帧里那些
   * 跨会话的工作区级项一条不少地到过界面、却一行都没建。拿 `rows` 算 n/m 会**分母
   * 缺项**——面板说 0/1，树上是 3 项。
   */
  it('从来没在这条会话里出现过行的项，照样算进分母', () => {
    const tree = [
      itemOf({ id: 'w-1', scope: 'workspace', status: 'done' }),
      itemOf({ id: 'w-2', scope: 'workspace', status: 'in_progress' }),
      itemOf({ id: 'w-3', scope: 'workspace' }),
    ];
    const rows = [
      rowOf({
        id: '@topos/plugin-work:task:s-1',
        kind: 'task',
        preview: '本轮的活',
        status: 'pending',
      }),
    ];
    expect(activeDockViewOf(rows, tree).progress).toEqual({ done: 1, total: 3 });
  });

  it('那几项同时也各占面板一行——它们本来就没有"在这段对话里的位置"', () => {
    const tree = [itemOf({ id: 'w-2', scope: 'workspace', status: 'in_progress' })];
    const items = activeDockViewOf([], tree).items;
    expect(items.map((item) => [item.rowId, item.workId, item.title])).toEqual([
      ['@topos/plugin-work:task:w-2', 'w-2', '任务 w-2'],
    ]);
  });

  /**
   * 判据是 `done` 而不是「终态」，与 `gates.ts` 的必经项、与 `dependsOn` 的就绪判据
   * 同一套：一条 `failed` 的项没有完成，记进分子等于在进度条上撒谎。
   */
  it('failed / cancelled 不进分子——判据是 done，不是终态', () => {
    const tree = [
      itemOf({ id: 'a', status: 'done' }),
      itemOf({ id: 'b', status: 'failed' }),
      itemOf({ id: 'c', status: 'cancelled' }),
      itemOf({ id: 'd', status: 'in_progress' }),
    ];
    expect(activeDockViewOf([], tree).progress).toEqual({ done: 1, total: 4 });
  });

  it('树为空时进度是 0/0——基线帧还没到的那一段，面板不该凭空报一个数', () => {
    const rows = [
      rowOf({
        id: '@topos/plugin-work:task:x',
        kind: 'task',
        preview: '跑构建',
        status: 'in_progress',
      }),
    ];
    expect(activeDockViewOf(rows, []).progress).toEqual({ done: 0, total: 0 });
  });
});

describe('活动面板：两个来源按工作项标识对齐，一项只出一行', () => {
  /**
   * 三类行的标识里都嵌着工作项标识，因为它们本来就是同一件事的两个投影
   * （`@topos/plugin-work:task:<id>` / `member::<成员名>::<id>` / `subagent-<id>`，最后一条成立是因为
   * 子代理的工作项标识就是它自己的标识）。对不齐的后果是同一项在面板上出现两次。
   */
  it('工作项行、成员行、子代理行各自与树上同一项合并，不重复', () => {
    const tree = [
      itemOf({ id: 't1', status: 'in_progress' }),
      itemOf({ id: 'm1', status: 'in_progress', assignee: 'topos.team.member' }),
      itemOf({ id: 's1', status: 'in_progress', assignee: 'topos.subagent' }),
    ];
    const rows = [
      rowOf({
        id: '@topos/plugin-work:task:t1',
        kind: 'task',
        preview: '注册插件',
        status: 'in_progress',
      }),
      rowOf({ id: 'member::侦查手::m1', kind: 'member', name: '侦查手', status: 'running' }),
      rowOf({ id: 'subagent-s1', kind: 'subagent', name: 'researcher', status: 'running' }),
    ];
    const items = activeDockViewOf(rows, tree).items;
    expect(items.map((item) => item.rowId)).toEqual([
      '@topos/plugin-work:task:t1',
      'member::侦查手::m1',
      'subagent-s1',
    ]);
    // 身份仍从转录行来（成员名 / 专家名刻意没上线），事实从树来。
    expect(items.map((item) => [item.kind, item.expert, item.workId])).toEqual([
      ['task', undefined, 't1'],
      ['member', undefined, 'm1'],
      ['subagent', undefined, 's1'],
    ]);
  });

  /**
   * **状态以树为准。** 转录行是这条会话见过的那一份，树是此刻的事实；不这么定的话，
   * 一项在别处收了尾，这条会话的面板会一直挂着它。
   */
  it('转录行还写着进行中、树上已经 done：这一行整个不出现，也不会被树那一轮补回来', () => {
    const tree = [itemOf({ id: 't1', status: 'done' })];
    const rows = [
      rowOf({
        id: '@topos/plugin-work:task:t1',
        kind: 'task',
        preview: '注册插件',
        status: 'in_progress',
      }),
    ];
    expect(activeDockViewOf(rows, tree).items).toEqual([]);
  });

  /**
   * **变异检验补的一条。** 上一条只钉住了"树上 done 就不出现"，而那条判据与状态词
   * 各写在一处；把状态词那一处改成以转录行为准（`row.status ?? item?.status`），
   * 上一条照绿——两处状态说的不是同一件事，用户读到的却是后者。判据因此要落在
   * **两边都还活着、但说法不同**的那一刻。
   */
  it('两边都没收尾但说法不同时，状态词报的是树上那一份', () => {
    const tree = [itemOf({ id: 't1', status: 'blocked' })];
    const rows = [
      rowOf({
        id: '@topos/plugin-work:task:t1',
        kind: 'task',
        preview: '注册插件',
        status: 'in_progress',
      }),
    ];
    const items = activeDockViewOf(rows, tree).items;
    expect(items[0]?.statusLabel).toBe(processState('blocked'));
  });

  it('树上那一项的执行者盖过转录行的旧值——线上那个字段才是"谁在干"的真相', () => {
    const tree = [itemOf({ id: 't1', status: 'in_progress', assignee: 'user' })];
    const rows = [
      rowOf({
        id: '@topos/plugin-work:task:t1',
        kind: 'task',
        preview: '注册插件',
        status: 'in_progress',
        assignee: 'self',
      }),
    ];
    expect(
      byRowId(activeDockViewOf(rows, tree).items, '@topos/plugin-work:task:t1')?.assignee,
    ).toBe('user');
  });

  it('流程行不是工作项，树里没有它也照样进面板', () => {
    const rows = [
      rowOf({ id: 'workflow-1', kind: 'workflow', name: '发布流程', status: 'running' }),
    ];
    const items = activeDockViewOf(rows, [itemOf({ id: 't1' })]).items;
    expect(items.map((item) => [item.kind, item.workId])).toEqual([
      ['workflow', undefined],
      ['task', 't1'],
    ]);
  });

  it('见过的按转录顺序在前，没见过的按树的顺序接在后面', () => {
    const tree = [itemOf({ id: 'w-1', scope: 'workspace' }), itemOf({ id: 't1' })];
    const rows = [
      rowOf({
        id: '@topos/plugin-work:task:t1',
        kind: 'task',
        preview: '本轮的活',
        status: 'pending',
      }),
    ];
    expect(activeDockViewOf(rows, tree).items.map((item) => item.rowId)).toEqual([
      '@topos/plugin-work:task:t1',
      '@topos/plugin-work:task:w-1',
    ]);
  });
});

describe('活动面板：没有转录行的那一档，类别由执行者派生', () => {
  /**
   * 线上唯一说得出「谁在干」的字段就是 `assignee`。**两套键都要认**：运行时把这两支
   * 执行者改成了带命名空间的信封，而改造之前落盘的项重放出来仍是裸值——少了裸值那
   * 一半，老项会从「团队成员」掉回「任务」这一档，且两处都不报错。
   */
  it.each([
    ['topos.team.member', 'member'],
    ['member', 'member'],
    ['topos.subagent', 'subagent'],
    ['subagent', 'subagent'],
    ['self', 'task'],
    ['job', 'task'],
    ['user', 'task'],
  ])('assignee=%s 的项归 %s 这一档', (assignee, kind) => {
    const items = activeDockViewOf([], [itemOf({ id: 'x', assignee })]).items;
    expect(items[0]?.kind).toBe(kind);
  });

  /**
   * **标题取工作项自己的 `title`，不过 `processTitle`。** 那个函数对 `member` 一档
   * 只认成员名，而成员名刻意没有上线（D5 裁决①）——套上去会得到一句「成员」，
   * 而工作项标题恰恰是这一刻唯一说得出「这是件什么活」的东西。
   */
  it('成员那一档没有名字，标题仍是工作项自己的标题', () => {
    const tree = [itemOf({ id: 'm1', title: '核对第三方接口', assignee: 'topos.team.member' })];
    const items = activeDockViewOf([], tree).items;
    expect([items[0]?.kind, items[0]?.title, items[0]?.expert]).toEqual([
      'member',
      '核对第三方接口',
      undefined,
    ]);
  });
});

describe('活动面板：依赖的呈现', () => {
  const blockedOnTwo = itemOf({
    id: 't3',
    status: 'blocked',
    dependsOn: ['t1', 't2'],
    blocked: { kind: 'awaiting-dependency', ref: 't2' },
  });

  it('多前置汇合：count 是声明的条数，pending 是其中还没 done 的', () => {
    const tree = [
      itemOf({ id: 't1', title: '收集资料', status: 'done' }),
      itemOf({ id: 't2', title: '整理提纲', status: 'in_progress' }),
      blockedOnTwo,
    ];
    expect(
      byRowId(activeDockViewOf([], tree).items, '@topos/plugin-work:task:t3')?.depends,
    ).toEqual({
      count: 2,
      pending: 1,
      waitingFor: '整理提纲',
    });
  });

  /**
   * 「此刻卡在谁」以运行时的 `blocked.ref` 为准（D2：它由 `dependsOn` 与各前置状态
   * 驱动），不由界面自己在声明里再挑一遍——两处各挑一次，屏幕上那句话与模型看到的
   * 那句话迟早说的不是同一个人。
   */
  it('等的是 blocked.ref 指的那一项，不是声明里的头一个', () => {
    const tree = [
      itemOf({ id: 't1', title: '收集资料', status: 'pending' }),
      itemOf({ id: 't2', title: '整理提纲', status: 'pending' }),
      blockedOnTwo,
    ];
    expect(
      byRowId(activeDockViewOf([], tree).items, '@topos/plugin-work:task:t3')?.depends?.waitingFor,
    ).toBe('整理提纲');
  });

  it('没有 blocked.ref 时退到声明里第一个还没 done 的——声明顺序就是优先顺序', () => {
    const tree = [
      itemOf({ id: 't1', title: '收集资料', status: 'done' }),
      itemOf({ id: 't2', title: '整理提纲', status: 'pending' }),
      itemOf({ id: 't3', status: 'in_progress', dependsOn: ['t1', 't2'] }),
    ];
    expect(
      byRowId(activeDockViewOf([], tree).items, '@topos/plugin-work:task:t3')?.depends?.waitingFor,
    ).toBe('整理提纲');
  });

  /**
   * 一条没有 `dependsOn` 的老项（协议次版本 17 之前落盘的）只有 `blocked.ref` 这一条边。
   * 零期已经把它投影到界面，这里接着用——单前置那一档因此不是空的。
   */
  it('老项只有 blocked.ref：算作单前置一条连线', () => {
    const tree = [
      itemOf({ id: 't1', title: '收集资料', status: 'pending' }),
      itemOf({ id: 't3', status: 'blocked', blocked: { kind: 'awaiting-dependency', ref: 't1' } }),
    ];
    expect(
      byRowId(activeDockViewOf([], tree).items, '@topos/plugin-work:task:t3')?.depends,
    ).toEqual({
      count: 1,
      pending: 1,
      waitingFor: '收集资料',
    });
  });

  /**
   * **`blocked.ref` 只有等依赖那一档是工作项标识。** 线上那个字段是四档受阻共用的一格
   * 「可定位的标识」（`publish.ts` 的 `blockedViewOf`）：等人是 `requestId`、等审批是
   * `approvalId`、等配额是资源名。不判 `kind` 就拿它当前置的后果是——一条正等着用户批准
   * 的项在面板上被写成「等待 1 项任务完成」，一句自信的假话，而且它指的那个标识在树上
   * 永远解析不到，连"等谁"都说不出。**自审时发现的一条真 bug，不是补测。**
   */
  it.each(['awaiting-user', 'awaiting-approval', 'awaiting-quota'])(
    '受阻类别是 %s 时不画依赖——那个 ref 不是工作项标识',
    (kind) => {
      const tree = [itemOf({ id: 't3', status: 'blocked', blocked: { kind, ref: 'req-42' } })];
      expect(
        byRowId(activeDockViewOf([], tree).items, '@topos/plugin-work:task:t3')?.depends,
      ).toBeUndefined();
    },
  );

  it('声明了前置、同时又卡在一次审批上：条数照声明算，等的那一位不取审批单号', () => {
    const tree = [
      itemOf({ id: 't1', title: '收集资料', status: 'pending' }),
      itemOf({
        id: 't3',
        status: 'blocked',
        dependsOn: ['t1'],
        blocked: { kind: 'awaiting-approval', ref: 'approval-7' },
      }),
    ];
    expect(
      byRowId(activeDockViewOf([], tree).items, '@topos/plugin-work:task:t3')?.depends,
    ).toEqual({
      count: 1,
      pending: 1,
      waitingFor: '收集资料',
    });
  });

  /**
   * **fail closed**（D1）：解析不到的前置一律判未满足。判成已满足的后果是面板画出
   * 「可以开工」，而调度那一侧认为它还卡着——`dsh` 自己在这一点上就不自洽，
   * 那份不自洽明确不许抄过来。
   */
  it('悬空的前置算未满足，且不把不透明标识摆上屏', () => {
    const tree = [itemOf({ id: 't3', status: 'pending', dependsOn: ['已经不在树上的那一项'] })];
    expect(
      byRowId(activeDockViewOf([], tree).items, '@topos/plugin-work:task:t3')?.depends,
    ).toEqual({
      count: 1,
      pending: 1,
    });
  });

  /**
   * 面板答的是「现在该做什么」；一条已经满足的依赖不改变任何下一步。「当初依赖过谁」
   * 是历史，归转录（D6：浮坞讲现在，转录讲当时）。
   */
  it('前置全 done 的项不摆依赖那一格', () => {
    const tree = [
      itemOf({ id: 't1', status: 'done' }),
      itemOf({ id: 't2', status: 'done' }),
      itemOf({ id: 't3', status: 'in_progress', dependsOn: ['t1', 't2'] }),
    ];
    expect(
      byRowId(activeDockViewOf([], tree).items, '@topos/plugin-work:task:t3')?.depends,
    ).toBeUndefined();
  });

  it('没有声明也没有受阻标识的项不摆这一格', () => {
    const tree = [itemOf({ id: 't1', status: 'in_progress' })];
    expect(
      byRowId(activeDockViewOf([], tree).items, '@topos/plugin-work:task:t1')?.depends,
    ).toBeUndefined();
  });

  /**
   * **就绪判据必须与运行时同一套**（`plugin-work/src/depends.ts` 的 `satisfied`：
   * `done` **或**被豁免）。
   *
   * 只认 `done` 的后果是**同一个仓库里两条同类判据给出两个答案**：一条被豁免的前置，
   * 运行时那边 `readyOf` 判就绪、活已经派出去了，面板同时还在说「还在等」。用户没有
   * 第三处能问出哪个是真的；而豁免存在的全部意义就是「这一条不再挡人」，认不出它等于
   * 把那次决定从界面上抹掉。
   *
   * 这一条算得出来，靠的是 `waivers` 连同**被解除的是哪条约束**一起上线（协议次版本
   * 10）——不是硬编，是协议本来就留了这个读法。
   */
  it('被豁免的前置不再挡人——判据与运行时逐字同一套，不是只认 done', () => {
    const tree = [
      itemOf({
        id: 't1',
        title: '收集资料',
        status: 'failed',
        waivers: [{ constraint: 'awaiting-dependency', reason: '资料方已确认不再提供' }],
      }),
      itemOf({ id: 't3', status: 'pending', dependsOn: ['t1'] }),
    ];
    expect(
      byRowId(activeDockViewOf([], tree).items, '@topos/plugin-work:task:t3')?.depends,
    ).toBeUndefined();
  });

  /**
   * 豁免**认的是约束名**，不是"这一项身上有过豁免"。一条跳过了必经约束的前置仍然挡人：
   * 它被解除的是另一条规矩，与"还没做完"无关。
   */
  it('豁免的是别的约束时照旧挡人', () => {
    const tree = [
      itemOf({
        id: 't1',
        title: '收集资料',
        status: 'failed',
        waivers: [{ constraint: 'required', reason: '这一步这次不做' }],
      }),
      itemOf({ id: 't3', status: 'pending', dependsOn: ['t1'] }),
    ];
    expect(
      byRowId(activeDockViewOf([], tree).items, '@topos/plugin-work:task:t3')?.depends,
    ).toEqual({
      count: 1,
      pending: 1,
      waitingFor: '收集资料',
    });
  });

  /**
   * **声明与运行时事实是两帧到达的两句话**（D2），中间必然有一段两者不一致的窗口。
   *
   * 前置都已 `done`、而这一项的 `blocked` 还没解除的那两帧之间，只看声明会算出「一条都
   * 不欠」——**整格消失**，下一帧再冒出来。用户看到的是依赖那一行在闪，而这一行本该是
   * 稳定的。运行时指名道姓说「此刻卡在 t2」，那就至少还欠一条。
   */
  it('声明全 done 而运行时仍说它卡着：这一格不许整个消失', () => {
    const tree = [
      itemOf({ id: 't1', title: '收集资料', status: 'done' }),
      itemOf({ id: 't2', title: '整理提纲', status: 'done' }),
      itemOf({
        id: 't3',
        status: 'blocked',
        dependsOn: ['t1', 't2'],
        blocked: { kind: 'awaiting-dependency', ref: 't2' },
      }),
    ];
    expect(
      byRowId(activeDockViewOf([], tree).items, '@topos/plugin-work:task:t3')?.depends,
    ).toEqual({
      // `count` 照声明算，形状仍是「多前置汇合」——这一格不该在两帧之间换个形状。
      count: 2,
      // **不是 0**：说「需先完成 0 项前置工作项」是一句读不懂的话。
      pending: 1,
      waitingFor: '整理提纲',
    });
  });

  it('有转录行的那一档同样画得出依赖——依赖只有树说得出，行里没有这份数据', () => {
    const tree = [
      itemOf({ id: 't1', title: '收集资料', status: 'pending' }),
      itemOf({ id: 't3', status: 'blocked', dependsOn: ['t1'] }),
    ];
    const rows = [
      rowOf({
        id: '@topos/plugin-work:task:t3',
        kind: 'task',
        preview: '写报告',
        status: 'blocked',
      }),
    ];
    expect(
      byRowId(activeDockViewOf(rows, tree).items, '@topos/plugin-work:task:t3')?.depends,
    ).toEqual({
      count: 1,
      pending: 1,
      waitingFor: '收集资料',
    });
  });
});
