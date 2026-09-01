/**
 * 工作项的模型工具面：`work_create` / `work_update` / `work_query` / `work_waive`。
 *
 * 三条纪律：
 *
 *  1. **不变量绕不过去。** 四个工具都只经 `WorkStore.apply`，而它把每一步交给注入的
 *     校验函数（`work/tree.ts`）。工具层**不自己判**任何一条规则——判两遍必然漂移出
 *     两套结论，而漂移的那一刻，模型会发现"同一个操作换个入口就成了"。
 *  2. **拒绝走返回值通道，不抛异常。** 抛出去的异常在循环里被裹成一句泛化的「工具失败」，
 *     模型看不到自己错在哪，只会用同样的参数再试一次（`tools/types.ts` 的铁律）。
 *  3. **不自己截断输出。** 截断只在 `tools.post-execute` 上发生（P4 §1），
 *     `no-self-truncation` 审计会扫这个文件。
 *
 * **标识由模型给，本模块不生成。** 它随后要用同一个标识来推进这一项，因此"起个名字"
 * 这件事本来就落在它头上；由工具生成反而多一步"你刚建的那项叫什么"的往返。
 */
import type {
  WaivableConstraint,
  WorkApplyResult,
  WorkOperation,
  WorkAssignee,
  WorkItem,
  WorkScope,
  WorkStatus,
  WorkStore,
} from './types.js';
import { WAIVABLE_CONSTRAINTS, WORK_SCOPES, WORK_STATUSES } from './types.js';
import { dependsOnOf, enumField, updatePatchOf } from './tool-input.js';

import type { Tool, ToolInputSchema, ToolResult } from '@topos/core';
import { fieldOf, stringField, toolFailure } from '@topos/core/extension';

/**
 * 四件套的名字。与产物三件套同规矩：它们要一份会话级的工作项存储，装配点在组合根。
 *
 * `work_waive` **必须在这张名单里**：豁免是「必经项永久失败之后怎么继续」的唯一出路，
 * 没有工具面这条出路只在纸面上存在，而模型撞上死锁时唯一能做的就是原地重试到耗光步数。
 */
export const WORK_TOOL_NAMES = ['work_create', 'work_update', 'work_query', 'work_waive'] as const;
export type WorkToolName = (typeof WORK_TOOL_NAMES)[number];

/**
 * 能力块给 `work_create` 加的**一支执行者**（D5 的另一半）。
 *
 * 此前这里硬编码着 `member`——它是团队的词汇，而团队住在另一个包。留着的话，本包要么
 * 依赖它（依赖方向反了：team 依赖 work，不是反过来），要么在两个地方各写一份"成员名
 * 怎么解析"，而两份迟早说出不同的话。
 *
 * 一条贡献同时交出三样，**三样必须出自同一处**：模型看得见的取值名、它还要带哪些字段
 * （否则模型永远填不对），以及把那次入参翻成执行者信封的那一下。分开给的话，
 * 「schema 里写了 `member` 但没人解析它」这种形态不会有任何东西报错——模型只会拿到
 * 一句"assignee 只能是 …"，而它明明照着说明填了。
 */
export interface WorkAssigneeContribution {
  /** 模型入参里 `assignee` 的取值，如 `member`。 */
  readonly name: string;
  /** 这一支是什么，进 `work_create` 的 `assignee` 说明。 */
  readonly description: string;
  /** 这一支还要带的字段，并进 `work_create` 的入参模式。 */
  readonly properties?: ToolInputSchema['properties'] | undefined;
  /** 把这次入参翻成执行者信封。**返回 `null` 即入参不合法**（缺必填字段）。 */
  parse(input: unknown): WorkAssignee | null;
  /**
   * 没写 `assignee` 时的缺省。返回 `undefined` 即不接管缺省（照旧落 `self`）。
   *
   * 团队那一支要它：`self` 在团队语境里不可归因，而"这是谁的节点"是整条编排权规则的
   * 唯一判据。不接管缺省的话，成员**每一次**没写 assignee 的建项都会被判越权。
   */
  fallback?(): WorkAssignee | undefined;
}

/**
 * 一次操作允不允许。返回 `undefined` 即放行。
 *
 * **判定不在本包**：编排权那套规则是团队的（`@topos/plugin-team` 的 `authority.ts`
 * 是唯一的判定处），这里只是把它的裁决翻成一次工具拒绝。判两遍必然漂移出两套结论，
 * 而漂移的那一刻，成员会发现"同一个操作换个入口就成了"。
 *
 * 不给即没有任何闸——单人跑的会话不该为团队规则付任何代价（连一次多余的 `load()` 都不该）。
 */
export type WorkOperationGate = (
  operation: WorkOperation,
  items: readonly WorkItem[],
) => { readonly code: string; readonly message: string } | undefined;

