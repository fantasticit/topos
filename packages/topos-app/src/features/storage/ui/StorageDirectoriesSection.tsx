import { useState } from 'react';
import { Folder } from '@phosphor-icons/react';
import { ActionButton, EditorDialog, SettingsGroup, SettingsRow, TextField } from '@topos/ui/v6.js';
import { useFolderPickerWithError } from '@/shared/ui/FolderPickerProvider.js';
import type { DirectoryKind, StoragePort, StoragePreferences } from '../model/types.js';
import styles from './storage.module.css';

const directories = [
  {
    kind: 'dialogue',
    title: '对话工作目录',
    description: '未指定工作区的新任务使用此位置；已有工作区和文件保持原位置。',
  },
  {
    kind: 'projects',
    title: '新项目存放位置',
    description: '创建新工作区时，使用此位置作为推荐目录。',
  },
  {
    kind: 'exports',
    title: '任务导出位置',
    description: '用于支持默认导出位置的任务导出入口；已有导出文件保持原位置。',
  },
] as const;
export function StorageDirectoriesSection(props: {
  port: StoragePort;
  preferences: StoragePreferences;
  saved(value: StoragePreferences): void;
  setDirty(dirty: boolean): void;
}) {
  const [editing, setEditing] = useState<DirectoryKind | 'backup'>();
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const pick = useFolderPickerWithError();
  const open = (kind: DirectoryKind | 'backup') => {
    setEditing(kind);
    setDraft(
      kind === 'backup'
        ? (props.preferences.backupDirectory ?? '')
        : (props.preferences.directories[kind] ?? ''),
    );
    setError('');
  };
  const close = () => {
    setEditing(undefined);
    props.setDirty(false);
  };
  return (
    <>
      <SettingsGroup title="文件位置" id="directories">
        {directories.map((entry) => (
          <SettingsRow
            key={entry.kind}
            title={entry.title}
            description={
              <>
                <span className={styles.path}>
                  <Folder size={16} aria-hidden="true" />{' '}
                  {props.preferences.directories[entry.kind] ?? '尚未设置，沿用创建时的位置'}
                </span>
                {entry.description}
              </>
            }
          >
            <div className={styles.actions}>
              {props.preferences.directories[entry.kind] ? (
                <ActionButton
                  emphasis="tool"
                  onClick={() => {
                    void props.port
                      .reveal(entry.kind)
                      .catch(() => setError('无法打开位置，请检查目录是否仍然可用。'));
                  }}
                >
                  查看位置
                </ActionButton>
              ) : null}
              <ActionButton onClick={() => open(entry.kind)}>更改目录</ActionButton>
            </div>
          </SettingsRow>
        ))}
      </SettingsGroup>
      {error && editing === undefined ? <p role="alert">{error}</p> : null}
      <SettingsGroup title="备份位置" id="backup">
        <SettingsRow
          title="所选任务历史备份"
          description={
            <span className={styles.path}>
              {props.preferences.backupDirectory ?? '当前用户的数据目录内，按每次计划独立保存'}
            </span>
          }
        >
          <ActionButton onClick={() => open('backup')}>选择备份位置</ActionButton>
        </SettingsRow>
      </SettingsGroup>
      <EditorDialog
        open={editing !== undefined}
        title={editing === 'backup' ? '更改备份位置' : '更改文件位置'}
        onClose={close}
        disabled={!draft.trim()}
        submitLabel="使用此目录"
        onSubmit={async () => {
          if (editing === undefined) {
            return;
          }
          const patch =
            editing === 'backup'
              ? { backupDirectory: draft }
              : { directories: { ...props.preferences.directories, [editing]: draft } };
          props.saved(await props.port.update(props.preferences.revision, patch));
          props.setDirty(false);
        }}
      >
        <div className={styles.confirmation}>
          <p>选择本机可写目录。更改位置只影响后续操作，不会移动已有文件。</p>
          <TextField
            label="完整目录路径"
            value={draft}
            onChange={(event) => {
              setDraft(event.target.value);
              props.setDirty(true);
            }}
          />
          {pick ? (
            <ActionButton
              onClick={() => {
                void pick()
                  .then((value) => {
                    if (value) {
                      setDraft(value);
                      props.setDirty(true);
                    }
                  })
                  .catch(() => setError('目录选择未完成，请重试或输入完整路径。'));
              }}
            >
              浏览目录
            </ActionButton>
          ) : null}
          {error ? <p role="alert">{error}</p> : null}
        </div>
      </EditorDialog>
    </>
  );
}
