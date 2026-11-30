import type { ReactNode } from 'react';
import { ActionButton, DialogFooter } from '@topos/ui/v6.js';
import { AppModal } from '@topos/ui/shared/ui/AppOverlay.js';
import styles from './system-settings.module.css';
export function SystemDialog(props: {
  title: string;
  onClose(): void;
  children: ReactNode;
  actions?: ReactNode;
  busy?: boolean;
}) {
  return (
    <AppModal
      open
      title={props.title}
      onCancel={() => {
        if (!props.busy) {
          props.onClose();
        }
      }}
      keyboard={!props.busy}
      closable={!props.busy}
      mask={{ closable: false }}
      footer={
        <DialogFooter>
          <ActionButton disabled={props.busy === true} onClick={props.onClose}>
            关闭
          </ActionButton>
          {props.actions}
        </DialogFooter>
      }
    >
      <div className={styles.dialog}>{props.children}</div>
    </AppModal>
  );
}
export function ResourceState(props: { loading: boolean; error: string; retry(): void }) {
  return (
    <>
      {props.loading ? (
        <p role="status" className={styles.hint}>
          正在读取本机信息…
        </p>
      ) : null}
      {props.error ? (
        <div role="alert" className={styles.error}>
          {props.error}
          <ActionButton onClick={props.retry}>重试</ActionButton>
        </div>
      ) : null}
    </>
  );
}
export function Notice(props: { children: ReactNode }) {
  return <p className={styles.notice}>{props.children}</p>;
}
