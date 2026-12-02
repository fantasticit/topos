import { ActionButton as WaitButton, EditorDialog } from '@topos/ui/v6.js';
import {
  shortcutFromEvent,
  type AppShortcuts,
} from '@/features/preferences/model/app-shortcuts.js';
import { conflictingCommand } from '@/features/preferences/model/shortcut-commands.js';
import { shortcutLabel } from '@/features/preferences/ui/shortcut-label.js';
import { ActionButton as Button } from '@topos/ui/v6.js';
import { Pencil, Trash2 as Trash } from '@topos/ui/icons.js';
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
  const [draftBinding, setDraftBinding] = useState('none');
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
      throw new Error('快捷键存在冲突。');
    }
    setSaving(true);
    setError('');
    try {
      await props.onChange({ ...props.shortcuts, [command.id]: binding });
      setRecording(false);
    } catch (cause) {
      setError('快捷键未能保存。请检查组合键是否被系统占用，并确认后台连接后重试。');
      throw cause;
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
      setDraftBinding('none');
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
    setDraftBinding(binding);
  };
  return (
    <div className={styles.row} data-shortcut-row={command.id}>
      <span className={styles.label}>
        {command.label}
        {command.scope ? <small>{command.scope}</small> : null}
      </span>
      <div className={styles.control}>
        <WaitButton
          loading={saving}
          disabled={unavailable}
          className={styles.recorder ?? ''}
          data-recording={String(recording)}
          data-shortcut-field={command.id}
          aria-label={`${command.label}：${recording ? '正在录入快捷键' : shortcutLabel(value)}`}
          onClick={() => {
            setDraftBinding(value);
            setRecording(true);
            setError('');
          }}
        >
          {recording ? '请按下快捷键…' : <kbd>{shortcutLabel(value)}</kbd>}
        </WaitButton>
        {error ? (
          <span className={styles.error} role="alert">
            {error}
          </span>
        ) : null}
      </div>
      <div className={styles.rowActions}>
        <Button
          type="text"
          disabled={unavailable || saving}
          aria-label={`编辑${command.label}快捷键`}
          icon={<Pencil size={15} aria-hidden="true" />}
          onClick={() => {
            setDraftBinding(value);
            setRecording(true);
            setError('');
          }}
        />
        <Button
          type="text"
          disabled={value === 'none' || saving || unavailable}
          title="清除快捷键"
          aria-label={`清除${command.label}快捷键`}
          icon={<Trash size={15} aria-hidden="true" />}
          onClick={() => void save('none').catch(() => undefined)}
        />
      </div>
      <EditorDialog
        open={recording}
        title={`编辑快捷键：${command.label}`}
        onClose={() => setRecording(false)}
        onSubmit={() => save(draftBinding)}
        disabled={draftBinding === value}
      >
        <p>按下新组合键。Esc 取消录入，Delete 或 Backspace 清除绑定。</p>
        <Button autoFocus aria-label="录入快捷键" onKeyDown={onKeyDown} data-shortcut-capture="">
          <kbd>{shortcutLabel(draftBinding)}</kbd>
        </Button>
        {error ? <p role="alert">{error}</p> : null}
      </EditorDialog>
    </div>
  );
}
