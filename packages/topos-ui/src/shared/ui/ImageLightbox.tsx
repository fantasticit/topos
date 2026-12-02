/**
 * **放大查看一张图。全仓只有这一份。**
 *
 * 此前有两套：转录里那一套（自己写的浮层，事实与动作挤在贴着图片底边的一条黑带里）
 * 与资料库那一套（antd `Image` 自带的预览层）。两套的布局、配色、快捷键、工具条全不
 * 一样，而它们做的是同一件事——用户在两个地方看同一张图，得到两种交互。
 *
 * ## 为什么工具条是独立的两条，不贴着图片
 *
 * 贴着图片的那条带子有两个毛病，用户两条都指出来了：**布局不稳**（图片的宽高由内容
 * 决定，带子跟着它变宽变窄、变位置）与**颜色不稳**（半透明的带子压在图片上，深色图
 * 上读得出、浅色图上读不出）。现在标题栏与工具条都钉在**浮层**上而不是图片上：
 * 图片再怎么换，它们的位置与底色一个像素都不动。
 *
 * ## 放大的是它自己
 *
 * 由被点的那一格原位长到中心（FLIP，几何在 `image-motion.ts`），返回时沿同一条路径
 * 缩回原格——位置关系因此不必靠记忆。两条工具条是 `.viewer` 的**兄弟**而不是子节点，
 * 所以那段变换不会把它们一起拖着走。
 *
 * ## 先给看得见的东西
 *
 * 正文是一张 `img`，源先用手上那张缩略图、原件取回来之后就地换掉（`onResolve`）。
 * 不先转一圈骨架：缩略图此刻已经在内存里，白白空着那 200 毫秒买不到任何东西。
 *
 * ## 减少动态效果那一档
 *
 * 位移与补间由样式表撤掉（`transition: none`），**不在这里判 `matchMedia`**：判两遍
 * 就有两处判据，其中一处迟早漏档。
 */
import { Tooltip } from 'antd';
import { Button } from '../../illustrated/controls.js';
import {
  RotateCw as ArrowClockwise,
  RotateCcw as ArrowCounterClockwise,
  ChevronLeft as CaretLeft,
  ChevronRight as CaretRight,
  ZoomOut as MagnifyingGlassMinus,
  ZoomIn as MagnifyingGlassPlus,
  X,
} from '../../icons.js';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { flipTransformOf, type MotionRect } from '../lib/image-motion.js';

export type { MotionRect } from '../lib/image-motion.js';
import { useOverlayPresence } from './use-overlay-presence.js';
import styles from './image-lightbox.module.css';

export interface ImageLightboxItem {
  readonly id: string;
  readonly name: string;
  /** 此刻拿得出来的图源（多半是缩略图）。没有也成立，那时先空着。 */
  readonly src?: string | undefined;
}

export interface ImageLightboxProps {
  readonly open?: boolean;
  readonly items: readonly ImageLightboxItem[];
  readonly index: number;
  /** 被点的那一格此刻在屏幕上的位置，放大由它起步。量不到就直接落到终态。 */
  readonly origin?: MotionRect | undefined;
  readonly onIndex: (index: number) => void;
  readonly onClose: () => void;
  /**
   * 取原件。**回一个能直接进 `src` 的串**——这一层不认识 base64、媒体类型或产物记录，
   * 那些是调用方的事（`shared/` 不许反向依赖 `features/`，而这个契约本来也更干净）。
   */
  readonly onResolve?: ((id: string) => Promise<string | undefined>) | undefined;
}

const ZOOM_STEPS: readonly number[] = [0.5, 0.75, 1, 1.5, 2, 3, 4];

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

