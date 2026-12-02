/**
 * 转录里的图片产物：**默认就是一张看得见的图，不是一行要点开的文件名**。
 *
 * 用户原话：「我想看图片，对话消息看不到」「我根本在对话历史预览不到文件」。
 * 让他先点一次才看得到，那一次点击就是设计的失败本身。
 *
 * ## 一整轨，不截断
 *
 * 此前这里最多摆 3 张，剩下的压成一句「另有 N 张图片未在此展示 · 在文件页中查看」。
 * 那个上限买到的是一行固定高度，代价是**用户要去另一个地方才看得到自己这一轮的产出**——
 * 而那正是这一块当初存在的理由。现在这一轮产出几张就摆几张，轨两端各有一颗翻页钮；
 * **没滚到的那些不去取**（`useOnScreen` → `useFileThumbnail` 的 `enabled`），
 * 所以"全都摆出来"不等于"全都下载下来"。
 *
 * ## 缩略图不是原图
 *
 * 每一格的内容来自宿主的缩略图提供方（走 `preview.seam` 的 `thumbnail` 那一格），
 * **不是把原图搬进来由 CSS 缩下来**：一屏可能有十几张图，现场那四张是 1.9 MB 一张。
 * 拿不到那一档时退回内嵌文件行（在 `ImageFileTile` 里）。
 *
 * ## 与右侧预览栏互斥
 *
 * 同一份内容同一时刻只出现一次（§4.1）：放大之前先把那一栏关掉。**判据盯的是此刻
 * 真正立着的那一份**（`sidePreviewId`），不是"我们是不是刚打开过它"——本仓真出现过
 * 互斥逻辑盯错了状态、判据恒假、一次都没触发。
 */
import { Button } from '@topos/ui/controls.js';
import { ChevronLeft as CaretLeft, ChevronRight as CaretRight } from '@topos/ui/icons.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { isImageFileRow } from '@/features/conversation/model/transcript/transcript-images.js';
import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import {
  ImageFileTile,
  type ImageTileProps,
} from '@/features/conversation/ui/transcript/ImageFileTile.js';
import { ImageLightbox, type MotionRect } from '@/shared/ui/ImageLightbox.js';
import { usePrefersReducedMotion } from '@/shared/ui/use-prefers-reduced-motion.js';
import { imageMediaTypeOf, type RetrievedPayload } from '@/features/file-preview/index.js';
import styles from '@/features/conversation/ui/transcript/image-files.module.css';

/** 行标识去掉前缀就是产物标识——与产物行那一路取的是同一个。 */
function artifactIdOf(row: GuiRow): string {
  return row.fileId ?? row.id;
}

export interface ImageGridProps {
  readonly rows: readonly GuiRow[];
  readonly onOpenFile?: ((id: string) => void) | undefined;
  readonly onRetrieve?: ((id: string) => Promise<RetrievedPayload | undefined>) | undefined;
  readonly sidePreviewId?: string | undefined;
  readonly onCloseSidePreview?: (() => void) | undefined;
}

interface OpenAt {
  readonly index: number;
  readonly origin?: MotionRect | undefined;
  readonly thumbnails: ReadonlyMap<string, string | undefined>;
}

/**
 * 轨两端那两颗钮该不该出现。
 *
 * **判据是"这一头还有没有东西"**，不是"总共几张"：轨的宽度由窗口决定，五张图在宽屏上
 * 可能一眼看完。滚到头就把那一头的钮收掉——一颗点了什么都不会发生的钮比没有更糟。
 */
const EDGE_TOLERANCE_PX = 8;

/** 等边界状态提交、对侧钮挂载后再迁移焦点；测量时查 DOM 会查到上一帧。 */
function keepFocusInRail(node: HTMLDivElement, side: 'start' | 'end') {
  const opposite = side === 'start' ? 'end' : 'start';
  const target =
    node.parentElement?.querySelector<HTMLElement>(`[data-image-rail-step="${opposite}"]`) ??
    node.querySelector<HTMLElement>('[data-image-tile-open]') ??
    node.querySelector<HTMLElement>('[data-image-tile] button') ??
    node;
  target.focus();
}

