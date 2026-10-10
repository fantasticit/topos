/**
 * **一段执行过程按步骤画**：一段话、一次工具调用、一句状态（执行导轨）。
 *
 * 两处用它：插件卡片里跑着的执行导轨（实时），以及收尾后封存的历史卡在回放里还原的那一份
 * （`steps` 块）。工具调用与思考用转录里同一张过程卡（`ProcessCard`，行由与转录同一份折法
 * `tool-row` 从工具帧折出），段落用与转录同一种正文容器——同一段过程在三处长得一样。
 */
import type { ProcessRowView } from '../lib/process-row.js';
import { mergedToolRow, toolRowFieldsOf } from '../lib/tool-row.js';
import { MarkdownBody } from './MarkdownBody.js';
import { ProcessCard } from './ProcessCard.js';
import styles from './process-steps.module.css';

/** 一步（与协议 `DisplayStep` 同形；段落可带标识，供实时导轨做 React 键）。 */
export type ProcessStepView =
  | {
      readonly kind: 'text';
      readonly id?: string | undefined;
      readonly text: string;
      readonly thinking?: true | undefined;
    }
  | {
      readonly kind: 'tool';
      readonly id: string;
      readonly frames: readonly Readonly<Record<string, unknown>>[];
    }
  | { readonly kind: 'status'; readonly text: string; readonly level: 'info' | 'warn' };

/** 一次工具调用的帧 → 一行过程（与转录同一份折法）。 */
export function toolStepRowOf(
  id: string,
  frames: readonly Readonly<Record<string, unknown>>[],
): ProcessRowView & { readonly id: string } {
  let row: (ProcessRowView & { readonly id: string }) | undefined;
  for (const frame of frames) {
    row = mergedToolRow(row, { id, ...toolRowFieldsOf(row, frame, id) });
  }
  return row ?? { id, kind: 'tool', callId: id, frozen: false };
}

function Step(props: { step: ProcessStepView; index: number; live: boolean }) {
  const { step } = props;
  if (step.kind === 'tool') {
    return <ProcessCard row={toolStepRowOf(step.id, step.frames)} />;
  }
  if (step.kind === 'status') {
    return (
      <p className={styles.status} data-step-kind="status" data-step-level={step.level}>
        {step.text}
      </p>
    );
  }
  const id = step.id ?? `text-${String(props.index)}`;
  if (step.thinking === true) {
    return <ProcessCard row={{ kind: 'think', id, text: step.text, frozen: !props.live }} />;
  }
  return (
    <div
      className={styles.text}
      data-row="text"
      data-role="assistant"
      data-step-kind="text"
      data-frozen={String(!props.live)}
      data-md="true"
      data-selectable
      data-stream={props.live ? 'live' : 'static'}
    >
      <MarkdownBody text={step.text} live={props.live} animating={props.live && step.text !== ''} />
    </div>
  );
}

function keyOf(step: ProcessStepView, index: number): string {
  if (step.kind === 'tool') {
    return `tool:${step.id}`;
  }
  return step.kind === 'text' && step.id !== undefined
    ? `text:${step.id}`
    : `${step.kind}:${String(index)}`;
}

/**
 * 步骤序列（不带外框：外框归调用方）。`live`：最后一步还在流式写；`omitted`：更早的步骤被截掉了几步
 * （封存有上限），截了就在最前面说一句，不静悄悄少显示。
 */
export function ProcessSteps(props: {
  steps: readonly ProcessStepView[];
  live?: boolean | undefined;
  omitted?: number | undefined;
}) {
  const last = props.steps.length - 1;
  return (
    <>
      {props.omitted === undefined || props.omitted <= 0 ? null : (
        <p className={styles.omitted} data-steps-omitted={String(props.omitted)}>
          {`较早的 ${String(props.omitted)} 步未保留，以下为最近的步骤。`}
        </p>
      )}
      {props.steps.map((step, index) => (
        <Step
          key={keyOf(step, index)}
          step={step}
          index={index}
          live={props.live === true && index === last}
        />
      ))}
    </>
  );
}
