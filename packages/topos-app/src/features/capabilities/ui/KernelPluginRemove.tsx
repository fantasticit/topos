import { Button } from 'antd';
import { useEffect, useRef, useState, type Ref } from 'react';

import { type KernelPluginRemoval } from '@/features/capabilities/model/kernel-plugin-types.js';
import {
  type KernelPluginRejection,
  type KernelPluginRow,
} from '@/features/capabilities/model/kernel-plugin.js';
import { BRAND_NAME } from '../../../shared/lib/brand.js';
import { usePointerModality } from '../../../shared/lib/use-pointer-modality.js';
import { RemoveControl } from '../../../shared/ui/RemoveControl.js';
import styles from './kernel-plugin-pane.module.css';

export function KernelRemoveButton(props: {
  id: string;
  enabled: boolean;
  buttonRef?: Ref<HTMLAnchorElement | HTMLButtonElement> | undefined;
  onAsk: () => void;
}) {
  usePointerModality();
  if (!props.enabled) {
    return null;
  }
  return (
    <Button
      size="small"
      danger
      ref={props.buttonRef}
      className={styles.removeAction ?? ''}
      data-kernel-remove={props.id}
      onClick={props.onAsk}
    >
      删除
    </Button>
  );
}

export function KernelRemoveConfirm(props: {
  plugin: KernelPluginRow;
  onRemove?: ((id: string) => Promise<KernelPluginRemoval | undefined>) | undefined;
  onCancel: () => void;
}) {
  const remove = props.onRemove;
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    cancelRef.current?.focus();
  }, []);
  return (
    <div
      className={styles.warn}
      role="alertdialog"
      aria-label={`删除插件 ${props.plugin.id}`}
      data-kernel-remove-card={props.plugin.id}
      aria-busy={busy}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Escape' && !busy) {
          event.preventDefault();
          props.onCancel();
        }
      }}
    >
      <span className={styles.warnLine}>
        删除后将撤销该插件的授权并移除整个插件目录；它提供的工具、Agent、Agent
        小队、命令与提示词也会一并移除。 历史会话中由该插件解释的扩展事件可能不再进入重放结果。
      </span>
      {props.plugin.loaded ? (
        <span className={styles.warnLine} data-kernel-remove-restart="">
          该插件已经载入的代码无法从当前进程中卸载。删除完成后请重新启动 {BRAND_NAME}
          ，以彻底清除其影响。
        </span>
      ) : null}
      {failed ? (
        <span
          className={styles.removeError}
          role="alert"
          data-kernel-remove-error={props.plugin.id}
        >
          插件删除未完成。后台服务返回失败结果，请查看当前错误提示，处理后重试。
        </span>
      ) : null}
      <div className={styles.warnActions}>
        <Button
          size="small"
          disabled={busy}
          ref={cancelRef}
          data-kernel-remove-cancel={props.plugin.id}
          onClick={props.onCancel}
        >
          取消
        </Button>
        <Button
          size="small"
          danger
          loading={busy}
          data-kernel-remove-confirm={props.plugin.id}
          onClick={() => {
            if (remove === undefined) {
              return;
            }
            setFailed(false);
            setBusy(true);
            void remove(props.plugin.id).then(
              (outcome) => {
                if (outcome !== undefined) {
                  props.onCancel();
                } else {
                  setBusy(false);
                  setFailed(true);
                }
              },
              () => {
                setBusy(false);
                setFailed(true);
              },
            );
          }}
        >
          确认删除
        </Button>
      </div>
    </div>
  );
}

export function BrokenKernelPluginCard(props: {
  rejection: KernelPluginRejection;
  onRemove?: ((id: string) => Promise<KernelPluginRemoval | undefined>) | undefined;
}) {
  const one = props.rejection;
  return (
    <div className={styles.brokenCard} data-kernel-broken={one.id}>
      {props.onRemove === undefined ? null : (
        <RemoveControl
          id={one.id}
          label={`插件 ${one.id}`}
          scope="kernel"
          message="该插件的清单无法解析，不能安全载入。删除后将移除整个插件目录；此操作不会影响其他插件。"
          onConfirm={async () => (await props.onRemove?.(one.id)) !== undefined}
        />
      )}
      <span className={styles.name}>{one.id}</span>
      <span className={styles.path}>{one.root}</span>
      <span className={styles.reason}>{one.error}</span>
    </div>
  );
}

export function KernelRemovalOutcomes(props: {
  outcomes: Readonly<Record<string, KernelPluginRemoval>>;
  present: ReadonlySet<string>;
}) {
  const entries = Object.entries(props.outcomes).filter(([id]) => !props.present.has(id));
  if (entries.length === 0) {
    return null;
  }
  return (
    <div className={styles.removedList}>
      {entries.map(([id, outcome]) => (
        <div
          key={id}
          className={styles.warn}
          data-kernel-removed={id}
          data-kernel-removed-restart-required={String(outcome.restartRequired)}
        >
          <span className={styles.warnLine}>已删除插件 {id} 及其受管目录。</span>
          {outcome.restartRequired ? (
            <span className={styles.warnLine} data-kernel-removed-restart="">
              它曾载入当前进程。请重新启动 {BRAND_NAME}，以彻底清除已经载入的代码与提示词。
            </span>
          ) : null}
        </div>
      ))}
    </div>
  );
}
