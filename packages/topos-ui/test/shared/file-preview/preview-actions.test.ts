// @vitest-environment jsdom
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { FilePreviewPane } from '@/shared/file-preview/ui/FilePreviewPane.js';
import {
  DefaultAppOpenerProvider,
  type DefaultAppOpener,
} from '@/shared/ui/DefaultAppOpenerProvider.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let host: HTMLElement | undefined;

afterEach(() => {
  vi.unstubAllGlobals();
  act(() => root?.unmount());
  host?.remove();
  root = undefined;
});

// 正文落在降级档：这里只关心标题栏的动作，不拉起任何渲染器。
const TEXT = {
  id: 'a',
  name: 'notes/周报.zip',
  mediaType: 'application/zip',
  bytes: btoa('hello'),
};

function mount(element: ReactNode) {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root?.render(element));
}

function rerender(element: ReactNode) {
  act(() => root?.render(element));
}

function pane(
  open: DefaultAppOpener | undefined,
  overrides: Partial<Parameters<typeof FilePreviewPane>[0]> = {},
) {
  return createElement(DefaultAppOpenerProvider, {
    open,
    children: createElement(FilePreviewPane, {
      item: TEXT,
      onClose: () => undefined,
      ...overrides,
    }),
  });
}

function wideAction(key: string): HTMLElement | null | undefined {
  return host?.querySelector<HTMLElement>(
    `[data-preview-actions="wide"] [data-preview-action="${key}"]`,
  );
}

async function settle(): Promise<void> {
  for (let tick = 0; tick < 5; tick += 1) {
    await act(() => Promise.resolve());
  }
}

describe('用默认应用打开', () => {
  it('宿主不提供时不摆这枚按钮', () => {
    mount(pane(undefined));
    expect(wideAction('open-default')).toBeNull();
    expect(wideAction('download')).not.toBeNull();
  });

  it('交出的是文件名最后一段与原件字节', async () => {
    const open = vi.fn<DefaultAppOpener>(() => Promise.resolve());
    mount(pane(open));
    act(() => wideAction('open-default')?.click());
    await settle();
    expect(open).toHaveBeenCalledTimes(1);
    const file = open.mock.calls[0]?.[0];
    expect(file?.name).toBe('周报.zip');
    expect(new TextDecoder().decode(file?.bytes)).toBe('hello');
    expect(host?.querySelector('[data-preview-open-failed]')).toBeNull();
  });

  it('打开失败时在预览栏里说明，换一份文件即清除', async () => {
    const open = vi.fn<DefaultAppOpener>(() => Promise.reject(new Error('no app')));
    mount(pane(open));
    act(() => wideAction('open-default')?.click());
    await settle();
    expect(host?.querySelector('[data-preview-open-failed]')?.getAttribute('role')).toBe('alert');
    rerender(pane(open, { item: { ...TEXT, id: 'b', name: '另一份.zip' } }));
    expect(host?.querySelector('[data-preview-open-failed]')).toBeNull();
  });

  it('手上是派生预览时先取原件再打开', async () => {
    const open = vi.fn<DefaultAppOpener>(() => Promise.resolve());
    const original = vi.fn(() =>
      Promise.resolve({ mediaType: 'application/octet-stream', bytes: btoa('original') }),
    );
    mount(
      pane(open, {
        item: { ...TEXT, name: '提案.docx', mediaType: 'application/pdf' },
        metadata: { bytes: 8, updatedAt: 0, mediaType: 'application/octet-stream' },
        onDownloadOriginal: original,
      }),
    );
    expect(wideAction('download')).toBeNull();
    expect(wideAction('download-original')).not.toBeNull();
    act(() => wideAction('open-default')?.click());
    await settle();
    expect(original).toHaveBeenCalledTimes(1);
    expect(new TextDecoder().decode(open.mock.calls[0]?.[0].bytes)).toBe('original');
  });

  it('窄栏的「更多」菜单收着同样的动作，点菜单项走同一条路', async () => {
    const open = vi.fn<DefaultAppOpener>(() => Promise.resolve());
    const reveal = vi.fn();
    // 浮层定位要它；jsdom 没有，给一个什么都不量的替身。
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    mount(pane(open, { onReveal: reveal }));
    const more = host?.querySelector<HTMLElement>('[data-preview-more]');
    expect(more).not.toBeNull();
    act(() => more?.click());
    await settle();
    const items = [...document.querySelectorAll<HTMLElement>('.ant-dropdown-menu-item')];
    const wide = host?.querySelectorAll('[data-preview-actions="wide"] [data-preview-action]');
    expect(items).toHaveLength(wide?.length ?? -1);
    expect(items).toHaveLength(3);
    act(() => items[0]?.click());
    await settle();
    expect(open).toHaveBeenCalledTimes(1);
    act(() => items.at(-1)?.click());
    expect(reveal).toHaveBeenCalledTimes(1);
  });
});
