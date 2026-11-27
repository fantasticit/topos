import { Alert, Button, Empty, Skeleton } from 'antd';
import type { ViewState } from './fixtures.js';
import styles from './preview.module.css';

export function StateView({
  state,
  reset,
  emptyTitle = '还没有记录',
}: {
  state: ViewState;
  reset: () => void;
  emptyTitle?: string;
}) {
  if (state === 'loading') {
    return (
      <div className={styles.state ?? ''}>
        <Skeleton active paragraph={{ rows: 5 }} />
      </div>
    );
  }
  if (state === 'failed') {
    return (
      <div className={styles.state ?? ''}>
        <Alert
          type="error"
          showIcon
          title="记录暂时无法读取"
          description="本地草稿已保留，可重新读取。"
          action={<Button onClick={reset}>重试</Button>}
        />
      </div>
    );
  }
  return (
    <div className={styles.state ?? ''}>
      <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={emptyTitle}>
        <Button onClick={reset}>查看样例</Button>
      </Empty>
    </div>
  );
}
