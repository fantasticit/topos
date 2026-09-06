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
 * 命令式确认框的对应物。`Modal.confirm` 不经过 React 树，登记只能挂在它的生命周期上：
 * `afterClose` 是关闭动画之后那一下，`destroy` 则覆盖调用方主动销毁的情形。
 */
export function confirmOverlay(config: Parameters<typeof Modal.confirm>[0]) {
  const release = registerOpenOverlay();
  const handle = Modal.confirm({
    ...config,
    afterClose: () => {
      release();
      config.afterClose?.();
    },
  });
  return {
    ...handle,
    destroy: () => {
      release();
      handle.destroy();
    },
  };
}
