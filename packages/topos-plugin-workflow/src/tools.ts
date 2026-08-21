/**
 * 流程的模型工具面：`workflow_load` / `workflow_start`。
 *
 * **为什么是两个工具而不是一个。** spec 的两条 scenario 分得很清楚：
 * 「模型判断某流程适用并请求加载 → 返回该流程正文」与「据其实例化工作项子树」。
 * 正文里除了步骤标题还有散文（怎么判断、注意什么），那部分对模型有用而对树没用；
 * 而实例化必须是**确定性的词法产物**，不能由模型转述一遍——转述一次，
 * `[必经]` 就变成了"模型觉得这步重要"。
 *
 * 于是：`workflow_load` 给模型看正文，`workflow_start` 由运行时把同一份正文
 * 解析并落成带约束的子树。两者读的是同一个文件，模型没有插手的余地。
 */
import type { Tool, ToolInputSchema, ToolResult } from '@topos/core';
import type { WorkId, WorkStore } from '@topos/plugin-work';
/*
 * **两个读入参 / 造失败的小工具从扩展入口来，不在本包再抄一份。**
 * 它们是"写一个工具"的公共词汇（把模型给的 `unknown` 读成字符串、造一条带码的失败），
 * 抄一份的代价不是重复几行，是 `ToolErrorCode` 的含义从此有两个来源。
 */
import { stringField, toolFailure } from '@topos/core/extension';

import { instantiateWorkflow } from './instantiate.js';
import { parseWorkflowTemplate } from './parse.js';
import { WorkflowError, type WorkflowSource } from './types.js';

export const WORKFLOW_TOOL_NAMES = ['workflow_load', 'workflow_start'] as const;
export type WorkflowToolName = (typeof WORKFLOW_TOOL_NAMES)[number];

export interface WorkflowToolsOptions {
  readonly source: WorkflowSource;
  readonly work: WorkStore;
  /** 工作项标识生成。由调用方给——本模块不依赖 `node:crypto`。 */
  readonly newId: () => WorkId;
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
    description:
      '读一份流程的正文。**先读再决定要不要用**——正文里有怎么判断、注意什么，' +
      '而这些在流程清单里是看不到的。',
    inputSchema: LOAD_SCHEMA,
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

function startTool(options: WorkflowToolsOptions): Tool {
  return {
    description:
      '按一份流程实例化出一棵工作项子树。步骤上的标记（必经 / 需审批 / 并行 / 专家）' +
      '会落成**运行时强制的约束**——不是提醒，是拦得住的规则。',
    inputSchema: START_SCHEMA,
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
          ...(parentId === undefined ? {} : { parentId }),
        });
        const applied = await options.work.apply(created.operations);
        if (!applied.ok) {
          return toolFailure(
            'invalid-input',
            `${applied.code}：${applied.message}（流程 ${name} 的子树没有落盘，一条都没有）`,
          );
        }
        return {
          ok: true,
          output:
            `已按流程 ${name} 建出 ${created.stepIds.length} 个步骤，` +
            `根项 #${created.rootId}。带标记的步骤已经落成约束，推进时会被真的挡住。`,
        };
      } catch (error) {
        return failureOf(error);
      }
    },
  };
}

export function createWorkflowTools(options: WorkflowToolsOptions): readonly Tool[] {
  return [loadTool(options), startTool(options)];
}
