/**
 * tasks §4：模型工具面。
 *
 * 被测的核心性质只有一条——**不变量绕不过去**。因此这里刻意**不用替身存储**：
 * 用真的 `createWorkStore` + 真的 `applyWorkOperation`，跑在真的临时目录上。
 * 换成替身，测出来的就只是"工具把参数原样递下去了"，而那恰恰是最不需要测的部分。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { createLocalEventStore } from '@core/store/local/event-store';
import type { EventStore } from '@core/store/types';
import type { Tool, ToolContext } from '@core/tools/types';
import { createWorkTools, type WorkOperationGate } from '@/tools';
import { applyWorkOperation } from '@/tree';
import { createWorkStore } from '@/store';
import { buildWorkView } from '@/view';
import { WAIVABLE_CONSTRAINTS } from '@/types';
import type { WorkItem, WorkStore } from '@/types';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

interface Harness {
  readonly create: Tool;
  readonly update: Tool;
  readonly query: Tool;
  /** 豁免。**追加在三件套之后**，既有用例的解构位置一个都没动。 */
  readonly waive: Tool;
  /**
   * 真存储本身。
   *
   * 只用来种那些**工具面没有入参可设**的字段（`required` 由流程模板落下来，
   * 见 `workflow/`）。种完之后每一步仍走工具——否则测的就不再是"这条出路对模型可达"。
   */
  readonly store: WorkStore;
}

async function makeTools(gate?: WorkOperationGate): Promise<Harness> {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-work-tools-'));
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
  const [create, update, query, waive] = createWorkTools(
    gate === undefined
      ? { store, registeredAssignees: ['job'] }
      : { store, gate, registeredAssignees: ['job'] },
  );
  return {
    create: create as Tool,
    update: update as Tool,
    query: query as Tool,
    waive: waive as Tool,
    store,
  };
}

describe('工作项工具类别', () => {
  it('由插件工具自己按效果声明', async () => {
    const { create, update, query, waive } = await makeTools();

    expect([create.kind, update.kind, query.kind, waive.kind]).toEqual([
      'write',
      'write',
      'search',
      'write',
    ]);
  });
});

function seed(id: string, patch: Partial<WorkItem> = {}): WorkItem {
  return {
    id,
    title: `任务 ${id}`,
    status: 'pending',
    scope: 'session',
    assignee: { kind: 'self' },
    origin: { kind: 'workflow', ref: 'w#1' },
    ...patch,
  };
}

/**
 * 一道**假闸**：只放行指派给 `fe` 的那些项。
 *
 * 本层要测的是「工具把注入的裁决原样翻成一次拒绝」，**不是编排权规则本身**——
 * 那条规则（成员只能动自己的节点）住在 `@topos/plugin-team` 的 `authority.ts`，
 * 由它自己的用例守，而它接上工具面这条线由那个包的 `work-tools-authority.test.ts` 守。
 * 在这里再造一份团队配置，测的就变成了两个包的组合，而本包连"团队"这个词都不该认识。
 */
const ONLY_FE: WorkOperationGate = (operation, items) => {
  const id = 'id' in operation ? operation.id : operation.item.id;
  const target = items.find((one) => one.id === id);
  const owner = target?.assignee.kind === 'extension' ? target.assignee.params.member : undefined;
  return owner === 'fe'
    ? undefined
    : { code: 'not-authorized', message: `工作项 ${id} 不是你的节点` };
};

/** 工具面不认识上下文里的任何东西——三个工具都不读它。 */
const CTX = {} as ToolContext;

