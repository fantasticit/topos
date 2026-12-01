import { useState } from 'react';
import { Button } from '@topos/ui/controls.js';
import type { ExternalAgentPort, ExternalTaskView } from '../model/types.js';
import { retryTextOf, retryDisabled } from '../model/task-view.js';
import { RECOVERY_ACTION_LABELS } from '../model/recovery.js';
import { OperationError } from './OperationError.js';
import styles from './external-agent.module.css';

const GENERIC_GUIDANCE =
  '请查看错误详情与执行日志，确认实际结果后再重试；也可以回到对话重新发送指令。';
const PLATFORM_DENIED = '本机程序启动失败，请查看应用日志并重试。';

/**
 * 按失败类别选已批准的提示（P0-A）：程序更新（N18）与登录失效（N20）给出对应的下一步，
 * 平台拒绝启动只说既有的那句，不把内部拒绝码摆给用户；说不出类别的保持原样。
 */
function guidanceOf(task: ExternalTaskView): string {
  if (task.failureCause === 'program-changed') {
    return `本机 ${task.profile.name} 已更新，程序授权已失效；请重新授权后继续。`;
  }
  if (task.failureCause === 'signed-out') {
    return `${task.profile.name} 登录已失效，请在终端重新登录后重新检测。`;
  }
  return GENERIC_GUIDANCE;
}

export function TaskFailure({
  task,
  port,
  onRetry,
}: {
  task: ExternalTaskView;
  port: ExternalAgentPort;
  onRetry?: ((text: string) => void) | undefined;
}) {
  const [authorizing, setAuthorizing] = useState(false);
  const text = retryTextOf(task);
  if (task.status !== 'failed' || !text) {
    return null;
  }
  const reauthorize =
    task.failureCause === 'program-changed' && port.authorize !== undefined
      ? () => {
          setAuthorizing(true);
          // 检查与运行两份授权一次确认；确认后用户按「重试这一轮」继续。
          void port
            .authorize?.(task.profile, 'both')
            .catch(() => false)
            .finally(() => setAuthorizing(false));
        }
      : undefined;
  return (
    <section
      className={styles.center}
      data-external-failure={task.id}
      data-external-failure-cause={task.failureCause}
    >
      <OperationError
        title="该轮任务执行失败"
        error={
          task.failureCause === 'platform-denied'
            ? PLATFORM_DENIED
            : (task.error ?? '运行时未提供具体原因。')
        }
        guidance={guidanceOf(task)}
      />
      {onRetry || reauthorize ? (
        <div className={styles.actions}>
          {reauthorize ? (
            <Button
              data-external-failure-action="reauthorize"
              loading={authorizing}
              aria-busy={authorizing}
              onClick={reauthorize}
            >
              {RECOVERY_ACTION_LABELS.reauthorize}
            </Button>
          ) : null}
          {onRetry ? (
            <Button
              type="primary"
              data-external-retry={task.id}
              disabled={retryDisabled(onRetry, task, port)}
              onClick={() => onRetry(text)}
            >
              重试这一轮
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
