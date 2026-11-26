/**
 * 一格图片产物。**五档状态各有各的样子**，没有"没列到的落进某个缺省档"。
 *
 * | 档            | 屏幕上                                                   |
 * | ------------- | -------------------------------------------------------- |
 * | `pending`     | 占住最终尺寸的骨架，行高不跳                             |
 * | `ready`       | 缩略图 + 文件名；顶替了上一版的那一格另挂一枚写着字的标记 |
 * | `unavailable` | 占位：说得出是哪一份、多大，指得出下一步                 |
 * | `failed`      | 占位 + 三段式那一句                                      |
 * | `none`        | **退回内嵌文件行**——这套装配没有缩略图能力，不是这张图的错 |
 *
 * `ready` 那一档整格是热区（不另设按钮）；其余两档要摆自己的动作按钮，因此**不套在
 * 按钮里**——按钮套按钮是无效的 HTML，浏览器会把它拆开，而拆法各家不同。
 */
import { Button } from '@topos/ui/controls.js';
import { ProgressiveImage } from '@topos/ui/shared/ui/ProgressiveImage.js';
import { useRef, type ReactNode } from 'react';

import { InlineFilePreview } from '@/features/conversation/ui/transcript/InlineFilePreview.js';
import { formatBytes } from '@/features/conversation/model/transcript/transcript-model.js';
import { useFilePageTitle } from '@/shared/ui/FilePageTitleProvider.js';
import { failureTextOf } from '@/features/conversation/ui/transcript/inline-file-state.js';
import {
  useFileThumbnail,
  type ThumbnailView,
} from '@/features/conversation/ui/transcript/thumbnail-source.js';
import type { RetrievedPayload } from '@/features/file-preview/index.js';
import { useOnScreen } from '@/shared/lib/use-on-screen.js';
import styles from '@/features/conversation/ui/transcript/image-files.module.css';

export interface ImageTileProps {
  readonly fileId: string;
  readonly name: string;
  readonly bytes?: number | undefined;
  readonly supersedes?: string | undefined;
  readonly outdated?: boolean | undefined;
  /** 点这一格放大。缩略图一起交出去，放大那一程先用它顶着。 */
  readonly onOpen: (thumbnail: string | undefined, rect: DOMRect) => void;
  readonly onRetrieve?: ((id: string) => Promise<RetrievedPayload | undefined>) | undefined;
  /** 把这一件摆到右侧预览栏。**拿不到就不摆那个按钮**（§5.4）。 */
  readonly onOpenSidePreview?: ((id: string) => void) | undefined;
  readonly sidePreviewId?: string | undefined;
  readonly onCloseSidePreview?: (() => void) | undefined;
}

/**
 * 占位那一档的正文：**名字 · 多大 · 下一步**。
 *
 * 「多大」用的是文件块里那一份自己的字节数，不需要解开这张图——
 * 而解不开这张图正是走到这一档的原因。
 */
function Placeholder(props: {
  name: string;
  bytes: number | undefined;
  lead: string;
  detail?: string | undefined;
  action?: ReactNode;
}) {
  const summary = `${props.lead}${props.bytes === undefined ? '' : ` · ${formatBytes(props.bytes)}`}`;
  return (
    <div className={styles.placeholder ?? ''} data-image-tile-placeholder="true">
      <span className={styles.placeholderName} title={props.name}>
        {props.name}
      </span>
      <span title={summary}>{summary}</span>
      {props.detail === undefined ? null : <span title={props.detail}>{props.detail}</span>}
      {props.action}
    </div>
  );
}

