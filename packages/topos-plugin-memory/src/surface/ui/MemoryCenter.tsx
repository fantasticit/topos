/* eslint-disable max-lines -- 记忆编辑、提案与历史记录共享同一快照事务。 */
import { Alert, Button, Input, Spin, Switch, Tag } from 'antd';
import {
  ArrowsClockwise,
  CaretDown,
  CaretUp,
  ClockCounterClockwise,
  Pencil,
  Plus,
  Trash,
} from '@phosphor-icons/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppModal } from '@topos/ui/shared/ui/AppOverlay.js';

import { type MemoryPort } from '../model/memory-port.js';
import { memoryProposalSummaryOf } from '../model/memory-proposal-summary.js';
import {
  type EditableMemoryRecord,
  type MemoryHistoryView,
  type MemoryProposalView,
  type MemorySnapshot,
  type PersistentMemoryScope,
} from '../model/memory-types.js';
import { toneOfName } from '@topos/ui/shared/lib/agent-identity.js';
import { EmptyState } from '@topos/ui/shared/ui/EmptyState.js';
import {
  memoryMomentOf,
  memoryOperationLabelOf,
  memorySourceLabelOf,
  memoryTagsOf,
} from '../model/memory-center-view.js';
import { MemoryProblemsAlert } from './MemoryProblemsAlert.js';
import { OwnedPopconfirm } from '@topos/ui/shared/ui/OwnedPopconfirm.js';
import styles from './memory-center.module.css';

const EMPTY: MemorySnapshot = {
  user: [],
  workspace: null,
  recordProblems: [],
  proposals: [],
  proposalProblems: [],
  proposalFormationEnabled: false,
};

interface EditorState {
  readonly scope: PersistentMemoryScope;
  readonly record?: EditableMemoryRecord | undefined;
}

export function MemoryCenter(props: { readonly port: MemoryPort }) {
  const [snapshot, setSnapshot] = useState<MemorySnapshot>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<EditorState | null>(null);
  const [history, setHistory] = useState<{
    readonly record: EditableMemoryRecord;
    readonly result: MemoryHistoryView;
  } | null>(null);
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

  const replace = (updated: EditableMemoryRecord) => {
    setSnapshot((current) => replaceRecord(current, updated.id, updated));
  };
  const remove = async (record: EditableMemoryRecord) => {
    await props.port.remove(record);
    setSnapshot((current) => removeRecord(current, record));
  };
  const review = async (proposal: MemoryProposalView, decision: 'accept' | 'reject') => {
    await props.port.review(proposal.id, decision);
    await load();
  };
  const showHistory = async (record: EditableMemoryRecord) => {
    setHistory({ record, result: await props.port.history(record) });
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
        action={<Button icon={<ArrowsClockwise size={14} />} onClick={() => void load()} />}
      />
    );
  }
  return (
    <div className={styles.center} data-memory-center="true">
      <p className={styles.intro}>
        正式记忆仅由您或模型的显式操作产生。后台整理只生成待审核候选，接受前不会改变正式记忆。
      </p>
      <div className={styles.cardHead}>
        <div>
          <strong>生成待审核候选</strong>
          <p className={styles.editorHint}>
            成功轮次结束后在后台整理候选；必须审核后才会写入正式记忆。
          </p>
        </div>
        <Switch
          checked={snapshot.proposalFormationEnabled}
          data-memory-proposal-formation
          onChange={(enabled) => {
            void props.port.setProposalFormation(enabled).then(() => {
              setSnapshot((current) => ({ ...current, proposalFormationEnabled: enabled }));
            });
          }}
        />
      </div>
      <ProposalSection
        proposals={snapshot.proposals}
        problems={snapshot.proposalProblems}
        onReview={review}
      />
      <MemoryProblemsAlert problems={snapshot.recordProblems} />
      <MemorySection
        scope="user"
        records={snapshot.user}
        onCreate={() => setEditing({ scope: 'user' })}
        onEdit={(record) => setEditing({ scope: record.scope, record })}
        onRemove={remove}
        onHistory={showHistory}
        onToggle={async (record, always) => {
          replace(await props.port.update({ ...record, recall: always ? 'always' : 'relevant' }));
        }}
      />
      <MemorySection
        scope="workspace"
        records={snapshot.workspace}
        onCreate={() => setEditing({ scope: 'workspace' })}
        onEdit={(record) => setEditing({ scope: record.scope, record })}
        onRemove={remove}
        onHistory={showHistory}
        onToggle={async (record, always) => {
          replace(await props.port.update({ ...record, recall: always ? 'always' : 'relevant' }));
        }}
      />
      {editing === null ? null : (
        <MemoryEditor
          state={editing}
          onClose={() => setEditing(null)}
          onSave={async (draft) => {
            const saved =
              editing.record === undefined
                ? await props.port.create(draft)
                : await props.port.update({
                    ...draft,
                    id: editing.record.id,
                    revision: editing.record.revision,
                  });
            setSnapshot((current) => upsertRecord(current, saved));
            setEditing(null);
          }}
        />
      )}
      {history === null ? null : (
        <HistoryModal history={history} onClose={() => setHistory(null)} />
      )}
    </div>
  );
}