export interface WorkToolsOptions {
  readonly store: WorkStore;
  /** 能力块贡献的执行者支。缺省只有 `self` / `job` / `user` 三支。 */
  readonly assignees?: readonly WorkAssigneeContribution[] | undefined;
  /** 逐次操作的闸。不给即不判。 */
  readonly gate?: WorkOperationGate | undefined;
}

/**
 * 一支执行者在模型那一侧的完整形态：**取值名 + 它是什么 + 它还要同时带哪些字段**。
 *
 * 三样凑在一个结构里，是因为 schema 那一格、拒绝正文、可照抄的例子全都要用它们，
 * 而三处各拼一份必然漂移——漂移的形态是「schema 里写了 A，拒绝理由要求 B」，
 * 模型两边都照做还是错。
 */
interface AssigneeBranch {
  readonly name: string;
  readonly description: string;
  /** 选了这一支就必须同时给的入参。空表示这一支只需要 `assignee` 本身。 */
  readonly fields: readonly string[];
}

/**
 * 能力块贡献支要带的字段，**从它的 `properties` 的键推出来**。
 *
 * 不给贡献方新开一个"必填字段清单"：它已经在 `properties` 里声明过一次「这一支还要
 * 带什么」，再要它说第二遍就是第二份真相。代价是这里假定贡献方声明的字段都是必填的
 * ——今天两支都成立，且真出现可选字段时，下面的措辞是按**实际缺了哪几个**算的，
 * 不会凭空要求一个模型本来就没打算给的字段。
 */
function branchesOf(assignees: readonly WorkAssigneeContribution[]): readonly AssigneeBranch[] {
  return [
    { name: 'self', description: '自己做，缺省', fields: [] },
    { name: 'job', description: '后台跑一条壳能执行的命令行', fields: ['command'] },
    { name: 'user', description: '等用户', fields: [] },
    ...assignees.map((one) => ({
      name: one.name,
      description: one.description,
      fields: Object.keys(one.properties ?? {}),
    })),
  ];
}

/** 一支在 `assignee` 那一格里怎么写。**要带的字段写在这一格自己的说明里**，见下。 */
function describeBranch(branch: AssigneeBranch): string {
  const extra = branch.fields.length === 0 ? '' : `，同时必须带 ${branch.fields.join(' 与 ')}`;
  return `${branch.name}（${branch.description}${extra}）`;
}

/**
 * 一份可照抄的完整入参。**四个字段齐全**，模型不必自己拼形状。
 *
 * 用 `JSON.stringify` 而不是手拼字符串：手拼的引号迟早会漏一个，而模型照抄的正是
 * 那一份。
 */
function exampleOf(branch: AssigneeBranch): string {
  return JSON.stringify({
    id: '<标识>',
    title: '<一句话说清要做什么>',
    assignee: branch.name,
    ...Object.fromEntries(branch.fields.map((field) => [field, `<${field}>`])),
  });
}

/**
 * `work_create` 的入参模式。**按本次装配真的装着的执行者支现算**，不是一份常量。
 *
 * 常量那份说的是"运行时支持哪些执行者"，而真正的答案随装了哪些插件而变——写死一份
 * 就等于让模型看到一个它这次根本用不了的取值（或反过来，看不到一个它这次能用的）。
 *
 * ## `assignee` 那一格为什么长这样
 *
 * 实测事故：一次建 8 项、其中 6 项要交给贡献支，模型 6 次都只写了 `assignee` 而漏了
 * 那一支要带的字段，最后改成 `assignee=self` 绕过去——**活全揽回了自己手里**。
 * 机理是 `assignee` 与那个字段在入参里是**两个平级字段**，而"还要带另一个"这句话
 * 从前只写在**另一格**的说明里。两处因此改了：
 *
 *  - **`enum` 封闭取值**：端点自己就能挡住拼错的名字，不必跑完一次工具调用才知道；
 *  - **要带的字段写进 `assignee` 自己的说明**：模型在填这一格的当下就读得到。
 */
