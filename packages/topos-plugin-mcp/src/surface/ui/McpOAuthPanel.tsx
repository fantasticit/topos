/**
 * 远程 MCP 服务的授权（U31）：卡片名旁的状态标记 + 卡片里的一节。
 *
 * 五个状态各一种呈现，判据只有服务端回来的 `phase` 一处：
 *
 *  - 需要授权：标记「! 需要授权」+ 主按钮「授权」。
 *  - 等待中：静态可读的「正在等待您在浏览器中完成授权」+「取消」；每秒查一次结局。
 *  - 已授权：标记「✓ 已授权」+ 文字按钮「撤销授权」。
 *  - 失败：三段式失败句 + 服务原文（标出处）+「重新授权」。
 *  - 已过期：「授权已过期，请重新授权。」+「重新授权」。
 *
 * 不接 OAuth 的服务器（`none`）什么也不摆。
 */
import { Check, CircleNotch, WarningCircle } from '@phosphor-icons/react';
import { Button } from '@topos/ui/controls.js';
import { RefreshIcon } from '@topos/ui/shared/ui/RefreshIcon.js';
import { Tag } from 'antd';
import { useEffect, useRef, useState, type RefObject } from 'react';

import type { McpOAuthCommand, McpPort } from '@/surface/model/mcp-port.js';
import type { McpOAuthView } from '@/surface/model/mcp-types.js';
import { messageOf } from '../model/mcp-view-helpers.js';
import styles from './mcp-oauth.module.css';

const POLL_MS = 1_000;

/** 卡片名旁的状态标记：只在需要授权与已授权时出现，形状 + 文字。 */
export function McpOAuthTag(props: { readonly view: McpOAuthView | undefined }) {
  if (props.view?.phase === 'required') {
    return (
      <Tag icon={<WarningCircle size={12} aria-hidden="true" />} data-mcp-oauth-tag="required">
        需要授权
      </Tag>
    );
  }
  if (props.view?.phase === 'authorized') {
    return (
      <Tag icon={<Check size={12} aria-hidden="true" />} data-mcp-oauth-tag="authorized">
        已授权
      </Tag>
    );
  }
  return null;
}

export function McpOAuthPanel(props: {
  readonly serverId: string;
  readonly serverName: string;
  readonly view: McpOAuthView | undefined;
  readonly port: Pick<McpPort, 'oauth' | 'openExternal'>;
  readonly onChange: (view: McpOAuthView) => void;
}) {
  const { serverId, port, onChange } = props;
  const phase = props.view?.phase ?? 'none';
  const [busy, setBusy] = useState(false);
  const action = useRef<HTMLButtonElement>(null);
  const moved = useRef(false);
  useEffect(() => {
    // 用户按了动作之后，焦点跟到新状态的那个按钮上，键盘不用回头去找；按钮可用了才移。
    if (moved.current && !busy) {
      moved.current = false;
      action.current?.focus();
    }
  }, [phase, busy]);
  useEffect(() => {
    if (phase !== 'waiting' || port.oauth === undefined) {
      return;
    }
    const query = port.oauth;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = () => {
      timer = setTimeout(() => {
        void query('status', serverId)
          .then((next) => {
            if (!stopped && next.phase !== 'waiting') {
              onChange(next);
            }
          })
          .catch(() => undefined)
          .finally(() => {
            if (!stopped) {
              poll();
            }
          });
      }, POLL_MS);
    };
    poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [phase, port, serverId, onChange]);
  if (phase === 'none' || port.oauth === undefined) {
    return null;
  }
  const oauth = port.oauth;
  const run = async (command: McpOAuthCommand) => {
    if (busy) {
      return;
    }
    setBusy(true);
    moved.current = true;
    try {
      const next = await oauth(command, serverId);
      onChange(next);
      if (command === 'authorize' && next.phase === 'waiting' && next.url !== undefined) {
        await port.openExternal?.(next.url);
      }
    } catch (cause) {
      onChange({ phase: 'failed', detail: messageOf(cause) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={styles.oauth} data-mcp-oauth={phase}>
      <OAuthBody {...props} phase={phase} />
      <OAuthAction phase={phase} busy={busy} actionRef={action} onRun={(next) => void run(next)} />
    </div>
  );
}

function OAuthBody(props: {
  readonly serverName: string;
  readonly view: McpOAuthView | undefined;
  readonly phase: McpOAuthView['phase'];
}) {
  if (props.phase === 'waiting') {
    return (
      <p className={styles.status} role="status">
        <RefreshIcon waiting>
          <CircleNotch size={14} />
        </RefreshIcon>
        正在等待您在浏览器中完成授权
      </p>
    );
  }
  if (props.phase === 'expired') {
    return (
      <p className={styles.status} role="status">
        授权已过期，请重新授权。
      </p>
    );
  }
  if (props.phase !== 'failed') {
    return null;
  }
  return (
    <div role="alert">
      <p className={styles.failure}>
        授权未完成：服务拒绝了授权请求。请重新授权；如仍失败，请确认您的账户有权使用该服务。
      </p>
      {props.view?.detail === undefined || props.view.detail === '' ? null : (
        <p className={styles.evidence} data-mcp-oauth-evidence>
          {props.serverName} 返回：{props.view.detail}
        </p>
      )}
    </div>
  );
}

function OAuthAction(props: {
  readonly phase: McpOAuthView['phase'];
  readonly busy: boolean;
  readonly actionRef: RefObject<HTMLButtonElement | null>;
  readonly onRun: (command: McpOAuthCommand) => void;
}) {
  const common = { ref: props.actionRef, size: 'small' as const, disabled: props.busy };
  switch (props.phase) {
    case 'required':
      return (
        <Button
          {...common}
          type="primary"
          data-mcp-oauth-authorize
          onClick={() => props.onRun('authorize')}
        >
          授权
        </Button>
      );
    case 'waiting':
      return (
        <Button {...common} data-mcp-oauth-cancel onClick={() => props.onRun('cancel')}>
          取消
        </Button>
      );
    case 'authorized':
      return (
        <Button {...common} type="text" data-mcp-oauth-revoke onClick={() => props.onRun('revoke')}>
          撤销授权
        </Button>
      );
    default:
      return (
        <Button
          {...common}
          type="primary"
          data-mcp-oauth-authorize
          onClick={() => props.onRun('authorize')}
        >
          重新授权
        </Button>
      );
  }
}
