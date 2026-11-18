import { WaitSkeleton } from '@topos/ui/shared/ui/WaitSkeleton.js';
import { assistantChannelPort } from '../model/assistant-channel-port.js';
import { ChannelPreferences } from './ChannelPreferences.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Empty } from 'antd';
import { Button } from '@topos/ui/controls.js';
import { Sliders } from '@phosphor-icons/react';
import type { AssistantProfile } from '../model/assistant-types.js';
import type { ConnectorPort } from '../model/connector-port.js';
import type {
  Connection,
  ConnectorDefinition,
  ConnectorListing,
} from '../model/connector-types.js';
import { ConnectorManagement } from './ConnectorManagement.js';
import { ConnectorProviderIcon } from './ConnectorProviderIcon.js';
import { ConnectorSetup } from './ConnectorSetup.js';
import styles from './assistant-channels.module.css';

const channelName = (definition: ConnectorDefinition) =>
  ({ weixin: '微信助理', feishu: '飞书集成', wecom: '企业微信助理' })[definition.id] ??
  definition.name;

/** 通道即助理；连接、对话和设置使用同一条导航路径。 */
export function ChannelAssistants({
  port,
  entering,
  sessionId,
  onOpen,
  onWorkspaces,
  models = [],
}: {
  models?: readonly { id: string; displayName: string }[];
  port: ConnectorPort;
  entering: boolean;
  sessionId: string;
  onOpen: (profile: AssistantProfile) => void;
  onWorkspaces: () => void;
}) {
  const [data, setData] = useState<ConnectorListing>();
  const [profiles, setProfiles] = useState<AssistantProfile[]>([]);
  const [error, setError] = useState('');
  const [operation, setOperation] = useState<string>();
  const inFlight = useRef(false);
  const busy = operation !== undefined;
  const [managingId, setManagingId] = useState<string>();
  const [setup, setSetup] = useState<{
    definition: ConnectorDefinition;
    connection?: Connection;
  }>();
  const generation = useRef(0);
  const load = useCallback(async () => {
    const current = ++generation.current;
    // 两份清单互不依赖，同时问。这一格常驻在对话页上，每切一次会话都会重问一遍。
    const [channels, listing] = await Promise.all([port.load(), port.assistants?.load()]);
    if (current === generation.current) {
      setData(channels);
      setProfiles(listing?.assistants ?? []);
    }
    return channels;
  }, [port]);
  useEffect(() => {
    void load().catch((cause: unknown) =>
      setError(cause instanceof Error ? cause.message : '助理读取失败，请重试。'),
    );
    return () => {
      generation.current += 1;
    };
  }, [load, entering, sessionId]);
  const operate = async (action: () => Promise<unknown>, key = 'other') => {
    if (inFlight.current) {
      return;
    }
    inFlight.current = true;
    setOperation(key);
    setError('');
    try {
      await action();
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '操作未完成，请重试。');
    } finally {
      inFlight.current = false;
      setOperation(undefined);
    }
  };
  const open = async (connection: Connection) => {
    if (!port.assistants) {
      throw new Error('请更新后台服务后重试。');
    }
    const profile = await port.assistants.open(
      connection.assistantId ?? `channel-${connection.id}`,
    );
    onOpen(profile);
  };
  const current = data?.connections.find((connection) =>
    profiles.some(
      (profile) =>
        profile.id === (connection.assistantId ?? `channel-${connection.id}`) &&
        profile.sessionId === sessionId,
    ),
  );
  const managing = data?.connections.find((connection) => connection.id === managingId);
  const managingProfile = profiles.find(
    (one) => one.id === (managing?.assistantId ?? `channel-${managing?.id}`),
  );
  const setupProfile = profiles.find(
    (one) => one.id === (setup?.connection?.assistantId ?? `channel-${setup?.connection?.id}`),
  );
  const setupPort = useMemo(
    () => (setupProfile ? assistantChannelPort(port, setupProfile) : port),
    [port, setupProfile],
  );

  if (!entering && !current) {
    return null;
  }
  return (
    <section className={entering ? styles.channelPage : styles.localEntry}>
      {entering ? (
        <>
          <header>
            <p className={styles.note}>
              连接微信或飞书，通过消息交办任务。每个助理保留一个持续对话。
            </p>
          </header>
          {!data && !error && <WaitSkeleton label="正在读取助理" />}
          {data?.catalog.length === 0 && (
            <Empty description="暂无可用通道，请在插件设置中启用消息通道。" />
          )}
          {data?.workspaces.length === 0 && <Button onClick={onWorkspaces}>添加任务工作区</Button>}
          <div className={styles.grid}>
            {data?.catalog.map((definition) => {
              const connections = data.connections.filter((one) => one.provider === definition.id);
              return (
                <article className={styles.card} key={definition.id}>
                  <div className={styles.heading}>
                    <ConnectorProviderIcon definition={definition} size={36} />
                    <h4>{channelName(definition)}</h4>
                    {connections.length === 0 && (
                      <Button
                        type="primary"
                        disabled={busy || !data.workspaces.length}
                        onClick={() => setSetup({ definition })}
                      >
                        连接
                      </Button>
                    )}
                  </div>
                  <p>{definition.description}</p>
                  {connections.map((connection) => (
                    <div className={styles.connection} key={connection.id}>
                      <div className={styles.heading}>
                        <span className={styles.name}>{connection.name}</span>
                        <span className={styles.note}>
                          {connection.health === 'ready' ? '已连接' : '需要检查连接'}
                        </span>
                      </div>
                      <div className={styles.controls}>
                        <Button
                          type="primary"
                          disabled={busy}
                          onClick={() => void operate(() => open(connection))}
                        >
                          打开对话
                        </Button>
                        <Button disabled={busy} onClick={() => setManagingId(connection.id)}>
                          设置
                        </Button>
                      </div>
                    </div>
                  ))}
                </article>
              );
            })}
          </div>
        </>
      ) : (
        <>
          {data?.catalog
            .filter((definition) => definition.id === current?.provider)
            .map((definition) => (
              <ConnectorProviderIcon key={definition.id} definition={definition} size={22} />
            ))}
          <span>{current?.name}</span>
          <Button
            type="text"
            icon={<Sliders size={16} />}
            onClick={() => setManagingId(current?.id)}
          >
            助理设置
          </Button>
        </>
      )}
      {error && !managing && (
        <Alert
          type="error"
          title={error}
          action={<Button onClick={() => void operate(load)}>重试</Button>}
        />
      )}
      {managing && data && (
        <ConnectorManagement
          preferences={
            managingProfile && (
              <ChannelPreferences
                profile={managingProfile}
                workspaces={data.workspaces}
                models={models}
                busy={operation === 'preferences'}
                disabled={busy}
                onSave={(draft) =>
                  void operate(async () => {
                    const saved = await port.assistants?.save(
                      draft as unknown as Record<string, unknown>,
                    );
                    if (saved && !entering && saved.enabled) {
                      onOpen(await port.assistants!.open(saved.id));
                    }
                  }, 'preferences')
                }
              />
            )
          }
          connection={managing}
          data={data}
          busy={busy}
          operation={operation}
          error={error}
          onClose={() => setManagingId(undefined)}
          onUpdate={(receive, send) =>
            void operate(
              () => port.update(managing, receive, send),
              receive !== managing.receive ? 'receive' : 'send',
            )
          }
          onRemove={() =>
            void operate(async () => {
              await port.remove(managing);
              setManagingId(undefined);
            }, 'remove')
          }
          onReauthorize={() => {
            const definition = data.catalog.find((one) => one.id === managing.provider);
            if (definition) {
              setManagingId(undefined);
              setSetup({ definition, connection: managing });
            }
          }}
          onTest={(bindingId, requestId) =>
            void operate(() => port.testSend(bindingId, requestId), 'test')
          }
          onRetry={(id, confirmed) =>
            void operate(() => port.retry(id, confirmed), `delivery:${id}`)
          }
        />
      )}
      {setup && data && (
        <ConnectorSetup
          {...setup}
          port={setupPort}
          workspaces={data.workspaces}
          onClose={() => setSetup(undefined)}
          onSaved={() => {
            const provider = setup.definition.id;
            const prior = setup.connection?.id;
            setSetup(undefined);
            void operate(async () => {
              const next = await load();
              const connection = prior
                ? next.connections.find((one) => one.id === prior)
                : next.connections.filter((one) => one.provider === provider).at(-1);
              if (connection) {
                await open(connection);
              }
            });
          }}
        />
      )}
    </section>
  );
}
