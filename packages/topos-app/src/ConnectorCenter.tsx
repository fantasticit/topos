import { Alert, Button, Empty, Input, Modal, Segmented, Select, Spin, Switch, Tag } from 'antd';
import { ArrowUpRight, Link2, Plus, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  Connection,
  ConnectorDefinition,
  ConnectorListing,
  ConnectorPort,
} from './connector-commands.js';
import { ConnectorSetup } from './ConnectorSetup.js';
import { ConnectorProviderIcon } from './ConnectorProviderIcon.js';
import styles from './connector-center.module.css';

const HEALTH: Record<Connection['health'], string> = {
  ready: '已连接',
  offline: '连接中断',
  'auth-required': '需要重新授权',
  'configuration-required': '待配置',
};
const DELIVERY: Record<string, string> = {
  pending: '等待发送',
  sending: '正在发送',
  accepted: '平台已接受',
  uncertain: '发送结果不确定',
  failed: '发送失败',
  'waiting-user': '等待新消息',
  cancelled: '已取消',
  paused: '已暂停',
};
export function ConnectorCenter(props: {
  port: ConnectorPort;
  onCustom?: (() => void) | undefined;
  onDraft?: ((text: string, workspaceId: string) => void) | undefined;
}) {
  const [data, setData] = useState<ConnectorListing>();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'connected' | 'attention'>('all');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<ConnectorDefinition>();
  const [setup, setSetup] = useState<{
    definition: ConnectorDefinition;
    connection?: Connection;
  }>();
  const [managingId, setManagingId] = useState<string>();
  const [draftConnectionId, setDraftConnectionId] = useState<string>();
  const [pendingDraft, setPendingDraft] = useState<{ provider: string; text: string }>();
  const revision = useRef(0);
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
        setError(cause instanceof Error ? cause.message : '连接器读取失败，请重试。');
      }
    }
  }, [props.port]);
  useEffect(() => {
    void load();
    return () => {
      revision.current += 1;
    };
  }, [load]);
  const operate = async (action: () => Promise<unknown>): Promise<void> => {
    setBusy(true);
    setError('');
    try {
      await action();
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '操作未完成，请刷新后重试。');
    } finally {
      setBusy(false);
    }
  };
  const connection = data?.connections.find((one) => one.id === managingId);
  const catalog =
    data?.catalog.filter((one) => {
      const connections = data.connections.filter((connection) => connection.provider === one.id);
      const search = `${one.id}${one.name}${one.description}接收任务回复结果发送消息主动发送群聊`;
      const matchesFilter =
        filter === 'all' ||
        (filter === 'connected' && connections.length > 0) ||
        (filter === 'attention' && connectorNeedsAttention(connections, data.deliveries));
      return matchesFilter && search.toLowerCase().includes(query.trim().toLowerCase());
    }) ?? [];
  const selectedConnections =
    selected === undefined
      ? []
      : (data?.connections.filter((one) => one.provider === selected.id) ?? []);
  return (
    <section className={styles.center} data-connector-center>
      <div className={styles.toolbar}>
        <Input
          prefix={<Link2 size={16} />}
          aria-label="搜索连接器"
          placeholder="搜索连接器"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          allowClear
        />
        <Button
          onClick={() => void load()}
          icon={<RefreshCw size={15} />}
          aria-label="刷新连接器"
        />
        {props.onCustom === undefined ? null : (
          <Button icon={<Plus size={16} />} onClick={props.onCustom}>
            自定义连接器
          </Button>
        )}
      </div>
      <Segmented
        value={filter}
        onChange={(value) => setFilter(value as typeof filter)}
        options={[
          { label: '全部', value: 'all' },
          { label: '已连接', value: 'connected' },
          { label: '需要处理', value: 'attention' },
        ]}
      />
      {error === '' ? null : (
        <Alert
          type="error"
          showIcon
          title={error}
          action={<Button onClick={() => void load()}>重试</Button>}
        />
      )}
      {data === undefined && error === '' ? <Spin /> : null}
      <div className={styles.grid}>
        {catalog.map((definition) => {
          const connections =
            data?.connections.filter((one) => one.provider === definition.id) ?? [];
          const attention = connectorNeedsAttention(connections, data?.deliveries ?? []);
          const action = cardAction(connections.length, attention);
          return (
            <Button
              type="text"
              key={definition.id}
              className={styles.card ?? ''}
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
              setFilter('all');
            }}
          >
            清除筛选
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
                {one.receive ? HEALTH[one.health] : '接收已暂停'}
                <ArrowUpRight size={15} />
              </span>
            </Button>
          ))}
        </div>
      ) : null}
      <p className={styles.note}>
        连接器让外部消息成为任务入口。自定义工具服务在「MCP 服务」中管理。
      </p>
      <Modal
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
      </Modal>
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
          error={error}
          onClose={() => setManagingId(undefined)}
          onUpdate={(receive, send) =>
            void operate(() => props.port.update(connection, receive, send))
          }
          onRemove={() =>
            void operate(async () => {
              await props.port.remove(connection);
              setManagingId(undefined);
            })
          }
          onReauthorize={() => {
            const definition = data.catalog.find((one) => one.id === connection.provider);
            if (definition !== undefined) {
              setManagingId(undefined);
              setSetup({ definition, connection });
            }
          }}
          onTest={(bindingId, requestId) =>
            void operate(() => props.port.testSend(bindingId, requestId))
          }
          onRetry={(id, confirmed) => void operate(() => props.port.retry(id, confirmed))}
        />
      )}
    </section>
  );
}

