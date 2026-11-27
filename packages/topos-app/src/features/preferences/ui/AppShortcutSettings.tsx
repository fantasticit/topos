import {
  ActionButton as WaitButton,
  SearchField,
  SelectField,
  SettingsGroup,
} from '@topos/ui/v6.js';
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
  readonly onSaveComposerSendShortcut?:
    ((shortcut: ComposerSendShortcut) => void | Promise<void>) | undefined;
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
   * 两个保存入口均等待宿主确认；任一失败都保留其当前配置，并允许单独重试。
   */
  const reset = async () => {
    setSaving(true);
    setError('');
    const failures: string[] = [];
    try {
      await props.onSaveComposerSendShortcut?.(DEFAULT_COMPOSER_SEND_SHORTCUT);
    } catch {
      failures.push(reasonOf());
    }
    try {
      await props.onChange(DEFAULT_APP_SHORTCUTS);
    } catch {
      failures.push(reasonOf());
    }
    setError(failures.join(' '));
    setSaving(false);
  };
  return (
    <section className={styles.section} data-app-shortcut-settings="true">
      <div className={styles.toolbar}>
        <SearchField
          label="搜索快捷键"
          aria-label="搜索快捷键"
          placeholder="搜索快捷键"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <WaitButton loading={saving} onClick={() => void reset()}>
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
      <SettingsGroup title="应用快捷键" id="bindings">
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
            <SelectField
              label="发送消息快捷键"
              value={send}
              disabled={saving || props.onSaveComposerSendShortcut === undefined}
              onChange={(event) => {
                const shortcut = event.target.value as ComposerSendShortcut;
                setSaving(true);
                setError('');
                void Promise.resolve(props.onSaveComposerSendShortcut?.(shortcut))
                  .catch(() => setError(reasonOf()))
                  .finally(() => setSaving(false));
              }}
            >
              <option value="enter">Enter</option>
              <option value="modifier-enter">{shortcutLabel('modifier|Enter')}</option>
            </SelectField>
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
      </SettingsGroup>
    </section>
  );
}

function reasonOf(): string {
  return '快捷键未能保存。请检查系统占用与后台连接后重试。';
}
