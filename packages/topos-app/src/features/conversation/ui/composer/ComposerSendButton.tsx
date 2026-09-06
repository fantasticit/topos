import { Button } from 'antd';
import { ArrowUp, Loader } from 'lucide-react';

import styles from '@/features/conversation/ui/composer/app-composer.module.css';
import {
  DEFAULT_COMPOSER_SEND_SHORTCUT,
  type ComposerSendShortcut,
} from '@/features/preferences/model/index.js';

export function ComposerSendButton(props: {
  busy: boolean;
  disabled?: boolean;
  ariaLabel?: string;
  sendShortcut?: ComposerSendShortcut;
  onStop: () => void;
  onSend: () => void;
}) {
  const shortcut = props.sendShortcut ?? DEFAULT_COMPOSER_SEND_SHORTCUT;
  const keys = shortcut === 'enter' ? 'Enter' : 'Ctrl / ⌘ + Enter';
  const ariaKeys = props.busy ? undefined : shortcutAriaKeys(shortcut);
  return (
    <Button
      type="primary"
      htmlType="button"
      shape="circle"
      className={styles.send ?? ''}
      data-composer-send={props.busy ? 'stop' : 'send'}
      aria-busy={props.busy}
      aria-label={props.busy ? '停止' : (props.ariaLabel ?? '发送')}
      aria-keyshortcuts={ariaKeys}
      disabled={props.disabled ?? false}
      title={props.busy ? '停止' : `发送（${keys}）`}
      icon={props.busy ? <Loader size={16} className={styles.spin ?? ''} /> : <ArrowUp size={16} />}
      onClick={props.busy ? props.onStop : props.onSend}
    />
  );
}

function shortcutAriaKeys(shortcut: ComposerSendShortcut): string {
  return shortcut === 'enter' ? 'Enter' : 'Control+Enter Meta+Enter';
}
