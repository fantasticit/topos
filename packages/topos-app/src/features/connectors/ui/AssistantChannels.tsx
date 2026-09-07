import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Empty, Spin, Switch, Tag } from 'antd';
import type { ConnectorPort } from '../model/connector-port.js';
import type {
  Connection,
  ConnectorDefinition,
  ConnectorListing,
} from '../model/connector-types.js';
import { AppModal } from '@/shared/ui/AppOverlay.js';
import { ConnectorProviderIcon } from './ConnectorProviderIcon.js';
import { ConnectorCenter } from './ConnectorCenter.js';
import { ConnectorSetup } from './ConnectorSetup.js';
import styles from './assistant-channels.module.css';

/** 助理的消息入口；连接按钮直接进入提供方授权，不经过业务连接器目录。 */
export function AssistantChannels({ port }: { port: ConnectorPort }) {
  const [data, setData] = useState<ConnectorListing>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [setup, setSetup] = useState<{
    definition: ConnectorDefinition;
    connection?: Connection;
  }>();
  const [removing, setRemoving] = useState<Connection>();
  const load = useCallback(async () => setData(await port.load()), [port]);
  useEffect(() => {
    void load().catch(() => setError('远程通道读取失败，请重试。'));
  }, [load]);
  const operate = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await action();
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '操作未完成，请重试。');
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className={styles.root}>
      <header>
        <h3>远程通道</h3>
        <p>连接微信或飞书后，可从手机向此助理发送任务，结果会回复到原会话。</p>
      </header>
      {error && (
        <Alert
          type="error"
          showIcon
          title={error}
          action={<Button onClick={() => void operate(load)}>重试</Button>}
        />
      )}
      {!data && !error && <Spin />}
      {data?.catalog.length === 0 && (
        <Empty description="暂无可用的远程通道，请在插件设置中启用消息通道。" />
      )}
      <div className={styles.grid}>
        {data?.catalog.map((definition) => {
          const connections = data.connections.filter((one) => one.provider === definition.id);
          return (
            <article
              className={styles.card}
              key={definition.id}
              aria-label={`${definition.name}远程通道`}
            >
              <div className={styles.heading}>
                <ConnectorProviderIcon definition={definition} size={36} />
                <h4>{definition.id === 'weixin' ? '微信助理' : definition.name}</h4>
                {connections.length === 0 && (
                  <Button type="primary" disabled={busy} onClick={() => setSetup({ definition })}>
                    连接
                  </Button>
                )}
              </div>
              <p>{definition.description}</p>
              {connections.map((connection) => (
                <div key={connection.id} className={styles.connection}>
                  <div className={styles.heading}>
                    <span className={styles.name}>{connection.name}</span>
                    <Tag>{connection.health === 'ready' ? '已连接' : '需要检查连接'}</Tag>
                    <Button disabled={busy} onClick={() => setRemoving(connection)}>
                      取消连接
                    </Button>
                  </div>
                  <div className={styles.controls}>
                    <label>
                      接收任务
                      <Switch
                        size="small"
                        checked={connection.receive}
                        disabled={busy}
                        onChange={(receive) =>
                          void operate(() => port.update(connection, receive, connection.send))
                        }
                      />
                    </label>
                    <label>
                      回复结果
                      <Switch
                        size="small"
                        checked={connection.send}
                        disabled={busy}
                        onChange={(send) =>
                          void operate(() => port.update(connection, connection.receive, send))
                        }
                      />
                    </label>
                    <Button
                      type="text"
                      size="small"
                      disabled={busy}
                      onClick={() => setSetup({ definition, connection })}
                    >
                      重新绑定
                    </Button>
                  </div>
                </div>
              ))}
            </article>
          );
        })}
      </div>
      <Button type="text" size="small" onClick={() => setAdvanced(true)}>
        投递记录与高级设置
      </Button>
      <AppModal
        open={advanced}
        title="远程通道管理"
        width={1000}
        footer={null}
        onCancel={() => {
          setAdvanced(false);
          void operate(load);
        }}
      >
        {advanced && <ConnectorCenter port={port} />}
      </AppModal>
      <p className={styles.note}>
        任务使用此助理的工作区、模型和权限。本机需要保持运行并连接网络。
      </p>
      {setup && data && (
        <ConnectorSetup
          {...setup}
          port={port}
          workspaces={data.workspaces}
          onClose={() => setSetup(undefined)}
          onSaved={() => {
            setSetup(undefined);
            void operate(load);
          }}
        />
      )}
      <AppModal
        open={removing !== undefined}
        title="取消远程连接"
        okText="取消连接"
        confirmLoading={busy}
        onCancel={() => setRemoving(undefined)}
        onOk={() =>
          void operate(async () => {
            if (removing) {
              await port.remove(removing);
            }
            setRemoving(undefined);
          })
        }
      >
        <p>取消后，此通道将停止接收任务和发送回复。已有对话记录保留，需要时可重新扫码绑定。</p>
      </AppModal>
    </section>
  );
}
