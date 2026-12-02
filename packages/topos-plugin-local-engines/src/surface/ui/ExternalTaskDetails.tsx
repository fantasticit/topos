import { ExternalExecutionLogs } from './ExternalExecutionLogs.js';
import { ExternalTurnInfo } from './ExternalTurnInfo.js';
import { OperationError } from './OperationError.js';
import { useInspectedTask } from '../application/use-inspected-task.js';
import { TaskFailure } from './TaskFailure.js';
import { useEffect, useState } from 'react';
import { Tabs } from 'antd';
import { Button } from '@topos/ui/controls.js';
import { AppDrawer as Drawer } from '@topos/ui/shared/ui/AppOverlay.js';
import {
  TASK_STATUS_LABELS,
  type LocalEnginesPort,
  type ExternalTaskView,
} from '../model/types.js';
import styles from './external-agent.module.css';

export function ExternalTaskDetails(props: {
  initialTab?: 'input' | 'usage';
  open?: boolean;
  instructionId?: string | undefined;
  port: LocalEnginesPort;
  task: ExternalTaskView;
  sessionId: string;
  onClose: () => void;
  /** 重试这一轮：把同一句指令再发一次给同一个任务。不给这一格即不摆那个按钮。 */
  onRetry?: ((text: string) => void) | undefined;
  /**
   * 画在平台给的面板里：外框、标题栏与关闭由平台画，这里只给正文，标题经 `onTitle` 交给平台。
   * 缺省是自带抽屉。
   */
  frame?: 'drawer' | 'panel';
  onTitle?: ((title: string) => void) | undefined;
}) {
  const [tab, setTab] = useState<string>(props.initialTab ?? 'input');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { port, sessionId } = props;
  const { task, refresh: refreshTask } = useInspectedTask(
    port,
    sessionId,
    props.task,
    props.open !== false,
  );
  const active = ['running', 'queued', 'awaiting-authorization'].includes(task.status);
  const perform = async (action: () => Promise<void>, retainError = false) => {
    if (busy) {
      return;
    }
    setBusy(true);
    if (!retainError) {
      setError('');
    }
    try {
      await action();
      setError('');
    } catch (failure) {
      setError(String(failure));
    } finally {
      setBusy(false);
    }
  };
  const title = `${task.profile.name} · ${TASK_STATUS_LABELS[task.status] ?? task.status}`;
  const onTitle = props.onTitle;
  useEffect(() => {
    onTitle?.(title);
  }, [onTitle, title]);
  const body = (
    <div className={styles.center}>
      {/* 失败时第一屏只答两件事：为什么砸的、现在能做什么。 */}
      <TaskFailure task={task} port={port} onRetry={props.onRetry} />
      <ExternalDelivery task={task} />
      <Tabs
        activeKey={tab}
        onChange={setTab}
        items={[
          { key: 'input', label: '发送内容' },
          { key: 'usage', label: '用量' },
          { key: 'logs', label: '执行日志' },
        ]}
      />
      <ExternalTurnInfo
        port={port}
        sessionId={sessionId}
        task={task}
        instructionId={props.instructionId}
        section={tab}
      />
      <ExternalExecutionLogs
        key={JSON.stringify([sessionId, task.id])}
        active={tab === 'logs' && props.open !== false}
        port={port}
        sessionId={sessionId}
        task={task}
      />
      {task.queue.length > 0 ? (
        <details className={styles.details} open>
          <summary>排队指令（{task.queue.length}）</summary>
          <ol>
            {task.queue.map((item) => (
              <li key={item.id}>{item.text}</li>
            ))}
          </ol>
        </details>
      ) : null}
      {active ? (
        <div className={styles.actions}>
          <Button
            danger
            disabled={busy}
            onClick={() => void perform(() => port.cancel(sessionId, task.id))}
          >
            停止执行并取消排队指令
          </Button>
        </div>
      ) : null}
      {error ? (
        <OperationError
          title="运行详情操作未完成"
          error={error}
          guidance="请刷新任务状态，再重新选择需要执行的操作。原始原因可在错误详情中查看。"
          busy={busy}
          retry={() =>
            void perform(async () => {
              await refreshTask();
            }, true)
          }
        />
      ) : null}
    </div>
  );
  if (props.frame === 'panel') {
    return body;
  }
  return (
    <Drawer
      open={props.open ?? true}
      title={title}
      size="large"
      styles={{ wrapper: { maxWidth: '100vw' } }}
      destroyOnHidden
      onClose={props.onClose}
    >
      {body}
    </Drawer>
  );
}

/** 交付概览：这一轮在哪儿干的、花了多少。元信息在整扇窗里只出现这一次。 */
function ExternalDelivery(props: { task: ExternalTaskView }) {
  const turn = props.task.turns?.at(-1);
  const usage = turn?.usage;
  return (
    <section className={styles.center} data-external-delivery={props.task.id}>
      <h3>交付</h3>
      <dl className={styles.details} data-external-detail-cwd={props.task.directory.cwd}>
        <dt>执行目录</dt>
        <dd>{props.task.directory.cwd}</dd>
        {usage === undefined ? null : (
          <>
            <dt>用量</dt>
            <dd>
              ↑ {usage.inputTokens.toLocaleString()} · ↓ {usage.outputTokens.toLocaleString()}
            </dd>
          </>
        )}
      </dl>
    </section>
  );
}
