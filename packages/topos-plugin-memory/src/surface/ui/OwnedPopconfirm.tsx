import { Popconfirm, type PopconfirmProps } from 'antd';
import { useEffect, useRef, useState, type ReactElement } from 'react';

/**
 * 认领 Esc 的确认气泡。
 *
 * antd 的 Popconfirm 按 Esc 收起自己时**不认领这一键**，于是 ui-api 客户端照样把它转成
 * `surface.dismiss`，连承载这张界面的设置弹窗一起关掉。打开期间在 `window` 的**捕获阶段**
 * 挂一条监听：Esc 只收起自己，`preventDefault` + `stopPropagation` 认领（ui-api 的判据），
 * 焦点还给触发它的那枚按钮。必须是捕获阶段：antd 自己的 Esc 监听在冒泡阶段先跑、同步
 * 收起气泡并摘掉本监听，排在它后面就永远轮不到认领。
 */
export function OwnedPopconfirm(
  props: Omit<PopconfirmProps, 'open' | 'onOpenChange' | 'children'> & {
    readonly children: ReactElement;
  },
) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLSpanElement>(null);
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
      setOpen(false);
      anchor.current?.querySelector<HTMLElement>('button')?.focus();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open]);
  return (
    <Popconfirm {...props} open={open} onOpenChange={setOpen}>
      <span ref={anchor} style={{ display: 'inline-flex' }}>
        {props.children}
      </span>
    </Popconfirm>
  );
}
