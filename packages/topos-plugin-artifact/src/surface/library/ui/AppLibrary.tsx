import { WAIT_FEEDBACK_DELAY_MS } from '@topos/ui/shared/ui/use-wait-indicator.js';
import { FileTruncationNotice } from '@topos/ui/shared/ui/FileTruncationNotice.js';
import { useLibrarySelection } from './use-library-selection.js';
import { Alert, ConfigProvider, Select, Table, type ThemeConfig } from 'antd';
import { CollectionShell } from '@topos/ui/v6.js';
import { FileMagnifyingGlass } from '@phosphor-icons/react';
import { useEffect, useMemo, useRef, useState, type HTMLAttributes } from 'react';

import { type LibraryRow } from '../model/library-row.js';
import type { ListedWorkspace } from '@topos/ui/surface.js';
import { mentionPlainText } from '@topos/ui/shared/lib/mention.js';
import { foldLibraryDuplicates } from '../model/library-dedupe.js';
import type { ArtifactExplanation } from '../model/library-explain.js';
import { type RetrievedPayload } from '@topos/ui/shared/file-preview/index.js';
import { PendingFilePreview } from '@topos/ui/shared/file-preview/index.js';
import { isDirectoryNode, type LibraryTreeNode } from '../model/library-tree.js';
import {
  buildLibraryHierarchy,
  hierarchySignatureOf,
  type LibraryTask,
} from '../model/library-hierarchy.js';
import styles from './app-library.module.css';
import { useResizableLibraryColumns } from './library-column-resize.js';
import { columnsWith, KIND_LABELS } from './library-columns.js';
import { ExplainOverlay, openLibraryRow, PreviewOverlay } from './LibraryOverlays.js';

export { ExplainOverlay, openLibraryRow, PreviewOverlay };
import { useStableCallback } from '@topos/ui/shared/lib/use-stable-callback.js';
import { useLibraryPreviewResize } from './library-preview-resize.js';

const KINDS = ['document', 'image', 'archive', 'data', 'code', 'report', 'other'] as const;
const EMPTY_LIBRARY: readonly LibraryRow[] = [];
const LIBRARY_TABLE_THEME: ThemeConfig = {
  components: {
    Table: {
      headerBg: 'transparent',
      headerSplitColor: 'transparent',
      borderColor: 'var(--hover-bg)',
      rowHoverBg: 'var(--hover-bg)',
      rowSelectedBg: 'var(--active-bg)',
      rowSelectedHoverBg: 'var(--active-bg)',
      cellPaddingBlockSM: 4,
    },
  },
};

/**
 * 一页多少行。**不是审美选择，是这一页唯一的性能闸。**
 *
 * 实测原话：「out 文件超过几千个，页面非常卡顿」。三层各量过一遍（3000 行、jsdom）：
 * 宿主逐行对账 7.8 毫秒、传输 533 KB 解析 1.6 毫秒、**渲染 1500 毫秒**（21075 个
 * DOM 节点），此后每在筛选框敲一个字符再重画 420 毫秒。渲染比另外两层大两个数量级，
 * 所以闸只该设在这里；先去压载荷或省 `stat` 等于没动。
 *
 * 五十行是"一屏之内翻得完、又不至于翻页翻到手酸"的量。它是常数**不是总数的比例**——
 * 按比例算的话三千行仍要画三百行，闸就白设了。
 */
export const LIBRARY_PAGE_SIZE = 50;
const KIND_OPTIONS = [
  { value: 'all', label: <span data-kind-option="">全部类型</span> },
  ...KINDS.map((kind) => ({
    value: kind,
    label: <span data-kind-option={kind}>{KIND_LABELS[kind]}</span>,
  })),
];
export type { RetrievedPayload } from '@topos/ui/shared/file-preview/index.js';

