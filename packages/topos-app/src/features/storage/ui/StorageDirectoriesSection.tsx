import { useState } from 'react';
import { WaitSkeleton } from '@topos/ui/shared/ui/WaitSkeleton.js';
import { Tag } from 'antd';
import { Folder, Info, ChevronRight as CaretRight } from '@topos/ui/icons.js';
import { ActionButton, EditorDialog, SettingsGroup, SettingsRow, TextField } from '@topos/ui/v6.js';
import { useFolderPickerWithError } from '@/shared/ui/FolderPickerProvider.js';
import type {
  DirectoryKind,
  StoragePort,
  StoragePreferences,
  StorageDirectories,
} from '../model/types.js';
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
  preferences: StoragePreferences | undefined;
  loading: boolean;
  directories: StorageDirectories | undefined;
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
        ? (props.preferences?.backupDirectory ?? '')
        : (props.preferences?.directories[kind] ?? ''),
    );
    setError('');
  };
  const close = () => {
    setEditing(undefined);
    props.setDirty(false);
  };
  return (
    <>
      <SettingsGroup title="文件位置" id="directories" framed={false}>
        <div className={styles.directories}>
          {directories.map((entry) => {
            const custom = props.preferences?.directories[entry.kind];
            const location = props.directories?.[entry.kind];
            const path = custom ?? location?.path;
            const source = custom ? 'custom' : location?.source;
            return (
              <section key={entry.kind} className={styles.directoryCard} aria-label={entry.title}>
                {props.loading ? (
                  <WaitSkeleton label={`正在读取${entry.title}`} rows={2} />
                ) : (
                  <>
                    <div className={styles.directoryMain}>
                      <div className={styles.directoryCopy}>
                        <h3>
                          {entry.title}
                          {source === 'custom' ? null : (
                            <Tag bordered={false}>{directoryBadge(source)}</Tag>
                          )}
                        </h3>
                        <span className={styles.directoryPath} title={path}>
                          <Folder size={15} aria-hidden="true" />
                          {path ? <DirectoryPath path={path} /> : directoryPlaceholder(source)}
                        </span>
                      </div>
                      <div className={styles.actions}>
                        {path ? (
                          <ActionButton
                            icon={<Folder size={14} aria-hidden="true" />}
                            onClick={() => {
                              void props.port
                                .reveal(entry.kind)
                                .catch(() => setError('无法打开目录，请检查目录是否仍然可用。'));
                            }}
                          >
                            打开目录
                          </ActionButton>
                        ) : null}
                        <ActionButton onClick={() => open(entry.kind)}>
                          更改目录 <CaretRight size={14} aria-hidden="true" />
                        </ActionButton>
                      </div>
                    </div>
                    <p className={styles.directoryHint}>
                      <Info size={13} aria-hidden="true" />
                      {entry.description}
                    </p>
                  </>
                )}
              </section>
            );
          })}
        </div>
        {error && editing === undefined ? <p role="alert">{error}</p> : null}
      </SettingsGroup>
      <SettingsGroup title="备份位置" id="backup">
        <SettingsRow
          title="所选任务历史备份"
          description={
            <span className={styles.path}>
              {props.preferences?.backupDirectory ?? '当前用户的数据目录内，按每次计划独立保存'}
            </span>
          }
        >
          <ActionButton disabled={props.loading} onClick={() => open('backup')}>
            选择备份位置
          </ActionButton>
        </SettingsRow>
      </SettingsGroup>
      <EditorDialog
        open={editing !== undefined}
        title={editing === 'backup' ? '更改备份位置' : '更改文件位置'}
        onClose={close}
        disabled={!draft.trim()}
        submitLabel="使用此目录"
        onSubmit={async () => {
          if (editing === undefined || props.preferences === undefined) {
            return;
          }
          const patch =
            editing === 'backup'
              ? { backupDirectory: draft }
              : { directories: { ...props.preferences?.directories, [editing]: draft } };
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

function DirectoryPath({ path }: { path: string }) {
  const parts = path.split(/[\\/]+/).filter(Boolean);
  const shown = parts.length > 0 ? parts.slice(-2) : [path];
  return (
    <span className={styles.pathParts}>
      {shown.map((part, index) => (
        <span key={index}>
          {index > 0 ? <CaretRight size={12} aria-hidden="true" /> : null}
          <span>{part}</span>
        </span>
      ))}
    </span>
  );
}

function directoryBadge(source: string | undefined): string {
  if (source === 'default') {
    return '默认';
  }
  if (source === 'workspace') {
    return '当前工作区';
  }
  return '每次选择';
}
function directoryPlaceholder(source: string | undefined): string {
  return source === 'workspace' ? '选择工作区后显示生效位置' : '导出时选择保存位置';
}
