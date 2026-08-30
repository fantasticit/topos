/**
 * 持续会话的整块界面（design D4）。
 *
 * ```
 * ┌ 横幅        ← 静态区（渲染一次后永不重绘）
 * ├ 对话区      ← 静态区：已完成的轮次整体进来
 * ├ 瞬时区      ← 活跃区：流式文本、在飞的工具行、审批面板、通知、运行指示
 * ├ 输入框      ← 活跃区（模型正在吐字时照样能打字）
 * └ 状态栏      ← 活跃区：模型 · 上下文用量 · 写入次数 ／ 工作区 · 目录 · 分支
 * ```
 *
 * **这条归属划分决定了长会话的重绘开销与轮数无关**，搞反了界面会随对话变长
 * 而越来越卡：把状态栏写进静态区，它每次变化都会往静态区追加一份新的；
 * 让通知参与冻结，一条端点旁白就永久占住对话流里的八行。
 *
 * 四条纪律在这棵树的**结构**上落地，而不是靠自觉：
 *
 *  1. **横幅与已完成的轮次都在 `<Static>` 里。** 几百轮之后它有几千项，
 *     而每帧的开销仍然只与"这一帧新增了几项"成正比。
 *  2. **通知在 `<Static>` 之外，且在输入框之上。** 它是瞬时的（见 `notice.tsx`）。
 *  3. **输入框永不卸载。** 审批面板抢按键时它只是交出按键（草稿还在），
 *     卸载即丢草稿——那正是用户刚打了一半的那句话。
 *  4. **中断键与展开键挂在一个独立的、始终活跃的监听上。** 挂在输入框里的话，
 *     审批面板打开时中断就按不动了，而那恰恰是最需要中断的时刻。
 */
import { Box, Static, Text, useInput } from 'ink';
import { useCallback, useState } from 'react';
import type { ReactElement } from 'react';

import { FrozenRow } from './app.js';
import { ExpandedPluginLinesPanel } from './plugin-lines-row.js';
import { ReplInput } from './input.js';
import { orderedActiveTools } from './model.js';
import { NoticePanel } from './notice.js';
import { ActivePromptPanel, PromptPanel } from './prompt.js';
import { emptyReplView, reduceReplAll } from './session-model.js';
import type { ReplEvent, ReplViewState } from './session-model.js';
import { Banner, StatusBar, WorkingLine } from './status-bar.js';
import type { BannerFacts, StatusFacts } from './status-bar.js';
import { ActiveStreamPanel } from './stream.js';
import { ActiveToolPanel, ExpandedOutputPanel } from './tools.js';
import { EMPTY_TRANSCRIPT } from './model.js';
import type { PromptAnswer } from './types.js';
import { useReduced } from './use-transcript.js';
import type { EventSource } from './use-transcript.js';

export interface ReplAppProps {
  readonly source: EventSource<ReplEvent>;
  readonly banner: BannerFacts;
  readonly status: Omit<StatusFacts, 'usage' | 'writes'>;
  readonly ascii: boolean;
  /** 用户按下回车。空串也会送上来——"空行不起运行"由循环层决定。 */
  readonly onSubmit: (text: string) => void;
  /** 按下中断键。**掐当前轮还是退出程序由上层的状态机决定**，界面只报告按键。 */
  readonly onInterrupt: () => void;
  /** 除中断以外的任何按键。上层据此撤防"再按一次退出"。 */
  readonly onActivity?: (() => void) | undefined;
  readonly onAnswer?: ((id: string, answer: PromptAnswer) => void) | undefined;
  readonly intervalMs?: number | undefined;
  /** 屏幕底部的一句话（提示、命令回执）。**它不进静态区**：说完就该被下一句替掉。 */
  readonly notice?: string | undefined;
}

/** 静态区的项：横幅永远是第一项，其后是逐轮追加的冻结内容。 */
type StaticItem =
  | { readonly id: 'banner'; readonly banner: BannerFacts }
  | { readonly id: string; readonly entry: ReplViewState['transcript']['frozen'][number] };

function urgentOf(event: ReplEvent): boolean {
  // 判据与一次性模式一致（用户接下来的动作依赖它），再加上轮次事件：
  // 用户按下回车之后必须**立刻**看见自己那句话，等一个合并窗口都算迟。
  return (
    event.kind === 'turn-started' ||
    event.kind === 'turn-ended' ||
    event.kind === 'run-finished' ||
    ((event.kind === 'note' || event.kind === 'receipt') && event.level === 'error')
  );
}

