import { useState } from 'react';
import { Alert, Button, InputNumber, Switch } from 'antd';
import type { ContextPolicy } from '../model/monitor.js';
import type { ExternalAgentPort } from '../model/types.js';
import styles from './monitor.module.css';

export function ContextPolicyForm(props: { policy: ContextPolicy; port: ExternalAgentPort }) {
  const [policy, setPolicy] = useState(props.policy);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const update = (patch: Partial<ContextPolicy>) => {
    setPolicy((current) => ({ ...current, ...patch }));
    setSaved(false);
  };
  const save = async () => {
    if (!props.port.setContextPolicy) {
      return;
    }
    setBusy(true);
    try {
      await props.port.setContextPolicy(policy);
      setError('');
      setSaved(true);
    } catch (failure) {
      setError(String(failure));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className={styles.stack} aria-label="自动摘要与续接设置">
      <h3>自动摘要与续接</h3>
      <label className={styles.toolbar}>
        <Switch
          checked={policy.enabled}
          disabled={busy}
          onChange={(enabled) => update({ enabled })}
        />
        在安全轮次边界自动续接
      </label>
      <div className={styles.toolbar}>
        <label>
          提醒阈值{' '}
          <InputNumber
            aria-label="提醒阈值百分比"
            min={1}
            max={94}
            value={Math.round(policy.warnRatio * 100)}
            onChange={(value) => {
              if (value !== null) {
                update({ warnRatio: value / 100 });
              }
            }}
          />{' '}
          %
        </label>
        <label>
          续接阈值{' '}
          <InputNumber
            aria-label="续接阈值百分比"
            min={2}
            max={95}
            value={Math.round(policy.rotateRatio * 100)}
            onChange={(value) => {
              if (value !== null) {
                update({ rotateRatio: value / 100 });
              }
            }}
          />{' '}
          %
        </label>
        <label>
          周期轮次{' '}
          <InputNumber
            aria-label="周期轮次"
            min={1}
            max={100}
            value={policy.maxTurns}
            onChange={(value) => {
              if (value !== null) {
                update({ maxTurns: value });
              }
            }}
          />
        </label>
      </div>
      <p className={styles.muted}>
        上下文未提供时使用周期策略。摘要由当前外部 Agent
        生成，计入独立用量；当前业务轮次不会因阈值被中断。
      </p>
      <div>
        <Button
          loading={busy}
          disabled={!props.port.setContextPolicy || props.port.connected?.() === false}
          onClick={() => void save()}
        >
          保存续接设置
        </Button>
      </div>
      {error ? <Alert type="error" title={error} /> : null}
      {saved && !error ? <Alert type="success" title="续接设置已保存。" /> : null}
    </section>
  );
}