function createSchemaOf(assignees: readonly WorkAssigneeContribution[]): ToolInputSchema {
  const branches = branchesOf(assignees);
  return {
    properties: {
      assignee: {
        description:
          `执行者：${branches.map(describeBranch).join(' / ')}。` +
          '派子代理、起流程这类事情用它们各自的工具，不填这一格。',
        enum: branches.map((one) => one.name),
        type: 'string',
      },
      command: { description: 'assignee 为 job 时的命令行。', type: 'string' },
      ...Object.assign({}, ...assignees.map((one) => one.properties ?? {})),
      dependsOn: {
        description:
          '前置：这一项要等哪几项**全部完成**才轮得到它，填它们的标识。' +
          '判据是 done——前置失败或被取消**同样挡着**它的后继（那时的出路是对挡人的' +
          '那一项提交一次豁免，见 work_waive 的入参说明，而不是把这一格删掉硬开工）。' +
          '**顺序有意义**：按你写下的顺序取第一个还没完成的，作为"此刻卡在谁身上"。' +
          '前置必须已经建出来了，作用域也不能比这一项窄（跨会话的项不能等一条会话级的项，' +
          '会话一没它永远不会完成）。' +
          '**填了这一格、而前置还没完成时，这一项建出来就是受阻的**（等前置），' +
          '前置一完成它自己回到待办，不需要你再改一次。',
        items: { type: 'string' },
        type: 'array',
      },
      detail: { description: '补充说明，不进每步注入的概览。', type: 'string' },
      hold: {
        description:
          '先摆着：建出来但**暂不交给执行者**（缺省不压着）。' +
          '用在"几件事一起想清楚再一起交出去"的时候；想好了用 work_update 把这一格改成 false。',
        type: 'boolean',
      },
      id: { description: '工作项标识，由你指定，后续推进这一项时要用同一个。', type: 'string' },
      parallelChildren: {
        description:
          '本项**的子项**可以同时进行（缺省不可）。标在父项上，不是标在要并行的那些项上。',
        type: 'boolean',
      },
      parentId: { description: '父项标识，缺省即根层。', type: 'string' },
      scope: { description: 'session（缺省）或 workspace（跨会话）。', type: 'string' },
      title: { description: '一句话说清这一项要做什么。', type: 'string' },
    },
    required: ['id', 'title'],
    type: 'object',
  };
}

const UPDATE_SCHEMA: ToolInputSchema = {
  properties: {
    blockReason: {
      description:
        '受阻原因，置为 blocked 时必填。形如 awaiting-user:<请求标识> / ' +
        'awaiting-dependency:<工作项标识> / awaiting-approval:<审批标识> / awaiting-quota:<资源名>。',
      type: 'string',
    },
    detail: { description: '补充说明。', type: 'string' },
    hold: {
      description:
        '压住（true）或放下（false）这一项：压住的项建出来但暂不交给执行者。' +
        '不给这一格表示这次不动它。',
      type: 'boolean',
    },
    id: { description: '要改的工作项标识。', type: 'string' },
    parallelChildren: {
      description:
        '本项**的子项**可以同时进行。标在父项上，不是标在要并行的那些项上。' +
        '根层没有父项，因此根层的项恒为串行——要让几项并行，先建一个父项、' +
        '把它们用 parentId 挪进去，再在父项上标这一格。' +
        '关掉它的时候，那一层不能还有两项以上在进行中。',
      type: 'boolean',
    },
    parentId: {
      description:
        '把这一项挪到哪个父项下面。给空字符串表示挪回根层；不给这一格表示这次不动层级。' +
        '挪动要过的闸门与建项时同一批：不能成环、父项要存在、作用域不能比父项宽、' +
        '不能挪进一个已经终结的父项。',
      type: 'string',
    },
    reopen: { description: '把一个已终结的项重新打开（回到待办）。', type: 'boolean' },
    scope: { description: '改作用域：session 或 workspace。标识与历史不变。', type: 'string' },
    status: {
      description:
        `新状态：${WORK_STATUSES.join(' / ')}。` +
        '终态（done / failed / cancelled）不能直接改成别的状态，要先用 reopen 重开；' +
        '置为 blocked 必须同时带 blockReason。',
      type: 'string',
    },
    title: { description: '改标题。', type: 'string' },
  },
  required: ['id'],
  type: 'object',
};

/**
 * 每一条可豁免约束在模型那一侧是什么意思。**这张表的键是唯一那份常量**。
 *
 * 写成 `Record<WaivableConstraint, string>` 而不是一段散文：`WAIVABLE_CONSTRAINTS`
 * 加一档的那天，这里少一个键**当场编译不过**。散文那份不会有任何东西报错，模型于是
 * 在取值表里看见一个没有任何说明的名字——它多半根本不会去用，而那一档正是为它加的。
 */
const WAIVABLE_MEANINGS: Readonly<Record<WaivableConstraint, string>> = {
  required: '「这一步必须做」，豁免它，它的后继就不再被它挡着',
  'open-children': '「这些子项必须先了结」，豁免它，本项可以带着未了结的子项收尾',
  'awaiting-dependency':
    '「要等的那几项必须全部完成」，一条永久失败的前置会把整条链钉死，' +
    '豁免它，等着它的那些项就不再被它挡着',
};

/** 逐条含义，`名 = 意思` 一行一条。**取值表与这段说明同出一处**，不许各写一份。 */
function describeWaivable(): string {
  return WAIVABLE_CONSTRAINTS.map((one) => `${one} = ${WAIVABLE_MEANINGS[one]}；`).join('');
}

const WAIVE_SCHEMA: ToolInputSchema = {
  properties: {
    constraint: {
      description:
        `要豁免哪一条硬约束，取值只有这几条：${WAIVABLE_CONSTRAINTS.join(' / ')}。${describeWaivable()}` +
        '结构性约束（同层单一进行中、成环、越界、终态跳变）没有豁免形态，只能去满足它。',
      type: 'string',
    },
    id: { description: '要豁免哪一项。', type: 'string' },
    reason: {
      description:
        '为什么这一项上这条约束可以不作数。必填——没有理由的豁免在日志里与一次手滑无法分辨。',
      type: 'string',
    },
  },
  required: ['constraint', 'id', 'reason'],
  type: 'object',
};

