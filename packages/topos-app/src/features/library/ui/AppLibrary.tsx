import { DeleteFileButton } from '@/shared/ui/DeleteFileButton.js';
import {
  Button,
  Empty,
  Image,
  Input,
  Select,
  Table,
  Typography,
  type TableColumnsType,
} from 'antd';
import { ExternalLink, FileSearch, Filter, Folder, Search, X } from 'lucide-react';
import { useEffect, useMemo, useState, type HTMLAttributes } from 'react';
import { AppModal } from '../../../shared/ui/AppOverlay.js';

import { type LibraryRow } from '@/platform/host/contracts/artifact-listings.js';
import { humanBytes } from '../../../shared/lib/human-bytes.js';
import { MarkdownBody } from '../../../shared/ui/MarkdownBody.js';
import { foldLibraryDuplicates } from '../model/library-dedupe.js';
import type { ArtifactExplanation } from '../model/library-explain.js';
import {
  bytesFromBase64,
  decodePreviewText,
  previewModeOf,
  type PreviewMode,
} from '../model/library-preview.js';
import { foldLibraryTree, isDirectoryNode, type LibraryTreeNode } from '../model/library-tree.js';
import styles from './app-library.module.css';
import { useLibraryPreviewResize } from './library-preview-resize.js';

const KINDS = ['document', 'image', 'archive', 'data', 'code', 'report', 'other'] as const;
const KIND_LABELS: Readonly<Record<string, string>> = {
  directory: '文件夹',
  document: '文档',
  image: '图片',
  archive: '压缩包',
  data: '数据',
  code: '代码',
  report: '报告',
  other: '其他',
};
const EMPTY_LIBRARY: readonly LibraryRow[] = [];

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
const LIBRARY_COLUMNS: TableColumnsType<LibraryRow> = [
  {
    title: '名称',
    dataIndex: 'name',
    key: 'name',
    ellipsis: true,
    width: 210,
    render: (value: string, item: LibraryRow) => (
      <span className={styles.name} data-library-row-name={value}>
        {/* 目录与文件一眼分得开：图标比"类型"那一列离名字近得多。 */}
        {isDirectoryNode(item as LibraryTreeNode) ? (
          <Folder size={14} aria-hidden className={styles.dirIcon ?? ''} />
        ) : null}
        <span>{value}</span>
        {/*
         * **只在"确实没了"这一档出声。** 还在的那一档不必说（那是常态），
         * 说不出来的那一档更不许说——把"答不上来"显示成"没了"就是造一个事实。
         */}
        {item.delivered === false ? <span className={styles.gone}>交付目录中已不存在</span> : null}
      </span>
    ),
  },
  {
    title: '类型',
    dataIndex: 'kind',
    key: 'kind',
    width: 76,
    render: (value: string) => KIND_LABELS[value] ?? value,
  },
  {
    title: '工作区',
    dataIndex: 'workspaceId',
    key: 'workspaceId',
    width: 72,
    render: (value: string | undefined) =>
      value === undefined ? null : (
        <span data-testid="library-workspace" data-library-workspace={value}>
          {value}
        </span>
      ),
  },
  {
    title: '时间',
    dataIndex: 'createdAt',
    key: 'createdAt',
    width: 122,
    render: (value: number) => (
      <span data-library-time-format="short">{formatLibraryTime(value)}</span>
    ),
  },
  {
    title: '大小',
    dataIndex: 'bytes',
    key: 'bytes',
    width: 70,
    /*
     * **人读得懂的形态**：这一列存在的意义是"一眼看出哪份大"，而原始字节
     * （`192568`）要人在心里数位数——等于没有这一列。缺失与 0 分得开，见
     * `humanBytes`。
     */
    render: (value: string) => <span data-library-bytes={value}>{humanBytes(value)}</span>,
  },
];

/**
 * 摆不摆「在文件夹中显示」那一列，取决于宿主给没给这条能力。
 *
 * 按钮自己吞掉点击（`stopPropagation`）：整行的点击是"打开预览"，两件事不能连发。
 */
