/**
 * **正文里的本地路径：能打开的是文件链接，打不开的是带原路径的文字，任何时候都不是「[blocked]」。**
 *
 * 现场（design.md D1，topos-workspace-file-links）：`[查看新图片](out/a.png)` 渲染成「看 [blocked]」，
 * `![图](out/a.png)` 渲染成「[Image blocked: 图]」；`../a.png` 被改写成 `/a.png`，点下去交给系统
 * 浏览器、被壳拒绝，毫无反应。
 *
 * 这里只测 `@topos/ui` 那一半：识别、降级、点击把原始路径交给注入的解析器。是不是工作区文件、
 * 怎么打开，是解析器的事（`workspace-local-references.test.ts`）。
 */
import { act, cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  LocalReferenceProvider,
  type LocalReferenceResolver,
  type LocalReferenceVerdict,
} from '@/shared/ui/LocalReferenceProvider.js';
import { MarkdownBody } from '@/shared/ui/MarkdownBody.js';

afterEach(cleanup);

const OUTSIDE: LocalReferenceVerdict = { kind: 'unavailable', reason: '越界说明' };

function fakeResolver(open?: LocalReferenceResolver['open']): LocalReferenceResolver {
  return {
    resolve: (raw) => (raw.startsWith('..') ? OUTSIDE : { kind: 'file', path: raw }),
    open: open ?? vi.fn(async () => ({ kind: 'file' as const, path: 'x' })),
  };
}

async function renderMd(text: string, resolver?: LocalReferenceResolver) {
  const body = <MarkdownBody text={text} live={false} />;
  const tree: ReactNode = resolver ? (
    <LocalReferenceProvider resolver={resolver}>{body}</LocalReferenceProvider>
  ) : (
    body
  );
  const view = render(tree);
  await waitFor(() => {
    expect(view.container.innerHTML.length).toBeGreaterThan(4);
  });
  return view;
}

function fileButtons(container: HTMLElement) {
  return [...container.querySelectorAll<HTMLButtonElement>('button[data-md-file-link]')];
}

describe('正文本地引用：没有解析器时（插件页面等）', () => {
  it('链接与图片都降成文字加原路径，不出现拦截提示，也不发起取图', async () => {
    const view = await renderMd('看 [新图](out/a.png) 和 ![月下云海](out/b.png)');
    expect(view.container.textContent).not.toMatch(/blocked/i);
    expect(view.container.querySelector('a, img, button')).toBeNull();
    const paths = [...view.container.querySelectorAll('[data-md-local-path]')];
    expect(paths.map((node) => node.textContent)).toEqual(['out/a.png', 'out/b.png']);
  });

  it('javascript: / file: / data: 只剩文字，不是链接也没有拦截提示', async () => {
    const view = await renderMd(
      '[甲](javascript:alert(1)) [乙](file:///etc/hosts) ![丙](data:image/png;base64,AAAA)',
    );
    expect(view.container.textContent).not.toMatch(/blocked/i);
    expect(view.container.querySelector('a, img, button')).toBeNull();
    expect(view.container.textContent).toContain('甲');
    expect(view.container.textContent).toContain('乙');
  });

  it('正文里手写的 local-ref 原始 HTML 被清掉，伪造不出文件链接', async () => {
    const view = await renderMd(
      '<local-ref data-local-ref="../../etc/passwd" data-kind="link">x</local-ref>',
      fakeResolver(),
    );
    expect(fileButtons(view.container)).toHaveLength(0);
    expect(view.container.querySelector('[data-md-local-path]')).toBeNull();
  });
});

describe('正文本地引用：注入了解析器时', () => {
  it('能打开的路径渲染成文件链接按钮，可访问名里有路径；外链仍是 a', async () => {
    const view = await renderMd(
      '[新图](out/a.png) [同目录](./a.png) [绝对](/Users/x/ws/a.png) [文档](https://127.0.0.1/d)',
      fakeResolver(),
    );
    const buttons = fileButtons(view.container);
    expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual([
      expect.stringContaining('out/a.png'),
      expect.stringContaining('./a.png'),
      expect.stringContaining('/Users/x/ws/a.png'),
    ]);
    expect(view.container.querySelector('a')?.getAttribute('href')).toBe('https://127.0.0.1/d');
  });

  it('解析器判越界的路径不是可点元素，原路径照原样给出（../ 没被改写成 /）', async () => {
    const view = await renderMd('[逃逸](../../etc/passwd)', fakeResolver());
    expect(fileButtons(view.container)).toHaveLength(0);
    expect(view.container.querySelector('[data-md-local-path]')?.textContent).toBe(
      '../../etc/passwd',
    );
  });

  it('点击与键盘回车都把原始路径交给解析器打开', async () => {
    const open = vi.fn(async () => ({ kind: 'file' as const, path: 'out/a.png' }));
    const view = await renderMd('[新图](out/a.png)', fakeResolver(open));
    const [button] = fileButtons(view.container);
    await userEvent.click(button!);
    button!.focus();
    await userEvent.keyboard('{Enter}');
    expect(open.mock.calls).toEqual([['out/a.png'], ['out/a.png']]);
  });

  it('图片语法按文件链接显示，不内联取图', async () => {
    const view = await renderMd('![月下云海](out/a.png)', fakeResolver());
    expect(view.container.querySelector('img')).toBeNull();
    expect(fileButtons(view.container)).toHaveLength(1);
  });

  it('链接里包着本地图片时只有一个可点元素', async () => {
    const view = await renderMd('[![图](out/a.png)](out/b.png)', fakeResolver());
    expect(view.container.querySelectorAll('button')).toHaveLength(1);
  });

  it('点击后解析器回越界：原地转成越界档，焦点不丢', async () => {
    let settle: (verdict: LocalReferenceVerdict) => void = () => undefined;
    const open = vi.fn(
      () =>
        new Promise<LocalReferenceVerdict>((resolve) => {
          settle = resolve;
        }),
    );
    const view = await renderMd('[参考](/Volumes/素材/参考.png)', fakeResolver(open));
    const [button] = fileButtons(view.container);
    await userEvent.click(button!);
    await userEvent.click(button!);
    expect(open).toHaveBeenCalledTimes(1);
    await act(async () => settle(OUTSIDE));
    expect(fileButtons(view.container)).toHaveLength(0);
    const degraded = view.container.querySelector('[data-md-local-ref="unavailable"]');
    expect(degraded?.querySelector('[data-md-local-path]')?.textContent).toBe(
      '/Volumes/素材/参考.png',
    );
    expect(document.activeElement).toBe(degraded);
  });
});