function MemorySection(props: {
  readonly scope: PersistentMemoryScope;
  readonly records: readonly EditableMemoryRecord[] | null;
  readonly onCreate: () => void;
  readonly onEdit: (record: EditableMemoryRecord) => void;
  readonly onRemove: (record: EditableMemoryRecord) => Promise<void>;
  readonly onHistory: (record: EditableMemoryRecord) => Promise<void>;
  readonly onToggle: (record: EditableMemoryRecord, always: boolean) => Promise<void>;
}) {
  const userScope = props.scope === 'user';
  return (
    <section className={styles.section} data-memory-scope={props.scope}>
      <header className={styles.sectionHead}>
        <div>
          <h3>{userScope ? '全局记忆' : '当前工作区记忆'}</h3>
          <p>
            {userScope
              ? '适用于全部工作区，适合长期偏好与稳定事实。'
              : '仅在当前工作区内可见，适合项目约定与持续背景。'}
          </p>
        </div>
        <div className={styles.actions}>
          <span className={styles.count}>{props.records?.length ?? 0}</span>
          <Button
            size="small"
            icon={<Plus size={14} />}
            disabled={props.records === null}
            data-memory-create={props.scope}
            onClick={props.onCreate}
          >
            新建
          </Button>
        </div>
      </header>
      {props.records === null ? (
        <div data-memory-unavailable="workspace">
          <EmptyState
            compact
            title="尚未打开工作区"
            description="请先从左侧选择一个工作区，再查看该工作区的长期记忆。"
          />
        </div>
      ) : null}
      {props.records?.length === 0 ? (
        <div data-memory-empty={props.scope}>
          <EmptyState
            compact
            title="还没有长期记忆"
            description="新建一条记忆，或在任务完成后审核模型整理的记忆候选。"
          />
        </div>
      ) : null}
      <div className={styles.list}>
        {props.records?.map((record) => (
          <MemoryCard key={record.id} record={record} {...props} />
        ))}
      </div>
    </section>
  );
}

function MemoryCard(props: {
  readonly record: EditableMemoryRecord;
  readonly onEdit: (record: EditableMemoryRecord) => void;
  readonly onRemove: (record: EditableMemoryRecord) => Promise<void>;
  readonly onHistory: (record: EditableMemoryRecord) => Promise<void>;
  readonly onToggle: (record: EditableMemoryRecord, always: boolean) => Promise<void>;
}) {
  const record = props.record;
  const [expanded, setExpanded] = useState(false);
  const [overflowing, setOverflowing] = useState(false);
  const textRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const text = textRef.current;
    if (text === null) {
      return;
    }
    const measure = () => {
      if (!expanded) {
        setOverflowing(text.scrollHeight > text.clientHeight + 1);
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(text);
    return () => observer.disconnect();
  }, [expanded, record.text]);
  return (
    <article
      className={styles.card}
      data-memory-record={record.id}
      data-memory-source={record.source}
    >
      <div className={styles.cardHead}>
        <div className={styles.meta}>
          <Tag className={styles.sourceTag ?? ''}>{memorySourceLabelOf(record.source)}</Tag>
          <span>{memoryMomentOf(record.updatedAt)}</span>
        </div>
        <div className={styles.actions}>
          <span>始终带入</span>
          <Switch
            size="small"
            checked={record.recall === 'always'}
            data-memory-always={record.id}
            onChange={(checked) => void props.onToggle(record, checked)}
          />
          <Button
            type="text"
            size="small"
            aria-label="查看修订历史"
            icon={<ClockCounterClockwise size={15} />}
            onClick={() => void props.onHistory(record)}
          />
          <Button
            type="text"
            size="small"
            aria-label="修改记忆"
            data-memory-edit={record.id}
            icon={<Pencil size={15} />}
            onClick={() => props.onEdit(record)}
          />
          <OwnedPopconfirm
            title="删除这条记忆？"
            description="删除会生成一份可审计修订，但该记录将不再参与召回。"
            onConfirm={() => props.onRemove(record)}
          >
            <Button type="text" size="small" aria-label="删除记忆" icon={<Trash size={15} />} />
          </OwnedPopconfirm>
        </div>
      </div>
      <p
        ref={textRef}
        className={`${styles.text ?? ''} ${expanded ? (styles.textExpanded ?? '') : (styles.textCollapsed ?? '')}`}
        data-memory-text="true"
        data-expanded={String(expanded)}
      >
        {record.text}
      </p>
      {overflowing ? (
        <Button
          type="text"
          size="small"
          className={styles.expand ?? ''}
          data-memory-expand={record.id}
          aria-expanded={expanded}
          icon={expanded ? <CaretUp size={14} /> : <CaretDown size={14} />}
          onClick={() => setExpanded((current) => !current)}
        >
          {expanded ? '收起内容' : '展开全部'}
        </Button>
      ) : null}
      {record.tags.length === 0 ? null : (
        <div className={styles.tags} data-memory-tags="true">
          {record.tags.map((tag) => (
            <Tag
              key={tag}
              variant="filled"
              className={styles.tag ?? ''}
              data-tone={toneOfName(tag)}
            >
              {tag}
            </Tag>
          ))}
        </div>
      )}
      <footer className={styles.audit}>
        <span>修订 {record.revision}</span>
        <code className={styles.id}>{record.id}</code>
      </footer>
    </article>
  );
}

