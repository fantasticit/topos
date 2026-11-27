import { Button } from '@topos/ui/controls.js';
import { Copy as CopySimple, Minus, Square, X } from '@topos/ui/icons.js';
import { createPortal } from 'react-dom';

import {
  isTauriRuntime,
  resolveWindowChrome,
  type TauriGlobals,
} from '../../platform/desktop/window-chrome.js';
import { useWindowMaximized } from '../../platform/desktop/use-window-maximized.js';
import {
  runWindowControl,
  type WindowControlGlobals,
} from '../../platform/desktop/window-controls.js';
import styles from './window-controls.module.css';

/** Windows 无系统标题栏时唯一的全局窗控层。 */
export function NativeWindowControls() {
  const chrome = resolveWindowChrome({
    userAgent: window.navigator.userAgent,
    inTauri: isTauriRuntime(window as unknown as TauriGlobals),
  });
  if (!chrome.customWindowControls) {
    return null;
  }
  return createPortal(
    <div className={styles.nativeLayer} data-native-window-controls="true">
      <WindowControls />
    </div>,
    document.body,
  );
}

/** 无系统标题栏时仍必须保留的三个窗口动作。 */
export function WindowControls() {
  /*
   * 中间那颗是**两个动作**：没最大化时把窗口铺满，已最大化时向下还原。图标与名字都跟着
   * 窗口的真实状态走——上一版画的是一颗固定的方块、名字是「最大化或还原」，于是最大化
   * 之后它仍然说「最大化」，读屏那一侧更是两个状态听着一模一样。
   */
  const maximized = useWindowMaximized();
  const run = (action: 'minimize' | 'toggle-maximize' | 'close'): void => {
    void runWindowControl(window as unknown as WindowControlGlobals, action);
  };
  return (
    <div className={styles.controls} data-window-controls="true">
      <Button
        type="text"
        className={styles.control ?? ''}
        data-window-control="minimize"
        aria-label="最小化窗口"
        title="最小化"
        icon={<Minus size={15} aria-hidden="true" />}
        onClick={() => {
          run('minimize');
        }}
      />
      <Button
        type="text"
        className={styles.control ?? ''}
        data-window-control="toggle-maximize"
        data-window-state={maximized ? 'maximized' : 'normal'}
        aria-label={maximized ? '还原窗口' : '最大化窗口'}
        title={maximized ? '还原' : '最大化'}
        icon={
          maximized ? (
            <CopySimple size={13} aria-hidden="true" />
          ) : (
            <Square size={12} aria-hidden="true" />
          )
        }
        onClick={() => {
          run('toggle-maximize');
        }}
      />
      <Button
        type="text"
        className={styles.control ?? ''}
        data-window-control="close"
        aria-label="关闭窗口"
        title="关闭"
        icon={<X size={16} aria-hidden="true" />}
        onClick={() => {
          run('close');
        }}
      />
    </div>
  );
}
