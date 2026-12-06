import { RefreshIcon } from '@topos/ui/shared/ui/RefreshIcon.js';
import { WaitSkeleton } from '@topos/ui/shared/ui/WaitSkeleton.js';
import { Alert, Space } from 'antd';
import { Button } from '@topos/ui/controls.js';
import { ArrowsClockwise, Plus, UploadSimple } from '@phosphor-icons/react';
import { useCallback, useEffect, useRef, useState } from 'react';

import { type McpPort } from '@/surface/model/mcp-port.js';
import {
  type McpOAuthView,
  type McpServerRow,
  type McpTestResult,
} from '@/surface/model/mcp-types.js';
import { EmptyState } from '@topos/ui/shared/ui/EmptyState.js';
import { messageOf } from '../model/mcp-view-helpers.js';
import { McpEditor, type McpEditorState, emptyMcpEditor, mcpEditorOf } from './McpEditor.js';
import { McpImporter } from './McpImporter.js';
import { McpServerCard } from './McpServerCard.js';
import { McpServerDetail, McpToolCatalog } from './McpServerDetail.js';
import { useMcpOAuthStates } from './use-mcp-oauth-states.js';
import styles from './mcp-center.module.css';

type McpView =
  | { readonly kind: 'list' }
  | { readonly kind: 'editor'; readonly state: McpEditorState }
  | { readonly kind: 'import' }
  | { readonly kind: 'detail'; readonly id: string }
  | { readonly kind: 'tools'; readonly id: string };

export class McpTestCoordinator {
  private revision = 0;
  private sequence = 0;
  private readonly latestByServer = new Map<string, number>();

  public invalidate(): void {
    this.revision += 1;
    this.latestByServer.clear();
  }

  public isCurrent(revision: number): boolean {
    return this.revision === revision;
  }

  public currentRevision(): number {
    return this.revision;
  }

  public async run<T>(
    id: string,
    action: () => Promise<T>,
    apply: (result: T) => void,
  ): Promise<T> {
    const revision = this.revision;
    const sequence = ++this.sequence;
    this.latestByServer.set(id, sequence);
    const result = await action();
    if (this.revision === revision && this.latestByServer.get(id) === sequence) {
      apply(result);
    }
    return result;
  }
}

export function McpCenter(props: {
  readonly port: McpPort;
  readonly addRequest?: number | undefined;
}) {
  const [servers, setServers] = useState<readonly McpServerRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [view, setView] = useState<McpView>({ kind: 'list' });
  useEffect(() => {
    if ((props.addRequest ?? 0) > 0) {
      setView({ kind: 'editor', state: emptyMcpEditor() });
    }
  }, [props.addRequest]);
  const [tests, setTests] = useState<Readonly<Record<string, McpTestResult>>>({});
  const errorRef = useRef<HTMLDivElement>(null);
  const loadRequestRef = useRef(0);
  const testCoordinatorRef = useRef(new McpTestCoordinator());
  const oauth = useMcpOAuthStates(props.port);
  const { replace: replaceOAuth } = oauth;
  useEffect(() => {
    if (error !== '') {
      errorRef.current?.focus();
    }
  }, [error]);
  const invalidateConfiguration = useCallback(() => {
    loadRequestRef.current += 1;
    testCoordinatorRef.current.invalidate();
    setRefreshing(false);
  }, []);
  const invalidateServerTest = (id: string) => {
    invalidateConfiguration();
    setTests((current) => withoutKey(current, id));
  };
  const load = useCallback(
    async (initial = false) => {
      if (initial) {
        setLoading(true);
      } else {
        setRefreshing(true);
      }
      setError('');
      const request = ++loadRequestRef.current;
      try {
        const next = await props.port.load();
        if (loadRequestRef.current === request) {
          testCoordinatorRef.current.invalidate();
          setServers(next.servers);
          setTests(next.statuses ?? {});
          replaceOAuth(next.oauth ?? {});
        }
      } catch (cause) {
        if (loadRequestRef.current === request) {
          setError(messageOf(cause));
        }
      } finally {
        if (loadRequestRef.current === request) {
          if (initial) {
            setLoading(false);
          } else {
            setRefreshing(false);
          }
        }
      }
    },
    [props.port, replaceOAuth],
  );
  useEffect(() => void load(true), [load]);
  const test = (id: string): Promise<McpTestResult> =>
    testCoordinatorRef.current.run(
      id,
      () => props.port.test(id).finally(() => void oauth.refresh(id)),
      (result) => setTests((current) => ({ ...current, [id]: result })),
    );
  const activate = async (id: string): Promise<McpTestResult> => {
    const revision = testCoordinatorRef.current.currentRevision();
    const result = await props.port.activate(id).finally(() => void oauth.refresh(id));
    if (testCoordinatorRef.current.isCurrent(revision)) {
      invalidateConfiguration();
      setServers(result.config.servers);
      setTests({ [id]: result.test });
    }
    return result.test;
  };
  if (loading) {
    return (
      <div data-mcp-loading="true">
        <WaitSkeleton label="正在读取服务列表" />
      </div>
    );
  }
  const selected = selectedServerOf(view, servers);
  return (
    <div className={styles.center} data-mcp-center="true">
      {error === '' ? null : (
        <div ref={errorRef} tabIndex={-1} data-mcp-error="true">
          <Alert
            type="error"
            showIcon
            title="服务列表未更新"
            description={`${error} 请确认桌面服务正在运行后重试。`}
          />
        </div>
      )}
      {view.kind === 'list' ? (
        <McpServerList
          servers={servers}
          tests={tests}
          oauth={oauth.states}
          oauthPort={props.port}
          onOAuthChange={oauth.set}
          refreshing={refreshing}
          onRefresh={() => void load()}
          onAdd={() => setView({ kind: 'editor', state: emptyMcpEditor() })}
          onImport={() => setView({ kind: 'import' })}
          onView={(id) => setView({ kind: 'detail', id })}
          onOpenTools={(id) => setView({ kind: 'tools', id })}
          onEdit={(server) => setView({ kind: 'editor', state: mcpEditorOf(server) })}
          onEnabled={async (id, enabled) => {
            const next = await props.port.setEnabled(id, enabled);
            invalidateServerTest(id);
            setServers(next.servers);
          }}
          onActivate={activate}
          onTest={test}
          onRemove={async (id) => {
            setServers((await props.port.remove(id)).servers);
            invalidateServerTest(id);
          }}
        />
      ) : null}
      {view.kind === 'editor' ? (
        <McpEditor
          state={view.state}
          onClose={() => setView({ kind: 'list' })}
          onSave={async (draft) => {
            setServers((await props.port.upsert(draft)).servers);
            invalidateServerTest(String(draft.id ?? view.state.id));
            // 改了地址的服务器不再采信旧授权：重查这一台。
            void oauth.refresh(String(draft.id ?? view.state.id));
            setView({ kind: 'list' });
          }}
        />
      ) : null}
      {view.kind === 'import' ? (
        <McpImporter
          port={props.port}
          existing={servers}
          onClose={() => setView({ kind: 'list' })}
          onImported={(next) => {
            invalidateConfiguration();
            setServers(next);
            setTests({});
            setView({ kind: 'list' });
          }}
        />
      ) : null}
      {view.kind === 'detail' && selected !== undefined ? (
        <McpServerDetail
          server={selected}
          test={tests[selected.id]}
          onBack={() => setView({ kind: 'list' })}
          onEdit={() => setView({ kind: 'editor', state: mcpEditorOf(selected) })}
          onTest={() => test(selected.id).then(() => undefined)}
          onOpenTools={() => setView({ kind: 'tools', id: selected.id })}
        />
      ) : null}
      {view.kind === 'tools' && selected !== undefined ? (
        <McpToolCatalog
          server={selected}
          result={tests[selected.id]}
          onBack={() => setView({ kind: 'detail', id: selected.id })}
          onRetest={() => test(selected.id).then(() => undefined)}
        />
      ) : null}
    </div>
  );
}

