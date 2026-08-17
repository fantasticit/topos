import { useState } from 'react';
import { Button } from 'antd';
import { ChevronDown, ChevronUp, Shield } from 'lucide-react';

import type { AppState } from './app-state.js';
import { cx } from './cx.js';
import { SANDBOX_CHOICES } from './slash.js';
import { useDismiss } from './use-dismiss.js';
import styles from './composer-menu.module.css';

export function ComposerPermission(props: {
  sandboxMode: AppState['sandboxMode'];
  onChange: (mode: AppState['sandboxMode']) => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useDismiss(open, () => {
    setOpen(false);
  });
  const Chevron = open ? ChevronUp : ChevronDown;
  return (
    <div className={styles.wrap} ref={root}>
      <Button
        type="text"
        className={styles.pill ?? ''}
        data-permission-pick="true"
        data-sandbox-mode={props.sandboxMode}
        aria-expanded={open}
        onClick={() => {
          setOpen((value) => !value);
        }}
      >
        <Shield size={14} />
        <span className={styles.label}>{sandboxLabel(props.sandboxMode)}</span>
        <Chevron size={14} />
      </Button>
      {open ? (
        <div className={styles.panel} data-permission-menu="true">
          <p className={styles.note}>当前操作在安全沙箱约束内进行，超出范围会请求你的允许。</p>
          <div className={styles.actions}>
            {SANDBOX_CHOICES.map((mode) => (
              <Button
                key={mode}
                type="text"
                block
                className={cx(styles.row, mode === props.sandboxMode && styles.rowActive)}
                data-sandbox-option={mode}
                onClick={() => {
                  props.onChange(mode);
                  setOpen(false);
                }}
              >
                {sandboxLabel(mode)}
              </Button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function sandboxLabel(mode: AppState['sandboxMode']): string {
  return mode === 'read-only' ? '只读' : '默认权限';
}
