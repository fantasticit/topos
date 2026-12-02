/**
 * **按轮执行时交给引擎的历史**：引擎只在会话的某几轮被点名，中间那几轮是主模型（或另一个引擎）答的，
 * 原生会话不知道。每一轮都按会话记录补上它还没见过的那段。
 *
 * - 原生会话能续接（`resumed`），且投递游标属于这个原生会话：只送游标之后、**本轮问题之前**的消息，
 *   并跳过紧跟游标的那几条回复——游标停在引擎上一轮的问题上，紧接着的回复是引擎自己说的，原生会话里
 *   本来就有。这样剩下的只是别人答的那几轮，不会把引擎自己的问答重复送一遍。
 * - 新建原生会话（首轮、续接失败、压缩后作废、人格变了）：本轮问题之前的整段历史按快照重建。
 * - 本轮问题本身就是 `instruction`，不进 `messages`。
 * - 投递后游标前移到本轮问题（`throughSeq`）；没有可补的就只送这一句，与从前一样。
 */
import type { SessionEvent } from '@topos/core';

import {
  buildContextPacket,
  type ContextPacket,
  type ConversationRecord,
  type SessionContinuity,
} from '../context-packet.js';
import type { ExternalTask, TaskInstruction } from '../task-types.js';

function questionIndex(records: readonly ConversationRecord[], inputId: string | undefined) {
  for (let index = records.length - 1; index >= 0; index -= 1) {
    const value = records[index]!.value;
    if (value.type === 'user.message' && (inputId === undefined || value.inputId === inputId)) {
      return index;
    }
  }
  return -1;
}

/** 跳过紧跟游标的那几条回复（引擎上一轮自己的答复），从下一句用户消息开始。 */
function afterOwnReply(records: readonly ConversationRecord[]): readonly ConversationRecord[] {
  const next = records.findIndex(({ value }) => value.type === 'user.message');
  return next === -1 ? [] : records.slice(next);
}

function resumable(task: ExternalTask, continuity: SessionContinuity) {
  const state = task.contextDelivery;
  return continuity === 'resumed' &&
    state !== undefined &&
    !state.invalidated &&
    state.providerSessionId !== undefined &&
    state.providerSessionId === task.providerSessionId
    ? state
    : undefined;
}

/**
 * 平台为这一句收齐的上下文片段放在投递包最前面，正文原样、不加包装句。只进这一轮的投递包：不进
 * 系统指令，也不参与原生会话续接判定，内容每轮变化不会让原生会话重建。
 */
function withTurnContext(context: TaskInstruction['context'], prompt: string): string {
  const texts = (context ?? []).map((fragment) => fragment.text);
  return texts.length === 0 ? prompt : [...texts, prompt].join('\n\n');
}

export function engineContextPacket(
  records: readonly { readonly seq: number; readonly value: SessionEvent }[],
  task: ExternalTask,
  instruction: string,
  continuity: SessionContinuity,
): ContextPacket {
  const question = questionIndex(records, task.current?.inputId);
  const before = question === -1 ? records : records.slice(0, question);
  const state = resumable(task, continuity);
  const pending =
    state === undefined
      ? before
      : afterOwnReply(before.filter(({ seq }) => seq > state.throughSeq));
  const packet = buildContextPacket(
    pending,
    instruction,
    state === undefined
      ? undefined
      : { generation: state.generation, delivered: [], throughSeq: 0 },
    state === undefined ? 'fresh' : 'resumed',
    undefined,
    task.persona?.name,
  );
  const throughSeq = records[question]?.seq ?? records.at(-1)?.seq ?? 0;
  const prompt = withTurnContext(task.current?.context, packet.prompt);
  return {
    ...packet,
    prompt,
    characters: prompt.length,
    bytes: Buffer.byteLength(prompt, 'utf8'),
    generation: state?.generation ?? (task.contextDelivery?.generation ?? 0) + 1,
    throughSeq,
  };
}
