/**
 * 流程的模型工具面：`workflow_list` / `workflow_load` / `workflow_start`。
 *
 * **三个工具答的是三个问题**：有哪些（发现）、这一份说了什么（判断）、照它建一棵树
 * （执行）。第一个是后补的——在它之前，发现的唯一路是「随便给一个名字调
 * `workflow_load`，看它把清单列在错误里」，一条要先猜对名字、且以一次失败为代价的
 * 绕路。理由写在 `listTool` 上。
 *
 * **为什么后两个是两个工具而不是一个。** spec 的两条 scenario 分得很清楚：
 * 「模型判断某流程适用并请求加载 → 返回该流程正文」与「据其实例化工作项子树」。
 * 正文里除了步骤标题还有散文（怎么判断、注意什么），那部分对模型有用而对树没用；
 * 而实例化必须是**确定性的词法产物**，不能由模型转述一遍——转述一次，
 * `[必经]` 就变成了"模型觉得这步重要"。
 *
 * 于是：`workflow_load` 给模型看正文，`workflow_start` 由运行时把同一份正文
 * 解析并落成带约束的子树。两者读的是同一个文件，模型没有插手的余地。
 */
import type { Tool, ToolInputSchema, ToolResult } from '@topos/core';
import type { WorkId, WorkOperation, WorkOperationGate, WorkStore } from '@topos/plugin-work';
/*
 * **两个读入参 / 造失败的小工具从扩展入口来，不在本包再抄一份。**
 * 它们是"写一个工具"的公共词汇（把模型给的 `unknown` 读成字符串、造一条带码的失败），
 * 抄一份的代价不是重复几行，是 `ToolErrorCode` 的含义从此有两个来源。
 */
import { stringField, toolFailure } from '@topos/core/extension';

import { instantiateWorkflow, type InstantiateWorkflowInput } from './instantiate.js';
import { parseWorkflowTemplate } from './parse.js';
import { WorkflowError, type WorkflowMeta, type WorkflowSource } from './types.js';

/**
 * 发现入口的名字。**导出是刻意的**：`prompts/60-workflow.md` 要把「有哪些流程调它去问」
 * 写给模型看，而那一节吃过的亏正是指了一条绕路（「随便给个名字调 `workflow_load`，
 * 看它把清单列在错误里」）。把名字钉成一个常量，提示词那一侧的用例就能与工具面绑死：
 * 任一边先改，装配用例当场红。与 `SUBAGENT_RETRY_OF_FIELD` 同规矩。
 */
export const WORKFLOW_LIST_TOOL_NAME = 'workflow_list';

export const WORKFLOW_TOOL_NAMES = ['workflow_load', 'workflow_start', 'workflow_list'] as const;
export type WorkflowToolName = (typeof WORKFLOW_TOOL_NAMES)[number];

export interface WorkflowToolsOptions {
  readonly source: WorkflowSource;
  readonly work: WorkStore;
  /** 工作项标识生成。由调用方给——本模块不依赖 `node:crypto`。 */
  readonly newId: () => WorkId;
  readonly members?:
    | {
        readonly resolve: NonNullable<InstantiateWorkflowInput['resolveMember']>;
        readonly gate: WorkOperationGate;
      }
    | undefined;
}

const LOAD_SCHEMA: ToolInputSchema = {
  properties: { name: { description: '流程名。', type: 'string' } },
  required: ['name'],
  type: 'object',
};

const START_SCHEMA: ToolInputSchema = {
  properties: {
    name: { description: '流程名。', type: 'string' },
    parentId: { description: '挂载点工作项标识，缺省落在根层。', type: 'string' },
    brief: {
      description: '传给成员步骤的本次任务范围、材料位置和用户要求。',
      type: 'string',
    },
  },
  required: ['name'],
  type: 'object',
};

/** 未知流程要列出有哪些可选——模型拼错名字时那是它唯一能自救的信息。 */
async function notFound(source: WorkflowSource, name: string): Promise<ToolResult> {
  const available = (await source.list()).map((meta) => meta.name);
  return toolFailure(
    'invalid-input',
    available.length === 0
      ? `没有名为 ${name} 的流程，且这个工作区里一个流程都没有登记。`
      : `没有名为 ${name} 的流程。已登记的是：${available.join(' / ')}。`,
  );
}

function failureOf(error: unknown): ToolResult {
  if (error instanceof WorkflowError) {
    // 结构化的码进正文：模型看得见的只有正文，而它正是要据此改对的人。
    return toolFailure('invalid-input', `${error.code}：${error.message}`);
  }
  throw error;
}

function loadTool(options: WorkflowToolsOptions): Tool {
  return {
    description: '读一份流程的正文（含怎么判断适用、注意什么，清单里没有这些）。',
    inputSchema: LOAD_SCHEMA,
    kind: 'read',
    name: 'workflow_load',
    async execute(input: unknown): Promise<ToolResult> {
      const name = stringField(input, 'name');
      if (name === undefined || name === '') {
        return toolFailure('invalid-input', 'name 必须是非空字符串。');
      }
      const body = await options.source.load(name);
      if (body === null) {
        return notFound(options.source, name);
      }
      // 全文返回，**不自己截断**：超阈时由 `tools.post-execute` 上的溢出策略处理。
      return { ok: true, output: body };
    },
  };
}

async function checkMemberPlan(
  options: WorkflowToolsOptions,
  operations: readonly WorkOperation[],
): Promise<void> {
  const members = options.members;
  if (members === undefined) {
    throw new WorkflowError('workflow-invalid', '请在已选定小队的会话中启动成员流程。');
  }
  const items = [...(await options.work.load())];
  for (const operation of operations) {
    const denied = members.gate(operation, items);
    if (denied !== undefined) {
      throw new WorkflowError('workflow-invalid', denied.message);
    }
    if (operation.kind === 'create') {
      items.push(operation.item);
    }
  }
}

