import { Button, Tooltip } from 'antd';
import { ArrowUp, CircleNotch } from '@phosphor-icons/react';

import {
  DEFAULT_COMPOSER_SEND_SHORTCUT,
  type ComposerSendShortcut,
} from '../../composer-shortcut.js';
import styles from './composer-send-button.module.css';

export function ComposerSendButton(props: {
  readonly busy: boolean;
  readonly disabled?: boolean | undefined;
  readonly ariaLabel?: string | undefined;
  readonly sendShortcut?: ComposerSendShortcut | undefined;
  readonly onStop: () => void;
  readonly onSend: () => void;
}) {
  const shortcut = props.sendShortcut ?? DEFAULT_COMPOSER_SEND_SHORTCUT;
  const keys = shortcut === 'enter' ? 'Enter' : 'Ctrl / ⌘ + Enter';
  const label = props.busy ? '停止' : `发送（${keys}）`;
  return (
    <Tooltip title={label} mouseEnterDelay={0}>
      <Button
        type="primary"
        htmlType="button"
        shape="circle"
        className={styles.send ?? ''}
        data-composer-send={props.busy ? 'stop' : 'send'}
        aria-busy={props.busy}
        aria-label={props.busy ? '停止' : (props.ariaLabel ?? '发送')}
        aria-keyshortcuts={props.busy ? undefined : shortcutAriaKeys(shortcut)}
        disabled={props.disabled ?? false}
        icon={
          props.busy ? (
            <CircleNotch size={16} className={styles.spin ?? ''} />
          ) : (
            <ArrowUp size={16} />
          )
        }
        onClick={props.busy ? props.onStop : props.onSend}
      />
    </Tooltip>
  );
}

function shortcutAriaKeys(shortcut: ComposerSendShortcut): string {
  return shortcut === 'enter' ? 'Enter' : 'Control+Enter Meta+Enter';
}
