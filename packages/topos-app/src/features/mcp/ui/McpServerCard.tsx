import { Alert, Button, Popover, Tag } from 'antd';
import { Eye, MoreHorizontal, Pencil, Power, PowerOff, Trash2, Wrench } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { confirmOverlay } from '../../../shared/ui/AppOverlay.js';

import { type McpServerRow, type McpTestResult } from '@/features/mcp/model/mcp-types.js';
import { messageOf, secretSummary } from '../model/mcp-view-helpers.js';
import styles from './mcp-center.module.css';

export function McpServerCard(props: {
  readonly server: McpServerRow;
  readonly test?: McpTestResult | undefined;
  readonly onView: () => void;
  readonly onOpenTools: () => void;
  readonly onEdit: () => void;
  readonly onEnabled: (enabled: boolean) => Promise<void>;
  readonly onActivate: () => Promise<McpTestResult>;
  readonly onTest: () => Promise<McpTestResult>;
  readonly onRemove: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [error, setError] = useState<{ readonly title: string; readonly reason: string } | null>(
    null,
  );
  const errorRef = useRef<HTMLDivElement>(null);
  const inFlightRef = useRef(false);
  useEffect(() => {
    if (error !== null) {
      errorRef.current?.focus();
    }
  }, [error]);
  const run = async (title: string, action: () => Promise<void>) => {
    if (inFlightRef.current) {
      return;
    }
    inFlightRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (cause) {
      setError({ title, reason: messageOf(cause) });
    } finally {
      inFlightRef.current = false;
      setBusy(false);
    }
  };
  const activate = async () => {
    await props.onActivate();
  };
  const setEnabled = () => {
    if (props.server.enabled) {
      void run('服务未停用', () => props.onEnabled(false));
      return;
    }
    if (props.server.toolApproval !== 'trusted') {
      void run('服务未启用', activate);
      return;
    }
    confirmOverlay({
      title: `启用受信任服务「${props.server.name}」？`,
      content: '连接测试通过后，此服务提供的工具可直接执行，不再逐次请求确认。',
      okText: '测试并启用',
      okButtonProps: { 'data-mcp-trust-confirm': props.server.id },
      onOk: () => run('服务未启用', activate),
    });
  };
  const remove = () => {
    confirmOverlay({
      title: `删除「${props.server.name}」？`,
      content: '服务配置将从本机移除，既有会话记录不受影响。',
      okText: '删除服务',
      okButtonProps: { danger: true },
      onOk: () => run('服务未删除', props.onRemove),
    });
  };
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
        <Tag data-mcp-status={props.server.enabled ? 'enabled' : 'disabled'}>
          {props.server.enabled ? '已启用' : '未启用'}
        </Tag>
      </div>
      <div className={styles.facts}>
        <span>{props.server.transport === 'stdio' ? '本地进程' : 'Streamable HTTP'}</span>
        <span>{props.server.toolApproval === 'trusted' ? '免逐次确认' : '调用前确认'}</span>
        <span>{toolStateOf(props.test)}</span>
      </div>
      <p className={styles.meta}>凭据：{secretSummary(props.server)}</p>
      {error === null ? null : (
        <div ref={errorRef} tabIndex={-1} data-mcp-card-error={props.server.id}>
          <Alert
            type="error"
            showIcon
            title={error.title}
            description={`${error.reason} 请核对服务配置与运行环境后重试。`}
          />
        </div>
      )}
      {props.test === undefined ? null : (
        <TestSummary
          serverId={props.server.id}
          result={props.test}
          onOpenTools={props.onOpenTools}
        />
      )}
      <div className={styles.cardActions}>
        <Button
          size="small"
          data-mcp-view={props.server.id}
          aria-label={`查看服务「${props.server.name}」`}
          disabled={busy}
          icon={<Eye size={14} />}
          onClick={props.onView}
        >
          查看
        </Button>
        <Button
          size="small"
          data-mcp-test={props.server.id}
          aria-label={`测试服务「${props.server.name}」的连接`}
          loading={busy}
          disabled={busy}
          icon={<Wrench size={14} />}
          onClick={() =>
            void run('连接测试未完成', async () => {
              await props.onTest();
            })
          }
        >
          测试连接
        </Button>
        <Button
          size="small"
          data-mcp-enable={props.server.id}
          aria-label={`${props.server.enabled ? '停用' : '测试并启用'}服务「${props.server.name}」`}
          loading={busy}
          disabled={busy}
          icon={props.server.enabled ? <PowerOff size={14} /> : <Power size={14} />}
          onClick={setEnabled}
        >
          {props.server.enabled ? '停用' : '测试并启用'}
        </Button>
        <Popover
          placement="bottomRight"
          trigger="click"
          open={moreOpen}
          destroyOnHidden
          onOpenChange={(open) => {
            if (!busy) {
              setMoreOpen(open);
            }
          }}
          content={
            <div className={styles.moreMenu}>
              <Button
                type="text"
                block
                data-mcp-edit={props.server.id}
                aria-label={`编辑服务「${props.server.name}」`}
                icon={<Pencil size={14} />}
                onClick={() => {
                  setMoreOpen(false);
                  props.onEdit();
                }}
              >
                编辑配置
              </Button>
              <Button
                type="text"
                block
                danger
                data-mcp-remove={props.server.id}
                aria-label={`删除服务「${props.server.name}」`}
                icon={<Trash2 size={14} />}
                onClick={() => {
                  setMoreOpen(false);
                  remove();
                }}
              >
                删除服务
              </Button>
            </div>
          }
        >
          <Button
            size="small"
            data-mcp-more={props.server.id}
            aria-label={`更多服务操作「${props.server.name}」`}
            aria-expanded={moreOpen}
            aria-haspopup="menu"
            disabled={busy}
            icon={<MoreHorizontal size={16} />}
          />
        </Popover>
      </div>
    </article>
  );
}

function toolStateOf(test: McpTestResult | undefined): string {
  if (test === undefined) {
    return '尚未验证';
  }
  if (!test.ok) {
    return '连接未通过';
  }
  return `${test.tools.length} 个工具`;
}

function TestSummary(props: {
  readonly serverId: string;
  readonly result: McpTestResult;
  readonly onOpenTools: () => void;
}) {
  return (
    <Alert
      type={props.result.ok ? 'success' : 'warning'}
      showIcon
      data-mcp-test-result={props.result.ok ? 'ok' : 'failed'}
      title={props.result.ok ? '连接测试通过' : '连接测试未通过'}
      description={
        props.result.ok ? (
          <Button type="link" data-mcp-open-tools={props.serverId} onClick={props.onOpenTools}>
            查看 {props.result.tools.length} 个工具
          </Button>
        ) : (
          props.result.diagnostics.map((item) => item.message).join('\n')
        )
      }
    />
  );
}
