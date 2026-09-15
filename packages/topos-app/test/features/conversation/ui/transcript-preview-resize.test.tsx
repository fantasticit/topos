/**
 * **对话区与预览区之间那根分隔条，接上了没有。**
 *
 * 打开预览之后两列的宽度原本是写死的一半对一半，而可读的那一半由内容决定：看一份
 * 14 页的演示稿时预览恨不得占三分之二，回头改 prompt 时又希望它让开。
 *
 * 这一份守两条，缺一条都会绿着放过一个坏形态：
 *
 *  1. **没拖过时不下发宽度**——缺省列宽仍归样式表管。少了它，"加了个能拖的东西顺手
 *     把缺省布局也改了"照样绿。
 *  2. **拖与按键真的改那个变量，两端夹得住**。少了它，一根拖不动的分隔条也绿。
 *
 * 手势与夹紧的边角在 `test/shared/ui/pane-resize.test.tsx`（纯 hook，那里逐条量）。
 */
import { cleanup, createEvent, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  ConversationWorkspace,
  type ConversationWorkspaceProps,
} from '@/app/composition/ConversationWorkspace.js';

const REAL_RESIZE_OBSERVER = globalThis.ResizeObserver;

beforeEach(() => {
  class Observer {
    observe(): void {}
    disconnect(): void {}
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
    library: [],
    libraryOmitted: 0,
    board: { topics: [], entries: [], cursor: {} },
    route: 'transcript',
    sessionId: 's1',
    management: null,
    header: null,
    composer: null,
    error: null,
    onOpenLibrary: () => undefined,
    view: {
      visiblePreview: previewOpen ? PREVIEW_ITEM : null,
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

const widthVariable = (): string => workArea().style.getPropertyValue('--transcript-preview-width');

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

describe('对话区与预览区的分隔条', () => {
  it('预览关着时没有这根条', () => {
    render(<ConversationWorkspace {...workspaceProps(false)} />);

    expect(handle()).toBeNull();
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
});