const QUERY_SCHEMA: ToolInputSchema = {
  properties: {
    scope: { description: '只看某个作用域：session 或 workspace。缺省两者都看。', type: 'string' },
    status: { description: `只看某个状态：${WORK_STATUSES.join(' / ')}。`, type: 'string' },
    text: { description: '标题里包含这段文字。', type: 'string' },
  },
  type: 'object',
};

/** 解析结果：成功即执行者信封，失败即一段**模型据此就能改对**的正文。 */
type AssigneeOutcome =
  | { readonly ok: true; readonly assignee: WorkAssignee }
  | { readonly ok: false; readonly message: string };

/**
 * 这次入参里，这一支要的字段有哪几个是空的。
 *
 * 按**实际缺了哪几个**算而不是把 `fields` 整个念一遍：模型已经给了其中一个的时候，
 * 再要它"带上 A 与 B"会让它以为自己给的那个也不作数。
 */
function missingFieldsOf(input: unknown, fields: readonly string[]): readonly string[] {
  return fields.filter((field) => {
    const value = stringField(input, field);
    return value === undefined || value === '';
  });
}

/**
 * 一支执行者填不全时的拒绝正文。**三段缺一不可**，每一段各堵一个实测过的失败：
 *
 *  1. **点名缺的是哪个字段**——从前是一句"各自还要带自己那个字段（见入参说明）"，
 *     要模型自己回去把 schema 再读一遍并推断是哪一格；实测它推了 6 次都没推对。
 *  2. **一份可照抄的完整入参**——描述性的"必须同时带 X"仍然要它自己拼形状。
 *  3. **明写退回 `self` 不是出路**——这是事故里真正付了钱的那一步：被拒 6 次之后
 *     模型改成 `assignee=self`，于是那几件事全部揽回自己手里，派发机制被完整绕过，
 *     而它照做的每一步都合法、没有任何一处报错。堵这条路只能靠这段正文本身。
 *
 * 第 3 段对 `job` 与贡献支是**同一段文字**：分开写必然只修好其中一条。
 */
function fillHint(branch: AssigneeBranch, missing: readonly string[]): string {
  const asked = missing.length === 0 ? branch.fields : missing;
  return (
    `assignee=${branch.name}（${branch.description}）还必须同时带 ${asked.join(' 与 ')}：` +
    `assignee 与 ${asked.join(' / ')} 是**平级**入参，只写 assignee 建不出来。` +
    `照这个形状再发一次：${exampleOf(branch)}。` +
    '别改成 assignee=self 绕过去——self 的意思是这一项由你自己做，' +
    '那是把活揽回了自己手里，与你原本要交出去的意图不是一回事，' +
    '树上也就再看不出这一项本该归谁。'
  );
}

/**
 * 解析执行者。
 *
 * **缺省那一支可以被贡献方接管**：`self` 在团队语境里不可归因，而"这是谁的节点"是
 * 整条编排权规则的唯一判据。不给贡献方这条路，成员的**每一次**建项都会被判越权——
 * 而它明明只是没写 assignee 而已。接管发生在 `raw === undefined || 'self'` 这一档，
 * 显式写 `self` 与不写因此仍是同一件事（此前也是）。
 *
 * **失败时交出的是正文不是 `null`**：只有这里知道模型选的是哪一支、缺的是哪个字段，
 * 调用方拿着一个 `null` 只能回一句总述——而那句总述正是那次事故里模型读了 6 遍的东西。
 */
function parseAssignee(
  input: unknown,
  assignees: readonly WorkAssigneeContribution[],
): AssigneeOutcome {
  const raw = stringField(input, 'assignee');
  if (raw === undefined || raw === 'self') {
    for (const one of assignees) {
      const claimed = one.fallback?.();
      if (claimed !== undefined) {
        return { ok: true, assignee: claimed };
      }
    }
    return { ok: true, assignee: { kind: 'self' } };
  }
  if (raw === 'user') {
    return { ok: true, assignee: { kind: 'user' } };
  }
  const branch = branchesOf(assignees).find((one) => one.name === raw);
  if (branch === undefined) {
    return {
      ok: false,
      message: `assignee 只能是 ${branchesOf(assignees).map(describeBranch).join(' / ')}。`,
    };
  }
  const parsed =
    raw === 'job' ? jobAssigneeOf(input) : assignees.find((one) => one.name === raw)?.parse(input);
  return parsed === undefined || parsed === null
    ? { ok: false, message: fillHint(branch, missingFieldsOf(input, branch.fields)) }
    : { ok: true, assignee: parsed };
}

function jobAssigneeOf(input: unknown): WorkAssignee | null {
  const command = stringField(input, 'command');
  return command === undefined || command === '' ? null : { kind: 'job', command };
}

