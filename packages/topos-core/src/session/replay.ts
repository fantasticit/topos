/**
 * **把会话日志投影成协议事件。**
 *
 * 会话日志里没有协议帧，只有会话事实（谁说了什么、哪个工具返回了什么）。重放因此是
 * 一次**投影**，不是回放录像。这条区别必须写在输出里而不是只写在注释里：`replayEvents`
 * **不报**原运行成没成，它只报"重放本身完成了"。悄悄报一个 `ok`，等于凭空造出一条
 * 不存在的事实。
 *
 * **这条理由已经换过一次。** 从前它是「日志根本不记录运行结局，所以答不出来」；
 * 协议 14 的 `run.settled` 落地之后，日志**开始记录结局了**（`status` / `usage` /
 * `errorCode` / `interruptedBy` 全在里面，`observability/replay.ts` 读的正是它）。
 * 于是「答不出来」不再成立，但**行为一个字节都没改**，因为该不该改是另一件事：
 *
 *  - 这一层的输出是 `AgentEvent` 流，喂的是转录界面。要报原运行的结局，就得决定
 *    「重放完成」与「原运行失败」这两条终态怎么共存——那是投影语义的改动，不是
 *    顺手补一个字段；
 *  - 老日志里**没有** `run.settled`，改完之后同一份界面会在有无结局之间跳；
 *  - 真正要看结局的消费者已经有正路了（`@topos/core/observability` 的
 *    `foldSessionReplay` / `inspectRun`），它们从日志直接折，不经过这条投影。
 *
 * 换句话说：今天不报**不再是因为不知道，而是因为没人决定过要报**。
 *
 * 投影表逐条列在下面。它不是穷举协议的所有事件，而是穷举**日志里会出现的所有事件**：
 * 漏掉一种，那条历史就会在重放里凭空消失。
 *
 * **住在 core 而不是某个宿主里**：`topos replay` 和桌面端点开历史会话，做的是同一件
 * 事。各自实现一份的下场是两边对同一段历史给出不同的呈现，而分歧只会在用户同时用了
 * 两个宿主时才暴露。
 */
import { REPLAY_NOTICE_CODES } from '../protocol/events.js';
import type { AgentEvent } from '../protocol/events.js';
import type { StoredRecord } from '../store/types.js';

import type { SessionEvent } from './types.js';

/** 一条会话事实投影成的协议事件。空数组表示"这条不呈现"。 */
function projectRecord(record: StoredRecord<SessionEvent>): readonly AgentEvent[] {
  const event = record.value;
  const messageId = `log-${record.seq}`;
  switch (event.type) {
    case 'session.started':
      return [
        { type: 'run.started', runId: `replay-${event.sessionId}`, sessionId: event.sessionId },
      ];
    case 'user.message':
      return [
        {
          type: 'notice',
          level: 'info',
          code: REPLAY_NOTICE_CODES.user,
          message: event.text,
          ...(event.at === undefined ? {} : { at: event.at }),
        },
      ];
    case 'assistant.message':
      return assistantEvents(event.text, event.toolCalls, messageId);
    case 'tool.result':
      return [
        {
          type: 'tool.finished',
          callId: event.callId,
          kind: 'other',
          // 日志里本来就有工具名（`ToolResultEvent.name`），此前没投影出去，
          // 于是重放出来的每一行工具都只剩一个调用标识。协议把 `name` 定成必填
          // 之后，这个空洞在**类型层面**就补上了——产生方补齐必填字段是它该付的
          // 代价，前向兼容管的是消费者忽略未知字段，不豁免这一条。
          name: event.name,
          status: event.isError === true ? 'error' : 'ok',
        },
      ];
    case 'session.notice':
      return [
        {
          type: 'notice',
          level: event.level,
          message: event.message,
          ...(event.code === undefined ? {} : { code: event.code }),
        },
      ];
    case 'session.forked':
      return [
        {
          type: 'notice',
          level: 'info',
          code: REPLAY_NOTICE_CODES.forked,
          message: `派生自 ${event.parentSessionId} 的第 ${event.parentSeq} 条`,
        },
      ];
    default:
      // 系统提示词、记忆注入、工作项、压缩摘要：都是模型可见的输入，
      // 重放时降级成一条带码的提示——**不丢弃**，丢弃会让历史缺一块而毫无痕迹。
      return [
        { type: 'notice', level: 'info', code: `topos.replay.${event.type}`, message: event.type },
      ];
  }
}

function assistantEvents(
  text: string | undefined,
  toolCalls: readonly { callId: string; name: string; input?: unknown }[] | undefined,
  messageId: string,
): readonly AgentEvent[] {
  const said: readonly AgentEvent[] =
    text === undefined || text === ''
      ? []
      : [
          { type: 'message.delta', channel: 'answer', text, messageId },
          // 重放时**显式发结束信号**：一段已经落进日志的文本按定义不会再变，
          // 让消费者去推断等于把协议增补带来的确定性又丢回去。
          { type: 'message.end', channel: 'answer', messageId },
        ];
  const calls = (toolCalls ?? []).map((call): AgentEvent => ({
    type: 'tool.started',
    callId: call.callId,
    kind: 'other',
    name: call.name,
    ...(call.input === undefined ? {} : { input: call.input }),
  }));
  return [...said, ...calls];
}

/** 把一整条会话日志投影成事件流。**末尾必有终态**，否则界面上永远没有收尾。 */
export function replayEvents(
  records: readonly StoredRecord<SessionEvent>[],
): readonly AgentEvent[] {
  return [
    ...records.flatMap(projectRecord),
    {
      type: 'notice',
      level: 'warn',
      code: REPLAY_NOTICE_CODES.outcomeUnknown,
      message: '会话日志不记录运行结局：这里的收尾说的是重放本身，不是当时那次运行。',
    },
    {
      type: 'run.finished',
      status: 'ok',
      usage: {
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        turns: records.length,
        wallMs: 0,
      },
    },
  ];
}