function cardAction(connectionCount: number, attention: boolean): string {
  if (connectionCount === 0) {
    return '连接';
  }
  return attention ? '处理' : '管理';
}
function ConnectorManagement(props: {
  connection: Connection;
  data: ConnectorListing;
  busy: boolean;
  error: string;
  onClose: () => void;
  onUpdate: (receive: boolean, send: boolean) => void;
  onRemove: () => void;
  onReauthorize: () => void;
  onTest: (bindingId: string, requestId: string) => void;
  onRetry: (id: string, confirmed?: boolean) => void;
}) {
  const [target, setTarget] = useState<string>();
  const [deleting, setDeleting] = useState(false);
  const [resendingId, setResendingId] = useState<string>();
  const one = props.connection;
  const bindings = props.data.bindings.filter((binding) => binding.connectionId === one.id);
  return (
    <Modal open title={one.name} onCancel={props.onClose} footer={null} width={760}>
      <div className={styles.setup}>
        {props.error === '' ? null : <Alert type="error" title={props.error} showIcon />}
        <p>
          {HEALTH[one.health]} ·{' '}
          {props.data.workspaces.find((w) => w.id === one.workspaceId)?.name ?? one.workspaceId}
        </p>
        <div className={styles.setting}>
          <div>
            <strong>接收任务</strong>
            <p>暂停后不再接受新任务，正在执行的任务继续运行。</p>
          </div>
          <Switch
            aria-label="接收任务"
            checked={one.receive}
            loading={props.busy}
            onChange={(receive) => props.onUpdate(receive, one.send)}
          />
        </div>
        <div className={styles.setting}>
          <div>
            <strong>发送消息</strong>
            <p>恢复发送后，历史未发送消息仍需逐条选择重试。</p>
          </div>
          <Switch
            aria-label="发送消息"
            checked={one.send}
            loading={props.busy}
            onChange={(send) => props.onUpdate(one.receive, send)}
          />
        </div>
        <div className={styles.toolbar}>
          <Button onClick={props.onReauthorize}>重新授权与配置</Button>
          <Button danger onClick={() => setDeleting(true)}>
            删除连接
          </Button>
        </div>
        <h3>发送测试</h3>
        <p className={styles.note}>请先从允许的账号发来一条文字消息，再选择已建立的会话。</p>
        <div className={styles.toolbar}>
          <Select
            aria-label="测试收件会话"
            value={target}
            options={bindings.map((binding) => ({
              value: binding.id,
              label: `${binding.group ? '群' : '成员'} ${binding.conversation}`,
            }))}
            onChange={setTarget}
          />
          <Button
            disabled={target === undefined || !one.send}
            loading={props.busy}
            onClick={() => {
              if (target !== undefined) {
                props.onTest(target, crypto.randomUUID());
              }
            }}
          >
            发送一条测试消息
          </Button>
        </div>
        <h3>投递记录</h3>
        <p className={styles.note}>“平台已接受”不代表对方已读。结果不确定的消息不会自动重发。</p>
        <div className={styles.deliveries}>
          {props.data.deliveries
            .filter((d) => d.connectionId === one.id)
            .slice(-30)
            .reverse()
            .map((delivery) => (
              <div className={styles.delivery} key={delivery.id}>
                <div>
                  <span>{delivery.text.slice(0, 100)}</span>
                  <small>
                    {new Date(delivery.createdAt).toLocaleString()} · {DELIVERY[delivery.state]}
                  </small>
                  {delivery.state === 'waiting-user' ? (
                    <small>请先从微信向机器人发送一条新消息，再重试这条结果。</small>
                  ) : null}
                  {delivery.state === 'uncertain' ? (
                    <small>请先核对收件端；再次发送可能产生重复消息。</small>
                  ) : null}
                </div>
                {['failed', 'waiting-user', 'paused'].includes(delivery.state) ? (
                  <Button
                    disabled={!one.send}
                    loading={props.busy}
                    onClick={() => props.onRetry(delivery.id)}
                  >
                    重试
                  </Button>
                ) : null}
                {delivery.state === 'uncertain' ? (
                  <Button disabled={!one.send} onClick={() => setResendingId(delivery.id)}>
                    核对后重新发送
                  </Button>
                ) : null}
              </div>
            ))}
        </div>
        {props.data.deliveries.some((d) => d.connectionId === one.id) ? null : (
          <Empty description="暂无投递记录" />
        )}
      </div>
      <Modal
        open={deleting}
        title="删除此连接？"
        onCancel={() => setDeleting(false)}
        onOk={props.onRemove}
        okText="删除连接"
        okButtonProps={{ danger: true }}
        confirmLoading={props.busy}
      >
        <p>将停止接收、删除凭据并取消尚未发送的消息。已经发出或正在发送的消息无法撤回。</p>
      </Modal>
      <Modal
        open={resendingId !== undefined}
        title="确认重新发送？"
        onCancel={() => setResendingId(undefined)}
        onOk={() => {
          if (resendingId !== undefined) {
            props.onRetry(resendingId, true);
            setResendingId(undefined);
          }
        }}
        okText="仍要重新发送"
        confirmLoading={props.busy}
      >
        <p>平台没有返回确定结果。请先核对收件端；继续操作可能发送一条重复消息。</p>
      </Modal>
    </Modal>
  );
}

function connectorNeedsAttention(
  connections: readonly Connection[],
  deliveries: readonly ConnectorListing['deliveries'][number][],
): boolean {
  const ids = new Set(connections.map((one) => one.id));
  return (
    connections.some((one) => one.health !== 'ready' || !one.receive || !one.send) ||
    deliveries.some(
      (one) =>
        ids.has(one.connectionId) &&
        ['failed', 'uncertain', 'waiting-user', 'paused'].includes(one.state),
    )
  );
}
