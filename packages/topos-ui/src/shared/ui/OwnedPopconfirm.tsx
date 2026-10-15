import { Popconfirm, type PopconfirmProps } from 'antd';
import { useEffect, useRef, useState, type ReactElement, type RefObject } from 'react';

/** 焦点还给触发浮层的按钮：锚点本身是按钮就是它，否则取锚点里的第一个按钮。 */
function focusTrigger(anchor: HTMLElement | null): void {
  const trigger = anchor?.matches('button') === true ? anchor : anchor?.querySelector('button');
  trigger?.focus();
}

/**
 * 浮层打开期间**认领 Esc**：Esc 只收起这一层，不再往外传。
 *
 * 插件界面跑在 iframe 里，ui-api 客户端把界面里**没人认领**的 Esc 转成 `surface.dismiss`，
 * 由 App 收起承载界面的那一层（设置弹窗、面板、浮层）。antd 的确认气泡与弹出层按 Esc 收起
 * 自己时并不认领这一键，于是一次 Esc 会把气泡连同外层一起关掉。
 *
 * 打开期间在 `window` 的**捕获阶段**挂一条监听：`preventDefault` + `stopPropagation`
 * 认领（即 ui-api 的判据），交给 `onEscape` 收起，焦点还给 `anchor`（按钮本身或其中第一个按钮）。必须是
 * 捕获阶段：antd 自己的 Esc 监听在冒泡阶段先跑、同步收起浮层并摘掉本监听，排在它后面就
 * 永远轮不到认领。输入法组字中的 Esc 不认领。
 */
export function useOwnedEscape(
  open: boolean,
  onEscape: () => void,
  anchor?: RefObject<HTMLElement | null>,
): void {
  const latest = useRef(onEscape);
  latest.current = onEscape;
  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      latest.current();
      focusTrigger(anchor?.current ?? null);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [anchor, open]);
}

/**
 * 认领 Esc 的确认气泡（见 `useOwnedEscape`）：气泡开着时 Esc 只收起气泡，再按一次才轮到外层。
 *
 * 可受控也可不受控：给了 `open` 即受控，Esc 经 `onOpenChange(false)` 请求收起（调用方此刻不肯收，
 * 例如操作进行中，这一键也照样被认领，不会越过气泡去关外层）。
 */
export function OwnedPopconfirm(
  props: Omit<PopconfirmProps, 'children'> & {
    readonly children: ReactElement;
  },
) {
  const { children, open: controlledOpen, onOpenChange, ...rest } = props;
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const open = controlledOpen ?? uncontrolledOpen;
  const anchor = useRef<HTMLSpanElement>(null);
  const change = (next: boolean) => {
    if (controlledOpen === undefined) {
      setUncontrolledOpen(next);
    }
    onOpenChange?.(next);
  };
  useOwnedEscape(open, () => change(false), anchor);
  return (
    <Popconfirm {...rest} open={open} onOpenChange={change}>
      <span ref={anchor} style={{ display: 'inline-flex' }}>
        {children}
      </span>
    </Popconfirm>
  );
}