describe('work_create', () => {
  it('建项成功，正文里带回标识与状态', async () => {
    const tools = await makeTools();

    const result = await tools.create.execute({ id: 'w1', title: '第一步' }, CTX);

    expect(result.ok).toBe(true);
    expect(result.output).toContain('w1');
  });

  it('父项不存在时走返回值通道，不抛异常', async () => {
    const tools = await makeTools();

    const result = await tools.create.execute(
      { id: 'w1', title: '挂在虚空上', parentId: '不存在' },
      CTX,
    );

    // 抛出去的异常会在循环里被裹成一句泛化的「工具失败」，模型看不到自己错在哪。
    expect(result.ok).toBe(false);
    expect(result.code).toBe('invalid-input');
    // 结构化的那个码要出现在正文里：模型看得见的只有正文，而它正是要据此改道的人。
    expect(result.output).toContain('parent-missing');
  });

  it('标识重复被拒', async () => {
    const tools = await makeTools();
    await tools.create.execute({ id: 'w1', title: '第一步' }, CTX);

    const again = await tools.create.execute({ id: 'w1', title: '又一个' }, CTX);

    expect(again.ok).toBe(false);
    expect(again.output).toContain('duplicate-id');
  });

  it('job 执行者必须带命令行，否则是入参错误', async () => {
    const tools = await makeTools();

    const result = await tools.create.execute({ id: 'w1', title: '跑测试', assignee: 'job' }, CTX);

    expect(result.ok).toBe(false);
    expect(result.output).toContain('command');
  });

  /**
   * **「这一层能不能并行」模型必须表达得出来**（`topos-team-runtime` tasks 6）。
   *
   * `parallelChildren` 在类型与判定上一直都在（`work/gates.ts`），只是入参里没有它。
   * 于是模型撞上 `layer-busy` 时，拒绝理由建议它「在父项上标记 parallelChildren」——
   * 而它**没有任何入口能标**。那是一条指向不存在的门的出路，而模型唯一能做的是
   * 对同一项原地重试到把步数耗光。
   *
   * 团队场景里这件事是真实的编排决定：三个成员同时改一份文件与依次改是两件事，
   * 只有团长知道是哪件。（子代理那一侧相反——并发是机制的固有属性，工具自己建容器
   * 并标上，模型不该操心，见 `tools/subagent-tools.ts`。）
   */
  it('标了可并行的父项下，两个子项能同时进行中', async () => {
    const tools = await makeTools();
    await tools.create.execute({ id: 'p', title: '一批活', parallelChildren: true }, CTX);
    await tools.create.execute({ id: 'a', title: '甲', parentId: 'p' }, CTX);
    await tools.create.execute({ id: 'b', title: '乙', parentId: 'p' }, CTX);

    const first = await tools.update.execute({ id: 'a', status: 'in_progress' }, CTX);
    const second = await tools.update.execute({ id: 'b', status: 'in_progress' }, CTX);

    expect([first.ok, second.ok]).toEqual([true, true]);
  });

  it('不标时行为与今天逐字相同：第二个被 layer-busy 拦下', async () => {
    const tools = await makeTools();
    await tools.create.execute({ id: 'p', title: '一批活' }, CTX);
    await tools.create.execute({ id: 'a', title: '甲', parentId: 'p' }, CTX);
    await tools.create.execute({ id: 'b', title: '乙', parentId: 'p' }, CTX);

    await tools.update.execute({ id: 'a', status: 'in_progress' }, CTX);
    const second = await tools.update.execute({ id: 'b', status: 'in_progress' }, CTX);

    expect(second.ok).toBe(false);
    expect(second.output).toContain('layer-busy');
  });

  it('这个标记只管自己的子层，不会顺带把它自己那一层放开', async () => {
    const tools = await makeTools();
    await tools.create.execute({ id: 'p1', title: '甲批', parallelChildren: true }, CTX);
    await tools.create.execute({ id: 'p2', title: '乙批', parallelChildren: true }, CTX);

    await tools.update.execute({ id: 'p1', status: 'in_progress' }, CTX);
    const second = await tools.update.execute({ id: 'p2', status: 'in_progress' }, CTX);

    // p1 / p2 是根层的兄弟，而根层恒为串行——标记管的是各自的**子项**。
    expect(second.ok).toBe(false);
    expect(second.output).toContain('layer-busy');
  });
});