/** 原件取回来之前先顶着缩略图；取不到不算错，用户仍然看得见这张图。 */
function useOriginal(item: ImageLightboxItem, onResolve: ImageLightboxProps['onResolve']) {
  const [source, setSource] = useState<string>();
  useEffect(() => {
    setSource(undefined);
    if (onResolve === undefined) {
      return;
    }
    let live = true;
    onResolve(item.id).then(
      (resolved) => {
        if (live && resolved !== undefined) {
          setSource(resolved);
        }
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [item.id, onResolve]);
  return source;
}

/** 缩放与旋转。**换一张就归位**——上一张转过 90° 不该让下一张也躺着。 */
function useTransform(index: number) {
  const [zoom, setZoom] = useState(2);
  const [turns, setTurns] = useState(0);
  useEffect(() => {
    setZoom(2);
    setTurns(0);
  }, [index]);
  const scale = ZOOM_STEPS[zoom] ?? 1;
  return {
    scale,
    turns,
    atMin: zoom === 0,
    atMax: zoom === ZOOM_STEPS.length - 1,
    step: (delta: number) =>
      setZoom((current) => Math.min(ZOOM_STEPS.length - 1, Math.max(0, current + delta))),
    reset: () => {
      setZoom(2);
      setTurns(0);
    },
    turn: (delta: number) => setTurns((current) => current + delta),
  };
}

export function ImageLightbox(props: ImageLightboxProps) {
  const open = props.open ?? true;
  const presence = useOverlayPresence(open);
  const item = props.items[props.index];
  const frame = useFlip(props.origin, props.index);
  const overlay = useRef<HTMLDivElement | null>(null);
  const original = useOriginal(item ?? { id: '', name: '' }, props.onResolve);
  const view = useTransform(props.index);

  useEffect(() => {
    if (open) {
      overlay.current?.focus();
    }
  }, [open]);

  if (item === undefined || !presence.present) {
    return null;
  }
  const total = props.items.length;
  const step = (delta: number) => props.onIndex((props.index + delta + total) % total);
  const source = original ?? item.src;
  /*
   * **工具条上的提示条挂进浮层自己这棵树，不挂 `document.body`。**
   *
   * 挂在 body 上时它与浮层是**平级**的两层，谁在上面由 z-index 决定：提示条 1070、
   * 浮层 1200（`--z-image-viewer`），于是提示条整条画在这层 0.94 的黑底下面——
   * 实测就是用户报的那一幕，而不是"被工具条压住"。
   *
   * 不改成"把提示条的 z-index 抬到 1200 以上"：那要么把一个裸数字写进组件、要么让
   * 两处各存一份层级表；挂进这棵树之后，两者同在一个层叠上下文里，**画在后面的在上面**，
   * 不需要任何一个数。浮层是 `position: fixed`，够格当定位容器。
   */
  const popupContainer = () => overlay.current ?? document.body;

  return createPortal(
    <div
      ref={overlay}
      role="dialog"
      aria-modal="true"
      aria-label={`放大查看图片：${item.name}`}
      tabIndex={-1}
      className={styles.overlay ?? ''}
      data-image-lightbox={item.id}
      data-closing={String(!open)}
      aria-hidden={!open}
      inert={!open}
      onAnimationEnd={(event) => {
        if (
          event.target === event.currentTarget ||
          (event.target as Element).parentElement === event.currentTarget
        ) {
          presence.completeExit();
        }
      }}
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
      {/*
       * 标题栏钉在浮层上，**不是图片的一部分**：它说的是"这是哪一张、共几张、怎么出去"，
       * 三样都与图片的宽高无关，因此它们的位置也不该跟着图片变。
       */}
      <div className={styles.bar ?? ''} data-image-lightbox-facts="true">
        <span className={styles.name ?? ''} title={item.name}>
          {item.name}
        </span>
        {/*
         * **位置关系写成字**，不只交给动画：撤掉动效的那一档里，它是用户判断
         * "关掉之后回到哪儿"的唯一依据。序号只说一遍——此前这里还并排写着
         * 「来自上方第 N 格」，而那个 N 与「第 N / M 张」里的 N 逐字相同。
         */}
        <span className={styles.count ?? ''} data-image-lightbox-origin={String(props.index + 1)}>
          第 {props.index + 1} / {total} 张
        </span>
        <Button
          type="text"
          className={styles.chrome ?? ''}
          aria-label="关闭（Esc）"
          title="关闭（Esc）"
          data-image-lightbox-close="true"
          icon={<X size={16} />}
          onClick={props.onClose}
        />
      </div>
      <div ref={frame} className={styles.viewer ?? ''} data-image-lightbox-frame="true">
        {source === undefined ? null : (
          <img
            className={styles.viewerImage ?? ''}
            data-image-lightbox-source={original === undefined ? 'thumbnail' : 'original'}
            style={{
              transform: `scale(${String(view.scale)}) rotate(${String(view.turns * 90)}deg)`,
            }}
            src={source}
            alt={item.name}
          />
        )}
      </div>
      <div className={styles.toolbar ?? ''} data-image-lightbox-toolbar="true">
        {total <= 1 ? null : (
          <ToolButton
            label="上一张"
            hook="previous"
            kind="step"
            container={popupContainer}
            onClick={() => step(-1)}
          >
            <CaretLeft size={16} />
          </ToolButton>
        )}
        <ToolButton
          label="缩小"
          hook="zoom-out"
          disabled={view.atMin}
          container={popupContainer}
          onClick={() => view.step(-1)}
        >
          <MagnifyingGlassMinus size={16} />
        </ToolButton>
        <Button
          type="text"
          className={styles.chrome ?? ''}
          aria-label="恢复原始大小"
          title="恢复原始大小"
          data-image-lightbox-zoom={String(Math.round(view.scale * 100))}
          onClick={view.reset}
        >
          {Math.round(view.scale * 100)}%
        </Button>
        <ToolButton
          label="放大"
          hook="zoom-in"
          disabled={view.atMax}
          container={popupContainer}
          onClick={() => view.step(1)}
        >
          <MagnifyingGlassPlus size={16} />
        </ToolButton>
        <ToolButton
          label="向左旋转"
          hook="rotate-left"
          container={popupContainer}
          onClick={() => view.turn(-1)}
        >
          <ArrowCounterClockwise size={16} />
        </ToolButton>
        <ToolButton
          label="向右旋转"
          hook="rotate-right"
          container={popupContainer}
          onClick={() => view.turn(1)}
        >
          <ArrowClockwise size={16} />
        </ToolButton>
        {total <= 1 ? null : (
          <ToolButton
            label="下一张"
            hook="next"
            kind="step"
            container={popupContainer}
            onClick={() => step(1)}
          >
            <CaretRight size={16} />
          </ToolButton>
        )}
      </div>
    </div>,
    document.body,
  );
}

/**
 * 工具条上的一颗。图标没有字，所以名字走 `aria-label` 与浮出的 `Tooltip` 两处。
 *
 * **翻页与变形挂两个不同的属性**（`-step` / `-action`）：前者换的是"看哪一张"，
 * 后者换的是"这一张怎么摆"，用例按前者钉着翻页行为，不该被一颗放大钮混进来。
 */
function ToolButton(props: {
  label: string;
  hook: string;
  kind?: 'step' | 'action';
  disabled?: boolean | undefined;
  /** 提示条挂到哪棵树上。理由见调用处 `popupContainer` 那一段。 */
  container: () => HTMLElement;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <Tooltip title={props.label} getPopupContainer={props.container}>
      <Button
        type="text"
        className={styles.chrome ?? ''}
        aria-label={props.label}
        {...{ [`data-image-lightbox-${props.kind ?? 'action'}`]: props.hook }}
        disabled={props.disabled ?? false}
        icon={props.children}
        onClick={props.onClick}
      />
    </Tooltip>
  );
}
