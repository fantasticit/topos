import { Button } from '@topos/ui/controls.js';
import { ChevronRight as CaretRight, PanelLeft as Sidebar } from '@topos/ui/icons.js';
import { useMemo } from 'react';

import {
  DiffView,
  FilePreviewBody,
  bytesFromBase64,
  decodePreviewText,
  previewModeOf,
  type RetrievedPayload,
} from '@/features/file-preview/index.js';
import {
  failureTextOf,
  useInlineFile,
  type InlineFileTab,
} from '@/features/conversation/ui/transcript/inline-file-state.js';
import { useFilePageTitle } from '@/shared/ui/FilePageTitleProvider.js';
import { FileIdentity } from '@/features/conversation/ui/transcript/FileIdentity.js';
import styles from '@/features/conversation/ui/transcript/inline-file-preview.module.css';

/**
 * 对话流里的**内嵌文件卡**。
 *
 * 用户反馈（转述）：接入的 agent 改动的代码与图片都必须能预览，否则无法开展工作。
 * 从前这一行只是个入口——点它把文件页那一栏拉出来，视线离开对话、上下文断掉。
 * 现在它就地展开，预览正文**复用文件页那一份**（`FilePreviewBody`）。
 *
 * **取内容是点开时才做的事**：一轮十件产物在进屏那一刻各拉一次 base64 全文，
 * 等于把资料库那次 13.4 MB 的全量拉取搬进转录（`use-session-library.ts` 记着那笔账）。
 *
 * 状态机（含与右侧预览栏的互斥）在 `inline-file-state.ts`；这里只负责画。
 */

function textOf(payload: RetrievedPayload | null): string {
  return payload === null ? '' : decodePreviewText(bytesFromBase64(payload.bytes));
}

const TAB_LABELS: Record<InlineFileTab, string> = { diff: '差异', before: '改前', after: '改后' };
const TABS: readonly InlineFileTab[] = ['diff', 'before', 'after'];

function TabRow(props: { active: InlineFileTab; onPick: (tab: InlineFileTab) => void }) {
  return (
    <div className={styles.versions} data-inline-file-versions="true">
      {TABS.map((tab) => (
        <Button
          key={tab}
          size="small"
          className={styles.versionTab ?? ''}
          data-inline-file-version={tab}
          aria-pressed={props.active === tab}
          onClick={() => props.onPick(tab)}
        >
          {TAB_LABELS[tab]}
        </Button>
      ))}
    </div>
  );
}