/**
 * 展开区（Ctrl+O）画哪一个面板。
 *
 * **产物优先于工具输出**：产物是这次运行留下来的东西，用户按下展开键最可能是要
 * 看它；工具输出是过程，翻不到产物时才退回它。两者同时存在时只画一个——展开区
 * 在输入框上方，它长高多少输入框就被顶走多少。
 *
 * 单独成一个组件而不是就地写三元：嵌套三元由 ESLint 挡着（`no-nested-ternary`），
 * 而这里的两层判断本来就是两件事——「要不要展开」是界面状态，「展开什么」是内容
 * 选择。混在一处读的时候要同时在脑子里维持两个条件。
 */
function ExpandedPanel({ state }: { readonly state: ReplViewState }): ReactElement {
  return state.lastPluginLines === undefined ? (
    <ExpandedOutputPanel tool={state.lastCollapsed} />
  ) : (
    <ExpandedPluginLinesPanel presentation={state.lastPluginLines} />
  );
}

const INITIAL = emptyReplView(EMPTY_TRANSCRIPT);

/**
 * 待应答的那一块。
 *
 * **有 `onAnswer` 才接按键**：不接回调地画出一道选择题，等于让用户对着一个
 * 按了没反应的面板发呆（与一次性模式同一条规矩）。
 */
function PromptSlot({
  prompt,
  onAnswer,
  ascii,
}: {
  readonly prompt: ReplViewState['transcript']['prompt'];
  readonly onAnswer: ((id: string, answer: PromptAnswer) => void) | undefined;
  readonly ascii: boolean;
}): ReactElement | null {
  if (prompt === undefined) {
    return null;
  }
  if (onAnswer === undefined) {
    return <PromptPanel prompt={prompt} draft="" ascii={ascii} />;
  }
  return <ActivePromptPanel prompt={prompt} onAnswer={onAnswer} ascii={ascii} />;
}

export function ReplApp(props: ReplAppProps): ReactElement {
  const state = useReduced<ReplViewState, ReplEvent>(props.source, {
    initial: INITIAL,
    reduce: reduceReplAll,
    urgent: urgentOf,
    intervalMs: props.intervalMs,
  });
  // 展开是**界面状态**：它不进协议、不进日志，也不改任何已冻结的内容。
  const [expanded, setExpanded] = useState(false);
  const { onInterrupt, onActivity } = props;

  useInput(
    useCallback(
      (input: string, key: { readonly ctrl: boolean }) => {
        if (key.ctrl && input === 'c') {
          onInterrupt();
          return;
        }
        if (key.ctrl && input === 'o') {
          setExpanded((current) => !current);
        }
        onActivity?.();
      },
      [onInterrupt, onActivity],
    ),
  );

  const transcript = state.transcript;
  const items: StaticItem[] = [
    { id: 'banner', banner: props.banner },
    ...transcript.frozen.map((entry) => ({ id: entry.id, entry })),
  ];

  return (
    <Box flexDirection="column">
      <Static items={items}>
        {(item) =>
          'banner' in item ? (
            <Banner key={item.id} facts={item.banner} />
          ) : (
            <FrozenRow
              key={item.id}
              entry={item.entry}
              expanded={transcript.reasoningExpanded}
              ascii={props.ascii}
            />
          )
        }
      </Static>
      <ActiveStreamPanel
        segments={transcript.activeSegments}
        expanded={transcript.reasoningExpanded}
        ascii={props.ascii}
      />
      <ActiveToolPanel tools={orderedActiveTools(transcript)} ascii={props.ascii} />
      {expanded ? <ExpandedPanel state={state} /> : null}
      <PromptSlot prompt={transcript.prompt} onAnswer={props.onAnswer} ascii={props.ascii} />

      {/* ── 瞬时区：对话区之下、输入框之上。这里的一切都不进历史。 ── */}
      <NoticePanel notices={state.notices} ascii={props.ascii} />
      <WorkingLine running={state.running} ascii={props.ascii} />
      {props.notice === undefined ? null : (
        <Text dimColor wrap="truncate">
          {props.notice}
        </Text>
      )}
      <ReplInput
        ascii={props.ascii}
        onSubmit={props.onSubmit}
        active={transcript.prompt === undefined}
      />
      <StatusBar facts={{ ...props.status, usage: state.usage, writes: state.writes }} />
    </Box>
  );
}
