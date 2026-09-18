/**
 * **图表插件：同一个接口，mermaid 本体用到时才加载。**
 *
 * `@streamdown/mermaid` 在文件开头静态引入 mermaid，于是 mermaid 连同它的 d3、dagre
 * 一起进了首屏主包（实测 630 KB，未压缩），而绝大多数会话一张图都不画。这里换成一个
 * 同接口的包装：配置照旧在 `initialize` 里记下，真正画图那一刻才 `import('mermaid')`。
 * 用例钉住的是接口语义与原来一致。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mermaid = vi.hoisted(() => ({
  initialize: vi.fn(),
  render: vi.fn(async (id: string) => ({ svg: `<svg id="${id}"/>` })),
}));

vi.mock('mermaid', () => ({ default: mermaid }));

const { createLazyMermaidPlugin } = await import('@/shared/ui/lazy-mermaid-plugin.js');

beforeEach(() => {
  mermaid.initialize.mockClear();
  mermaid.render.mockClear();
});

describe('createLazyMermaidPlugin', () => {
  it('交出去的形状与原插件一致', () => {
    const plugin = createLazyMermaidPlugin();
    expect(plugin).toMatchObject({ name: 'mermaid', type: 'diagram', language: 'mermaid' });
  });

  it('只拿实例、不画图时不碰 mermaid', () => {
    createLazyMermaidPlugin().getMermaid({ theme: 'dark' });
    expect(mermaid.initialize).not.toHaveBeenCalled();
  });

  it('第一次画图时按缺省与传入的配置初始化，再画', async () => {
    const instance = createLazyMermaidPlugin().getMermaid({ theme: 'dark' });
    await expect(instance.render('d1', 'graph TD; A-->B')).resolves.toEqual({
      svg: '<svg id="d1"/>',
    });
    expect(mermaid.initialize).toHaveBeenCalledTimes(1);
    expect(mermaid.initialize.mock.calls[0]?.[0]).toMatchObject({
      startOnLoad: false,
      securityLevel: 'strict',
      suppressErrorRendering: true,
      theme: 'dark',
    });
    expect(mermaid.render).toHaveBeenCalledWith('d1', 'graph TD; A-->B');
  });

  it('配置没变时不重复初始化；换了配置（比如切到深色）下一张图按新的来', async () => {
    const plugin = createLazyMermaidPlugin();
    await plugin.getMermaid({ theme: 'default' }).render('a', 'x');
    await plugin.getMermaid().render('b', 'x');
    expect(mermaid.initialize).toHaveBeenCalledTimes(1);
    await plugin.getMermaid({ theme: 'dark' }).render('c', 'x');
    expect(mermaid.initialize).toHaveBeenCalledTimes(2);
    expect(mermaid.initialize.mock.calls[1]?.[0]).toMatchObject({ theme: 'dark' });
  });
});
