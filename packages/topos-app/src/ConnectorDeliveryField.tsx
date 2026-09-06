import { Alert, Select } from 'antd';
import { useEffect, useState } from 'react';
import type { ConnectorPort } from './connector-commands.js';
import { AutomationField } from './AutomationField.js';
export function ConnectorDeliveryField(props: {
  port?: ConnectorPort | undefined;
  workspaceId: string;
  value?: string | undefined;
  onChange: (value: string) => void;
}) {
  const [options, setOptions] = useState<{ value: string; label: string }[]>([]);
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    void props.port?.load().then(
      (data) => {
        if (active) {
          setOptions(
            data.bindings
              .filter(
                (one) =>
                  one.workspaceId === props.workspaceId &&
                  data.connections.some((c) => c.id === one.connectionId && c.send),
              )
              .map((one) => ({
                value: one.id,
                label: `${data.connections.find((c) => c.id === one.connectionId)?.name ?? ''} · ${one.conversation}`,
              })),
          );
          setError(false);
        }
      },
      () => {
        if (active) {
          setError(true);
        }
      },
    );
    return () => {
      active = false;
    };
  }, [props.port, props.workspaceId]);
  if (props.port === undefined) {
    return null;
  }
  return (
    <AutomationField
      label="结果通知"
      optional
      hint="任务结束后发送到已绑定的消息会话。任务执行状态与通知投递状态分别记录。"
    >
      <Select
        aria-label="结果通知会话"
        allowClear
        placeholder="不发送通知"
        value={props.value || undefined}
        options={options}
        onChange={(value: string | undefined) => props.onChange(value ?? '')}
      />
      {error ? <Alert type="error" title="收件目标读取失败，请刷新页面后重试。" /> : null}
    </AutomationField>
  );
}
