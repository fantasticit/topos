import { MemoryReadState } from './MemoryReadState.js';
import { Alert, ConfigProvider, Tag } from 'antd';
import { Button, Switch } from '@topos/ui/controls.js';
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
import { RefreshIcon } from '@topos/ui/shared/ui/RefreshIcon.js';
import { AppModal } from '@topos/ui/shared/ui/AppOverlay.js';

import { type MemoryPort } from '../model/memory-port.js';
import { replaceRecord, upsertRecord, removeRecord } from '../model/memory-snapshot.js';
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
} from '../model/memory-center-view.js';
import { MemoryProblemsAlert } from './MemoryProblemsAlert.js';
import { OwnedPopconfirm } from '@topos/ui/shared/ui/OwnedPopconfirm.js';
import styles from './memory-center.module.css';
import { MemoryEditor, type EditorState } from './MemoryEditor.js';
import { useMemoryAction } from './use-memory-action.js';

const EMPTY: MemorySnapshot = {
  user: [],
  workspace: null,
  recordProblems: [],
  proposals: [],
  proposalProblems: [],
  proposalFormationEnabled: false,
  proposalFormationBlockedReason: null,
};

export function MemoryCenter(props: { readonly port: MemoryPort }) {
  const action = useMemoryAction();
  const [snapshot, setSnapshot] = useState<MemorySnapshot>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const request = useRef(0);

  const [error, setError] = useState('');
  const [editing, setEditing] = useState<EditorState | null>(null);
  const [history, setHistory] = useState<{
    readonly record: EditableMemoryRecord;
    readonly result: MemoryHistoryView;
  } | null>(null);
  const load = useCallback(async () => {
    const revision = ++request.current;
    setLoading(true);
    setError('');
    try {
      const result = await props.port.load();
      if (revision === request.current) {
        setSnapshot(result);
        setLoaded(true);
      }
    } catch (cause) {
      if (revision === request.current) {
        setError(cause instanceof Error ? cause.message : '请求未完成，请稍后重试。');
      }
    } finally {
      if (revision === request.current) {
        setLoading(false);
      }
    }
  }, [props.port]);
  useEffect(() => {
    setLoaded(false);
    void load();
    return () => {
      request.current += 1;
    };
  }, [load]);

  const replace = (updated: EditableMemoryRecord) => {
    setSnapshot((current) => replaceRecord(current, updated.id, updated));
  };
  const remove = (record: EditableMemoryRecord) =>
    action.execute('无法删除记忆', async () => {
      await props.port.remove(record);
      setSnapshot((current) => removeRecord(current, record));
    });
  const review = (proposal: MemoryProposalView, decision: 'accept' | 'reject') =>
    action.execute('无法提交审核', async () => {
      await props.port.review(proposal.id, decision);
      setSnapshot((current) => ({
        ...current,
        proposals: current.proposals.filter((item) => item.id !== proposal.id),
      }));
      try {
        setSnapshot(await props.port.load());
      } catch {
        action.setFeedback({
          type: 'warning',
          title: '审核已完成，列表未更新',
          description: '读取最新列表时出现问题。请刷新状态查看结果，无需再次审核。',
        });
      }
    });
  const showHistory = (record: EditableMemoryRecord) =>
    action.execute('无法读取历史记录', async () => {
      setHistory({ record, result: await props.port.history(record) });
    });
  const toggle = (record: EditableMemoryRecord, always: boolean) =>
    action.execute('无法更新使用方式', async () => {
      replace(await props.port.update({ ...record, recall: always ? 'always' : 'relevant' }));
    });

  return (
    <ConfigProvider componentDisabled={action.pending}>
      <div
        className={styles.center}
        data-memory-center="true"
        aria-busy={loading || action.pending}
      >
        <p className={styles.intro}>管理跨对话保留的偏好、约定与背景信息。</p>
        <Button
          className={styles.refresh ?? ''}
          data-memory-refresh
          icon={
            <RefreshIcon waiting={loaded && loading}>
              <ArrowsClockwise size={14} />
            </RefreshIcon>
          }
          aria-busy={loading}
          aria-disabled={loading || action.pending}
          onClick={() => {
            if (!loading && !action.pending) {
              void action.execute('无法刷新状态', load);
            }
          }}
        >
          刷新状态
        </Button>
        <MemoryReadState error={error} waiting={!loaded && loading} />
        {loaded ? (
          <>
            {action.feedback === null ? null : (
              <Alert
                role="alert"
                type={action.feedback.type}
                showIcon
                data-memory-operation-error={action.feedback.type === 'error' ? true : undefined}
                data-memory-operation-warning={
                  action.feedback.type === 'warning' ? true : undefined
                }
                title={action.feedback.title}
                description={action.feedback.description}
              />
            )}
            {snapshot.proposalFormationBlockedReason === null ? null : (
              <Alert
                type="warning"
                showIcon
                title="自动整理暂不可用"
                description={snapshot.proposalFormationBlockedReason}
              />
            )}
            <div className={styles.formation}>
              <div>
                <strong>自动整理记忆</strong>
                <p className={styles.editorHint}>从已完成的对话中提取记忆建议，由您审核后应用。</p>
              </div>
              <Switch
                checked={snapshot.proposalFormationEnabled}
                disabled={
                  action.pending ||
                  (!snapshot.proposalFormationEnabled &&
                    snapshot.proposalFormationBlockedReason !== null)
                }
                data-memory-proposal-formation
                onChange={(enabled) => {
                  void action.execute('无法保存自动整理设置', async () => {
                    await props.port.setProposalFormation(enabled);
                    setSnapshot((current) => ({ ...current, proposalFormationEnabled: enabled }));
                  });
                }}
              />
            </div>
            <ProposalSection
              proposals={snapshot.proposals}
              problems={snapshot.proposalProblems}
              records={[...snapshot.user, ...(snapshot.workspace ?? [])]}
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
              onToggle={toggle}
            />
            <MemorySection
              scope="workspace"
              records={snapshot.workspace}
              onCreate={() => setEditing({ scope: 'workspace' })}
              onEdit={(record) => setEditing({ scope: record.scope, record })}
              onRemove={remove}
              onHistory={showHistory}
              onToggle={toggle}
            />
            {editing === null ? null : (
              <MemoryEditor
                state={editing}
                onClose={() => setEditing(null)}
                onSave={(draft) =>
                  action.run(async () => {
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
                  })
                }
              />
            )}
            {history === null ? null : (
              <HistoryModal history={history} onClose={() => setHistory(null)} />
            )}
          </>
        ) : null}
      </div>
    </ConfigProvider>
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
              ? '适用于所有工作区，用于保存个人偏好和通用信息。'
              : '仅用于当前工作区，用于保存项目约定和背景信息。'}
          </p>
        </div>
        <div className={styles.actions}>
          <span className={styles.count}>{props.records?.length ?? 0}</span>
          <Button
            size="small"
            icon={<Plus size={14} />}
            {...(props.records === null ? { disabled: true } : {})}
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
            title="暂无记忆"
            description="新建记忆，保存后续对话需要使用的偏好、约定或背景信息。"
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
          <span>始终使用</span>
          <Switch
            size="small"
            checked={record.recall === 'always'}
            data-memory-always={record.id}
            onChange={(checked) => void props.onToggle(record, checked)}
          />
          <Button
            type="text"
            size="small"
            aria-label="查看历史记录"
            icon={<ClockCounterClockwise size={15} />}
            onClick={() => void props.onHistory(record)}
          />
          <Button
            type="text"
            size="small"
            aria-label="编辑记忆"
            data-memory-edit={record.id}
            icon={<Pencil size={15} />}
            onClick={() => props.onEdit(record)}
          />
          <OwnedPopconfirm
            title="删除这条记忆？"
            description="删除后，新一轮对话将不再使用这条记忆。历史记录仍会保留。"
            okText="删除"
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
        <span>版本 {record.revision}</span>
      </footer>
    </article>
  );
}