/**
 * 把一次拒绝翻译成工具结果。
 *
 * 码统一落 `invalid-input`：工作项的每一种拒绝都是**调用方自己能改对的**
 * （换一项推进、先建父项、换个标识），与循环的三类分流口径一致。
 * 结构化的那个码与细节写进正文——模型看得见的只有正文，而它正是要据此改道的人。
 */
function rejection(result: Extract<WorkApplyResult, { ok: false }>): ToolResult {
  const blockedBy = result.details?.blockedBy;
  const hint = blockedBy === undefined ? '' : `（占着这一层的是 #${blockedBy}）`;
  return toolFailure('invalid-input', `${result.code}：${result.message}${hint}`);
}

/**
 * 逐次操作的闸。
 *
 * **判定不在这里**——这里只是把注入的那份裁决翻成一次工具拒绝，并且**不给闸就一次
 * `load()` 都不做**：多读一次树在单人会话里是纯浪费，而它此前正是靠 `team === undefined`
 * 这一条挡住的。
 */
async function gate(
  options: WorkToolsOptions,
  operation: WorkOperation,
): Promise<ToolResult | undefined> {
  const decide = options.gate;
  if (decide === undefined) {
    return undefined;
  }
  const verdict = decide(operation, await options.store.load());
  return verdict === undefined
    ? undefined
    : toolFailure('invalid-input', `${verdict.code}：${verdict.message}`);
}

function describe(item: WorkItem): string {
  const parent = item.parentId === undefined ? '' : ` 父项=#${item.parentId}`;
  const blocked = item.blockReason === undefined ? '' : ` 受阻=${item.blockReason.kind}`;
  // 前置**逐个报标识**：一句"有依赖"不告诉模型它在等哪一项，而工作区级的项不自动注入，
  // 这条查询正文是它唯一能看见那份声明的地方。
  const deps =
    item.dependsOn === undefined || item.dependsOn.length === 0
      ? ''
      : ` 依赖=${item.dependsOn.map((one) => `#${one}`).join(',')}`;
  return `#${item.id} [${item.status}/${item.scope}] ${item.title}${parent}${deps}${blocked}`;
}

function createTool(options: WorkToolsOptions): Tool {
  const assignees = options.assignees ?? [];
  return {
    description: '新建一个工作项。标识由你指定，后续推进这一项要用同一个。',
    inputSchema: createSchemaOf(assignees),
    name: 'work_create',
    async execute(input: unknown): Promise<ToolResult> {
      const id = stringField(input, 'id');
      const title = stringField(input, 'title');
      if (id === undefined || id === '' || title === undefined || title === '') {
        return toolFailure('invalid-input', 'id 与 title 都必须是非空字符串。');
      }
      const scope = enumField<WorkScope>(input, 'scope', WORK_SCOPES);
      if (scope === null) {
        return toolFailure('invalid-input', `scope 只能是 ${WORK_SCOPES.join(' 或 ')}。`);
      }
      const outcome = parseAssignee(input, assignees);
      if (!outcome.ok) {
        return toolFailure('invalid-input', outcome.message);
      }
      const assignee = outcome.assignee;
      const parentId = stringField(input, 'parentId');
      const detail = stringField(input, 'detail');
      /*
       * **只认 `true`**：`parallelChildren` 在契约上是"这一层放开了没有"，而
       * `false` 与不写在判定里是同一件事（`work/gates.ts` 认的是 `=== true`）。
       * 把 `false` 也落盘只会让树上多一个看着像决定、实际什么都不改的字段。
       *
       * **这一条只管建项。** 更新那条路（`tool-input.ts` 的 `updatePatchOf`）**会**落
       * `false`，而且必须落：那里的 `false` 要覆盖掉一个既有的 `true`，不落等于"这次
       * 不改"。新项没有"既有的值"可覆盖，两条路因此语义不同、写法也不同。
       */
      const parallelChildren = fieldOf(input, 'parallelChildren') === true;
      // **同上一条判据，同一个理由**：新项没有"既有的值"可覆盖，落一个 `false` 上去
      // 只会让树上多一个看着像决定、实际什么都不改的字段。更新那条路则**会**落 `false`。
      const hold = fieldOf(input, 'hold') === true;
      const dependsOn = dependsOnOf(input);
      if (dependsOn === null) {
        return toolFailure(
          'invalid-input',
          'dependsOn 是一张标识表：把要等的那几项的标识逐个列进去，例 ["t1","t2"]。' +
            '非字符串与空串一个都不收——一个被悄悄丢掉的前置会让这一项立刻开工，' +
            '而它要的东西还没有人做出来。',
        );
      }
      const item: WorkItem = {
        id,
        title,
        status: 'pending',
        scope: scope ?? 'session',
        assignee,
        origin: { kind: 'model' },
        ...(parentId === undefined ? {} : { parentId }),
        ...(detail === undefined ? {} : { detail }),
        ...(dependsOn === undefined ? {} : { dependsOn }),
        ...(parallelChildren ? { parallelChildren } : {}),
        ...(hold ? { hold } : {}),
      };

      const operation: WorkOperation = { kind: 'create', item };
      const denied = await gate(options, operation);
      if (denied !== undefined) {
        return denied;
      }
      const result = await options.store.apply([operation]);
      /*
       * **回话报的是树上真的那一份，不是入参那一份。** 两者会不一样：声明了前置、而前置
       * 还没满足的待办**落成受阻**（`tree.ts` 的 `withDependencyBlock`）。照入参回话的话，
       * 模型读到「pending」而树上是「blocked」——它下一步会去推一个推不动的项，
       * 而没有任何一处说得出为什么。
       */
      return result.ok
        ? {
            ok: true,
            output: `已建：${describe(result.items.find((one) => one.id === id) ?? item)}`,
          }
        : // 父项不存在、标识重复、同层已有进行中——一律走返回值通道。
          rejection(result);
    },
  };
}

