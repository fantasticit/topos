import { Eye, EyeSlash } from '@phosphor-icons/react';
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { ActionButton, Input, Switch } from '@topos/ui/v6.js';
import { AppModal } from '@topos/ui/shared/ui/AppOverlay.js';

import type { AutomationControlBridge } from '../data/automation-types.js';
import {
  webhookPortOf,
  webhookUrlOf,
  webhookViewOf,
  type WebhookView,
} from '../model/webhook-view.js';
import { AutomationField } from './AutomationField.js';
import { WebhookActivity } from './AutomationWebhookActivity.js';
import styles from './automation-webhook.module.css';

const MASK = '••••••••••••••••••••';

/** 编辑页保存时调它：端口或局域网开关改过才写回并重启监听。 */
export interface AutomationWebhookHandle {
  commit(): Promise<void>;
}

function useCopy() {
  const [copied, setCopied] = useState<string>();
  const copy = async (key: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopied(key);
  };
  return { copied, copy };
}

function Copied({ shown }: { shown: boolean }) {
  return shown ? (
    <span role="status" className={styles.copied}>
      已复制
    </span>
  ) : null;
}

/**
 * Webhook 触发区。未保存的任务只说明「保存后生成」；已保存的任务给请求地址、密钥、
 * 端口与局域网开关，以及最近调用与被拒绝的调用。
 */
export const AutomationWebhook = forwardRef<
  AutomationWebhookHandle,
  { bridge?: AutomationControlBridge | undefined; taskId?: string | undefined }
