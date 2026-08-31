import { Card, Empty } from 'antd';
import styles from './workflow-grid.module.css';

export interface WorkflowCatalogEntry {
  readonly name: string;
  readonly description?: string | undefined;
}

/** 流程模板的只读目录；编辑动作由所属控制器提供。 */
export function WorkflowGrid(props: {
  items: readonly WorkflowCatalogEntry[];
  onOpen?: ((name: string) => void) | undefined;
}) {
  if (props.items.length === 0) {
    return <Empty description="没有可显示的流程模板" />;
  }
  return (
    <div className={styles.grid}>
      {props.items.map((item) => (
        <Card
          key={item.name}
          className={styles.card ?? ''}
          data-connector-card="true"
          data-connector-kind="workflow"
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
          <span className={styles.assetName}>{item.name}</span>
          {item.description === undefined ? null : (
            <span className={styles.assetSummary}>{item.description}</span>
          )}
        </Card>
      ))}
    </div>
  );
}
