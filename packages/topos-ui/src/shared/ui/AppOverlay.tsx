import { themePopupContainer } from '../theme/theme-popup-container.js';
import { Drawer, Modal } from 'antd';
import { isValidElement, useId, type ComponentProps } from 'react';

import { DialogFooter } from './DialogFooter.js';
import { appModal } from './app-statics.js';
import { registerOpenOverlay, useOpenOverlay } from './overlay-registry.js';

/**
 * **应用里的浮层一律走这两个包装**，好让「此刻有没有浮层开着」有一本自己的账。
 *
 * 直接用 antd 的 `Modal` / `Drawer` 不是不行，只是那样一来判断浮层开合就只剩下猜它们的
 * DOM——而收起标记是出场动画结束才写的，`Modal` 又没有 `motionDeadline`，动画事件不来
 * 时那个标记永远写不上（见 `overlay-registry.ts`）。
 */
export function AppModal(props: ComponentProps<typeof Modal>) {
  useOpenOverlay(props.open === true);
  const owner = `app-modal-${useId()}`;
  return (
    <Modal
      centered
      okText="确定"
      cancelText="取消"
      {...props}
      width={modalWidth(props.width)}
      footer={modalFooter(props.footer)}
      getContainer={props.getContainer ?? themePopupContainer}
      rootClassName={[props.rootClassName, owner].filter(Boolean).join(' ')}
      afterOpenChange={(open) => {
        if (open) {
          focusModalContent(document.getElementsByClassName(owner)[0]);
        }
        props.afterOpenChange?.(open);
      }}
    />
  );
}

/** 初始焦点进入当前弹窗的输入或操作区，关闭按钮保留给键盘导航。 */
function focusModalContent(root: Element | undefined): void {
  const active = root?.ownerDocument.activeElement;
  // 入场结束是异步边界；用户可能已在表单或其 portal 中操作，不能再抢回初始焦点。
  const inForm =
    active && root?.contains(active) && active.closest('.ant-modal-body, .ant-modal-footer');
  const openPopup = root?.querySelector(
    '[aria-haspopup][aria-expanded="true"], .ant-select-open, .ant-dropdown-open, .ant-picker-open',
  );
  if (inForm || openPopup) {
    return;
  }
  const selectors = [
    '[autofocus], [data-initial-focus]',
    '.ant-modal-body input:not([readonly]):not([disabled]):not([type="hidden"]), .ant-modal-body textarea:not([readonly]):not([disabled])',
    '.ant-modal-footer .ant-btn-primary:not([disabled])',
    '.ant-modal-body button:not([disabled]), .ant-modal-footer button:not([disabled])',
  ];
  for (const selector of selectors) {
    const target = root?.querySelector<HTMLElement>(selector);
    if (target !== null && target !== undefined) {
      target.focus({ preventScroll: true });
      return;
    }
  }
}

export function AppDrawer(props: ComponentProps<typeof Drawer>) {
  useOpenOverlay(props.open === true);
  return <Drawer {...props} getContainer={props.getContainer ?? themePopupContainer} />;
}

/**
 * 命令式确认框的对应物。
 *
 * **销账不能挂在 `afterClose` 上**：那条回调由 rc-dialog 的 `CSSMotion` 驱动，而对话框那个
 * `CSSMotion` 没有 `motionDeadline`——离场动画事件不来时它永远不到，账本再也回不到零，
 * 整个应用的快捷键随之永久失效。那正是这本账要修的病。
 *
 * 三条关闭路径各有各的同步钩子：
 *
 *  - **按钮**：`onOk` / `onCancel`（antd 只在按钮那一路用我们传进去的这两个）。
 *  - **Esc**：antd 把 `onCancel` 硬覆盖了（`ConfirmDialog` 渲染 `Modal` 时写在
 *    `...modalProps` 之后），我们那份要等 `afterClose` 之后才由 `destroy` 回调，等于还在
 *    动画链上。改传 `closable` 拿 `onClose` 倒是同步，但那会让确认框长出一枚关闭图标
 *    ——外观变了，不能用。所以自己听一次 `Escape`：`keyboard` 没被关掉时，那一下必定
 *    关掉最上面这个浮层。
 *  - **遮罩点击**：`ConfirmDialog` 默认 `maskClosable: false`，仓库里没有调用方打开它；
 *    真打开了，那一路仍只有 `afterClose` 兜底（记在 design.md 的「已知口子」里）。
 *
 * `afterClose` 与 `destroy` 留作兜底，销账幂等，重复调用不会把计数拖负。
 *
 * **弹的是上下文里那一份 `modal`，不是 `Modal.confirm`**（理由整段在 `app-statics.tsx`）：
 * 静态方法自起一棵 React 树，拿不到 `ConfigProvider` 的主题算法，暗色档下整个确认框
 * 停在浅色默认值上。根上没挂 `AppStatics` 时它退回静态方法，形状一字不变。
 */
