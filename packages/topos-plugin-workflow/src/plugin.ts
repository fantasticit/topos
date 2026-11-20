/**
 * 流程插件接进一次运行的那一件东西。
 *
 * ## 为什么是「贡献一个工厂」而不是「注册进一张全局表」
 *
 * `@topos/core/extension` 那张表里刻意没有工具（它自己的注释写了理由）：工具表要受
 * **按运行**的专家白名单裁剪，做成全局工具表就等于让"这次运行有哪些工具"从配置里
 * 答不出来。所以本包注册的是延迟求值的工具与运行贡献，由通用插件运行时按最终裁决
 * 物化；组合根不再认识 Workflow 的配置或工厂。
 *
 * ## 为什么工厂收的是**装配之后**的上下文
 *
 * `workflow_start` 干的事是把模板落成一棵工作项子树，因此它必须拿到**这次装配真正
 * 在用的那一份** `WorkStore`——不是另造一份。而那一份是 `createToolSuite` 在内部造
 * 并**包了两层**（发增量、派活）才得到的，只出现在返回值上；`extraTools` 是入参，
 * 时序上根本够不着它。两处各持一份存储的后果不是报错，是界面上的任务列表少更新一次
 * （`composition/work-publish.ts` 的文件头写的正是这件事）。
 *
 * 于是核心那一侧开了 `toolExtensions`：**装配完再求值**，把 `RunContext` 与整份配置
 * 递进来。这是本包在第 1 期里唯一逼着核心改形状的地方，理由就是上面这一条。
 *
 * 工作项外置之后，那份存储不再由核心递（核心已经不认识 `WorkStore` 这个类型），
 * 改由 `@topos/plugin-work` 的 `workStoreFor(run, config)` 按运行记忆一份交出来。
 * **同一性的要求一字没变**，换的只是谁回答它。
 *
 * ## 降级的形态照 `preview.seam` 抄
 *
 * 没有工作项存储 → **返回空表**，不抛错。这与它此前住在 core 里时的判定逐字同义
 * （`config.workflow === undefined || store === undefined` 即整块不装）：装上一个
 * 没有落点的 `workflow_start`，模型每次调用都会撞在一次写不进去的写入上，
 * 而那比"这次部署没有流程"难查得多。
 */
import { pluginPromptFlag, type Tool, type ToolExtension } from '@topos/core';
import {
  promptContribution,
  runContribution,
  toolExtensionContribution,
  type PluginRunContribution,
  type PluginRegistrar,
  type ToposPluginModule,
} from '@topos/plugin-node-api';
import { workConfigOf, workStoreFor, type WorkId } from '@topos/plugin-work';

import { workflowCliCommand } from './node/cli-command.js';
import { workflowPromptDir } from './node/prompts.js';
import { createNodeWorkflowSource, workflowRootOf } from './node/source.js';
import { createWorkflowTools, WORKFLOW_TOOL_NAMES } from './tools.js';
import type { WorkflowSource } from './types.js';

/** 插件标识。提示词目录的 `origin` 与将来的清单都用它，字面量只此一份。 */
export const WORKFLOW_PLUGIN_ID = '@topos/plugin-workflow';
export const WORKFLOW_COMMAND_ID = 'workflow';
export const WORKFLOW_PROMPT_ID = 'workflow';

/**
 * 本插件的**目录合成标志名**（插件在场即真）。写模板那一节（`61-workflow-authoring.md`）认它；
 * 「先调 workflow_list」那一节改认下面的 {@link WORKFLOW_CATALOG_PROMPT_FLAG}。
 *
 * 通用 catalog 投影会把它放进 `promptContext.flags`：`assemblePrompt` 对 `when` 里引用了
 * 未声明标志的节是**抛错**（`UNKNOWN_FLAG`），不是当作 false。那条是对的——
 * 静默退化的最坏情况是安全约束节整节消失且毫无征兆——但代价是"装了目录忘了给标志"
 * 会让整份系统提示词装不出来。所以它必须由真实插件 identity 派生，组合根不抄字面量。
 */
export const WORKFLOW_PROMPT_FLAG = pluginPromptFlag(WORKFLOW_PLUGIN_ID);
export const WORKFLOW_CONFIG_KEY = 'topos.workflow';

/**
 * 流程节自己的**动态标志**：本轮登记了至少一份流程时为真。
 *
 * 那一节教模型拆树前先调 `workflow_list`；一份流程都没登记时这一步必然空手而归，
 * 每个多步任务都白跑一步。所以那一节的 `when` 只认这一枚，而不是插件在场的合成标志——
 * 插件在场但 0 份时节不装。写模板的规则拆在另一节、仍挂合成标志：写第一份模板时恰好是 0 份。
 * 声明走提示词贡献的 `flagNames`，取值由本包运行贡献按本轮登记数给出
 * （`agent-contributions.ts` 只放行 owner 自己声明过的标志）。
 */
