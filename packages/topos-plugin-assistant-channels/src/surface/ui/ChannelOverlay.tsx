import { Alert, Button, Empty, Select, Spin, Switch } from 'antd';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { randomSurfaceId, type PluginSurfaceClient } from '@topos/plugin-ui-api';
import { OwnedPopconfirm } from '@topos/ui/shared/ui/OwnedPopconfirm.js';

import { assistantChannelPort } from '../model/assistant-channel-port.js';
import type { AssistantProfile } from '../model/assistant-types.js';
import type { ConnectorListing } from '../model/connector-types.js';
import { assistantChannelSurfacePort } from '../surface-service.js';
import { ChannelPreferences } from './ChannelPreferences.js';
import { ConnectorProviderIcon } from './ConnectorProviderIcon.js';
import { ConnectorSetup } from './ConnectorSetup.js';

interface OverlaySnapshot {
  readonly data: ConnectorListing;
  readonly profile: AssistantProfile;
}

function sessionIdOf(value: unknown): string | null {
  return typeof value === 'object' &&
    value !== null &&
    typeof (value as { sessionId?: unknown }).sessionId === 'string'
    ? ((value as { sessionId: string }).sessionId ?? null)
    : null;
}

function messageOf(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.trim() === '' ? '操作未能完成。请检查插件状态后重试。' : message;
}

