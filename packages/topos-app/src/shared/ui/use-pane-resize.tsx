import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
} from 'react';

/** 命中区宽度。算「另一侧还剩多少」时要把它扣掉。 */
export const PANE_RESIZE_HANDLE_WIDTH = 8;

/** 键盘一步走多远。够快到能拖开，又不至于一下越过想要的位置。 */
const KEY_STEP = 24;

export interface PaneResizeOptions {
  /** 宽度写进哪个 CSS 变量。调用方的样式表用 `var(...)` 读它。 */
  readonly variable: string;
  /** 分隔条的类名。两处的类都 `composes` 同一份（`pane-resize.module.css`）。 */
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
  /**
   * 挂在容纳这两列的那个容器上：量可用宽度、接收 CSS 变量。
   *
   * **是 callback ref，不是 `RefObject`。** 那个容器不一定常驻——对话区那一侧在起始页
   * 与对话页之间整个换掉，用 `RefObject` 时 effect 的依赖不变、观察器仍盯着一个已经脱离
   * 文档的旧节点，于是「窗口变窄就夹紧」这条在换过一次页之后永久失效，而屏幕上只表现为
   * 某次拖宽之后对话列再也回不来。
   */
  readonly contentRef: (node: HTMLDivElement | null) => void;
  /**
   * 挂在被调面板上。没给 `initial` 时，拖动起点与读屏的当前值都从它量。
   *
   * **也是 callback ref**：面板自己的宽度要被观察。只观察容器是不够的——打开预览时
   * 容器的尺寸一个像素都没变，观察器不响，于是"读屏当前值"永远停在下限上。
   */
  readonly paneRef: (node: HTMLDivElement | null) => void;
  readonly style: CSSProperties;
  readonly handle: ReactElement;
}

/**
 * 一根可拖的竖分隔条。**「我的文件」与对话区共用这一份**，样式也共用
 * （`pane-resize.module.css`，两处的类 `composes` 它）。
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
  const [content, setContent] = useState<HTMLDivElement | null>(null);
  /**
   * 面板此刻实际多宽。
   *
   * 没拖过时 `width` 是空的（缺省布局归样式表管），但读屏仍然需要一个当前值：
   * `separator` 只要可聚焦，`aria-valuenow` 就是必需的。这一格是那个值的来源。
   */
  const [measured, setMeasured] = useState<number | undefined>(undefined);
  /**
   * 容器此刻多宽。**存成状态而不是每次现读**：上限是从它算出来的，而读屏那几个属性
   * 在渲染期取值——只在别处变化时才重渲染的话，窗口变窄之后 `aria-valuemax` 会停在
   * 旧数上，用户照着那个量程拖，中途就撞墙了。
   */
  const [area, setArea] = useState<number | undefined>(undefined);
  const [pane, setPane] = useState<HTMLDivElement | null>(null);
  const startRef = useRef<{ pointerId: number; x: number; width: number } | null>(null);
  const contentRef = useCallback((node: HTMLDivElement | null) => setContent(node), []);
  const paneRef = useCallback((node: HTMLDivElement | null) => setPane(node), []);
  const boundedWidth = (available: number | undefined): number =>
    available === undefined || available === 0
      ? options.max
      : Math.max(
          options.min,
          Math.min(options.max, available - options.otherMin - PANE_RESIZE_HANDLE_WIDTH),
        );
  /**
   * 上限**现读**容器宽度，`area` 只负责"窗口变了得重渲染一次"。
   *
   * 反过来（拿状态当真相）会慢一拍：拖动那一刻容器早就量得到了，而状态要等观察器响过
   * 才更新——用例里表现为第一次拖动直接顶到常量上限。
   */
  const maximumWidth = (): number => boundedWidth(content?.clientWidth ?? area);
  /** 此刻多宽：拖过就是拖出来的那个数，没拖过就量面板自己。 */
  const currentWidth = (): number => width ?? pane?.clientWidth ?? options.min;
  const resizeTo = (next: number): void => {
    setWidth(Math.max(options.min, Math.min(maximumWidth(), next)));
  };
  useEffect(() => {
    if (content === null) {
      return;
    }
    const clampWidth = () => {
      setMeasured(pane?.clientWidth);
      setArea(content.clientWidth);
      if (content.clientWidth === 0) {
        return;
      }
      /*
       * 这里就地算，不复用外面那个 `boundedWidth`：把它列进依赖会让 effect 每次渲染都
       * 重建（它是渲染期新建的闭包），而这个 effect 干的事是"建一个观察器"。
       */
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
    // **面板自己也要观察**：打开预览时容器尺寸不变，只盯容器的话这一格永远量不到。
    if (pane !== null) {
      observer.observe(pane);
    }
    clampWidth();
    return () => observer.disconnect();
  }, [content, pane, options.min, options.max, options.otherMin]);
  const handle = (
    <div
      className={options.className}
      role="separator"
      aria-label={options.label}
      aria-orientation="vertical"
      aria-valuemin={options.min}
      /* 报此刻**真能拖到**的上限，不是那个常量——常量对读屏是一句假话。 */
      aria-valuemax={maximumWidth()}
      aria-valuenow={width ?? measured ?? pane?.clientWidth ?? options.min}
      data-pane-resize="true"
      {...(options.hook === undefined ? {} : { [options.hook]: 'true' })}
      tabIndex={0}
      onPointerDown={(event) => {
        // 不拦的话这一拖会把两列的文字一起选中（`touch-action` 只挡触摸手势）。
        event.preventDefault();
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
