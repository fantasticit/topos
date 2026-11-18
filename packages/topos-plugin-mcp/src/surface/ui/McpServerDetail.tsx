import { Alert, Descriptions, Empty, Space, Tag } from 'antd';
import { Button } from '@topos/ui/controls.js';
import { RefreshIcon } from '@topos/ui/shared/ui/RefreshIcon.js';
import { ArrowLeft, ArrowsClockwise, Pencil, Wrench } from '@phosphor-icons/react';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import {
  type McpServerRow,
  type McpTestResult,
  type McpTestTool,
} from '@/surface/model/mcp-types.js';
import { messageOf, secretSummary, toolLoadingOf } from '../model/mcp-view-helpers.js';
import styles from './mcp-center.module.css';

export function McpServerDetail(props: {
  readonly server: McpServerRow;
  readonly test?: McpTestResult | undefined;
  readonly onBack: () => void;
  readonly onEdit: () => void;
  readonly onTest: () => Promise<void>;
  readonly onOpenTools: () => void;
}) {
  const testedServer = props.test?.servers.find((item) => item.id === props.server.id);
  const testAction = useTestAction(props.onTest);
  return (
    <section className={styles.page} data-mcp-detail={props.server.id}>
      <PageHeader
        title={props.server.name}
        description="查看连接状态、授权策略和最近一次工具发现结果。"
        onBack={props.onBack}
        backDisabled={testAction.busy}
        actions={
          <Space wrap>
            <Button
              icon={
                <RefreshIcon waiting={testAction.busy}>
                  <ArrowsClockwise size={14} />
                </RefreshIcon>
              }
              aria-busy={testAction.busy}
              aria-disabled={testAction.busy}
              data-mcp-detail-test={props.server.id}
              onClick={() => void testAction.run()}
            >
              测试连接
            </Button>
            <Button
              icon={<Pencil size={14} />}
              disabled={testAction.busy}
              data-mcp-detail-edit={props.server.id}
              onClick={props.onEdit}
            >
              编辑配置
            </Button>
          </Space>
        }
      />
      {testAction.error === '' ? null : (
        <div ref={testAction.errorRef} tabIndex={-1} data-mcp-detail-test-error={props.server.id}>
          <Alert
            type="error"
            showIcon
            title="连接测试未完成"
            description={`${testAction.error} 请核对服务配置与运行环境后重试。`}
          />
        </div>
      )}
      <section className={styles.detailPanel} aria-labelledby="mcp-detail-summary">
        <h3 id="mcp-detail-summary">服务概况</h3>
        <Descriptions column={2} size="small">
          <Descriptions.Item label="稳定 ID">
            <code>{props.server.id}</code>
          </Descriptions.Item>
          <Descriptions.Item label="状态">
            <Tag>{props.server.enabled ? '已启用' : '未启用'}</Tag>
          </Descriptions.Item>
          <Descriptions.Item label="传输方式">
            {props.server.transport === 'stdio' ? '本地进程' : 'Streamable HTTP'}
          </Descriptions.Item>
          <Descriptions.Item label="审批策略">
            {props.server.toolApproval === 'trusted' ? '免逐次确认' : '调用前确认'}
          </Descriptions.Item>
          <Descriptions.Item label="工具加载">
            <span data-mcp-detail-tool-loading={toolLoadingOf(props.server)}>
              {toolLoadingOf(props.server) === 'eager' ? '全部加载' : '按需加载'}
            </span>
          </Descriptions.Item>
          <Descriptions.Item label="凭据">{secretSummary(props.server)}</Descriptions.Item>
          <Descriptions.Item label="协议版本">
            {testedServer?.protocolVersion ?? '尚未获取'}
          </Descriptions.Item>
        </Descriptions>
      </section>
      <section className={styles.detailPanel} aria-labelledby="mcp-detail-tools">
        <div className={styles.sectionHead}>
          <div>
            <h3 id="mcp-detail-tools">可用工具</h3>
            <p>{toolSummaryOf(props.test)}</p>
          </div>
          <Button
            type="primary"
            icon={<Wrench size={14} />}
            disabled={testAction.busy || props.test?.ok !== true}
            data-mcp-detail-tools={props.server.id}
            onClick={props.onOpenTools}
          >
            查看工具
          </Button>
        </div>
        {props.test?.ok === false ? (
          <Alert
            type="warning"
            showIcon
            title="尚未取得工具清单"
            description={props.test.diagnostics.map((item) => item.message).join('\n')}
          />
        ) : null}
      </section>
    </section>
  );
}

