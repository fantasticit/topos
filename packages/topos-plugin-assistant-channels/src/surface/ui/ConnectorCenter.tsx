import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowsClockwise, Plus } from '@phosphor-icons/react';
import {
  ActionButton,
  SearchField,
  SettingsGroup,
  SettingsRow,
  StatusBadge,
} from '@topos/ui/v6.js';
import { WaitSkeleton } from '@topos/ui/shared/ui/WaitSkeleton.js';
import type { ConnectorPort } from '../model/connector-port.js';
import type {
  Connection,
  ConnectorDefinition,
  ConnectorListing,
} from '../model/connector-types.js';
import { CONNECTION_HEALTH } from '../model/connector-center-state.js';
import { ConnectorSetup } from './ConnectorSetup.js';
import { ConnectorManagement } from './ConnectorManagement.js';
import styles from './channel-settings.module.css';

/** 已装提供方与已配连接分开列出，不以样本消息通道填充空态。 */
export function ConnectorCenter(props: {
  port: ConnectorPort;
  directory?: boolean;
  onDetailChange?: (active: boolean) => void;
  onChanged?: ((listing: ConnectorListing) => void) | undefined;
  onCustom?: (() => void) | undefined;
  onDraft?: ((text: string, workspaceId: string) => void) | undefined;
}) {
  const [data, setData] = useState<ConnectorListing>();
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [operation, setOperation] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [setup, setSetup] = useState<{
    definition: ConnectorDefinition;
    connection?: Connection;
  }>();
  const [managingId, setManagingId] = useState<string>();
  const generation = useRef(0);
  const inFlight = useRef(false);
  const load = useCallback(async () => {
    const current = ++generation.current;
    setLoading(true);
    try {
      const next = await props.port.load();
      if (current === generation.current) {
        setData(next);
        props.onChanged?.(next);
        setError('');
      }
    } catch {
      if (current === generation.current) {
        setError('消息通道读取失败，请检查连接后重试。');
      }
    } finally {
      if (current === generation.current) {
        setLoading(false);
      }
    }
  }, [props.port, props.onChanged]);
  useEffect(() => {
    void load();
    return () => {
      generation.current += 1;
    };
  }, [load]);
  const operate = async (action: () => Promise<unknown>, key: string) => {
    if (inFlight.current) {
      return;
    }
    inFlight.current = true;
    setOperation(key);
    setError('');
    try {
      await action();
      await load();
    } catch {
      setError('操作未完成，请刷新消息通道状态后重试。');
    } finally {
      inFlight.current = false;
      setOperation(undefined);
    }
  };
  const normalized = query.trim().toLocaleLowerCase();
  const catalog =
    data?.catalog.filter((one) =>
      `${one.name} ${one.description}`.toLocaleLowerCase().includes(normalized),
    ) ?? [];
  const connection = data?.connections.find((one) => one.id === managingId);
  const detailOpen = setup !== undefined || connection !== undefined;
  useEffect(() => {
    props.onDetailChange?.(detailOpen);
  }, [detailOpen, props.onDetailChange]);
  return (
    <section data-connector-center>
      <div hidden={setup !== undefined || connection !== undefined}>
        {props.directory && (
          <SettingsGroup title="官方服务">
            <SettingsRow
              title="托管消息通道"
              description="当前没有已连接的官方服务。您可以配置自己的机器人。"
            >
              <StatusBadge>未连接</StatusBadge>
            </SettingsRow>
          </SettingsGroup>
        )}
        <SettingsGroup framed={false} title={props.directory ? '自配消息通道' : '消息通道'}>
          <div className={styles.toolbar}>
            <SearchField
              label="搜索消息通道"
              placeholder="搜索消息通道"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <ActionButton
              emphasis="icon"
              aria-label="刷新消息通道"
              loading={loading}
              icon={<ArrowsClockwise size={16} />}
              onClick={() => void load()}
            />
            {props.onCustom === undefined ? null : (
              <ActionButton icon={<Plus size={16} />} onClick={props.onCustom}>
                添加连接器
              </ActionButton>
            )}
          </div>
          {error === '' ? null : (
            <div role="alert">
              {error}
              <ActionButton onClick={() => void load()}>重试</ActionButton>
            </div>
          )}
          {data === undefined && loading ? <WaitSkeleton label="正在读取消息通道" /> : null}
          {data?.catalog.length === 0 ? (
            <p role="status">尚未连接消息通道。请先安装提供消息通道的插件，再配置连接。</p>
          ) : null}
          {catalog.map((definition) => {
            const connections =
              data?.connections.filter((one) => one.provider === definition.id) ?? [];
            return (
              <div key={definition.id}>
                <SettingsRow
                  title={definition.name}
                  description={
                    connections.length === 0 ? '尚未连接，请配置连接。' : definition.description
                  }
                >
                  <ActionButton onClick={() => setSetup({ definition })}>配置连接</ActionButton>
                </SettingsRow>
                {connections.map((one) => (
                  <SettingsRow
                    key={one.id}
                    title={one.name}
                    description={`${data?.workspaces.find((workspace) => workspace.id === one.workspaceId)?.name ?? '工作区不可用'} · ${CONNECTION_HEALTH[one.health]}`}
                  >
                    <ActionButton onClick={() => setManagingId(one.id)}>管理连接</ActionButton>
                  </SettingsRow>
                ))}
              </div>
            );
          })}
          {data !== undefined && data.catalog.length > 0 && catalog.length === 0 ? (
            <div role="status">
              没有匹配的消息通道。<ActionButton onClick={() => setQuery('')}>清除搜索</ActionButton>
            </div>
          ) : null}
        </SettingsGroup>
      </div>
      {setup === undefined ? null : (
        <ConnectorSetup
          inline={props.directory}
          definition={setup.definition}
          connection={setup.connection}
          port={props.port}
          workspaces={data?.workspaces ?? []}
          onClose={() => setSetup(undefined)}
          onSaved={() => {
            setSetup(undefined);
            void load();
          }}
        />
      )}
      {connection === undefined || data === undefined ? null : (
        <ConnectorManagement
          inline={props.directory}
          connection={connection}
          data={data}
          busy={operation !== undefined}
          operation={operation}
          error={error}
          onClose={() => setManagingId(undefined)}
          onUpdate={(receive, send) =>
            void operate(
              () => props.port.update(connection, receive, send),
              receive !== connection.receive ? 'receive' : 'send',
            )
          }
          onRemove={() =>
            void operate(async () => {
              await props.port.remove(connection);
              setManagingId(undefined);
            }, 'remove')
          }
          onReauthorize={() => {
            const definition = data.catalog.find((one) => one.id === connection.provider);
            if (definition !== undefined) {
              setManagingId(undefined);
              setSetup({ definition, connection });
            }
          }}
          onTest={(bindingId, id) => void operate(() => props.port.testSend(bindingId, id), 'test')}
          onRetry={(id, confirmed) =>
            void operate(() => props.port.retry(id, confirmed), `delivery:${id}`)
          }
        />
      )}
    </section>
  );
}
