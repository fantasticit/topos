import { BackButton } from '@topos/ui/shared/ui/BackButton.js';
import { WaitSkeleton } from '@topos/ui/shared/ui/WaitSkeleton.js';
import { Alert } from 'antd';
import { Button } from '@topos/ui/controls.js';
import { MagnifyingGlass, Tray, WarningCircle } from '@phosphor-icons/react';
import { EmptyState } from '@topos/ui/shared/ui/EmptyState.js';
import { ErrorDetails, OperationError } from './OperationError.js';
import styles from './monitor.module.css';

export function MonitorFeedback(props: {
  online: boolean;
  error: string;
  loading: boolean;
  rows: number;
  partial: boolean;
  filter: string;
  onClear: () => void;
  onRetry: () => void;
  onLoadMore: () => void;
  onReturn: () => void;
}) {
  if (!props.online) {
    return (
      <Alert
        type="warning"
        title="与后台服务的连接已断开"
        description="状态可能已变化。连接恢复后会自动更新，当前无法执行远端操作。"
      />
    );
  }
  if (props.error) {
    if (props.rows > 0) {
      return (
        <OperationError
          title="运行状态更新失败"
          error={props.error}
          guidance="当前保留已读取的记录。请重新加载以获取最新状态。"
          retry={props.onRetry}
          busy={props.loading}
        />
      );
    }
    return (
      <EmptyState
        compact
        icon={<WarningCircle size={18} />}
        title="暂时无法读取运行状态"
        description="尚未取得有效结果，请重试。此时无法判断是否有运行记录。"
        action={
          <div className={styles.stack}>
            <Button
              className={styles.feedbackAction ?? ''}
              loading={props.loading}
              disabled={props.loading}
              onClick={props.onRetry}
            >
              重新加载
            </Button>
            <ErrorDetails error={props.error} />
          </div>
        }
      />
    );
  }
  if (props.rows > 0) {
    return null;
  }
  if (props.loading) {
    return <WaitSkeleton className={styles.feedbackLoading} label="正在读取运行状态" />;
  }
  if (props.partial) {
    return (
      <EmptyState
        compact
        icon={<MagnifyingGlass size={18} />}
        title="还有运行记录尚未加载"
        description="已加载的记录中没有匹配结果，继续加载后再检查当前筛选。"
        action={
          <Button className={styles.feedbackAction ?? ''} onClick={props.onLoadMore}>
            继续加载
          </Button>
        }
      />
    );
  }
  if (props.filter !== 'all') {
    return (
      <EmptyState
        compact
        icon={<MagnifyingGlass size={18} />}
        title={props.filter === 'running' ? '当前没有正在执行的任务' : '当前筛选下没有运行记录'}
        description="可以查看已完成或其他状态的任务。"
        action={
          <Button className={styles.feedbackAction ?? ''} onClick={props.onClear}>
            查看全部状态
          </Button>
        }
      />
    );
  }
  return (
    <EmptyState
      compact
      icon={<Tray size={18} />}
      title="还没有 Agent 运行记录"
      description="在输入框中输入 @，选择 Agent 后发送任务。"
      action={
        <BackButton className={styles.feedbackAction ?? ''} onClick={props.onReturn}>
          返回输入区
        </BackButton>
      }
    />
  );
}
