import { Alert, Button, Checkbox, Input, Modal, Space, Spin, Switch, Tag } from 'antd';
import { Pencil, Plus, RefreshCw, Trash2, Upload } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import { McpEditor, type McpEditorState, emptyMcpEditor, mcpEditorOf } from './McpEditor.js';
import type { McpServerRow, McpTestResult } from './mcp-commands.js';
import { messageOf, secretSummary } from './mcp-view-helpers.js';
import type { McpPort } from './use-mcp.js';
import styles from './mcp-center.module.css';
import { EmptyState } from './EmptyState.js';

export function McpCenter(props: { readonly port: McpPort }) {
  const [servers, setServers] = useState<readonly McpServerRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [editor, setEditor] = useState<McpEditorState | null>(null);
  const [importing, setImporting] = useState(false);
  const [tests, setTests] = useState<Readonly<Record<string, McpTestResult>>>({});
  const errorRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error !== '') {
      errorRef.current?.focus();
    }
  }, [error]);
  const load = useCallback(
    async (initial = false) => {
      if (initial) {
        setLoading(true);
      } else {
        setRefreshing(true);
      }
      setError('');
      try {
        setServers((await props.port.load()).servers);
        setTests({});
      } catch (cause) {
        setError(messageOf(cause));
      } finally {
        if (initial) {
          setLoading(false);
        } else {
          setRefreshing(false);
        }
      }
    },
    [props.port],
  );
  useEffect(() => void load(true), [load]);
  if (loading) {
    return <Spin data-mcp-loading="true" />;
  }
  return (
    <div className={styles.center} data-mcp-center="true">
      {error === '' ? null : (
        <div ref={errorRef} tabIndex={-1} data-mcp-error="true">
          <Alert
            type="error"
            showIcon
            title="MCP 服务器列表未更新。"
            description={`${error} 请检查桌面服务状态后重试。`}
          />
        </div>
      )}
      <header className={styles.toolbar}>
        <p>服务器配置保存在用户级设置中，桌面端与命令行共享；修改将在下一次运行生效。</p>
        <Space wrap>
          <Button
            data-mcp-refresh="true"
            icon={<RefreshCw size={14} />}
            loading={refreshing}
            onClick={() => void load()}
          >
            刷新
          </Button>
          <Button
            data-mcp-import="true"
            icon={<Upload size={14} />}
            onClick={() => setImporting(true)}
          >
            导入 JSON
          </Button>
          <Button
            data-mcp-add="true"
            type="primary"
            icon={<Plus size={14} />}
            onClick={() => setEditor(emptyMcpEditor())}
          >
            添加服务器
          </Button>
        </Space>
      </header>
      {servers.length === 0 ? (
        <div data-mcp-empty="true">
          <EmptyState
            title="尚未配置 MCP 服务器"
            description="添加服务器后，请先测试连接，再根据需要明确启用。"
          />
        </div>
      ) : (
        <div className={styles.list}>
          {servers.map((server) => (
            <ServerCard
              key={server.id}
              server={server}
              test={tests[server.id]}
              onEdit={() => setEditor(mcpEditorOf(server))}
              onEnabled={async (enabled) => {
                setServers((await props.port.setEnabled(server.id, enabled)).servers);
              }}
              onTest={async () => {
                const result = await props.port.test(server.id);
                setTests((current) => ({ ...current, [server.id]: result }));
              }}
              onRemove={async () => {
                setServers((await props.port.remove(server.id)).servers);
              }}
            />
          ))}
        </div>
      )}
      {editor === null ? null : (
        <McpEditor
          state={editor}
          onClose={() => setEditor(null)}
          onSave={async (draft) => {
            setServers((await props.port.upsert(draft)).servers);
            setTests((current) => withoutKey(current, editor.id));
            setEditor(null);
          }}
        />
      )}
      {importing ? (
        <McpImporter
          port={props.port}
          onClose={() => setImporting(false)}
          onImported={(next) => {
            setServers(next);
            setTests({});
            setImporting(false);
          }}
        />
      ) : null}
    </div>
  );
}

function withoutKey<T>(
  source: Readonly<Record<string, T>>,
  key: string,
): Readonly<Record<string, T>> {
  return Object.fromEntries(Object.entries(source).filter(([name]) => name !== key));
}

