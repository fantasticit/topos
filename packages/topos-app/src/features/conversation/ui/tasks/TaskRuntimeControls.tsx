import { Button, Switch } from 'antd';
import { useEffect, useState } from 'react';
import type { TaskRef } from '../../model/history-actions.js';
import styles from './task-management.module.css';
import type {
  RuntimeTaskControlPort,
  RuntimeTaskControl,
} from '../../model/task-runtime-controls.js';
export type {
  RuntimeTaskControlPort,
  RuntimeTaskControl,
} from '../../model/task-runtime-controls.js';
export function TaskRuntimeControls(props: {
  port: RuntimeTaskControlPort | undefined;
  taskRef: TaskRef;
}) {
  const [items, setItems] = useState<readonly RuntimeTaskControl[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [generation, setGeneration] = useState(0);
  const { port } = props;
  const { workspaceId, sessionId } = props.taskRef;
  useEffect(() => {
    let active = true;
    setItems(undefined);
    if (port) {
      setBusy(true);
      void port
        .list({ workspaceId, sessionId })
        .then(
          (value) => {
            if (active) {
              setItems(value);
              setError('');
            }
          },
          () => {
            if (active) {
              setError('未能读取本轮能力，请重试。');
            }
          },
        )
        .finally(() => {
          if (active) {
            setBusy(false);
          }
        });
    }
    return () => {
      active = false;
    };
  }, [port, workspaceId, sessionId, generation]);
  if (!port) {
    return (
      <p className={styles.notice} role="status">
        本轮能力控制未连接，当前任务的其他功能仍可使用。
      </p>
    );
  }
  const change = async (item: RuntimeTaskControl, enabled: boolean) => {
    setBusy(true);
    setError('');
    try {
      await port.set(
        { workspaceId, sessionId },
        { id: item.id, enabled, expectedRevision: item.revision },
      );
      setGeneration((value) => value + 1);
    } catch {
      setError('能力设置未保存，请重新读取后重试。');
    } finally {
      setBusy(false);
    }
  };
  return (
    <section aria-label="本轮可用能力">
      {error ? (
        <p role="alert">
          {error}
          <Button onClick={() => setGeneration((value) => value + 1)}>重试</Button>
        </p>
      ) : null}
      {busy && !items ? <p role="status">正在读取本轮能力……</p> : null}
      {items?.map((item) => (
        <div className={styles.row} key={item.id}>
          <div>
            <strong>{item.title}</strong>
            {item.reason ? <p className={styles.notice}>{item.reason}</p> : null}
          </div>
          <Switch
            aria-label={item.title}
            checked={item.enabled}
            disabled={busy || !item.available}
            onChange={(enabled) => void change(item, enabled)}
          />
        </div>
      ))}
      {items?.length === 0 ? <p className={styles.notice}>当前没有可按任务调整的能力。</p> : null}
    </section>
  );
}
