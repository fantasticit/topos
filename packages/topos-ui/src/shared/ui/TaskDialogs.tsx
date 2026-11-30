import { useRef, useState, type ReactNode } from 'react';
import { DialogScroll } from './DialogScroll.js';
import { DialogFooter } from './DialogFooter.js';
import { AppModal } from './AppOverlay.js';
import { ActionButton, SearchField } from './v6-controls.js';
import styles from './task-dialogs.module.css';

interface DialogProps {
  readonly open: boolean;
  readonly title: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
  readonly sectionNavigation?: boolean;
}
export function SelectionDialog(
  props: DialogProps & {
    readonly query: string;
    readonly onQuery: (query: string) => void;
    readonly footer?: ReactNode;
  },
) {
  return (
    <AppModal
      open={props.open}
      title={props.title}
      onCancel={props.onClose}
      footer={null}
      destroyOnHidden={false}
    >
      <div className={styles.frame}>
        <SearchField
          label="搜索选项"
          value={props.query}
          onChange={(event) => props.onQuery(event.target.value)}
        />
        <DialogScroll sectionNavigation={props.sectionNavigation}>{props.children}</DialogScroll>
        <DialogFooter>
          {props.footer ?? <ActionButton onClick={props.onClose}>取消</ActionButton>}
        </DialogFooter>
      </div>
    </AppModal>
  );
}
/** 不拥有表单值，提交失败和取消都不重建输入子树。 */
export function EditorDialog(
  props: DialogProps & {
    readonly onSubmit: () => Promise<void>;
    readonly submitLabel?: string;
    readonly disabled?: boolean;
    readonly disabledReason?: string;
    readonly danger?: boolean;
    readonly width?: number;
    readonly rootClassName?: string;
  },
) {
  const frame = useRef<HTMLDivElement>(null);
  const [submitting, setSubmitting] = useState(false);
  const [failed, setFailed] = useState(false);
  const submit = async () => {
    setSubmitting(true);
    setFailed(false);
    try {
      await props.onSubmit();
      props.onClose();
    } catch {
      setFailed(true);
    } finally {
      setSubmitting(false);
    }
  };
  return (
    <AppModal
      open={props.open}
      title={props.title}
      {...(props.rootClassName === undefined ? {} : { rootClassName: props.rootClassName })}
      onCancel={() => {
        if (!submitting) {
          props.onClose();
        }
      }}
      {...(props.width === undefined ? {} : { width: props.width })}
      afterOpenChange={(open) => {
        if (open) {
          // 入场期间用户已经开始输入时保留焦点，避免动画结束后截走后续按键。
          if (frame.current?.contains(frame.current.ownerDocument.activeElement)) {
            return;
          }
          // 浮层入场后再定位，避免默认焦点落在关闭按钮；不改变键盘焦点样式。
          frame.current
            ?.querySelector<HTMLElement>(
              'input:not([disabled]):not([readonly]):not([type="hidden"]):not([aria-hidden="true"]), textarea:not([disabled]), [data-dialog-submit="true"]:not([disabled])',
            )
            ?.focus({ preventScroll: true });
        }
      }}
      keyboard={!submitting}
      mask={{ closable: false }}
      footer={null}
      destroyOnHidden={false}
      closable={!submitting}
    >
      <div className={styles.frame} ref={frame} data-editor-frame>
        <DialogScroll sectionNavigation={props.sectionNavigation}>{props.children}</DialogScroll>
        {failed ? <div role="alert">提交失败，输入已保留。请检查后重试。</div> : null}
        <DialogFooter>
          <ActionButton disabled={submitting} onClick={props.onClose}>
            取消
          </ActionButton>
          <ActionButton
            data-dialog-submit="true"
            emphasis="primary"
            loading={submitting}
            danger={props.danger === true}
            disabled={props.disabled === true}
            disabledReason={props.disabledReason}
            onClick={() => void submit()}
          >
            {props.submitLabel ?? '保存'}
          </ActionButton>
        </DialogFooter>
      </div>
    </AppModal>
  );
}
export function DangerConfirmation(
  props: DialogProps & { readonly onConfirm: () => Promise<void>; readonly confirmLabel: string },
) {
  return (
    <EditorDialog {...props} danger onSubmit={props.onConfirm} submitLabel={props.confirmLabel}>
      <div className={styles.danger}>{props.children}</div>
    </EditorDialog>
  );
}

export { DialogFooter } from './DialogFooter.js';
