import {
  WAIT_FEEDBACK_DELAY_MS,
  useWaitIndicator,
} from '@topos/ui/shared/ui/use-wait-indicator.js';

import styles from './startup-curtain.module.css';
import { useStartupCurtain } from '@/shared/lib/use-delayed-flag.js';
import type { LiveState } from '../composition/live-state.js';

export function startupCurtainReady(live: Pick<LiveState, 'bootstrapped' | 'lastError'>): boolean {
  return live.bootstrapped || live.lastError !== '';
}

export function StartupCurtainGate(props: { readonly ready: boolean }) {
  return useStartupCurtain(props.ready, WAIT_FEEDBACK_DELAY_MS) ? <StartupCurtain /> : null;
}

/**
 * 启动过渡页。
 *
 * ## 它盖住的是什么
 *
 * 桌面端起来时，界面本身瞬间就画得出来，但它要的一切（工作区、会话、模型档案）都得等
 * 本机的后台服务起来之后才拿得到。那段空窗期里用户看到的是一副**完整但空的**界面——
 * 空侧栏、空列表、点了会报错的输入框。它看起来不像"正在准备"，看起来像卡住了，而这个
 * 产品此前没有任何一处说得出它其实在等什么。
 *
 * ## 为什么不做成叠在主界面上的一个转圈
 *
 * 与引导页同一条理由：背后那副空界面会一起露出来，而用户此刻恰恰不该去点它。点了的
 * 结果是一条"尚未连接"的错误——那是我们自己制造的、可以完全避免的一次失败。
 *
 * ## 出现的时机不由这里决定
 *
 * 短于阈值的等待压根不该画它（画了就只是闪一下，比不画更糟）。那条规则住在
 * `use-delayed-flag.ts`，调用方负责；本组件只管"要画的时候画成什么样"。
 *
 * **一枚可点的东西都没有，也刻意没有"重试"。** 重试对用户没有意义：服务起不来时
 * 壳会自己重启它并派一条通报过来（`src-tauri/src/lib.rs`），那条通报走的是错误通道，
 * 说得比这里清楚得多。摆一颗按不出结果的按钮，只会让人以为是自己没点对。
 */
export function StartupCurtain() {
  const slow = useWaitIndicator(true, 10_000 - WAIT_FEEDBACK_DELAY_MS, 0);
  return (
    <section className={styles.screen} data-startup-curtain="true" data-tauri-drag-region>
      <div className={styles.copy} role="status">
        <p className={styles.title}>{slow ? '正在恢复后台服务' : '正在启动'}</p>
        <p className={styles.detail}>
          {slow
            ? '正在恢复工作区与会话记录，请保持应用开启。连接恢复后将自动进入工作区。'
            : '正在连接本机的后台服务，准备工作区与会话记录。'}
        </p>
      </div>
    </section>
  );
}
