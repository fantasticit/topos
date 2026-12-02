import { TaskRuntimeControls } from './TaskRuntimeControls.js';
import { t } from '@/shared/i18n/locale.js';
import type { TreeDataNode } from 'antd';
import {
  branchNodes,
  taskRefKey,
  type BranchItem,
  type BranchLink,
  type BranchNode,
} from '../../model/branch-tree.js';
import { useTaskManagement } from './task-management-context.js';
import { Button, Checkbox, Input, Select, Space, Spin, Switch, Tag, Tree } from 'antd';
import { useState } from 'react';
import { AppModal } from '@/shared/ui/AppOverlay.js';
import { useTaskRequest } from './task-session-context.js';
import { useTaskResource } from './use-task-resource.js';
import type { TaskRef, MessageAnchor } from '../../model/history-actions.js';
import styles from './task-management.module.css';
interface Recovery {
  ref: TaskRef;
  runId: string;
  revision: number;
  canContinue: boolean;
  reason: string;
}
export function TaskManagementDialog(props: { kind: string; onClose(): void }) {
  const titles: Record<string, string> = {
    branches: t('任务分支'),
    controls: t('任务控制'),
    recovery: t('恢复中断任务'),
    search: t('搜索任务正文'),
  };
  return (
    <AppModal
      open
      title={titles[props.kind]}
      width={({ branches: 620, search: 680 } as Record<string, number>)[props.kind] ?? 460}
      onCancel={props.onClose}
      footer={<Button onClick={props.onClose}>{t('关闭')}</Button>}
    >
      {props.kind === 'branches' ? <BranchContent onClose={props.onClose} /> : null}
      {props.kind === 'controls' ? <ControlContent /> : null}
      {props.kind === 'recovery' ? <RecoveryContent /> : null}
      {props.kind === 'search' ? <SearchContent onClose={props.onClose} /> : null}
    </AppModal>
  );
}
function ResourceState(props: { busy: boolean; error: string; retry(): void }) {
  return (
    <>
      {props.error ? (
        <div role="alert" className={styles.notice}>
          {props.error}
          <Button size="small" onClick={props.retry}>
            重试
          </Button>
        </div>
      ) : null}
      {props.busy ? <Spin /> : null}
    </>
  );
}
function BranchContent({ onClose }: { onClose(): void }) {
  const { session, runtime } = useTaskRequest();
  const resource = useTaskResource<{
    items: BranchItem[];
    links: BranchLink[];
    truncated: boolean;
  }>('task.branches.list', {
    ...session?.ref,
  });
  const [selected, setSelected] = useState<string>();
  const items = resource.value?.items ?? [];
  const selectedItem = items.find((item) => taskRefKey(item) === selected);
  return (
    <>
      <ResourceState {...resource} retry={() => void resource.load()} />
      {!resource.busy && !items.length ? <p>{t('当前任务尚无其他分支。')}</p> : null}
      <Tree
        selectedKeys={selected ? [selected] : []}
        onSelect={(keys) => setSelected(keys[0] as string)}
        height={320}
        treeData={branchNodes(items, resource.value?.links ?? []).map(function nodeOf(
          node: BranchNode,
        ): TreeDataNode {
          const current =
            session?.ref.sessionId === node.item.sessionId &&
            session.ref.workspaceId === node.item.workspaceId;
          const title =
            node.item.title ||
            session?.sessions.find(
              (row) =>
                row.sessionId === node.item.sessionId && row.workspaceId === node.item.workspaceId,
            )?.preview ||
            t('未命名任务');
          return {
            key: node.key,
            title: (
              <>
                {node.item.accessible === false ? t('原任务已不可用') : title}
                {current ? <Tag>{t('当前分支')}</Tag> : null}
              </>
            ),
            disabled: node.item.accessible === false,
            children: node.children.map(nodeOf),
          };
        })}
      />
      {resource.value?.truncated ? (
        <p className={styles.notice}>任务族较大，当前仅显示部分分支。</p>
      ) : null}
      <Button
        type="primary"
        disabled={!selectedItem}
        onClick={() => {
          if (selectedItem) {
            runtime.open(selectedItem.workspaceId, selectedItem.sessionId);
            onClose();
          }
        }}
      >
        打开所选分支
      </Button>
    </>
  );
}
function ControlContent() {
  const { session, call } = useTaskRequest();
  const resource = useTaskResource<{ revision: number; notificationsMuted: boolean }>(
    'task.organize.get',
    { ...session?.ref },
  );
  return (
    <>
      <ResourceState {...resource} retry={() => void resource.load()} />
      <div className={styles.row}>
        <div>
          <strong>{t('当前任务通知')}</strong>
          <p className={styles.notice}>静音不影响未读与待确认事项。</p>
        </div>
        <Switch
          aria-label={t('当前任务通知')}
          checked={resource.value ? !resource.value.notificationsMuted : false}
          disabled={!resource.value || resource.busy}
          onChange={(enabled) =>
            void resource.execute(() =>
              call('task.organize.patch', {
                ...session?.ref,
                expectedRevision: resource.value!.revision,
                patch: { notificationsMuted: !enabled },
              }),
            )
          }
        />
      </div>
      <TaskRuntimeControls
        port={session?.runtimeControls}
        taskRef={session?.ref ?? { workspaceId: '', sessionId: '' }}
      />
    </>
  );
}
function RecoveryContent() {
  const { call, session, active } = useTaskRequest();
  const resource = useTaskResource<{ items: Recovery[]; incompleteWorkspaceIds: string[] }>(
    'task.recovery.list',
  );
  const [selected, setSelected] = useState<string[]>([]);
  const [notice, setNotice] = useState('');
  const [pending, setPending] = useState<{ item: Recovery; requestId: string }>();
  const recover = async () => {
    for (const item of resource.value?.items ?? []) {
      if (!selected.includes(item.runId) || !item.canContinue) {
        continue;
      }
      const requestId =
        pending?.item.runId === item.runId ? pending.requestId : crypto.randomUUID();
      setPending({ item, requestId });
      const result = (await call('task.recovery.continue', {
        ...item.ref,
        runId: item.runId,
        expectedRevision: item.revision,
        requestId,
        continueAsNew: true,
      })) as { status: string };
      if (!active()) {
        return;
      }
      if (result.status !== 'accepted') {
        setNotice('输入接收状态待核对，请勿重复继续。');
        return;
      }
      setPending(undefined);
    }
    setNotice('所选任务已提交继续请求。');
  };
  return (
    <>
      <ResourceState {...resource} retry={() => void resource.load()} />
      {resource.value?.items.map((item) => (
        <div className={styles.row} key={item.runId}>
          <Checkbox
            disabled={!item.canContinue || resource.busy}
            checked={selected.includes(item.runId)}
            onChange={(e) =>
              setSelected(
                e.target.checked
                  ? [...selected, item.runId]
                  : selected.filter((id) => id !== item.runId),
              )
            }
          >
            {session?.sessions.find(
              (row) =>
                row.sessionId === item.ref.sessionId && row.workspaceId === item.ref.workspaceId,
            )?.preview || t('中断任务')}
          </Checkbox>
          <span className={styles.notice}>
            {item.canContinue ? t('可作为新输入继续') : t('接收状态未知，需先核对')}
          </span>
        </div>
      ))}
      {resource.value?.items.length === 0 ? <p>{t('没有需要恢复的任务。')}</p> : null}
      {resource.value?.incompleteWorkspaceIds.length ? (
        <p className={styles.notice}>部分工作区未能读取，可重试核对。</p>
      ) : null}
      <p className={styles.notice}>继续会提交一条明确的新输入，不重放接收状态未知的请求。</p>
      <Button
        type="primary"
        disabled={!selected.length || resource.busy || pending !== undefined}
        onClick={() => void resource.execute(recover)}
      >
        继续所选任务
      </Button>
      {pending ? (
        <Button
          onClick={() =>
            void resource.execute(async () => {
              const result = (await call('task.recovery.status', {
                requestId: pending.requestId,
              })) as { status: string } | null;
              if (!active()) {
                return;
              }
              if (result?.status === 'accepted') {
                setPending(undefined);
                setNotice('继续请求已接收。');
              } else {
                setNotice('接收状态仍待核对，请保留当前记录。');
              }
            })
          }
        >
          核对接收状态
        </Button>
      ) : null}
      <p role="status">{notice}</p>
    </>
  );
}
interface SearchHit {
  ref: TaskRef;
  anchor: MessageAnchor;
  snippet: string;
}
function SearchContent({ onClose }: { onClose(): void }) {
  const management = useTaskManagement();
  const { call, runtime, active } = useTaskRequest();
  const [query, setQuery] = useState('');
  const [workspace, setWorkspace] = useState('all');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [coverage, setCoverage] = useState('');
  const resource = useTaskResource('history.index.status');
  const search = async (more = false) => {
    const result = (await call('history.search', {
      query,
      ...(workspace === 'all' ? {} : { workspaceIds: [workspace] }),
      ...(more && cursor ? { cursor } : {}),
      pageSize: 20,
    })) as {
      items: SearchHit[];
      cursor: string | null;
      coverage: { truncated: boolean; incompleteWorkspaceIds: string[] };
    };
    if (!active()) {
      return;
    }
    setHits(more ? [...hits, ...result.items] : result.items);
    setCursor(result.cursor);
    setCoverage(
      result.coverage.truncated || result.coverage.incompleteWorkspaceIds.length
        ? '当前结果未覆盖全部历史，可缩小范围后重试。'
        : '仅检索本机可访问正文；语义检索未连接。',
    );
  };
  return (
    <>
      <Space wrap>
        <Input.Search
          aria-label={t('搜索任务正文')}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setCursor(null);
          }}
          onSearch={() => void resource.execute(() => search())}
          placeholder={t('输入正文关键词')}
        />
        <Select
          aria-label={t('搜索工作区')}
          value={workspace}
          onChange={(value) => {
            setWorkspace(value);
            setCursor(null);
          }}
          options={[
            { value: 'all', label: t('全部工作区') },
            ...runtime.workspaces.map((item) => ({ value: item.id, label: item.name })),
          ]}
        />
      </Space>
      <ResourceState {...resource} retry={() => void resource.execute(() => search())} />
      <p className={styles.notice}>{coverage}</p>
      {hits.map((hit) => (
        <Button
          block
          className={styles.searchHit ?? ''}
          key={`${hit.ref.workspaceId}/${hit.ref.sessionId}/${hit.anchor.seq}`}
          onClick={() => {
            management?.setPendingReveal(hit);
            runtime.open(hit.ref.workspaceId, hit.ref.sessionId);
            onClose();
          }}
        >
          {hit.snippet}
        </Button>
      ))}
      {cursor ? (
        <Button onClick={() => void resource.execute(() => search(true))}>{t('加载更多')}</Button>
      ) : null}
      {!resource.busy && query && !hits.length ? <p>{t('没有匹配的任务正文。')}</p> : null}
    </>
  );
}
