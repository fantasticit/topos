import { useEffect, useState } from 'react';
import { Button, InputNumber, Select, Space, Switch } from 'antd';
import { SettingsRow } from '@topos/ui/v6.js';
import type { ResourcePolicy } from '../model/native-port.js';

export function ResourcePolicyForm(props: {
  policy: ResourcePolicy;
  prioritySupported: boolean;
  saving: boolean;
  onSave: (patch: Omit<ResourcePolicy, 'revision'>) => void;
  onDirty: (dirty: boolean) => void;
}) {
  const [draft, setDraft] = useState(props.policy);
  const dirty = JSON.stringify(draft) !== JSON.stringify(props.policy);
  const { onDirty } = props;
  useEffect(() => {
    onDirty(dirty);
    return () => onDirty(false);
  }, [dirty, onDirty]);
  return (
    <>
      <SettingsRow title="命令并发上限" description="留空表示不限；范围为 1–64。">
        <InputNumber
          aria-label="命令并发上限"
          min={1}
          max={64}
          precision={0}
          value={draft.maxConcurrentCommands}
          disabled={props.saving}
          onChange={(maxConcurrentCommands) => setDraft({ ...draft, maxConcurrentCommands })}
        />
      </SettingsRow>
      <SettingsRow
        title="进程优先级"
        description={
          props.prioritySupported
            ? '降低优先级可为其他应用保留响应能力。'
            : '当前系统不支持调整优先级。'
        }
      >
        <Select
          aria-label="进程优先级"
          value={draft.priority}
          disabled={props.saving || !props.prioritySupported}
          onChange={(priority) => setDraft({ ...draft, priority })}
          options={[
            { value: 'normal', label: '普通' },
            { value: 'low', label: '较低' },
            { value: 'lowest', label: '最低' },
          ]}
        />
      </SettingsRow>
      <SettingsRow
        title="限制构建工具线程"
        description="仅为支持的工具设置线程上限，保留命令显式指定的环境变量。"
      >
        <Switch
          aria-label="限制构建工具线程"
          checked={draft.capToolchainThreads}
          disabled={props.saving}
          onChange={(capToolchainThreads) => setDraft({ ...draft, capToolchainThreads })}
        />
      </SettingsRow>
      <Space>
        <Button disabled={!dirty || props.saving} onClick={() => setDraft(props.policy)}>
          还原
        </Button>
        <Button
          disabled={!dirty}
          loading={props.saving}
          onClick={() =>
            props.onSave({
              maxConcurrentCommands: draft.maxConcurrentCommands,
              priority: draft.priority,
              capToolchainThreads: draft.capToolchainThreads,
            })
          }
        >
          保存设置
        </Button>
      </Space>
    </>
  );
}