/**
 * `reopen` 那一格：`false` / 没给 = 不重开，`true` = 重开，**`null` = 这次填坏了**。
 *
 * 与 `@topos/plugin-artifact` 的 `appendFlagOf` 同一条判据、同一个理由：这一格的两种
 * 取值代价不对称。把"要重开"误读成"不重开"，那次调用会**静默走完普通更新那条路**
 * ——而终态项出去的唯一通路就是重开，于是模型收到的是一句与它的意图无关的拒绝
 * （或者更糟：作用域那条路照做了、重开没做，回话只字不提）。
 *
 * `null` 与不给同义（端点把没填的字段填成 `null`，见 `tool-input.ts` 那段）；
 * 真正拦的是 `'true'` / `1` / `'yes'` 这种**看着像真的填坏值**。
 */
function reopenFlagOf(input: unknown): boolean | null {
  const raw = fieldOf(input, 'reopen');
  if (raw === undefined || raw === null) {
    return false;
  }
  return typeof raw === 'boolean' ? raw : null;
}

/**
 * 一条独立路径（改作用域 / 重开）之外的**其余格子**。
 *
 * 派生自入参表本身，不手抄一份：`UPDATE_SCHEMA` 加一格而这里漏掉的话，那一格会在
 * 那两条路上被静默丢掉——而那正是这张表要防的事。
 *
 * ## 排除集必须**按路径各算一份**，不能共用一张
 *
 * 共用一张的话，那张表只能把 `scope` 与 `reopen` **都**排掉（两条路各要豁免自己
 * 那一格），于是 `reopen` 那条路看不见 `scope`：一次 `{ reopen: true, scope:
 * 'workspace' }` 只重开、作用域一个字没改，回话还说「已重新打开」——**同一个病最后
 * 一个活着的入口**，而它恰是"重开一项并顺手提成跨会话"这种最自然的写法。
 *
 * 反方向（`{ scope, reopen }`）撞不上：`reopen` 排在前面，先被它那条拦下。
 *
 * ## `scope` 那条路为什么连 `reopen` 一起豁免
 *
 * 走到那条路时 `reopen` 只可能是 `false` 或没给——**一个什么都不改变的值**。为它报一句
 * "你还给了 reopen"是纯粹的误报：调用方读完不知道该删掉什么才对。
 *
 * **这句话成立的前提是上面那道非布尔当场拒**（`reopenFlagOf`）。少了它，`reopen: 'true'`
 * 这种弱端点最常见的填法会穿过 `=== true` 那道门、落到这条路上、再被这里豁免掉——
 * 作用域改了、项没重开、回话只字不提。这段说明此前正是这么说过头的：写着"只可能是假值"，
 * 而一个真值字符串明明穿得过去。
 *
 * @param own 这条路上**不算"其余"**的那几格。
 */
function otherUpdateFields(own: readonly string[]): readonly string[] {
  const mine = new Set([...own, 'id']);
  return Object.keys(UPDATE_SCHEMA.properties).filter((key) => !mine.has(key));
}

/**
 * 一次调用里，除了本路径自己那几格之外还给了哪些。**给了就得说出来，不许静默丢掉。**
 *
 * **`null` 不算"给了"**，与 `reopenFlagOf` 同一条判据、同一个理由：端点会把没填的字段
 * 补成 `null`（`tool-input.ts` 那段列了三种端点行为），而模型删不掉它。
 *
 * 不这么判的话，这道闸会把**重开这件事整个堵死**：模型调 `{ id, reopen: true }`，
 * 一个补 `null` 的端点实际发出去的是那一格加上其余七格 `null`，于是这里报
 * 「重开要单独提交：这次同时给了 title / status / detail / scope / parentId / …」
 * ——模型删不掉那七格，**终态项从此没有任何出路**，而重开是它唯一的出路。
 */
function alsoGivenIn(input: unknown, own: readonly string[]): readonly string[] {
  return otherUpdateFields(own).filter((key) => {
    const value = fieldOf(input, key);
    return value !== undefined && value !== null;
  });
}