export function LibraryPane(props: {
  loadState?: 'loading' | 'ready' | 'error' | undefined;
  loadError?: string | undefined;
  onRetry?: (() => void) | undefined;
  onAddToTask?:
    | ((
        rows: readonly LibraryRow[],
        signal: AbortSignal,
        onPrepared: (count: number) => void,
      ) => Promise<void>)
    | undefined;
  onDelete?: ((id: string, workspaceId: string) => Promise<void>) | undefined;
  items?: readonly LibraryRow[];
  workspaces?: readonly ListedWorkspace[];
  sessions?: readonly LibraryTask[];
  /**
   * 取一件产物的内容。**第二格是它的出处，必填**——「我的文件」列的是所有工作区里的
   * 产物，而宿主按这一格取工作区（缺了就落到当前选中的那个，别处那几行于是取不到）。
   */
  onRetrieveOriginal?: (
    id: string,
    workspaceId: string | undefined,
    signal?: AbortSignal,
  ) => Promise<RetrievedPayload | undefined>;
  onRetrieve?: (
    id: string,
    workspaceId: string | undefined,
    signal?: AbortSignal,
  ) => Promise<RetrievedPayload | undefined>;
  /**
   * 问一句"这份产物怎么了"。
   *
   * **点一个已清理的产物此前什么都不发生**：我的文件列着墓碑（元数据还在、内容没了），
   * 而界面对此一个字都说不出来。这一路正是为回答它写的。
   */
  onExplain?:
    | ((id: string, workspaceId: string | undefined) => Promise<ArtifactExplanation | undefined>)
    | undefined;
  /**
   * 切类型时问宿主。**不给就只在本地滤**：无宿主的用例仍能收窄已灌进页的那份表。
   */
  onKindChange?: ((kind: string) => void) | undefined;
  /**
   * 宿主按上限**没有回**的件数。
   *
   * 有它就在页顶说一句「共 N 份，此处显示最近的 M 份」并说清怎么把数量降下来。
   * 静默少显示会让用户以为文件丢了（`control/rules/user-facing-copy.md`）。
   */
  omitted?: number | undefined;
  /**
   * 在系统文件管理器里打开这件产物所在的位置。
   *
   * **不给即不摆按钮**：摆了就是邀请一次不会发生的交互。路径由宿主自己算——
   * 界面只说得出「哪一件产物」，说不出它在盘上的哪里，那也不该由它说。
   *
   * **出处这一格必填**：这一页是跨工作区的，宿主按它取工作区。
   */
  onReveal?: ((id: string, workspaceId: string | undefined) => Promise<void>) | undefined;
}) {
  const [deletedFiles, setDeletedFiles] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => setDeletedFiles(new Set()), [props.items]);
  /*
   * 下面这一串（筛选、分页、折树、列定义）都按输入记住。这一页挂在根组件下，后台任务
   * 流式输出时每一帧都随之重渲；从前这里现过滤出一个新数组，筛选那层记忆因此每帧失效。
   */
  const items = useMemo(
    () =>
      (props.items ?? EMPTY_LIBRARY).filter(
        (item) => !deletedFiles.has(`${item.workspaceId}\0${item.name}`),
      ),
    [props.items, deletedFiles],
  );
  const [kind, setKind] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [preview, setPreview] = useState<
    (RetrievedPayload & { id: string; name: string; row: LibraryRow }) | null
  >(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [pendingPreview, setPendingPreview] = useState<LibraryRow | null>(null);
  const previewRequest = useRef(0);
  const previewAbort = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      previewRequest.current += 1;
      previewAbort.current?.abort();
    },
    [],
  );
  const [explained, setExplained] = useState<ArtifactExplanation | null>(null);
  const previewResize = useLibraryPreviewResize();
  const visible = useMemo(
    () => filterLibrary(items, kind, query, props.workspaces, props.sessions),
    [items, kind, query, props.workspaces, props.sessions],
  );
  /*
   * **分页数的是文件，折树只改变"这一页怎么显示"。**
   *
   * 这两件事的单位不同，是有意的，各自守着一条硬约束：
   *
   *  - **一页 50 条是这一页唯一的性能闸**（`LIBRARY_PAGE_SIZE` 上那段实测：3000 行
   *    渲染 1500 毫秒）。它必须切在**文件**这一层——按顶层节点切的话，一个任务底下
   *    直挂三千个文件仍会一次画完，闸就白设了（改成那样时 `library-scale` 当场转红）。
   *  - **目录默认收着**（下面的 `initiallyExpanded` 只摊开工作区与任务两层）：
   *    一次 `npm install` 的依赖不该把用户自己产出的那几份埋掉。
   *
   * 代价如实记：当页那 50 个文件恰好都落在同一个目录下时，屏幕上只剩一行，
   * 而页码写着几百页——用户实测反馈过这一幕。真要消掉它，得让"折完之后的行数"
   * 成为分页单位**同时**给任务的子节点也分页，那是另一次改动。
   */
  const paged = useMemo(
    () => visible.slice((page - 1) * LIBRARY_PAGE_SIZE, page * LIBRARY_PAGE_SIZE),
    [visible, page],
  );
  const hierarchy = useMemo(
    () => buildLibraryHierarchy(paged, props.workspaces ?? [], props.sessions ?? []),
    [paged, props.workspaces, props.sessions],
  );
  const initiallyExpanded = hierarchy.flatMap((workspace) => [
    workspace.treeKey ?? workspace.id,
    ...(workspace.children ?? []).map((task) => task.treeKey ?? task.id),
  ]);
  /*
   * **签名含每一层。** 它只含工作区与任务时，在同一个任务下翻页它一个字不动——
   * 表格不重挂，于是新一页套的是上一页的展开状态。
   */
  const hierarchyKey = hierarchySignatureOf(hierarchy);
  useEffect(() => {
    const lastPage = Math.max(1, Math.ceil(visible.length / LIBRARY_PAGE_SIZE));
    if (page > lastPage) {
      setPage(lastPage);
    }
  }, [page, visible.length]);
  const removeFile = useStableCallback(async (selected: LibraryRow) => {
    // 树节点只保留文件名；删除后的列表与预览必须按原始完整路径同步。
    const item =
      props.items?.find(
        (row) => row.id === selected.id && row.workspaceId === selected.workspaceId,
      ) ?? selected;
    if (item.workspaceId === undefined) {
      return;
    }
    await props.onDelete?.(item.id, item.workspaceId);
    setDeletedFiles((previous) => new Set([...previous, `${item.workspaceId}\0${item.name}`]));
    setPreview((current) =>
      current !== null &&
      current.row.workspaceId === item.workspaceId &&
      (current.row.id === item.id || current.row.name === item.name)
        ? null
        : current,
    );
  });
  const onReveal = props.onReveal;
  const deletable = props.onDelete !== undefined;
  const columns = useResizableLibraryColumns(
    useMemo(
      () => columnsWith(onReveal, deletable ? removeFile : undefined),
      [onReveal, deletable, removeFile],
    ),
  );
  const dataSource = useMemo(() => [...hierarchy], [hierarchy]);
  const selection = useLibrarySelection(
    visible,
    props.onDelete === undefined ? undefined : removeFile,
    props.onAddToTask,
  );
  const onKindChange = props.onKindChange;
  /*
   * 进页就要问一遍宿主。切类型才请求的话，进我的文件看到的是上一次的快照：这趟对话刚
   * 产出的东西要用户随便点一下筛选才会出现——等于这页默认是空的。
   *
   * **依赖是"有没有这条能力"，不是那个函数的身份。**
   *
   * 挂载那一刻它常常还**没有**：它来自 `libraryHandlers(props.actions)`，而 `actions`
   * 要等 `openedWorkspaceId` 就位（`use-host-actions.ts`），也就是要等启动那几问走完。
   * 空数组依赖会让这一页错过它，此后再没有任何请求发出去——**用户看到的是一页空白，
   * 而他唯一的出路是自己去点一下筛选**。这个缺陷一直在，只是从前被启动时那次全量拉取
   * 顺手盖住了（那一次已经拿掉，理由见 `host-commands.ts` 的 `loadWorkspaceScope`）。
   *
   * 依赖函数身份则是另一个极端：`libraryHandlers` 每次调用都造新函数，那等于把父组件
   * 的每一次重画变成一次新请求。布尔量两头都躲开了。
   */
  const canAsk = onKindChange !== undefined;
  useEffect(() => {
    onKindChange?.('');
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 见上：只认"有没有"，不认身份
  }, [canAsk]);
  /*
   * **进场转场打在整块上，不是逐行。**
   *
   * *为什么这一块算「等后台答完才出现」*：进页时 `items` 是空的，这一格画的是一张空表；
   * 上面那个 `useEffect` 问出去的 `onKindChange('')` 回来之后，表格才第一次有内容。
   *
   * *为什么不逐行*：行由 antd 生成，目录节点与文件节点走的是 `onRow` 的两条不同分支，
   * 逐行打标记的结果是「有的行淡入、有的不淡」的半截效果；而这一页一屏五十行
   * （`LIBRARY_PAGE_SIZE`），逐行错峰只会让一张密集表格看起来在抖。
   *
   * *为什么要那个 `key`*：搜索、翻页、折树每变一次都会换掉 `hierarchyKey`，表格整棵
   * 重挂——标记若常驻，用户每敲一个字符就重放一遍淡入，那是噪音不是反馈。这里的
   * `key` 只在「空 → 有」这一次翻面，所以淡入只在首批文件落地时放一次。切类型会重新
   * 问一次宿主，只有在「这一类一件都没有」与「有内容」之间来回时才会再放一次——
   * 那一次屏幕上换的确实是新的一批。
   */
  const loaded = items.length > 0;
  const collectionActions = (
    <header className={styles.toolbar}>
      <div className={styles.kindFilter} data-library-kind-filter="true">
        <Select
          value={kind === '' ? 'all' : kind}
          aria-label="文件类型"
          className={styles.kindSelect ?? ''}
          virtual={false}
          popupMatchSelectWidth
          placement="bottomLeft"
          onChange={(next) => {
            const kind = next === 'all' ? '' : next;
            setKind(kind);
            setPage(1);
            props.onKindChange?.(kind);
          }}
          options={KIND_OPTIONS}
        />
      </div>
      <div className={styles.toolbarActions}>
        <span className={styles.resultCount}>{visible.length} 项</span>
        {selection.selectAll}
      </div>
    </header>
  );
  return (
    <section data-view="library" className={styles.page}>
      <CollectionShell
        title="我的文件"
        headingPresentation="toolbar"
        searchPresentation="expandable"
        query={query}
        onQuery={(value) => {
          setQuery(value);
          setPage(1);
        }}
        status={collectionStatus(props.loadState, items.length, visible.length)}
        layout="rows"
        tabActions={collectionActions}
        error={{
          message: props.loadError ?? '文件清单无法读取，请重试。',
          retry: props.onRetry ?? (() => props.onKindChange?.(kind)),
        }}
      >
        {/*
         * **少列了就得说出来，且说在筛选条之前。** 这一页是带上限拉回来的
         * （`LIBRARY_PAGE_LIMIT`）：实测有工作区的资料库索引是 61,162 条 / 40 MB，
         * 不设上限时这一页拉一次就是几十兆过线、整页白屏。
         */}
        <FileTruncationNotice surface="page" shown={items.length} omitted={props.omitted ?? 0} />

        {selection.controls}
        {previewError === null ? null : (
          <Alert
            data-preview-error="true"
            type="error"
            showIcon
            title="无法预览文件"
            description={previewError}
          />
        )}
        <div
          ref={previewResize.contentRef}
          className={styles.content}
          data-library-content="true"
          data-preview-open={String(preview !== null || pendingPreview !== null)}
          style={previewResize.style}
        >
          <div
            key={loaded ? 'loaded' : 'pending'}
            className={styles.table}
            data-enter={loaded ? 'true' : undefined}
            data-library-name="true"
            data-library-kind="true"
            data-library-time="true"
            data-library-size="true"
          >
            {/*
             * **页码不由本组件持有。** 这里曾经夹过一句 `Math.min(page, 总页数)`，
             * 防的是"翻到第七页再筛窄，于是停在一页空的上"。变异检验证明它**杀不死**：
             * 把那句夹紧整个删掉，五条用例一条都不红——表格本身在数据变短时就会把越界的
             * 页码收回来。一句永远不会红的防御比没有更糟，它让人以为那件事是这里在守。
             * 守它的用例留着（那是真实的用户行为），实现退回不受控的那一档。
             */}
            {/*
             * **按目录折起来。** 此前一行一个文件、名字是整条路径
             * （`kanban/node_modules/xmlchars/xmlns/1.0/ed3.js`）——一次 `npm install`
             * 之后整页翻不到头，用户自己产出的那几份埋在几千行依赖里。
             *
             * 折树是纯派生（`library-tree.ts`），展开了哪几个由表格自己记：目录节点的
             * `id` 带 `dir:` 前缀，与文件 id 不会撞——撞了的话点开一个目录会连带展开
             * 另一行。
             *
             * **分页数的是文件，不是顶层节点。** 这句话此前写反了；两个单位为什么不同、
             * 各自守着哪条硬约束，整段写在上面 `paged` 那里。
             */}
            <ConfigProvider theme={LIBRARY_TABLE_THEME}>
              <Table<LibraryTreeNode>
                key={hierarchyKey}
                size="small"
                onHeaderRow={() => ({ className: styles.headerRow })}
                locale={{
                  emptyText: (
                    <div className={styles.tableEmpty}>
                      <FileMagnifyingGlass size={24} aria-hidden />
                      <strong>
                        {items.length === 0 ? '我的文件中还没有文件' : '没有符合条件的文件'}
                      </strong>
                      <span>
                        {items.length === 0
                          ? '任务生成或保存的文件会集中显示在这里。'
                          : '请调整类型或搜索条件。'}
                      </span>
                    </div>
                  ),
                }}
                pagination={{
                  current: page,
                  pageSize: LIBRARY_PAGE_SIZE,
                  // 与 `paged` 同一个单位：数的是文件（见上面那段）。
                  total: visible.length,
                  showSizeChanger: false,
                  onChange: setPage,
                }}
                rowKey={(item) => item.treeKey ?? item.id}
                expandable={{ defaultExpandedRowKeys: initiallyExpanded }}
                {...(selection.rowSelection === undefined
                  ? {}
                  : { rowSelection: selection.rowSelection })}
                rowClassName={(item) =>
                  !isDirectoryNode(item) && item.id === preview?.id
                    ? (styles.selectedRow ?? '')
                    : ''
                }
                scroll={{ x: 626 }}
                columns={columns}
                dataSource={dataSource}
                onRow={(item) =>
                  // 目录行没有内容可预览：点它只该展开，不该弹一个空预览。
                  isDirectoryNode(item)
                    ? {
                        className:
                          item.nodeType === 'workspace' ? styles.workspaceRow : styles.groupRow,
                      }
                    : libraryRowProps(item, () => {
                        const current = ++previewRequest.current;
                        setPreviewError(null);
                        previewAbort.current?.abort();
                        const controller = new AbortController();
                        previewAbort.current = controller;
                        const pending = window.setTimeout(() => {
                          if (current === previewRequest.current) {
                            setPendingPreview(item);
                          }
                        }, WAIT_FEEDBACK_DELAY_MS);
                        void openLibraryRow(
                          item,
                          props,
                          (value) => {
                            if (current === previewRequest.current) {
                              setPendingPreview(null);
                              setPreview(value === null ? null : { ...value, row: item });
                            }
                          },
                          (value) => {
                            if (current === previewRequest.current) {
                              setPendingPreview(null);
                              setExplained(value);
                            }
                          },
                          controller.signal,
                        )
                          .catch(() => {
                            if (current === previewRequest.current && !controller.signal.aborted) {
                              setPendingPreview(null);
                              setPreview(null);
                              setPreviewError('请检查文件是否仍可用，或稍后重试。');
                            }
                          })
                          .finally(() => {
                            window.clearTimeout(pending);
                            if (current === previewRequest.current) {
                              setPendingPreview(null);
                            }
                          });
                      })
                }
              />
            </ConfigProvider>
          </div>
          {pendingPreview !== null ? (
            <>
              {previewResize.handle}
              <PendingFilePreview
                name={pendingPreview.name}
                onClose={() => {
                  previewRequest.current += 1;
                  previewAbort.current?.abort();
                  setPendingPreview(null);
                  setPreview(null);
                }}
              />
            </>
          ) : null}
          {preview === null || pendingPreview !== null ? null : (
            <>
              {previewResize.handle}
              <PreviewOverlay
                item={preview}
                metadata={preview.row}
                onDownloadOriginal={
                  props.onRetrieveOriginal === undefined
                    ? undefined
                    : () => props.onRetrieveOriginal!(preview.id, preview.row.workspaceId)
                }
                onClose={() => {
                  previewRequest.current += 1;
                  previewAbort.current?.abort();
                  setPreview(null);
                  setPendingPreview(null);
                }}
                {...(props.onReveal === undefined ? {} : { onReveal: props.onReveal })}
              />
            </>
          )}
        </div>
        {explained === null ? null : (
          <ExplainOverlay
            explained={explained}
            onClose={() => {
              setExplained(null);
            }}
          />
        )}
      </CollectionShell>
    </section>
  );
}

