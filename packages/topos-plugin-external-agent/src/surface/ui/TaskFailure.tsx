import { Button } from '@topos/ui/controls.js';
import type { ExternalAgentPort, ExternalTaskView } from '../model/types.js';
import { retryTextOf, retryDisabled } from '../model/task-view.js';
import { OperationError } from './OperationError.js';
import styles from './external-agent.module.css';

export function TaskFailure({
  task,
  port,
  onRetry,
}: {
  task: ExternalTaskView;
  port: ExternalAgentPort;
  onRetry?: ((text: string) => void) | undefined;
}) {
  const text = retryTextOf(task);
  if (task.status !== 'failed' || !text) {
    return null;
  }
  return (
    <section className={styles.center} data-external-failure={task.id}>
      <OperationError
        title="该轮任务执行失败"
        error={task.error ?? '运行时未提供具体原因。'}
        guidance="请查看错误详情与执行日志，确认实际结果后再重试；也可以回到对话重新发送指令。"
      />
      {onRetry ? (
        <div className={styles.actions}>
          <Button
            type="primary"
            data-external-retry={task.id}
            disabled={retryDisabled(onRetry, task, port)}
            onClick={() => onRetry(text)}
          >
            重试这一轮
          </Button>
        </div>
      ) : null}
    </section>
  );
}