function columnsWith(
  onReveal: ((id: string) => Promise<void>) | undefined,
  onDelete: ((item: LibraryRow) => Promise<void>) | undefined,
): TableColumnsType<LibraryRow> {
  if (onReveal === undefined && onDelete === undefined) {
    return LIBRARY_COLUMNS;
  }
  return [
    ...LIBRARY_COLUMNS,
    {
      title: '',
      key: 'reveal',
      width: 130,
      render: (_value: unknown, item: LibraryRow) => (
        <span>
          {onReveal === undefined ? null : (
            <Button
              type="link"
              size="small"
              data-library-reveal={item.id}
              onClick={(event) => {
                event.stopPropagation();
                void onReveal(item.id);
              }}
            >
              打开位置
            </Button>
          )}
          {onDelete === undefined ||
          item.id.startsWith('dir:') ||
          item.workspaceId === undefined ? null : (
            <DeleteFileButton
              name={item.name}
              workspace={item.workspaceId}
              keepsSnapshot
              onDelete={() => onDelete(item)}
            />
          )}
        </span>
      ),
    },
  ];
}

export interface RetrievedPayload {
  readonly mediaType: string;
  readonly bytes: string;
}

export function LibraryPane(props: {
  onDelete?: ((id: string, workspaceId: string) => Promise<void>) | undefined;
  items?: readonly LibraryRow[];
  onRetrieve?: (id: string) => Promise<RetrievedPayload | undefined>;
  /**
   * 问一句"这份产物怎么了"。
   *
   * **点一个已清理的产物此前什么都不发生**：资料库列着墓碑（元数据还在、内容没了），
   * 而界面对此一个字都说不出来。这一路正是为回答它写的。
   */
  onExplain?: ((id: string) => Promise<ArtifactExplanation | undefined>) | undefined;
  /**
   * 切类型时问宿主。**不给就只在本地滤**：无宿主的用例仍能收窄已灌进页的那份表。
   */
  onKindChange?: ((kind: string) => void) | undefined;
  /**
   * 在系统文件管理器里打开这件产物所在的位置。
   *
   * **不给即不摆按钮**：摆了就是邀请一次不会发生的交互。路径由宿主自己算——
   * 界面只说得出「哪一件产物」，说不出它在盘上的哪里，那也不该由它说。
   */
  onReveal?: ((id: string) => Promise<void>) | undefined;
}) {
  const [deletedFiles, setDeletedFiles] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => setDeletedFiles(new Set()), [props.items]);
  const items = (props.items ?? EMPTY_LIBRARY).filter(
    (item) => !deletedFiles.has(`${item.workspaceId}\0${item.name}`),
  );
  const [kind, setKind] = useState('');
  const [query, setQuery] = useState('');
  const [preview, setPreview] = useState<
    (RetrievedPayload & { id: string; name: string; row: LibraryRow }) | null
  >(null);
  const [explained, setExplained] = useState<ArtifactExplanation | null>(null);
  const previewResize = useLibraryPreviewResize();
  const visible = useMemo(() => filterLibrary(items, kind, query), [items, kind, query]);
  const onKindChange = props.onKindChange;
  /*
   * 进页就要问一遍宿主。切类型才请求的话，进资料库看到的是上一次的快照：这趟对话刚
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
  return (
    <section data-view="library" className={styles.page}>
      <header className={styles.toolbar}>
        <div className={styles.kindFilter} data-library-kind-filter="true">
          <Filter size={15} aria-hidden />
          <Select
            value={kind === '' ? 'all' : kind}
            style={{ minWidth: 160 }}
            virtual={false}
            popupMatchSelectWidth
            placement="bottomLeft"
            onChange={(next) => {
              const kind = next === 'all' ? '' : next;
              setKind(kind);
              props.onKindChange?.(kind);
            }}
            options={KIND_OPTIONS}
          />
        </div>
        <div className={styles.search}>
          <Input
            allowClear
            prefix={<Search size={14} />}
            data-library-search="true"
            value={query}
            placeholder="搜索文件名称"
            aria-label="搜索资料库"
            onChange={(event) => {
              setQuery(event.currentTarget.value);
            }}
          />
        </div>
        <span className={styles.resultCount}>{visible.length} 项</span>
      </header>
      <div
        ref={previewResize.contentRef}
        className={styles.content}
        data-library-content="true"
        data-preview-open={String(preview !== null)}
        style={previewResize.style}
      >
        <div
          className={styles.table}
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
           * **分页数的是顶层节点**：一个目录连同底下几千个文件只占一行，这正是要的。
           */}
          <Table<LibraryTreeNode>
            size="small"
            locale={{
              emptyText: (
                <div className={styles.tableEmpty}>
                  <FileSearch size={24} aria-hidden />
                  <strong>
                    {items.length === 0 ? '资料库中还没有文件' : '没有符合条件的文件'}
                  </strong>
                  <span>
                    {items.length === 0
                      ? '任务生成或保存的文件会集中显示在这里。'
                      : '请调整类型或搜索条件。'}
                  </span>
                </div>
              ),
            }}
            pagination={{ pageSize: LIBRARY_PAGE_SIZE, showSizeChanger: false }}
            rowKey="id"
            rowClassName={(item) =>
              !isDirectoryNode(item) && item.id === preview?.id ? (styles.selectedRow ?? '') : ''
            }
            scroll={{ x: 626 }}
            columns={
              columnsWith(
                props.onReveal,
                props.onDelete === undefined
                  ? undefined
                  : async (item) => {
                      if (item.workspaceId === undefined) {
                        return;
                      }
                      await props.onDelete?.(item.id, item.workspaceId);
                      setDeletedFiles(
                        (previous) => new Set([...previous, `${item.workspaceId}\0${item.name}`]),
                      );
                      setPreview((current) =>
                        current !== null &&
                        current.row.workspaceId === item.workspaceId &&
                        current.row.name === item.name
                          ? null
                          : current,
                      );
                    },
              ) as TableColumnsType<LibraryTreeNode>
            }
            dataSource={[...foldLibraryTree(visible)]}
            onRow={(item) =>
              // 目录行没有内容可预览：点它只该展开，不该弹一个空预览。
              isDirectoryNode(item)
                ? {}
                : libraryRowProps(item, () => {
                    void openLibraryRow(
                      item,
                      props,
                      (value) => setPreview(value === null ? null : { ...value, row: item }),
                      setExplained,
                    );
                  })
            }
          />
        </div>
        {preview === null ? null : (
          <>
            {previewResize.handle}
            <PreviewOverlay
              item={preview}
              metadata={preview.row}
              onClose={() => setPreview(null)}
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
 * 后者说的是资料库里那份内容还在不在（墓碑 = 已清理，取不回来了），前者说的是用户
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

/**
 * 点开一行。
 *
 * **已清理的仍然不去取回**——取不回来的东西不该发起取回，那一路只会换来一个错误码。
 * 它改为去问一句解释：墓碑是一条信息（"过期清理了"），不是一条错误。
 *
 * **可用的那一行取回落空时也退回去问解释**：列表是一份快照，列完之后它可能刚好被
 * 清理掉。此时静默什么都不做，就又回到了原来那个哑巴状态。
 */
export async function openLibraryRow(
  item: LibraryRow,
  handlers: {
    onRetrieve?: ((id: string) => Promise<RetrievedPayload | undefined>) | undefined;
    onExplain?: ((id: string) => Promise<ArtifactExplanation | undefined>) | undefined;
  },
  setPreview: (value: (RetrievedPayload & { id: string; name: string }) | null) => void,
  setExplained: (value: ArtifactExplanation | null) => void,
): Promise<void> {
  if (item.status !== 'cleaned') {
    const payload = await handlers.onRetrieve?.(item.id);
    if (payload !== undefined) {
      setPreview({ ...payload, id: item.id, name: item.name });
      return;
    }
  }
  const explained = await handlers.onExplain?.(item.id);
  // 宿主给不出解释时不弹一个空壳浮层：一个什么都不说的弹窗比不弹更糟。
  if (explained !== undefined) {
    setExplained(explained);
  }
}

/**
 * 一份产物的结局。三种结局在 `data-explain-kind` 上分得开——它们的后续处置完全不同：
 * 可用的能取回，已清理的只剩元数据，不存在的说明标识本身就错了。
 */
export function ExplainOverlay(props: { explained: ArtifactExplanation; onClose: () => void }) {
  return (
    <AppModal
      open
      centered
      footer={null}
      width={560}
      closeIcon={
        <span data-close-explain="true">
          <X size={16} />
        </span>
      }
      title={props.explained.name ?? props.explained.id}
      onCancel={props.onClose}
    >
      <div
        data-explain-overlay="true"
        data-explain-id={props.explained.id}
        data-explain-kind={props.explained.kind}
      >
        <Typography.Paragraph>{props.explained.text}</Typography.Paragraph>
      </div>
    </AppModal>
  );
}

export function PreviewOverlay(props: {
  item: RetrievedPayload & { id: string; name: string };
  metadata?: LibraryRow | undefined;
  onReveal?: ((id: string) => Promise<void>) | undefined;
  onClose: () => void;
}) {
  const mode = previewModeOf(props.item.mediaType, props.item.name);
  return (
    <aside
      className={styles.previewPane}
      data-preview-overlay="true"
      data-preview-mode={mode}
      data-preview-id={props.item.id}
    >
      <header className={styles.previewHead}>
        <div>
          <strong>{props.item.name}</strong>
          <span className={styles.previewMeta}>
            <span>可用</span>
            {props.metadata === undefined ? null : (
              <>
                <span>{KIND_LABELS[props.metadata.kind] ?? props.metadata.kind}</span>
                <span>{humanBytes(String(props.metadata.bytes))}</span>
                <span>{formatLibraryTime(props.metadata.createdAt)}</span>
              </>
            )}
          </span>
        </div>
        <div className={styles.previewActions}>
          {props.onReveal === undefined ? null : (
            <Button
              type="text"
              size="small"
              aria-label="打开文件位置"
              title="在文件管理器中打开"
              icon={<ExternalLink size={15} />}
              onClick={() => void props.onReveal?.(props.item.id)}
            />
          )}
          <Button
            type="text"
            aria-label="关闭预览"
            data-close-preview="true"
            icon={<X size={16} />}
            onClick={props.onClose}
          />
        </div>
      </header>
      <div className={styles.previewBody}>
        <PreviewBody item={props.item} mode={mode} />
      </div>
    </aside>
  );
}

function PreviewBody(props: { item: RetrievedPayload; mode: PreviewMode }) {
  if (props.mode === 'image') {
    return (
      <Image
        data-preview-image="true"
        alt=""
        preview={false}
        src={`data:${props.item.mediaType};base64,${props.item.bytes}`}
      />
    );
  }
  if (props.mode === 'pdf') {
    return (
      <iframe
        data-preview-pdf="true"
        title="pdf"
        src={`data:application/pdf;base64,${props.item.bytes}`}
      />
    );
  }
  if (props.mode === 'markdown') {
    return (
      <div className={styles.previewMarkdown} data-preview-markdown="true" data-selectable>
        <MarkdownBody text={decodePreviewText(bytesFromBase64(props.item.bytes))} live={false} />
      </div>
    );
  }
  if (props.mode === 'text') {
    // 这张面板存在的唯一理由就是把内容读出来、抄出去；桌面壳整页禁选，得放开。
    return (
      <Typography.Paragraph data-selectable>
        <pre data-preview-text="true">{decodePreviewText(bytesFromBase64(props.item.bytes))}</pre>
      </Typography.Paragraph>
    );
  }
  return (
    <div data-preview-degraded="true">
      <Empty />
    </div>
  );
}

export function filterLibrary(
  items: readonly LibraryRow[],
  kind: string,
  query: string,
): readonly LibraryRow[] {
  const needle = query.trim().toLowerCase();
  /*
   * **折叠接在这条唯一的漏斗上**：所有进表格的行都过它。接在渲染处的话，
   * 将来多一个入口（导出、统计）就会各自看到不同的行数。
   */
  return foldLibraryDuplicates(items).filter((item) => {
    if (kind !== '' && item.kind !== kind) {
      return false;
    }
    return needle === '' || item.name.toLowerCase().includes(needle);
  });
}

function formatLibraryTime(value: number): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'short', timeStyle: 'short' }).format(
    new Date(value),
  );
}
