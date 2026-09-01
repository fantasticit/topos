/**
 * 子代理卡片上那个**只读**的回读入口，以及它点开之后那一屏。
 *
 * ## 为什么入口在折叠区外面
 *
 * `defaultOpenOf` 让**跑着的卡展开、干完的卡收起**，而这个入口最有价值的时刻恰恰是
 * 后者——一份报告读着可疑，回头查它是怎么得出来的。放进折叠区，「已收尾」那一半就
 * 等于不存在，且没有任何一处会报错。所以它走 `ProcessShell` 的 `pinned` 槽：那一槽
 * 的定义就是"收起时也留在屏幕上的东西"。
 *
 * ## 为什么复用回放那几张卡
 *
 * `ReplayRunCard` / `ReplayEntryRow` 已经把"一次运行摊成条目"这件事做完了，措辞也
 * 都在 `session-replay-view.ts` 那一份里。另画一套的下场是同一份日志在诊断页与这里
 * 长得不一样，而那种分叉不会有人发现。
 *
 * ## 数据量
 *
 * **默认只展开最近那一次运行**，与诊断页那条一字不差：一条子代理会话通常只有一次
 * 运行，但被中断后重派过的会有好几次，全摊开会把这一屏撑成一条长带。条目本身不再
 * 限窗——`ReplayRunCard` 收起时一条都不渲染，而展开的那一次正是用户点进来要读的。
 *
 * ## 沙箱那句话这里给不出来
 *
 * `ReplayRunCard` 的归因要一段**按平台分叉**的沙箱说明，而它只有宿主答得出
 * （`topos-host` 的 `doctor-check.ts`）。转录这一侧手里没有它，因此传空串——那是
 * `AdviceBlock` 明确认得的一档「宿主没给」，它会略去那一句，而不是把另一个平台的
 * 话说给这台机器听。要读那一段就去「设置 → 诊断」。
 */
import { useState } from 'react';
import { Button, Modal } from 'antd';
import { ScrollText } from 'lucide-react';

import type { SessionReplay } from '@topos/core/observability';

import { ReplayRunCard } from './ReplayRunCard.js';
import { subagentSessionIdOf, type SubagentLogPort } from './subagent-log.js';
import type { GuiRow } from './transcript-model.js';
import replayStyles from './session-replay.module.css';
import styles from './process-card.module.css';

/** 一次回读的四种处境。**"还没读"与"读完了但里面是空的"必须分得开。** */
type LogState =
  | { readonly phase: 'idle' }
  | { readonly phase: 'loading' }
  | { readonly phase: 'ready'; readonly replay: SessionReplay }
  | { readonly phase: 'failed'; readonly reason: string };

/**
 * 卡片上那一行入口。**不是子代理行、或者算不出它的日志落点时整个不渲染**——
 * 摆一个点了只会说"读不到"的按钮，比不摆糟。
 */
export function SubagentLogEntry(props: { row: GuiRow; port: SubagentLogPort }) {
  const sessionId = subagentSessionIdOf(props.port.parentSessionId, props.row.id);
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<LogState>({ phase: 'idle' });
  if (sessionId === undefined) {
    return null;
  }
  const load = (): void => {
    setOpen(true);
    setState({ phase: 'loading' });
    void props.port.load(sessionId).then(
      (replay) => {
        setState({ phase: 'ready', replay });
      },
      (reason: unknown) => {
        setState({
          phase: 'failed',
          reason: reason instanceof Error ? reason.message : String(reason),
        });
      },
    );
  };
  return (
    <>
      <Button
        type="link"
        size="small"
        className={styles.open ?? ''}
        icon={<ScrollText size={13} />}
        data-subagent-log={sessionId}
        onClick={load}
      >
        查看执行记录
      </Button>
      <Modal
        open={open}
        centered
        footer={null}
        width={720}
        title="子代理执行记录"
        onCancel={() => {
          setOpen(false);
        }}
      >
        <SubagentLogBody sessionId={sessionId} state={state} />
      </Modal>
    </>
  );
}

/**
 * 点开之后那一屏。
 *
 * **四档各说各的**：正在读、读不出来、读到了但空、读到了。把后两档合成一档的下场是
 * 「这个子代理还没留下记录」与「这份日志坏了」在屏幕上一模一样，而两者的下一步完全
 * 相反——前者等一会儿再看，后者该去查那份 JSONL。
 */
function SubagentLogBody(props: { sessionId: string; state: LogState }) {
  const state = props.state;
  return (
    <div data-subagent-log-overlay="" data-session-id={props.sessionId}>
      {/*
       * **这一段只读，说出来。** 用户在别处（输入框、审批卡）习惯了"看见就能回一句"，
       * 而这里回不了——子代理只交一份结论，中间过程不进这条对话。
       */}
      <p className={replayStyles.hint}>
        以下是该子代理在独立会话中的完整过程，仅供查阅，无法在此处回复或干预。
      </p>
      {state.phase === 'loading' ? (
        <p className={replayStyles.hint} data-subagent-log-loading="">
          正在读取该子代理的执行记录……
        </p>
      ) : null}
      {state.phase === 'failed' ? (
        <p className={replayStyles.warning} data-subagent-log-error="">
          无法读取该子代理的执行记录：{state.reason}。
          该记录可能尚未写入，或其所在的工作区当前不可访问。
          请稍后重新打开这张卡片；若仍然读取不到，请在「设置 → 诊断」中查看环境自检结果。
        </p>
      ) : null}
      {state.phase === 'ready' ? <ReadyLog replay={state.replay} /> : null}
    </div>
  );
}

function ReadyLog(props: { replay: SessionReplay }) {
  const runs = props.replay.runs;
  if (runs.length === 0) {
    return (
      <p className={replayStyles.empty} data-subagent-log-empty="">
        该子代理尚未留下可查阅的执行记录。它可能刚刚启动，也可能在记录写入前就已结束。
        请稍后重新打开这张卡片。
      </p>
    );
  }
  return (
    <>
      {/*
       * **对账口**，与诊断页那一条同一条理由：分块是划分不是过滤，少了记录的日志与
       * 完整的日志在屏幕上长得一模一样，所以这个数字必须能被拿去核。
       */}
      <p
        className={replayStyles.hint}
        data-subagent-log-tally=""
        data-events={String(props.replay.events)}
        data-runs={String(runs.length)}
      >
        记录共 {props.replay.events.toLocaleString('en-US')} 条，划分为 {runs.length} 次运行。
      </p>
      <div className={replayStyles.runs}>
        {runs.map((run, index) => (
          <ReplayRunCard
            key={`${run.runId ?? 'no-run'}-${String(index)}`}
            run={run}
            index={index}
            defaultOpen={index === runs.length - 1}
            // 按平台分叉的那段沙箱说明只有宿主答得出，转录这一侧手里没有（见文件头）。
            sandboxRemedy=""
          />
        ))}
      </div>
    </>
  );
}
