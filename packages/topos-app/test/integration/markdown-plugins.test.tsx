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
  /*
   * `MarkdownBody` 把 Streamdown 自己那份默认 remark 表摊开再接两条自己的
   * （理由见 `MarkdownBody.tsx`）。替身也得给出这个导出，否则模块一加载就炸——
   * 它不需要是真的插件，这两条用例断的是"正文有没有交到渲染器手上"。
   * rehype 那一份同理（本地引用识别插在它中间，`harden` 要能解构出 `[插件, 选项]`）。
   */
  defaultRemarkPlugins: {},
  defaultRehypePlugins: {
    raw: () => undefined,
    sanitize: () => undefined,
    harden: [() => undefined, {}],
  },
  Streamdown: (props: Record<string, unknown>) => {
    seen.push(props);
    return <div data-fake-streamdown="true" />;
  },
}));

const { MarkdownBody } = await import('@/shared/ui/MarkdownBody.js');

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

  /**
   * **流式期间不挂高亮插件，定稿之后才挂。**
   *
   * 这不是省性能，是治一个实测的闪烁。`@streamdown/code` 的缓存键里带着
   * `code.length` 与末尾 100 字符（`dist/index.js` 的 `x()`），流式时每多一个字符
   * 键就变、缓存永不命中——`highlight()` 当帧返回 `null`（＝这一帧没有高亮），
   * 异步算完再回调塞进去。于是**每个字符都走一遍「无色 → 有色」**。
   *
   * 实测过：一段 74 字符的代码逐字符喂进去，74 帧里当帧拿到高亮结果的次数是 **0**；
   * 而内容不变时重复请求 5 次全部命中缓存。所以问题不在"高亮慢"，在"流式的每一帧
   * 对它都是全新内容"。
   *
   * 挂不挂由 `live` 决定：流式时代码块是稳定的纯文本（不闪），定稿那一刻一次性上色
   * ——只跳一次，且跳在"输出结束"这个用户本来就在等的节点上。
   */
  it('流式时不挂高亮插件——它会让代码块每个字符闪一次', () => {
    render(<MarkdownBody text="```ts\nconst a =" live animating />);

    const plugins = lastProps().plugins as { code?: unknown; mermaid?: unknown };
    expect(plugins.code).toBeUndefined();
    /*
     * **Mermaid 一起关**，而且它更该关：那个插件连缓存都没有，每帧都真跑一次
     * `mermaid.render()`，而流式中途的图定义大多是半截的——`suppressErrorRendering`
     * 把失败吞掉，屏幕上就是一张图反复出现又消失。
     */
    expect(plugins.mermaid).toBeUndefined();
  });

  it('定稿之后两个插件都回来', () => {
    render(<MarkdownBody text="```ts\nconst a = 1;\n```" live={false} />);

    const plugins = lastProps().plugins as {
      code?: { name?: string };
      mermaid?: { name?: string };
    };
    expect(plugins.code?.name).toBe('shiki');
    expect(plugins.mermaid?.name).toBe('mermaid');
  });

  it('流式那一档仍然按未定稿解析——高亮不该把这条改掉', () => {
    render(<MarkdownBody text="```ts\nconst a =" live animating />);

    expect(lastProps().mode).toBe('streaming');
    expect(lastProps().parseIncompleteMarkdown).toBe(true);
    expect(lastProps().isAnimating).toBe(true);
  });
});
