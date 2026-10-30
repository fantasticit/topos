/**
 * **对话区与预览区之间那根分隔条，接上了没有。**
 *
 * 打开预览之后两列的宽度原本是写死的一半对一半，而可读的那一半由内容决定：看一份
 * 14 页的演示稿时预览恨不得占三分之二，回头改 prompt 时又希望它让开。
 *
 * 这一份守两条，缺一条都会绿着放过一个坏形态：
 *
 *  1. **接上了没有**：右侧区域开着时它在、≤760px 时它不在、换过一次页之后夹紧
 *     仍然管用。
 *  2. **拖与按键真的改那个变量，两端夹得住**。少了它，一根拖不动的分隔条也绿。
 *
 * 「没拖过不下发宽度」那一条**这里守不住**（jsdom 没有布局，`clampWidth` 在
 * `clientWidth === 0` 就提前返回了，把实现改坏也不红）——它由
 * `test/shared/ui/pane-resize.test.tsx` 里那条量过尺寸的用例守着。手势与夹紧的边角同理。
 */
import { act, cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { Button } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  ConversationWorkspace,
  type ConversationWorkspaceProps,
} from '@/app/composition/ConversationWorkspace.js';

const REAL_RESIZE_OBSERVER = globalThis.ResizeObserver;

/**
 * **每个观察器各记各的**：这一份要问的正是「换过一次容器之后，新那个有没有被观察」，
 * 所以不能只留最后一次注册的回调——那样旧观察器还活着也看不出来。
 */
let observers: { readonly notify: () => void; readonly targets: Element[] }[] = [];

/**
 * 通知**观察了这个目标**的那些观察器。
 *
 * 不按目标分发是不行的：那样"有没有观察面板自己"就测不出来——去掉 `observe(pane)` 之后
 * 用例照样绿（第二轮 review 的变异实测）。真实浏览器里只有被观察的那个节点尺寸变了才会回调。
 */
function notifyResize(target: Element): void {
  for (const observer of observers) {
    if (observer.targets.includes(target) && target.isConnected) {
      observer.notify();
    }
  }
}

beforeEach(() => {
  observers = [];
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1200 });
  class Observer {
    private readonly entry: { readonly notify: () => void; readonly targets: Element[] };
    constructor(callback: ResizeObserverCallback) {
      this.entry = { notify: () => callback([], this as unknown as ResizeObserver), targets: [] };
      observers.push(this.entry);
    }
    observe(target: Element): void {
      this.entry.targets.push(target);
    }
    disconnect(): void {
      this.entry.targets.length = 0;
    }
  }
  globalThis.ResizeObserver = Observer as unknown as typeof ResizeObserver;
});

afterEach(() => {
  cleanup();
  globalThis.ResizeObserver = REAL_RESIZE_OBSERVER;
});

/** 预览那一格只要"在"就够——这一份不看它画了什么。 */
const PREVIEW_ITEM = {
  id: 'a1',
  name: 'notes.md',
  mediaType: 'text/markdown',
  bytes: 'aGVsbG8=',
} as unknown as NonNullable<ConversationWorkspaceProps['view']['visiblePreview']>;

function workspaceProps(previewOpen: boolean): ConversationWorkspaceProps {
  return {
    composerPlacement: 'transcript',
    userName: '我',
    current: undefined,
    transcript: { rows: [], lastSeq: 0, seen: new Set<string>() },
    files: [],
    filesOmitted: 0,
    fileActions: {
      canReveal: () => false,
      reveal: async () => undefined,
      readOriginal: async () => undefined,
      canDownloadOriginal: () => false,
    },
    board: { topics: [], entries: [], cursor: {} },
    route: 'transcript',
    sessionId: 's1',
    management: null,
    header: ({
      inspectorOpen,
      onToggleInspector,
    }: {
      inspectorOpen: boolean;
      onToggleInspector: () => void;
    }) => (
      <header data-chat-heading="true">
        <Button
          data-test-inspector-toggle="true"
          aria-pressed={inspectorOpen}
          onClick={onToggleInspector}
        />
      </header>
    ),
    composer: null,
    error: null,
    onOpenLibrary: () => undefined,
    onOpenWorkspaceFiles: () => undefined,
    view: {
      visiblePreview: previewOpen ? PREVIEW_ITEM : null,
      visiblePending: null,
      visiblePage: null,
      dismissPagePreview: () => undefined,
      pane: null,
      setPane: () => undefined,
      openTranscriptArtifact: () => undefined,
      setTranscriptPreview: () => undefined,
    },
  } as unknown as ConversationWorkspaceProps;
}

const handle = (): HTMLElement | null =>
  document.querySelector<HTMLElement>('[data-transcript-preview-resize]');

const workArea = (): HTMLElement =>
  document.querySelector<HTMLElement>('[data-work-area="true"]') as HTMLElement;

