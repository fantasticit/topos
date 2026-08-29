import { useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Button } from 'antd';
import { X } from 'lucide-react';

import {
  shortcutFromEvent,
  shortcutLabel,
  type AppShortcutBinding,
  type AppShortcuts,
} from './app-shortcuts.js';
import styles from './app-shortcut-settings.module.css';

type ShortcutField = keyof AppShortcuts;

function recorderLabel(recording: boolean, value: AppShortcutBinding): string {
  if (recording) {
    return '请按下快捷键…';
  }
  return value === 'none' ? '点击设置快捷键' : shortcutLabel(value);
}

export function AppShortcutSettings(props: {
  readonly shortcuts: AppShortcuts;
  readonly onChange: (shortcuts: AppShortcuts) => void;
}) {
  return (
    <section className={styles.section} data-app-shortcut-settings="true">
      <div className={styles.heading}>
        <strong>通用</strong>
        <span>选中一项后直接按下新的快捷键。Esc 取消，Backspace 或 Delete 清除。</span>
      </div>
      <div className={styles.card}>
        <ShortcutRecorder
          label="收起或展开侧边栏"
          field="toggleSidebar"
          value={props.shortcuts.toggleSidebar}
          blocked={props.shortcuts.newTask}
          onChange={props.onChange}
          shortcuts={props.shortcuts}
        />
        <ShortcutRecorder
          label="开始新对话"
          field="newTask"
          value={props.shortcuts.newTask}
          blocked={props.shortcuts.toggleSidebar}
          onChange={props.onChange}
          shortcuts={props.shortcuts}
        />
      </div>
    </section>
  );
}

function ShortcutRecorder(props: {
  readonly label: string;
  readonly field: ShortcutField;
  readonly value: AppShortcutBinding;
  readonly blocked: AppShortcutBinding;
  readonly shortcuts: AppShortcuts;
  readonly onChange: (shortcuts: AppShortcuts) => void;
}) {
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState('');
  const onKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (!recording) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') {
      setRecording(false);
      setError('');
      return;
    }
    if (event.key === 'Backspace' || event.key === 'Delete') {
      updateBinding(props, 'none');
      setRecording(false);
      setError('');
      return;
    }
    const binding = shortcutFromEvent(event.nativeEvent);
    if (binding === undefined) {
      setError('请同时按下 Ctrl / ⌘、Alt 之一，或使用 F1–F12。');
      return;
    }
    if (binding === props.blocked) {
      setError('该快捷键已用于另一项操作。');
      return;
    }
    updateBinding(props, binding);
    setRecording(false);
    setError('');
  };
  return (
    <div className={styles.row} data-shortcut-row={props.field}>
      <span className={styles.label}>{props.label}</span>
      <div className={styles.control}>
        <Button
          className={styles.recorder ?? ''}
          data-recording={String(recording)}
          data-shortcut-field={props.field}
          aria-label={`${props.label}：${recording ? '正在录入快捷键' : shortcutLabel(props.value)}`}
          onClick={() => {
            setRecording(true);
            setError('');
          }}
          onBlur={() => setRecording(false)}
          onKeyDown={onKeyDown}
        >
          <span>{recorderLabel(recording, props.value)}</span>
        </Button>
        {props.value === 'none' ? null : (
          <Button
            type="text"
            className={styles.clear ?? ''}
            aria-label={`清除${props.label}快捷键`}
            icon={<X size={16} />}
            onClick={() => {
              updateBinding(props, 'none');
              setRecording(false);
              setError('');
            }}
          />
        )}
        {error === '' ? null : (
          <span className={styles.error} role="alert">
            {error}
          </span>
        )}
      </div>
    </div>
  );
}

function updateBinding(
  props: {
    readonly field: ShortcutField;
    readonly shortcuts: AppShortcuts;
    readonly onChange: (shortcuts: AppShortcuts) => void;
  },
  binding: AppShortcutBinding,
) {
  props.onChange({ ...props.shortcuts, [props.field]: binding });
}