function updateTool(options: WorkToolsOptions): Tool {
  return {
    description: '更新一个工作项：改状态、改标题、置为受阻或解除、改作用域、重新打开。',
    inputSchema: UPDATE_SCHEMA,
    name: 'work_update',
    async execute(input: unknown): Promise<ToolResult> {
      const id = stringField(input, 'id');
      if (id === undefined || id === '') {
        return toolFailure('invalid-input', 'id 必须是非空字符串。');
      }
      const reopen = reopenFlagOf(input);
      if (reopen === null) {
        return toolFailure(
          'invalid-input',
          'reopen 只能是 true 或 false（不带引号的布尔值）。收到的不是布尔，本次什么都没改——' +
            '要把一个已终结的项放回待办就给 true，不想重开就干脆不给这一格。',
        );
      }
      if (reopen) {
        /*
         * **与 `scope` 那条路同一个病，同一个治法。**
         *
         * 这个分支也提前 `return`，于是 `{ reopen: true, status: 'in_progress' }`
         * ——「重开并接着干」，模型最自然的写法——只重开、`status` 一个字不理，
         * 回话还说「已重新打开」。`{ reopen, parentId }` 同理。
         *
         * 重开与其余改动分两次提交是有理由的（终态出去的唯一通路是 `reopen`，
         * 而重开之后那一项回到待办，随后的状态跳变要按新起点重新过闸），
         * 但**那个理由必须说出口**，不能靠静默丢掉一半入参来实现。
         */
        const alsoGiven = alsoGivenIn(input, ['reopen']);
        if (alsoGiven.length > 0) {
          return toolFailure(
            'invalid-input',
            `重开要单独提交：这次同时给了 ${alsoGiven.join(' / ')}，而它们不会随这次调用生效。` +
              '请先只带 reopen 调一次把它放回待办，再把其余改动作为第二次调用提交。',
          );
        }
        const denied = await gate(options, { kind: 'reopen', id });
        if (denied !== undefined) {
          return denied;
        }
        const reopened = await options.store.apply([{ kind: 'reopen', id }]);
        return reopened.ok ? { ok: true, output: `已重新打开 #${id}` } : rejection(reopened);
      }
      const scope = enumField<WorkScope>(input, 'scope', WORK_SCOPES);
      if (scope === null) {
        return toolFailure('invalid-input', `scope 只能是 ${WORK_SCOPES.join(' 或 ')}。`);
      }
      if (scope !== undefined) {
        /*
         * **改作用域是一条独立的路，撞上别的格子要说出来。**
         *
         * 这个分支提前 `return`，于是 `{ scope, parentId }` 此前只做了 rescope、层级一个字
         * 没动，而回话是「作用域已改为 …」——**没有任何一处说"你给的 parentId 我没理"**。
         * 入参表把这几格并排列着，模型没有理由知道它们互斥；静默丢掉一半是这条路上最难
         * 发现的失败形态。
         */
        const alsoGiven = alsoGivenIn(input, ['scope', 'reopen']);
        if (alsoGiven.length > 0) {
          return toolFailure(
            'invalid-input',
            `改作用域要单独提交：这次同时给了 ${alsoGiven.join(' / ')}，而它们不会随这次调用生效。` +
              '请先只带 scope 调一次，再把其余改动作为第二次调用提交。',
          );
        }
        const denied = await gate(options, { kind: 'rescope', id, scope });
        if (denied !== undefined) {
          return denied;
        }
        const rescoped = await options.store.apply([{ kind: 'rescope', id, scope }]);
        return rescoped.ok
          ? { ok: true, output: `#${id} 的作用域已改为 ${scope}（标识与历史不变）` }
          : rejection(rescoped);
      }

      const drafted = updatePatchOf(id, input);
      if (drafted.kind === 'rejected') {
        return drafted.result;
      }
      const patch = drafted.patch;
      const denied = await gate(options, patch);
      if (denied !== undefined) {
        return denied;
      }
      const result = await options.store.apply([patch]);
      if (!result.ok) {
        return rejection(result);
      }
      /*
       * **什么都没变的时候要说"什么都没变"。**
       *
       * `changed` 一直带着这个事实，此前工具面把它丢了，一律回「已更新」。最容易撞上的
       * 形态是端点把 `parentId: null` 原样传下来（`tool-input.ts` 那段列了三种端点行为）：
       * `stringField` 读不出字符串 → 当成"这次不动层级" → 树上零变化 → 模型据此以为挪成了。
       *
       * **那句关于 `parentId` 的出路只在真的给了这一格时说**。无条件拼上去的话，一次
       * 把标题改成同样内容的空操作也会读到"要挪回根层请把 parentId 给一个空字符串"
       * ——一句与这次调用毫无关系的指路，而模型据它去做一件它本来没打算做的事。
       *
       * **`null` 不算"给了"**，与本文件的 `alsoGivenIn` / `reopenFlagOf` 同一条判据。
       * 判成"给了"的话，在一个把每格都补成 `null` 的端点上，**每一次空操作更新**都会拼上
       * 这句指路——正是上一段说要避免的那种。
       *
       * （这里曾写着"恰恰是被端点填坏（`null`）的那一次要读到它"。那句站不住：`null`
       * 表达的是"这一格我没填"，而"挪回根层"在契约上是**空串**——`parentId: null`
       * 从来不是一次真实的挪动意图。）
       */
      if (result.changed.length > 0) {
        return { ok: true, output: `已更新 #${id}` };
      }
      const askedParent = fieldOf(input, 'parentId');
      const rootHint =
        askedParent === undefined || askedParent === null
          ? ''
          : '要挪回根层请把 parentId 给一个空字符串。';
      return {
        ok: true,
        output: `#${id} 没有变化：这次给的值与它当前的状态一致，或者要改的那几格都没给。${rootHint}`,
      };
    },
  };
}

