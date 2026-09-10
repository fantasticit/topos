/**
 * 转录里的图片产物：**默认就是一张看得见的图，不是一行要点开的文件名**。
 *
 * 用户原话：「我想看图片，对话消息看不到」「我根本在对话历史预览不到文件」。
 * 让他先点一次才看得到，那一次点击就是设计的失败本身。
 *
 * ## 缩略图不是原图
 *
 * 每一格的内容来自宿主的 `library.thumbnail`（走 `preview.seam` 的 `thumbnail` 那一格），
 * **不是把原图搬进来由 CSS 缩下来**：一屏可能有十几张图，现场那四张是 1.9 MB 一张。
 * 拿不到那一档时退回内嵌文件行（在 `ImageArtifactTile` 里）。
 *
 * ## 与右侧预览栏互斥
 *
 * 同一份内容同一时刻只出现一次（§4.1）：放大之前先把那一栏关掉。**判据盯的是此刻
 * 真正立着的那一份**（`sidePreviewId`），不是"我们是不是刚打开过它"——本仓真出现过
 * 互斥逻辑盯错了状态、判据恒假、一次都没触发。
 */
import { Button } from 'antd';
import { useState } from 'react';

import { imageTilesOf } from '@/features/conversation/model/transcript/transcript-images.js';
import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import {
  ImageArtifactTile,
  type ImageTileProps,
} from '@/features/conversation/ui/transcript/ImageArtifactTile.js';
import {
  ImageLightbox,
  type LightboxItem,
} from '@/features/conversation/ui/transcript/ImageLightbox.js';
import type { MotionRect } from '@/features/conversation/model/transcript/image-lightbox-motion.js';
import type { RetrievedPayload } from '@/features/library/index.js';
import styles from '@/features/conversation/ui/transcript/image-artifacts.module.css';

/** 行标识去掉前缀就是产物标识——与产物行那一路取的是同一个。 */
function artifactIdOf(row: GuiRow): string {
  return row.id.replace(/^artifact-/, '');
}

export interface ImageGridProps {
  readonly rows: readonly GuiRow[];
  readonly onOpenLibrary?: (() => void) | undefined;
  readonly onOpenArtifact?: ((id: string) => void) | undefined;
  readonly onRetrieve?: ((id: string) => Promise<RetrievedPayload | undefined>) | undefined;
  readonly sidePreviewId?: string | undefined;
  readonly onCloseSidePreview?: (() => void) | undefined;
}

interface OpenAt {
  readonly index: number;
  readonly origin?: MotionRect | undefined;
  readonly thumbnails: ReadonlyMap<string, string | undefined>;
}

export function ImageArtifactGrid(props: ImageGridProps) {
  const [open, setOpen] = useState<OpenAt | null>(null);
  const { tiles, hidden } = imageTilesOf(props.rows);
  const items: readonly LightboxItem[] = tiles.map((row) => ({
    id: artifactIdOf(row),
    name: row.name ?? artifactIdOf(row),
    ...(open === null ? {} : { thumbnail: open.thumbnails.get(artifactIdOf(row)) }),
  }));

  const openAt = (index: number, thumbnail: string | undefined, rect: DOMRect) => {
    // 那一栏一开，转录列的栅格就变两栏；放大之前先把它关掉，否则同一份内容出现两次。
    if (props.sidePreviewId !== undefined) {
      props.onCloseSidePreview?.();
    }
    const thumbnails = new Map(open?.thumbnails ?? []);
    thumbnails.set(items[index]?.id ?? '', thumbnail);
    setOpen({ index, origin: rect, thumbnails });
  };

  return (
    <div
      className={styles.grid ?? ''}
      data-image-grid="true"
      data-image-grid-count={String(tiles.length + (hidden === 0 ? 0 : 1))}
    >
      {tiles.map((row, index) => (
        <ImageArtifactTile
          key={row.id}
          {...tilePropsOf(row, props)}
          onOpen={(thumbnail, rect) => openAt(index, thumbnail, rect)}
        />
      ))}
      {hidden === 0 ? null : (
        <Button
          type="text"
          className={styles.more ?? ''}
          data-image-grid-overflow={String(hidden)}
          onClick={() => props.onOpenLibrary?.()}
        >
          另有 {hidden} 张图片未在此展示 · 在「我的文件」中查看
        </Button>
      )}
      {open === null ? null : (
        <ImageLightbox
          items={items}
          index={open.index}
          origin={open.origin}
          onIndex={(index) => setOpen({ ...open, index, origin: undefined })}
          onClose={() => setOpen(null)}
          onRetrieve={props.onRetrieve}
        />
      )}
    </div>
  );
}

/** 一格要的那几项，逐字段挑——`GuiRow` 上还有一堆与图片无关的东西。 */
function tilePropsOf(row: GuiRow, props: ImageGridProps): Omit<ImageTileProps, 'onOpen'> {
  const artifactId = artifactIdOf(row);
  return {
    artifactId,
    name: row.name ?? artifactId,
    bytes: row.bytes,
    supersedes: row.supersedes,
    outdated: row.status === 'superseded',
    onRetrieve: props.onRetrieve,
    onOpenSidePreview: props.onOpenArtifact,
    sidePreviewId: props.sidePreviewId,
    onCloseSidePreview: props.onCloseSidePreview,
  };
}
