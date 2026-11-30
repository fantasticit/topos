/**
 * 模型历史投影：把一段会话日志重建成"当时发给模型的消息序列"。
 *
 * design §7 的那句话——**上下文日志的投影函数**——在这里落成代码。fork、resume、
 * 重放、评测、遥测全部调用同一个函数，因此不会各自漂移出不同的历史。
 *
 * 两条性质是刻意的：
 *  - **纯函数**：只吃已落盘的记录，不碰任何进程内状态。进程重启后重新读盘投影，
 *    结果逐条相同（这正是 spec「进程重启后历史不丢失」的验收点）。
 *  - **每种模型可见事件都必须有一条投影规则**：规则从 `model-visible.ts` 的注册表取，
 *    而那张表**没有投影器就注册不进来**。此前这条由 `Record<ModelVisibleEventType, …>`
 *    的键穷举在编译期保证，改成注册表之后由装配期保证 + 一条静态扫描的跳闸用例补位
 *    （`topos-pluggable-core` D1）。
 *
 * **出身戳仍然只在这里盖**（D2）：投影器交出的是纯数据 `Projection`，`PROVENANCE`
 * 一步都没往外走。扩展因此造不出合法的 `ModelMessage`。
 */
import { filterHistoryRecords } from './history-revision.js';
import type { StoredRecord } from '../store/types.js';
import { applyViewCommit, type ViewDraft } from './apply-view.js';
import { validateViewCommit, isInheritedView } from './view-commit.js';
import { canonicalSessionEventDigest } from './projection-materialization.js';
import {
  isUnrebasedForkReceipt,
  validateToolOutputReceipts,
  type ToolOutputReceipt,
} from './tool-output-receipts.js';

import { projectionKeyOf, type Projection } from './model-visible.js';
import { matchesAudience, projectionFor, legacyViewBarrierOf } from './source-projection.js';
import { PROVENANCE, digestOf, mintMessage } from './provenance.js';
import { inspectProjectionMaterialization } from './projection-materialization.js';
import type {
  ModelContentBlock,
  ModelMessage,
  ModelRole,
  SessionEvent,
  SessionId,
} from './types.js';

export interface ModelHistory {
  readonly viewSeq?: number;
  readonly coverage?: ReadonlyMap<number, readonly number[]>;
  readonly sourceVisibility?: ReadonlyMap<number, import('./view-types.js').SourceVisibility>;
  readonly sessionId: SessionId;
  readonly messages: readonly ModelMessage[];
  /** 投影截止到的日志序号；空流为 0。 */
  readonly throughSeq: number;
}

export interface DeriveOptions {
  /** 只投影到该序号为止，用于重放某一时刻的历史与会话派生。 */
  readonly upToSeq?: number;
  /** 当前模型请求的受众属性；用于隔离同一会话内的并发快照。 */
  readonly audience?: Readonly<Record<string, string>>;
}

/** 投影过程中的可变草稿。系统提示词单独放，因为它永远排在最前且会被后来者顶替。 */
interface Draft extends ViewDraft {
  system: ModelMessage | undefined;
  /** 按投影顺序存放；命名槽替换按序号删除，不反复扫描其余历史。 */
  messages: Map<number, ModelMessage>;
  /** 命名槽当前那条消息的日志序号；消息本身仍只存在 `messages` 一份。 */
  slots: Map<string, number>;
  /** 尚未收到结果的工具调用。用户消息在它清空前不得进入模型历史。 */
  pendingToolCalls: Set<string>;
  /** 工具事务期间到达的普通消息；按原日志顺序延后到事务闭合之后。 */
  deferred: Array<{ projection: Projection; key: string; ctx: ProjectionContext }>;
}

interface ProjectionContext {
  readonly sessionId: SessionId;
  readonly seq: number;
}

