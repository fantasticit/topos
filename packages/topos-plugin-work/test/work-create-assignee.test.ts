/**
 * `work_create` 的执行者入参：**让模型填不错**，以及填错之后**别把它推回 `self`**。
 *
 * ## 这几条守的是一次实测事故
 *
 * 用户一次建 8 个工作项，其中 6 个要交给能力块自带的那一支执行者，写成
 * `work_create(assignee="member", …)` ——**漏了那一支自己要带的字段**。当时的拒绝
 * 理由是一句总述（"能力块自带的那些各自还要带自己那个字段（见入参说明）"），
 * 于是模型连错 6 次，最后改成 `assignee=self` 绕过去——**那等于把活揽回自己手里**，
 * 整条派发机制被绕开，而拒绝理由里没有任何一个字说过这条路是错的。
 *
 * 两个缺口各配一道闸：
 *
 *  - **schema 层**：`assignee` 是封闭枚举，且每一支的说明里点名它还要带哪个字段。
 *    模型看得见的第一层就把"填一个不存在的取值"和"不知道还要带字段"堵掉。
 *  - **拒绝正文层**：点名缺的是哪个字段、给一份可照抄的完整入参、并且**明写
 *    退回 `self` 不是出路**。
 *
 * 判据全部落在**模型看得见的那一层**（`inputSchema` 与 `ToolResult.output`），
 * 不落在实现细节上。
 */
import { describe, expect, it } from 'vitest';

import { createWorkTools, type WorkAssigneeContribution } from '@/tools';
import type { Tool, ToolContext } from '@core/tools/types';
import type { WorkAssignee, WorkStore } from '@/types';

/** 工具面不认识上下文里的任何东西。 */
const CTX = {} as ToolContext;

/**
 * **碰一下就炸的存储。**
 *
 * 入参不合法时的拒绝必须发生在任何一次落盘之前——用真存储的话，"它其实先写了再回滚"
 * 与"它压根没写"这两件事在断言上无法分辨。
 */
const NEVER_TOUCHED: WorkStore = {
  load(): never {
    throw new Error('入参被拒时不该碰存储');
  },
  apply(): never {
    throw new Error('入参被拒时不该碰存储');
  },
};

/**
 * 一支**能力块贡献的执行者**，形状与团队那一支逐字同构（`name` + `properties` +
 * `parse`），但**本包不认识"团队"这个词**——这里刻意用一个中性的名字。
 */
const REVIEWER: WorkAssigneeContribution = {
  name: 'reviewer',
  description: '外部评审人',
  properties: { reviewer: { description: 'assignee 为 reviewer 时的评审人名。', type: 'string' } },
  parse: (input): WorkAssignee | null => {
    const raw = (input as Record<string, unknown> | null)?.reviewer;
    return typeof raw === 'string' && raw !== ''
      ? { kind: 'extension', extKind: 'demo.reviewer', params: { reviewer: raw } }
      : null;
  },
};

/**
 * 一支要**两个**字段的贡献。
 *
 * 只有它能分辨"点名实际缺的那几个"与"把这一支的字段整个念一遍"——单字段那一支
 * 两种实现的输出逐字相同。这正是那条纪律说的"把断言挪到有区分力的那一层"。
 */
const ESCALATION: WorkAssigneeContribution = {
  name: 'escalation',
  description: '升级给某人某队列',
  properties: {
    queue: { description: 'assignee 为 escalation 时的队列名。', type: 'string' },
    owner: { description: 'assignee 为 escalation 时的负责人。', type: 'string' },
  },
  parse: (input): WorkAssignee | null => {
    const record = (input as Record<string, unknown> | null) ?? {};
    return typeof record.queue === 'string' && typeof record.owner === 'string'
      ? { kind: 'extension', extKind: 'demo.escalation', params: { ...record } }
      : null;
  },
};

function createToolWith(assignees: readonly WorkAssigneeContribution[]): Tool {
  const [create] = createWorkTools({
    store: NEVER_TOUCHED,
    assignees,
    registeredAssignees: ['job'],
  });
  return create as Tool;
}

/** `assignee` 那一格的 schema。模型看到的就是这一格。 */
function assigneeSchemaOf(tool: Tool): Record<string, unknown> {
  return tool.inputSchema.properties.assignee as Record<string, unknown>;
}

