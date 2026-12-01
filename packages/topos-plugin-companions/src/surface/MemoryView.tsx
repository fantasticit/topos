import styles from './memory-view.module.css';
import { useCallback, useEffect, useLayoutEffect, useState, useRef } from 'react';
import { Button, Input, Spin } from 'antd';
import { SettingsGroup, SettingsStack } from '@topos/ui/v6.js';
import type { CompanionPort } from './port.js';
import { MemoryEditor, MemoryDeleteDialog, MemoryFailure } from './memory-controls.js';

interface RecordItem {
  id: string;
  text: string;
  revision: number;
}
interface Editor {
  id?: string;
  text: string;
  original: string;
  revision: number;
  latest?: string;
  missing?: boolean;
}

export function MemoryView({ port, companionId }: { port: CompanionPort; companionId: string }) {
  return (
    <MemoryPanel key={`${port.workspaceId}:${companionId}`} port={port} companionId={companionId} />
  );
}

function MemoryPanel({ port, companionId }: { port: CompanionPort; companionId: string }) {
  const [records, setRecords] = useState<RecordItem[]>([]);
  const [background, setBackground] = useState('');
  const savedBackground = useRef('');
  const [status, setStatus] = useState('loading');
  const [busy, setBusy] = useState(false);
  const [writing, setWriting] = useState(false);
  const created = useRef<string | null>(null);
  const lock = useRef(false);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [deleting, setDeleting] = useState<RecordItem | null>(null);
  const [failed, setFailed] = useState(false);
  const [needsReload, setNeedsReload] = useState(false);
  const [composing, setComposing] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const focusTarget = useRef<string | null>(null);
  const origin = useRef('add');
  const refresh = useCallback(async () => {
    const [items, user] = await Promise.all([
      port.read<RecordItem[]>('companions.memory.list', { companionId }),
      port.read<{ text: string }>('companions.memory.background.get', { companionId }),
    ]);
    setRecords(items);
    setBackground((current) => (current === savedBackground.current ? user.text : current));
    savedBackground.current = user.text;
    return items;
  }, [port, companionId]);
  useEffect(() => {
    void refresh()
      .then(() => setStatus('ready'))
      .catch(() => setStatus('unavailable'));
  }, [refresh]);
  useEffect(() => {
    void port
      .reportState({
        dirty:
          background !== savedBackground.current ||
          Boolean(editor && editor.text !== editor.original),
        composing,
        pendingWrites: writing ? 1 : 0,
      })
      .catch(() => undefined);
  }, [port, background, editor, composing, writing, busy]);
  useEffect(() => {
    if (status !== 'saved') {
      return;
    }
    const timer = window.setTimeout(() => setStatus('ready'), 2000);
    return () => window.clearTimeout(timer);
  }, [status]);
  useLayoutEffect(() => {
    if (!focusTarget.current || busy) {
      return;
    }
    const buttons = root.current?.querySelectorAll<HTMLButtonElement>('[data-memory-focus]');
    const available = Array.from(buttons ?? []);
    const target =
      available.find((button) => button.dataset.memoryFocus === focusTarget.current) ??
      available.find((button) => button.dataset.memoryFocus === 'add');
    target?.focus({ preventScroll: true });
    focusTarget.current = null;
  }, [editor, deleting, records, busy]);
  const finish = (target = origin.current) => {
    focusTarget.current = target;
    setEditor(null);
    setDeleting(null);
    setComposing(false);
    setFailed(false);
    setNeedsReload(false);
    created.current = null;
  };
  const cancel = () => {
    if (!lock.current) {
      finish();
    }
  };
  const open = (kind: 'edit' | 'delete' | 'add', record?: RecordItem) => {
    if (lock.current) {
      return;
    }
    if (editor) {
      root.current?.querySelector<HTMLTextAreaElement>('[data-memory-input]')?.focus();
      return;
    }
    origin.current = record ? `${kind}:${record.id}` : 'add';
    setFailed(false);
    setNeedsReload(false);
    if (kind === 'delete' && record) {
      setDeleting(record);
      return;
    }
    setEditor(
      record
        ? { id: record.id, text: record.text, original: record.text, revision: record.revision }
        : { text: '', original: '', revision: 0 },
    );
  };
  const mutate = async (method: string, params: Record<string, unknown>) => {
    if (lock.current) {
      return false;
    }
    lock.current = true;
    setBusy(true);
    setWriting(true);
    setStatus('ready');
    try {
      const result = await port.write<{ removed?: boolean; id?: string }>(method, {
        ...params,
        companionId,
      });
      if (method === 'companions.memory.create') {
        created.current = result.id ?? null;
      }
      if (method === 'companions.memory.remove' && !result.removed) {
        throw new Error('删除结果未确认');
      }
      await refresh();
      setStatus('saved');
      return true;
    } catch {
      setFailed(true);
      setNeedsReload(true);
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
      setWriting(false);
    }
  };
  const save = async () => {
    if (!editor?.text.trim() || needsReload || editor.missing) {
      return;
    }
    const params = editor.id
      ? { id: editor.id, expectedRevision: editor.revision, text: editor.text }
      : { text: editor.text };
    if (await mutate(`companions.memory.${editor.id ? 'update' : 'create'}`, params)) {
      finish();
    }
  };
  const afterDeletion = () => {
    const index = records.findIndex((record) => record.id === deleting?.id);
    const neighbor = records[index + 1] ?? records[index - 1];
    finish(neighbor ? `edit:${neighbor.id}` : 'add');
  };
  const remove = async () => {
    if (!deleting || needsReload) {
      return;
    }
    if (
      await mutate('companions.memory.remove', {
        id: deleting.id,
        expectedRevision: deleting.revision,
      })
    ) {
      afterDeletion();
    }
  };
  const reload = async () => {
    if (lock.current) {
      return;
    }
    lock.current = true;
    setBusy(true);
    try {
      const items = await refresh();
      if (created.current && items.some((item) => item.id === created.current)) {
        finish();
        setStatus('saved');
        return;
      }
      if (deleting) {
        const current = items.find((item) => item.id === deleting.id);
        if (!current) {
          afterDeletion();
          return;
        }
        setDeleting(current);
      }
      if (editor?.id) {
        const current = items.find((item) => item.id === editor.id);
        setEditor({
          ...editor,
          revision: current?.revision ?? editor.revision,
          latest: current?.text === editor.text ? '' : (current?.text ?? ''),
          missing: !current,
        });
        if (!current) {
          return;
        }
      }
      setFailed(false);
      setNeedsReload(false);
    } catch {
      setFailed(true);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  if (status === 'loading') {
    return (
      <div data-memory-loading>
        <Spin />
      </div>
    );
  }
  if (status === 'unavailable') {
    return <p role="status">记忆能力未连接，当前对话仍可继续，不会读取全局任务记忆。</p>;
  }
  const editorForm = editor ? (
    <MemoryEditor
      adding={!editor.id}
      text={editor.text}
      busy={busy}
      writing={writing}
      blocked={needsReload || Boolean(editor.missing)}
      latest={editor.latest}
      failed={failed}
      reload={() => void reload()}
      save={() => void save()}
      cancel={cancel}
      change={(text) => setEditor({ ...editor, text })}
      compose={setComposing}
      escape={() => {
        if (!composing) {
          cancel();
        }
      }}
    />
  ) : null;
  const visibleRecords =
    editor?.missing && editor.id
      ? [...records, { id: editor.id, text: editor.original, revision: editor.revision }]
      : records;
  return (
    <div ref={root} className={styles.memory}>
      <SettingsStack>
        {status === 'saved' ? (
          <span className={styles.announcement} role="status">
            已保存
          </span>
        ) : null}
        {failed && !editor && !deleting ? (
          <MemoryFailure busy={busy} reload={() => void reload()} />
        ) : null}
        <SettingsGroup
          framed={false}
          title="关于您"
          description="明确填写的背景可供当前角色使用，不读取普通任务的记忆。"
        >
          <Input.TextArea
            disabled={busy}
            aria-label="用户背景"
            value={background}
            maxLength={16384}
            onChange={(event) => setBackground(event.target.value)}
            onBlur={() => {
              if (background !== savedBackground.current) {
                void mutate('companions.memory.background.update', { text: background });
              }
            }}
            autoSize={{ minRows: 3, maxRows: 8 }}
          />
        </SettingsGroup>
        <section className={styles.section}>
          <header className={styles.heading}>
            <h2>
              独立记忆
              <span className={styles.count} data-memory-count>
                {records.length} 条
              </span>
            </h2>
            <p>仅当前角色可以使用这些记录。</p>
          </header>
          <ul className={styles.list} data-memory-list>
            {visibleRecords.length === 0 ? (
              <li className={styles.empty} data-memory-empty>
                尚无记忆记录。
              </li>
            ) : null}
            {visibleRecords.map((record) => (
              <li
                key={record.id}
                className={styles.row}
                data-memory-record={record.id}
                data-editing={editor?.id === record.id}
              >
                {editor?.id === record.id ? (
                  editorForm
                ) : (
                  <>
                    <div id={`memory-text-${record.id}`} className={styles.text} data-memory-text>
                      {record.text}
                    </div>
                    <div className={styles.actions} data-memory-actions>
                      <Button
                        type="text"
                        data-memory-action="edit"
                        data-memory-focus={`edit:${record.id}`}
                        aria-describedby={`memory-text-${record.id}`}
                        disabled={busy}
                        onClick={() => open('edit', record)}
                      >
                        编辑
                      </Button>
                      <Button
                        type="text"
                        data-memory-action="delete"
                        data-memory-focus={`delete:${record.id}`}
                        aria-describedby={`memory-text-${record.id}`}
                        disabled={busy}
                        onClick={() => open('delete', record)}
                      >
                        删除
                      </Button>
                    </div>
                  </>
                )}
              </li>
            ))}
          </ul>
          <div className={styles.add}>
            {editor && !editor.id ? (
              editorForm
            ) : (
              <Button
                data-memory-action="add"
                data-memory-focus="add"
                disabled={busy}
                onClick={() => open('add')}
              >
                添加记忆
              </Button>
            )}
          </div>
        </section>
      </SettingsStack>
      {deleting ? (
        <MemoryDeleteDialog
          busy={busy}
          writing={writing}
          blocked={needsReload}
          failed={failed}
          cancel={cancel}
          remove={() => void remove()}
          reload={() => void reload()}
        />
      ) : null}
    </div>
  );
}
