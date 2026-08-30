import { Card } from 'antd';
import { AgentIcon } from './AgentIcon.js';
import { expertIdentityOf } from './agent-identity.js';
import { EmptyState } from './EmptyState.js';
import styles from './app-panes.module.css';

export interface ExpertCatalogEntry {
  readonly name: string;
  readonly description?: string | undefined;
}

/** 专家配置目录的展示面，与可召唤的软件包目录分开。 */
export function ExpertGrid(props: {
  items: readonly ExpertCatalogEntry[];
  onOpen?: ((name: string) => void) | undefined;
}) {
  if (props.items.length === 0) {
    return <EmptyState title="没有符合条件的专家" description="请调整搜索词，或先添加专家配置。" />;
  }
  return (
    <div className={styles.expertGrid}>
      {props.items.map((item) => {
        const identity = expertIdentityOf(item.name);
        return (
          <Card
            key={item.name}
            className={styles.card ?? ''}
            data-connector-card="true"
            data-connector-kind="expert"
            data-asset-id={item.name}
            data-asset-description={item.description}
            role={props.onOpen === undefined ? undefined : 'button'}
            tabIndex={props.onOpen === undefined ? undefined : 0}
            onClick={() => props.onOpen?.(item.name)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                props.onOpen?.(item.name);
              }
            }}
          >
            <span className={styles.avatar} data-asset-avatar="true" data-tone={identity.tone}>
              <AgentIcon icon={identity.icon} size={18} />
            </span>
            <span className={styles.assetName}>{identity.label}</span>
            {identity.label === item.name ? null : (
              <span className={styles.assetId}>{item.name}</span>
            )}
            {item.description === undefined ? null : (
              <span className={styles.assetSummary}>{item.description}</span>
            )}
          </Card>
        );
      })}
    </div>
  );
}
