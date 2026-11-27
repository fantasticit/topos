import { useCallback, useState } from 'react';
import { ResourcePolicyForm } from './ResourcePolicyForm.js';
import { Button, Space } from 'antd';
import { SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import { usePreferenceResource } from '@/features/preferences/application/index.js';
import type { NativeCall, ResourcePolicy } from '../model/native-port.js';
import { NativeState } from './NativeState.js';
import { useWindowDraft } from '@/shared/ui/use-window-draft.js';

/** 保存采用宿主修订号；预设由宿主按当前机器能力计算。 */
export function ExecutionResourceSettings(props: {
  call: NativeCall;
  visible: boolean;
  onDirty?: (dirty: boolean) => void;
}) {
  const resource = usePreferenceResource<ResourcePolicy>(
    props.call,
    'desktop.resources.read',
    {},
    props.visible,
  );
  const capabilities = usePreferenceResource<{ priority: boolean }>(
    props.call,
    'desktop.resources.capabilities',
    {},
    props.visible,
  );
  const policy = resource.value;
  const [dirty, setDirty] = useState(false);
  useWindowDraft(dirty, resource.saving ? 1 : 0);
  const onDirty = props.onDirty;
  const reportDirty = useCallback(
    (value: boolean) => {
      setDirty(value);
      onDirty?.(value);
    },
    [onDirty],
  );
  const change = (method: string, params: Record<string, unknown>) => {
    if (policy) {
      void resource
        .execute(() => props.call(method, { expectedRevision: policy.revision, ...params }))
        .catch(() => undefined);
    }
  };
  const save = (patch: Partial<ResourcePolicy>) => change('desktop.resources.save', { patch });
  return (
    <SettingsGroup title="执行资源" id="execution-resources">
      <NativeState {...resource} retry={resource.refresh} />
      <SettingsRow title="资源预设" description="仅影响后续启动的本机命令；不终止正在运行的任务。">
        <Space wrap>
          {(
            [
              ['full', '全速执行'],
              ['balanced', '均衡'],
              ['background', '后台节能'],
            ] as const
          ).map(([preset, label]) => (
            <Button
              key={preset}
              disabled={
                !policy ||
                resource.saving ||
                dirty ||
                (preset !== 'full' && capabilities.value?.priority !== true)
              }
              onClick={() => change('desktop.resources.preset', { preset })}
            >
              {label}
            </Button>
          ))}
        </Space>
      </SettingsRow>
      {policy ? (
        <ResourcePolicyForm
          key={policy.revision}
          policy={policy}
          prioritySupported={capabilities.value?.priority === true}
          saving={resource.saving}
          onSave={save}
          onDirty={reportDirty}
        />
      ) : null}
    </SettingsGroup>
  );
}