const previewColumn = (): HTMLElement =>
  document.querySelector<HTMLElement>('[data-preview-column="true"]') as HTMLElement;

const widthVariable = (): string => workArea().style.getPropertyValue('--transcript-preview-width');

const openInspector = (): void => {
  fireEvent.click(document.querySelector('[data-test-inspector-toggle]') as HTMLElement);
};

/**
 * 造一次指针事件。
 *
 * **不用 `fireEvent.pointerDown`**：jsdom 没有 `PointerEvent`，那条路构造出来的事件
 * 不带 `clientX`，拖动距离全成了 `NaN`——用例会以一个看不懂的值红，而实现是好的。
 */
function pointer(type: 'pointerDown' | 'pointerMove', x: number): void {
  const bar = handle() as HTMLElement;
  const event = createEvent[type](bar);
  Object.defineProperty(event, 'clientX', { value: x });
  Object.defineProperty(event, 'pointerId', { value: 1 });
  fireEvent(bar, event);
}

function drag(from: number, to: number): void {
  pointer('pointerDown', from);
  pointer('pointerMove', to);
}

/** jsdom 没有布局：可用宽度与预览列此刻多宽都得自己给。 */
function layout(options: { readonly area: number; readonly preview: number }): void {
  Object.defineProperty(workArea(), 'clientWidth', { configurable: true, value: options.area });
  const column = document.querySelector('[data-preview-column="true"]');
  Object.defineProperty(column, 'clientWidth', { configurable: true, value: options.preview });
}

/** jsdom 的 `window.innerWidth` 是可写的，改完派一次 resize 让 `useCompactViewport` 收到。 */
function resizeWindow(width: number): void {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  act(() => {
    window.dispatchEvent(new Event('resize'));
  });
}

