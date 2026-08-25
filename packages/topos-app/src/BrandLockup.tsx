import { BRAND_NAME } from './brand.js';
import styles from './brand-lockup.module.css';

/**
 * **应用的字标**：图标 + `GoodJob` + 一句副标。
 *
 * 侧栏顶上此前只有一行灰字（`GoodJob 0.0.1`）。那是版本信息，不是标志——用户第一眼
 * 看到的地方没有任何东西说得出这是什么产品。
 *
 * ## 图标为什么内联成 SVG
 *
 * 不引 `icons/` 里那几个 PNG：那一套是**给操作系统看的**（Dock、任务栏、安装器），
 * 由 `tauri.conf.json` 的 `bundle.icon` 收走，webview 根本够不着它们（打包之后
 * 前端资源与 `src-tauri/icons/` 不在同一棵树上）。而 CSP 里 `img-src` 虽然放行了
 * `data:`，把一张 PNG 编成 base64 塞进包又比这几行路径大得多。
 *
 * **形状与那套图标是同一份**：红底圆角方 + 白色点赞（袖口、掌心、拇指三块）。
 * 两处各画一遍必然漂移，但这一份是矢量、那一份是位图，今天没有共同的源可引——
 * 如实记在这里，改图标时这里要跟着改。
 *
 * ## 颜色走 token
 *
 * 红从 `--logo-accent` 取（`tokens.css` 亮暗各一档），不写死 `#c8010b`：
 * 暗色模式下那支 40% 亮度的红压在 8% 亮度的背景上读不出来。
 */
export function BrandLockup(props: { version?: string | undefined }) {
  return (
    <div className={styles.lockup} data-brand-lockup={BRAND_NAME}>
      <BrandMark />
      <div className={styles.words}>
        <div className={styles.wordmark}>
          {/*
           * 前后两半各自成段：后半截要单独上色，而**不是**把整个词染红——
           * 图 2 那个字标的重音就在后半截上。
           */}
          <span className={styles.wordHead}>Good</span>
          <span className={styles.wordTail}>Job</span>
        </div>
        <div className={styles.tagline}>good job, good buddy</div>
      </div>
      {/*
       * 版本号**留在字标之外**：它是排障要抄走的一串数字，不是标志的一部分。
       * 没有版本就整格不出现——摆一个空位比不摆更让人以为界面缺了东西。
       */}
      {props.version === undefined ? null : (
        <span className={styles.version} data-app-version={props.version}>
          {props.version}
        </span>
      )}
    </div>
  );
}

/** 与 `src-tauri/icons/` 那套同形：红底圆角方 + 白色点赞。 */
function BrandMark() {
  return (
    <svg
      className={styles.mark}
      viewBox="0 0 100 100"
      role="img"
      aria-label={BRAND_NAME}
      focusable="false"
    >
      <rect width="100" height="100" rx="22.5" className={styles.markPlate} />
      {/* 袖口 */}
      <rect x="15.5" y="45.5" width="15.5" height="35" rx="4.8" className={styles.markHand} />
      {/* 掌心 */}
      <rect x="34.5" y="44" width="47.5" height="36.5" rx="7.5" className={styles.markHand} />
      {/* 拇指 */}
      <rect x="40" y="15.5" width="15.5" height="34" rx="7.75" className={styles.markHand} />
    </svg>
  );
}