function TileBody(props: ImageTileProps & { view: ThumbnailView }) {
  const { view } = props;
  const pageTitle = useFilePageTitle();
  if (view.phase === 'pending') {
    return <div className={styles.skeleton ?? ''} data-image-tile-skeleton="true" />;
  }
  if (view.phase === 'ready') {
    return (
      <Button
        type="text"
        className={styles.hit ?? ''}
        aria-label={`放大查看图片：${props.name}`}
        data-image-tile-open={props.fileId}
        onClick={(event) => props.onOpen(view.src, event.currentTarget.getBoundingClientRect())}
      >
        {/* 行内容包在自己的一层里，布局挂在这一层——不去猜按钮内部会不会替我们包一层。 */}
        <span className={styles.frame ?? ''} data-image-tile-frame="true">
          <ProgressiveImage
            className={styles.shot ?? ''}
            src={view.src}
            alt={props.name}
            revealOnMount={view.revealOnMount}
          />
          <span className={styles.caption}>{props.name}</span>
          {/*
           * **「这一版顶替了上一版」是转录里唯一说得出口的版本关系。**
           *
           * 初稿画的是另一头——被顶替的那一版降饱和留在原轮次。实测证伪：
           * 转录**根本不留被顶替的那一行**（`transcript-model.ts` 的 `rowHasSurface`
           * 直接把 `status === 'superseded'` 的产物行滤掉，资料库那一路也照同一个
           * 集合去重），「一件事一张卡」是既有裁决。所以能标的只有新的这一格。
           * 用词与内嵌文件卡同一套（新增 / 修改）。
           */}
          {props.supersedes === undefined ? null : (
            <span className={styles.badge} data-image-tile-badge="modified">
              修改
            </span>
          )}
        </span>
      </Button>
    );
  }
  if (view.phase === 'unavailable') {
    return (
      <Placeholder
        name={props.name}
        bytes={props.bytes}
        lead="无法生成这张图的缩略图"
        detail={
          props.onOpenSidePreview === undefined && pageTitle !== undefined
            ? `请在「${pageTitle}」中打开原图查看。`
            : undefined
        }
        action={
          props.onOpenSidePreview === undefined ? undefined : (
            <Button
              type="link"
              size="small"
              className={styles.placeholderAction ?? ''}
              data-image-tile-fallback={props.fileId}
              onClick={() => props.onOpenSidePreview?.(props.fileId)}
            >
              在预览栏中打开原图
            </Button>
          )
        }
      />
    );
  }
  return (
    <Placeholder
      name={props.name}
      bytes={props.bytes}
      lead="未取到这张图的内容"
      detail={failureTextOf(undefined, pageTitle)}
    />
  );
}

export function ImageFileTile(props: ImageTileProps) {
  /*
   * **滚到眼前才去取。** 一轮可以产出几十张图，而轨上同时看得见的只有三四张；
   * 全部一起取买到的是一次几十兆的解码与传输，而用户一张都没看。没滚到的那些停在
   * 骨架上——它占住最终尺寸，所以往回滚也不会有行高跳动。
   */
  const tile = useRef<HTMLElement | null>(null);
  const onScreen = useOnScreen(tile);
  /*
   * 退路那两样一起交进去：宿主缩不出来时用原件顶上（理由见 `thumbnail-source.tsx`）。
   * `bytes` 是产物自己报的大小，用来给那条退路封顶——**不解开这张图**，而解不开
   * 正是走到这一档的原因。
   */
  const view = useFileThumbnail(props.fileId, {
    retrieve: props.onRetrieve,
    bytes: props.bytes,
    enabled: onScreen,
  });
  return (
    <figure
      ref={tile}
      className={styles.tile ?? ''}
      data-image-tile={props.fileId}
      data-image-tile-name={props.name}
      data-image-tile-state={view.phase}
      data-image-tile-change={props.supersedes === undefined ? 'added' : 'modified'}
    >
      {view.phase === 'none' ? (
        /*
         * **没有缩略图能力时退回既有的内嵌文件行**，而不是画一个打不开的图片框。
         * 命令行与还没接上取件口的宿主都落在这一档；那仍然是一个能用的入口。
         */
        <InlineFilePreview
          fileId={props.fileId}
          name={props.name}
          bytes={props.bytes}
          supersedes={props.supersedes}
          outdated={props.outdated}
          onRetrieve={props.onRetrieve ?? (async () => undefined)}
          onOpenSidePreview={props.onOpenSidePreview}
          sidePreviewId={props.sidePreviewId}
          onCloseSidePreview={props.onCloseSidePreview}
        />
      ) : (
        <TileBody {...props} view={view} />
      )}
    </figure>
  );
}
