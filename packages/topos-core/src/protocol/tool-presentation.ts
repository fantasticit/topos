import { UNKNOWN_EVENT_TYPE, unknownAgentEvent, type UnknownAgentEvent } from './events.js';

/** 通用展示物化回执走扩展事件逃生舱，不改冻结的 v1 工具事件。 */
export const TOOL_PRESENTATION_RECEIPT_TYPE = 'topos.presentation.materialized';
export const TOOL_PRESENTATION_PENDING_TYPE = 'topos.presentation.pending';
export const TOOL_PRESENTATION_COMPLETED_TYPE = 'topos.presentation.completed';
export const MATERIALIZATION_PENDING_NOTICE_CODE = 'topos.materialization-pending';
export const MATERIALIZATION_RECOVERED_NOTICE_CODE = 'topos.materialization-recovered';
export const MATERIALIZATION_RECOVERY_FAILED_NOTICE_CODE = 'topos.materialization-recovery-failed';

/**
 * 工具调用摘要的**声明式规格**（G2 / U4）：从入参的哪几个顶层键取「这次对什么下手」。
 *
 * 回执在 `tool.pending` 首帧发出、入参还没到，因此回执里封存的是规格而不是结果串；
 * 摘要由 `toolSubjectOf` 从已记录的入参算出，owner 缺席时回放照样能重算。
 */
export interface ToolSummarySpec {
  readonly from: 'input';
  /** 1–4 个顶层键，按顺序取首个非空字符串。 */
  readonly fields: readonly [string, ...string[]];
}

export interface ToolUiPresentation {
  readonly title: string;
  readonly tone: string;
  readonly icon: string;
  /** 缺席 = 不出摘要；进 `descriptorDigest`，随回执封存。 */
  readonly summary?: ToolSummarySpec | undefined;
}

export const TOOL_SUBJECT_MAX_FIELDS = 4;
/** 摘要一行的缺省上限；App 与 CLI 未另给上限时都用它。 */
export const TOOL_SUBJECT_LIMIT = 80;

export interface ToolPresentationReceipt {
  readonly callId: string;
  readonly uiPresentation: ToolUiPresentation;
  readonly toolName?: string | undefined;
  readonly owner?: string | undefined;
  readonly descriptorDigest?: string | undefined;
  /** 回放信封中的真实运行归属；缺席时沿用外层帧。 */
  readonly runId?: string | undefined;
  /** 持久回执绑定的原会话事实序号；实时回执不带。 */
  readonly targetSeq?: number | undefined;
  /** 原会话事实的规范化摘要；防止回执被接到另一条同序号记录。 */
  readonly targetDigest?: string | undefined;
}

export interface PendingToolPresentation {
  readonly callId: string;
  readonly toolName: string;
  readonly owner: string;
  readonly uiPresentation: ToolUiPresentation;
  readonly descriptorDigest: string;
}

export interface ToolPresentationPending {
  readonly targetDigest: string;
  readonly calls: readonly PendingToolPresentation[];
}

function receiptPayload(receipt: ToolPresentationReceipt): Readonly<Record<string, unknown>> {
  return { type: TOOL_PRESENTATION_RECEIPT_TYPE, ...receipt };
}

/** 实时帧只发布回执，不把字段塞进 `tool.started/finished`。 */
export function toolPresentationReceiptEvent(receipt: ToolPresentationReceipt): UnknownAgentEvent {
  return unknownAgentEvent(TOOL_PRESENTATION_RECEIPT_TYPE, receiptPayload(receipt));
}

function recordOf(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;
}

/** 防御性读取：不合法的规格整条丢弃，不影响回执其余的展示身份。 */
export function toolSubjectSpecOf(value: unknown): ToolSummarySpec | undefined {
  const spec = recordOf(value);
  const fields = spec?.fields;
  if (
    spec?.from !== 'input' ||
    !Array.isArray(fields) ||
    fields.length === 0 ||
    fields.length > TOOL_SUBJECT_MAX_FIELDS ||
    fields.some((field) => typeof field !== 'string' || field === '') ||
    new Set(fields).size !== fields.length
  ) {
    return undefined;
  }
  return { from: 'input', fields: [...(fields as string[])] as [string, ...string[]] };
}

function presentationOf(value: unknown): ToolUiPresentation | undefined {
  const ui = recordOf(value);
  if (
    ui === undefined ||
    typeof ui.title !== 'string' ||
    ui.title.trim() === '' ||
    typeof ui.tone !== 'string' ||
    typeof ui.icon !== 'string'
  ) {
    return undefined;
  }
  const summary = toolSubjectSpecOf(ui.summary);
  return {
    title: ui.title,
    tone: ui.tone,
    icon: ui.icon,
    ...(summary === undefined ? {} : { summary }),
  };
}

