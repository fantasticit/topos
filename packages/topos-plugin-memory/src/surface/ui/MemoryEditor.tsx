import { WaitButton } from '@topos/ui/shared/ui/WaitButton.js';
import { Alert } from 'antd';
import { Input, Switch } from '@topos/ui/controls.js';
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
      setError(cause instanceof Error ? cause.message : '请求未完成，请稍后重试。');
    } finally {
      setSaving(false);
    }
  };
  return (
    <AppModal
      open
      centered
      width={620}
      title={record === undefined ? '新建记忆' : '编辑记忆'}
      onCancel={() => {
        if (!saving) {
          props.onClose();
        }
      }}
      closable={!saving}
      keyboard={!saving}
      maskClosable={!saving}
      footer={
        <WaitButton
          type="primary"
          waiting={saving}
          disabled={text.trim() === ''}
          data-memory-save
          onClick={() => void save()}
        >
          保存
        </WaitButton>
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
          <span>始终使用</span>
          <Switch checked={always} onChange={setAlways} />
        </label>
        <p className={styles.editorHint}>
          开启后，每轮对话都会使用这条记忆；关闭时，仅在内容相关时使用。
        </p>
        {error === '' ? null : (
          <Alert
            type="error"
            showIcon
            data-memory-save-error
            title="无法保存记忆"
            description={
              <>
                {error}
                <p>当前输入已保留。如需刷新状态，请先复制输入内容，再关闭此窗口。</p>
              </>
            }
          />
        )}
      </div>
    </AppModal>
  );
}