function ProposalSection(props: {
  readonly proposals: readonly MemoryProposalView[];
  readonly problems: MemorySnapshot['proposalProblems'];
  readonly records: readonly EditableMemoryRecord[];
  readonly onReview: (proposal: MemoryProposalView, decision: 'accept' | 'reject') => Promise<void>;
}) {
  if (props.proposals.length === 0 && props.problems.length === 0) {
    return null;
  }
  return (
    <section className={styles.section} data-memory-proposals>
      <header>
        <h3>待审核</h3>
        <p>确认后将应用以下记忆变更。</p>
      </header>
      <MemoryProblemsAlert kind="proposal" problems={props.problems} />
      {props.proposals.map((proposal) => {
        const summary = memoryProposalSummaryOf(proposal);
        const operation = memoryOperationLabelOf(summary.operation);
        const target = props.records.find(
          (record) => record.id === proposal.target?.id && record.scope === proposal.target.scope,
        );
        // 目标变化也可能是写入已完成、审核状态待补齐，不能据此阻断 owner 的恢复判断。
        const targetChanged =
          proposal.operation !== 'add' &&
          (target === undefined || target.revision !== proposal.target?.expectedRevision);
        const detail = summary.text ?? target?.text;
        const tags = summary.tags.length === 0 ? '' : `标签：${summary.tags.join('、')}`;
        return (
          <article
            className={styles.card}
            key={proposal.id}
            data-memory-proposal={proposal.id}
            data-memory-proposal-operation={summary.operation}
          >
            <p className={styles.text}>{[operation, detail, tags].filter(Boolean).join(' · ')}</p>
            <p className={styles.editorHint}>
              {targetChanged
                ? '原记忆已变化或暂不可用。应用时将核对处理结果，已失效的建议不会修改记忆。'
                : proposal.reason}
            </p>
            <div className={styles.actions}>
              <Button size="small" onClick={() => void props.onReview(proposal, 'reject')}>
                忽略
              </Button>
              <Button
                type="primary"
                size="small"
                onClick={() => void props.onReview(proposal, 'accept')}
              >
                应用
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
    <AppModal open title="历史记录" footer={null} onCancel={props.onClose}>
      <MemoryProblemsAlert kind="history" problems={props.history.result.problems} />
      <div className={styles.list} data-memory-history={props.history.record.id}>
        {props.history.result.revisions.map((entry) => (
          <article className={styles.card} key={`${entry.operation}:${entry.record.revision}`}>
            <div className={styles.meta}>
              <span data-memory-history-operation={entry.operation}>
                {memoryOperationLabelOf(entry.operation)}
              </span>
              <span>版本 {entry.record.revision}</span>
              <span>{memoryMomentOf(entry.at)}</span>
            </div>
            <p className={styles.text}>{entry.record.text}</p>
          </article>
        ))}
      </div>
    </AppModal>
  );
}