export function McpToolCatalog(props: {
  readonly server: McpServerRow;
  readonly result?: McpTestResult | undefined;
  readonly onBack: () => void;
  readonly onRetest: () => Promise<void>;
}) {
  const tools = props.result?.tools ?? [];
  const testAction = useTestAction(props.onRetest);
  return (
    <section className={styles.page} data-mcp-tools={props.server.id}>
      <PageHeader
        title={`${props.server.name}的工具`}
        description="以下定义来自最近一次连接测试，实际运行会在每轮开始时重新发现并冻结工具清单。"
        onBack={props.onBack}
        backDisabled={testAction.busy}
        actions={
          <Button
            icon={
              <RefreshIcon waiting={testAction.busy}>
                <ArrowsClockwise size={14} />
              </RefreshIcon>
            }
            aria-busy={testAction.busy}
            aria-disabled={testAction.busy}
            data-mcp-tools-retest={props.server.id}
            onClick={() => void testAction.run()}
          >
            重新发现
          </Button>
        }
      />
      {testAction.error === '' ? null : (
        <div ref={testAction.errorRef} tabIndex={-1} data-mcp-tools-test-error={props.server.id}>
          <Alert
            type="error"
            showIcon
            title="工具清单未更新"
            description={`${testAction.error} 请核对服务连接后重新发现。`}
          />
        </div>
      )}
      {tools.length === 0 ? (
        <Empty description="尚未发现可用工具" />
      ) : (
        <div className={styles.toolGrid}>
          {tools.map((tool) => (
            <ToolDefinition key={tool.name} tool={tool} />
          ))}
        </div>
      )}
    </section>
  );
}

function ToolDefinition(props: { readonly tool: McpTestTool }) {
  return (
    <article className={styles.toolCard} data-mcp-tool={props.tool.name}>
      <div>
        <h3>{props.tool.name}</h3>
        <p>{props.tool.description ?? '此工具未提供说明。'}</p>
      </div>
      <details>
        <summary>查看输入结构</summary>
        <pre data-mcp-tool-schema={props.tool.name}>
          {JSON.stringify(props.tool.inputSchema, null, 2)}
        </pre>
      </details>
    </article>
  );
}

function PageHeader(props: {
  readonly title: string;
  readonly description: string;
  readonly onBack: () => void;
  readonly backDisabled: boolean;
  readonly actions: ReactNode;
}) {
  return (
    <header className={styles.pageHeader}>
      <div>
        <Button
          type="text"
          icon={<ArrowLeft size={16} />}
          aria-label="返回上一层"
          disabled={props.backDisabled}
          onClick={props.onBack}
        >
          返回
        </Button>
        <h2>{props.title}</h2>
        <p>{props.description}</p>
      </div>
      {props.actions}
    </header>
  );
}

function useTestAction(action: () => Promise<void>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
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
      await action();
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      inFlightRef.current = false;
      setBusy(false);
    }
  };
  return { busy, error, errorRef, run };
}

function toolSummaryOf(result: McpTestResult | undefined): string {
  if (result === undefined) {
    return '测试连接后可查看服务提供的工具。';
  }
  return result.ok ? `最近一次发现 ${result.tools.length} 个工具。` : '最近一次连接测试未通过。';
}
