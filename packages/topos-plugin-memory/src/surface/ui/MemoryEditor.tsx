import { Alert, Button, Input, Switch } from 'antd';
import { useState } from 'react';
import { AppModal } from '@topos/ui/shared/ui/AppOverlay.js';
import type { EditableMemoryRecord, PersistentMemoryScope } from '../model/memory-types.js';
import { memoryTagsOf } from '../model/memory-center-view.js';
import styles from './memory-center.module.css';

export interface EditorState {
  readonly scope: PersistentMemoryScope;
  readonly record?: EditableMemoryRecord | undefined;
}

export function MemoryEditor(props: {
  readonly state: EditorState;
  readonly onClose: () => void;
  readonly onSave: (draft: {
    scope: PersistentMemoryScope;
    recall: 'always' | 'relevant';
    text: string;
    tags: readonly string[];
  }) => Promise<void>;
}) {
  const record = props.state.record;
  const [text, setText] = useState(record?.text ?? '');
  const [tags, setTags] = useState((record?.tags ?? []).join(', '));
  const [always, setAlways] = useState(record?.recall === 'always');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    setSaving(true);
    setError('');
    try {
      await props.onSave({
        scope: props.state.scope,
        recall: always ? 'always' : 'relevant',
        text: text.trim(),
        tags: memoryTagsOf(tags),
      });
    } catch (cause) {
      setError(
        `记忆未保存：${cause instanceof Error ? cause.message : String(cause)} 请刷新后重试。`,
      );
    } finally {
      setSaving(false);
    }
  };
  return (
    <AppModal
      open
      centered
      width={620}
      title={record === undefined ? '新建记忆' : '修改记忆'}
      onCancel={() => {
        if (!saving) {
          props.onClose();
        }
      }}
      closable={!saving}
      keyboard={!saving}
      maskClosable={!saving}
      footer={
        <Button
          type="primary"
          loading={saving}
          disabled={text.trim() === ''}
          data-memory-save
          onClick={() => void save()}
        >
          保存
        </Button>
      }
    >
      <div className={styles.editor} data-memory-editor={record?.id ?? 'new'}>
        <label>
          <span>内容</span>
          <Input.TextArea
            rows={7}
            value={text}
            data-memory-editor-text
            onChange={(event) => setText(event.currentTarget.value)}
          />
        </label>
        <label>
          <span>标签</span>
          <Input
            value={tags}
            data-memory-editor-tags
            placeholder="使用逗号分隔多个标签"
            onChange={(event) => setTags(event.currentTarget.value)}
          />
        </label>
        <label className={styles.inline}>
          <span>每轮始终带入</span>
          <Switch checked={always} onChange={setAlways} />
        </label>
        <p className={styles.editorHint}>
          相关记忆仅在与本轮意图匹配时带入；稳定偏好和硬约束可设为始终带入。
        </p>
        {error === '' ? null : (
          <Alert type="error" showIcon data-memory-save-error message={error} />
        )}
      </div>
    </AppModal>
  );
}