describe('work_update：不变量绕不过去', () => {
  it('同层已有进行中的项时，第二项开不起来，且正文点名是谁占着', async () => {
    const tools = await makeTools();
    await tools.create.execute({ id: 'w1', title: '第一步' }, CTX);
    await tools.create.execute({ id: 'w2', title: '第二步' }, CTX);
    await tools.update.execute({ id: 'w1', status: 'in_progress' }, CTX);

    const result = await tools.update.execute({ id: 'w2', status: 'in_progress' }, CTX);

    expect(result.ok).toBe(false);
    expect(result.output).toContain('layer-busy');
    // 只说"这一层忙着"，模型只能瞎猜是哪一项——点名才能让它改道。
    expect(result.output).toContain('w1');
  });

  it('终态回到进行中必须先重新打开，一次普通更新混不过去', async () => {
    const tools = await makeTools();
    await tools.create.execute({ id: 'w1', title: '第一步' }, CTX);
    await tools.update.execute({ id: 'w1', status: 'done' }, CTX);

    const sneaky = await tools.update.execute({ id: 'w1', status: 'in_progress' }, CTX);
    const reopened = await tools.update.execute({ id: 'w1', reopen: true }, CTX);
    const after = await tools.update.execute({ id: 'w1', status: 'in_progress' }, CTX);

    expect(sneaky.ok).toBe(false);
    expect(sneaky.output).toContain('illegal-transition');
    expect(reopened.ok).toBe(true);
    expect(after.ok).toBe(true);
  });

  it('置为受阻必须带原因，且原因里的定位标识落进结构化字段', async () => {
    const tools = await makeTools();
    await tools.create.execute({ id: 'w1', title: '等用户拍板' }, CTX);

    const missing = await tools.update.execute({ id: 'w1', status: 'blocked' }, CTX);
    const ok = await tools.update.execute(
      { id: 'w1', status: 'blocked', blockReason: 'awaiting-user:req-42' },
      CTX,
    );
    const listed = await tools.query.execute({ status: 'blocked' }, CTX);

    expect(missing.ok).toBe(false);
    expect(ok.ok).toBe(true);
    expect(listed.output).toContain('awaiting-user');
  });

  it('受阻原因缺了定位标识时被拒——自动恢复全靠它', async () => {
    const tools = await makeTools();
    await tools.create.execute({ id: 'w1', title: '等' }, CTX);

    const result = await tools.update.execute(
      { id: 'w1', status: 'blocked', blockReason: 'awaiting-user:' },
      CTX,
    );

    expect(result.ok).toBe(false);
    expect(result.output).toContain('awaiting-user');
  });

  it('改作用域只动那一个字段，标识与标题一字不变', async () => {
    const tools = await makeTools();
    await tools.create.execute({ id: 'w1', title: '跨会话的活' }, CTX);

    const result = await tools.update.execute({ id: 'w1', scope: 'workspace' }, CTX);
    const listed = await tools.query.execute({ scope: 'workspace' }, CTX);

    expect(result.ok).toBe(true);
    expect(listed.output).toContain('w1');
    expect(listed.output).toContain('跨会话的活');
  });

  it('未知状态是入参错误，不是"随便存下来"', async () => {
    const tools = await makeTools();
    await tools.create.execute({ id: 'w1', title: '第一步' }, CTX);

    const result = await tools.update.execute({ id: 'w1', status: '差不多完事了' }, CTX);

    expect(result.ok).toBe(false);
    expect(result.code).toBe('invalid-input');
  });
});

/**
 * tasks 9.5–9.7 的**可达性**：豁免落在数据层之后，模型能不能真的调到它。
 *
 * 判定一个字都不在工具里重做——因此这些用例除了看"被拒了"，还看**是谁拒的**：
 * 工具自己判出来的入参错误不会把结构化的码写进正文（见 `work_create` 那几条），
 * 只有把 `WorkStore.apply` 的拒绝翻译过来的那条路会。正文里出现 `not-waivable` /
 * `invalid-input` 这样的码，等于证明判定发生在存储那一侧。
 */
