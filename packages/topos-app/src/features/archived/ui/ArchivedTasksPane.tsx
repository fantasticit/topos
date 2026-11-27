import { WaitButton } from '@topos/ui/shared/ui/WaitButton.js';
import { WaitSkeleton } from '@topos/ui/shared/ui/WaitSkeleton.js';
import { Alert, Select } from 'antd';
import { Button, Input } from '@topos/ui/controls.js';
import { Archive, ZoomOut as MagnifyingGlassMinus, Trash2 as Trash } from '@topos/ui/icons.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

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
import { quotedPageTitle, useFilePageTitle } from '@/shared/ui/FilePageTitleProvider.js';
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
  const [scope, setScope] = useState<string>(props.workspaceId === '' ? ALL : props.workspaceId);
  const [page, setPage] = useState<ArchivedTaskPage>(EMPTY_PAGE);
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  /*
   * **首屏不许写「还没有已归档的任务」。** 初始状态与"宿主说这里是空的"在数据上
   * 长得一模一样，直接照 `tasks.length === 0` 画的话，列表还在飞的时候屏幕上是一句
   * 假话；端口挂住时它就是终态。
   */
  const [loading, setLoading] = useState(true);
  const [purging, setPurging] = useState(false);
  const { port } = props;
  // 文件列表页的名字取自插件清单；没有这一页时，两句确认文案都不指路。
  const filePage = quotedPageTitle(useFilePageTitle());
  const kept = filePage === undefined ? '' : `在${filePage}中`;
  const unaffectedPage = filePage === undefined ? '' : `与${filePage}`;
  /**
   * 取一页回来。
   *
   * **`silent` 那一档不掀骨架**：恢复或删除掉一行之后也要重取，但那次重取不该把整张表
   * 换成骨架——用户操作的是一行，其余各行凭什么消失，而那一行自己的转圈也会跟着列表
   * 一起没掉。
   *
   * **每次取数带一张票，过期的响应什么都不改。** 少了这张票，两条现实路径都会让这一页
   * 说出上一个范围的数字，而那个数字会被原样写进「将永久删除…N 个」这句不可撤销的确认：
   *
   *  - **乱序返回**：列「全部工作区」要扫每个工作区的每条日志读首句，比列单个工作区慢
   *    得多，一来一回的延迟倒置是常态。先回来的那个把 `loading` 清成 false，后回来的那个
   *    静默盖掉 `page`——此后范围是新的、条数是旧的，而两道 `loading` 门都已经开了。
   *  - **`silent` 撞上非 `silent`**：恢复一行（silent 在飞）之后立刻切范围（骨架立起），
   *    silent 那条先回来，它的 `finally` 会把**别人的**骨架拆掉。
   */
  const ticket = useRef(0);
  /*
   * **"现在是哪个范围"要随手拿得到。**
   *
   * 行内动作（恢复、删除）完成之后要重取一次，而那次重取如果用闭包里捕获的 `scope`，
   * 取的就是**按下按钮那一刻**的范围——用户完全可以在动作回来之前把范围切走，那时这次
   * 重取的票是最新的，于是它赢，屏幕上又变成"范围是新的、条数是旧的"。让它从这里取
   * 当前值，最新的那张票就永远属于最新的那个范围。
   */
  const current = useRef(scope);
  useEffect(() => {
    current.current = scope;
  }, [scope]);
  const refresh = useCallback(
    async (target: string, silent = false) => {
      const mine = (ticket.current += 1);
      if (!silent) {
        setLoading(true);
      }
      try {
        const next = await port.list(target === ALL ? undefined : target);
        if (mine !== ticket.current) {
          return;
        }
        setPage(next);
        // 取到了就把上一条错误撤掉：一条修好了的故障不该一直挂在页顶。
        setError('');
      } catch (cause: unknown) {
        // 过期那次的失败也不该出声：它报的是一个用户已经离开的范围。
        if (mine === ticket.current) {
          throw cause;
        }
      } finally {
        if (mine === ticket.current) {
          setLoading(false);
        }
      }
    },
    [port],
  );
  const reload = useCallback(() => {
    void refresh(scope).catch((cause: unknown) => {
      setError(messageOf(cause));
    });
  }, [refresh, scope]);
  useEffect(reload, [reload]);
  const perform = (row: ArchivedTaskRow, action: () => Promise<void>) => {
    setError('');
    setBusyId(row.sessionId);
    void action()
      .then(() => refresh(current.current, true))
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
      content: `将删除这条任务的全部对话记录与运行日志。它产生的文件与产物会保留${kept}。此操作无法撤销。`,
      okText: '永久删除',
      okButtonProps: { danger: true },
      // 焦点落在「取消」：删除后随手一个回车不该是"永久删除"。
      // v6 的写法是 `focusable`，顶层那个 `autoFocusButton` 已经 deprecated。
      focusable: { autoFocusButton: 'cancel' as const },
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
    /*
     * **读不出来的工作区不在删除范围里，就得说出来。** 它们没被列出来，条数里也没有；
     * 不加这一句的话，「全部工作区中的 N 个」是一句用户核对不了的话。
     */
    const scoped =
      page.unreadable.length === 0
        ? ''
        : `暂时无法读取的 ${page.unreadable.length} 个工作区不在本次范围内。`;
    /*
     * **搜索不缩小删除范围，就得说出来。** 屏幕上只剩一行、确认框里却是十二个，
     * 用户有权知道这两个数字为什么不一样。
     */
    const searched = query.trim() === '' ? '' : '当前的搜索不会缩小删除范围。';
    confirmOverlay({
      title: '删除全部已归档任务？',
      content:
        `将永久删除${where}中的 ${page.tasks.length} 个已归档任务及其对话记录与运行日志。` +
        `任务列表中的任务${unaffectedPage}不受影响。${searched}${scoped}此操作无法撤销。`,
      okText: '全部删除',
      okButtonProps: { danger: true },
      focusable: { autoFocusButton: 'cancel' as const },
      onOk: () => {
        setError('');
        setPurging(true);
        void port
          .purge(target)
          .then(async (outcome) => {
            /*
             * **与 `perform` 同一条：取当前范围，不是按下按钮那一刻的。** 清空期间范围
             * 选择器并没有禁用，用户切得走；用闭包里的 `scope` 重取的话，这次重取的票
             * 是最新的，于是屏幕停在旧范围的页上，而选择器写着新范围——下一次「全部
             * 删除」的确认框就会拿旧范围的条数去描述新范围的删除。
             */
            await refresh(current.current);
            if (outcome.failed > 0) {
              setError(
                `已删除 ${outcome.deleted} 个，${outcome.failed} 个未能删除，它们仍在下面的列表中。请稍后重试。`,
              );
            }
          })
          .catch((cause: unknown) => {
            setError(messageOf(cause));
          })
          .finally(() => {
            setPurging(false);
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
          /*
           * **还没有当前工作区时只剩「全部工作区」一档。** 否则那一项的标签是
           * 「当前工作区：」后面一片空白，而它映射到的空串在端口那侧等于"不带
           * workspaceId"——也就是全部工作区。一个空标签的选项列出所有工作区。
           */
          options={[
            ...(props.workspaceId === ''
              ? []
              : [
                  {
                    value: props.workspaceId,
                    label: `当前工作区：${nameOf(props.workspaces, props.workspaceId)}`,
                  },
                ]),
            { value: ALL, label: '全部工作区' },
          ]}
        />
        {/*
         * **在飞时条数与危险按钮一起收起来。** 两者的判据是上一次的 `page`：切了范围
         * 之后新的一页还没回来，屏幕上就是"范围是新的、条数是旧的"，而那个旧数字会被
         * 原样写进「将永久删除全部工作区中的 N 个」这句确认文案里——一个用户核对不了
         * 的数字，落在这一页唯一不可撤销的动作上。
         */}
        {/*
         * **口径是「已列出」，数的是屏幕上真正列着的那些。**
         *
         * 有工作区读不出来时，这个数字只覆盖读得出来的那些——说「共 N 个」是在替一件
         * 这一层根本不知道的事下结论。但也不该把数字整个收起：那样屏幕上一个存量指示
         * 都没有，而「全部删除」的确认框里照旧会蹦出一个数字。
         *
         * **数的是 `shown` 不是 `page.tasks`**：搜索之后两者会分叉，而「已列出」这句话
         * 说的就是屏幕上这几行——数一个屏幕上看不到的总数，这句话当场变成假话。
         * 删除范围与搜索无关，那件事由确认文案自己讲明白。
         */}
        {loading ? null : (
          <span className={styles.count} data-testid="archived-count">
            已列出 {shown.length} 个已归档任务
          </span>
        )}
        {/* 一条可删的都没有时不摆这颗危险按钮：点了什么也不会发生的按钮比没有更糟。 */}
        {loading || page.tasks.length === 0 ? null : (
          <WaitButton
            danger
            htmlType="button"
            waiting={purging}
            icon={<Trash size={14} />}
            onClick={purge}
          >
            全部删除
          </WaitButton>
        )}
      </div>
      {error === '' ? null : (
        <Alert type="error" showIcon role="alert" className={styles.alert ?? ''} title={error} />
      )}
      {page.unreadable.map((workspaceId) => (
        <Alert
          key={workspaceId}
          type="warning"
          showIcon
          className={styles.alert ?? ''}
          data-testid={`archived-unreadable-${workspaceId}`}
          title={`工作区 ${nameOf(props.workspaces, workspaceId)} 暂时无法读取，其中的已归档任务未列出。`}
          action={
            <Button size="small" htmlType="button" onClick={reload}>
              重试
            </Button>
          }
        />
      ))}
      <ArchivedList
        rows={shown}
        loading={loading}
        failed={error !== '' || page.unreadable.length > 0}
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
  readonly loading: boolean;
  readonly failed: boolean;
  readonly empty: boolean;
  readonly grouped: boolean;
  readonly busyId: string | null;
  readonly nameOf: (workspaceId: string) => string;
  readonly onRestore: (row: ArchivedTaskRow) => void;
  readonly onRemove: (row: ArchivedTaskRow) => void;
  readonly onClearQuery: () => void;
}) {
  if (props.loading) {
    // 骨架而不是「暂无」：还没回来与"里面是空的"是两回事，画错了就是一句假话。
    return (
      <div data-testid="archived-loading">
        <WaitSkeleton label="正在读取已归档任务" />
      </div>
    );
  }
  /*
   * **取数失败、或有工作区读不出来时，都不画空态。** 上面那条提示已经把话说完了；
   * 再补一句「还没有已归档的任务」等于在同一屏上同时说"读不出来"和"里面是空的"，
   * 而后者是编出来的——读不出来的那些里有没有东西，这一层根本无从知道。
   */
  if (props.failed && props.empty) {
    return null;
  }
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
          icon={<MagnifyingGlassMinus size={18} />}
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
