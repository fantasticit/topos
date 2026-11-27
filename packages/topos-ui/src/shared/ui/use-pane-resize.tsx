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

/**
 * 键盘一步走多远。够快到能拖开，又不至于一下越过想要的位置。
 *
 * **导出是为了让文件页的列宽拖条读同一个数**（`library-column-resize.tsx`）。
 * 同一个产品里两根拖条一步走得不一样远，是最容易发生、也最难被发现的不一致。
 */
export const PANE_RESIZE_KEY_STEP = 24;

export interface PaneResizeOptions {
  /** 布局重置时恢复缺省宽度，不卸载面板与其编辑内容。 */
  readonly resetRevision?: number;
  /** 指针放开或键盘调节结束时保存实际比例，拖动中不写存储。 */
  readonly onCommit?: ((width: number, available: number) => void) | undefined;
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
   * **是 callback ref，不是 `RefObject`**：容器换掉时 effect 要跟着重跑，观察器才会盯上
   * 新节点（换会话就会换——`key={sessionId}`）。
   *
   * **如实说：只改这一处是杀不死的。** 面板是容器的后代，容器重挂必然带着面板重挂，
   * 而下面那条 effect 也依赖面板节点——所以把这里退回 `RefObject` 行为不变（实测过）。
   * 写成 callback ref 是为了让"容器换了要重新观察"这件事**写在依赖里**，不是因为另一种
   * 写法会坏。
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
 * 一根可拖的竖分隔条。**文件页与对话区共用这一份**，样式也共用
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
  useEffect(() => {
    setWidth(options.initial);
  }, [options.resetRevision, options.initial]);
  const [content, setContent] = useState<HTMLDivElement | null>(null);
  /**
   * 面板此刻实际多宽。
   *
   * 没拖过时 `width` 是空的（缺省布局归样式表管），但读屏仍然需要一个当前值：
   * `separator` 只要可聚焦，`aria-valuenow` 就是必需的。这一格是那个值的来源。
   */
  const [measured, setMeasured] = useState<number | undefined>(undefined);
  /**
   * 容器此刻多宽，由观察器写入。**读屏报的上限取这一格**；拖动那一刻的上限仍然现读
   * `content.clientWidth`（见 `maximumWidth`）。
   *
   * 不在渲染里现读：对话区那一份挂在每帧都重渲的树上，渲染里读布局属性，只要上一帧
   * 的提交改过 DOM，就会逼浏览器当场同步排版整条转录。少了这一格，窗口变窄而当前
   * 宽度又没超新上限时没有任何状态变化，`aria-valuemax` 就会停在旧数上。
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
   * 上限**现读**容器宽度。拿状态当真相会慢一拍：拖动那一刻容器早就量得到了，
   * 而状态要等观察器响过才更新——用例里表现为第一次拖动直接顶到常量上限。
   */
  const maximumWidth = (): number => boundedWidth(content?.clientWidth);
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
      /*
       * 报此刻**真能拖到**的上限，不是那个常量——常量对读屏是一句假话。两个数都取
       * 观察器量好的那一份，理由在 `area` 上。
       */
      aria-valuemax={boundedWidth(area)}
      aria-valuenow={width ?? measured ?? options.min}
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
          options.onCommit?.(currentWidth(), content?.clientWidth ?? 0);
        }
      }}
      onPointerCancel={() => {
        startRef.current = null;
      }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft') {
          event.preventDefault();
          resizeTo(currentWidth() + PANE_RESIZE_KEY_STEP);
        } else if (event.key === 'ArrowRight') {
          event.preventDefault();
          resizeTo(currentWidth() - PANE_RESIZE_KEY_STEP);
        } else if (event.key === 'Home') {
          event.preventDefault();
          resizeTo(options.min);
        } else if (event.key === 'End') {
          event.preventDefault();
          resizeTo(maximumWidth());
        }
      }}
      onKeyUp={(event) => {
        if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
          options.onCommit?.(currentWidth(), content?.clientWidth ?? 0);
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
