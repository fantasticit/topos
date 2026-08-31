/**
 * TUI 的骨架（design D2.5 纪律①②）。
 *
 * 整棵树只有两块，而这个划分就是长会话不垮的全部理由：
 *
 *  - **静态区（`<Static>`）**：已冻结的内容。ink 只提交这个数组**新增的尾部**，
 *    已渲染过的项此后不再参与任何 diff。几百轮之后它有几千项，
 *    但每帧的开销仍然只与"这一帧新增了几项"成正比。
 *  - **活跃区**：当前在飞的工具行、未收尾的文本段、运行摘要。它每帧重绘，
 *    但它的大小由并发数决定，与会话长度无关。
 *
 * **滚动交给终端。** 静态区进入主缓冲的 scrollback；用户用终端回翻、搜索、选中复制。
 * 不开备用屏——备用屏通常没有 scrollback，长会话要自管视口，与本纪律冲突。
 */
import { Box, Static } from 'ink';
import type { ReactElement } from 'react';

import { FrozenPluginLinesRow } from './plugin-lines-row.js';
import { orderedActiveTools } from './model.js';
import { MetaRow } from './meta-row.js';
import { ActivePromptPanel, FrozenPromptRow, PromptPanel } from './prompt.js';
import { ActiveStreamPanel, FrozenNoteRow, FrozenTextBlock } from './stream.js';
import { ActiveToolPanel, FrozenToolRow } from './tools.js';
import { FrozenTurnRow } from './turn.js';
import { RUN_BADGES, asciiMode, badgeSymbol } from './theme.js';
import { useTranscript } from './use-transcript.js';
import type { ViewEventSource } from './use-transcript.js';
import type { FrozenEntry, PromptAnswer, RunFinishedView, TranscriptState } from './types.js';

interface AsciiProps {
  readonly ascii: boolean;
}

/** 静态区的一项。各种冻结体各画各的。 */
export function FrozenRow({
  entry,
  expanded,
  ascii,
}: AsciiProps & { readonly entry: FrozenEntry; readonly expanded: boolean }): ReactElement {
  const body = entry.body;
  if (body.kind === 'tool') {
    return <FrozenToolRow tool={body} ascii={ascii} />;
  }
  if (body.kind === 'plugin-lines') {
    return <FrozenPluginLinesRow presentation={body} ascii={ascii} />;
  }
  if (body.kind === 'note') {
    return <FrozenNoteRow note={body} ascii={ascii} />;
  }
  if (body.kind === 'prompt') {
    return <FrozenPromptRow prompt={body} ascii={ascii} />;
  }
  if (body.kind === 'turn') {
    return <FrozenTurnRow turn={body} ascii={ascii} />;
  }
  return <FrozenTextBlock block={body} expanded={expanded} ascii={ascii} />;
}

/**
 * 运行摘要（一次性模式）。
 *
 * 成功结局整块不画——用量在状态栏 / 日志里；对话区再跟一串 token 是噪声。
 * 失败 / 中止 / 伪成功仍画出结局标签（不带 token 明细）。
 */
export function RunFooter({
  run,
  ascii,
}: AsciiProps & { readonly run: RunFinishedView }): ReactElement | null {
  if (run.outcome === 'ok') {
    return null;
  }
  const badge = RUN_BADGES[run.outcome];
  const detail = run.detail === undefined ? '' : `  ${run.detail}`;
  return (
    <MetaRow>
      {badgeSymbol(badge, ascii)} {badge.label}
      {detail}
    </MetaRow>
  );
}

/**
 * 待应答的那一块。
 *
 * 有 `onAnswer` 才接按键——**这正是「有没有应答通道」在界面上的形态**：
 * 非交互模式压根不渲染这棵树，而在交互模式下不接回调地画出一道选择题，
 * 等于让用户对着一个按了没反应的面板发呆。
 */
function PromptSlot({
  prompt,
  onAnswer,
  ascii,
}: AsciiProps & {
  readonly prompt: TranscriptState['prompt'];
  readonly onAnswer: ((id: string, answer: PromptAnswer) => void) | undefined;
}): ReactElement | null {
  if (prompt === undefined) {
    return null;
  }
  if (onAnswer === undefined) {
    return <PromptPanel prompt={prompt} draft="" ascii={ascii} />;
  }
  return <ActivePromptPanel prompt={prompt} onAnswer={onAnswer} ascii={ascii} />;
}

/** 纯呈现的骨架。状态从外面给，便于在测试里直接喂一个构造好的状态。 */
export function Transcript({
  state,
  ascii,
  onAnswer,
}: AsciiProps & {
  readonly state: TranscriptState;
  readonly onAnswer?: ((id: string, answer: PromptAnswer) => void) | undefined;
}): ReactElement {
  return (
    <Box flexDirection="column">
      <Static items={[...state.frozen]}>
        {(entry) => (
          <FrozenRow
            key={entry.id}
            entry={entry}
            expanded={state.reasoningExpanded}
            ascii={ascii}
          />
        )}
      </Static>
      <ActiveStreamPanel
        segments={state.activeSegments}
        expanded={state.reasoningExpanded}
        ascii={ascii}
      />
      <ActiveToolPanel tools={orderedActiveTools(state)} ascii={ascii} />
      <PromptSlot prompt={state.prompt} onAnswer={onAnswer} ascii={ascii} />
      {state.run === undefined ? null : <RunFooter run={state.run} ascii={ascii} />}
    </Box>
  );
}

export interface TranscriptAppProps {
  readonly source: ViewEventSource;
  readonly intervalMs?: number;
  readonly reasoningExpanded?: boolean;
  readonly ascii?: boolean;
  /** 应答通道。**不给即没有通道**，面板只呈现不收键。 */
  readonly onAnswer?: (id: string, answer: PromptAnswer) => void;
}

/** 接上事件源的整块界面。命令层渲染的就是它。 */
export function TranscriptApp(props: TranscriptAppProps): ReactElement {
  const state = useTranscript(props.source, {
    ...(props.intervalMs === undefined ? {} : { intervalMs: props.intervalMs }),
    ...(props.reasoningExpanded === undefined
      ? {}
      : { reasoningExpanded: props.reasoningExpanded }),
  });
  return <Transcript state={state} ascii={props.ascii ?? asciiMode()} onAnswer={props.onAnswer} />;
}
