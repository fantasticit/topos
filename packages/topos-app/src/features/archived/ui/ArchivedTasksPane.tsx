import { Alert, Button, Input, Select } from 'antd';
import { Archive, SearchX, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';

import {
  matchArchived,
  type ArchivedPort,
  type ArchivedTaskPage,
  type ArchivedTaskRow,
} from '@/features/archived/model/index.js';
import { ArchivedTaskRows } from '@/features/archived/ui/ArchivedTaskRows.js';
import styles from '@/features/archived/ui/archived-tasks.module.css';
import type { ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';
import { confirmOverlay } from '@/shared/ui/AppOverlay.js';
import { EmptyState } from '@/shared/ui/EmptyState.js';

const ALL = '__all__';
const EMPTY_PAGE: ArchivedTaskPage = { tasks: [], unreadable: [] };

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 「设置 → 已归档任务」。
 *
 * 归档只打标记（宿主 `archived-sessions.ts`），所以这一页上的三个动作分量差得很远：
 * **恢复无损、删除拿走字节**。因此只有删除要过确认框，且确认文案必须把范围、条数与
 * 「产生的文件与产物仍保留」一起说出来——不写最后那半句，用户会按最坏的假设去理解删除。
 *
 * 失败一律**保留那一行**并就地说出来：乐观移除会让用户以为恢复成功了，而任务列表里
 * 根本没有它。
 */
export function ArchivedTasksPane(props: {
  readonly port: ArchivedPort;
  readonly workspaceId: string;
  readonly workspaces: readonly ListedWorkspace[];
}) {
  const [scope, setScope] = useState<string>(props.workspaceId);
  const [page, setPage] = useState<ArchivedTaskPage>(EMPTY_PAGE);
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const { port } = props;
  const refresh = useCallback(
    async (target: string) => {
      setPage(await port.list(target === ALL ? undefined : target));
    },
    [port],
  );
  useEffect(() => {
    void refresh(scope).catch((cause: unknown) => {
      setError(messageOf(cause));
    });
  }, [refresh, scope]);
  const perform = (row: ArchivedTaskRow, action: () => Promise<void>) => {
    setError('');
    setBusyId(row.sessionId);
    void action()
      .then(() => refresh(scope))
      .catch((cause: unknown) => {
        setError(messageOf(cause));
      })
      .finally(() => {
        setBusyId(null);
      });
  };
  const restore = (row: ArchivedTaskRow) => {
    perform(row, async () => {
      await port.unarchive({ sessionId: row.sessionId, workspaceId: row.workspaceId });
    });
  };
  const remove = (row: ArchivedTaskRow) => {
    confirmOverlay({
      title: '永久删除该任务？',
      content: `将删除这条任务的全部对话记录与运行日志。它产生的文件与产物保留在「我的文件」中。此操作无法撤销。`,
      okText: '永久删除',
      okButtonProps: { danger: true },
      onOk: () => {
        perform(row, async () => {
          await port.remove({ sessionId: row.sessionId, workspaceId: row.workspaceId });
        });
      },
    });
  };
  const shown = useMemo(
    () => page.tasks.filter((row) => matchArchived(row, query)),
    [page.tasks, query],
  );
  const purge = () => {
    const target = scope === ALL ? undefined : scope;
    const where =
      target === undefined ? '全部工作区' : `工作区 ${nameOf(props.workspaces, target)}`;
    confirmOverlay({
      title: '删除全部已归档任务？',
      content: `将永久删除${where}中的 ${page.tasks.length} 个已归档任务及其对话记录与运行日志。任务列表中的任务与「我的文件」不受影响。此操作无法撤销。`,
      okText: '全部删除',
      okButtonProps: { danger: true },
      onOk: () => {
        setError('');
        void port
          .purge(target)
          .then(async (outcome) => {
            await refresh(scope);
            if (outcome.failed > 0) {
              setError(
                `已删除 ${outcome.deleted} 个，${outcome.failed} 个未能删除。请稍后重试，或在诊断中查看原因。`,
              );
            }
          })
          .catch((cause: unknown) => {
            setError(messageOf(cause));
          });
      },
    });
  };
  return (
    <div className={styles.pane} data-archived-pane="true">
      <div className={styles.tools}>
        <Input
          type="search"
          allowClear
          aria-label="搜索已归档任务"
          placeholder="搜索已归档任务"
          className={styles.search ?? ''}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
          }}
        />
        <Select
          /*
           * 两个选项**不值得一条虚拟列表**：`virtual` 开着时选项由 rc-virtual-list
           * 按容器高度算，而这一格的下拉只有"当前工作区"与"全部工作区"两项。
           */
          virtual={false}
          aria-label="选择范围"
          className={styles.scope ?? ''}
          value={scope}
          onChange={(next: string) => {
            setQuery('');
            setScope(next);
          }}
          options={[
            {
              value: props.workspaceId,
              label: `当前工作区：${nameOf(props.workspaces, props.workspaceId)}`,
            },
            { value: ALL, label: '全部工作区' },
          ]}
        />
        <span className={styles.count}>共 {page.tasks.length} 个已归档任务</span>
        {/* 一条可删的都没有时不摆这颗危险按钮：点了什么也不会发生的按钮比没有更糟。 */}
        {page.tasks.length === 0 ? null : (
          <Button danger htmlType="button" icon={<Trash2 size={14} />} onClick={purge}>
            全部删除
          </Button>
        )}
      </div>
      {error === '' ? null : (
        <Alert type="error" showIcon role="alert" className={styles.alert ?? ''} message={error} />
      )}
      {page.unreadable.map((workspaceId) => (
        <Alert
          key={workspaceId}
          type="warning"
          showIcon
          className={styles.alert ?? ''}
          data-testid={`archived-unreadable-${workspaceId}`}
          message={`工作区 ${nameOf(props.workspaces, workspaceId)} 暂时无法读取，其中的已归档任务未列出。`}
          action={
            <Button
              size="small"
              htmlType="button"
              onClick={() => {
                void refresh(scope);
              }}
            >
              重试
            </Button>
          }
        />
      ))}
      <ArchivedList
        rows={shown}
        empty={page.tasks.length === 0}
        grouped={scope === ALL}
        busyId={busyId}
        nameOf={(workspaceId) => nameOf(props.workspaces, workspaceId)}
        onRestore={restore}
        onRemove={remove}
        onClearQuery={() => {
          setQuery('');
        }}
      />
    </div>
  );
}