function McpServerList(props: {
  readonly servers: readonly McpServerRow[];
  readonly tests: Readonly<Record<string, McpTestResult>>;
  readonly oauth: Readonly<Record<string, McpOAuthView>>;
  readonly oauthPort: McpPort;
  readonly onOAuthChange: (id: string, view: McpOAuthView) => void;
  readonly refreshing: boolean;
  readonly onRefresh: () => void;
  readonly onAdd: () => void;
  readonly onImport: () => void;
  readonly onView: (id: string) => void;
  readonly onOpenTools: (id: string) => void;
  readonly onEdit: (server: McpServerRow) => void;
  readonly onEnabled: (id: string, enabled: boolean) => Promise<void>;
  readonly onActivate: (id: string) => Promise<McpTestResult>;
  readonly onTest: (id: string) => Promise<McpTestResult>;
  readonly onRemove: (id: string) => Promise<void>;
}) {
  return (
    <section data-mcp-list="true">
      <header className={styles.toolbar}>
        <div>
          <p>连接组织批准的本地或远程工具服务，并为每个服务独立管理授权。</p>
        </div>
        <Space wrap>
          <Button
            data-mcp-refresh="true"
            icon={
              <RefreshIcon waiting={props.refreshing}>
                <ArrowsClockwise size={14} />
              </RefreshIcon>
            }
            aria-busy={props.refreshing}
            aria-disabled={props.refreshing}
            onClick={() => {
              if (!props.refreshing) {
                props.onRefresh();
              }
            }}
          >
            刷新
          </Button>
          <Button data-mcp-import="true" icon={<UploadSimple size={14} />} onClick={props.onImport}>
            导入配置
          </Button>
          <Button
            data-mcp-add="true"
            type="primary"
            icon={<Plus size={14} />}
            onClick={props.onAdd}
          >
            添加服务
          </Button>
        </Space>
      </header>
      {props.servers.length === 0 ? (
        <div data-mcp-empty="true">
          <EmptyState
            title="尚未配置 MCP 服务"
            description="添加服务器后，请先测试连接，再根据需要明确启用。"
            action={
              <Button type="primary" onClick={props.onAdd}>
                添加首个服务
              </Button>
            }
          />
        </div>
      ) : (
        <div className={styles.list}>
          {props.servers.map((server) => (
            <McpServerCard
              key={server.id}
              server={server}
              test={props.tests[server.id]}
              oauth={props.oauth[server.id]}
              oauthPort={props.oauthPort}
              onOAuthChange={(next) => props.onOAuthChange(server.id, next)}
              onView={() => props.onView(server.id)}
              onOpenTools={() => props.onOpenTools(server.id)}
              onEdit={() => props.onEdit(server)}
              onEnabled={(enabled) => props.onEnabled(server.id, enabled)}
              onActivate={() => props.onActivate(server.id)}
              onTest={() => props.onTest(server.id)}
              onRemove={() => props.onRemove(server.id)}
            />
          ))}
        </div>
      )}
    </section>
  );
}

function selectedServerOf(
  view: McpView,
  servers: readonly McpServerRow[],
): McpServerRow | undefined {
  return view.kind === 'detail' || view.kind === 'tools'
    ? servers.find((server) => server.id === view.id)
    : undefined;
}

function withoutKey<T>(
  source: Readonly<Record<string, T>>,
  key: string,
): Readonly<Record<string, T>> {
  return Object.fromEntries(Object.entries(source).filter(([name]) => name !== key));
}