describe('work_waive：判定在存储那一侧，工具不判第二遍', () => {
  it('理由为空被拒，且拒绝是存储给的；树上不留任何豁免', async () => {
    const tools = await makeTools();
    await tools.store.apply([{ kind: 'create', item: seed('w1', { required: true }) }]);

    for (const reason of ['', '   ']) {
      const result = await tools.waive.execute({ id: 'w1', constraint: 'required', reason }, CTX);

      expect(result.ok).toBe(false);
      expect(result.code).toBe('invalid-input');
      expect(result.output).toContain('invalid-input');
    }

    const [stored] = await tools.store.load();
    expect(stored?.waivers).toBeUndefined();
  });

  it('结构性约束逐个豁免不掉，码是 not-waivable 而不是"参数写错了"', async () => {
    const tools = await makeTools();
    await tools.store.apply([{ kind: 'create', item: seed('w1', { required: true }) }]);

    // 出路不是"把参数写对"，而是"这条路根本不存在"——合成 `invalid-input`，
    // 模型会以为换个写法再试一次就能过，于是原地打转。
    for (const constraint of ['layer-busy', 'cycle', 'scope-mismatch', 'illegal-transition']) {
      const result = await tools.waive.execute(
        { id: 'w1', constraint, reason: '我就想跳过它' },
        CTX,
      );

      expect(result.ok).toBe(false);
      expect(result.output).toContain('not-waivable');
    }
  });

  it('压根不给约束名时同样落 not-waivable，不被静默当成某一条', async () => {
    const tools = await makeTools();
    await tools.store.apply([{ kind: 'create', item: seed('w1', { required: true }) }]);

    const result = await tools.waive.execute({ id: 'w1', reason: '不写约束名' }, CTX);

    expect(result.ok).toBe(false);
    expect(result.output).toContain('not-waivable');
    expect((await tools.store.load())[0]?.waivers).toBeUndefined();
  });

  it('豁免一个不存在的项：走返回值通道，不抛异常', async () => {
    const tools = await makeTools();

    // 抛出去的异常会在循环里被裹成一句泛化的「工具失败」，模型看不到自己错在哪。
    const result = await tools.waive.execute(
      { id: '压根不存在', constraint: 'required', reason: '理由' },
      CTX,
    );

    expect(result.ok).toBe(false);
    expect(result.output).toContain('not-found');
  });

  it('豁免不改写原字段：必经的标记一个字没动，豁免另行留痕', async () => {
    const tools = await makeTools();
    await tools.store.apply([{ kind: 'create', item: seed('w1', { required: true }) }]);

    const result = await tools.waive.execute(
      { id: 'w1', constraint: 'required', reason: '外部依赖永久下线了' },
      CTX,
    );

    expect(result.ok).toBe(true);
    const [stored] = await tools.store.load();
    // 改写了原字段，事后只看得到"这一步本来就不必经"，看不到"这里有一条硬约束被豁免过"。
    expect(stored?.required).toBe(true);
    expect(stored?.waivers).toEqual([{ constraint: 'required', reason: '外部依赖永久下线了' }]);
  });

  it('必经项永久失败之后那条出路真的通：挡住 → 豁免 → 后继推得动', async () => {
    const tools = await makeTools();
    // `required` 是流程模板落下来的标记，工具面没有设它的入参，因此只有它由存储种下；
    // 从这里往后**每一步都走工具面**——测的正是"这条出路对模型可达"。
    await tools.store.apply([
      { kind: 'create', item: seed('step-1', { required: true }) },
      { kind: 'create', item: seed('step-2') },
    ]);

    const failed = await tools.update.execute({ id: 'step-1', status: 'failed' }, CTX);
    const before = await tools.update.execute({ id: 'step-2', status: 'in_progress' }, CTX);
    const waived = await tools.waive.execute(
      { id: 'step-1', constraint: 'required', reason: '这一步的外部依赖永久下线了' },
      CTX,
    );
    const after = await tools.update.execute({ id: 'step-2', status: 'in_progress' }, CTX);

    expect(failed.ok).toBe(true);
    // 豁免之前：后继被必经项挡着，且正文点名是哪一项挡的。
    expect(before.ok).toBe(false);
    expect(before.output).toContain('required-pending');
    expect(before.output).toContain('step-1');
    expect(waived.ok).toBe(true);
    // 豁免之后：同一次调用通了。
    expect(after.ok).toBe(true);
    const items = await tools.store.load();
    expect(items.find((one) => one.id === 'step-2')?.status).toBe('in_progress');
    // 而 step-1 仍旧是失败的必经项——豁免没有把它伪装成"完成了"。
    expect(items.find((one) => one.id === 'step-1')?.status).toBe('failed');
  });

  it('注入了闸就逐次问它：闸放行的豁免得了，闸拦下的当场拒绝并把它的理由说出来', async () => {
    const tools = await makeTools(ONLY_FE);
    await tools.store.apply([
      {
        kind: 'create',
        item: seed('mine', {
          assignee: { kind: 'extension', extKind: 'member', params: { member: 'fe' } },
        }),
      },
      {
        kind: 'create',
        item: seed('theirs', {
          assignee: { kind: 'extension', extKind: 'member', params: { member: 'be' } },
        }),
      },
    ]);

    const mine = await tools.waive.execute(
      { id: 'mine', constraint: 'open-children', reason: '这条线整体作废' },
      CTX,
    );
    const theirs = await tools.waive.execute(
      { id: 'theirs', constraint: 'open-children', reason: '顺手把别人的也豁免了' },
      CTX,
    );

    expect(mine.ok).toBe(true);
    expect(theirs.ok).toBe(false);
    expect(theirs.output).toContain('not-authorized');
    // 拒绝理由**原样来自闸**：码与正文都要在，认不出操作类型的那种笼统拒绝两样都给不出。
    expect(theirs.output).toContain('theirs');
    expect(theirs.output).toContain('not-authorized');
    expect((await tools.store.load()).find((one) => one.id === 'theirs')?.waivers).toBeUndefined();
  });
});

