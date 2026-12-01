import type { PluginSessionExecutor } from '@topos/plugin-contract';
import { BrandIcon } from '@topos/ui/shared/ui/BrandIcon.js';
import styles from './session-identity-header.module.css';

/**
 * 会话头的执行者身份：品牌图标 + 名字，没有设置入口。图按种子由贡献方清单解析，平台不认识种子；
 * 查不到就只显示名字，不放占位图标。
 */
export function SessionExecutorHeader(props: { executor: PluginSessionExecutor }) {
  return (
    <span
      className={styles.executor}
      data-session-executor=""
      data-session-executor-brand={props.executor.brand}
    >
      <BrandIcon seed={props.executor.brand} fallback={null} size={20} />
      <span className={styles.executorName}>{props.executor.name}</span>
    </span>
  );
}