function MemoryEditor(props: {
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
      onCancel={props.onClose}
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

function ProposalSection(props: {
  readonly proposals: readonly MemoryProposalView[];
  readonly problems: MemorySnapshot['proposalProblems'];
  readonly onReview: (proposal: MemoryProposalView, decision: 'accept' | 'reject') => Promise<void>;
}) {
  if (props.proposals.length === 0 && props.problems.length === 0) {
    return null;
  }
  return (
    <section className={styles.section} data-memory-proposals>
      <header>
        <h3>待审核候选</h3>
        <p>接受后才会写入正式记忆；目标已变化的候选会标记为过期。</p>
      </header>
      {props.problems.length === 0 ? null : (
        <Alert
          type="warning"
          showIcon
          data-memory-proposal-problems={props.problems.length}
          message="部分待审核候选无法读取"
          description="其余候选仍可正常审核。请更新应用后重试；若问题持续，请检查记忆存储中的候选文档。"
        />
      )}
      {props.proposals.map((proposal) => {
        const summary = memoryProposalSummaryOf(proposal);
        const operation = memoryOperationLabelOf(summary.operation);
        const detail = summary.text ?? summary.targetId;
        const tags = summary.tags.length === 0 ? '' : `标签：${summary.tags.join('、')}`;
        return (
          <article
            className={styles.card}
            key={proposal.id}
            data-memory-proposal={proposal.id}
            data-memory-proposal-operation={summary.operation}
          >
            <p className={styles.text}>{[operation, detail, tags].filter(Boolean).join(' · ')}</p>
            <p className={styles.editorHint}>{proposal.reason}</p>
            <div className={styles.actions}>
              <Button size="small" onClick={() => void props.onReview(proposal, 'reject')}>
                拒绝
              </Button>
              <Button
                type="primary"
                size="small"
                onClick={() => void props.onReview(proposal, 'accept')}
              >
                接受
              </Button>
            </div>
          </article>
        );
      })}
    </section>
  );
}

function HistoryModal(props: {
  readonly history: {
    readonly record: EditableMemoryRecord;
    readonly result: MemoryHistoryView;
  };
  readonly onClose: () => void;
}) {
  return (
    <AppModal open title="修订历史" footer={null} onCancel={props.onClose}>
      {props.history.result.problems.length === 0 ? null : (
        <Alert
          type="warning"
          showIcon
          data-memory-history-problems={props.history.result.problems.length}
          message="部分修订无法读取"
          description="其余修订仍可正常查看。请更新应用后重试；若问题持续，请检查记忆存储。"
        />
      )}
      <div className={styles.list} data-memory-history={props.history.record.id}>
        {props.history.result.revisions.map((entry) => (
          <article className={styles.card} key={`${entry.operation}:${entry.record.revision}`}>
            <div className={styles.meta}>
              <span data-memory-history-operation={entry.operation}>
                {memoryOperationLabelOf(entry.operation)}
              </span>
              <span>修订 {entry.record.revision}</span>
              <span>{memoryMomentOf(entry.at)}</span>
            </div>
            <p className={styles.text}>{entry.record.text}</p>
          </article>
        ))}
      </div>
    </AppModal>
  );
}

function replaceRecord(
  snapshot: MemorySnapshot,
  id: string,
  updated: EditableMemoryRecord,
): MemorySnapshot {
  const replace = (records: readonly EditableMemoryRecord[]) =>
    records.map((record) => (record.id === id ? updated : record));
  return updated.scope === 'user'
    ? { ...snapshot, user: replace(snapshot.user) }
    : { ...snapshot, workspace: snapshot.workspace === null ? null : replace(snapshot.workspace) };
}

function upsertRecord(snapshot: MemorySnapshot, record: EditableMemoryRecord): MemorySnapshot {
  const exists = (record.scope === 'user' ? snapshot.user : (snapshot.workspace ?? [])).some(
    (item) => item.id === record.id,
  );
  if (exists) {
    return replaceRecord(snapshot, record.id, record);
  }
  return record.scope === 'user'
    ? { ...snapshot, user: [...snapshot.user, record] }
    : {
        ...snapshot,
        workspace: snapshot.workspace === null ? null : [...snapshot.workspace, record],
      };
}

function removeRecord(snapshot: MemorySnapshot, record: EditableMemoryRecord): MemorySnapshot {
  return record.scope === 'user'
    ? { ...snapshot, user: snapshot.user.filter((item) => item.id !== record.id) }
    : {
        ...snapshot,
        workspace: snapshot.workspace?.filter((item) => item.id !== record.id) ?? null,
      };
}
