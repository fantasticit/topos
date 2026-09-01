/**
 * 团队的模型工具面：黑板的读与写。
 *
 * **成员之间只经黑板间接可见**（spec）：没有"给某某发消息"这样的工具，也不会有。
 * 两两通信的协调开销模型处理不了——n 个成员就有 n² 条边，而每条边上的信息都要占
 * 某个人的上下文。想让别人干活只有一条路：向团长报告。
 *
 * 编排权（谁能建什么项、指派给谁）**不在这里**：它挂在工作项工具面上，
 * 因为被约束的是那些操作。判定只有一处（`team/authority.ts`），这里不重复判。
 */
import type { Tool, ToolInputSchema, ToolResult } from '@topos/core';
import { stringField, toolFailure } from '@topos/core/extension';

import type { Blackboard } from './blackboard.js';
import {
  blackboardReaderOf,
  type BlackboardCursors,
  type CursorMark,
  type CursorReadShape,
} from './blackboard-cursor.js';
import { TeamError, type TeamActor } from './types.js';

export const TEAM_TOOL_NAMES = ['blackboard_write', 'blackboard_read'] as const;
export type TeamToolName = (typeof TEAM_TOOL_NAMES)[number];

export interface TeamToolsOptions {
  readonly blackboard: Blackboard;
  /** 调用者身份。**由装配点注入，不由模型自称**——模型的入参里没有身份字段。 */
  readonly actor: TeamActor;
  /**
   * 各读者的已读位置。**不给即不记**——那时未读数只能退回累计写入数，
   * 也就是这一格从前那个只增不减的坏计数器。明确的降级，不是错误。
   */
  readonly cursors?: BlackboardCursors | undefined;
}

const WRITE_SCHEMA: ToolInputSchema = {
  properties: {
    content: { description: '你的结论。**是结论不是过程**——别人只看得到这一段。', type: 'string' },
    topic: { description: '主题。别人按它取，不必读整块黑板。', type: 'string' },
  },
  required: ['topic', 'content'],
  type: 'object',
};

const READ_SCHEMA: ToolInputSchema = {
  properties: {
    by: { description: '只看某个成员写的。', type: 'string' },
    limit: { description: '只要最近这么多条。', type: 'integer' },
    topic: { description: '只看这个主题。', type: 'string' },
  },
  type: 'object',
};

function failureOf(error: unknown): ToolResult {
  if (error instanceof TeamError) {
    return toolFailure('invalid-input', `${error.code}：${error.message}`);
  }
  throw error;
}

function writeTool(options: TeamToolsOptions): Tool {
  return {
    description:
      '把一条结论写上黑板，供同团其他成员读取。**这是你与别人交换信息的唯一通道**：' +
      '成员之间不直接对话，想让别人干活要向团长报告。',
    inputSchema: WRITE_SCHEMA,
    name: 'blackboard_write',
    async execute(input: unknown): Promise<ToolResult> {
      const topic = stringField(input, 'topic');
      const content = stringField(input, 'content');
      if (topic === undefined || topic === '' || content === undefined || content === '') {
        return toolFailure('invalid-input', 'topic 与 content 都必须是非空字符串。');
      }
      // 署名取**注入的身份**，不取模型说的名字：入参里压根没有这个字段。
      const by = options.actor.member ?? options.actor.team;
      try {
        const posted = await options.blackboard.write({ by, topic, content });
        return { ok: true, output: `已写上黑板（主题 ${posted.topic}，第 ${posted.seq} 条）。` };
      } catch (error) {
        return failureOf(error);
      }
    },
  };
}

/**
 * 把这一次读到的东西记进这位读者的已读位置。
 *
 * **推进的时机只能是这里**：真的把内容交到读者手上的那一刻。挂在别处（打开面板、
 * 拉一次增量）都会把"送到眼前"当成"看过了"，而那正是未读游标要修的那件事。
 *
 * ## 记不下来时**不把这次读取拖下水**（如实记的一处降级）
 *
 * 抛出去的话，模型收到的是一次失败——它会重读、重记、再失败，而结论本身完好无损：
 * 一个只影响未读提示的写入把黑板的唯一读路打成了死循环。反过来，这条降级的症状是
 * **未读数不回落**，而用户对此**没有任何可执行的动作**，因此也不该占用一条通知
 * （`rules/user-facing-copy.md`：第三段必须指得到、点得着）。
 *
 * 这一层今天没有诊断出口——它手里只有黑板与身份，没有事件汇。**这条口子记在
 * `openspec/changes/topos-team-orchestration/design.md` 的「已知口子」里**，
 * 有了工具层的诊断通路之后应当改成往那里报一条。
 *
 * ## 查询形状要一并交上去
 *
 * 交的不只是"读到了什么"，还有"**这次是怎么读的**"。`blackboard.read` 先过滤、
 * 后 `slice(-limit)`，一次带 `by` 或 `limit` 的读交出去的可能只是某个主题上未读的
 * 一个子集；游标那一层靠这份形状判断自己推不推得动（`coversUnread`）。
 * 少了它，一次 `{limit:1}` 会把同主题里另外两条没交付的结论一起划成已读。
 */
async function advance(
  options: TeamToolsOptions,
  entries: readonly CursorMark[],
  query: CursorReadShape,
): Promise<void> {
  const cursors = options.cursors;
  if (cursors === undefined) {
    return;
  }
  try {
    await cursors.advance(blackboardReaderOf(options.actor), entries, query);
  } catch {
    // 见上：这次读取照常交付，未读提示停在原地。
  }
}

function readTool(options: TeamToolsOptions): Tool {
  return {
    description: '读黑板上的结论。可按主题或作者筛——整块读回来会把你的上下文吃光。',
    inputSchema: READ_SCHEMA,
    name: 'blackboard_read',
    async execute(input: unknown): Promise<ToolResult> {
      const topic = stringField(input, 'topic');
      const by = stringField(input, 'by');
      const rawLimit = (input as { limit?: unknown } | null)?.limit;
      const limit =
        typeof rawLimit === 'number' && Number.isInteger(rawLimit) ? rawLimit : undefined;
      const query = {
        ...(topic === undefined ? {} : { topic }),
        ...(by === undefined ? {} : { by }),
        ...(limit === undefined ? {} : { limit }),
      };
      try {
        const entries = await options.blackboard.read(query);
        if (entries.length === 0) {
          return { ok: true, output: '黑板上还没有匹配的结论。' };
        }
        await advance(options, entries, query);
        // 全文返回，截断交给 `tools.post-execute` 上的溢出策略（P4 §1 的纪律）。
        return {
          ok: true,
          output: entries
            .map((entry) => `【${entry.topic}】${entry.by}：${entry.content}`)
            .join('\n'),
        };
      } catch (error) {
        return failureOf(error);
      }
    },
  };
}

export function createTeamTools(options: TeamToolsOptions): readonly Tool[] {
  return [writeTool(options), readTool(options)];
}
