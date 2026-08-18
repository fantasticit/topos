/**
 * 子代理的模型工具面：`subagent_start` / `subagent_ask` / `subagent_wait`。
 *
 * **判据只有一条——输入输出比超过十比一才值得。** 这句话必须写进工具描述里让模型看见：
 * 为并行而并行不划算，子代理没有主上下文，方向做错的返工比省下的时间更贵。
 *
 * 一处必须显式处理的硬约束：**工作项树的根层恒为串行**（`work/tree.ts` 的不变量，
 * 且刻意没有开关）。于是两个根级子代理不能同时在飞。要并发就必须先有一个
 * 标了「本层可并行」的父项把它们收进去——本模块**显式建这个容器项**，
 * 而不是让账本层偷偷去放松树的不变量。容器是一条真实、可见、可审计的工作项，
 * 模型与用户在树上都看得到它。
 */
import type { SubagentRegistry } from '../subagent/registry.js';
import { SubagentError, type SubagentMode } from '../subagent/types.js';
import type { WorkItem, WorkStore } from '../work/types.js';

import {
  stringField,
  toolFailure,
  type Tool,
  type ToolInputSchema,
  type ToolResult,
} from './types.js';

export const SUBAGENT_TOOL_NAMES = ['subagent_start', 'subagent_ask', 'subagent_wait'] as const;
export type SubagentToolName = (typeof SUBAGENT_TOOL_NAMES)[number];

/** 并发容器项的标识与标题。**固定标识**：同一次会话里复用同一个容器，不是每次新建一个。 */
export const SUBAGENT_CONTAINER_ID = 'subagents';

export interface SubagentToolsOptions {
  readonly registry: SubagentRegistry;
  /** 建容器项要用它。与账本共用同一份存储。 */
  readonly work: WorkStore;
  /** 子代理标识的生成。**由调用方给**：本模块不依赖 `node:crypto`。 */
  readonly newId: () => string;
}

const START_SCHEMA: ToolInputSchema = {
  properties: {
    expert: { description: '专家名。决定它的工具面、提示词与文件效果模式。', type: 'string' },
    mode: {
      description: 'one-shot（干完即止，缺省）或 continuable（之后可以追问）。',
      type: 'string',
    },
    task: {
      description: '交给它的任务。**这是它唯一的输入**——它看不到你的历史，把话说全。',
      type: 'string',
    },
  },
  required: ['expert', 'task'],
  type: 'object',
};

const WAIT_SCHEMA: ToolInputSchema = {
  properties: {
    id: {
      description: '只等这一个。不给就是等当前在飞的全部。',
      type: 'string',
    },
  },
  required: [],
  type: 'object',
};

const ASK_SCHEMA: ToolInputSchema = {
  properties: {
    id: { description: '要追问的子代理标识。', type: 'string' },
    question: { description: '追问的内容。', type: 'string' },
  },
  required: ['id', 'question'],
  type: 'object',
};

/** 并发容器：**标了本层可并行**，否则同层第二个子代理会被 `layer-busy` 拦下。 */
function containerItem(): WorkItem {
  return {
    id: SUBAGENT_CONTAINER_ID,
    title: '子代理',
    /*
     * **`pending` 而不是 `in_progress`**：容器是一条分组项，不是"正在干的活"。
     *
     * 建成进行中的话它就占住了根层那**唯一**一个名额，而根层恒为串行、且没有
     * 任何东西会收尾这个容器。两个方向都实测炸过：模型先开了自己的根层任务再派
     * 专家，建容器被 `layer-busy` 拒；反过来先派专家，这个会话里它就再也开不了
     * 自己的任务，而拒绝理由还建议它「把 subagents 推进终态」——那会级联取消，
     * 把正在飞的子代理一起干掉。
     */
    status: 'pending',
    scope: 'session',
    assignee: { kind: 'self' },
    origin: { kind: 'model' },
    // 这一个字段就是"两个子代理能同时在飞"的全部理由。把它放在一条**可见的**
    // 工作项上，而不是让账本层在背地里绕过不变量——后者会让树的规则变成
    // "看情况成立"，而那种规则等于没有规则。
    parallelChildren: true,
  };
}

/**
 * 确保容器项在。已经在就什么都不做——重复建会被 `duplicate-id` 拒，那不是错误。
 *
 * **返回值必须看**：不看的话，建容器被树拒掉之后这里照样往下走，随后 `registry.start`
 * 拿一个不存在的父项去挂，最终抛出来的是「父项 subagents 不存在」——与真实原因
 * （某条不变量把它拦了）毫无关系，而模型正是要据此改道的人。实测踩过这一条。
 */