export function confirmOverlay(config: Parameters<typeof Modal.confirm>[0]) {
  const release = registerOpenOverlay();
  const escapeCloses = config.keyboard !== false;
  const onEscape = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      settle();
    }
  };
  const settle = () => {
    if (escapeCloses) {
      document.removeEventListener('keydown', onEscape);
    }
    release();
  };
  if (escapeCloses) {
    document.addEventListener('keydown', onEscape);
  }
  const handle = appModal().confirm({
    centered: true,
    okText: '确定',
    cancelText: '取消',
    ...config,
    onOk: keepArity(config.onOk, settle),
    onCancel: keepArity(config.onCancel, settle),
    afterClose: () => {
      settle();
      config.afterClose?.();
    },
  });
  return {
    ...handle,
    destroy: (...args: Parameters<typeof handle.destroy>) => {
      settle();
      handle.destroy(...args);
    },
  };
}

/**
 * **参数个数要照抄原处理器**：antd 看 `onOk.length` 分语义——声明了参数就是「手动关闭」，
 * 它会传一个 `close` 进来并且不自动收起浮层。一律写成剩余参数会把 `length` 压成 0，
 * 照文档写 `onOk: (close) => …` 的调用方于是拿到「点一下就关了、`close` 是 undefined」。
 */
function keepArity(
  handler: ((...args: never[]) => unknown) | undefined,
  settle: () => void,
): (...args: never[]) => unknown {
  const wrapped = (...args: never[]) => settleAfter(handler?.(...args), settle);
  if (handler === undefined || handler.length === 0) {
    return wrapped;
  }
  // 用一个真的声明了形参的函数转发，好让 antd 读到的 `length` 与原处理器一致。
  return (first: never) => wrapped(first);
}

/**
 * 处理器返回 thenable 时，antd 要等它 resolve 才关闭浮层——被拒的那一下浮层留在原地，
 * 因此那时**不能**销账，账要留到用户下一次点击（销账幂等，重复调用不会把计数拖负）。
 *
 * 判据跟 antd 一致取鸭子类型（`ActionButton` 里的 `isThenable`）：只认原生 `Promise` 的话，
 * 跨 realm 的 promise、第三方 promise 库都会被当成同步返回而提前销账——浮层还开着，
 * 快捷键却放行了。
 */
function settleAfter(result: unknown, settle: () => void): unknown {
  if (isThenable(result)) {
    return result.then((value) => {
      settle();
      return value;
    });
  }
  settle();
  return result;
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as PromiseLike<unknown>).then === 'function'
  );
}

/** 统一弹窗尺寸档；响应式或百分比宽度交还调用方。 */
function modalWidth(width: ComponentProps<typeof Modal>['width']) {
  if (typeof width !== 'number') {
    return width ?? 640;
  }
  if (width <= 480) {
    return 480;
  }
  return width <= 640 ? 640 : 800;
}

/** 默认与自定义底栏共享操作规格；已有公共底栏不再包第二层。 */
function modalFooter(
  footer: ComponentProps<typeof Modal>['footer'],
): ComponentProps<typeof Modal>['footer'] {
  if (footer === null || (isValidElement(footer) && footer.type === DialogFooter)) {
    return footer;
  }
  if (typeof footer === 'function') {
    return (origin, controls) => <DialogFooter>{footer(origin, controls)}</DialogFooter>;
  }
  if (footer === undefined) {
    return (origin) => <DialogFooter>{origin}</DialogFooter>;
  }
  return <DialogFooter>{footer}</DialogFooter>;
}