describe('work_query', () => {
  it('工作区作用域的项查得到——它们不自动注入，查询是模型拿到它们的唯一途径', async () => {
    const tools = await makeTools();
    await tools.create.execute({ id: 'ws1', title: '跨会话任务', scope: 'workspace' }, CTX);
    // 标识刻意不取 `s1`：它是 `ws1` 的子串，`not.toContain` 会因为撞上另一项而假红。
    await tools.create.execute({ id: 'local-1', title: '本会话的事' }, CTX);

    const workspaceOnly = await tools.query.execute({ scope: 'workspace' }, CTX);

    expect(workspaceOnly.output).toContain('ws1');
    expect(workspaceOnly.output).not.toContain('local-1');
  });

  it('按状态与标题筛，没命中时如实说没有', async () => {
    const tools = await makeTools();
    await tools.create.execute({ id: 'w1', title: '修校验器' }, CTX);

    const byText = await tools.query.execute({ text: '校验' }, CTX);
    const none = await tools.query.execute({ text: '压根不存在的词' }, CTX);

    expect(byText.output).toContain('w1');
    expect(none.output).toContain('没有匹配');
  });

  it('不自己截断：一大批工作项原样返回，截断交给拦截点', async () => {
    const tools = await makeTools();
    for (let index = 0; index < 60; index += 1) {
      await tools.create.execute({ id: `w${index}`, title: `第 ${index} 项`.repeat(120) }, CTX);
    }

    const result = await tools.query.execute({}, CTX);

    // 工具自己截一道，"卸载溢出策略"就卸不干净（P4 §1 的纪律）。
    expect(result.output.length).toBeGreaterThan(30_000);
    expect(result.truncated).toBeFalsy();
    expect(result.locator).toBeUndefined();
  });
});

