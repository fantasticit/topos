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
import { TeamError, type TeamActor } from './types.js';

export const TEAM_TOOL_NAMES = ['blackboard_write', 'blackboard_read'] as const;
export type TeamToolName = (typeof TEAM_TOOL_NAMES)[number];

export interface TeamToolsOptions {
  readonly blackboard: Blackboard;
  /** 调用者身份。**由装配点注入，不由模型自称**——模型的入参里没有身份字段。 */
  readonly actor: TeamActor;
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
      try {
        const entries = await options.blackboard.read({
          ...(topic === undefined ? {} : { topic }),
          ...(by === undefined ? {} : { by }),
          ...(limit === undefined ? {} : { limit }),
        });
        if (entries.length === 0) {
          return { ok: true, output: '黑板上还没有匹配的结论。' };
        }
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
