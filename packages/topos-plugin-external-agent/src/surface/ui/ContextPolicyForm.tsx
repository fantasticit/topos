import { WaitButton } from '@topos/ui/shared/ui/WaitButton.js';
import { useState } from 'react';
import { Alert, Form, InputNumber } from 'antd';
import { SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import { Switch } from '@topos/ui/controls.js';
import type { ContextPolicy } from '../model/monitor.js';
import type { ExternalAgentPort } from '../model/types.js';
import styles from './monitor.module.css';
import { OperationError } from './OperationError.js';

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
    <SettingsGroup title="自动整理上下文">
      <SettingsRow title="自动整理" description="达到阈值后，在下一轮任务开始前整理上下文。">
        <Switch
          aria-label="自动整理上下文"
          checked={policy.enabled}
          disabled={busy}
          onChange={(enabled) => update({ enabled })}
        />
      </SettingsRow>
      <Form layout="vertical" className={styles.policyForm} onFinish={() => void save()}>
        <div className={styles.policyFields}>
          <Form.Item label="上下文提醒阈值（%）">
            <InputNumber
              disabled={busy}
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
          </Form.Item>
          <Form.Item label="上下文整理阈值（%）">
            <InputNumber
              disabled={busy}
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
          </Form.Item>
          <Form.Item label="缺少容量数据时的整理间隔（轮）">
            <InputNumber
              disabled={busy}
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
          </Form.Item>
        </div>
        <p className={styles.muted}>
          达到阈值后，在后续任务开始前整理；没有有效的容量或输入数据时，才按指定轮次间隔整理。
          摘要由当前 Agent 生成并单独记录用量，不中断正在执行的任务。
        </p>
        <div>
          <WaitButton
            htmlType="submit"
            waiting={busy}
            disabled={!props.port.setContextPolicy || props.port.connected?.() === false}
          >
            保存续接设置
          </WaitButton>
        </div>
      </Form>
      {error ? (
        <OperationError
          title="尚未确认保存设置"
          error={error}
          guidance="保存请求未成功完成。请核对阈值后再次保存；原始原因可在错误详情中查看。"
        />
      ) : null}
      {saved && !error ? <Alert type="success" title="续接设置已保存。" /> : null}
    </SettingsGroup>
  );
}