function railEdgesOf(node: HTMLDivElement) {
  const remainingWidth = node.scrollWidth - node.clientWidth - node.scrollLeft;
  return { start: node.scrollLeft > EDGE_TOLERANCE_PX, end: remainingWidth > EDGE_TOLERANCE_PX };
}

function departingSideOf(
  node: HTMLDivElement,
  edges: ReturnType<typeof railEdgesOf>,
): 'start' | 'end' | null {
  const focused = document.activeElement;
  if (focused === null || !node.parentElement?.contains(focused)) {
    return null;
  }
  const side = focused.getAttribute('data-image-rail-step');
  if (side === 'start' && !edges.start) {
    return side;
  }
  return side === 'end' && !edges.end ? side : null;
}

function useRailEdges(track: React.RefObject<HTMLDivElement | null>, count: number) {
  const [edges, setEdges] = useState({ start: false, end: false });
  const departingSide = useRef<'start' | 'end' | null>(null);
  const measure = useCallback(() => {
    const node = track.current;
    if (node === null) {
      return;
    }
    /*
     * **留 8px 的容差，不与 0 直接比。**
     *
     * 轨自己有 2px 的内边距（给焦点环让位），而格子带着 `scroll-snap-align: start`——
     * 于是它静止时就停在 `scrollLeft === 2` 上，与 0 直接比会让"向左"那颗钮在一次都
     * 没滚过的轨上也亮着。加上分数像素与各家滚动条的取整，8px 是一个读得出意图的下限：
     * 不到半格的位移不算"这一头还有东西"。
     */
    setEdges(railEdgesOf(node));
  }, [track]);
  const captureDepartingFocus = useCallback(() => {
    const node = track.current;
    if (node === null) {
      return;
    }
    const side = departingSideOf(node, railEdgesOf(node));
    if (side !== null) {
      departingSide.current = side;
    }
  }, [track]);
  useEffect(() => {
    const node = track.current;
    if (node === null) {
      return;
    }
    measure();
    const onGeometryChange = () => {
      captureDepartingFocus();
      measure();
    };
    node.addEventListener('scroll', onGeometryChange, { passive: true });
    // 窗口宽度一变，"这一头还有没有东西"就换了答案；不听的话两颗钮会停在旧答案上。
    const observer =
      typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(onGeometryChange);
    observer?.observe(node);
    for (const tile of node.querySelectorAll('[data-image-tile]')) {
      observer?.observe(tile);
    }
    return () => {
      node.removeEventListener('scroll', onGeometryChange);
      observer?.disconnect();
    };
  }, [track, measure, captureDepartingFocus, count]);
  useEffect(() => {
    const side = departingSide.current;
    const node = track.current;
    if (side !== null && node !== null) {
      keepFocusInRail(node, side);
      departingSide.current = null;
    }
  }, [edges, track]);
  return edges;
}

