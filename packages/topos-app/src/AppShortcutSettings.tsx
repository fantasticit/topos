import { useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Button, Form } from 'antd';

import {
  shortcutFromEvent,
  shortcutLabel,
  type AppShortcutBinding,
  type AppShortcuts,
} from './app-shortcuts.js';
import styles from './app-shortcut-settings.module.css';

type ShortcutField = keyof AppShortcuts;

export function AppShortcutSettings(props: {
  readonly shortcuts: AppShortcuts;
  readonly onChange: (shortcuts: AppShortcuts) => void;
}) {
  return (
    <section className={styles.section} data-app-shortcut-settings="true">
      <div className={styles.heading}>
        <strong>全局操作</strong>
        <span>选中一项后直接按下新的快捷键。Esc 取消，Backspace 或 Delete 清除。</span>
      </div>
      <Form layout="vertical">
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
      </Form>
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
    <Form.Item
      label={props.label}
      help={error}
      {...(error === '' ? {} : { validateStatus: 'error' as const })}
    >
      <Button
        block
        className={styles.recorder ?? ''}
        data-recording={String(recording)}
        aria-label={`${props.label}：${recording ? '正在录入快捷键' : shortcutLabel(props.value)}`}
        onClick={() => {
          setRecording(true);
          setError('');
        }}
        onBlur={() => setRecording(false)}
        onKeyDown={onKeyDown}
      >
        <span>{recording ? '请按下快捷键…' : shortcutLabel(props.value)}</span>
        <small>{recording ? 'Esc 取消' : '点击后重新录入'}</small>
      </Button>
    </Form.Item>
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
