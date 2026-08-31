import { useMemo, useSyncExternalStore, type KeyboardEvent } from 'react';
import type { GenUiDocument, GenUiValue } from '../types.js';
import { createGenUiStore } from './ui-state.js';
import { GenUiNodes } from './GenUiNodes.js';

export interface GenUiViewProps {
  document: GenUiDocument;
  onAction?: (action: string, values: Readonly<Record<string, GenUiValue>>) => Promise<void>;
  disabled?: boolean;
  stateKey?: string;
}

export function GenUiView({ document, onAction, disabled, stateKey }: GenUiViewProps) {
  const store = useMemo(() => createGenUiStore(document, stateKey), [document, stateKey]);
  const state = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  const { status } = state;
  const update = (id: string, value: GenUiValue) =>
    store.patch({ values: { ...store.snapshot().values, [id]: value } });
  const submit = async (action: string) => {
    if (!onAction || disabled || store.snapshot().status === 'pending') {
      return;
    }
    store.patch({ status: 'pending' });
    try {
      await onAction(action, { ...store.snapshot().values });
      store.patch({ status: 'success' });
    } catch {
      store.patch({ status: 'error' });
    }
  };
  const runtime = {
    state,
    disabled: Boolean(disabled),
    canSubmit: Boolean(onAction),
    update,
    submit,
    updateLocal: (id: string, value: GenUiValue) =>
      store.patch({ local: { ...store.snapshot().local, [id]: value } }),
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) {
      return;
    }
    const target = event.target;
    const input = target instanceof HTMLInputElement && target.type === 'text';
    const textarea = target instanceof HTMLTextAreaElement && (event.ctrlKey || event.metaKey);
    if (!input && !textarea) {
      return;
    }
    const first = visibleSubmitButton(target as HTMLElement, event.currentTarget);
    if (first) {
      event.preventDefault();
      first.click();
    }
  };
  return (
    <section className="topos-genui" onKeyDown={onKeyDown} aria-busy={status === 'pending'}>
      {document.title && <h3>{document.title}</h3>}
      <GenUiNodes nodes={document.items} runtime={runtime} />
      {status === 'pending' && <p role="status">正在提交选择…</p>}
      {status === 'success' && <p role="status">选择已提交，后续结果将在会话中显示。</p>}
      {status === 'error' && (
        <p role="alert">选择未提交，当前连接或会话状态不可用。请确认会话可用后重试。</p>
      )}
    </section>
  );
}

/** 键盘提交只复用用户当前能操作的按钮，不根据文档中的隐藏节点猜测动作。 */
function visibleSubmitButton(input: HTMLElement, root: HTMLElement): HTMLButtonElement | undefined {
  if (!isOperable(input, root)) {
    return undefined;
  }
  const boundary = input.closest('.genui-card, [role="tabpanel"], details') ?? root;
  let container = input.parentElement;
  while (container && root.contains(container)) {
    const button = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button[data-genui-action]'),
    ).find((candidate) => isOperable(candidate, root));
    if (button) {
      return button;
    }
    if (container === boundary) {
      break;
    }
    container = container.parentElement;
  }
  return undefined;
}

function isOperable(element: HTMLElement, root: HTMLElement): boolean {
  if (element.matches(':disabled') || element.closest('[hidden], [inert], details:not([open])')) {
    return false;
  }
  let ancestor: HTMLElement | null = element;
  while (ancestor && root.contains(ancestor)) {
    const style = getComputedStyle(ancestor);
    if (style.display === 'none' || style.visibility === 'hidden') {
      return false;
    }
    ancestor = ancestor.parentElement;
  }
  return true;
}