/**
 * 豁免一条硬约束。
 *
 * **本工具一条约束都不判**：`constraint` 与 `reason` 原样递给 `WorkStore.apply`，
 * 封闭枚举与理由必填由 `work/tree.ts` 那一处判。在这里先筛一遍看着更"友好"，
 * 代价是同一条规则有了两份实现——它们迟早漂移，而漂移的那一刻，模型会发现
 * "同一个操作换个入口就成了"。于是未知的约束名照样发下去，让存储回一个 `not-waivable`：
 * 那个码说的是"这条路根本不存在"，比工具自己回一句"参数写错了"准确得多。
 *
 * 唯一在这里判的是 `id` 非空，那与另外两个工具逐字相同：它问的是"这次调用指谁"，
 * 不是"这条约束能不能豁免"。
 */
function waiveTool(options: WorkToolsOptions): Tool {
  return {
    description:
      // 取值表在这里也**从常量来**：此前这句话手抄了一遍那两档，于是常量加一档时
      // 工具说明与入参说明会各说各的，而两处都不会报错。
      `豁免一条硬约束，可豁免的只有 ${WAIVABLE_CONSTRAINTS.join(' / ')}（逐条的含义见入参说明）。` +
      '豁免**不改写**原来的标记，它另行留痕——事后查得出这里有一条硬约束被推翻过。',
    inputSchema: WAIVE_SCHEMA,
    name: 'work_waive',
    async execute(input: unknown): Promise<ToolResult> {
      const id = stringField(input, 'id');
      if (id === undefined || id === '') {
        return toolFailure('invalid-input', 'id 必须是非空字符串。');
      }
      const constraint = stringField(input, 'constraint') ?? '';
      const operation: WorkOperation = {
        kind: 'waive',
        id,
        constraint: constraint as WaivableConstraint,
        reason: stringField(input, 'reason') ?? '',
      };
      const denied = await gate(options, operation);
      if (denied !== undefined) {
        return denied;
      }
      const result = await options.store.apply([operation]);
      return result.ok
        ? {
            ok: true,
            output: `已豁免 #${id} 的 ${constraint} 约束（原标记一个字未改，豁免另行留痕）`,
          }
        : // 理由为空、约束不可豁免、这一项不存在——一律走返回值通道。
          rejection(result);
    },
  };
}

function queryTool(options: WorkToolsOptions): Tool {
  return {
    description:
      '查工作项。**工作区作用域的项不会自动出现在每步的概览里**，要看它们只能用这个工具。',
    inputSchema: QUERY_SCHEMA,
    name: 'work_query',
    async execute(input: unknown): Promise<ToolResult> {
      const scope = enumField<WorkScope>(input, 'scope', WORK_SCOPES);
      if (scope === null) {
        return toolFailure('invalid-input', `scope 只能是 ${WORK_SCOPES.join(' 或 ')}。`);
      }
      const status = enumField<WorkStatus>(input, 'status', WORK_STATUSES);
      if (status === null) {
        return toolFailure('invalid-input', `status 只能是 ${WORK_STATUSES.join(' / ')}。`);
      }
      const text = stringField(input, 'text');

      const items = (await options.store.load()).filter(
        (item) =>
          (scope === undefined || item.scope === scope) &&
          (status === undefined || item.status === status) &&
          (text === undefined || item.title.includes(text)),
      );
      // 全文返回，**不自己截断**：超阈时由 `tools.post-execute` 上的溢出策略处理，
      // 那样"完整清单可经定位符回读"这条对模型才成立。
      return {
        ok: true,
        output:
          items.length === 0
            ? '没有匹配的工作项。'
            : items.map((item) => describe(item)).join('\n'),
      };
    },
  };
}

export function createWorkTools(options: WorkToolsOptions): readonly Tool[] {
  // 顺序即 `WORK_TOOL_NAMES` 的顺序。豁免**追加在三件套之后**：装配点与用例都按位置
  // 取过这几个工具，插在中间会让它们静默拿错一个。
  return [createTool(options), updateTool(options), queryTool(options), waiveTool(options)];
}
