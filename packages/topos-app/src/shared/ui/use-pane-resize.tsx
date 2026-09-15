import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
  type RefObject,
} from 'react';

/** 命中区宽度。算「另一侧还剩多少」时要把它扣掉。 */
export const PANE_RESIZE_HANDLE_WIDTH = 8;

/** 键盘一步走多远。够快到能拖开，又不至于一下越过想要的位置。 */
const KEY_STEP = 24;

export interface PaneResizeOptions {
  /** 宽度写进哪个 CSS 变量。调用方的样式表用 `var(...)` 读它。 */
  readonly variable: string;
  /** 分隔条的类名，由调用方自己的样式表给——两处的排版上下文不同。 */
  readonly className: string;
  /** 读屏听到的那句话。 */
  readonly label: string;
  /** 被调面板的下限。 */
  readonly min: number;
  /** 被调面板的上限。 */
  readonly max: number;
  /** **另一侧**的下限：算上限时从可用宽度里扣掉它，面板就挤不死邻居。 */
  readonly otherMin: number;
  /** 测试与调试抓它用的属性名（例如 `data-transcript-preview-resize`）。 */
  readonly hook?: string | undefined;
  /**
   * 缺省宽度。**不给就不下发变量**——那表示"缺省布局由样式表说了算"（对话区那一侧
   * 缺省是 `1fr`，一半对一半），第一次拖动时以面板此刻的实际宽度为起点。
   */
  readonly initial?: number | undefined;
}

export interface PaneResize {
  /** 挂在容纳这两列的那个容器上：量可用宽度、接收 CSS 变量。 */
  readonly contentRef: RefObject<HTMLDivElement | null>;
  /** 挂在被调面板上。只在没有 `initial` 时用得着——拖动起点从它量。 */
  readonly paneRef: RefObject<HTMLDivElement | null>;
  readonly style: CSSProperties;
  readonly handle: ReactElement;
}

/**
 * 一根可拖的竖分隔条。**「我的文件」与对话区共用这一份。**
 *
 * 各写一份是更小的改动，但那正是本仓反复出问题的形态：下一次只会改到其中一份，
 * 两处的拖法与键盘步进慢慢分叉，而屏幕上看不出它们本该是同一个手势。
 *
 * ## 上限是算出来的，不是定死的
 *
 * 面板最宽能到多少，取决于此刻容器有多宽——把邻居挤到读不了的程度不是"可调"，是坏掉。
 * 所以上限 = 可用宽度 − 另一侧下限 − 命中区宽度，并且窗口一变就重算（`ResizeObserver`），
 * 当前宽度超了就跟着夹紧。
 */
export function usePaneResize(options: PaneResizeOptions): PaneResize {
  const [width, setWidth] = useState<number | undefined>(options.initial);
  const contentRef = useRef<HTMLDivElement>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  const startRef = useRef<{ pointerId: number; x: number; width: number } | null>(null);
  const maximumWidth = (): number => {
    const available = contentRef.current?.clientWidth;
    return available === undefined || available === 0
      ? options.max
      : Math.max(
          options.min,
          Math.min(options.max, available - options.otherMin - PANE_RESIZE_HANDLE_WIDTH),
        );
  };
  /** 此刻多宽：拖过就是拖出来的那个数，没拖过就量面板自己。 */
  const currentWidth = (): number => width ?? paneRef.current?.clientWidth ?? options.min;
  const resizeTo = (next: number): void => {
    setWidth(Math.max(options.min, Math.min(maximumWidth(), next)));
  };
  useEffect(() => {
    const content = contentRef.current;
    if (content === null) {
      return;
    }
    const clampWidth = () => {
      if (content.clientWidth === 0) {
        return;
      }
      const maximum = Math.max(
        options.min,
        Math.min(options.max, content.clientWidth - options.otherMin - PANE_RESIZE_HANDLE_WIDTH),
      );
      /*
       * **没拖过就不插手。** 这一档的缺省布局归样式表管（例如一半对一半），
       * 在这里塞一个像素数等于把缺省宽度悄悄换掉。
       */
      setWidth((current) =>
        current === undefined ? undefined : Math.max(options.min, Math.min(maximum, current)),
      );
    };
    const observer = new ResizeObserver(clampWidth);
    observer.observe(content);
    clampWidth();
    return () => observer.disconnect();
  }, [options.min, options.max, options.otherMin]);
  const handle = (
    <div
      className={options.className}
      role="separator"
      aria-label={options.label}
      aria-orientation="vertical"
      aria-valuemin={options.min}
      aria-valuemax={options.max}
      {...(width === undefined ? {} : { 'aria-valuenow': width })}
      data-pane-resize="true"
      {...(options.hook === undefined ? {} : { [options.hook]: 'true' })}
      tabIndex={0}
      onPointerDown={(event) => {
        startRef.current = { pointerId: event.pointerId, x: event.clientX, width: currentWidth() };
        event.currentTarget.setPointerCapture?.(event.pointerId);
      }}
      onPointerMove={(event) => {
        const start = startRef.current;
        if (start !== null && start.pointerId === event.pointerId) {
          // 面板在右侧：指针往左走（clientX 变小）就是变宽。
          resizeTo(start.width + start.x - event.clientX);
        }
      }}
      onPointerUp={(event) => {
        if (startRef.current?.pointerId === event.pointerId) {
          startRef.current = null;
          event.currentTarget.releasePointerCapture?.(event.pointerId);
        }
      }}
      onPointerCancel={() => {
        startRef.current = null;
      }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft') {
          event.preventDefault();
          resizeTo(currentWidth() + KEY_STEP);
        } else if (event.key === 'ArrowRight') {
          event.preventDefault();
          resizeTo(currentWidth() - KEY_STEP);
        } else if (event.key === 'Home') {
          event.preventDefault();
          resizeTo(options.min);
        } else if (event.key === 'End') {
          event.preventDefault();
          resizeTo(maximumWidth());
        }
      }}
    />
  );
  return {
    contentRef,
    paneRef,
    style:
      width === undefined ? {} : ({ [options.variable]: `${String(width)}px` } as CSSProperties),
    handle,
  };
}
