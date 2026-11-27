import { WaitButton } from '@topos/ui/shared/ui/WaitButton.js';
import { Popover } from 'antd';
import { Button } from '@topos/ui/controls.js';
import { Trash2 as Trash } from '@topos/ui/icons.js';
import { useEffect, useRef, useState } from 'react';

import { usePointerModality } from '../lib/use-pointer-modality.js';
import styles from './remove-control.module.css';

type RemoveScope = 'asset' | 'kernel' | 'summon';

export function RemoveControl(props: {
  id: string;
  label: string;
  message: string;
  scope: RemoveScope;
  onConfirm: () => Promise<boolean | void>;
}) {
  usePointerModality();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const restoreFocusRef = useRef(false);
  const attributes = removalAttributes(props.scope, props.id);
  useEffect(() => {
    if (confirming) {
      cancelRef.current?.focus();
      return;
    }
    if (restoreFocusRef.current) {
      restoreFocusRef.current = false;
      triggerRef.current?.focus();
    }
  }, [confirming]);
  const closeConfirmation = (restoreFocus = true): void => {
    restoreFocusRef.current = restoreFocus;
    setFailed(false);
    setConfirming(false);
  };
  const confirmation = (
    <div
      className={styles.confirm}
      role="alertdialog"
      aria-label={`删除${props.label}`}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Escape' && !busy) {
          event.preventDefault();
          closeConfirmation();
        }
      }}
    >
      <span className={styles.message}>{props.message}</span>
      {failed ? (
        <span className={styles.error} role="alert" {...attributes.error}>
          删除未完成。后台服务返回失败结果，请查看当前错误提示，处理后重试。
        </span>
      ) : null}
      <span className={styles.actions}>
        <Button
          size="small"
          disabled={busy}
          autoFocus
          ref={cancelRef}
          {...attributes.cancel}
          onClick={() => {
            closeConfirmation();
          }}
        >
          取消
        </Button>
        <WaitButton
          size="small"
          danger
          waiting={busy}
          {...attributes.confirm}
          onClick={() => {
            setFailed(false);
            setBusy(true);
            void props.onConfirm().then(
              (removed) => {
                setBusy(false);
                if (removed !== false) {
                  closeConfirmation();
                } else {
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
        </WaitButton>
      </span>
    </div>
  );
  return (
    <div
      className={styles.root}
      onClick={(event) => {
        event.stopPropagation();
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
      }}
    >
      <Popover
        placement="bottomRight"
        autoAdjustOverflow
        content={confirmation}
        destroyOnHidden
        open={confirming}
        trigger="click"
        onOpenChange={(open) => {
          if (busy) {
            return;
          }
          if (open) {
            setFailed(false);
            setConfirming(true);
          } else {
            closeConfirmation(false);
          }
        }}
      >
        <Button
          type="text"
          size="small"
          danger
          ref={triggerRef}
          className={styles.trigger ?? ''}
          aria-label={`删除${props.label}`}
          aria-expanded={confirming}
          aria-haspopup="dialog"
          icon={<Trash size={15} />}
          {...attributes.trigger}
          onClick={() => {
            setFailed(false);
            setConfirming(true);
          }}
        />
      </Popover>
    </div>
  );
}

function removalAttributes(
  scope: RemoveScope,
  id: string,
): {
  trigger: Record<string, string>;
  confirm: Record<string, string>;
  cancel: Record<string, string>;
  error: Record<string, string>;
} {
  let prefix = 'data-kernel-remove';
  if (scope === 'asset') {
    prefix = 'data-asset-remove';
  } else if (scope === 'summon') {
    prefix = 'data-summon-remove';
  }
  return {
    trigger: { [prefix]: id },
    confirm: { [`${prefix}-confirm`]: id },
    cancel: { [`${prefix}-cancel`]: id },
    error: { [`${prefix}-error`]: id },
  };
}
