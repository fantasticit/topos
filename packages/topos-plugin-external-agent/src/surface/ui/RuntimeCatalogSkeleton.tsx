import styles from './external-agent.module.css';

export function RuntimeCatalogSkeleton() {
  return (
    <div
      className={`${styles.grid} ${styles.catalogSkeleton}`}
      data-agent-runtime-loading="true"
      aria-label="正在加载 Agent 运行时配置"
      aria-busy="true"
    >
      {[0, 1].map((key) => (
        <div className={`${styles.card} ${styles.skeletonCard}`} key={key} aria-hidden="true">
          <span />
          <span />
          <span />
          <span />
        </div>
      ))}
    </div>
  );
}