/**
 * 规格 + 已记录的入参 → 一行摘要。**App 与 CLI 共用这一个纯函数**。
 *
 * 取规格里首个非空字符串字段，去首尾空白、只留第一行、超过上限截断并以 `…` 收尾；
 * 一个都取不到就 `undefined`——编一个摘要比不给更糟。
 */
export function toolSubjectOf(
  spec: ToolSummarySpec,
  input: unknown,
  limit: number = TOOL_SUBJECT_LIMIT,
): string | undefined {
  const record = recordOf(input);
  if (record === undefined) {
    return undefined;
  }
  for (const field of spec.fields) {
    const value = record[field];
    const line = typeof value === 'string' ? (value.trim().split('\n')[0]?.trim() ?? '') : '';
    if (line !== '') {
      return line.length <= limit ? line : `${line.slice(0, limit - 1)}…`;
    }
  }
  return undefined;
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/** 会话 extension 与线上 `$unknown` 使用同一份防御性读取。 */
export function toolPresentationReceiptOf(value: unknown): ToolPresentationReceipt | undefined {
  const event = recordOf(value);
  if (event === undefined) {
    return undefined;
  }
  const payload =
    event.type === UNKNOWN_EVENT_TYPE && event.unknownType === TOOL_PRESENTATION_RECEIPT_TYPE
      ? event.payload
      : value;
  const receipt = recordOf(payload);
  if (receipt === undefined) {
    return undefined;
  }
  const uiPresentation = presentationOf(receipt.uiPresentation);
  if (
    receipt.type !== TOOL_PRESENTATION_RECEIPT_TYPE ||
    typeof receipt.callId !== 'string' ||
    receipt.callId === '' ||
    uiPresentation === undefined
  ) {
    return undefined;
  }
  return {
    callId: receipt.callId,
    uiPresentation,
    ...(nonEmptyString(receipt.toolName) === undefined
      ? {}
      : { toolName: receipt.toolName as string }),
    ...(nonEmptyString(receipt.owner) === undefined ? {} : { owner: receipt.owner as string }),
    ...(nonEmptyString(receipt.descriptorDigest) === undefined
      ? {}
      : { descriptorDigest: receipt.descriptorDigest as string }),
    ...(typeof receipt.runId === 'string' && receipt.runId !== '' ? { runId: receipt.runId } : {}),
    ...(typeof receipt.targetSeq === 'number' &&
    Number.isSafeInteger(receipt.targetSeq) &&
    receipt.targetSeq > 0
      ? { targetSeq: receipt.targetSeq }
      : {}),
    ...(typeof receipt.targetDigest === 'string' ? { targetDigest: receipt.targetDigest } : {}),
  };
}

/** pending 自身封存 owner 与 descriptor；恢复不得重新读取当前插件工具表。 */
export function toolPresentationPendingOf(value: unknown): ToolPresentationPending | undefined {
  const pending = recordOf(value);
  if (
    pending?.type !== TOOL_PRESENTATION_PENDING_TYPE ||
    nonEmptyString(pending.targetDigest) === undefined ||
    !Array.isArray(pending.calls)
  ) {
    return undefined;
  }
  const calls = pending.calls.flatMap((one): readonly PendingToolPresentation[] => {
    const call = recordOf(one);
    const uiPresentation = presentationOf(call?.uiPresentation);
    if (
      call === undefined ||
      nonEmptyString(call.callId) === undefined ||
      nonEmptyString(call.toolName) === undefined ||
      nonEmptyString(call.owner) === undefined ||
      nonEmptyString(call.descriptorDigest) === undefined ||
      uiPresentation === undefined
    ) {
      return [];
    }
    return nonEmptyString(call.callId) !== undefined &&
      nonEmptyString(call?.toolName) !== undefined &&
      nonEmptyString(call?.owner) !== undefined &&
      nonEmptyString(call?.descriptorDigest) !== undefined &&
      uiPresentation !== undefined
      ? [
          {
            callId: call.callId as string,
            toolName: call.toolName as string,
            owner: call.owner as string,
            uiPresentation,
            descriptorDigest: call.descriptorDigest as string,
          },
        ]
      : [];
  });
  return calls.length > 0 && calls.length === pending.calls.length
    ? { targetDigest: pending.targetDigest as string, calls }
    : undefined;
}

export function toolPresentationCompletedPendingSeqOf(value: unknown): number | undefined {
  const completed = recordOf(value);
  return completed?.type === TOOL_PRESENTATION_COMPLETED_TYPE &&
    typeof completed.pendingSeq === 'number' &&
    Number.isSafeInteger(completed.pendingSeq) &&
    completed.pendingSeq > 0
    ? completed.pendingSeq
    : undefined;
}

/** 写入会话 extension 时复用同一线上载荷。 */
export function toolPresentationReceiptPayload(
  receipt: ToolPresentationReceipt,
): Readonly<Record<string, unknown>> {
  return receiptPayload(receipt);
}
