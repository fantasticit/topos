import { Tooltip } from 'antd';
import { Button } from '../../illustrated/controls.js';
import { ArrowUp } from '../../icons.js';

import {
  DEFAULT_COMPOSER_SEND_SHORTCUT,
  type ComposerSendShortcut,
} from '../../composer-shortcut.js';
import styles from './composer-send-button.module.css';
import { ComposerBusyOrb, type ComposerActivity } from './ComposerBusyOrb.js';

export function ComposerSendButton(props: {
  readonly busy: boolean;
  readonly activity?: ComposerActivity | undefined;
  readonly disabled?: boolean | undefined;
  readonly disabledReason?: string | undefined;
  readonly unavailable?: boolean | undefined;
  readonly ariaLabel?: string | undefined;
  readonly sendShortcut?: ComposerSendShortcut | undefined;
  readonly onStop: () => void;
  readonly onSend: () => void;
}) {
  const shortcut = props.sendShortcut ?? DEFAULT_COMPOSER_SEND_SHORTCUT;
  const keys = shortcut === 'enter' ? 'Enter' : 'Ctrl / ⌘ + Enter';
  const label = props.busy ? '停止' : `发送（${keys}）`;
  return (
    <Tooltip title={props.disabled && props.disabledReason ? undefined : label} mouseEnterDelay={0}>
      <Button
        type={props.busy || props.unavailable ? 'text' : 'primary'}
        htmlType="button"
        shape="circle"
        className={styles.send ?? ''}
        data-composer-send={props.busy ? 'stop' : 'send'}
        aria-busy={props.busy}
        aria-disabled={!props.busy && (props.unavailable || props.disabled) ? true : undefined}
        aria-label={props.busy ? '停止' : (props.ariaLabel ?? '发送')}
        aria-keyshortcuts={props.busy ? undefined : shortcutAriaKeys(shortcut)}
        disabled={props.disabled ?? false}
        disabledReason={props.disabledReason}
        icon={props.busy ? <ComposerBusyOrb activity={props.activity} /> : <ArrowUp size={16} />}
        onClick={props.busy ? props.onStop : props.onSend}
      />
    </Tooltip>
  );
}

function shortcutAriaKeys(shortcut: ComposerSendShortcut): string {
  return shortcut === 'enter' ? 'Enter' : 'Control+Enter Meta+Enter';
}
