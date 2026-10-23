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

import type { Blackboard, PostedEntry } from './blackboard.js';
import {
  blackboardReaderOf,
  cursorSeqOf,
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
    content: { description: '要写上黑板的正文：结论或前提，不写过程。', type: 'string' },
    topic: { description: '主题。读的人按它取。', type: 'string' },
  },
  required: ['topic', 'content'],
  type: 'object',
};

/**
 * `blackboard_write` 的说明**按读者分两份**。
 *
 * 同一段话从前发给团长与成员：「成员之间不直接对话，想让别人干活要向团长报告」——
 * 对团长是自指，对成员则与 `69-team-member.md`「不要自行写回黑板」打架（成员的最终
 * 结论由运行时写上黑板，`member.ts` 的 `postToBoard`）。身份是装配点注入的事实
 * （`TeamToolsOptions.actor`），说明就按它出。
 */
const WRITE_DESCRIPTION: Readonly<Record<TeamActor['role'], string>> = {
  leader: '把全团要共享的前提写上黑板，成员按主题读取。黑板不触发派发，派发用 work_create。',
  member: '补充一条需要全团看到的信息。你的最终结论由运行时写上黑板，不要用它重复提交。',
};

/**
 * 窄读（带 `by` / `limit`）不推进已读游标是有意的（`blackboard-cursor.ts` 的
 * `coversUnread`：没交到读者手上的一条都不许划成已读）。**已读是界面那一侧的记账**，
 * 模型不必知道它——从前描述与两个参数各说了一遍「不会标成已读」，三处讲的是同一件
 * 模型管不着的事。模型要知道的只有一条规则：取某条工作项的结论时只给 `topic`。
 */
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

/**
 * 把**自己刚写下的那一条**记成已读。
 *
 * ## 为什么必须记
 *
 * 未读数的读者恒是团长（`topos-host` 的 `team-rpc.ts`），而团长自己写的共同前提也在
 * 同一块板上（`prompts/68-team.md`：「想让成员开工后查得到的共同前提，用
 * `blackboard_write` 留在黑板上」）。游标只在 `blackboard_read` 那一下推进，而同一份
 * 提示词教的是「按那个主题 `blackboard_read`」——团长自己那几个主题的水位因此**永远
 * 不动**，未读在最典型的那条流程里回落不到 0：屏幕上那句「还有 2 条没看」指的是他
 * 开工时自己写下的前提。**「它会回落」是这一格存在的全部理由**（`topos-team-orchestration`
 * D3），到不了 0 等于没修。
 *
 * ## 为什么不是「数未读时跳过自己写的」
 *
 * 那要拿署名（`by`）与读者身份对表，而两者是**刻意分开的两个取值空间**
 * （见 `blackboardReaderOf` 的注释）：团长的署名是团队名，成员的署名是成员名。
 * 一个恰好与团队同名的成员，他的结论会被从团长的未读里筛掉——**从此再也不冒头**，
 * 正是这份游标存在的理由所要防的那件事。写入侧只动**自己**那一份，没有这个歧义。
 *
 * ## 为什么要先读一眼同主题
 *
 * 水位是**一个数**，表达不出「读过第 5 条但没读过第 3 条」。所以只有当游标与这条新
 * 记录之间同主题上一条不剩时才推得动；中间夹着别人的未读就一个字不推。那时的症状是
 * 未读多算自己那一条（多看一遍即自愈），而反过来是别人的结论被划成已读、从此不冒头
 * ——两个方向的代价差着量级，与 `coversUnread` 同一条判断。
 *
 * 中途落进来的新记录不影响这个判断：`seq` 单调递增，晚到的一律大于 `posted.seq`，
 * 落不进要检查的那一段。
 *
 * ## 代价
 *
 * **每次写多扫一遍这条流**（`blackboard.read` 无索引，`blackboard.ts` 文件头第 1 条
 * 已记）。写远比读稀疏（一位成员一次收场一条），且 `blackboard_write` 在 core 那边归
 * `write` 车道（`loop/types.ts`），同一轮里本来就串行。
 *
 * 与 {@link advance} 同一条降级：记不下来**不把这次写入拖下水**——结论已经落盘了，
 * 为一个只影响未读提示的记账把写入报成失败，模型会重写一条重复的结论。
 */
async function noteOwnPost(options: TeamToolsOptions, posted: PostedEntry): Promise<void> {
  const cursors = options.cursors;
  if (cursors === undefined) {
    return;
  }
  try {
    const reader = blackboardReaderOf(options.actor);
    const watermark = cursorSeqOf(await cursors.read(reader), posted.topic);
    const sameTopic = await options.blackboard.read({ topic: posted.topic });
    if (sameTopic.some((entry) => entry.seq > watermark && entry.seq < posted.seq)) {
      return;
    }
    /*
     * 第三个参数问的是「这次交付漏没漏」。这里没有交付，漏没漏由上面那一句回答：
     * 水位与这条新记录之间同主题上一条不剩，因此把水位推到 `posted.seq` 不会盖掉
     * 任何没看过的东西。传 `{}` 说的就是这个——不是"读了全部"。
     */
    await cursors.advance(reader, [{ topic: posted.topic, seq: posted.seq }], {});
  } catch {
    // 见上：这次写入照常成功，未读提示多算自己那一条。
  }
}

function writeTool(options: TeamToolsOptions): Tool {
  return {
    description: WRITE_DESCRIPTION[options.actor.role],
    inputSchema: WRITE_SCHEMA,
    kind: 'write',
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
        await noteOwnPost(options, posted);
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
 * （`control/rules/user-facing-copy.md`：第三段必须指得到、点得着）。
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
    description:
      '读黑板上的结论，可按 topic 筛。取某条工作项的结论时只给 topic，不要带 by / limit。',
    inputSchema: READ_SCHEMA,
    kind: 'read',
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
