import { WaitButton } from '@topos/ui/shared/ui/WaitButton.js';
import { Alert, Popover, Tag } from 'antd';
import { Button } from '@topos/ui/controls.js';
import { DotsThree, Eye, Pencil, Power, Trash, Wrench } from '@phosphor-icons/react';
import { useEffect, useRef, useState } from 'react';
import { confirmOverlay } from '@topos/ui/shared/ui/AppOverlay.js';
import { useOwnedEscape } from '@topos/ui/shared/ui/OwnedPopconfirm.js';

import type { McpPort } from '@/surface/model/mcp-port.js';
import {
  type McpOAuthView,
  type McpServerRow,
  type McpTestResult,
} from '@/surface/model/mcp-types.js';
import { messageOf, secretSummary, toolLoadingOf } from '../model/mcp-view-helpers.js';
import styles from './mcp-center.module.css';
import { McpOAuthPanel, McpOAuthTag } from './McpOAuthPanel.js';
import oauthStyles from './mcp-oauth.module.css';

export function McpServerCard(props: {
  readonly server: McpServerRow;
  readonly test?: McpTestResult | undefined;
  /** 声明了 OAuth 的远程服务器的授权状态；缺席表示不接 OAuth。 */
  readonly oauth?: McpOAuthView | undefined;
  readonly oauthPort?: Pick<McpPort, 'oauth' | 'openExternal'> | undefined;
  readonly onOAuthChange?: ((view: McpOAuthView) => void) | undefined;
  readonly onView: () => void;
  readonly onOpenTools: () => void;
  readonly onEdit: () => void;
  readonly onEnabled: (enabled: boolean) => Promise<void>;
  readonly onActivate: () => Promise<McpTestResult>;
  readonly onTest: () => Promise<McpTestResult>;
  readonly onRemove: () => Promise<void>;
}) {
  const [operation, setOperation] = useState<'test' | 'enable' | 'remove'>();
  const busy = operation !== undefined;
  const [moreOpen, setMoreOpen] = useState(false);
  const moreAnchor = useRef<HTMLButtonElement>(null);
  // 「更多」弹出层开着时 Esc 只收起它，不越过它去关承载本界面的外层。
  useOwnedEscape(moreOpen, () => setMoreOpen(false), moreAnchor);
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
  const run = async (
    kind: NonNullable<typeof operation>,
    title: string,
    action: () => Promise<void>,
  ) => {
    if (inFlightRef.current) {
      return;
    }
    inFlightRef.current = true;
    setOperation(kind);
    setError(null);
    try {
      await action();
    } catch (cause) {
      setError({ title, reason: messageOf(cause) });
    } finally {
      inFlightRef.current = false;
      setOperation(undefined);
    }
  };
  const activate = async () => {
    await props.onActivate();
  };
  const setEnabled = () => {
    if (props.server.enabled) {
      void run('enable', '服务未停用', () => props.onEnabled(false));
      return;
    }
    if (props.server.toolApproval !== 'trusted') {
      void run('enable', '服务未启用', activate);
      return;
    }
    confirmOverlay({
      title: `启用受信任服务「${props.server.name}」？`,
      content: '连接测试通过后，此服务提供的工具可直接执行，不再逐次请求确认。',
      okText: '测试并启用',
      okButtonProps: { 'data-mcp-trust-confirm': props.server.id },
      onOk: () => run('enable', '服务未启用', activate),
    });
  };
  const remove = () => {
    confirmOverlay({
      title: `删除「${props.server.name}」？`,
      content: '服务配置将从本机移除，既有会话记录不受影响。',
      okText: '删除服务',
      okButtonProps: { danger: true },
      onOk: () => run('remove', '服务未删除', props.onRemove),
    });
  };
  const headingId = `mcp-server-${props.server.id}`;
  /*
   * **这一批卡是等宿主答完才出现的**：`McpCenter` 首次挂载时 `loading` 为真，屏幕上
   * 只有一个转圈，`port.load()` 回来之后这些卡才第一次进 DOM——正是「详情出现的那
   * 一刻」。`data-enter` 的样式与 `:nth-child` 错峰住在 `ui-material.css`，这里只标记。
   *
   * **刷新不会重放**：刷新走的是 `load()` 的非 initial 那一档（只掀 `refreshing`），
   * 列表一直挂着，卡片按 `server.id` 复用同一个 DOM 节点；CSS 动画只在节点插入时
   * 放一次，所以重放的只有真正新增的那一张。
   */
  return (
    <article
      className={styles.card}
      data-enter="true"
      aria-labelledby={headingId}
      data-mcp-server={props.server.id}
      data-mcp-busy={busy ? 'true' : 'false'}
    >
      <div className={styles.cardHead}>
        <div>
          <h3 id={headingId}>{props.server.name}</h3>
          <code>{props.server.id}</code>
        </div>
        <div className={oauthStyles.badges}>
          <McpOAuthTag view={props.oauth} />
          <Tag data-mcp-status={props.server.enabled ? 'enabled' : 'disabled'}>
            {props.server.enabled ? '已启用' : '未启用'}
          </Tag>
        </div>
      </div>
      <div className={styles.facts} data-mcp-facts>
        <span>{props.server.transport === 'stdio' ? '本地进程' : 'Streamable HTTP'}</span>
        <span>{props.server.toolApproval === 'trusted' ? '免逐次确认' : '调用前确认'}</span>
        {/* 按需加载是缺省，缺省不摆标记；只有偏离缺省的那一档进事实行。 */}
        {toolLoadingOf(props.server) === 'eager' ? (
          <span data-mcp-card-tool-loading>加载全部工具</span>
        ) : null}
        <span>{toolStateOf(props.test)}</span>
      </div>
      <p className={styles.meta}>凭据：{secretSummary(props.server)}</p>
      {props.oauthPort === undefined || props.onOAuthChange === undefined ? null : (
        <McpOAuthPanel
          serverId={props.server.id}
          serverName={props.server.name}
          view={props.oauth}
          port={props.oauthPort}
          onChange={props.onOAuthChange}
        />
      )}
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
      {/* 连接卡在授权上时，原因已由授权那一节说清，不再重复一份连接未通过的说明。 */}
      {props.test === undefined || (!props.test.ok && oauthBlocks(props.oauth)) ? null : (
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
        <WaitButton
          size="small"
          data-mcp-test={props.server.id}
          aria-label={`测试服务「${props.server.name}」的连接`}
          waiting={operation === 'test'}
          disabled={busy && operation !== 'test'}
          icon={<Wrench size={14} />}
          onClick={() =>
            void run('test', '连接测试未完成', async () => {
              await props.onTest();
            })
          }
        >
          测试连接
        </WaitButton>
        <WaitButton
          size="small"
          data-mcp-enable={props.server.id}
          aria-label={`${props.server.enabled ? '停用' : '测试并启用'}服务「${props.server.name}」`}
          waiting={operation === 'enable'}
          disabled={busy && operation !== 'enable'}
          icon={<Power size={14} />}
          onClick={setEnabled}
        >
          {props.server.enabled ? '停用' : '测试并启用'}
        </WaitButton>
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
                icon={<Trash size={14} />}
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
            ref={moreAnchor}
            size="small"
            data-mcp-more={props.server.id}
            aria-label={`更多服务操作「${props.server.name}」`}
            aria-expanded={moreOpen}
            aria-haspopup="menu"
            disabled={busy}
            icon={<DotsThree size={16} />}
          />
        </Popover>
      </div>
    </article>
  );
}

function oauthBlocks(view: McpOAuthView | undefined): boolean {
  return view !== undefined && view.phase !== 'none' && view.phase !== 'authorized';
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
