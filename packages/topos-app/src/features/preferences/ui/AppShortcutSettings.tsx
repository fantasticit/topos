import { WaitButton } from '@topos/ui/shared/ui/WaitButton.js';
import { Select } from 'antd';
import { Input } from '@topos/ui/controls.js';
import { MagnifyingGlass } from '@phosphor-icons/react';
import { useState } from 'react';

import {
  DEFAULT_APP_SHORTCUTS,
  type AppShortcuts,
} from '@/features/preferences/model/app-shortcuts.js';
import {
  FIXED_SHORTCUTS,
  SHORTCUT_COMMANDS,
} from '@/features/preferences/model/shortcut-commands.js';
import { shortcutLabel } from '@/features/preferences/ui/shortcut-label.js';
import {
  DEFAULT_COMPOSER_SEND_SHORTCUT,
  type ComposerSendShortcut,
} from '../model/composer-shortcut.js';
import { ShortcutRecorder } from './ShortcutRecorder.js';
import styles from './app-shortcut-settings.module.css';

export function AppShortcutSettings(props: {
  readonly shortcuts: AppShortcuts;
  readonly onChange: (shortcuts: AppShortcuts) => void | Promise<void>;
  readonly composerSendShortcut?: ComposerSendShortcut | undefined;
  readonly onSaveComposerSendShortcut?: ((shortcut: ComposerSendShortcut) => void) | undefined;
}) {
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const match = (label: string, binding = '') =>
    `${label} ${binding}`.toLowerCase().includes(search.trim().toLowerCase());
  const commands = SHORTCUT_COMMANDS.filter((command) =>
    match(command.label, shortcutLabel(props.shortcuts[command.id])),
  );
  const fixed = FIXED_SHORTCUTS.filter((command) =>
    match(command.label, shortcutLabel(command.binding)),
  );
  const send = props.composerSendShortcut ?? DEFAULT_COMPOSER_SEND_SHORTCUT;
  const update = async (shortcuts: AppShortcuts) => {
    setSaving(true);
    try {
      await props.onChange(shortcuts);
    } finally {
      setSaving(false);
    }
  };
  /*
   * 两个重置各走各的：应用绑定那一半会因为原生窗口组合键注册不下来而真的失败（这是实际
   * 发生过的那条路），而发送方式与它没有任何依赖，不该被它拖掉。靠调用顺序「让开」只是
   * 把连坐换了个方向，所以两边各自 try。
   *
   * 发送方式那一侧现在的调用方是同步的、不抛（`App.tsx` 里走的是另一条上报通道），这个
   * catch 是对着 prop 的类型写的防御，不是在修一条已发生的故障。
   */
  const reset = async () => {
    setSaving(true);
    setError('');
    const failures: string[] = [];
    try {
      props.onSaveComposerSendShortcut?.(DEFAULT_COMPOSER_SEND_SHORTCUT);
    } catch (cause) {
      failures.push(reasonOf(cause));
    }
    try {
      await props.onChange(DEFAULT_APP_SHORTCUTS);
    } catch (cause) {
      failures.push(reasonOf(cause));
    }
    setError(failures.join(' '));
    setSaving(false);
  };
  return (
    <section className={styles.section} data-app-shortcut-settings="true">
      <div className={styles.toolbar}>
        <Input
          aria-label="搜索快捷键"
          placeholder="搜索快捷键"
          prefix={<MagnifyingGlass size={16} />}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          allowClear
        />
        <WaitButton waiting={saving} onClick={() => void reset()}>
          全部恢复默认
        </WaitButton>
      </div>
      <p className={styles.hint}>
        点击按键绑定后按下新组合键。点击别处取消录入，删除按钮清除绑定。
      </p>
      {error ? (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      ) : null}
      <div className={styles.card}>
        <div className={styles.tableHead}>
          <span>命令</span>
          <span>按键绑定</span>
          <span>操作</span>
        </div>
        {commands.map((command) => (
          <ShortcutRecorder
            key={command.id}
            command={command}
            shortcuts={props.shortcuts}
            onChange={update}
            disabled={saving}
          />
        ))}
        {match('发送消息') ? (
          <div className={styles.row} data-shortcut-row="sendMessage">
            <span className={styles.label}>发送消息</span>
            <Select
              aria-label="发送消息快捷键"
              value={send}
              disabled={props.onSaveComposerSendShortcut === undefined}
              onChange={(shortcut) => props.onSaveComposerSendShortcut?.(shortcut)}
              options={[
                { value: 'enter', label: 'Enter' },
                { value: 'modifier-enter', label: shortcutLabel('modifier|Enter') },
              ]}
            />
            <span className={styles.fixed}>—</span>
          </div>
        ) : null}
        {match('输入时换行') ? (
          <div className={styles.row} data-shortcut-row="newline">
            <span className={styles.label}>输入时换行</span>
            <span>
              <kbd>{send === 'enter' ? shortcutLabel('shift|Enter') : 'Enter'}</kbd>
            </span>
            <span className={styles.fixed}>—</span>
          </div>
        ) : null}
        {fixed.map((command) => (
          <div className={styles.row} key={command.id} data-shortcut-row={command.id}>
            <span className={styles.label}>{command.label}</span>
            <span>
              <kbd>{'literal' in command ? command.binding : shortcutLabel(command.binding)}</kbd>
            </span>
            <span className={styles.fixed} title="固定按键">
              —
            </span>
          </div>
        ))}
        {commands.length === 0 &&
        fixed.length === 0 &&
        !match('发送消息') &&
        !match('输入时换行') ? (
          <p className={styles.empty}>没有匹配的快捷键</p>
        ) : null}
      </div>
    </section>
  );
}

function reasonOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : '快捷键未保存，请重试。';
}
