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
      <h3>自动整理上下文</h3>
      <label className={styles.toolbar}>
        <Switch
          checked={policy.enabled}
          disabled={busy}
          onChange={(enabled) => update({ enabled })}
        />
        完成本轮后自动续接
      </label>
      <div className={styles.policyFields}>
        <label>
          提醒阈值（%）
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
          />
        </label>
        <label>
          续接阈值（%）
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
          />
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
        没有可靠的容量数据时，按完成轮次整理。摘要由当前 Agent
        生成并单独记录用量，不中断正在执行的任务。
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
