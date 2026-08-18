/**
 * **高亮与 Mermaid 是接线，不是配置项。**
 *
 * Streamdown 2.5 把代码高亮与图表渲染做成插件：不注册就**静默降级**——代码块照样
 * 渲染（只是没有颜色），`mermaid` 围栏照样显示（显示的是源码）。两种降级都不报错、
 * 都不会有人来查，因此只能靠机检守着。
 *
 * Mermaid 那一套还必须**跟着主题走**：它只认一个 `theme` 字符串，拿不到 CSS 变量。
 * 暗色界面里插一张亮色的图，是这次改动最容易漏掉的那一处。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const seen: Record<string, unknown>[] = [];

vi.mock('streamdown', () => ({
  Streamdown: (props: Record<string, unknown>) => {
    seen.push(props);
    return <div data-fake-streamdown="true" />;
  },
}));

const { MarkdownBody } = await import('@/MarkdownBody.js');

function lastProps(): Record<string, unknown> {
  return seen[seen.length - 1] as Record<string, unknown>;
}

beforeEach(() => {
  seen.length = 0;
  document.documentElement.removeAttribute('data-scheme');
});

afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute('data-scheme');
});

describe('markdown 渲染的接线', () => {
  it('高亮与 Mermaid 两个插件都注册了', () => {
    render(<MarkdownBody text="# 标题" live={false} />);

    const plugins = lastProps().plugins as {
      code?: { name?: string };
      mermaid?: { name?: string };
    };
    expect(plugins.code?.name).toBe('shiki');
    expect(plugins.mermaid?.name).toBe('mermaid');
  });

  it('Shiki 拿到亮暗两套主题——一套的话另一边的代码块会糊掉', () => {
    render(<MarkdownBody text="```ts\nconst a = 1;\n```" live={false} />);

    expect((lastProps().shikiTheme as unknown[]).length).toBe(2);
  });

  it('Mermaid 的主题跟着根节点的 data-scheme 走', () => {
    render(<MarkdownBody text="```mermaid\ngraph TD; A-->B;\n```" live={false} />);
    const light = lastProps().mermaid as { config: { theme: string } };
    expect(light.config.theme).toBe('default');

    cleanup();
    document.documentElement.dataset.scheme = 'dark';
    render(<MarkdownBody text="```mermaid\ngraph TD; A-->B;\n```" live={false} />);
    const dark = lastProps().mermaid as { config: { theme: string } };
    expect(dark.config.theme).toBe('dark');
  });

  it('流式那一档仍然按未定稿解析——高亮不该把这条改掉', () => {
    render(<MarkdownBody text="```ts\nconst a =" live animating />);

    expect(lastProps().mode).toBe('streaming');
    expect(lastProps().parseIncompleteMarkdown).toBe(true);
    expect(lastProps().isAnimating).toBe(true);
  });
});