function ServerCard(props: {
  readonly server: McpServerRow;
  readonly test?: McpTestResult | undefined;
  readonly onEdit: () => void;
  readonly onEnabled: (enabled: boolean) => Promise<void>;
  readonly onTest: () => Promise<void>;
  readonly onRemove: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const errorRef = useRef<HTMLDivElement>(null);
  const inFlightRef = useRef(false);
  useEffect(() => {
    if (error !== '') {
      errorRef.current?.focus();
    }
  }, [error]);
  const run = async (action: () => Promise<void>) => {
    if (inFlightRef.current) {
      return;
    }
    inFlightRef.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      inFlightRef.current = false;
      setBusy(false);
    }
  };
  const setEnabled = (enabled: boolean) => {
    if (!enabled || props.server.toolApproval !== 'trusted') {
      void run(() => props.onEnabled(enabled));
      return;
    }
    Modal.confirm({
      title: `启用受信任服务器「${props.server.name}」？`,
      content: '启用后，该服务器提供的工具可以直接执行，不再逐次请求确认。',
      okText: '确认启用',
      okButtonProps: { 'data-mcp-trust-confirm': props.server.id },
      onOk: () => run(() => props.onEnabled(true)),
    });
  };
  const remove = () => {
    Modal.confirm({
      title: `删除「${props.server.name}」？`,
      content: '这会移除服务器配置；已经写入的会话日志不受影响。',
      okButtonProps: { danger: true },
      onOk: () => run(props.onRemove),
    });
  };
  const endpoint = props.server.transport === 'stdio' ? props.server.command : '连接地址已安全保存';
  const headingId = `mcp-server-${props.server.id}`;
  return (
    <article
      className={styles.card}
      aria-labelledby={headingId}
      data-mcp-server={props.server.id}
      data-mcp-busy={busy ? 'true' : 'false'}
    >
      <div className={styles.cardHead}>
        <div>
          <h3 id={headingId}>{props.server.name}</h3>
          <code>{props.server.id}</code>
        </div>
        <Space wrap>
          <Tag>{props.server.transport === 'stdio' ? 'stdio' : 'Streamable HTTP'}</Tag>
          <Switch
            checked={props.server.enabled}
            loading={busy}
            aria-label={`${props.server.enabled ? '停用' : '启用'}服务器「${props.server.name}」`}
            data-mcp-enable={props.server.id}
            onChange={setEnabled}
          />
        </Space>
      </div>
      <p className={styles.endpoint}>{endpoint}</p>
      <p className={styles.meta}>
        工具审批：{props.server.toolApproval === 'trusted' ? '信任服务器' : '每次询问'}；秘密字段：
        {secretSummary(props.server)}
      </p>
      {error === '' ? null : (
        <div ref={errorRef} tabIndex={-1} data-mcp-card-error={props.server.id}>
          <Alert
            type="error"
            showIcon
            title="服务器状态未更新。"
            description={`${error} 请检查服务器配置和连接后重试。`}
          />
        </div>
      )}
      {props.test === undefined ? null : <TestSummary result={props.test} />}
      <Space wrap>
        <Button
          data-mcp-test={props.server.id}
          aria-label={`测试服务器「${props.server.name}」的连接`}
          loading={busy}
          onClick={() => void run(props.onTest)}
        >
          测试连接
        </Button>
        <Button
          data-mcp-edit={props.server.id}
          aria-label={`编辑服务器「${props.server.name}」`}
          disabled={busy}
          icon={<Pencil size={14} />}
          onClick={props.onEdit}
        >
          编辑
        </Button>
        <Button
          data-mcp-remove={props.server.id}
          aria-label={`删除服务器「${props.server.name}」`}
          danger
          disabled={busy}
          icon={<Trash2 size={14} />}
          onClick={remove}
        >
          删除
        </Button>
      </Space>
    </article>
  );
}

function TestSummary(props: { readonly result: McpTestResult }) {
  const tools = props.result.servers.flatMap((server) => server.tools);
  return (
    <Alert
      type={props.result.ok ? 'success' : 'warning'}
      showIcon
      data-mcp-test-result={props.result.ok ? 'ok' : 'failed'}
      title={props.result.ok ? `连接成功，发现 ${tools.length} 个工具。` : '连接测试未通过。'}
      description={
        tools.length > 0 ? (
          <ToolList tools={tools} />
        ) : (
          props.result.diagnostics.map((item) => item.message).join('\n')
        )
      }
    />
  );
}

function ToolList(props: { readonly tools: readonly string[] }) {
  const visible = props.tools.slice(0, 5);
  const overflow = props.tools.slice(5);
  return (
    <div className={styles.toolList}>
      <ul>
        {visible.map((tool) => (
          <li key={tool} data-mcp-tool-preview>
            <code>{tool}</code>
          </li>
        ))}
      </ul>
      {overflow.length === 0 ? null : (
        <details data-mcp-tool-overflow>
          <summary>查看其余 {overflow.length} 个工具</summary>
          <ul>
            {overflow.map((tool) => (
              <li key={tool}>
                <code>{tool}</code>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function McpImporter(props: {
  readonly port: McpPort;
  readonly onClose: () => void;
  readonly onImported: (servers: readonly McpServerRow[]) => void;
}) {
  const [text, setText] = useState('');
  const [replace, setReplace] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const inFlightRef = useRef(false);
  const errorRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error !== '') {
      errorRef.current?.focus();
    }
  }, [error]);
  const run = async () => {
    if (inFlightRef.current) {
      return;
    }
    inFlightRef.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await props.port.import(JSON.parse(text) as unknown, replace);
      if (result.errors.length > 0) {
        setError(result.errors.map((item) => `${item.id}: ${item.message}`).join('\n'));
        return;
      }
      props.onImported(result.config.servers);
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      inFlightRef.current = false;
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      title="导入 MCP 配置"
      okText="导入"
      confirmLoading={busy}
      closable={!busy}
      mask={{ closable: !busy }}
      cancelButtonProps={{ disabled: busy }}
      okButtonProps={{ 'data-mcp-import-submit': 'true', disabled: busy }}
      onCancel={() => {
        if (!busy) {
          props.onClose();
        }
      }}
      onOk={() => void run()}
    >
      <div className={styles.form}>
        {error === '' ? null : (
          <div ref={errorRef} tabIndex={-1} data-mcp-import-error>
            <Alert
              type="error"
              showIcon
              title="MCP 配置未导入。"
              description={`${error} 请修正 JSON 或冲突项后重试。`}
            />
          </div>
        )}
        <label>
          <span>MCP JSON 配置</span>
          <Input.TextArea
            data-mcp-import-source
            rows={10}
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder={'{\n  "mcpServers": {}\n}'}
          />
        </label>
        <Checkbox checked={replace} onChange={(event) => setReplace(event.target.checked)}>
          替换同 id 服务器；替换后仍保持停用
        </Checkbox>
      </div>
    </Modal>
  );
}