/**
 * 三种"列表里没有东西"要分开说：**一条都没归档过**、**搜索没匹配上**、**有东西**。
 * 前两种混成一句的话，用户读到"还没有已归档的任务"时手里正打着字。
 */
function ArchivedList(props: {
  readonly rows: readonly ArchivedTaskRow[];
  readonly empty: boolean;
  readonly grouped: boolean;
  readonly busyId: string | null;
  readonly nameOf: (workspaceId: string) => string;
  readonly onRestore: (row: ArchivedTaskRow) => void;
  readonly onRemove: (row: ArchivedTaskRow) => void;
  readonly onClearQuery: () => void;
}) {
  if (props.empty) {
    return (
      <div data-testid="archived-empty">
        <EmptyState
          icon={<Archive size={18} />}
          title="还没有已归档的任务"
          description="在任务列表中点击任务右侧的归档按钮，任务会收纳到这里，随时可以恢复。"
        />
      </div>
    );
  }
  if (props.rows.length === 0) {
    return (
      <div data-testid="archived-no-match">
        <EmptyState
          icon={<SearchX size={18} />}
          title="没有找到匹配的已归档任务"
          description="试试其他关键词，或切换到全部工作区继续查找。"
          action={
            <Button htmlType="button" onClick={props.onClearQuery}>
              清除搜索
            </Button>
          }
        />
      </div>
    );
  }
  return (
    <ArchivedTaskRows
      rows={props.rows}
      grouped={props.grouped}
      busyId={props.busyId}
      nameOf={props.nameOf}
      onRestore={props.onRestore}
      onRemove={props.onRemove}
    />
  );
}

/** 工作区在界面上一律显示它的名字；名册里没有时退回标识，不显示空白。 */
function nameOf(workspaces: readonly ListedWorkspace[], workspaceId: string): string {
  return workspaces.find((one) => one.id === workspaceId)?.name ?? workspaceId;
}