type LibraryRowDom = HTMLAttributes<HTMLElement> & {
  'data-library-id': string;
  'data-library-status': 'cleaned' | 'available';
  'data-retrieve': 'blocked' | 'ok';
  'data-library-kind': string;
  'data-library-name': string;
  'data-library-size': string;
  'data-library-time': string;
  'data-library-delivered'?: 'present' | 'gone';
};

/**
 * 一行的结构标志。
 *
 * **`data-library-delivered` 与 `data-library-status` 是两件事，刻意分成两个标志**：
 * 后者说的是我的文件里那份内容还在不在（墓碑 = 已清理，取不回来了），前者说的是用户
 * 手上那个交付文件还在不在。删掉 `out/` 只动前者——而这一页此前对此一个字都不说，
 * 那正是实测报的「out 删光了，还有内容」。
 *
 * **宿主没说时这个标志缺席**：老宿主不回这个字段，捞回来的残骸也说不出落点。
 * 缺省成 `gone` 会把每一行都说成"盘上没了"，那是凭空造事实。
 */
function libraryRowProps(item: LibraryRow, onOpen: () => void): LibraryRowDom {
  const cleaned = item.status === 'cleaned';
  return {
    onClick: onOpen,
    'data-library-id': item.id,
    'data-library-status': cleaned ? 'cleaned' : 'available',
    'data-retrieve': cleaned ? 'blocked' : 'ok',
    'data-library-kind': item.kind,
    'data-library-name': item.name,
    'data-library-size': String(item.bytes),
    'data-library-time': String(item.createdAt),
    ...(item.delivered === undefined
      ? {}
      : { 'data-library-delivered': item.delivered ? ('present' as const) : ('gone' as const) }),
  };
}