export function InlineFilePreview(props: {
  fileId: string;
  name: string;
  bytes?: number | undefined;
  /** 这一版顶替了哪一版。有值即「修改」，没有即「新增」。 */
  supersedes?: string | undefined;
  /** 它自己已被更新版本顶替。 */
  outdated?: boolean | undefined;
  onRetrieve: (id: string) => Promise<RetrievedPayload | undefined>;
  /**
   * 把这件产物摆到侧边预览栏里。那一栏上有下载与「在文件管理器中打开」，卡片里没有。
   * **两者互斥**（见 `inline-file-state.ts`）：一份内容同一时刻只出现一次。
   */
  onOpenSidePreview?: ((id: string) => void) | undefined;
  /** 右侧预览栏此刻摆的是哪一件，以及怎么关掉它。互斥靠这两格。 */
  sidePreviewId?: string | undefined;
  onCloseSidePreview?: (() => void) | undefined;
}) {
  const view = useInlineFile(props);
  const pageTitle = useFilePageTitle();
  const { phase, payload, previous, tab } = view;
  const shown = tab === 'before' && previous !== null ? previous : payload;
  const mode = useMemo(
    () => previewModeOf(shown?.mediaType ?? '', props.name, shown?.bytes),
    [shown?.mediaType, shown?.bytes, props.name],
  );
  const textual = mode === 'text' || mode === 'markdown' || mode === 'html';
  const open = phase === 'expanded' || phase === 'failed';
  /** 「差异」那一档只有在真有前一版时才存在——新增的文件没有可比的对象。 */
  const diffing = previous !== null && tab === 'diff';
  // 解码按内容记住：这张卡随根组件每帧重渲，而内容一次加载整体替换。
  const beforeText = useMemo(() => (diffing ? textOf(previous) : ''), [diffing, previous]);
  const afterText = useMemo(() => (diffing ? textOf(payload) : ''), [diffing, payload]);
  return (
    <div
      className={styles.card ?? ''}
      data-inline-file={props.fileId}
      data-inline-file-name={props.name}
      data-inline-file-state={phase}
      data-inline-file-open={String(open)}
      data-inline-file-change={props.supersedes === undefined ? 'added' : 'modified'}
      data-inline-file-tab={previous === null ? 'after' : tab}
      {...(props.outdated === true ? { 'data-inline-file-outdated': 'true' } : {})}
      {...(phase === 'expanded' ? { 'data-inline-file-mode': diffing ? 'text' : mode } : {})}
      {...(props.bytes === undefined ? {} : { 'data-inline-file-bytes': String(props.bytes) })}
    >
      <Button
        type="text"
        className={styles.head ?? ''}
        block
        aria-expanded={open}
        data-session-file-card={props.fileId}
        onClick={view.toggle}
      >
        {/*
         * **行内容包在自己这一层里。**
         *
         * 这里此前没有这一层，样式靠 `.head > span` 去够——而那条选择器建立在
         * 「antd 把 children 包进一层 span」这个假设上。实测 DOM 证伪：antd Button
         * 直接渲染 children，于是那条 `flex: 1 1 auto` 命中了下面四格**每一个**，
         * 四格等分整行，屏幕上是「图标在左五分之一、名字居中」的散架样子。
         *
         * 修法不是加一条更强的覆盖，而是**不再猜别人的内部结构**：布局挂在这一层，
         * 与 antd 渲染成什么样无关。同一个错误在执行日志那一屏也犯过一遍。
         */}
        <span className={styles.row ?? ''} data-inline-file-row={props.fileId}>
          <FileIdentity
            name={props.name}
            bytes={props.bytes}
            change={props.supersedes === undefined ? 'added' : 'modified'}
            outdated={props.outdated}
          />
        </span>
      </Button>
      <span className={styles.inlineActions} data-inline-file-actions="true">
        {props.onOpenSidePreview === undefined ? null : (
          <Button
            type="text"
            className={styles.sideEntry ?? ''}
            aria-label="在右侧预览栏中放大查看"
            title="在右侧预览栏中放大查看"
            data-session-file-open={props.fileId}
            data-inline-file-zoom={props.fileId}
            icon={<Sidebar size={16} />}
            onClick={view.openSide}
          />
        )}
        <Button
          type="text"
          className={styles.toggleEntry ?? ''}
          aria-label={open ? '收起文件预览' : '展开文件预览'}
          aria-expanded={open}
          onClick={view.toggle}
        >
          <span
            className={styles.chevron}
            data-inline-file-chevron={open ? 'open' : 'closed'}
            aria-hidden="true"
          >
            <span className={styles.chevronIcon}>
              <CaretRight size={14} />
            </span>
            <span className={styles.chevronGlyph}>{open ? '\u25BE' : '\u25B8'}</span>
          </span>
        </Button>
      </span>
      {phase === 'loading' ? (
        <div className={styles.skeleton} data-inline-file-skeleton="true" aria-hidden="true">
          <span className={styles.skeletonBar} />
          <span className={styles.skeletonBar} />
          <span className={styles.skeletonBar} />
        </div>
      ) : null}
      {phase === 'failed' ? (
        <p className={styles.failure} data-inline-file-failure="true">
          {failureTextOf(view.failure, pageTitle)}
        </p>
      ) : null}
      <div className={styles.body}>
        <div className={styles.bodyInner}>
          <div className={styles.bodyContent} data-inline-file-body="true">
            {/*
             * **收起来就把正文摘下来，不只是把高度归零。**
             *
             * 用户实测：两张并排的窄卡，展开第一张再收起，它变成整行满宽、独占一行。
             * 成因是折叠只动高度（`.body` 的 `grid-template-rows: 0fr`），正文仍留在
             * DOM 里，一张 2342 像素宽的图照旧把这张卡的 max-content 宽度撑满；产物棚
             * 是 `flex-wrap: wrap`，flex 基准取的正是那个宽度。样式文件在 `min-width`
             * 那一段写过同一句话，只是漏了另一根轴。
             *
             * 摘下来的只是节点，**内容仍在 `useInlineFile` 的状态里**（`payload`），
             * 再展开不重取。代价是收起那一下没有补间——正文瞬间撤走、高度本来就已是零；
             * 展开那一程的补间原样保留，而收起有标题行这个不动的锚，读得出去了哪里。
             */}
            {open ? (
              <>
                {previous === null ? null : <TabRow active={tab} onPick={view.setTab} />}
                {diffing ? (
                  <DiffView before={beforeText} after={afterText} textual={textual} />
                ) : null}
                {diffing || shown === null ? null : (
                  <FilePreviewBody item={shown} mode={mode} name={props.name} />
                )}
              </>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
