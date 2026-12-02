import { useState } from 'react';
import { ActionButton } from '@topos/ui/v6.js';
import type {
  PluginInstallReceipt,
  PluginManagementBridge,
} from '@/features/capabilities/model/plugin-management.js';
import { PluginInstallDialog, installationPhaseLabel } from './PluginInstallDialog.js';
import styles from './plugin-management.module.css';
export function InstallationReceipts(props: {
  readonly bridge: PluginManagementBridge | undefined;
  readonly entries: readonly PluginInstallReceipt[];
  readonly failed: boolean;
  readonly retry: () => void;
}) {
  const [restore, setRestore] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const cancel = async (operationId: string) => {
    setBusy(true);
    setError(false);
    try {
      await props.bridge?.call('plugin.install.cancel', { operationId });
      props.retry();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {props.failed ? (
        <div role="alert">
          <p>安装记录读取失败。</p>
          <ActionButton onClick={props.retry}>读取安装记录</ActionButton>
        </div>
      ) : null}
      {error ? <p role="alert">尚未确认撤销结果，请重新读取安装记录。</p> : null}
      {props.entries.length ? (
        <section className={styles.receipts}>
          <h2>本机安装记录</h2>
          {props.entries.map((entry) => (
            <div
              key={entry.operationId}
              data-install-operation={entry.operationId}
              data-install-phase={entry.phase}
            >
              <strong>
                {entry.title} · {entry.version}
              </strong>
              <p>{installationPhaseLabel(entry.phase)}</p>
              {entry.phase === 'queued' ? (
                <ActionButton
                  disabled={busy || !props.bridge}
                  onClick={() => void cancel(entry.operationId)}
                >
                  撤销操作
                </ActionButton>
              ) : null}
              {['committed', 'removed'].includes(entry.phase) ? (
                <ActionButton
                  disabled={!props.bridge}
                  onClick={() => setRestore(entry.operationId)}
                >
                  检查备份恢复
                </ActionButton>
              ) : null}
            </div>
          ))}
        </section>
      ) : null}
      {restore && props.bridge ? (
        <PluginInstallDialog
          bridge={props.bridge}
          action="restore"
          target={restore}
          onClose={() => setRestore(undefined)}
          onChanged={props.retry}
        />
      ) : null}
    </>
  );
}
