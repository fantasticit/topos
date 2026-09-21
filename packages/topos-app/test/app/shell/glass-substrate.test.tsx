/**
 * 默认主题也必须给玻璃一份可采样的底。
 *
 * 这条不是装饰性断言：此前四档表面和 blur 都存在，但它们背后只有纯色；纯色模糊后仍是
 * 同一纯色，真实起始页因此只剩边框和阴影。默认采样底必须位于所有表面之前、不可交互，
 * 用户壁纸或不透明模式接管时再由样式层关闭。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { AppShell } from '@/app/shell/AppShell.js';

function renderShell(): HTMLElement {
  const view = render(
    <AppShell
      scheme="dark"
      connected={true}
      sidebarCollapsed={false}
      compactViewport={false}
      compactSidebarOpen={false}
      onDismissSidebar={() => undefined}
      sidebar={<div />}
      overlays={null}
    >
      <div />
    </AppShell>,
  );
  const shell = view.container.querySelector<HTMLElement>("[data-shell='true']");
  if (shell === null) {
    throw new Error('没有渲染应用外壳');
  }
  return shell;
}

afterEach(cleanup);

describe('默认玻璃采样底', () => {
  it('在四档表面之前提供不可交互的中性拓扑线场', () => {
    const shell = renderShell();
    const substrate = shell.querySelector<HTMLElement>('[data-glass-substrate]');
    const frame = shell.querySelector<HTMLElement>('.ant-layout');

    expect(substrate).not.toBeNull();
    expect(substrate?.getAttribute('aria-hidden')).toBe('true');
    expect(substrate?.querySelectorAll('a, button, input, textarea, select')).toHaveLength(0);
    expect(substrate?.querySelectorAll('path').length).toBeGreaterThan(1);
    expect([...shell.children].indexOf(substrate as HTMLElement)).toBeLessThan(
      [...shell.children].indexOf(frame as HTMLElement),
    );
  });
});
