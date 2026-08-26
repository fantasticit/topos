import { Button } from 'antd';
import { Trash2 } from 'lucide-react';
import { useState } from 'react';

import styles from './remove-control.module.css';

type RemoveScope = 'asset' | 'kernel' | 'summon';

export function RemoveControl(props: {
  id: string;
  label: string;
  message: string;
  scope: RemoveScope;
  onConfirm: () => Promise<boolean | void>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const attributes = removalAttributes(props.scope, props.id);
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
      {confirming ? (
        <div className={styles.confirm} role="alertdialog" aria-label={`删除${props.label}`}>
          <span className={styles.message}>{props.message}</span>
          <span className={styles.actions}>
            <Button
              size="small"
              disabled={busy}
              {...attributes.cancel}
              onClick={() => {
                setConfirming(false);
              }}
            >
              取消
            </Button>
            <Button
              size="small"
              danger
              loading={busy}
              {...attributes.confirm}
              onClick={() => {
                setBusy(true);
                void props.onConfirm().then(
                  (removed) => {
                    setBusy(false);
                    if (removed !== false) {
                      setConfirming(false);
                    }
                  },
                  () => {
                    setBusy(false);
                  },
                );
              }}
            >
              确认删除
            </Button>
          </span>
        </div>
      ) : (
        <Button
          type="text"
          size="small"
          danger
          className={styles.trigger ?? ''}
          aria-label={`删除${props.label}`}
          icon={<Trash2 size={15} />}
          {...attributes.trigger}
          onClick={() => {
            setConfirming(true);
          }}
        />
      )}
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
  };
}
