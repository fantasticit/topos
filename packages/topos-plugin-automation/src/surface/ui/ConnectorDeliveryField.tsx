import { Alert, Select } from 'antd';
import { useEffect, useState } from 'react';

import type { ConnectorPort } from '../model/connector-port.js';
import styles from './connector-delivery-field.module.css';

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
                  data.connections.some(
                    (connection) => connection.id === one.connectionId && connection.send,
                  ),
              )
              .map((one) => ({
                value: one.id,
                label: `${data.connections.find((connection) => connection.id === one.connectionId)?.name ?? ''} · ${one.conversation}`,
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
    <div className={styles.field}>
      <span className={styles.label}>
        结果通知<span className={styles.optional}>（可选）</span>
      </span>
      <Select
        aria-label="结果通知会话"
        allowClear
        placeholder="不发送通知"
        value={props.value || undefined}
        options={options}
        onChange={(value: string | undefined) => props.onChange(value ?? '')}
      />
      {error ? <Alert type="error" title="收件目标读取失败，请刷新页面后重试。" /> : null}
      <span className={styles.hint}>
        任务结束后发送到已绑定的消息会话。任务执行状态与通知投递状态分别记录。
      </span>
    </div>
  );
}
