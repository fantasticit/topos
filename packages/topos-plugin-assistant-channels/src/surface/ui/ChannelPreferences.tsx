import { WaitButton } from '@topos/ui/shared/ui/WaitButton.js';
import { Form, Select } from 'antd';
import { Switch } from '@topos/ui/controls.js';
import { SettingsGroup } from '@topos/ui/v6.js';
import type { AssistantProfile } from '../model/assistant-types.js';

/** 执行配置与通道开关放在同一设置窗口，不再打开助理管理。 */
export function ChannelPreferences({
  profile,
  workspaces,
  models,
  busy,
  disabled,
  onSave,
}: {
  profile: AssistantProfile;
  workspaces: { id: string; name: string }[];
  models: readonly { id: string; displayName: string }[];
  busy: boolean;
  disabled?: boolean;
  onSave: (draft: AssistantProfile) => void;
}) {
  return (
    <SettingsGroup title="新任务默认" description="此设置用于后续创建的任务。">
      <Form
        key={`${profile.id}-${profile.revision}`}
        layout="vertical"
        initialValues={profile}
        onFinish={(values) => {
          if (!busy && !disabled) {
            onSave({ ...profile, ...values });
          }
        }}
      >
        <Form.Item label="任务工作区" name="workspaceId" rules={[{ required: true }]}>
          <Select options={workspaces.map((one) => ({ value: one.id, label: one.name }))} />
        </Form.Item>
        <Form.Item label="任务权限" name="sandboxMode">
          <Select
            options={[
              { value: 'read-only', label: '只读' },
              { value: 'workspace-write', label: '允许写入工作区' },
            ]}
          />
        </Form.Item>
        <Form.Item label="模型" name="modelProfileId">
          <Select
            allowClear
            placeholder="使用默认模型"
            options={models.map((one) => ({ value: one.id, label: one.displayName }))}
          />
        </Form.Item>
        <Form.Item label="启用通道任务" name="enabled" valuePropName="checked">
          <Switch />
        </Form.Item>
        <WaitButton htmlType="submit" waiting={busy} disabled={disabled === true && !busy}>
          保存任务设置
        </WaitButton>
      </Form>
    </SettingsGroup>
  );
}
