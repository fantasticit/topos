import { useState } from 'react';
import { ActionButton } from '@topos/ui/v6.js';
import type { ConnectorPort } from '../model/connector-port.js';
import type { ConnectorListing } from '../model/connector-types.js';
import type { AssistantProfile } from '../model/assistant-types.js';
import { ChannelSummarySettings } from './ChannelSummarySettings.js';
import { ConnectorCenter } from './ConnectorCenter.js';
import styles from './channel-settings.module.css';

/** 设置表面与消息会话共用同一控制面，配置结果立即由真实清单反映。 */
export function ChannelSettings({
  port,
  onOpen,
}: {
  port: ConnectorPort;
  onOpen(profile: AssistantProfile): void;
}) {
  const [data, setData] = useState<ConnectorListing>();
  const [error, setError] = useState(false);
  const [detailOpen, setDetailOpen] = useState(false);
  return (
    <div className={styles.page}>
      <ConnectorCenter port={port} onChanged={setData} onDetailChange={setDetailOpen} directory />
      <div hidden={detailOpen}>
        {data?.connections.map((connection) => (
          <ActionButton
            key={connection.id}
            disabled={port.assistants === undefined}
            onClick={async () => {
              try {
                const profile = await port.assistants?.open(
                  connection.assistantId ?? `channel-${connection.id}`,
                );
                if (profile !== undefined) {
                  onOpen(profile);
                }
              } catch {
                setError(true);
              }
            }}
          >
            打开{connection.name}会话
          </ActionButton>
        ))}
      </div>
      {error ? (
        <div role="alert">
          消息通道会话未能打开，请重试。
          <ActionButton onClick={() => setError(false)}>关闭提示</ActionButton>
        </div>
      ) : null}
      {data === undefined || detailOpen ? null : (
        <ChannelSummarySettings port={port.summaries} data={data} />
      )}
    </div>
  );
}