describe('work_create 的 assignee 在 schema 层就让模型填不错', () => {
  /**
   * **封闭枚举，而不是一个自由字符串。**
   *
   * 取值清单此前只活在 `description` 那句话里，端点因此不会拦任何东西——模型拼错一个
   * 名字要跑完一整次工具调用才知道。写成 `enum`，端点自己就把它挡在调用之前。
   *
   * 枚举必须**按本次装配真的装着的支现算**：写死一份常量的话，一台没装那个能力块的
   * 机器会给模型看到一个它这次根本用不了的取值。
   */
  it('assignee 是封闭枚举，恰好是本次装配真的装着的那几支', () => {
    const withReviewer = assigneeSchemaOf(createToolWith([REVIEWER]));
    const bare = assigneeSchemaOf(createToolWith([]));

    expect(withReviewer.enum).toEqual(['self', 'job', 'user', 'reviewer']);
    expect(bare.enum).toEqual(['self', 'job', 'user']);
  });

  /**
   * **每一支要带的字段写在 `assignee` 自己的说明里。**
   *
   * 事故的机理正是"`assignee` 与 `reviewer` 是两个平级字段"：模型读到取值清单就去填
   * `assignee`，而"还要带另一个字段"这句话在**另一格**的说明里。把它挪到同一格，
   * 模型在填那一格的当下就读得到。
   *
   * 字段名从贡献方的 `properties` 推出来，不另设一个字段让它说第二遍——两处必然漂移，
   * 而漂移的形态是"schema 里写了 A，拒绝理由要求 B"，模型两边都照做还是错。
   */
  it('assignee 的说明里点名每一支还要带的字段', () => {
    const schema = assigneeSchemaOf(createToolWith([REVIEWER]));

    expect(String(schema.description)).toContain('job');
    expect(String(schema.description)).toContain('command');
    expect(String(schema.description)).toContain('reviewer');
  });

  /**
   * **`job` 那一支要的是一条壳能跑的命令行。**
   *
   * 实测事故：模型想把一项交给子代理，写成 `assignee="job"` +
   * `command="subagent researcher"` ——那不是一条命令，直接失败。
   *
   * 机理不是"模型没读说明"，而是**这一格里压根没有"派子代理"这个取值**：本包只认
   * `self` / `job` / `user` 加贡献支，而子代理插件**没有贡献任何一支**（团队那一支是
   * 唯一的贡献者）。模型在这一格里找不到想要的东西，就去挑最像的那个。
   *
   * 「后台命令」四个字撑不住这个区分——它读起来像"一件在后台做的事"，而不是
   * "一条 shell 命令行"。说清它要什么，是最小的修法。
   *
   * **不点名任何具体工具，也不点名任何别的能力块**：本包不依赖子代理插件（横向依赖只有
   * `team → subagent` 与 `{…} → work` 两条，方向都不是这个）。这里此前还有一句
   * 「派子代理、起流程这类事情用它们各自的工具」——那句话在没装那两块时指向空处，
   * `topos-prompt-hygiene-and-web-access` 把它删了；`enum` 封闭取值本来就挡住了填错的名字。
   */
  it('job 那一支说清它要一条壳能跑的命令，且不点名别的能力块', () => {
    const schema = assigneeSchemaOf(createToolWith([REVIEWER]));
    const description = String(schema.description);

    expect(description).toMatch(/命令行|shell|壳/);
    // 不许点名具体工具或别的能力块——本包不认识子代理，也不认识流程。
    expect(description).not.toContain('subagent');
    expect(description).not.toMatch(/子代理|流程/);
  });
});