export const WORKFLOW_CATALOG_PROMPT_FLAG = 'workflowCatalog';

export interface WorkflowToolExtensionOptions {
  readonly source: WorkflowSource;
  /**
   * 工作项标识生成。缺省按「运行标识 + 序号」——同一次运行内唯一（序号），
   * 跨运行也唯一（运行标识唯一），且**不引随机源**：为了造一个标识去依赖
   * `node:crypto`，会让这半个包再也进不了没有 Node 的运行时。
   */
  readonly newId?: ((runId: string) => () => WorkId) | undefined;
}

/** 缺省生成器。与它此前住在 `composition/tools.ts` 里时**逐字同形**。 */
function sequentialIds(runId: string): () => WorkId {
  let seq = 0;
  return () => {
    seq += 1;
    return `${runId}-wf-${String(seq)}` as WorkId;
  };
}

/**
 * 造一条工具贡献。**求值推迟到装配之后**，因此拿得到本次装配那一份工作项存储。
 *
 * 没有工作项存储即返回空表——降级，不是错误（见文件头）。
 */
export function workflowToolExtension(options?: WorkflowToolExtensionOptions): ToolExtension {
  return (context): readonly Tool[] => {
    const own =
      options ??
      (context.config.extensions?.[WORKFLOW_CONFIG_KEY] as
        WorkflowToolExtensionOptions | undefined);
    if (own === undefined) {
      return [];
    }
    const mint = own.newId ?? sequentialIds;
    /*
     * **本次运行那一份工作项存储**，由 `@topos/plugin-work` 按运行记忆一份交出来。
     * 它此前是 core 递过来的 `context.workStore`；工作项外置之后 core 不再持有它，
     * 而"必须是同一个实例"这条要求一个字没变（见下面那段降级说明的上一段）。
     */
    const work = workStoreFor(context.run, context.config);
    if (work === undefined) {
      return [];
    }
    const coordination = workConfigOf(context.config);
    const member = coordination?.assignees?.find((assignee) => assignee.name === 'member');
    const gate = coordination?.gate;
    return createWorkflowTools({
      newId: mint(context.run.runId),
      source: own.source,
      work,
      ...(member === undefined || gate === undefined
        ? {}
        : { members: { resolve: (name) => member.parse({ member: name }) ?? undefined, gate } }),
    });
  };
}

/** 本包那一节要插值的变量名。**这一节只报数，不报名单**（见下）。 */
export const WORKFLOW_ROSTER_VAR = 'workflowRoster';

/**
 * 本包那一节要插值的**流程数量**变量。
 *
 * 60 节此前写的是「一件反复出现的活多半已经有人把步骤定好了」——一句猜测，在一个
 * 一份流程都没登记的工作区里是假话。改成报数之后那一节说的是事实：登记了几份，
 * 名字用 `workflow_list` 取。与 `@topos/plugin-subagent` 的 `expertRoster` 同一形态：
 * 数由运行贡献在物化时从模板来源数出来，名单仍按需检索。
 */
export function workflowPromptVars(count: number): Readonly<Record<string, string>> {
  return { [WORKFLOW_ROSTER_VAR]: `${String(count)} 份` };
}

/** Workflow owner 从本轮工作区路径物化自己的只读模板来源，并把登记数与流程节开关报给提示词。 */
export function workflowRunContribution(): PluginRunContribution {
  return runContribution({
    async materialize({ workspace }) {
      const source = createNodeWorkflowSource({ dir: workflowRootOf(workspace.scope.dir) });
      const count = (await source.list()).length;
      return {
        extensions: {
          [WORKFLOW_CONFIG_KEY]: { source } satisfies WorkflowToolExtensionOptions,
        },
        promptVars: workflowPromptVars(count),
        promptFlags: { [WORKFLOW_CATALOG_PROMPT_FLAG]: count > 0 },
      };
    },
  });
}

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    registrar.register('cli-command', WORKFLOW_COMMAND_ID, workflowCliCommand);
    const tools = toolExtensionContribution(workflowToolExtension());
    for (const toolId of WORKFLOW_TOOL_NAMES) {
      registrar.register('tool', toolId, tools);
    }
    registrar.register(
      'prompt',
      WORKFLOW_PROMPT_ID,
      promptContribution({ ...workflowPromptDir(), flagNames: [WORKFLOW_CATALOG_PROMPT_FLAG] }),
    );
    registrar.register('run', 'workflow-runtime', workflowRunContribution());
  },
});

export default plugin;
