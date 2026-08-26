import { Alert, Button, Input, Modal, Spin, Tag } from 'antd';
import { Pencil, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import type { EditableMemoryRecord, MemorySnapshot } from './memory-commands.js';
import type { MemoryPort } from './use-memory.js';
import styles from './memory-center.module.css';

const EMPTY: MemorySnapshot = { user: [], workspace: null };

export function MemoryCenter(props: { readonly port: MemoryPort }) {
  const [snapshot, setSnapshot] = useState<MemorySnapshot>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<EditableMemoryRecord | null>(null);
  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setSnapshot(await props.port.load());
    } catch (cause) {
      setError(
        `记忆内容读取失败，本页暂时无法呈现：${
          cause instanceof Error ? cause.message : String(cause)
        } 请确认后台服务可用后重试。`,
      );
    } finally {
      setLoading(false);
    }
  }, [props.port]);
  useEffect(() => {
    void load();
  }, [load]);
  const save = async (draft: Parameters<MemoryPort['update']>[0]) => {
    const updated = await props.port.update(draft);
    setSnapshot((current) => replaceRecord(current, draft.id, updated));
    return updated;
  };
  if (loading) {
    return <Spin data-memory-loading="true" />;
  }
  if (error !== '') {
    return (
      <Alert
        type="error"
        showIcon
        data-memory-error="true"
        message={error}
        action={<Button icon={<RefreshCw size={14} />} onClick={() => void load()} />}
      />
    );
  }
  return (
    <div className={styles.center} data-memory-center="true">
      <p className={styles.intro}>
        这里显示会跨会话保留的记忆。模型只会显式写入，不会自动从每轮对话中提取；您保存的修改将在下次检索时生效。
      </p>
      <MemorySection scope="user" records={snapshot.user} onEdit={setEditing} />
      <MemorySection scope="workspace" records={snapshot.workspace} onEdit={setEditing} />
      {editing === null ? null : (
        <MemoryEditor
          key={`${editing.scope}:${editing.id}`}
          record={editing}
          onClose={() => setEditing(null)}
          onSave={save}
          onSaved={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function MemorySection(props: {
  readonly scope: 'user' | 'workspace';
  readonly records: readonly EditableMemoryRecord[] | null;
  readonly onEdit: (record: EditableMemoryRecord) => void;
}) {
  const userScope = props.scope === 'user';
  return (
    <section className={styles.section} data-memory-scope={props.scope}>
      <header className={styles.sectionHead}>
        <div>
          <h3>{userScope ? '用户记忆' : '当前工作区记忆'}</h3>
          <p>
            {userScope
              ? '适用于您的全部工作区，适合长期偏好与稳定事实。'
              : '仅在当前工作区内可见，适合项目约定与持续背景。'}
          </p>
        </div>
        <span className={styles.count}>{props.records?.length ?? 0}</span>
      </header>
      {props.records === null ? (
        <div className={styles.empty} data-memory-unavailable="workspace">
          尚未打开工作区，因此无法读取工作区记忆。请先从左侧选择一个工作区。
        </div>
      ) : null}
      {props.records?.length === 0 ? (
        <div className={styles.empty} data-memory-empty={props.scope}>
          目前没有这一范围的长期记忆。
        </div>
      ) : null}
      <div className={styles.list}>
        {props.records?.map((record) => (
          <MemoryCard key={record.id} record={record} onEdit={props.onEdit} />
        ))}
      </div>
    </section>
  );
}

function MemoryCard(props: {
  readonly record: EditableMemoryRecord;
  readonly onEdit: (record: EditableMemoryRecord) => void;
}) {
  const record = props.record;
  return (
    <article
      className={styles.card}
      data-memory-record={record.id}
      data-memory-source={record.source ?? 'unknown'}
    >
      <div className={styles.cardHead}>
        <div className={styles.meta}>
          <span>{sourceLabelOf(record.source)}</span>
          <span>{momentOf(record.at)}</span>
        </div>
        <Button
          type="text"
          size="small"
          aria-label="修改记忆"
          data-memory-edit={record.id}
          icon={<Pencil size={15} />}
          onClick={() => props.onEdit(record)}
        />
      </div>
      <p className={styles.text} data-memory-text="true">
        {record.text}
      </p>
      {record.tags === undefined || record.tags.length === 0 ? null : (
        <div className={styles.tags} data-memory-tags="true">
          {record.tags.map((tag) => (
            <Tag key={tag}>{tag}</Tag>
          ))}
        </div>
      )}
      <code className={styles.id}>{record.id}</code>
    </article>
  );
}

function MemoryEditor(props: {
  readonly record: EditableMemoryRecord;
  readonly onClose: () => void;
  readonly onSave: (draft: Parameters<MemoryPort['update']>[0]) => Promise<EditableMemoryRecord>;
  readonly onSaved: () => void;
}) {
  const [text, setText] = useState(props.record.text);
  const [tags, setTags] = useState((props.record.tags ?? []).join(', '));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const parsedTags = tagsOf(tags);
  const dirty = text.trim() !== props.record.text || tags !== (props.record.tags ?? []).join(', ');
  const save = async () => {
    setSaving(true);
    setError('');
    try {
      await props.onSave({
        id: props.record.id,
        scope: props.record.scope,
        text: text.trim(),
        tags: parsedTags,
      });
      props.onSaved();
    } catch (cause) {
      setError(
        `记忆修改未保存：${cause instanceof Error ? cause.message : String(cause)} ` +
          '请保留当前内容，确认后台服务可用后重试。',
      );
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal
      open
      centered
      width={620}
      title="修改记忆"
      onCancel={props.onClose}
      footer={
        <Button
          type="primary"
          loading={saving}
          disabled={text.trim() === '' || !dirty}
          data-memory-save="true"
          onClick={() => void save()}
        >
          保存修改
        </Button>
      }
    >
      <div className={styles.editor} data-memory-editor={props.record.id}>
        <label>
          <span>内容</span>
          <Input.TextArea
            rows={7}
            value={text}
            data-memory-editor-text="true"
            onChange={(event) => setText(event.currentTarget.value)}
          />
        </label>
        <label>
          <span>标签</span>
          <Input
            value={tags}
            data-memory-editor-tags="true"
            placeholder="使用逗号分隔多个标签"
            onChange={(event) => setTags(event.currentTarget.value)}
          />
        </label>
        <p className={styles.editorHint}>保存后，这条记录会标记为由您维护；适用范围保持不变。</p>
        {error === '' ? null : (
          <Alert type="error" showIcon data-memory-save-error message={error} />
        )}
      </div>
    </Modal>
  );
}

function replaceRecord(
  snapshot: MemorySnapshot,
  previousId: string,
  updated: EditableMemoryRecord,
): MemorySnapshot {
  const replace = (records: readonly EditableMemoryRecord[]) =>
    records.map((record) => (record.id === previousId ? updated : record));
  return updated.scope === 'user'
    ? { ...snapshot, user: replace(snapshot.user) }
    : { ...snapshot, workspace: snapshot.workspace === null ? null : replace(snapshot.workspace) };
}

function tagsOf(raw: string): readonly string[] {
  return [
    ...new Set(
      raw
        .split(/[,，、]/u)
        .map((tag) => tag.trim())
        .filter((tag) => tag !== ''),
    ),
  ];
}

function sourceLabelOf(source: EditableMemoryRecord['source']): string {
  if (source === 'model') {
    return '模型写入';
  }
  return source === 'user' ? '用户维护' : '来源未标记';
}

function momentOf(at: number | undefined): string {
  return at === undefined
    ? '未记录时间'
    : new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(at);
}
