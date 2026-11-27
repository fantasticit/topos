import { useEffect, useState } from 'react';
import { Button } from 'antd';
import type { AutomationControlBridge } from '../data/automation-types.js';
import styles from './automation-local.module.css';

type State =
  'running' | 'succeeded' | 'failed' | 'skipped' | 'cancelled' | 'blocked' | 'interrupted';
const labels: Record<State, string> = {
  running: '执行中',
  succeeded: '已完成',
  failed: '失败',
  skipped: '已跳过',
  cancelled: '已取消',
  blocked: '已阻止',
  interrupted: '已中断',
};
interface Execution {
  state: State;
  output: string;
  exitCode?: number | null;
}
function decode(value: unknown): Execution | null {
  if (value === null) {
    return null;
  }
  const raw = (value as { value?: Record<string, unknown> }).value;
  if (!raw || typeof raw.output !== 'string' || !Object.hasOwn(labels, String(raw.state))) {
    throw new Error('执行记录不可用');
  }
  return {
    state: raw.state as State,
    output: raw.output,
    ...(typeof raw.exitCode === 'number' || raw.exitCode === null
      ? { exitCode: raw.exitCode }
      : {}),
  };
}
/** 执行记录按需读取，不重新执行；取消等待宿主结算后再读取真实结果。 */
export function AutomationExecutionRecord({
  bridge,
  taskId,
  windowKey,
}: {
  bridge: AutomationControlBridge;
  taskId: string;
  windowKey: string;
}) {
  const [record, setRecord] = useState<Execution | null>();
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setFailed(false);
    setRecord(undefined);
    void bridge
      .call('automation.execution.read', { windowKey })
      .then((result) => {
        if (active) {
          setRecord(decode(result));
        }
      })
      .catch(() => {
        if (active) {
          setFailed(true);
        }
      });
    return () => {
      active = false;
    };
  }, [bridge, windowKey, revision]);
  let statusText = '正在读取执行记录…';
  if (record === null) {
    statusText = '该次运行没有本机脚本记录。';
  } else if (record !== undefined) {
    statusText = labels[record.state];
  }
  return (
    <section className={styles.panel}>
      {failed ? (
        <p role="alert">执行记录读取失败，请刷新重试。</p>
      ) : (
        <p role="status">{statusText}</p>
      )}
      <Button disabled={pending} onClick={() => setRevision((value) => value + 1)}>
        刷新执行记录
      </Button>
      {record?.state === 'running' ? (
        <Button
          loading={pending}
          disabled={pending}
          onClick={() => {
            setPending(true);
            setFailed(false);
            void bridge
              .call('automation.execution.cancel', { taskId })
              .then(() => setRevision((value) => value + 1))
              .catch(() => setFailed(true))
              .finally(() => setPending(false));
          }}
        >
          取消此自动化的脚本运行
        </Button>
      ) : null}
      {record?.state === 'running' ? (
        <p>取消会停止此自动化的全部在途脚本，并等待结果记录完成。</p>
      ) : null}
      {record?.exitCode === undefined ? null : <p>退出码：{record.exitCode ?? '未提供'}</p>}
      {record ? <pre className={styles.output}>{record.output || '暂无输出。'}</pre> : null}
    </section>
  );
}
