import { useState } from 'react';
import { Alert, Switch } from 'antd';
import type { ExternalAgentPort } from '../model/types.js';
import styles from './monitor.module.css';

export function IncrementalContextSetting(props: { enabled: boolean; port: ExternalAgentPort }) {
  const [enabled, setEnabled] = useState(props.enabled);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async (next: boolean) => {
    setBusy(true);
    try {
      await props.port.setIncrementalContext?.(next);
      setEnabled(next);
      setError('');
    } catch (failure) {
      setError(String(failure));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className={styles.stack}>
      <label className={styles.toolbar}>
        <Switch
          checked={enabled}
          loading={busy}
          disabled={!props.port.setIncrementalContext}
          onChange={(next) => void save(next)}
        />
        增量发送对话
      </label>
      <p className={styles.muted}>
        只发送尚未确认接收的内容。关闭后每轮发送公开历史，运行记录仍完整保留。
      </p>
      {error ? <Alert type="error" title={error} /> : null}
    </section>
  );
}