/**
 * 前置声明的模型入口（`topos-team-activity` 一期）。
 *
 * 这一组守的是**「模型有没有路径写下这件事」**，不是依赖判据本身——三条硬形状
 * （成环 / 跨作用域 / 悬空）住在 `depends.ts`，由 `depends.test.ts` 逐条守。
 * 这里只问一件事：模型经 `work_create` 说出来的那份声明，**原样落到了树上没有**。
 *
 * 没有这一组，`dependsOn` 会是一个有实现、有用例、有导出而**全仓零生产者**的字段。
 */
describe('work_create：前置声明', () => {
  it('入参里有这一格，且收的是一张标识表——没有它，模型压根声明不了依赖', async () => {
    const tools = await makeTools();

    const field = (tools.create.inputSchema.properties as Record<string, { type?: string }>)
      .dependsOn;

    expect(field?.type).toBe('array');
  });

  it('建得出一条带多个前置的项，且声明顺序原样落在树上', async () => {
    const tools = await makeTools();
    await tools.create.execute({ id: 't1', title: '取数' }, CTX);
    await tools.create.execute({ id: 't2', title: '清洗' }, CTX);

    const result = await tools.create.execute(
      { id: 't3', title: '出报告', dependsOn: ['t2', 't1'] },
      CTX,
    );

    expect(result.ok).toBe(true);
    const t3 = (await tools.store.load()).find((one) => one.id === 't3');
    // 顺序不许被重排：界面与 `blockReason` 都按声明顺序取第一个未完成的（design D2）。
    expect(t3?.dependsOn).toEqual(['t2', 't1']);
  });

  it('回执与查询里读得出这一项在等谁——只落盘不呈现等于模型看不见', async () => {
    const tools = await makeTools();
    await tools.create.execute({ id: 't1', title: '取数' }, CTX);

    const created = await tools.create.execute(
      { id: 't2', title: '出报告', dependsOn: ['t1'] },
      CTX,
    );
    const queried = await tools.query.execute({ text: '出报告' }, CTX);

    expect(created.output).toContain('t1');
    expect(queried.output).toContain('t1');
  });

  it('不带声明的建项一个字节都没变：树上不冒出这个字段', async () => {
    const tools = await makeTools();

    await tools.create.execute({ id: 'w1', title: '照旧' }, CTX);

    const w1 = (await tools.store.load()).find((one) => one.id === 'w1');
    expect(w1?.dependsOn).toBeUndefined();
  });

  it('空表与不写是同一件事，不落一个空数组', async () => {
    const tools = await makeTools();

    const result = await tools.create.execute({ id: 'w1', title: '照旧', dependsOn: [] }, CTX);

    expect(result.ok).toBe(true);
    expect((await tools.store.load()).find((one) => one.id === 'w1')?.dependsOn).toBeUndefined();
  });

  /**
   * **`null` 是"没填"，不是"填坏"**——与 `tools.ts` 的 `reopenFlagOf` / `alsoGivenIn`、
   * `@topos/plugin-artifact` 的 `appendFlagOf` 同一条判据：端点会把没填的字段补成
   * `null`（见 `tool-input.ts` 里列的三种端点行为），而**模型删不掉它**。
   *
   * 判成写坏的话，在那类端点上**每一次没声明前置的建项都会被拒**，而模型照着说明填了、
   * 也看不出该改哪儿——一件调用了必然失败的工具。
   */
  it('dependsOn 是 null 就是没声明，照常建得出来', async () => {
    const tools = await makeTools();

    const result = await tools.create.execute({ id: 'w1', title: '照旧', dependsOn: null }, CTX);

    expect(result.ok).toBe(true);
    expect((await tools.store.load()).find((one) => one.id === 'w1')?.dependsOn).toBeUndefined();
  });

  it('入参形状不对时当场拒，不静默丢掉一个前置', async () => {
    const tools = await makeTools();
    await tools.create.execute({ id: 't1', title: '取数' }, CTX);

    const notArray = await tools.create.execute({ id: 'a', title: '甲', dependsOn: 't1' }, CTX);
    const withJunk = await tools.create.execute(
      { id: 'b', title: '乙', dependsOn: ['t1', 7] },
      CTX,
    );

    // 悄悄过滤掉写坏的那一条，得到的是一条模型以为在等、实际谁都不等的项——
    // 它会被立刻派出去做一件输入还不存在的活，而没有任何一处报错。
    expect([notArray.ok, withJunk.ok]).toEqual([false, false]);
    expect(notArray.output).toContain('dependsOn');
    expect(withJunk.output).toContain('dependsOn');
    expect((await tools.store.load()).map((one) => one.id)).toEqual(['t1']);
  });

  it('不变量绕不过去：悬空的前置走返回值通道被拒，树上不留这一项', async () => {
    const tools = await makeTools();

    const result = await tools.create.execute(
      { id: 't3', title: '出报告', dependsOn: ['压根不存在'] },
      CTX,
    );

    expect(result.ok).toBe(false);
    expect(result.output).toContain('not-found');
    expect(await tools.store.load()).toEqual([]);
  });

  it('不变量绕不过去：依赖自己按成环拒，且拒绝是存储那一侧给的', async () => {
    const tools = await makeTools();

    const result = await tools.create.execute({ id: 'x', title: '甲', dependsOn: ['x'] }, CTX);

    expect(result.ok).toBe(false);
    expect(result.output).toContain('cycle');
  });

  it('不变量绕不过去：工作区级的项依赖不了会话级的项', async () => {
    const tools = await makeTools();
    await tools.create.execute({ id: 's1', title: '本会话的事' }, CTX);

    const result = await tools.create.execute(
      { id: 'ws1', title: '跨会话任务', scope: 'workspace', dependsOn: ['s1'] },
      CTX,
    );

    expect(result.ok).toBe(false);
    expect(result.output).toContain('scope-mismatch');
  });
});