>(function AutomationWebhook({ bridge, taskId }, ref) {
  const [view, setView] = useState<WebhookView>();
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [port, setPort] = useState('');
  const [lan, setLan] = useState(false);
  const baseline = useRef<{ port: number; lan: boolean } | undefined>(undefined);
  useEffect(() => {
    if (bridge === undefined || taskId === undefined) {
      return;
    }
    let active = true;
    setFailed(false);
    bridge
      .call('automation.webhook.read', { taskId })
      .then((raw) => {
        const next = webhookViewOf(raw);
        if (!active) {
          return;
        }
        if (next === undefined) {
          setFailed(true);
          return;
        }
        setView(next);
        setPort(String(next.port));
        setLan(next.lan);
        baseline.current = { port: next.port, lan: next.lan };
      })
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, [bridge, taskId, reload]);
  useImperativeHandle(
    ref,
    () => ({
      async commit() {
        const picked = webhookPortOf(port);
        const before = baseline.current;
        if (bridge === undefined || picked === undefined || before === undefined) {
          return;
        }
        if (picked !== before.port || lan !== before.lan) {
          await bridge.call('automation.webhook.settings.save', { port: picked, lan });
        }
      },
    }),
    [bridge, port, lan],
  );
  if (bridge === undefined || taskId === undefined) {
    return (
      <p className={styles.hint} data-automation-webhook="unsaved">
        保存后生成请求地址与密钥。
      </p>
    );
  }
  if (failed) {
    return (
      <p role="alert" className={styles.hint} data-automation-webhook="failed">
        配置未能读取或保存。请保留输入重试；若有其他窗口更新，请重新读取后合并。
        <ActionButton emphasis="tool" onClick={() => setReload((one) => one + 1)}>
          重新读取
        </ActionButton>
      </p>
    );
  }
  if (view === undefined) {
    return null;
  }
  return (
    <WebhookBody
      bridge={bridge}
      taskId={taskId}
      view={view}
      port={port}
      lan={lan}
      onPort={setPort}
      onLan={setLan}
      onReload={() => setReload((one) => one + 1)}
    />
  );
});

function WebhookBody(props: {
  bridge: AutomationControlBridge;
  taskId: string;
  view: WebhookView;
  port: string;
  lan: boolean;
  onPort(next: string): void;
  onLan(next: boolean): void;
  onReload(): void;
}) {
  const { bridge, taskId, view } = props;
  const { copied, copy } = useCopy();
  const url = webhookUrlOf(view.port, taskId);
  const portInUse = view.server.status === 'port-in-use' ? view.server.port : undefined;
  return (
    <div className={styles.panel} data-automation-webhook="saved">
      <AutomationField label="请求地址">
        <div className={styles.row}>
          <Input readOnly aria-label="请求地址" className={styles.value} value={url} />
          <ActionButton emphasis="tool" onClick={() => void copy('url', url)}>
            复制
          </ActionButton>
          <Copied shown={copied === 'url'} />
        </div>
        {props.lan ? null : (
          <p className={styles.hint} data-automation-webhook-scope="local">
            仅接受本机发出的请求。外部服务（如 GitHub）需通过您自己的转发工具访问此地址。
          </p>
        )}
      </AutomationField>
      <WebhookSecret
        bridge={bridge}
        taskId={taskId}
        copied={copied === 'secret'}
        onCopy={(secret) => copy('secret', secret)}
        onReset={props.onReload}
      />
      {portInUse === undefined ? null : (
        <div role="alert" className={styles.notice} data-automation-webhook-error="port-in-use">
          <strong className={styles.row}>
            <span aria-hidden className={styles.glyph}>
              !
            </span>
            <span>Webhook 服务未启动：端口 {portInUse} 已被其他程序占用。</span>
          </strong>
          <span className={styles.hint}>请更换端口后保存，或关闭占用该端口的程序。</span>
        </div>
      )}
      <AutomationField
        label="端口"
        hint="所有 Webhook 任务共用此端口，修改后需同步更新调用方使用的地址。"
      >
        <Input
          aria-label="端口"
          inputMode="numeric"
          className={styles.port}
          status={portInUse !== undefined || webhookPortOf(props.port) === undefined ? 'error' : ''}
          aria-invalid={portInUse !== undefined || webhookPortOf(props.port) === undefined}
          value={props.port}
          onChange={(event) => props.onPort(event.target.value)}
        />
      </AutomationField>
      <div className={styles.row}>
        <Switch aria-label="允许局域网内其他设备访问" checked={props.lan} onChange={props.onLan} />
        <span>允许局域网内其他设备访问</span>
      </div>
      <p className={styles.hint}>开启后，同一网络中的设备都可以调用此地址，请妥善保管密钥。</p>
      <WebhookActivity view={view} />
    </div>
  );
}

function WebhookSecret(props: {
  bridge: AutomationControlBridge;
  taskId: string;
  copied: boolean;
  onCopy(secret: string): Promise<void>;
  onReset(): void;
}) {
  const { bridge, taskId } = props;
  const [secret, setSecret] = useState<string>();
  const [shown, setShown] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [resetFailed, setResetFailed] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const fetchSecret = useCallback(async () => {
    if (secret !== undefined) {
      return secret;
    }
    const raw = (await bridge.call('automation.webhook.secret', { taskId })) as {
      secret?: unknown;
    };
    if (typeof raw?.secret !== 'string') {
      throw new Error('密钥不可用');
    }
    setSecret(raw.secret);
    return raw.secret;
  }, [bridge, taskId, secret]);
  return (
    <AutomationField
      label="密钥"
      hint="调用方须在请求头中携带 Authorization: Bearer <密钥>，或用该密钥按 GitHub 的方式签名（X-Hub-Signature-256）。"
    >
      <div className={styles.row}>
        <Input
          readOnly
          aria-label="密钥"
          className={styles.value}
          data-automation-webhook-secret={shown ? 'shown' : 'masked'}
          value={shown && secret !== undefined ? secret : MASK}
        />
        <ActionButton
          emphasis="icon"
          aria-label={shown ? '隐藏密钥' : '显示密钥'}
          aria-pressed={shown}
          icon={shown ? <EyeSlash size={16} /> : <Eye size={16} />}
          onClick={() => {
            if (shown) {
              setShown(false);
              return;
            }
            void fetchSecret().then(() => setShown(true));
          }}
        />
        <ActionButton
          emphasis="tool"
          onClick={() => void fetchSecret().then((one) => props.onCopy(one))}
        >
          复制
        </ActionButton>
        <Copied shown={props.copied} />
        <ActionButton data-automation-webhook-reset onClick={() => setResetting(true)}>
          重置密钥
        </ActionButton>
      </div>
      <AppModal
        open={resetting}
        title="重置密钥？"
        footer={null}
        onCancel={() => setResetting(false)}
        afterOpenChange={(open) => {
          if (open) {
            cancel.current?.focus({ preventScroll: true });
          }
        }}
      >
        <p>旧密钥会立即失效，使用旧密钥的调用方需要改用新密钥。</p>
        {resetFailed ? <p role="alert">提交失败，输入已保留。请检查后重试。</p> : null}
        <div className={styles.row}>
          <ActionButton ref={cancel} onClick={() => setResetting(false)}>
            取消
          </ActionButton>
          <ActionButton
            danger
            data-automation-webhook-reset-confirm
            onClick={() => {
              setResetFailed(false);
              bridge.call('automation.webhook.reset-secret', { taskId }).then(
                () => {
                  setSecret(undefined);
                  setShown(false);
                  setResetting(false);
                  props.onReset();
                },
                () => setResetFailed(true),
              );
            }}
          >
            重置密钥
          </ActionButton>
        </div>
      </AppModal>
    </AutomationField>
  );
}
