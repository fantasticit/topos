import { replaceRecord, upsertRecord, removeRecord } from './memory-snapshot.js';
import { Alert, Button, Modal, Popconfirm, Spin, Switch, Tag } from 'antd';
import { ChevronDown, ChevronUp, History, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import { memoryProposalSummaryOf } from './memory-commands.js';
import type {
  EditableMemoryRecord,
  MemoryHistoryView,
  MemoryProposalView,
  MemorySnapshot,
  PersistentMemoryScope,
} from './memory-commands.js';
import {
  memoryMomentOf,
  memoryOperationLabelOf,
  memorySourceLabelOf,
} from './memory-center-view.js';
import type { MemoryPort } from './use-memory.js';
import { MemoryProblemsAlert } from './MemoryProblemsAlert.js';
import styles from './memory-center.module.css';
import { EmptyState } from './EmptyState.js';
import { toneOfName } from './visual-helpers.js';

const EMPTY: MemorySnapshot = {
  user: [],
  workspace: null,
  recordProblems: [],
  proposals: [],
  proposalProblems: [],
  proposalFormationEnabled: false,
};

import { MemoryEditor, type EditorState } from './MemoryEditor.js';

export function MemoryCenter(props: { readonly port: MemoryPort }) {
  const [snapshot, setSnapshot] = useState<MemorySnapshot>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [operationError, setOperationError] = useState('');
  const generation = useRef(0);
  const currentPort = useRef(props.port);
  currentPort.current = props.port;
  const mounted = useRef(true);
  const active = () => mounted.current && currentPort.current === props.port;
  const perform = async (operation: () => Promise<void>): Promise<void> => {
    setOperationError('');
    try {
      await operation();
    } catch (cause) {
      if (active()) {
        setOperationError(cause instanceof Error ? cause.message : String(cause));
      }
    }
  };
  const [editing, setEditing] = useState<EditorState | null>(null);
  const [history, setHistory] = useState<{
    readonly record: EditableMemoryRecord;
    readonly result: MemoryHistoryView;
  } | null>(null);
  const load = useCallback(async () => {
    const request = ++generation.current;
    setLoading(true);
    setError('');
    try {
      const snapshot = await props.port.load();
      if (generation.current === request) {
        setSnapshot(snapshot);
      }
    } catch (cause) {
      if (generation.current !== request) {
        return;
      }
      setError(
        `记忆内容读取失败，本页暂时无法呈现：${
          cause instanceof Error ? cause.message : String(cause)
        } 请确认后台服务可用后重试。`,
      );
    } finally {
      if (generation.current === request) {
        setLoading(false);
      }
    }
  }, [props.port]);
  useEffect(() => {
    mounted.current = true;
    setEditing(null);
    setHistory(null);
    setOperationError('');
    void load();
    return () => {
      mounted.current = false;
      generation.current += 1;
    };
  }, [load]);

  const replace = (updated: EditableMemoryRecord) => {
    if (active()) {
      setSnapshot((current) => replaceRecord(current, updated.id, updated));
    }
  };
  const remove = (record: EditableMemoryRecord) =>
    perform(async () => {
      await props.port.remove(record);
      if (active()) {
        setSnapshot((current) => removeRecord(current, record));
      }
    });
  const review = (proposal: MemoryProposalView, decision: 'accept' | 'reject') =>
    perform(async () => {
      await props.port.review(proposal.id, decision);
      if (active()) {
        await load();
      }
    });
  const showHistory = (record: EditableMemoryRecord) =>
    perform(async () => {
      const result = await props.port.history(record);
      if (active()) {
        setHistory({ record, result });
      }
    });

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
      {operationError === '' ? null : (
        <Alert
          type="error"
          data-memory-operation-error
          title="记忆操作未完成"
          description={operationError}
        />
      )}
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
            void perform(async () => {
              await props.port.setProposalFormation(enabled);
              if (active()) {
                setSnapshot((current) => ({ ...current, proposalFormationEnabled: enabled }));
              }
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
        onToggle={(record, always) =>
          perform(async () => {
            replace(await props.port.update({ ...record, recall: always ? 'always' : 'relevant' }));
          })
        }
      />
      <MemorySection
        scope="workspace"
        records={snapshot.workspace}
        onCreate={() => setEditing({ scope: 'workspace' })}
        onEdit={(record) => setEditing({ scope: record.scope, record })}
        onRemove={remove}
        onHistory={showHistory}
        onToggle={(record, always) =>
          perform(async () => {
            replace(await props.port.update({ ...record, recall: always ? 'always' : 'relevant' }));
          })
        }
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
            if (active()) {
              setSnapshot((current) => upsertRecord(current, saved));
              setEditing(null);
            }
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
            icon={<History size={15} />}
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
          <Popconfirm
            title="删除这条记忆？"
            description="删除会生成一份可审计修订，但该记录将不再参与召回。"
            onConfirm={() => props.onRemove(record)}
          >
            <Button type="text" size="small" aria-label="删除记忆" icon={<Trash2 size={15} />} />
          </Popconfirm>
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
          icon={expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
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
    <Modal open title="修订历史" footer={null} onCancel={props.onClose}>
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
    </Modal>
  );
}