export function filterLibrary(
  items: readonly LibraryRow[],
  kind: string,
  query: string,
  workspaces: readonly ListedWorkspace[] = [],
  sessions: readonly LibraryTask[] = [],
): readonly LibraryRow[] {
  const needle = query.trim().toLowerCase();
  /*
   * **任务名匹配的是屏幕上那句话，不是事件里那一串。** 树上任务那一层的名字就是会话
   * 标题，里面存的是 `@agent{claude|Claude Code}`；拿原文去匹配，用户打「Claude Code」
   * 搜不全，而搜得到的是没有人会去打的 `@agent{claude`。收人话与画芯片读的是同一份
   * 解析（`shared/lib/mention.ts`），两边不会漂移。
   *
   * **收人话摊在循环外**，不是每行一遍。这一档答的是整个工作区的全量产物（`library.search`
   * 上那段实测：32532 行 / 13.4 MB），而这个函数每敲一个字就重跑一遍——命令面板那一处
   * 因此刻意只在任务那一档收、放过文件名。这里的任务名本来就是按会话查的，收成一张表
   * 反而把原来那句每行一次的 `sessions.find` 一并去掉了。
   */
  const spokenTaskNames = new Map(
    sessions.map((session) => [
      session.sessionId,
      mentionPlainText(session.preview ?? '').toLowerCase(),
    ]),
  );
  // 工作区名同理建一张表：原来每一行都 `find` 一遍全部工作区。
  const workspaceNames = new Map(workspaces.map((workspace) => [workspace.id, workspace.name]));
  /*
   * **折叠接在这条唯一的漏斗上**：所有进表格的行都过它。接在渲染处的话，
   * 将来多一个入口（导出、统计）就会各自看到不同的行数。
   */
  return foldLibraryDuplicates(items).filter((item) => {
    if (kind !== '' && item.kind !== kind) {
      return false;
    }
    const workspaceName =
      item.workspaceId === undefined ? undefined : workspaceNames.get(item.workspaceId);
    const taskName = spokenTaskNames.get(item.sessionId);
    return (
      needle === '' ||
      item.name.toLowerCase().includes(needle) ||
      workspaceName?.toLowerCase().includes(needle) === true ||
      taskName?.includes(needle) === true
    );
  });
}

function collectionStatus(state: string | undefined, total: number, count: number) {
  if (state === 'loading' || state === 'error') {
    return state;
  }
  if (total === 0) {
    return 'empty' as const;
  }
  return count === 0 ? ('no-results' as const) : ('ready' as const);
}
