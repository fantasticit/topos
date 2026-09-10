import { Button } from 'antd';
import {
  ChevronRight,
  FileCode2,
  FileImage,
  FileQuestion,
  FileText,
  PanelRight,
} from 'lucide-react';
import { type ReactNode } from 'react';

import { formatBytes } from '@/features/conversation/model/transcript/transcript-model.js';
import {
  DiffView,
  LibraryPreviewBody,
  bytesFromBase64,
  decodePreviewText,
  previewModeOf,
  type PreviewMode,
  type RetrievedPayload,
} from '@/features/library/index.js';
import {
  useInlineFile,
  type InlineFileTab,
} from '@/features/conversation/ui/transcript/inline-file-state.js';
import styles from '@/features/conversation/ui/transcript/inline-file-preview.module.css';

/**
 * 对话流里的**内嵌文件卡**。
 *
 * 用户原话：「外部 agent 改的代码、改的图片，我要都能预览，否则我无法进行工作。」
 * 从前这一行只是个入口——点它把「我的文件」那一栏拉出来，视线离开对话、上下文断掉。
 * 现在它就地展开，预览正文**复用「我的文件」那一份**（`LibraryPreviewBody`）。
 *
 * **取内容是点开时才做的事**：一轮十件产物在进屏那一刻各拉一次 base64 全文，
 * 等于把资料库那次 13.4 MB 的全量拉取搬进转录（`use-session-library.ts` 记着那笔账）。
 *
 * 状态机（含与右侧预览栏的互斥）在 `inline-file-state.ts`；这里只负责画。
 */

/** 折叠行左边那枚图标按预览种类分档；取不到内容时按文件名先猜一个。 */
function iconOf(mode: PreviewMode): ReactNode {
  if (mode === 'image') {
    return <FileImage size={14} />;
  }
  if (mode === 'text') {
    return <FileCode2 size={14} />;
  }
  if (mode === 'degraded') {
    return <FileQuestion size={14} />;
  }
  return <FileText size={14} />;
}

/**
 * 预览取不到时那句话。**三段式**（`rules/user-facing-copy.md`）：发生了什么 /
 * 为什么 / 接下来做什么。宿主已经把原因写成人话了（`external-file-notice.ts`），
 * 这里只负责在宿主什么都没说时兜住。
 */
function failureTextOf(reason: string | undefined): string {
  if (reason !== undefined && reason.trim() !== '') {
    return reason;
  }
  return '未取到该文件的内容快照：它可能已被清理，或当前无法读取。请在「资料库」中确认这份文件是否仍然可用，然后重试。';
}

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

function HeadMeta(props: {
  supersedes: string | undefined;
  bytes: number | undefined;
  outdated: boolean | undefined;
}) {
  return (
    <span className={styles.meta}>
      <span>{props.supersedes === undefined ? '新增' : '修改'}</span>
      {props.bytes === undefined ? null : <span>{formatBytes(props.bytes)}</span>}
      {props.outdated === true ? <span>已有更新版本</span> : null}
    </span>
  );
}

export function InlineFilePreview(props: {
  artifactId: string;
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
  const { phase, payload, previous, tab } = view;
  const shown = tab === 'before' && previous !== null ? previous : payload;
  const mode = previewModeOf(shown?.mediaType ?? '', props.name);
  const textual = mode === 'text' || mode === 'markdown';
  const open = phase === 'expanded' || phase === 'failed';
  /** 「差异」那一档只有在真有前一版时才存在——新增的文件没有可比的对象。 */
  const diffing = previous !== null && tab === 'diff';
  return (
    <div
      className={styles.card ?? ''}
      data-inline-file={props.artifactId}
      data-inline-file-name={props.name}
      data-inline-file-state={phase}
      data-inline-file-open={String(open)}
      data-inline-file-change={props.supersedes === undefined ? 'added' : 'modified'}
      data-inline-file-tab={previous === null ? 'after' : tab}
      {...(props.outdated === true ? { 'data-inline-file-outdated': 'true' } : {})}
      {...(phase === 'expanded' ? { 'data-inline-file-mode': mode } : {})}
      {...(props.bytes === undefined ? {} : { 'data-inline-file-bytes': String(props.bytes) })}
    >
      <Button
        type="text"
        className={styles.head ?? ''}
        block
        aria-expanded={open}
        data-artifact-card={props.artifactId}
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
        <span className={styles.row ?? ''} data-inline-file-row={props.artifactId}>
          <span
            className={styles.chevron}
            data-inline-file-chevron={open ? 'open' : 'closed'}
            aria-hidden="true"
          >
            {/*
             * **两格标记，各管一档。**
             *
             * 缺省那一档转的是这枚图标（90°，曲线与时长跟着卡片那一套）；
             * `prefers-reduced-motion` 那一档不转，改由下面那格换字形——
             * 旋转是运动，换形是状态，两者不该混在同一个元素上。
             *
             * 字形由 JSX 按开合给出而不是 CSS `content`：这样两档共用同一条
             * `data-inline-file-chevron` 判据，用例不必去读样式表。
             */}
            <span className={styles.chevronIcon}>
              <ChevronRight size={14} />
            </span>
            <span className={styles.chevronGlyph}>{open ? '\u25BE' : '\u25B8'}</span>
          </span>
          <span className={styles.icon} aria-hidden="true">
            {iconOf(mode)}
          </span>
          <span className={styles.name} title={props.name}>
            {props.name}
          </span>
          <HeadMeta supersedes={props.supersedes} bytes={props.bytes} outdated={props.outdated} />
        </span>
      </Button>
      {props.onOpenSidePreview === undefined ? null : (
        <Button
          type="text"
          size="small"
          className={styles.sideEntry ?? ''}
          aria-label="在右侧预览栏中放大查看"
          title="在右侧预览栏中放大查看"
          data-artifact-open={props.artifactId}
          data-inline-file-zoom={props.artifactId}
          icon={<PanelRight size={14} />}
          onClick={view.openSide}
        />
      )}
      {phase === 'loading' ? (
        <div className={styles.skeleton} data-inline-file-skeleton="true" aria-hidden="true">
          <span className={styles.skeletonBar} />
          <span className={styles.skeletonBar} />
          <span className={styles.skeletonBar} />
        </div>
      ) : null}
      {phase === 'failed' ? (
        <p className={styles.failure} data-inline-file-failure="true">
          {failureTextOf(view.failure)}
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
                  <DiffView before={textOf(previous)} after={textOf(payload)} textual={textual} />
                ) : null}
                {diffing || shown === null ? null : (
                  <LibraryPreviewBody item={shown} mode={mode} name={props.name} />
                )}
              </>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