export function ChannelOverlay(props: {
  readonly client: PluginSurfaceClient;
  readonly models: readonly { readonly id: string; readonly displayName: string }[];
}) {
  const port = useMemo(() => assistantChannelSurfacePort(props.client), [props.client]);
  const [snapshot, setSnapshot] = useState<OverlaySnapshot>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reauthorize, setReauthorize] = useState(false);
  const [testBinding, setTestBinding] = useState<string>();
  const load = useCallback(async (): Promise<void> => {
    const assistants = port.assistants;
    if (assistants === undefined) {
      throw new Error('消息助理控制面当前不可用。');
    }
    const [conversation, data, profiles] = await Promise.all([
      props.client.call('conversation.current'),
      port.load(),
      assistants.load(),
    ]);
    const sessionId = sessionIdOf(conversation);
    const profile = profiles.assistants.find((one) => one.sessionId === sessionId);
    if (profile === undefined) {
      throw new Error('当前会话不属于消息助理。');
    }
    setSnapshot({ data, profile });
    setError('');
  }, [port, props.client]);
  useEffect(() => {
    void load().catch((cause: unknown) => setError(messageOf(cause)));
  }, [load]);
  const operate = async (action: () => Promise<unknown>): Promise<void> => {
    setBusy(true);
    setError('');
    try {
      await action();
      await load();
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  };
  if (snapshot === undefined) {
    return error === '' ? (
      <div className="channel-state" aria-label="正在载入消息助理设置">
        <Spin />
      </div>
    ) : (
      <Alert
        type="error"
        showIcon
        title={error}
        action={<Button onClick={() => void load()}>重试</Button>}
      />
    );
  }
  const connection = snapshot.data.connections.find(
    (one) => (one.assistantId ?? `channel-${one.id}`) === snapshot.profile.id,
  );
  if (connection === undefined) {
    return <Empty description="此消息助理当前没有可管理的通道连接。" />;
  }
  const definition = snapshot.data.catalog.find((one) => one.id === connection.provider);
  const bindings = snapshot.data.bindings.filter((one) => one.connectionId === connection.id);
  const deliveries = snapshot.data.deliveries
    .filter((one) => one.connectionId === connection.id)
    .slice(-30)
    .reverse();
  return (
    <section className="channel-overlay">
      <header className="channel-overlay-heading">
        {definition === undefined ? null : (
          <ConnectorProviderIcon definition={definition} size={36} />
        )}
        <div>
          <h2>{connection.name}</h2>
          <p>{connection.health === 'ready' ? '已连接' : '需要检查连接'}</p>
        </div>
      </header>
      {error === '' ? null : <Alert type="error" showIcon title={error} />}
      <div className="channel-overlay-grid">
        <div className="channel-overlay-panel">
          <h3>通道与投递</h3>
          <div className="channel-setting-row">
            <div>
              <strong>接收消息</strong>
              <p>暂停后不再接受新任务，正在执行的任务继续运行。</p>
            </div>
            <Switch
              aria-label="接收消息"
              checked={connection.receive}
              loading={busy}
              onChange={(receive) =>
                void operate(() => port.update(connection, receive, connection.send))
              }
            />
          </div>
          <div className="channel-setting-row">
            <div>
              <strong>发送进度与结果</strong>
              <p>恢复发送后，历史未发送消息仍需逐条选择重试。</p>
            </div>
            <Switch
              aria-label="发送进度与结果"
              checked={connection.send}
              loading={busy}
              onChange={(send) =>
                void operate(() => port.update(connection, connection.receive, send))
              }
            />
          </div>
          <div className="channel-setting-actions">
            <Button
              disabled={definition === undefined || busy}
              onClick={() => setReauthorize(true)}
            >
              重新授权与配置
            </Button>
            <OwnedPopconfirm
              title="删除此连接？"
              description="删除连接后将停止接收任务并清除凭据，历史任务对话保留。"
              okText="确认删除"
              cancelText="取消"
              okButtonProps={{ danger: true, loading: busy }}
              onConfirm={() => void operate(() => port.remove(connection))}
            >
              <Button danger disabled={busy}>
                删除连接
              </Button>
            </OwnedPopconfirm>
          </div>
          <h3>发送测试</h3>
          <p className="channel-hint">请先从允许的账号发来一条文字消息，再选择已建立的会话。</p>
          <div className="channel-setting-actions">
            <Select
              aria-label="测试收件会话"
              value={testBinding}
              options={bindings.map((binding) => ({
                value: binding.id,
                label: `${binding.group ? '群' : '成员'} ${binding.conversation}`,
              }))}
              onChange={setTestBinding}
            />
            <Button
              disabled={testBinding === undefined || !connection.send}
              loading={busy}
              onClick={() => {
                if (testBinding !== undefined) {
                  void operate(() => port.testSend(testBinding, randomSurfaceId()));
                }
              }}
            >
              发送一条测试消息
            </Button>
          </div>
        </div>
        <div className="channel-overlay-panel">
          <h3>任务工作区与权限</h3>
          <ChannelPreferences
            profile={snapshot.profile}
            workspaces={snapshot.data.workspaces}
            models={props.models}
            busy={busy}
            onSave={(draft) =>
              void operate(async () => {
                await port.assistants?.save(draft as unknown as Record<string, unknown>);
              })
            }
          />
        </div>
      </div>
      <div className="channel-overlay-panel">
        <h3>投递记录</h3>
        <p className="channel-hint">“平台已接受”不代表对方已读。结果不确定的消息不会自动重发。</p>
        {deliveries.length === 0 ? (
          <Empty description="暂无投递记录" />
        ) : (
          <div className="channel-deliveries">
            {deliveries.map((delivery) => (
              <div className="channel-delivery" key={delivery.id}>
                <div>
                  <span>{delivery.text.slice(0, 100)}</span>
                  <small>
                    {new Date(delivery.createdAt).toLocaleString()} · {delivery.state}
                  </small>
                </div>
                {['failed', 'waiting-user', 'paused'].includes(delivery.state) ? (
                  <Button
                    disabled={!connection.send}
                    loading={busy}
                    onClick={() => void operate(() => port.retry(delivery.id))}
                  >
                    重试
                  </Button>
                ) : null}
                {delivery.state === 'uncertain' ? (
                  <OwnedPopconfirm
                    title="确认重新发送？"
                    description="请先核对收件端；继续发送可能产生重复消息。"
                    okText="重新发送"
                    cancelText="返回"
                    onConfirm={() => void operate(() => port.retry(delivery.id, true))}
                  >
                    <Button disabled={!connection.send || busy}>核对后重新发送</Button>
                  </OwnedPopconfirm>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </div>
      {reauthorize && definition !== undefined ? (
        <ConnectorSetup
          definition={definition}
          connection={connection}
          port={assistantChannelPort(port, snapshot.profile)}
          workspaces={snapshot.data.workspaces}
          onClose={() => setReauthorize(false)}
          onSaved={() => {
            setReauthorize(false);
            void load();
          }}
        />
      ) : null}
    </section>
  );
}