export function ImageFileGrid(props: ImageGridProps) {
  const [open, setOpen] = useState<OpenAt | null>(null);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const track = useRef<HTMLDivElement | null>(null);
  const tiles = props.rows.filter(isImageFileRow);
  const edges = useRailEdges(track, tiles.length);
  const items = tiles.map((row) => ({
    id: artifactIdOf(row),
    name: row.name ?? artifactIdOf(row),
    ...(open === null ? {} : { src: open.thumbnails.get(artifactIdOf(row)) }),
  }));

  /*
   * **取原件那个回调必须是稳定的。**
   *
   * 放大层用它当效应的依赖（`onResolve` 变了就重新取一次原件）。在这里现造一个的话，
   * 上游每来一帧转录就换一个新函数——效应跟着重跑，已经换上的原件被打回缩略图再取一遍。
   * 屏幕上是一次闪回，网络上是一次白取，而两样都不会有任何一处报错。
   *
   * 名字走 ref：它只在"翻译媒体类型"时读一次，不该把这个函数拖进每渲染一次就变的行列。
   */
  const names = useRef(new Map<string, string>());
  names.current = new Map(items.map((one) => [one.id, one.name]));
  const retrieve = props.onRetrieve;
  const resolve = useMemo(
    () =>
      retrieve === undefined
        ? undefined
        : async (id: string) => {
            const payload = await retrieve(id);
            if (payload === undefined) {
              return undefined;
            }
            const name = names.current.get(id) ?? payload.name ?? '';
            return `data:${imageMediaTypeOf(payload.mediaType, name)};base64,${payload.bytes}`;
          },
    [retrieve],
  );

  const openAt = (index: number, thumbnail: string | undefined, rect: DOMRect) => {
    // 那一栏一开，转录列的栅格就变两栏；放大之前先把它关掉，否则同一份内容出现两次。
    if (props.sidePreviewId !== undefined) {
      props.onCloseSidePreview?.();
    }
    const thumbnails = new Map(open?.thumbnails ?? []);
    thumbnails.set(items[index]?.id ?? '', thumbnail);
    setOpen({ index, origin: rect, thumbnails });
    setLightboxOpen(true);
  };
  const reducedMotion = usePrefersReducedMotion();
  /** 一次拨过去八成可视宽度：留一点重叠，用户才认得出"刚才那张的右边是这张"。 */
  const scrollBy = (direction: number) =>
    track.current?.scrollBy({
      left: direction * (track.current.clientWidth * 0.8),
      behavior: reducedMotion ? 'auto' : 'smooth',
    });

  return (
    <div
      className={styles.rail ?? ''}
      data-image-rail="true"
      data-image-rail-count={String(tiles.length)}
    >
      {!edges.start ? null : <RailButton side="start" onClick={() => scrollBy(-1)} />}
      <div
        ref={track}
        className={styles.grid ?? ''}
        data-image-grid="true"
        data-image-grid-count={String(tiles.length)}
        role="group"
        aria-label="本轮图片"
        tabIndex={-1}
      >
        {tiles.map((row, index) => (
          <ImageFileTile
            key={row.id}
            {...tilePropsOf(row, props)}
            onOpen={(thumbnail, rect) => openAt(index, thumbnail, rect)}
          />
        ))}
      </div>
      {!edges.end ? null : <RailButton side="end" onClick={() => scrollBy(1)} />}
      {open === null ? null : (
        <ImageLightbox
          open={lightboxOpen}
          items={items}
          index={open.index}
          origin={open.origin}
          onIndex={(index) => setOpen({ ...open, index, origin: undefined })}
          onClose={() => setLightboxOpen(false)}
          onResolve={resolve}
        />
      )}
    </div>
  );
}

/** 轨两端那一颗。图标没有字，名字走 `aria-label`。 */
function RailButton(props: { side: 'start' | 'end'; onClick: () => void }) {
  const next = props.side === 'end';
  return (
    <Button
      type="text"
      className={styles.railStep ?? ''}
      data-image-rail-step={props.side}
      aria-label={next ? '向右查看更多图片' : '向左查看更多图片'}
      icon={next ? <CaretRight size={16} /> : <CaretLeft size={16} />}
      onClick={props.onClick}
    />
  );
}

/** 一格要的那几项，逐字段挑——`GuiRow` 上还有一堆与图片无关的东西。 */
function tilePropsOf(row: GuiRow, props: ImageGridProps): Omit<ImageTileProps, 'onOpen'> {
  const fileId = artifactIdOf(row);
  return {
    fileId,
    name: row.name ?? fileId,
    bytes: row.bytes,
    supersedes: row.supersedes,
    outdated: row.status === 'superseded',
    onRetrieve: props.onRetrieve,
    onOpenSidePreview: props.onOpenFile,
    sidePreviewId: props.sidePreviewId,
    onCloseSidePreview: props.onCloseSidePreview,
  };
}