async function ensureContainer(work: WorkStore): Promise<string | undefined> {
  const items = await work.load();
  if (items.some((item) => item.id === SUBAGENT_CONTAINER_ID)) {
    return undefined;
  }
  const result = await work.apply([{ kind: 'create', item: containerItem() }]);
  /*
   * 原样抬出树那一侧的理由：它已经说清了是谁挡着、出路是什么。在这里翻译一遍
   * 只会让同一件事有两种说法（与 `subagent/registry.ts` 的 `commit` 同规矩）。
   */
  return result.ok ? undefined : `建不出子代理容器项：${result.message}`;
}

function failureOf(error: unknown): ToolResult {
  if (error instanceof SubagentError) {
    // 结构化的码写进正文：模型看得见的只有正文，而它正是要据此改道的人。
    return toolFailure('invalid-input', `${error.code}：${error.message}`);
  }
  throw error;
}

function startTool(options: SubagentToolsOptions): Tool {
  return {
    description:
      '起一个子代理去做一件"产生大量内容但结论很短"的事（调研、遍历、核对）。' +
      '**输入输出比超过十比一才值得**：它看不到你的上下文，方向做错的返工比省下的时间更贵。',
    inputSchema: START_SCHEMA,
    name: 'subagent_start',
    async execute(input: unknown): Promise<ToolResult> {
      const expert = stringField(input, 'expert');
      const task = stringField(input, 'task');
      if (expert === undefined || expert === '' || task === undefined || task === '') {
        return toolFailure('invalid-input', 'expert 与 task 都必须是非空字符串。');
      }
      const raw = stringField(input, 'mode') ?? 'one-shot';
      if (raw !== 'one-shot' && raw !== 'continuable') {
        return toolFailure('invalid-input', 'mode 只能是 one-shot 或 continuable。');
      }
      const mode: SubagentMode = raw;

      try {
        const blocked = await ensureContainer(options.work);
        if (blocked !== undefined) {
          return toolFailure('invalid-input', blocked);
        }
        const running = await options.registry.start({
          id: options.newId(),
          expert,
          mode,
          task,
          parentId: SUBAGENT_CONTAINER_ID,
        });
        return {
          ok: true,
          output:
            `已起子代理 #${running.id}（专家 ${running.expert}，${running.mode}）。` +
            '它的报告完成后会自己出现在你的上下文里。**手头还有别的活就先做别的；' +
            '没有别的活就调用 `subagent_wait` 等它回来**——不等就收尾的话，' +
            '这一轮会在它说话之前结束，而用户拿到的是一个没有结论的答复。',
        };
      } catch (error) {
        return failureOf(error);
      }
    },
  };
}

function askTool(options: SubagentToolsOptions): Tool {
  return {
    description: '向一个 continuable 的子代理追问。它保留着自己的上下文，不必重述背景。',
    inputSchema: ASK_SCHEMA,
    name: 'subagent_ask',
    async execute(input: unknown): Promise<ToolResult> {
      const id = stringField(input, 'id');
      const question = stringField(input, 'question');
      if (id === undefined || id === '' || question === undefined || question === '') {
        return toolFailure('invalid-input', 'id 与 question 都必须是非空字符串。');
      }
      try {
        const report = await options.registry.ask(id, question);
        return { ok: true, output: report.summary };
      } catch (error) {
        return failureOf(error);
      }
    },
  };
}

/**
 * 等在飞的子代理回来。
 *
 * **不返回报告正文**：正文只走「收件箱 → 下一步步首」那一条路
 * （`composition/subagent-suite.ts` 顶部那条纪律）。两条路都送正文的话，
 * 模型会收到两份一模一样的结论，而它没有办法分辨那是一件事还是两件事。
 */
function waitTool(options: SubagentToolsOptions): Tool {
  return {
    description:
      '等派出去的子代理回来。**派完之后没有别的活就调用它**——不等就收尾的话，' +
      '这一轮会在专家说话之前结束。它的结论会在下一步开头出现在你的上下文里。',
    inputSchema: WAIT_SCHEMA,
    name: 'subagent_wait',
    async execute(input: unknown): Promise<ToolResult> {
      const id = stringField(input, 'id');
      try {
        const waited = await options.registry.waitFor(
          id === undefined || id === '' ? undefined : [id],
        );
        if (waited.length === 0) {
          return { ok: true, output: '没有在飞的子代理。' };
        }
        return {
          ok: true,
          output:
            `${String(waited.length)} 个子代理已收尾（${waited.join('、')}）。` +
            '它们的结论在下一步开头给你。',
        };
      } catch (error) {
        return failureOf(error);
      }
    },
  };
}

export function createSubagentTools(options: SubagentToolsOptions): readonly Tool[] {
  return [startTool(options), askTool(options), waitTool(options)];
}
