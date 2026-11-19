import { RefreshIcon } from '@topos/ui/shared/ui/RefreshIcon.js';
import { WaitSkeleton } from '@topos/ui/shared/ui/WaitSkeleton.js';
import { type ConnectorPort } from '../model/connector-port.js';
import {
  type Connection,
  type ConnectorDefinition,
  type ConnectorListing,
} from '../model/connector-types.js';
import { Alert, Empty, Select, Tag } from 'antd';
import { Button, Input } from '@topos/ui/controls.js';
import { ArrowUpRight, ArrowsClockwise, Link, Plus } from '@phosphor-icons/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppModal } from '@topos/ui/shared/ui/AppOverlay.js';
import {
  CONNECTION_HEALTH,
  connectorCardAction,
  connectorNeedsAttention,
} from '../model/connector-center-state.js';
import { ConnectorProviderIcon } from './ConnectorProviderIcon.js';
import { ConnectorManagement } from './ConnectorManagement.js';
import { ConnectorSetup } from './ConnectorSetup.js';
import styles from './connector-center.module.css';

export function ConnectorCenter(props: {
  port: ConnectorPort;
  onCustom?: (() => void) | undefined;
  onDraft?: ((text: string, workspaceId: string) => void) | undefined;
}) {
  const [data, setData] = useState<ConnectorListing>();
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [operation, setOperation] = useState<string>();
  const inFlight = useRef(false);
  const busy = operation !== undefined;
  const [selected, setSelected] = useState<ConnectorDefinition>();
  const [setup, setSetup] = useState<{
    definition: ConnectorDefinition;
    connection?: Connection;
  }>();
  const [managingId, setManagingId] = useState<string>();
  const [draftConnectionId, setDraftConnectionId] = useState<string>();
  const [pendingDraft, setPendingDraft] = useState<{ provider: string; text: string }>();
  const revision = useRef(0);
  const [refreshing, setRefreshing] = useState(false);
  const refresh = async () => {
    if (refreshing) {
      return;
    }
    setRefreshing(true);
    try {
      await load();
    } finally {
      setRefreshing(false);
    }
  };
  const load = useCallback(async () => {
    const current = ++revision.current;
    try {
      const next = await props.port.load();
      if (revision.current === current) {
        setData(next);
        setError('');
      }
    } catch (cause) {
      if (revision.current === current) {
        setError(cause instanceof Error ? cause.message : '远程通道读取失败，请重试。');
      }
    }
  }, [props.port]);
  useEffect(() => {
    void load();
    return () => {
      revision.current += 1;
    };
  }, [load]);
  const operate = async (action: () => Promise<unknown>, key = 'other'): Promise<void> => {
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
      setError(cause instanceof Error ? cause.message : '操作未完成，请刷新后重试。');
    } finally {
      inFlight.current = false;
      setOperation(undefined);
    }
  };
  const connection = data?.connections.find((one) => one.id === managingId);
  const catalog =
    data?.catalog.filter((one) => {
      const search = `${one.id}${one.name}${one.description}接收任务回复结果发送消息主动发送群聊`;
      return search.toLowerCase().includes(query.trim().toLowerCase());
    }) ?? [];
  const selectedConnections =
    selected === undefined
      ? []
      : (data?.connections.filter((one) => one.provider === selected.id) ?? []);
  return (
    <section className={styles.center} data-connector-center>
      <div className={styles.toolbar}>
        <Input
          prefix={<Link size={16} />}
          aria-label="搜索远程通道"
          placeholder="搜索远程通道"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          allowClear
        />
        <Button
          onClick={() => void refresh()}
          aria-busy={refreshing}
          aria-disabled={refreshing}
          icon={
            <RefreshIcon waiting={refreshing}>
              <ArrowsClockwise size={15} />
            </RefreshIcon>
          }
          aria-label="刷新连接器"
        />
        {props.onCustom === undefined ? null : (
          <Button icon={<Plus size={16} />} onClick={props.onCustom}>
            自定义连接器
          </Button>
        )}
      </div>

      {error === '' ? null : (
        <Alert
          type="error"
          showIcon
          title={error}
          action={<Button onClick={() => void load()}>重试</Button>}
        />
      )}
      {data === undefined && error === '' ? <WaitSkeleton label="正在读取远程通道" /> : null}
      {catalog.length > 0 ? <h3 className={styles.sectionTitle}>可接入的应用</h3> : null}
      <div className={styles.grid}>
        {catalog.map((definition) => {
          const connections =
            data?.connections.filter((one) => one.provider === definition.id) ?? [];
          const attention = connectorNeedsAttention(connections, data?.deliveries ?? []);
          const action = connectorCardAction(connections.length, attention);
          return (
            <Button
              type="text"
              key={definition.id}
              className={styles.card ?? ''}
              /*
               * **这颗按钮是整张卡。** 标记给 `ui-material.css`：文本按钮那一档
               * hover 弱底不许落在它身上，否则指针扫过时整张卡变灰。
               * 可点反馈走描边与投影（上面 `.card:hover`）。
               */
              data-card-surface="true"
              onClick={() => {
                setSelected(definition);
                setDraftConnectionId(connections[0]?.id);
              }}
              aria-label={`查看${definition.name}连接器`}
            >
              <div className={styles.cardHeading}>
                <span className={styles.icon}>
                  <ConnectorProviderIcon definition={definition} size={48} />
                </span>
                <h3>{definition.name}</h3>
                <span className={styles.cardAction}>{action}</span>
              </div>
              <p>{definition.description}</p>
              <div className={styles.cardFooter}>
                <span>接收任务 · 发送消息</span>
                <span>
                  {connections.length === 0 ? '尚未连接' : `${connections.length} 个连接`}
                </span>
              </div>
            </Button>
          );
        })}
      </div>
      {data !== undefined && catalog.length === 0 ? (
        <Empty description="没有匹配的连接器" image={Empty.PRESENTED_IMAGE_SIMPLE}>
          <Button
            onClick={() => {
              setQuery('');
            }}
          >
            清除搜索
          </Button>
        </Empty>
      ) : null}
      {(data?.connections.length ?? 0) > 0 ? (
        <div className={styles.instances}>
          <h3>我的连接</h3>
          {data?.connections.map((one) => (
            <Button
              type="text"
              key={one.id}
              className={styles.instance ?? ''}
              onClick={() => setManagingId(one.id)}
            >
              <span>
                <strong>{one.name}</strong>
                <small>
                  {data.catalog.find((d) => d.id === one.provider)?.name} ·{' '}
                  {data.workspaces.find((w) => w.id === one.workspaceId)?.name ?? one.workspaceId}
                </small>
              </span>
              <span>
                {one.receive ? CONNECTION_HEALTH[one.health] : '接收已暂停'}
                <ArrowUpRight size={15} />
              </span>
            </Button>
          ))}
        </div>
      ) : null}
      <p className={styles.note}>
        连接器让外部消息成为任务入口。自定义工具服务在「MCP 服务」中管理。
      </p>
      <AppModal
        open={selected !== undefined}
        title={selected?.name}
        onCancel={() => setSelected(undefined)}
        footer={null}
        width={720}
      >
        {selected === undefined ? null : (
          <div className={styles.detail}>
            <span className={styles.heroIcon}>
              <ConnectorProviderIcon definition={selected} size={80} />
            </span>
            <h2>连接{selected.name}</h2>
            <p>{selected.description}</p>
            <div className={styles.capabilities}>
              <Tag>接收任务</Tag>
              <Tag>回复结果</Tag>
              <Tag>
                {selected.capabilities.sendProactive === 'conditional'
                  ? '发送需有效会话'
                  : '主动发送'}
              </Tag>
            </div>
            <Button
              type="primary"
              size="large"
              onClick={() => {
                setSetup({ definition: selected });
                setSelected(undefined);
              }}
            >
              {selectedConnections.length === 0 ? '添加连接' : '添加另一个连接'}
            </Button>
            <div className={styles.examples}>
              <h3>试试这样用</h3>
              {selectedConnections.length > 1 ? (
                <Select
                  aria-label="草稿工作区"
                  value={draftConnectionId}
                  onChange={setDraftConnectionId}
                  options={selectedConnections.map((one) => ({
                    value: one.id,
                    label: `${one.name} · ${data?.workspaces.find((workspace) => workspace.id === one.workspaceId)?.name ?? one.workspaceId}`,
                  }))}
                />
              ) : null}
              {[
                '整理今天的任务进展，完成后回复到当前消息会话',
                '分析我提供的资料，生成摘要后通知我',
              ].map((text) => (
                <Button
                  type="text"
                  disabled={props.onDraft === undefined}
                  key={text}
                  onClick={() => {
                    const target =
                      selectedConnections.find((one) => one.id === draftConnectionId) ??
                      selectedConnections[0];
                    if (target === undefined) {
                      setPendingDraft({ provider: selected.id, text });
                      setSetup({ definition: selected });
                    } else {
                      props.onDraft?.(text, target.workspaceId);
                    }
                    setSelected(undefined);
                  }}
                >
                  {text}
                  <ArrowUpRight size={17} />
                </Button>
              ))}
            </div>
          </div>
        )}
      </AppModal>
      {setup === undefined ? null : (
        <ConnectorSetup
          definition={setup.definition}
          connection={setup.connection}
          port={props.port}
          workspaces={data?.workspaces ?? []}
          onClose={() => {
            setSetup(undefined);
            setPendingDraft(undefined);
          }}
          onSaved={(workspaceId) => {
            setSetup(undefined);
            if (pendingDraft?.provider === setup.definition.id) {
              props.onDraft?.(pendingDraft.text, workspaceId);
              setPendingDraft(undefined);
            }
            void load();
          }}
        />
      )}
      {connection === undefined || data === undefined ? null : (
        <ConnectorManagement
          connection={connection}
          data={data}
          busy={busy}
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
          onTest={(bindingId, requestId) =>
            void operate(() => props.port.testSend(bindingId, requestId), 'test')
          }
          onRetry={(id, confirmed) =>
            void operate(() => props.port.retry(id, confirmed), `delivery:${id}`)
          }
        />
      )}
    </section>
  );
}
