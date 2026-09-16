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
        增量投递已确认会话的上下文
      </label>
      <p className={styles.muted}>关闭后每轮重建公开历史快照，投递审计继续保留。</p>
      {error ? <Alert type="error" title={error} /> : null}
    </section>
  );
}
