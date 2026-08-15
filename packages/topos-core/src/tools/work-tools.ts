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
  BlockReason,
  WaivableConstraint,
  WorkApplyResult,
  WorkOperation,
  WorkAssignee,
  WorkItem,
  WorkScope,
  WorkStatus,
  WorkStore,
} from '../work/types.js';
import { WAIVABLE_CONSTRAINTS, WORK_SCOPES, WORK_STATUSES } from '../work/types.js';
import { authorize, type TeamActor, type TeamConfig } from '../team/index.js';

import {
  fieldOf,
  stringField,
  toolFailure,
  type Tool,
  type ToolInputSchema,
  type ToolResult,
} from './types.js';

/**
 * 四件套的名字。与产物三件套同规矩：它们要一份会话级的工作项存储，装配点在组合根。
 *
 * `work_waive` **必须在这张名单里**：豁免是「必经项永久失败之后怎么继续」的唯一出路，
 * 没有工具面这条出路只在纸面上存在，而模型撞上死锁时唯一能做的就是原地重试到耗光步数。
 */
export const WORK_TOOL_NAMES = ['work_create', 'work_update', 'work_query', 'work_waive'] as const;
export type WorkToolName = (typeof WORK_TOOL_NAMES)[number];

/**
 * 团队身份。**给了就逐次校验编排权**（`team/authority.ts` 是唯一的判定处），
 * 不给即没有团队约束——单人跑的会话不该为团队规则付任何代价。
 *
 * `actor` 由装配点注入：模型的工具入参里没有身份字段，因此它伪造不出来。
 */
export interface WorkTeamContext {
  readonly actor: TeamActor;
  readonly config: TeamConfig;
}

export interface WorkToolsOptions {
  readonly store: WorkStore;
  readonly team?: WorkTeamContext | undefined;
}

const CREATE_SCHEMA: ToolInputSchema = {
  properties: {
    assignee: {
      description:
        '执行者：self（自己做，缺省）/ job（后台命令）/ user（等用户）/ member（团队成员）。',
      type: 'string',
    },
    command: { description: 'assignee 为 job 时的命令行。', type: 'string' },
    member: { description: 'assignee 为 member 时的成员名。', type: 'string' },
    detail: { description: '补充说明，不进每步注入的概览。', type: 'string' },
    id: { description: '工作项标识，由你指定，后续推进这一项时要用同一个。', type: 'string' },
    parentId: { description: '父项标识，缺省即根层。', type: 'string' },
    scope: { description: 'session（缺省）或 workspace（跨会话）。', type: 'string' },
    title: { description: '一句话说清这一项要做什么。', type: 'string' },
  },
  required: ['id', 'title'],
  type: 'object',
};

const UPDATE_SCHEMA: ToolInputSchema = {
  properties: {
    blockReason: {
      description:
        '受阻原因，置为 blocked 时必填。形如 awaiting-user:<请求标识> / ' +
        'awaiting-dependency:<工作项标识> / awaiting-approval:<审批标识> / awaiting-quota:<资源名>。',
      type: 'string',
    },
    detail: { description: '补充说明。', type: 'string' },
    id: { description: '要改的工作项标识。', type: 'string' },
    reopen: { description: '把一个已终结的项重新打开（回到待办）。', type: 'boolean' },
    scope: { description: '改作用域：session 或 workspace。标识与历史不变。', type: 'string' },
    status: {
      description: `新状态：${WORK_STATUSES.join(' / ')}。`,
      type: 'string',
    },
    title: { description: '改标题。', type: 'string' },
  },
  required: ['id'],
  type: 'object',
};