describe('对话区与预览区的分隔条', () => {
  it('对话标题与右侧标题分别归属各自的列', () => {
    render(<ConversationWorkspace {...workspaceProps(false)} />);
    openInspector();
    expect(document.querySelector('[data-conversation-column] [data-chat-heading]')).not.toBeNull();
    expect(document.querySelector('[data-preview-column] [data-inspector-header]')).not.toBeNull();
    expect(document.querySelector('[data-preview-column] [data-chat-heading]')).toBeNull();
  });

  it('工作区文件标签直接请求打开工作区文件', () => {
    const onOpenWorkspaceFiles = vi.fn();
    render(
      <ConversationWorkspace
        {...workspaceProps(false)}
        onOpenWorkspaceFiles={onOpenWorkspaceFiles}
      />,
    );
    openInspector();
    fireEvent.click(document.querySelector('[data-inspector-tab="files"]') as HTMLElement);
    expect(onOpenWorkspaceFiles).toHaveBeenCalledOnce();
  });

  it('浏览器标签固定存在，宿主地址消失后仍保留当前网页', () => {
    const initial = workspaceProps(false);
    const visiblePage = { sessionId: 's1', url: 'http://127.0.0.1:4173', opened: 1 };
    const { rerender } = render(
      <ConversationWorkspace {...initial} view={{ ...initial.view, visiblePage }} />,
    );

    expect(document.querySelector('[role="tablist"]')).not.toBeNull();
    expect(screen.getByRole('tab', { name: '任务监控' })).not.toBeNull();
    expect(screen.getByRole('tab', { name: '工作区文件' })).not.toBeNull();
    const browserTab = screen.getByRole('tab', { name: '浏览器' });
    expect(browserTab.getAttribute('aria-selected')).toBe('true');
    expect(document.querySelector('[data-page-preview] iframe')?.getAttribute('src')).toBe(
      visiblePage.url,
    );

    rerender(<ConversationWorkspace {...initial} />);

    expect(screen.getByRole('tab', { name: '浏览器' }).getAttribute('aria-selected')).toBe('true');
    expect(document.querySelector('[data-page-preview] iframe')?.getAttribute('src')).toBe(
      visiblePage.url,
    );
  });

  it('没有网页时打开侧边栏也能进入固定浏览器', () => {
    render(<ConversationWorkspace {...workspaceProps(false)} />);
    openInspector();

    const browserTab = screen.getByRole('tab', { name: '浏览器' });
    fireEvent.click(browserTab);

    expect(browserTab.getAttribute('aria-selected')).toBe('true');
    expect(document.querySelector('[data-browser-empty]')).not.toBeNull();
  });

  it('固定浏览器地址栏能直接打开本机网页', () => {
    render(<ConversationWorkspace {...workspaceProps(false)} />);
    openInspector();
    fireEvent.click(screen.getByRole('tab', { name: '浏览器' }));

    const address = screen.getByLabelText('网页地址');
    fireEvent.change(address, { target: { value: 'localhost:4173/demo' } });
    fireEvent.submit(address.closest('form') as HTMLFormElement);

    expect(document.querySelector('[data-page-preview] iframe')?.getAttribute('src')).toBe(
      'http://localhost:4173/demo',
    );
  });

  it('同址的新宿主事件会再次切到浏览器，旧事件重现不会抢标签', () => {
    const initial = workspaceProps(false);
    const page = { sessionId: 's1', url: 'http://127.0.0.1:4173', opened: 1 };
    const view = render(
      <ConversationWorkspace {...initial} view={{ ...initial.view, visiblePage: page }} />,
    );
    fireEvent.click(screen.getByRole('tab', { name: '任务监控' }));

    view.rerender(<ConversationWorkspace {...initial} />);
    view.rerender(
      <ConversationWorkspace {...initial} view={{ ...initial.view, visiblePage: page }} />,
    );
    expect(screen.getByRole('tab', { name: '任务监控' }).getAttribute('aria-selected')).toBe(
      'true',
    );

    view.rerender(
      <ConversationWorkspace
        {...initial}
        view={{ ...initial.view, visiblePage: { ...page, opened: 2 } }}
      />,
    );
    expect(screen.getByRole('tab', { name: '浏览器' }).getAttribute('aria-selected')).toBe('true');
  });

  it('文件预览选中后浏览器标签和当前地址仍可切回', () => {
    const initial = workspaceProps(false);
    const page = { sessionId: 's1', url: 'http://127.0.0.1:4173', opened: 1 };
    const view = render(
      <ConversationWorkspace {...initial} view={{ ...initial.view, visiblePage: page }} />,
    );

    view.rerender(
      <ConversationWorkspace
        {...initial}
        view={{ ...initial.view, visiblePage: page, visiblePreview: PREVIEW_ITEM }}
      />,
    );

    expect(screen.getByRole('tab', { name: '文件预览' }).getAttribute('aria-selected')).toBe(
      'true',
    );
    const browserTab = screen.getByRole('tab', { name: '浏览器' });
    fireEvent.click(browserTab);
    expect(document.querySelector('[data-page-preview] iframe')?.getAttribute('src')).toBe(
      page.url,
    );
  });

  it('检视列不再有「Agent 活动」页签：运行记录是「任务监控」里插件贡献的分区', () => {
    render(<ConversationWorkspace {...workspaceProps(false)} />);
    openInspector();
    expect(screen.queryByRole('tab', { name: 'Agent 活动' })).toBeNull();
    expect(screen.getByRole('tab', { name: '任务监控' }).getAttribute('aria-selected')).toBe(
      'true',
    );
  });

  it('窄窗口从标题打开侧栏并用侧栏标题的关闭按钮返回对话', () => {
    resizeWindow(700);
    render(<ConversationWorkspace {...workspaceProps(false)} />);
    expect(visibleColumn()).toBeNull();
    openInspector();
    expect(document.querySelector('[data-preview-column]')).not.toBeNull();
    fireEvent.click(document.querySelector('[data-inspector-close]') as HTMLElement);
    expect(visibleColumn()).toBeNull();
  });

  it('标题入口打开监控列后可以调宽', () => {
    render(<ConversationWorkspace {...workspaceProps(false)} />);
    expect(handle()).toBeNull();
    openInspector();

    expect(handle()).not.toBeNull();
  });

  it('预览打开时它在，且此刻不下发宽度——缺省布局仍归样式表管', () => {
    render(<ConversationWorkspace {...workspaceProps(true)} />);

    expect(handle()).not.toBeNull();
    expect(widthVariable()).toBe('');
  });

  it('往左拖：预览变宽', () => {
    render(<ConversationWorkspace {...workspaceProps(true)} />);
    layout({ area: 1400, preview: 500 });

    drag(900, 800);

    // 起点是预览列此刻的宽度 500，往左 100 即 600。
    expect(widthVariable()).toBe('600px');
  });

  it('往右拖：预览变窄，到下限就停', () => {
    render(<ConversationWorkspace {...workspaceProps(true)} />);
    layout({ area: 1400, preview: 500 });

    drag(900, 800);
    pointer('pointerMove', 1200);

    expect(widthVariable()).toBe('360px');
  });

  it('键盘也能调：← 一步 24px', () => {
    render(<ConversationWorkspace {...workspaceProps(true)} />);
    layout({ area: 1400, preview: 500 });

    fireEvent.keyDown(handle() as HTMLElement, { key: 'ArrowLeft' });

    expect(widthVariable()).toBe('524px');
  });

  /** 对话列再窄，气泡会被挤成一列竖字，输入框那条工具栏也开始换行。 */
  it('往左拖到头：给对话列留够 420px 就不再让了', () => {
    render(<ConversationWorkspace {...workspaceProps(true)} />);
    layout({ area: 1400, preview: 500 });

    drag(900, -2000);

    // 1400 −（对话列下限 420）−（命中区 8）
    expect(widthVariable()).toBe('972px');
  });

  /**
   * **窄窗口那一档没有两列可分。** 预览在 ≤760px 时是盖住整屏的浮层（既有行为），
   * 这根条要整个不存在，而不是渲染出来再用 CSS 藏起来——藏起来的话，「不渲染」就成了
   * 一句代码不兑现的话。
   */
  it('窗口 ≤760px 时这根条整个不渲染', () => {
    resizeWindow(700);
    render(<ConversationWorkspace {...workspaceProps(true)} />);

    expect(handle()).toBeNull();

    resizeWindow(1200);
    expect(handle()).not.toBeNull();
  });

  /**
   * **容器换掉一次之后，「窗口变窄就夹紧」还得管用。**
   *
   * 观察器若只在首次挂载时建一次，换过之后它仍盯着一个已经脱离文档的旧节点，于是某次
   * 拖宽之后对话列再也回不来——屏幕上只表现为"气泡被挤成一列竖字"，没有任何一处报错。
   *
   * **换会话**是真会重建那棵子树的路径（`key={sessionId}`）。此前这条用例走的是
   * 起始页 ↔ 对话页，而那两个分支在同一位置、同为 `div`，React 复用同一个 DOM 节点，
   * 缺陷根本不发生——用例于是绿得毫无道理（第二轮 review 用变异实测出来的）。
   */
  it('换一个会话之后，窗口变窄仍会把宽度夹回来', () => {
    const view = render(<ConversationWorkspace {...workspaceProps(true)} />);
    const first = workArea();
    layout({ area: 1400, preview: 500 });
    drag(900, 300);
    expect(widthVariable()).toBe('972px');

    // 换会话不再重建这一列（检视列不在会话键之下）；经起始页再回来才真的换一棵树。
    view.rerender(
      <ConversationWorkspace
        {...workspaceProps(true)}
        sessionId="s2"
        composerPlacement="launchpad"
      />,
    );
    view.rerender(<ConversationWorkspace {...workspaceProps(true)} sessionId="s2" />);
    // 先把「真的换了一棵树」钉死，否则下面那条夹紧断言测的是另一回事。
    expect(workArea()).not.toBe(first);

    Object.defineProperty(workArea(), 'clientWidth', { configurable: true, value: 900 });
    act(() => notifyResize(workArea()));

    expect(widthVariable()).toBe('472px');
  });

  /**
   * **排几轨与摆不摆这根条，读的必须是同一个值。**
   *
   * 各判一次的下场在断点那一像素上：媒体查询读小数视口宽、`innerWidth` 取整，
   * 760.5px 时 CSS 仍排三轨而 React 已经不摆条了——预览列会被自动放进那条 8px 轨，
   * 整块预览压成八个像素宽。所以这里钉的是"属性与那根条同进同退"。
   */
  it('可调那一格与这根条同进同退', () => {
    const view = render(<ConversationWorkspace {...workspaceProps(false)} />);
    expect(workArea().getAttribute('data-transcript-preview-resizable')).toBe('false');
    openInspector();
    expect(workArea().getAttribute('data-transcript-preview-resizable')).toBe('true');
    expect(handle()).not.toBeNull();

    resizeWindow(700);
    expect(workArea().getAttribute('data-transcript-preview-resizable')).toBe('false');
    expect(handle()).toBeNull();

    resizeWindow(1200);
    view.rerender(<ConversationWorkspace {...workspaceProps(false)} />);
    expect(workArea().getAttribute('data-transcript-preview-resizable')).toBe('false');
    expect(handle()).toBeNull();
    openInspector();
    expect(workArea().getAttribute('data-transcript-preview-resizable')).toBe('true');
    expect(handle()).not.toBeNull();
  });

  /**
   * **读屏的当前值要是面板此刻的实际宽度。**
   *
   * 打开预览时容器自己的尺寸一个像素都没变——只观察容器的话，观察器不响，这一格永远
   * 停在下限上：屏幕上预览 690px 宽，读屏用户听到的是 360。
   */
  it('没拖过时，读屏当前值取预览列的实际宽度', () => {
    render(<ConversationWorkspace {...workspaceProps(true)} />);
    layout({ area: 1400, preview: 690 });
    // 只有预览列自己的尺寸变了——容器一个像素都没动，这正是打开预览那一刻的实情。
    act(() => notifyResize(previewColumn()));

    expect(handle()?.getAttribute('aria-valuenow')).toBe('690');
  });
});

/** 检视列关上后隐藏而不卸载（插件分区保留）：只算此刻看得见的那一列。 */
function visibleColumn(): Element | null {
  const column = document.querySelector('[data-preview-column]');
  return column !== null && column.closest('[hidden]') === null ? column : null;
}
