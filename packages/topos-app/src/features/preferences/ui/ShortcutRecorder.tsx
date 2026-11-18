import { WaitButton } from '@topos/ui/shared/ui/WaitButton.js';
import {
  shortcutFromEvent,
  type AppShortcuts,
} from '@/features/preferences/model/app-shortcuts.js';
import { conflictingCommand } from '@/features/preferences/model/shortcut-commands.js';
import { shortcutLabel } from '@/features/preferences/ui/shortcut-label.js';
import { Button } from '@topos/ui/controls.js';
import { Trash } from '@phosphor-icons/react';
import { useState, type KeyboardEvent } from 'react';
import { nativeShortcutInvoke } from '../../../platform/desktop/native-shortcuts.js';
import styles from './app-shortcut-settings.module.css';

export function ShortcutRecorder(props: {
  readonly command: { id: keyof AppShortcuts; label: string; scope?: string };
  readonly disabled?: boolean;
  readonly shortcuts: AppShortcuts;
  readonly onChange: (shortcuts: AppShortcuts) => void | Promise<void>;
}) {
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const { command } = props;
  const value = props.shortcuts[command.id];
  const unavailable =
    props.disabled === true ||
    (command.id === 'toggleWindow' && nativeShortcutInvoke() === undefined);
  const save = async (binding: string) => {
    const conflict = conflictingCommand(props.shortcuts, command.id, binding);
    if (conflict !== undefined) {
      setError(`该快捷键已用于“${conflict}”，请使用其他组合键。`);
      return;
    }
    setSaving(true);
    setError('');
    try {
      await props.onChange({ ...props.shortcuts, [command.id]: binding });
      setRecording(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '快捷键未保存，请重试。');
    } finally {
      setSaving(false);
    }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!recording || event.nativeEvent.isComposing) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape' && command.id !== 'stopGeneration') {
      setRecording(false);
      setError('');
      return;
    }
    if (event.key === 'Backspace' || event.key === 'Delete') {
      void save('none');
      return;
    }
    /*
     * 裸 `Esc` 才是那个「按下什么就存什么」的例外（`shortcutFromEvent` 不收无修饰键的
     * 组合）。带上修饰键之后它就是个普通组合键，折成裸 `Esc` 会把用户刚刚特意选的组合
     * 换成一个全局停止键，与他的选择正好相反。
     */
    const bare = !(event.ctrlKey || event.metaKey || event.altKey || event.shiftKey);
    const binding =
      event.key === 'Escape' && bare ? 'Escape' : shortcutFromEvent(event.nativeEvent);
    if (binding === undefined) {
      setError('请按下包含 Ctrl / ⌘、Alt 的组合键，或使用 F1–F12。');
      return;
    }
    if (['modifier|Enter', 'modifier|shift|Enter'].includes(binding)) {
      setError('该组合键保留给消息输入，请选择其他按键。');
      return;
    }
    void save(binding);
  };
  return (
    <div className={styles.row} data-shortcut-row={command.id}>
      <span className={styles.label}>
        {command.label}
        {command.scope ? <small>{command.scope}</small> : null}
      </span>
      <div className={styles.control}>
        <WaitButton
          waiting={saving}
          disabled={unavailable}
          className={styles.recorder ?? ''}
          data-recording={String(recording)}
          data-shortcut-field={command.id}
          aria-label={`${command.label}：${recording ? '正在录入快捷键' : shortcutLabel(value)}`}
          onClick={() => {
            setRecording(true);
            setError('');
          }}
          onBlur={() => setRecording(false)}
          onKeyDown={onKeyDown}
        >
          {recording ? '请按下快捷键…' : <kbd>{shortcutLabel(value)}</kbd>}
        </WaitButton>
        {error ? (
          <span className={styles.error} role="alert">
            {error}
          </span>
        ) : null}
      </div>
      <Button
        type="text"
        disabled={value === 'none' || saving || unavailable}
        aria-label={`清除${command.label}快捷键`}
        icon={<Trash size={16} />}
        onClick={() => void save('none')}
      />
    </div>
  );
}
