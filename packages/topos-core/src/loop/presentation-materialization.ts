import {
  MATERIALIZATION_PENDING_NOTICE_CODE,
  MATERIALIZATION_RECOVERED_NOTICE_CODE,
  TOOL_PRESENTATION_COMPLETED_TYPE,
  TOOL_PRESENTATION_PENDING_TYPE,
  TOOL_PRESENTATION_RECEIPT_TYPE,
  toolPresentationCompletedPendingSeqOf,
  toolPresentationReceiptPayload,
  type PendingToolPresentation,
  type ToolUiPresentation,
} from '../protocol/tool-presentation.js';
import { digestOf } from '../session/provenance.js';
import { canonicalSessionEventDigest } from '../session/projection-materialization.js';
import { inspectPresentationMaterialization } from '../session/presentation-materialization.js';
import type { SessionEvent, ToolCallRecord } from '../session/types.js';
import type { SessionLog } from '../session/log.js';
import type { AgentEvent } from '../protocol/events.js';
import type { StoredRecord } from '../store/types.js';

import type { RunState } from './state.js';

interface OwnedPresentation {
  readonly owner: string;
  readonly uiPresentation: ToolUiPresentation;
}

function presentationsOf(state: RunState): ReadonlyMap<string, OwnedPresentation> {
  return new Map(
    (state.options.tools ?? []).flatMap((tool) =>
      tool.uiPresentation === undefined
        ? []
        : [
            [
              tool.name,
              { owner: tool.owner ?? 'topos.runtime', uiPresentation: tool.uiPresentation },
            ] as const,
          ],
    ),
  );
}

function completionEvents(
  calls: readonly PendingToolPresentation[],
  targetSeq: number,
  targetDigest: string,
  pendingSeq: number,
): readonly SessionEvent[] {
  const receipts: SessionEvent[] = calls.map((call) => ({
    type: 'extension',
    extType: TOOL_PRESENTATION_RECEIPT_TYPE,
    payload: toolPresentationReceiptPayload({
      callId: call.callId,
      toolName: call.toolName,
      owner: call.owner,
      uiPresentation: call.uiPresentation,
      descriptorDigest: call.descriptorDigest,
      targetSeq,
      targetDigest,
    }),
  }));
  return [
    ...receipts,
    {
      type: 'extension',
      extType: TOOL_PRESENTATION_COMPLETED_TYPE,
      payload: { type: TOOL_PRESENTATION_COMPLETED_TYPE, pendingSeq },
    },
  ];
}

export interface ToolPresentationRecoveryOptions {
  readonly log: SessionLog;
  readonly events?: ((event: AgentEvent) => void) | undefined;
}

export type ToolPresentationMaterializationStatus = 'none' | 'pending' | 'recovered' | 'conflict';

export interface ToolPresentationMaterializationSnapshot {
  readonly status: ToolPresentationMaterializationStatus;
  readonly completedBatches: readonly (readonly StoredRecord<SessionEvent>[])[];
}

function materializationStatusOf(
  state: ReturnType<typeof inspectPresentationMaterialization>,
  completedBatchCount: number,
): ToolPresentationMaterializationStatus {
  if (state.conflicts.length > 0) {
    return 'conflict';
  }
  if (state.unresolved.length > 0) {
    return 'pending';
  }
  return completedBatchCount > 0 ? 'recovered' : 'none';
}

/** attach 握手从持久日志重核状态，并取出可安全重投影的完整完成批次。 */
export function toolPresentationMaterializationSnapshot(
  records: readonly StoredRecord<SessionEvent>[],
): ToolPresentationMaterializationSnapshot {
  const state = inspectPresentationMaterialization(records);
  const completedBatches = [...state.completed].flatMap((pendingSeq) => {
    const completed = records.find(
      (record) =>
        record.value.type === 'extension' &&
        record.value.extType === TOOL_PRESENTATION_COMPLETED_TYPE &&
        toolPresentationCompletedPendingSeqOf(record.value.payload) === pendingSeq,
    );
    return completed === undefined
      ? []
      : [records.filter((record) => record.seq >= pendingSeq - 1 && record.seq <= completed.seq)];
  });
  const status = materializationStatusOf(state, completedBatches.length);
  return { status, completedBatches };
}

/**
 * 从日志中封存的 descriptor 补齐上次第二阶段失败留下的展示回执。
 *
 * 这是会话恢复能力，不属于某一次模型运行：Host attach 与 CLI open/replay 都会直接调用；
 * 循环入口只保留为最后一道防线。
 */
export async function recoverPendingToolPresentations(
  options: ToolPresentationRecoveryOptions,
): Promise<boolean> {
  const records = await options.log.records();
  const materialization = inspectPresentationMaterialization(records);
  if (materialization.conflicts.length > 0) {
    throw new Error('PROJECTION_MATERIALIZATION_CONFLICT');
  }
  let recovered = false;
  for (const { record, pending, source } of materialization.unresolved) {
    if (source.value.type !== 'assistant.message') {
      throw new Error('PROJECTION_MATERIALIZATION_CONFLICT');
    }
    await options.log.completeStaged(
      [source, record],
      completionEvents(pending.calls, source.seq, pending.targetDigest, record.seq),
    );
    recovered = true;
  }
  if (recovered) {
    options.events?.({
      type: 'notice',
      level: 'info',
      code: MATERIALIZATION_RECOVERED_NOTICE_CODE,
      message: '会话记录的展示信息已恢复完成。',
    });
  }
  return recovered;
}

/** 在任何新模型请求之前保留同一恢复闸，防止未经过宿主 attach 的调用方越过 pending。 */
export async function recoverToolPresentationReceipts(state: RunState): Promise<void> {
  await recoverPendingToolPresentations({
    log: state.options.log,
    ...(state.options.events === undefined ? {} : { events: state.options.events }),
  });
}

/** 原 assistant.message 与它的展示回执全部落定后才发布给 live subscriber。 */
export async function appendPresentedAssistantMessage(
  state: RunState,
  message: SessionEvent,
  toolCalls: readonly ToolCallRecord[],
): Promise<void> {
  const presentations = presentationsOf(state);
  const calls = toolCalls.flatMap((call): readonly PendingToolPresentation[] => {
    const owned = presentations.get(call.name);
    if (owned === undefined) {
      return [];
    }
    const descriptorDigest = digestOf({
      owner: owned.owner,
      toolName: call.name,
      uiPresentation: owned.uiPresentation,
    });
    return [
      {
        callId: call.callId,
        toolName: call.name,
        owner: owned.owner,
        uiPresentation: owned.uiPresentation,
        descriptorDigest,
      },
    ];
  });
  if (calls.length === 0) {
    await state.options.log.append([message]);
    return;
  }
  const targetDigest = canonicalSessionEventDigest(message);
  try {
    await state.options.log.appendStaged(
      [
        message,
        {
          type: 'extension',
          extType: TOOL_PRESENTATION_PENDING_TYPE,
          payload: { type: TOOL_PRESENTATION_PENDING_TYPE, targetDigest, calls },
        },
      ],
      (range) => completionEvents(calls, range.from, targetDigest, range.from + 1),
    );
  } catch (error: unknown) {
    const materialization = inspectPresentationMaterialization(await state.options.log.records());
    if (materialization.unresolved.length > 0) {
      state.options.events?.({
        type: 'notice',
        level: 'warn',
        code: MATERIALIZATION_PENDING_NOTICE_CODE,
        message: '这条会话记录仍在恢复展示信息；恢复完成前不会显示或继续处理。',
      });
    }
    throw error;
  }
}
