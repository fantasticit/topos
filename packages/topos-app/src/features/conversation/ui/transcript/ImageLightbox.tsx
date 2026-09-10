/**
 * 放大查看：**由被点的那一格原位长到中心**。
 *
 * 放大的是它自己，不是另开一张新卡——返回时沿同一条路径缩回原格，位置关系因此不必
 * 靠记忆（`rules/ux-design-principles.md` §3.2：锚点不动）。
 *
 * ## 只写壳
 *
 * 正文是一张 `img`，源先用手上那张缩略图、原件取回来之后就地换掉。**先给看得见的东西**，
 * 而不是先转一圈骨架：缩略图此刻已经在内存里，白白空着那 200 毫秒买不到任何东西。
 *
 * ## 减少动态效果那一档
 *
 * 位移与补间由样式表撤掉（`transition: none`），**不在这里判 `matchMedia`**：判两遍
 * 就有两处判据，其中一处迟早漏档。位置关系那三样静态标记（描边 / 来自第几格 /
 * 显式关闭按钮）在两档里都在——它们在有动画的那一档也一样有用。
 */
import { Button } from 'antd';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import {
  flipTransformOf,
  type MotionRect,
} from '@/features/conversation/model/transcript/image-lightbox-motion.js';
import { imageMediaTypeOf, type RetrievedPayload } from '@/features/library/index.js';
import styles from '@/features/conversation/ui/transcript/image-artifacts.module.css';

export interface LightboxItem {
  readonly id: string;
  readonly name: string;
  /** 手上那张缩略图，原件到位之前先顶着。没有也成立，那时先空着。 */
  readonly thumbnail?: string | undefined;
}

/** 原件取回来之后的 `data:` URL；取不到就退回缩略图。 */
function sourceOf(payload: RetrievedPayload | null, item: LightboxItem): string | undefined {
  if (payload === null) {
    return item.thumbnail;
  }
  const mediaType = imageMediaTypeOf(payload.mediaType, payload.name ?? item.name);
  return `data:${mediaType};base64,${payload.bytes}`;
}

/** 把 FLIP 的起点挂上去，再在下一帧撤掉——**撤掉那一下才是动画本身**。 */
function useFlip(origin: MotionRect | undefined, index: number) {
  const frame = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const node = frame.current;
    if (node === null) {
      return;
    }
    const transform = flipTransformOf(origin, node.getBoundingClientRect());
    if (transform === undefined) {
      return;
    }
    node.style.transform = transform;
    const handle = globalThis.requestAnimationFrame(() => {
      node.style.transform = '';
    });
    return () => {
      globalThis.cancelAnimationFrame(handle);
    };
  }, [origin, index]);
  return frame;
}

function useOriginalImage(item: LightboxItem, onRetrieve?: LightboxProps['onRetrieve']) {
  const [payload, setPayload] = useState<RetrievedPayload | null>(null);
  useEffect(() => {
    setPayload(null);
    if (onRetrieve === undefined) {
      return;
    }
    let live = true;
    // 取不到原件不算错：缩略图还在，用户仍然看得见这张图，只是不是原始分辨率。
    onRetrieve(item.id).then(
      (retrieved) => {
        if (live && retrieved !== undefined) {
          setPayload(retrieved);
        }
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [item.id, onRetrieve]);
  return payload;
}

export interface LightboxProps {
  readonly items: readonly LightboxItem[];
  readonly index: number;
  /** 被点的那一格此刻在屏幕上的位置，放大由它起步。量不到就直接落到终态。 */
  readonly origin?: MotionRect | undefined;
  readonly onIndex: (index: number) => void;
  readonly onClose: () => void;
  readonly onRetrieve?: ((id: string) => Promise<RetrievedPayload | undefined>) | undefined;
}

export function ImageLightbox(props: LightboxProps) {
  const item = props.items[props.index];
  const frame = useFlip(props.origin, props.index);
  const overlay = useRef<HTMLDivElement | null>(null);
  const payload = useOriginalImage(item ?? { id: '', name: '' }, props.onRetrieve);

  useEffect(() => {
    overlay.current?.focus();
  }, []);

  if (item === undefined) {
    return null;
  }
  const total = props.items.length;
  const step = (delta: number) => props.onIndex((props.index + delta + total) % total);
  const source = sourceOf(payload, item);

  return createPortal(
    <div
      ref={overlay}
      role="dialog"
      aria-modal="true"
      aria-label={`放大查看图片：${item.name}`}
      tabIndex={-1}
      className={styles.overlay ?? ''}
      data-image-lightbox={item.id}
      data-image-lightbox-index={String(props.index)}
      data-image-lightbox-total={String(total)}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          props.onClose();
        }
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          props.onClose();
          return;
        }
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault();
          step(event.key === 'ArrowLeft' ? -1 : 1);
        }
      }}
    >
      <div ref={frame} className={styles.viewer ?? ''} data-image-lightbox-frame="true">
        <Button
          type="text"
          size="small"
          className={styles.close ?? ''}
          data-image-lightbox-close="true"
          onClick={props.onClose}
        >
          关闭（Esc）
        </Button>
        {source === undefined ? null : (
          <img
            className={styles.viewerImage ?? ''}
            data-image-lightbox-source={payload === null ? 'thumbnail' : 'original'}
            src={source}
            alt={item.name}
          />
        )}
        <div className={styles.facts ?? ''} data-image-lightbox-facts="true">
          <span>{item.name}</span>
          <span>
            第 {props.index + 1} / {total} 张
          </span>
          {/*
           * **位置关系写成字**，不只交给动画：撤掉动效的那一档里，它是用户判断
           * "关掉之后回到哪儿"的唯一依据。
           */}
          <span data-image-lightbox-origin={String(props.index + 1)}>
            来自上方第 {props.index + 1} 格
          </span>
          {total <= 1 ? null : (
            <>
              <Button
                type="text"
                size="small"
                className={styles.step ?? ''}
                data-image-lightbox-step="previous"
                onClick={() => step(-1)}
              >
                上一张
              </Button>
              <Button
                type="text"
                size="small"
                className={styles.step ?? ''}
                data-image-lightbox-step="next"
                onClick={() => step(1)}
              >
                下一张
              </Button>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
