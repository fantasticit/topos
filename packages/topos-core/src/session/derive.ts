/**
 * 模型历史投影：把一段会话日志重建成"当时发给模型的消息序列"。
 *
 * design §7 的那句话——**记忆 = 日志的投影函数**——在这里落成代码。fork、resume、
 * 重放、评测、遥测全部调用同一个函数，因此不会各自漂移出不同的历史。
 *
 * 两条性质是刻意的：
 *  - **纯函数**：只吃已落盘的记录，不碰任何进程内状态。进程重启后重新读盘投影，
 *    结果逐条相同（这正是 spec「进程重启后历史不丢失」的验收点）。
 *  - **投影表必须覆盖全部模型可见事件类型**：`PROJECTORS` 声明成
 *    `Record<ModelVisibleEventType, …>`，少一条规则就是编译错误。
 *    "新增一种模型可见输入 = 新增一个会话事件"这条推论由此变成机器检查。
 */
import type { StoredRecord } from '../store/types.js';

import { PROVENANCE, digestOf, mintMessage } from './provenance.js';
import type {
  MessageAttachment,
  ModelContentBlock,
  ModelMessage,
  ModelRole,
  ModelVisibleEvent,
  ModelVisibleEventType,
  SessionEvent,
  SessionId,
} from './types.js';
import { isModelVisible } from './types.js';

export interface ModelHistory {
  readonly sessionId: SessionId;
  readonly messages: readonly ModelMessage[];
  /** 投影截止到的日志序号；空流为 0。 */
  readonly throughSeq: number;
}

export interface DeriveOptions {
  /** 只投影到该序号为止，用于重放某一时刻的历史与会话派生。 */
  readonly upToSeq?: number;
}

/** 投影过程中的可变草稿。系统提示词单独放，因为它永远排在最前且会被后来者顶替。 */
interface Draft {
  system: ModelMessage | undefined;
  messages: ModelMessage[];
}

interface ProjectionContext {
  readonly sessionId: SessionId;
  readonly seq: number;
}

function text(value: string): ModelContentBlock {
  return { kind: 'text', text: value };
}

function attachmentBlocks(
  attachments: readonly MessageAttachment[] | undefined,
): ModelContentBlock[] {
  return (attachments ?? []).map((attachment) =>
    attachment.mediaType === undefined
      ? { kind: 'blob', locator: attachment.locator }
      : { kind: 'blob', locator: attachment.locator, mediaType: attachment.mediaType },
  );
}

/** 造一条消息并盖上出身戳。**投影之外没有第二处调用 `mintMessage`**。 */
function build(
  ctx: ProjectionContext,
  sourceType: ModelVisibleEventType,
  role: ModelRole,
  content: readonly ModelContentBlock[],
): ModelMessage {
  const message: ModelMessage = {
    role,
    content,
    origin: {
      sessionId: ctx.sessionId,
      seq: ctx.seq,
      sourceType,
      digest: digestOf({ role, content }),
    },
    [PROVENANCE]: true,
  };
  return mintMessage(message);
}

type Projector<K extends ModelVisibleEventType> = (
  event: Extract<ModelVisibleEvent, { type: K }>,
  ctx: ProjectionContext,
  draft: Draft,
) => void;

/**
 * 投影规则表。键必须穷举 `ModelVisibleEventType`——漏一个就编译不过，
 * 多一个（写错事件名）同样编译不过。
 */
const PROJECTORS: { [K in ModelVisibleEventType]: Projector<K> } = {
  'system.prompt': (event, ctx, draft) => {
    // 后装配的顶替先前的：提示词热重载后，模型看到的就是最新那份。
    draft.system = build(ctx, 'system.prompt', 'system', [text(event.text)]);
  },

  'user.message': (event, ctx, draft) => {
    draft.messages.push(
      build(ctx, 'user.message', 'user', [
        text(event.text),
        ...attachmentBlocks(event.attachments),
      ]),
    );
  },

  'assistant.message': (event, ctx, draft) => {
    const content: ModelContentBlock[] = [];
    if (event.text !== undefined && event.text !== '') {
      content.push(text(event.text));
    }
    for (const call of event.toolCalls ?? []) {
      content.push(
        call.input === undefined
          ? { kind: 'tool_use', callId: call.callId, name: call.name }
          : { kind: 'tool_use', callId: call.callId, name: call.name, input: call.input },
      );
    }
    draft.messages.push(build(ctx, 'assistant.message', 'assistant', content));
  },

  'tool.result': (event, ctx, draft) => {
    const block: ModelContentBlock =
      event.isError === undefined
        ? { kind: 'tool_result', callId: event.callId, output: event.output }
        : {
            kind: 'tool_result',
            callId: event.callId,
            output: event.output,
            isError: event.isError,
          };
    draft.messages.push(build(ctx, 'tool.result', 'tool', [block]));
  },

  'memory.injected': (event, ctx, draft) => {
    draft.messages.push(build(ctx, 'memory.injected', 'user', [text(event.text)]));
  },

  'work.injected': (event, ctx, draft) => {
    draft.messages.push(build(ctx, 'work.injected', 'user', [text(event.text)]));
  },

  'subagent.report': (event, ctx, draft) => {
    // 与记忆注入、工作项注入同规矩：**全文来自事件**，这里只做搬运。
    draft.messages.push(build(ctx, 'subagent.report', 'user', [text(event.text)]));
  },

  'compaction.summary': (event, ctx, draft) => {
    // 压缩顶掉它覆盖的那一段；系统提示词不在 messages 里，因此天然不受影响。
    const survivors = draft.messages.filter(
      (message) => message.origin.seq > event.replacesThroughSeq,
    );
    // **摘要落在幸存者之前，不是追加到末尾。** 它顶掉的是一段前缀，因此它就站在
    // 那段前缀的位置上。追加到末尾会让模型先读到最近一轮、再读到一句「以下是此前
    // 对话的摘要」——时序当场倒置。摘要事件的序号比幸存者大，所以「按序号排」在
    // 这里恰恰是错的：序号是**记录时刻**，而摘要代表的是**被它顶掉的那段时间**。
    draft.messages = [
      build(ctx, 'compaction.summary', 'user', [text(event.summary)]),
      ...survivors,
    ];
  },
};

/** 表的键已被类型穷举，这里的擦除是安全的：不存在取不到规则的分支。 */
type ErasedProjector = (event: ModelVisibleEvent, ctx: ProjectionContext, draft: Draft) => void;

function project(event: ModelVisibleEvent, ctx: ProjectionContext, draft: Draft): void {
  (PROJECTORS[event.type] as ErasedProjector)(event, ctx, draft);
}

/**
 * 从一段日志记录投影出模型历史。
 *
 * 记账事件（`session.*`）被直接跳过——日志里有、模型看不到是允许的；
 * 反过来"模型看得到、日志里没有"才是 `invariant.ts` 要拦的事。
 */
export function deriveMessages(
  sessionId: SessionId,
  records: readonly StoredRecord<SessionEvent>[],
  options: DeriveOptions = {},
): ModelHistory {
  const limit = options.upToSeq ?? Number.POSITIVE_INFINITY;
  const draft: Draft = { system: undefined, messages: [] };
  let throughSeq = 0;

  for (const record of records) {
    if (record.seq > limit) {
      break;
    }
    throughSeq = record.seq;
    if (isModelVisible(record.value)) {
      project(record.value, { sessionId, seq: record.seq }, draft);
    }
  }

  const messages = draft.system === undefined ? draft.messages : [draft.system, ...draft.messages];
  return { sessionId, messages, throughSeq };
}