function startTool(options: WorkflowToolsOptions): Tool {
  return {
    /*
     * 四个标记的效力**按代码事实写**，不合成一句"都会被强制"：`[必经]` 由 `work/gates.ts`
     * 的 `requiredProblem` 真拦（后继开工与直接完成两档）；`[需审批]` 要求开工或直接完成
     * 之前先登记一条 `awaiting-approval` 受阻（`approvalMissing`，两档同一判据）；
     * `[并行]` 放开该步子项的同层名额；`[专家:x]` 的步骤推进到进行中时由子代理插件的
     * 工作项执行体接手（`@topos/plugin-subagent` 的 `adopt.ts`），专家收尾即该步落终态。
     */
    description:
      '按一份流程建出一棵工作项子树。[必经] 的步骤未完成时，同层后继不能开工也不能直接完成；' +
      '[需审批] 的步骤要先登记审批才能开工或完成；[并行] 允许该步的子步骤同时进行；' +
      '[专家:x] 的步骤推进到进行中时交给专家 x 执行，专家交回结论后该步自动完成或失败。' +
      '[成员:x] 交给当前小队的成员执行，[标识:x] 和 [前置:x,y] 用于交接结果。',
    inputSchema: START_SCHEMA,
    kind: 'write',
    name: 'workflow_start',
    async execute(input: unknown): Promise<ToolResult> {
      const name = stringField(input, 'name');
      if (name === undefined || name === '') {
        return toolFailure('invalid-input', 'name 必须是非空字符串。');
      }
      const body = await options.source.load(name);
      if (body === null) {
        return notFound(options.source, name);
      }

      const parentId = stringField(input, 'parentId');
      try {
        // **解析与实例化都由运行时做**，模型不经手：转述一次，`[必经]` 就退化成
        // "模型觉得这步重要"，而整个"确定性从代码移到树上"的说法就落空了。
        const template = parseWorkflowTemplate(body, name);
        const created = instantiateWorkflow({
          template,
          newId: options.newId,
          resolveMember: options.members?.resolve,
          brief: stringField(input, 'brief'),
          ...(parentId === undefined ? {} : { parentId }),
        });
        if (template.steps.some((step) => step.member !== undefined)) {
          await checkMemberPlan(options, created.operations);
        }
        const applied = await options.work.apply(created.operations);
        if (!applied.ok) {
          return toolFailure(
            'invalid-input',
            `${applied.code}：${applied.message}（流程 ${name} 的子树没有落盘，一条都没有）`,
          );
        }
        return {
          ok: true,
          output: `已按流程 ${name} 建出 ${String(created.stepIds.length)} 个步骤，根项 #${created.rootId}。`,
        };
      } catch (error) {
        return failureOf(error);
      }
    },
  };
}

const LIST_SCHEMA: ToolInputSchema = { properties: {}, required: [], type: 'object' };

/** 描述里的换行压平：一条一行是这份清单唯一的结构，冲散了模型就读不出边界。 */
function flatten(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** `- 名字 —— 描述（什么时候用：…）`。适用时机缺席就不写那半句，不留一对空括号。 */
function rowOf(meta: WorkflowMeta): string {
  const when = flatten(meta.whenToUse ?? '');
  return `- ${meta.name} —— ${flatten(meta.description)}${when === '' ? '' : `（什么时候用：${when}）`}`;
}

/**
 * 「有哪些流程」。
 *
 * ## 为什么这是一个工具
 *
 * 在它之前，发现流程的**唯一**路是「随便给一个名字调 `workflow_load`，看它把可用清单
 * 列在错误里」——那是一条**事后**的路：要先猜对一个名字的形状，且以一次失败为代价，
 * 而这里要答的是"不知道任何名字时怎么办"。判据与 `subagent_experts`、与不给 `name`
 * 的 `Skill` 逐字相同：**不必先知道任何名字就能问出全部**。
 *
 * ## 为什么清单不进系统提示词
 *
 * 同一条判据：**系统提示词里只留「不知道就会做错事」的策略，「有什么可用」一律改成
 * 按需检索**。专家那份实测 7,762 字符、技能那份 2,287 字符，两份都是每一轮请求都发
 * 而绝大多数轮次用不上。流程这一档从一开始就没把清单写进 `60-workflow.md`，
 * 这个工具补的是它缺的另一半——**撤了目录就必须有一条检索的路**。
 *
 * ## 只放元数据，不放正文
 *
 * `WorkflowSource.list()` 交的本来就只有元数据（Node 那一份读了整个文件却只解析
 * frontmatter，正是为了这件事）。正文进清单的话，"看清单决定取不取"这一步就没有了，
 * 而每份正文都挤占上下文——那正是渐进加载要避免的。
 */
function listTool(options: WorkflowToolsOptions): Tool {
  return {
    description: '列出已登记的流程：名字 + 各自什么时候用。name 必须逐字照抄清单里的名字。',
    inputSchema: LIST_SCHEMA,
    name: WORKFLOW_LIST_TOOL_NAME,
    async execute(): Promise<ToolResult> {
      const metas = await options.source.list();
      return {
        ok: true,
        output:
          metas.length === 0
            ? '（这个工作区还没有登记任何流程。）'
            : metas.map((meta) => rowOf(meta)).join('\n'),
      };
    },
  };
}

export function createWorkflowTools(options: WorkflowToolsOptions): readonly Tool[] {
  return [loadTool(options), startTool(options), listTool(options)];
}
