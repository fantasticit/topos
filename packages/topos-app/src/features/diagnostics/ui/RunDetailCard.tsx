import { TriangleAlert as Warning } from '@topos/ui/icons.js';

import { RUN_INSPECT_ISSUE_LABELS } from '../model/run-inspect-labels.js';
import type { RunInspectView } from '../model/run-inspect-view.js';
import { AdviceBlock } from './AdviceBlock.js';
import styles from './diagnostics-center.module.css';

/**
 * 一次运行的明细（`topos-observability` §10.3 / §10.4）。
 *
 * 用户的原话是「可视化看出任务在做什么，调用了哪些工具，发起了多少轮调用，
 * 消耗了多少 token」——这四样各占一格，没有一格是推断出来的。
 *
 * ## 两个 token 数字都摆出来（design D4）
 *
 * `自己烧的` 与 `含派出去的` 分成两格。只摆后者的话，"这一轮我自己其实没干什么、
 * 全是派生运行在跑"这个真实且重要的判断就做不出来；只摆前者则那个数字本身在骗人
 * ——派了三个专家出去的那一轮，大头全在子会话里。
 *
 * ## 没有记账时那两格**整个不在**
 *
 * 与个人资料页同一条（design D8）：一堆 0 是在断言"没烧过"，而事实是"当时没记下来"。
 */
export function RunDetailCard(props: { view: RunInspectView }) {
  const view = props.view;
  return (
    <div className={styles.detail} data-run-detail="" data-run-id={view.runId}>
      <div className={styles.metrics}>
        <Metric name="turns" label="轮次" value={view.turns} />
        {view.steps === undefined ? null : (
          <Metric name="steps" label="模型请求" value={view.steps} />
        )}
        <Metric name="tool-calls" label="工具调用" value={view.toolCalls.length} />
        <Metric name="children" label="派生会话" value={view.childCount} />
        {view.ownTotal === undefined ? null : (
          // 「累计」写在标签里：它是全部模型请求之和，每次请求都重发整段历史，
          // 读成"一次请求有多大"会比真实的上下文占用大出一个步数的量级。
          <Metric name="own-tokens" label="本次运行累计 token" value={view.ownTotal} />
        )}
        {view.grandTotal === undefined ? null : (
          <Metric name="total-tokens" label="含派生会话的 token" value={view.grandTotal} />
        )}
        {view.delegatedTotal === undefined ? null : (
          <Metric name="delegated-tokens" label="其中派生会话" value={view.delegatedTotal} />
        )}
      </div>
      {view.model === undefined ? null : (
        <p className={styles.hint}>
          使用模型 <span className={styles.code}>{view.model}</span>
          {view.status === undefined ? '，尚未结束。' : `，结束状态 ${view.status}。`}
        </p>
      )}
      {view.ownTotal === undefined ? (
        <p className={styles.hint}>
          这次运行未留下用量记录。并非没有消耗，而是当时未记账，事后无法补录。
        </p>
      ) : null}
      {/*
       * 明细这一侧的归因**比清单那一侧准**：它拿得到这一段的工具错误码，因此
       * 「有工具没能执行」能细化成「沙箱根不在盘上」还是「本机没有后端」——
       * 而那两条的下一步毫不相干。清单那一侧只有运行错误码，只能给笼统那一档。
       */}
      {view.advice === undefined ? null : (
        <div data-run-cause={view.advice.cause}>
          <AdviceBlock advice={view.advice} />
        </div>
      )}
      {view.warnings.map((warning) => (
        <p
          key={`${warning.issue}-${warning.seq}`}
          className={styles.warning}
          data-run-warning={warning.issue}
        >
          {/*
           * **说的是中文，码只留在 `data-run-warning` 上**（design D6：core 只给码，
           * 措辞属于这一侧）。「归属推断遇到了 overlapping」这句话里，那个英文词
           * 恰恰是用户唯一需要看懂的部分。**两个标识照旧原样摆**——它们是不透明标识，
           * 是跳回现场的线索，不是给人读的词：`otherRunId` 是撞上的那次运行，
           * `sessionId` 是那份缺记账的子会话（现场在另一份日志里，父日志里找不到）。
           */}
          <Warning size={13} /> 日志第 {warning.seq} 条：
          {RUN_INSPECT_ISSUE_LABELS[warning.issue]}
          {warning.otherRunId === undefined ? '' : `（与之交叠的是 ${warning.otherRunId}）`}
          {warning.sessionId === undefined ? '' : `（对应日志为 ${warning.sessionId}）`}。
        </p>
      ))}
      {/*
       * **排行与序列各答一个问题**：序列答"按什么顺序干的"，排行答"哪个用得最多"。
       * 一次运行调上几十次工具时，那份序列滚起来答不出后者——而它是排障时第一个
       * 要问的（"这一轮全在反复跑同一个命令"）。
       */}
      {view.toolRank.length === 0 ? null : (
        <div className={styles.rank}>
          {view.toolRank.map((entry) => (
            <span
              key={entry.name}
              className={styles.code}
              data-tool-rank=""
              data-name={entry.name}
              data-value={String(entry.count)}
            >
              {entry.name} × {entry.count}
            </span>
          ))}
        </div>
      )}
      {/* 卡内小标题走 `subheading`：与段标题共用一个样式的话，整页就只剩一个层级。 */}
      <h4 className={styles.subheading}>工具调用序列</h4>
      {view.toolCalls.length === 0 ? (
        <p className={styles.empty}>这次运行未调用任何工具。</p>
      ) : (
        <div className={styles.calls}>
          {view.toolCalls.map((call) => (
            <div
              key={call.callId}
              className={styles.call}
              data-run-tool=""
              data-tool-name={call.name}
              data-outcome={call.outcome ?? 'pending'}
            >
              <span className={styles.callSeq}>#{call.seq}</span>
              <span className={styles.callName}>{call.name}</span>
              {call.code === undefined ? null : <span className={styles.code}>{call.code}</span>}
              {call.outcome === undefined ? <span className={styles.empty}>无返回结果</span> : null}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Metric(props: { name: string; label: string; value: number }) {
  return (
    <div className={styles.metric} data-run-metric={props.name} data-value={String(props.value)}>
      <span className={styles.metricValue}>{props.value.toLocaleString('en-US')}</span>
      <span className={styles.metricLabel}>{props.label}</span>
    </div>
  );
}