/**
 * **Wire**：模型写下的那份声明，到下一步它自己看得见的那段文本为止，端到端通不通。
 *
 * 两侧分开测都绿、合起来不通是这条链最容易出的事故形态——入参解析出来的字段名与
 * 渲染读的字段名对不上，两边的用例各自绿着，而模型建完项之后再也看不到自己写的东西。
 */
describe('前置声明端到端：模型写得下，下一步就读得出', () => {
  it('建出一条等两项的工作项，注入的视图里逐个点得出它在等谁', async () => {
    const tools = await makeTools();
    await tools.create.execute({ id: 't1', title: '取数' }, CTX);
    await tools.create.execute({ id: 't2', title: '清洗' }, CTX);
    await tools.create.execute({ id: 't3', title: '出报告', dependsOn: ['t1', 't2'] }, CTX);

    const view = buildWorkView(await tools.store.load(), { focusId: 't3' });

    expect(view.text).toContain('#t1');
    expect(view.text).toContain('#t2');
    expect(view.text.indexOf('#t1')).toBeLessThan(view.text.indexOf('#t2'));
  });
});

/**
 * 可豁免约束表**只有一份真相**（`types.ts` 的 `WAIVABLE_CONSTRAINTS`）。
 *
 * 工具面此前在三处各念了一遍这张表：入参说明里的取值、逐条含义、以及工具自己的描述。
 * 加一档的那天，模型会在取值表里看见一个没有任何说明的名字——**而没有任何一处会报错**。
 * 逐条含义现在是 `Record<WaivableConstraint, string>`，少一个键当场编译不过；
 * 下面这条守的是另外两处不再是手抄。
 */
describe('work_waive：可豁免约束表从常量派生', () => {
  it('每一条可豁免约束都出现在入参说明与工具说明里', async () => {
    const tools = await makeTools();
    const field = (
      tools.waive.inputSchema.properties as Record<string, { description: string } | undefined>
    ).constraint;

    for (const constraint of WAIVABLE_CONSTRAINTS) {
      expect(field?.description).toContain(constraint);
      expect(tools.waive.description).toContain(constraint);
    }
  });
});
