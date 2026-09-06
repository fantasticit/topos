import { Drawer, Modal } from 'antd';
import type { ComponentProps } from 'react';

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
  return <Modal {...props} />;
}

export function AppDrawer(props: ComponentProps<typeof Drawer>) {
  useOpenOverlay(props.open === true);
  return <Drawer {...props} />;
}

/**
 * 命令式确认框的对应物。
 *
 * **销账挂在用户点下按钮那一刻，不挂 `afterClose`。** 那条回调由 rc-dialog 的 `CSSMotion`
 * 驱动，而对话框那个 `CSSMotion` 没有 `motionDeadline`——离场动画事件不来时它永远不到，
 * 账本再也回不到零，整个应用的快捷键随之永久失效。那正是这本账要修的病，销账自己再踩
 * 一遍就白修了。`afterClose` 与 `destroy` 降为兜底（重复销账是幂等的）。
 */
export function confirmOverlay(config: Parameters<typeof Modal.confirm>[0]) {
  const release = registerOpenOverlay();
  const handle = Modal.confirm({
    ...config,
    onOk: (...args) => settleAfter(config.onOk?.(...args), release),
    onCancel: (...args) => settleAfter(config.onCancel?.(...args), release),
    afterClose: () => {
      release();
      config.afterClose?.();
    },
  });
  return {
    ...handle,
    destroy: (...args: Parameters<typeof handle.destroy>) => {
      release();
      handle.destroy(...args);
    },
  };
}

/**
 * 处理器返回 promise 时，antd 要等它 resolve 才关闭浮层——被拒的那一下浮层留在原地，
 * 因此那时**不能**销账，账要留到用户下一次点击（销账幂等，重复调用不会把计数拖负）。
 */
function settleAfter(result: unknown, release: () => void): unknown {
  if (result instanceof Promise) {
    return result.then((value) => {
      release();
      return value;
    });
  }
  release();
  return result;
}
