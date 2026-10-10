/**
 * **一行工具调用由它的帧折出来**（`tool.pending` / `tool.started` / `tool.progress` / `tool.finished`）。
 *
 * 转录（App）与插件自己界面里的执行过程画同一类东西，折法也只能有一份：两处各写一遍，
 * 同一串帧在转录里与在卡里会长得不一样。纯函数，只依赖协议包，节点侧与浏览器侧都能用。
 */
import type { ProcessRowView } from './process-row.js';
import { toolDetailKindOf } from './process-names.js';
import { clampOutput } from './tool-output.js';
import { toolInputFieldsOf } from './tool-input.js';

/** 拒绝和取消是未执行的终态，不能以普通成功活动呈现。 */
export function toolOutcomeFields(
  event: Record<string, unknown>,
): Pick<ProcessRowView, 'status' | 'reason'> {
  if (event.type !== 'tool.finished') {
    return {};
  }
  const status = event.status === 'error' ? 'failed' : event.status;
  if (status !== 'failed' && status !== 'rejected' && status !== 'cancelled') {
    return {};
  }
  const error = event.error;
  const reason =
    error !== null && typeof error === 'object' && 'message' in error ? error.message : undefined;
  return { status, ...(typeof reason === 'string' ? { reason } : {}) };
}

/**
 * 一帧进度在送达之前被压缩过时，自报中间省掉了多少字符（`tool.progress` 的 `omitted`）。
 *
 * 转录的实时帧从不带它。要把一长串进度攒成一帧、隔着有大小上限的通道交给另一处去画的
 * 一方（例如插件卡片），只留头尾各一截，再用它说出省掉的字数——这里的截法只看头 140、尾 60
 * 与总长，因此折出来的那一行与逐帧折的逐字相同。
 */
function omittedOf(event: Record<string, unknown>): number {
  const omitted = event.omitted;
  return event.type === 'tool.progress' &&
    typeof omitted === 'number' &&
    Number.isSafeInteger(omitted) &&
    omitted > 0
    ? omitted
    : 0;
}

/** 折一帧之前那一行上已有的几格（转录行与卡上的行都满足）。 */
export type ToolRowPrevious = Pick<
  ProcessRowView,
  'preview' | 'previewOmitted' | 'summary' | 'argsText' | 'uiPresentation' | 'frozen'
> & { readonly subjectInput?: Readonly<Record<string, string>> | undefined };

/** 这一帧给这一行带来的几格（不含行标识与序号：那两样归调用方）。 */
export function toolRowFieldsOf(
  previous: ToolRowPrevious | undefined,
  event: Record<string, unknown>,
  callId: string,
) {
  const incoming = typeof event.text === 'string' ? event.text : '';
  const existing = previous?.preview ?? '';
  /*
   * **入参字节数不进正文。**
   *
   * 它是一行状态；`preview` 是后续真实输出的累加器。混在一起的后果实测都见到了：
   * 没有输出的工具从头到尾显示「接收入参 0 B」，
   * 有输出的把真输出粘在占位后面。字节数因此进自己的字段，且**只在真的有字节时**
   * 才有值——入参一次给全的工具，`bytes` 恒为 0（帧埋点实测）。
   */
  const pending = event.type === 'tool.pending';
  const priorOmitted = (previous?.previewOmitted ?? 0) + omittedOf(event);
  const bytes = typeof event.bytes === 'number' ? event.bytes : 0;
  const fromInput = toolInputFieldsOf(event, previous);
  return {
    kind: 'tool' as const,
    ...fromInput,
    // `callId` 保持原样：审批卡片靠它挂到对应的工具行上。
    callId,
    frozen: event.type === 'tool.finished',
    // 入参那一帧一个字都不写正文：它没有正文可写。
    // 上一次已经截过（行上有省略数），正文里就夹着记号：再截时它不算省掉的字符。
    ...clampOutput(
      pending ? existing : `${existing}${incoming}`,
      priorOmitted,
      (previous?.previewOmitted ?? 0) > 0,
    ),
    /*
     * **砸了的调用要在行上说得出来。**
     *
     * `tool.finished` 一直带着 `status`（`loop/pipeline.ts` 逐帧写），而这里此前一个
     * 字都没读——一次失败的调用和一次顺利的在屏幕上长得一模一样。
     *
     * **只记失败那一档。** `ok` 也写进去的话，`processState` 认不出这个枚举、原样
     * 吐回，于是每一张工具卡的标题栏后面都跟一个英文 `ok`——一屏噪音，还恰好把
     * 真正该扎眼的那一档淹掉。
     */
    ...toolOutcomeFields(event),
    ...(pending && bytes > 0 ? { argBytes: bytes } : {}),
    detailKind: toolDetailKindOf(event.name),
    ...(typeof event.name === 'string' ? { name: event.name } : {}),
  };
}

/** 新的几格并进旧行：**收过场就不再打开**（迟到的进度帧不许把它拉回进行中）。 */
export function mergedToolRow<Row extends { readonly frozen: boolean }>(
  previous: Row | undefined,
  next: Row,
): Row {
  return previous === undefined
    ? next
    : { ...previous, ...next, frozen: previous.frozen || next.frozen };
}
