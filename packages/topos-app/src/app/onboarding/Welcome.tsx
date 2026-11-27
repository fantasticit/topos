import { ActionButton } from '@topos/ui/v6.js';
const wordmark = new URL('../../assets/meyli/logos/meyli-wordmark-forest.svg', import.meta.url)
  .href;
const darkWordmark = new URL('../../assets/meyli/logos/meyli-wordmark-cream.svg', import.meta.url)
  .href;
import styles from './welcome.module.css';

export function Welcome(props: { onStart(): void; onExit(): void }) {
  return (
    <section
      className={styles.screen}
      role="dialog"
      aria-modal="true"
      aria-label="欢迎使用"
      data-tauri-drag-region
    >
      <header>
        <ActionButton emphasis="tool" onClick={props.onExit}>
          直接进入工作
        </ActionButton>
      </header>
      <div className={styles.content}>
        <div className={styles.wordmark}>
          <img className={styles.light} src={wordmark} alt="梅莉" />
          <img className={styles.dark} src={darkWordmark} alt="" aria-hidden="true" />
        </div>
        <h1>
          从一个目标开始，
          <br />
          一起把事情做好。
        </h1>
        <p>
          带上需要的资料，描述希望完成的工作。任务按工作区组织，需要判断或授权时会停下来等待您的确认。
        </p>
        <ActionButton autoFocus emphasis="primary" onClick={props.onStart}>
          开始使用
        </ActionButton>
      </div>
      <footer>资料保存在本机。您可以随时创建和切换工作区。</footer>
    </section>
  );
}
export function OnboardingReady(props: { workspace: string; model: string; onFinish(): void }) {
  return (
    <section
      className={styles.screen}
      role="dialog"
      aria-modal="true"
      aria-label="首次使用准备完成"
    >
      <div className={styles.content}>
        <h1>可以开始第一项工作了。</h1>
        <p>先描述目标，再引用资料。工作区与模型配置均已保存，任务执行仍以实际连接状态为准。</p>
        <dl>
          <dt>工作区</dt>
          <dd>{props.workspace}</dd>
          <dt>模型</dt>
          <dd>{props.model}</dd>
        </dl>
        <ActionButton autoFocus emphasis="primary" onClick={props.onFinish}>
          开始工作
        </ActionButton>
      </div>
    </section>
  );
}
