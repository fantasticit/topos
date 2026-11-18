import { WaitSkeleton } from '@topos/ui/shared/ui/WaitSkeleton.js';
/**
 * 卡片上那个**只读**的执行记录入口（U11 描述符块 `derived-session`），以及它点开之后那一屏。
 *
 * 平台不认识任何插件：读哪条会话、入口与弹窗怎么称呼、那段过程收没收尾，全由描述符块给出；
 * 读的那一下声明来处（父会话 = 当前会话、所属插件 = 卡片 owner），由宿主核对。
 *
 * ## 为什么入口在折叠区外面
 *
 * 跑着的卡展开、干完的卡收起，而这个入口最有价值的时刻恰恰是后者——一份结论读着可疑，回头查它
 * 是怎么得出来的。放进折叠区，「已收尾」那一半就等于不存在。所以它走 `ProcessShell` 的 `pinned`
 * 槽：那一槽的定义就是"收起时也留在屏幕上的东西"。
 *
 * ## 为什么复用回放那几张卡
 *
 * `ReplayRunCard` 已经把"一次运行摊成条目"这件事做完了，措辞也都在 `session-replay-view.ts` 那一份
 * 里。另画一套的下场是同一份日志在诊断页与这里长得不一样。**默认只展开最近那一次运行**。
 *
 * ## 空态要看那段过程收没收尾
 *
 * 「读到了但里面是空的」还得再分成两句：还在跑的那一条可能只是没写下来，而**已经收尾的那一条要么
 * 已经写完、要么永远不会有**。对后者说「请稍后重新打开」，是让用户去做一件永远不会兑现的事。
 *
 * ## 沙箱那句话这里给不出来
 *
 * `ReplayRunCard` 的归因要一段按平台分叉的沙箱说明，只有宿主答得出。转录这一侧传空串——那是
 * `AdviceBlock` 认得的一档「宿主没给」，它会略去那一句。
 */
import { AppModal } from '@/shared/ui/AppOverlay.js';
import { Button } from '@topos/ui/controls.js';
import { Scroll } from '@phosphor-icons/react';
import { createContext, useContext, useState, type ReactNode } from 'react';

import type { SessionReplay } from '@topos/core/observability';

import {
  derivedSessionReadable,
  type DerivedSessionLogPort,
} from '@/features/conversation/model/transcript/derived-session-log.js';
import styles from '@topos/ui/shared/ui/process-card.module.css';
import { ReplayRunCard } from '@/features/diagnostics/index.js';
import type { PresentationDerivedSession } from '@/shared/lib/presentation.js';
import replayStyles from '@/shared/ui/session-replay.module.css';

/** 一次回读的四种处境。**"还没读"与"读完了但里面是空的"必须分得开。** */
type LogState =
  | { readonly phase: 'idle' }
  | { readonly phase: 'loading' }
  | { readonly phase: 'ready'; readonly replay: SessionReplay }
  | { readonly phase: 'failed'; readonly reason: string };

const PortContext = createContext<DerivedSessionLogPort | undefined>(undefined);

/** 组合根把回读端口交进转录：没连上后台服务、或还没有当前会话时不给，入口一律不出现。 */
export function DerivedSessionLogProvider(props: {
  port: DerivedSessionLogPort | undefined;
  children: ReactNode;
}) {
  return <PortContext.Provider value={props.port}>{props.children}</PortContext.Provider>;
}

/**
 * 卡片上那一行入口。**算不出它能读哪条（没有端口、或不是当前会话派生的）时整个不渲染**——
 * 摆一个点了只会说"读不到"的按钮，比不摆糟。
 */
export function DerivedSessionLogEntry(props: {
  block: PresentationDerivedSession;
  ownerPluginId: string;
}) {
  const port = useContext(PortContext);
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<LogState>({ phase: 'idle' });
  const { block } = props;
  if (port === undefined || !derivedSessionReadable(port.parentSessionId, block.sessionId)) {
    return null;
  }
  const load = (): void => {
    setOpen(true);
    setState({ phase: 'loading' });
    void port.load(block.sessionId, props.ownerPluginId).then(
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
        type="text"
        className={`${styles.head} ${styles.open}`}
        icon={
          <span className={styles.icon} aria-hidden="true">
            <Scroll />
          </span>
        }
        data-derived-session-log={block.sessionId}
        onClick={load}
      >
        <span className={styles.title}>{block.label}</span>
      </Button>
      <AppModal
        open={open}
        centered
        footer={null}
        width={720}
        title={block.title}
        onCancel={() => {
          setOpen(false);
        }}
      >
        <LogBody block={block} state={state} />
      </AppModal>
    </>
  );
}

/**
 * 点开之后那一屏。**四档各说各的**：正在读、读不出来、读到了但空、读到了。把后两档合成一档的
 * 下场是「还没留下记录」与「这份日志坏了」在屏幕上一模一样，而两者的下一步完全相反。
 */
function LogBody(props: { block: PresentationDerivedSession; state: LogState }) {
  const { block, state } = props;
  return (
    <div data-derived-session-log-overlay="" data-session-id={block.sessionId}>
      {/* **这一段只读，说出来。** 用户在别处习惯了"看见就能回一句"，而这里回不了。 */}
      <p className={replayStyles.hint}>
        以下是{block.subject}在独立会话中的完整过程，仅供查阅，无法在此处回复或干预。
      </p>
      {state.phase === 'loading' ? (
        <div data-derived-session-log-loading="">
          <WaitSkeleton label={`正在读取${block.subject}的执行记录`} />
        </div>
      ) : null}
      {state.phase === 'failed' ? (
        <p className={replayStyles.warning} data-derived-session-log-error="">
          无法读取{block.subject}的执行记录：{state.reason}。
          该记录可能尚未写入，或其所在的工作区当前不可访问。
          请稍后重新打开这张卡片；若仍然读取不到，请在「设置 → 诊断」中查看环境自检结果。
        </p>
      ) : null}
      {state.phase === 'ready' ? <ReadyLog block={block} replay={state.replay} /> : null}
    </div>
  );
}

function ReadyLog(props: { block: PresentationDerivedSession; replay: SessionReplay }) {
  const runs = props.replay.runs;
  if (runs.length === 0) {
    return <EmptyLog block={props.block} />;
  }
  return (
    <>
      {/* **对账口**：分块是划分不是过滤，这个数字必须能被拿去核。 */}
      <p
        className={replayStyles.hint}
        data-derived-session-log-tally=""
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

/**
 * 读到了，但里面一次运行都没有。「稍后重新打开」只对**还在跑**的那一档成立；已经收尾的那一条
 * 日志要么已经写完、要么永远不会有（例如在记录写入前就被中止）。
 */
function EmptyLog(props: { block: PresentationDerivedSession }) {
  const { block } = props;
  if (block.settled) {
    return (
      <p className={replayStyles.empty} data-derived-session-log-empty="" data-settled="true">
        {block.subject}已结束执行，未留下可查阅的执行记录，本次执行不会再产生记录。
        常见原因是它在记录写入前即被中止；该卡片上的状态与结论是本次执行仅存的信息。
        如需完整的执行过程，请重新发起该任务。
      </p>
    );
  }
  return (
    <p className={replayStyles.empty} data-derived-session-log-empty="" data-settled="false">
      {block.subject}仍在执行，尚未写入可查阅的执行记录。请稍后重新打开「{block.label}」。
    </p>
  );
}
