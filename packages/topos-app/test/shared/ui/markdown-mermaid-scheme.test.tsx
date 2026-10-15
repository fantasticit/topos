/**
 * **切换深浅色，已经画出来的图跟着换主题。**
 *
 * Streamdown 的 memo 比较器不看 `mermaid` 配置。`plugins` 钉成常量之后，配色方案变了
 * `MarkdownBody` 会重渲、Streamdown 却跳过，图表停在旧主题（独立审查实测复现）。判据：
 * 切到深色之后，图表插件收到一次深色主题的配置。
 */
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

const themes = vi.hoisted(() => [] as string[]);

vi.mock('@topos/ui/shared/ui/lazy-mermaid-plugin.js', () => ({
  createLazyMermaidPlugin: () => ({
    name: 'mermaid',
    type: 'diagram',
    language: 'mermaid',
    getMermaid(config?: { theme?: string }) {
      if (config?.theme !== undefined) {
        themes.push(config.theme);
      }
      return {
        initialize: () => undefined,
        render: async (id: string) => ({ svg: `<svg id="${id}"></svg>` }),
      };
    },
  }),
}));

const { MarkdownBody } = await import('@/shared/ui/MarkdownBody.js');

// 图表组件要等"进了视野"才画；jsdom 没有这个观察器，给一个立即报告可见的。
class VisibleObserver {
  constructor(private readonly callback: IntersectionObserverCallback) {}
  observe(target: Element): void {
    this.callback(
      [{ isIntersecting: true, target } as IntersectionObserverEntry],
      this as unknown as IntersectionObserver,
    );
  }
  unobserve(): void {}
  disconnect(): void {}
  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }
}
const globals = globalThis as { IntersectionObserver?: unknown };
globals.IntersectionObserver = VisibleObserver;

afterEach(() => {
  cleanup();
  themes.length = 0;
  delete document.documentElement.dataset.scheme;
});

it('深浅色切换后，图表按新主题重画', async () => {
  document.documentElement.dataset.scheme = 'light';
  render(<MarkdownBody text={'```mermaid\ngraph TD; A-->B\n```\n'} live={false} />);
  await waitFor(() => expect(themes).toContain('default'));
  await act(async () => {
    document.documentElement.dataset.scheme = 'dark';
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
  await waitFor(() => expect(themes).toContain('dark'));
});