const WAIVE_SCHEMA: ToolInputSchema = {
  properties: {
    constraint: {
      description:
        `要豁免哪一条硬约束，只有两条：${WAIVABLE_CONSTRAINTS.join(' / ')}。` +
        'required = 「这一步必须做」，豁免它，它的后继就不再被它挡着；' +
        'open-children = 「这些子项必须先了结」，豁免它，本项可以带着未了结的子项收尾。' +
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

function enumField<T extends string>(
  input: unknown,
  key: string,
  allowed: readonly T[],
): T | undefined | null {
  const raw = stringField(input, key);
  if (raw === undefined) {
    return undefined;
  }
  return (allowed as readonly string[]).includes(raw) ? (raw as T) : null;
}

/**
 * 受阻原因的入参形态是 `kind:标识`。
 *
 * 扁成一个字符串而不是嵌套对象：工具入参的模式只声明到字段这一层，嵌套对象在多数端点上
 * 会被模型填成各种形状。**但落进存储的仍然是结构化数据**——扁平的只是这一次传参，
 * 自动恢复要用的那个标识一个字都没丢。
 */
function parseBlockReason(raw: string): BlockReason | undefined {
  const separator = raw.indexOf(':');
  const kind = separator === -1 ? raw : raw.slice(0, separator);
  const ref = separator === -1 ? '' : raw.slice(separator + 1).trim();
  if (ref === '') {
    return undefined;
  }
  switch (kind) {
    case 'awaiting-user':
      return { kind, requestId: ref };
    case 'awaiting-dependency':
      return { kind, workId: ref };
    case 'awaiting-approval':
      return { kind, approvalId: ref };
    case 'awaiting-quota':
      return { kind, resource: ref };
    default:
      return undefined;
  }
}

/**
 * 解析执行者。
 *
 * **团队身份下，缺省不是 `self` 而是"本人"**：`self` 在团队语境里不可归因，而
 * "这是谁的节点"是整条编排权规则的唯一判据（`team/authority.ts`）。不在这里补，
 * 成员的**每一次**建项都会被判越权——而它明明只是没写 assignee 而已。
 */
function parseAssignee(input: unknown, team: WorkTeamContext | undefined): WorkAssignee | null {
  const raw = stringField(input, 'assignee');
  const self = team?.actor.member;
  if (raw === undefined || raw === 'self') {
    return self === undefined ? { kind: 'self' } : { kind: 'member', member: self };
  }
  if (raw === 'user') {
    return { kind: 'user' };
  }
  if (raw === 'member') {
    const member = stringField(input, 'member') ?? self;
    return member === undefined || member === '' ? null : { kind: 'member', member };
  }
  if (raw !== 'job') {
    return null;
  }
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
 * 编排权闸门。
 *
 * **判定不在这里**——这里只是把 `team/authority.ts` 的裁决翻成一次工具拒绝。
 * 判两遍必然漂移出两套结论，而漂移的那一刻，成员会发现"同一个操作换个入口就成了"。
 */
async function gate(
  options: WorkToolsOptions,
  operation: WorkOperation,
): Promise<ToolResult | undefined> {
  const team = options.team;
  if (team === undefined) {
    return undefined;
  }
  const verdict = authorize(team.actor, operation, {
    team: team.config,
    items: await options.store.load(),
  });
  return verdict.ok
    ? undefined
    : toolFailure('invalid-input', `${verdict.code}：${verdict.message}`);
}

function describe(item: WorkItem): string {
  const parent = item.parentId === undefined ? '' : ` 父项=#${item.parentId}`;
  const blocked = item.blockReason === undefined ? '' : ` 受阻=${item.blockReason.kind}`;
  return `#${item.id} [${item.status}/${item.scope}] ${item.title}${parent}${blocked}`;
}

function createTool(options: WorkToolsOptions): Tool {
  return {
    description: '新建一个工作项。标识由你指定，后续推进这一项要用同一个。',
    inputSchema: CREATE_SCHEMA,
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
      const assignee = parseAssignee(input, options.team);
      if (assignee === null) {
        return toolFailure(
          'invalid-input',
          'assignee 只能是 self / job / user / member；job 必须带 command，member 必须带 member。',
        );
      }
      const parentId = stringField(input, 'parentId');
      const detail = stringField(input, 'detail');
      const item: WorkItem = {
        id,
        title,
        status: 'pending',
        scope: scope ?? 'session',
        assignee,
        origin: { kind: 'model' },
        ...(parentId === undefined ? {} : { parentId }),
        ...(detail === undefined ? {} : { detail }),
      };

      const operation: WorkOperation = { kind: 'create', item };
      const denied = await gate(options, operation);
      if (denied !== undefined) {
        return denied;
      }
      const result = await options.store.apply([operation]);
      return result.ok
        ? { ok: true, output: `已建：${describe(item)}` }
        : // 父项不存在、标识重复、同层已有进行中——一律走返回值通道。
          rejection(result);
    },
  };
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
      if (fieldOf(input, 'reopen') === true) {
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
        const denied = await gate(options, { kind: 'rescope', id, scope });
        if (denied !== undefined) {
          return denied;
        }
        const rescoped = await options.store.apply([{ kind: 'rescope', id, scope }]);
        return rescoped.ok
          ? { ok: true, output: `#${id} 的作用域已改为 ${scope}（标识与历史不变）` }
          : rejection(rescoped);
      }

      const status = enumField<WorkStatus>(input, 'status', WORK_STATUSES);
      if (status === null) {
        return toolFailure('invalid-input', `status 只能是 ${WORK_STATUSES.join(' / ')}。`);
      }
      const rawReason = stringField(input, 'blockReason');
      const blockReason = rawReason === undefined ? undefined : parseBlockReason(rawReason);
      if (rawReason !== undefined && blockReason === undefined) {
        return toolFailure(
          'invalid-input',
          'blockReason 形如 awaiting-user:<标识>，冒号后面那个标识不能为空——' +
            '自动恢复要靠它把"条件满足了"和"该恢复哪一项"对上号。',
        );
      }
      const title = stringField(input, 'title');
      const detail = stringField(input, 'detail');

      const patch: WorkOperation = {
        kind: 'update',
        id,
        ...(status === undefined ? {} : { status }),
        ...(title === undefined ? {} : { title }),
        ...(detail === undefined ? {} : { detail }),
        ...(blockReason === undefined ? {} : { blockReason }),
      };
      const denied = await gate(options, patch);
      if (denied !== undefined) {
        return denied;
      }
      const result = await options.store.apply([patch]);
      return result.ok ? { ok: true, output: `已更新 #${id}` } : rejection(result);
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
      '豁免一条硬约束：必经的前一步永久失败之后放行它的后继（required），' +
      '或在子项无法逐个了结时收尾本项（open-children）。' +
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
