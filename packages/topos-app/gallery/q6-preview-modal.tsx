import { useRef, type ComponentProps } from 'react';
import { AppModal } from '@/shared/ui/AppOverlay.js';
/** 初稿沿用产品浮层与焦点归还；显示后选择内容输入，跳过关闭按钮。 */
export function PreviewModal(props: ComponentProps<typeof AppModal>) {
  const root = useRef<HTMLDivElement>(null);
  return (
    <AppModal
      {...props}
      modalRender={(node) => <div ref={root}>{props.modalRender?.(node) ?? node}</div>}
      afterOpenChange={(open) => {
        if (open) {
          const target = root.current?.querySelector<HTMLElement>(
            '[autofocus], .ant-modal-body input:not([type=hidden]):not([disabled]), .ant-modal-body textarea:not([disabled]), .ant-modal-body [role=combobox], .ant-modal-footer .ant-btn-primary:not([disabled]), .ant-modal-body button:not([disabled]), .ant-modal-footer button:not([disabled])',
          );
          target?.focus({ preventScroll: true });
        }
        props.afterOpenChange?.(open);
      }}
    />
  );
}