describe('work_create 填错 assignee 之后，拒绝正文要能让模型一次改对', () => {
  /**
   * **点名缺的是哪个字段**，不是一句"各自还要带自己那个字段（见入参说明）"。
   * 后者要模型自己回去把 schema 再读一遍并推断是哪一格——它做了 6 次都没推对。
   */
  it('贡献支缺必填字段时，正文点名那个字段', async () => {
    const create = createToolWith([REVIEWER]);

    const result = await create.execute({ id: 'w1', title: '评审一遍', assignee: 'reviewer' }, CTX);

    expect(result.ok).toBe(false);
    expect(result.code).toBe('invalid-input');
    expect(result.output).toContain('reviewer');
    // 「两个平级入参」这件事必须说出来——事故的机理就是模型以为写完 assignee 就够了。
    expect(result.output).toContain('assignee');
  });

  /**
   * **给一份可照抄的完整入参。**
   *
   * 一句描述性的"必须同时带 X"仍然要模型自己拼形状；一份带 `id` / `title` / `assignee`
   * 与那个字段的完整例子不用拼。
   */
  it('正文里带一份可照抄的例子，且它真的解析得开、那一支的字段真的在里面', async () => {
    const create = createToolWith([REVIEWER]);

    const result = await create.execute({ id: 'w1', title: '评审一遍', assignee: 'reviewer' }, CTX);

    /*
     * **解析它，不是在字符串里找子串。**
     *
     * 找子串杀不死"例子里漏了那一支的字段"这个变异——`"reviewer"` 作为 `assignee`
     * 的**取值**本来就在，于是漏掉 `reviewer` 这个**键**照样能命中。
     * 断言必须落在"这份例子照抄下去建得出来"这一层：解析得开、四个键都在。
     */
    const example = JSON.parse(/\{.*\}/.exec(result.output)?.[0] ?? '{}') as Record<
      string,
      unknown
    >;
    expect(Object.keys(example).sort()).toEqual(['assignee', 'id', 'reviewer', 'title']);
    expect(example.assignee).toBe('reviewer');
  });

  /**
   * **明写"退回 `self` 不是出路"。**
   *
   * 这是事故里真正付了钱的那一步：模型被拒 6 次之后改成 `assignee=self`，
   * 于是这 6 件事全部揽回自己手里，派发机制被完整绕过——而它照做的每一步都合法，
   * 没有任何一处报错。堵这条路只能靠拒绝正文本身。
   */
  it('正文明写：不要改成 assignee=self 绕过去', async () => {
    const create = createToolWith([REVIEWER]);

    const result = await create.execute({ id: 'w1', title: '评审一遍', assignee: 'reviewer' }, CTX);

    // 判据落在"点名了 `assignee=self` 这条路"上，不落在为什么不该走的叙事上。
    expect(result.output).toMatch(/不要改成 assignee=self|别改成 assignee=self/);
  });

  /**
   * **只点名真的缺了的那几个字段。**
   *
   * 一支要两个字段、模型给了其中一个时，把两个都念一遍会让它以为自己给的那个也不作数，
   * 于是它去改一个本来就对的入参。要有区分力，被测的支必须**不止一个字段**——
   * 单字段那一支下，"点名缺的"与"念一遍全部"输出逐字相同。
   */
  it('一支要两个字段、只缺一个时，正文只点名缺的那一个', async () => {
    const create = createToolWith([ESCALATION]);

    const result = await create.execute(
      { id: 'w1', title: '升级处理', assignee: 'escalation', queue: '一线' },
      CTX,
    );

    expect(result.ok).toBe(false);
    /*
     * 只看**例子之前**那一段：可照抄的例子本来就该四个键齐全（`queue` 出现在里面
     * 是对的），要区分的是"这次让我补什么"那句话。
     */
    const demand = result.output.slice(0, result.output.indexOf('{'));
    expect(demand).toContain('owner');
    expect(demand).not.toContain('queue');
  });

  /** `job` 与贡献支走**同一条**措辞：两条分开写必然只修好其中一条。 */
  it('job 缺 command 时同样点名字段、给例子、堵死退回 self 这条路', async () => {
    const create = createToolWith([REVIEWER]);

    const result = await create.execute({ id: 'w1', title: '跑测试', assignee: 'job' }, CTX);

    expect(result.ok).toBe(false);
    expect(result.output).toContain('command');
    expect(result.output).toMatch(/不要改成 assignee=self|别改成 assignee=self/);
  });

  /**
   * 取值本身就不认识时，仍要列出全部合法取值——那一档模型能靠读结果自己改对，
   * 不该被上面那套"缺字段"的措辞盖掉。
   */
  it('assignee 取值不认识时列出本次装配的全部合法取值', async () => {
    const create = createToolWith([REVIEWER]);

    const result = await create.execute({ id: 'w1', title: '随便', assignee: 'nobody' }, CTX);

    expect(result.ok).toBe(false);
    expect(result.output).toContain('reviewer');
    expect(result.output).toContain('job');
    expect(result.output).toContain('user');
  });
});
