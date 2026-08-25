import { Button } from 'antd';
import { Minus, Square, X } from 'lucide-react';

import { runWindowControl, type WindowControlGlobals } from './window-controls.js';
import styles from './window-controls.module.css';

/** 无系统标题栏时仍必须保留的三个窗口动作。 */
export function WindowControls() {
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
        aria-label="最大化或还原窗口"
        title="最大化或还原"
        icon={<Square size={12} aria-hidden="true" />}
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