/** 造一条消息并盖上出身戳。**投影之外没有第二处调用 `mintMessage`**。 */
function build(
  ctx: ProjectionContext,
  sourceType: string,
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

/**
 * 把一份投影产物落进草稿。**三支各自对应一种真实形态，不合并**：
 *
 *  - `system`：后装配的顶替先前的——提示词热重载后，模型看到的就是最新那份；
 *  - `message`：追加；
 *  - `replace`：**摘要落在幸存者之前，不是追加到末尾**。它顶掉的是一段前缀，因此
 *    它就站在那段前缀的位置上。追加到末尾会让模型先读到最近一轮、再读到一句
 *    「以下是此前对话的摘要」——时序当场倒置。摘要事件的序号比幸存者大，所以
 *    「按序号排」在这里恰恰是错的：序号是**记录时刻**，而摘要代表的是**被它顶掉
 *    的那段时间**。系统提示词不在 `messages` 里，因此天然不受影响。
 */
function removeSlotMessage(draft: Draft, seq: number): void {
  if (draft.messages.get(seq)?.origin.sourceType !== 'session.view-commit') {
    draft.messages.delete(seq);
  }
}

function apply(projection: Projection, key: string, ctx: ProjectionContext, draft: Draft): void {
  if (!draft.sourceVisibility.has(ctx.seq)) {
    draft.sourceVisibility.set(ctx.seq, { digest: '', representation: 'original', viewSeq: 0 });
  }
  if (projection.kind === 'system') {
    draft.system = build(ctx, key, 'system', projection.content);
    return;
  }
  if (projection.role === 'user' && draft.pendingToolCalls.size > 0) {
    draft.deferred.push({ projection, key, ctx });
    return;
  }
  if (projection.kind === 'replace') {
    const message = build(ctx, key, projection.role, projection.content);
    for (const [seq, state] of draft.sourceVisibility) {
      if (seq <= projection.replacesThroughSeq) {
        draft.sourceVisibility.set(seq, {
          ...state,
          representation: 'summarized',
          viewSeq: ctx.seq,
        });
      }
    }
    const survivors = [...draft.messages].filter(([seq]) => seq > projection.replacesThroughSeq);
    // 摘要站在幸存历史之前；不能按日志序号重排。
    draft.messages = new Map([[ctx.seq, message], ...survivors]);
    for (const [slot, seq] of draft.slots) {
      if (seq <= projection.replacesThroughSeq) {
        draft.slots.delete(slot);
      }
    }
    return;
  }
  if (projection.kind === 'slot') {
    const previous = draft.slots.get(projection.slot);
    if (previous !== undefined) {
      removeSlotMessage(draft, previous);
      const prior = draft.sourceVisibility.get(previous);
      if (prior) {
        draft.sourceVisibility.set(previous, { ...prior, representation: 'superseded' });
      }
      draft.slots.delete(projection.slot);
    }
    if (projection.content.length > 0) {
      draft.messages.set(ctx.seq, build(ctx, key, projection.role, projection.content));
      draft.slots.set(projection.slot, ctx.seq);
    }
    return;
  }
  const message = build(ctx, key, projection.role, projection.content);
  draft.messages.set(ctx.seq, message);
  for (const block of projection.content) {
    if (block.kind === 'tool_use') {
      draft.pendingToolCalls.add(block.callId);
    } else if (block.kind === 'tool_result') {
      draft.pendingToolCalls.delete(block.callId);
    }
  }
  if (projection.role === 'tool' && draft.pendingToolCalls.size === 0) {
    const ready = draft.deferred.splice(0);
    for (const deferred of ready) {
      apply(deferred.projection, deferred.key, deferred.ctx, draft);
    }
  }
}

/** 最终在场必须由最终投影证明，待闭合事务中延后的消息不能冒充在场。 */
function reconcileVisibility(draft: Draft, messages: readonly ModelMessage[]): void {
  const resident = new Set(
    messages.flatMap((message) => draft.coverage.get(message.origin.seq) ?? [message.origin.seq]),
  );
  for (const [seq, state] of draft.sourceVisibility) {
    if (
      (state.representation === 'original' || state.representation === 'equivalent') &&
      !resident.has(seq)
    ) {
      draft.sourceVisibility.set(seq, { ...state, representation: 'hidden' });
    }
  }
}

function applyToolReceipts(
  draft: Draft,
  receipts: ReadonlyMap<number, ToolOutputReceipt>,
  sessionId: string,
): void {
  for (const [seq, receipt] of receipts) {
    const message = draft.messages.get(seq);
    if (draft.restored.has(seq)) {
      continue;
    }
    if (message === undefined || message.origin.sourceType !== 'tool.result') {
      continue;
    }
    const content = message.content.map((block) =>
      block.kind === 'tool_result' ? { ...block, output: receipt.output } : block,
    );
    draft.messages.set(seq, build({ sessionId, seq }, 'tool.result', message.role, content));
    const state = draft.sourceVisibility.get(seq);
    if (state) {
      draft.sourceVisibility.set(seq, { ...state, representation: 'partial' });
    }
  }
}

function applyRecordedView(
  record: StoredRecord<Extract<SessionEvent, { type: 'session.view-commit' }>>,
  visibleRecords: readonly StoredRecord<SessionEvent>[],
  legacyBarrier: number,
  options: DeriveOptions,
  sessionId: string,
  draft: Draft,
): number {
  const event = record.value;
  const active =
    event.version === 1 && event.sourceSessionId === sessionId && record.seq > legacyBarrier;
  if (active && !isInheritedView(record, visibleRecords) && matchesAudience(event, options)) {
    const prefix = visibleRecords.filter(({ seq }) => seq < record.seq);
    validateViewCommit(event, prefix, sessionId, {
      sessionId,
      messages: [...draft.messages.values()],
      throughSeq: record.seq - 1,
      sourceVisibility: draft.sourceVisibility,
      coverage: draft.coverage,
    });
    // 恢复顺序来自同一投影器的原始视图，包含工具期间消息延后的实际顺序。
    const originalOrder = event.edits.some((edit) => edit.kind === 'restore')
      ? deriveMessages(
          sessionId,
          prefix.filter(
            ({ value }) =>
              value.type !== 'session.view-commit' && value.type !== 'session.tool-output-receipts',
          ),
          options,
        ).messages
      : undefined;
    applyViewCommit(
      event,
      record.seq,
      prefix,
      draft,
      (seq, type, role, content) => build({ sessionId, seq }, type, role, content),
      originalOrder,
    );
    return event.edits.some((edit) => edit.kind !== 'map') ? record.seq : 0;
  }
  return 0;
}

/**
 * 从一段日志记录投影出模型历史。
 *
 * 记账事件（`session.*`）与**没有登记投影规则的扩展事件**都被直接跳过——日志里有、
 * 模型看不到是允许的；反过来"模型看得到、日志里没有"才是 `invariant.ts` 要拦的事。
 */
export function deriveMessages(
  sessionId: SessionId,
  records: readonly StoredRecord<SessionEvent>[],
  options: DeriveOptions = {},
): ModelHistory {
  const limit = options.upToSeq ?? Number.POSITIVE_INFINITY;
  const draft: Draft = {
    system: undefined,
    messages: new Map(),
    slots: new Map(),
    pendingToolCalls: new Set(),
    deferred: [],
    sourceVisibility: new Map(),
    coverage: new Map(),
    restored: new Set(),
  };
  let throughSeq = 0;
  const receipts = new Map<number, ToolOutputReceipt>();
  const visibleRecords = filterHistoryRecords(records.filter((record) => record.seq <= limit));
  const materialized = inspectProjectionMaterialization(visibleRecords);
  let viewSeq = 0;
  const legacyBarrier = legacyViewBarrierOf(visibleRecords, options);

  for (const record of visibleRecords) {
    if (record.seq > limit) {
      break;
    }
    throughSeq = record.seq;
    if (record.value.type === 'session.tool-output-receipts') {
      const event = record.value;
      if (
        event.version === 1 &&
        event.sourceSessionId === sessionId &&
        !isUnrebasedForkReceipt(record, visibleRecords) &&
        matchesAudience(event, options)
      ) {
        validateToolOutputReceipts(
          event,
          visibleRecords.filter(({ seq }) => seq < record.seq),
          sessionId,
        );
        for (const receipt of event.receipts) {
          receipts.set(receipt.targetSeq, receipt);
          draft.restored.delete(receipt.targetSeq);
        }
      }
      continue;
    }
    if (record.value.type === 'session.view-commit') {
      viewSeq = Math.max(
        viewSeq,
        applyRecordedView(
          { seq: record.seq, value: record.value },
          visibleRecords,
          legacyBarrier,
          options,
          sessionId,
          draft,
        ),
      );
      continue;
    }
    const key = projectionKeyOf(record.value);
    const persistent = materialized.modelByTarget.get(record.seq);
    /*
     * **两种"这一条不进模型历史"，走同一条出口**：
     *
     *  1. 压根没登记投影规则（`projector === undefined`）——记账事件与不认识的扩展事件；
     *  2. 登记了，但这一次投出来的东西**凭空拼接**，被守卫降级
     *     （`guardModelVisibleProjector` 返回 `undefined`，见 `model-visible.ts`）。
     *
     * 第 2 种若在这里被当成一份投影塞进去，`apply` 会 `build()` 出一条带出身戳的
     * **空消息**——那不是"跳过"，那是在模型历史里留下一条谁也解释不了的空白。
     */
    const projection = projectionFor(record.value, persistent);
    if (projection !== undefined && matchesAudience(projection, options)) {
      if (projection.kind === 'replace') {
        receipts.clear();
      }
      draft.sourceVisibility.set(record.seq, {
        digest: canonicalSessionEventDigest(record.value),
        representation: 'original',
        viewSeq: 0,
      });
      apply(projection, key, { sessionId, seq: record.seq }, draft);
    }
  }

  applyToolReceipts(draft, receipts, sessionId);
  const projected = [...draft.messages.values()];
  const messages = draft.system === undefined ? projected : [draft.system, ...projected];
  reconcileVisibility(draft, messages);
  return {
    sessionId,
    messages,
    throughSeq,
    viewSeq,
    sourceVisibility: draft.sourceVisibility,
    coverage: draft.coverage,
  };
}

/**
 * 日志里**最后一次遮蔽**到的序号；没有任何遮蔽即 0。
 *
 * ## 它替换掉的是一处能力块之间的类型硬编码
 *
 * 「这条注入现在还看得见吗」是每一个做**幂等注入**的能力块都要问的问题。此前两个做
 * 幂等注入的能力块各写了一遍同样的循环，两遍都按**第三个能力块的事件类型**判断遮蔽——
 * 那把两个互不相干的能力块钉死在第三个能力块身上。它们改问这个函数之后，插件包之间
 * 因此没有任何一条边。
 *
 * 判据的**真实形态**从来不是"有没有那种事件"，而是"投影里有没有一条 `replace`"——
 * 而 `replace` 是 core 自己的投影形态（见 `apply`），不是任何能力块的。所以这个问题
 * 归 core 回答：谁遮蔽的、叫什么名字，问的人不需要知道。
 *
 * 各类视图与快照都复用本函数；它们既不认识压缩事件名，也不会把其他受众的
 * 受限替换误判为自己的遮蔽边界。
 *
 * **纯函数**，与 `deriveMessages` 同一条纪律：只吃已落盘的记录，投影器本身也必须是纯的。
 */
export function maskBoundaryOf(
  records: readonly StoredRecord<SessionEvent>[],
  audience?: Readonly<Record<string, string>>,
): number {
  let boundary = 0;
  // 与 `deriveMessages` 同一份判定来源：扩展事件写入时内联封存的模型判定优先于在线投影器。
  const persistent = inspectProjectionMaterialization(records);
  for (const record of records) {
    const decision = persistent.modelByTarget.get(record.seq);
    const projection = projectionFor(record.value, decision);
    const options = audience === undefined ? {} : { audience };
    if (projection?.kind === 'replace' && matchesAudience(projection, options)) {
      boundary = Math.max(boundary, projection.replacesThroughSeq);
    }
  }
  return boundary;
}
