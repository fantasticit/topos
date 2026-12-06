import { DialogFooter } from '@topos/ui/v6.js';
import { CircleCheck, CircleAlert, ExternalLink } from 'lucide-react';
import { PLUGIN_CONNECTION_RPC_METHODS } from '@topos/plugin-contract';
import { useEffect, useRef, useState } from 'react';
import { AppModal } from '@topos/ui/shared/ui/AppOverlay.js';
import { ActionButton, TextField, StatusBadge } from '@topos/ui/v6.js';
import type { PluginConnectionDeclaration, PluginConnectionStatus } from '@topos/plugin-contract';
import { connectionStatusOf } from '@topos/plugin-contract';
import type { PluginManagementBridge } from '../model/plugin-management.js';
import { announceConnection, usePluginConnection } from '../application/use-plugin-connection.js';
import { openExternalLink } from '@/platform/desktop/open-link.js';
import styles from './plugin-management.module.css';

interface ConnectionConfiguration {
  readonly id: string;
  readonly title: string;
  readonly open: () => void;
}

export function connectionStateLabel(value: PluginConnectionStatus) {
  return {
    connected: '已连接',
    disconnected: '未连接',
    'needs-config': '需要配置',
    error: '连接出错',
    unavailable: '未连接',
  }[value.state];
}
export function PluginConnection(props: {
  pluginId: string;
  title: string;
  connection: PluginConnectionDeclaration;
  bridge: PluginManagementBridge | undefined;
  configurations?: readonly ConnectionConfiguration[];
}) {
  const enabled = props.connection.kind !== 'none';
  const status = usePluginConnection(props.bridge, props.pluginId, enabled);
  const { setValue } = status;
  const attempt = useRef<string | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [failed, setFailed] = useState(false);
  const cancel = async () => {
    if (props.bridge && attempt.current) {
      await props.bridge.call(PLUGIN_CONNECTION_RPC_METHODS.cancel, {
        pluginId: props.pluginId,
        attemptId: attempt.current,
      });
      attempt.current = undefined;
    }
    setWaiting(false);
    setValues({});
    setOpen(false);
  };
  useEffect(
    () => () => {
      if (props.bridge && attempt.current) {
        void props.bridge
          .call(PLUGIN_CONNECTION_RPC_METHODS.cancel, {
            pluginId: props.pluginId,
            attemptId: attempt.current,
          })
          .catch(() => undefined);
      }
    },
    [props.bridge, props.pluginId],
  );
  useEffect(() => {
    if (!waiting || !props.bridge) {
      return;
    }
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const next = connectionStatusOf(
          await props.bridge!.call(PLUGIN_CONNECTION_RPC_METHODS.status, {
            pluginId: props.pluginId,
          }),
        );
        if (!active) {
          return;
        }
        setValue(next);
        if (next.state !== 'disconnected' && next.state !== 'needs-config') {
          setWaiting(false);
          announceConnection(props.bridge!, props.pluginId);
          return;
        }
      } catch {
        if (active) {
          setWaiting(false);
          setFailed(true);
        }
        return;
      }
      if (active) {
        timer = setTimeout(() => void poll(), 1000);
      }
    };
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [waiting, props.bridge, props.pluginId, setValue]);
  if (!enabled) {
    return null;
  }
  const incomplete = (props.connection.fields ?? []).some(
    (field) => field.required && !(values[field.key] ?? '').trim(),
  );
  const connected = status.value?.state === 'connected';
  const configurations = props.configurations ?? [];
  const requiresConfiguration = configurations.length > 0;
  const description = status.value?.reason ?? props.connection.description;
  const disconnect = async () => {
    if (!props.bridge) {
      return;
    }
    setBusy(true);
    setFailed(false);
    try {
      const value = await props.bridge.call(PLUGIN_CONNECTION_RPC_METHODS.disconnect, {
        pluginId: props.pluginId,
      });
      status.setValue(connectionStatusOf(value));
      setWaiting(false);
      announceConnection(props.bridge, props.pluginId);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  const connect = async () => {
    if (!props.bridge || incomplete || busy || waiting) {
      return;
    }
    setBusy(true);
    setFailed(false);
    try {
      const result = (await props.bridge.call(PLUGIN_CONNECTION_RPC_METHODS.connect, {
        pluginId: props.pluginId,
        fields: values,
      })) as { status: unknown; authorizationUrl?: string; attemptId?: string };
      const nextStatus = connectionStatusOf(result.status);
      status.setValue(nextStatus);
      setValues({});
      if (result.authorizationUrl) {
        attempt.current = result.attemptId;
        if (!(await openExternalLink(window, result.authorizationUrl))) {
          throw new Error('无法打开授权页面。');
        }
        setWaiting(true);
      } else if (nextStatus.state === 'connected') {
        setOpen(false);
        announceConnection(props.bridge, props.pluginId);
      } else {
        setFailed(true);
      }
    } catch {
      if (attempt.current) {
        await cancel().catch(() => undefined);
      }
      setValues({});
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  const actionLabel = connectionActionLabel(status.value?.state, requiresConfiguration);
  const StatusIcon = connected ? CircleCheck : CircleAlert;
  return (
    <section
      className={styles.connection}
      aria-label="连接状态"
      data-connection-state={status.value?.state ?? 'loading'}
    >
      <StatusBadge>
        <StatusIcon size={14} />
        {status.value ? connectionStateLabel(status.value) : '正在读取连接状态…'}
        {status.value?.account ? ` · ${status.value.account.name}` : ''}
      </StatusBadge>
      {status.value?.account?.detail ? <p>{status.value.account.detail}</p> : null}
      {status.value?.reason ? <p>{status.value.reason}</p> : null}
      {failed ? <p role="alert">连接操作未完成。请检查配置和网络后重试。</p> : null}
      <div className={styles.actions}>
        <ActionButton
          emphasis="primary"
          data-connection-primary
          disabled={!props.bridge || (!status.value && !requiresConfiguration) || busy}
          loading={busy}
          onClick={() => {
            if (requiresConfiguration && configurations.length === 1) {
              configurations[0]!.open();
            } else if (connected && !requiresConfiguration) {
              void disconnect();
            } else {
              setOpen(true);
            }
          }}
        >
          {actionLabel}
        </ActionButton>
        <ActionButton onClick={status.refresh} disabled={busy}>
          刷新状态
        </ActionButton>
        {props.connection.docsUrl ? (
          <ActionButton onClick={() => void openExternalLink(window, props.connection.docsUrl!)}>
            连接说明
          </ActionButton>
        ) : null}
      </div>
      {open ? (
        <AppModal
          open
          title={`连接 ${props.title}`}
          onCancel={() => {
            if (!busy) {
              void cancel().catch(() => setFailed(true));
            }
          }}
          footer={null}
          destroyOnHidden
        >
          <form
            className={styles.form}
            onSubmit={(event) => {
              event.preventDefault();
              void connect();
            }}
          >
            {description ? <p>{description}</p> : null}
            {waiting ? <p role="status">请在系统浏览器中完成授权，此页面会自动更新。</p> : null}
            {(requiresConfiguration ? [] : (props.connection.fields ?? [])).map((field) => (
              <TextField
                key={field.key}
                label={field.label}
                type={field.secret ? 'password' : 'text'}
                autoComplete="off"
                required={field.required}
                value={values[field.key] ?? ''}
                placeholder={field.placeholder ?? `请输入${field.label}`}
                onChange={(event) =>
                  setValues((old) => ({ ...old, [field.key]: event.target.value }))
                }
                disabled={busy || waiting}
              />
            ))}
            {props.connection.docsUrl ? (
              <ActionButton
                emphasis="tool"
                className={styles.credentialsLink ?? ''}
                icon={<ExternalLink size={14} aria-hidden="true" />}
                onClick={() => void openExternalLink(window, props.connection.docsUrl!)}
              >
                如何获取连接凭据
              </ActionButton>
            ) : null}
            {failed ? <p role="alert">未能完成连接，请检查配置后重试。</p> : null}
            <ConnectionConfigurations
              required={requiresConfiguration}
              failed={failed}
              entries={configurations}
              onOpen={(entry) =>
                void cancel()
                  .then(entry.open)
                  .catch(() => setFailed(true))
              }
            />
            <DialogFooter>
              <ActionButton
                disabled={busy}
                onClick={() => void cancel().catch(() => setFailed(true))}
              >
                {waiting ? '取消授权' : '取消'}
              </ActionButton>
              {waiting || requiresConfiguration ? null : (
                <ActionButton
                  emphasis="primary"
                  htmlType="submit"
                  loading={busy}
                  disabled={busy || incomplete}
                >
                  连接
                </ActionButton>
              )}
            </DialogFooter>
          </form>
        </AppModal>
      ) : null}
    </section>
  );
}

function ConnectionConfigurations(props: {
  readonly required: boolean;
  readonly failed: boolean;
  readonly entries: readonly ConnectionConfiguration[];
  readonly onOpen: (entry: ConnectionConfiguration) => void;
}) {
  if (!props.required && !props.failed) {
    return null;
  }
  return (
    <div className={styles.actions}>
      {props.entries.map((entry) => (
        <ActionButton
          key={entry.id}
          data-connection-configuration={entry.id}
          onClick={() => props.onOpen(entry)}
        >
          打开{entry.title}
        </ActionButton>
      ))}
    </div>
  );
}

function connectionActionLabel(
  state: PluginConnectionStatus['state'] | undefined,
  configured: boolean,
) {
  if (configured) {
    return '配置连接';
  }
  if (state === 'connected') {
    return '断开';
  }
  return state === 'needs-config' ? '配置' : '连接';
}
