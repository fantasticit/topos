import { useEffect, useId, useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import { Button, Input, theme } from 'antd';
import styles from './memory-view.module.css';

export function MemoryFailure({ busy, reload }: { busy: boolean; reload: () => void }) {
  return (
    <div role="alert" className={styles.error}>
      更改未完成，请重新读取后重试。
      <Button data-memory-action="reload" disabled={busy} onClick={reload}>
        重新读取
      </Button>
    </div>
  );
}
interface EditorProps {
  adding: boolean;
  text: string;
  busy: boolean;
  writing: boolean;
  blocked: boolean;
  latest: string | undefined;
  failed: boolean;
  reload: () => void;
  save: () => void;
  cancel: () => void;
  change: (text: string) => void;
  compose: (value: boolean) => void;
  escape: () => void;
}
export function MemoryEditor(props: EditorProps) {
  const id = useId();
  return (
    <div
      className={styles.editor}
      data-memory-editor
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
          event.stopPropagation();
          props.escape();
        }
      }}
    >
      <h3>{props.adding ? '添加记忆' : '编辑记忆'}</h3>
      <label htmlFor={id}>{props.adding ? '新增记忆' : '记忆内容'}</label>
      {props.latest ? (
        <div className={styles.latest} data-memory-latest>
          {props.latest}
        </div>
      ) : null}
      <Input.TextArea
        id={id}
        data-memory-input
        autoFocus
        disabled={props.busy}
        value={props.text}
        onChange={(event) => props.change(event.target.value)}
        onCompositionStart={() => props.compose(true)}
        onCompositionEnd={() => props.compose(false)}
        autoSize={{ minRows: 4 }}
      />
      {props.failed ? <MemoryFailure busy={props.busy} reload={props.reload} /> : null}
      <div className={styles.footer}>
        <Button data-memory-action="cancel" disabled={props.busy} onClick={props.cancel}>
          取消
        </Button>
        <Button
          type="primary"
          data-memory-action="save"
          disabled={props.busy || props.blocked || !props.text.trim()}
          onClick={props.save}
        >
          {props.writing ? '正在保存…' : '保存'}
        </Button>
      </div>
    </div>
  );
}
export function MemoryDeleteDialog(props: {
  busy: boolean;
  writing: boolean;
  blocked: boolean;
  failed: boolean;
  cancel: () => void;
  remove: () => void;
  reload: () => void;
}) {
  const { token } = theme.useToken();
  const dialog = useRef<HTMLDialogElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const title = useId();
  const description = useId();
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    cancelButton.current?.focus();
    return () => node.close();
  }, []);
  useLayoutEffect(() => {
    const node = dialog.current;
    if (props.busy) {
      node?.focus();
    } else if (node?.ownerDocument.activeElement === node) {
      cancelButton.current?.focus();
    }
  }, [props.busy]);
  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-modal="true"
      aria-labelledby={title}
      aria-describedby={description}
      tabIndex={-1}
      onKeyDown={cycleDeleteFocus}
      onCancel={(event) => {
        event.preventDefault();
        props.cancel();
      }}
    >
      {/* 原生背景伪元素不依赖根变量继承，直接消费宿主 Provider 解析后的遮罩 token。 */}
      <style>{`.${styles.dialog}::backdrop { background: ${token.colorBgMask}; }`}</style>
      <h3 id={title}>删除这条记忆？</h3>
      <p id={description}>删除后，此角色将不再使用这条记录。此操作无法撤销。</p>
      {props.failed ? <MemoryFailure busy={props.busy} reload={props.reload} /> : null}
      <div className={styles.footer}>
        <Button
          ref={cancelButton}
          autoFocus
          data-memory-action="cancel-delete"
          disabled={props.busy}
          onClick={props.cancel}
        >
          取消
        </Button>
        <Button
          danger
          data-memory-action="confirm-delete"
          disabled={props.busy || props.blocked}
          onClick={props.remove}
        >
          {props.writing ? '正在删除…' : '删除'}
        </Button>
      </div>
    </dialog>
  );
}

function cycleDeleteFocus(event: KeyboardEvent<HTMLDialogElement>) {
  if (event.key !== 'Tab' || event.ctrlKey || event.metaKey) {
    return;
  }
  // 原生模态阻止访问背景，但不能阻止 Tab 离开 WebView；Alt+Tab 也走同一循环。
  event.preventDefault();
  event.stopPropagation();
  const node = event.currentTarget;
  const buttons = Array.from(
    node.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'),
  ).filter((button) => button.tabIndex >= 0);
  if (buttons.length === 0) {
    node.focus();
    return;
  }
  const index = buttons.findIndex((button) => button === node.ownerDocument.activeElement);
  const start = index < 0 && event.shiftKey ? 0 : index;
  const next = start + (event.shiftKey ? -1 : 1);
  buttons[(next + buttons.length) % buttons.length]?.focus();
}
