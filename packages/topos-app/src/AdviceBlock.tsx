import type { FailureAdvice } from './run-inspect-view.js';
import styles from './diagnostics-center.module.css';

/**
 * 一条失败归因该怎么摆：**发生了什么**、**是谁掐的**、**下一步**逐条列。
 *
 * ## 为什么是一个共用组件
 *
 * 诊断页有两个消费者——失败清单那一侧只有运行错误码，明细那一侧还拿得到工具错误码
 * ——但**摆出来的东西是同一样**。各写一遍的代价是实测过的：`interruptedBy` 一路从
 * 帧流带到了这一层，而两处都没渲染它，于是归因里那句「不是你掐的，就去看是谁掐的」
 * 在屏幕上指向一片空白，且没有任何一处会报错。
 *
 * **一个字的措辞不在这里编**：`what` 与 `next` 来自 `@topos/doctor`，`interruptedBy`
 * 是中止方原样给的一句话（`用户手动停止` / `这条会话被归档了`），这一层只接一个引子。
 */
export function AdviceBlock(props: { advice: FailureAdvice }) {
  const advice = props.advice;
  return (
    <>
      {/*
       * `data-advice` 是「这一份归因摆了几遍」的判据。失败清单按「同一件事」并组之后，
       * 一组必须**只有一份**措辞——三次一模一样的说明占满整屏正是并组要治的毛病，
       * 而多摆一份在屏幕上只是"看着有点长"，没有任何东西会报错。
       */}
      <p className={styles.what} data-advice="">
        {advice.what}
      </p>
      {advice.interruptedBy === undefined ? null : (
        <p className={styles.what} data-interrupted-by="">
          是谁掐的：{advice.interruptedBy}
        </p>
      )}
      <ul className={styles.steps}>
        {advice.next.map((step) => (
          <li key={step} data-remedy-step="">
            {step}
          </li>
        ))}
      </ul>
    </>
  );
}
